// The directory is a projection, never a dispatch target. No chat turns are fetched.
import {createHash} from 'node:crypto'
import {readFileSync,realpathSync,statSync,existsSync} from 'node:fs'
import {isAbsolute,relative,resolve,sep} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {Host,check} from '../host.mjs'

const read=p=>JSON.parse(readFileSync(p,'utf8').replace(/^\uFEFF/,''))
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex')
const valid=s=>typeof s==='string' && /^[a-zA-Z0-9][\w.-]{0,95}$/.test(s)
function canon(p) {
  check(isAbsolute(p),'请使用绝对目录')
  const c=realpathSync.native(p)
  check(statSync(c).isDirectory(),'不是有效目录')
  return process.platform==='win32'?c.toLowerCase():c
}
function within(base,p){
  const d=relative(base,p)
  return !isAbsolute(d)&&d!=='..'&&!d.startsWith('..'+sep)
}
export function creationTime(value){
  if(typeof value==='number'&&Number.isFinite(value)&&value>0&&value<8640000000000000)
    return value<1e11?value*1000:value
  if(typeof value!=='string'||!/^\d{4}-\d\d-\d\d(?:T\d\d:\d\d.*(?:Z|[+-]\d\d:\d\d))?$/.test(value))return null
  const day=Date.parse(value.slice(0,10)),n=Date.parse(value)
  return Number.isFinite(day)&&Number.isFinite(n)&&new Date(day).toISOString().slice(0,10)===value.slice(0,10)?n:null
}
export function registry(raw) {
  const ids=new Set()
  return raw.projects.map(p=>{
    check(valid(p.id)&&!ids.has(p.id)&&/^[\w.-]+\/[\w.-]+$/.test(p.repository),'项目代号重复或登记格式错误')
    ids.add(p.id)
    const component=p.component??''
    check(typeof component==='string'&&(!component||component.split('/').every(valid)),'组件路径格式错误')
    return {id:p.id,repository:p.repository,component,label:p.label||component||p.id,createdAt:creationTime(p.createdAt??p.created_at)}
  })
}
function mappings(projects,roots,unavailable) {
  return roots.flatMap(r=>{
    let root
    try{root=canon(r.path)}catch{unavailable.push(r.repository);return []}
    const members=projects.filter(p=>p.repository===r.repository&&(!r.only||p.id===r.only))
    const components=members.map(p=>{
      const path=r.only?root:resolve(root,p.component)
      const dest=existsSync(path)?canon(path):null
      check(!dest||within(root,dest),'组件超出工作树')
      return {...p,dest}
    })
    // Keep all registered components as candidates even in a partial checkout.
    return {root,repository:r.repository,components,projectId:r.projectId??null,exact:!!r.exact}
  })
}
function candidates(dirs,cwd) {
  const hits=dirs.filter(d=>d.exact?cwd===d.root:within(d.root,cwd))
  if(hits.length!==1)return {reason:'工作树重叠',ids:[],matches:[]}
  const dir=hits[0]
  let ids=dir.components.map(p=>p.id)
  let matches=dir.components.filter(p=>p.dest&&within(p.dest,cwd)).map(p=>p.id)
  if(ids.length===1&&!matches.length)matches=ids
  return {dir,ids,matches,reason:!ids.length?'未登记仓库':matches.length!==1?'需确认组件':''}
}
export class Directory {
  constructor(config,dbPath=':memory:',host=null) {
    this.config=config
    this.host=host
    this.db=new DatabaseSync(dbPath)
    this.db.exec('PRAGMA busy_timeout=2500; CREATE TABLE IF NOT EXISTS pins (tid TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, choice TEXT)')
    this.queue=Promise.resolve()
  }
  page(key){return readFileSync(new URL('directory.html',import.meta.url),'utf8').replace('PANEL_KEY',key)}
  close(){this.host?.close();this.db.close()}
  async feed(c) {
    if(c.snapshot)return read(c.snapshot)
    if(!this.host)this.host=new Host()
    const h=this.host
    try{
      if(!h.key||h.rpc?.connected===false)await h.open()
      else if(h.verify)await h.verify()
      if(c.host!==h.key)return {host:h.key,at:Date.now(),threads:[]}
      const seen=new Set(),threads=[]
      let cursor=null
      do{
        check(!seen.has(cursor)&&seen.size<100,'分页异常，未采用不完整目录')
        seen.add(cursor)
        const r=await h.call('thread/list',{currentAccountOnly:true,archived:false,sourceKinds:['vscode','appServer','cli'],limit:100,cursor})
        threads.push(...r.data);cursor=r.nextCursor
      }while(cursor)
      return {host:h.key,threads,at:Date.now()}
    }catch(e){h.close();this.host=null;throw e}
  }
  run(args) {
    const job=this.queue.then(()=>this.refresh(args))
    this.queue=job.catch(()=>{})
    return job
  }
  async refresh({op='state',id,stamp,choice,offline=false}) {
    check(['state','pin','clear'].includes(op),'目录只支持查看和本机关联')
    const c=read(this.config)
    let reg,cached=false
    try{reg=read(c.registry)}catch(e){
      if(!c.fallback)throw e
      reg=read(c.fallback);cached=true
    }
    const projects=registry({projects:[...(c.local||[]),...reg.projects]}).map(p=>({...p,
      createdAt:p.createdAt??creationTime(c.createdAt?.[p.id]),label:c.labels?.[p.id]||p.label,
      identity:hash([c.host,p.id,p.repository,p.component])}))
    this.refs=new Map()
    const missing=[]
    const dirs=mappings(projects,c.roots,missing)
    const base={projects,threads:[],mode:c.demo?'隔离演示':c.snapshot?'本机快照':'本机实时',
      warning:[cached?'登记表暂不可用，使用本机备份 '+(c.cachedAt||''):'',missing.length?missing.length+' 处目录不可用，已跳过':''].filter(Boolean).join(' · ')}
    if(offline)return {...base,warning:'会话来源未连接，当前仅显示登记目录'}
    let f
    try{f=await this.feed(c)}catch{
      check(op==='state','宿主不可用，无法关联')
      return {...base,warning:'会话来源不可用，项目目录仍可查看'}
    }
    check(typeof f.host==='string'&&f.host.length>0&&Number.isFinite(f.at),'缺少来源身份或同步时间')
    if(c.host!==f.host){
      check(op==='state','账号或宿主已变动')
      return {...base,warning:'账号或宿主已变动，已暂停所有关联'}
    }
    const get=this.db.prepare('SELECT * FROM pins WHERE tid=?')
    const put=this.db.prepare('INSERT OR IGNORE INTO pins VALUES (?,?,NULL)')
    const list=new Map()
    for(const t of f.threads) {
      if(t.archived||t.ephemeral||t.parentThreadId||t.modelProvider!=='openai'||t.id===c.commander||!['vscode','cli','appServer'].includes(t.source)||
        !valid(t.id)||!t.createdAt)continue
      let cwd
      try{cwd=canon(t.cwd)}catch{continue}
      if((c.exclude||[]).some(path=>within(canon(path),cwd)))continue
      if(!dirs.some(d=>d.exact?d.root===cwd:within(d.root,cwd))){
        // Explicitly added out-of-tree conversations never admit their siblings by path.
        const prior=this.manual?.get(t.id)
        if(!prior||c.snapshot)continue
        try{this.host.validate(prior.ref,t)}catch{continue}
        const identity=hash([c.host,'explicit',cwd]),project='manual:'+identity
        if(!projects.some(x=>x.id===project))projects.push({id:project,identity,label:prior.project,
          repository:'local/manual',createdAt:null})
        const stamp=hash([identity,t.id,t.createdAt,t.originator,t.source])
        const current=list.get(t.id)
        if(current){check(current.stamp===stamp,'重复会话身份冲突');continue}
        this.refs.set(t.id,this.host.binding(t))
        list.set(t.id,{id:t.id,project,stamp,explicit:true,candidates:[],title:t.name||prior.name,
          createdAt:creationTime(t.createdAt),updatedAt:t.updatedAt??null,running:t.status?.type==='active',
          waiting:t.status?.type==='active'&&!!t.status.activeFlags?.length,folder:'手动添加'})
        continue
      }
      const {dir,ids,matches,reason}=candidates(dirs,cwd)
      const digest=hash([f.host,t.id,t.createdAt,t.source,t.originator,t.projectId,cwd,dir?.root,dir?.repository,dir?.projectId,
        dir?.components.map(p=>[p.id,p.dest]).sort()])
      if(list.has(t.id)){check(list.get(t.id).fingerprint===digest,'重复会话身份冲突');continue}
      const item={id:t.id,title:t.name||'未命名会话',fingerprint:digest,candidates:ids,reason,folder:dir?relative(dir.root,cwd)||'项目根目录':'多个工作树'}
      if(dir?.projectId&&dir.projectId!==t.projectId){item.reason='宿主项目不一致';item.candidates=[]}
      let pin=get.get(t.id)
      if(!pin){put.run(t.id,digest);pin=get.get(t.id)}
      item.stamp=hash([digest,pin.fingerprint,pin.choice,item.candidates])
      if(pin.fingerprint!==digest)item.reason='身份或目录已变化'
      else if(pin.choice==='')item.reason='已取消关联'
      else if(item.candidates.length) {
        const target=pin.choice??(matches.length===1?matches[0]:null)
        if(target&&ids.includes(target)){
          item.project=target;item.reason='';item.manual=pin.choice!==null
          const role=(c.roles||[]).find(r=>r.thread===t.id&&r.project===target&&r.createdAt===t.createdAt)
          item.role=new Map([['owner','负责人'],['review','验收'],['research','调查']]).get(role?.role)||'项目会话'
        }
      }
      item.createdAt=creationTime(t.createdAt)
      item.updatedAt=t.updatedAt??null
      item.running=t.status?.type==='active'
      item.waiting=item.running&&!!t.status.activeFlags?.some(x=>['waitingOnApproval','waitingOnUserInput'].includes(x))
      if(item.project&&this.host?.binding&&!c.snapshot)this.refs.set(t.id,this.host.binding(t))
      list.set(t.id,item)
    }
    if(op!=='state'){
      const item=list.get(id)
      check(item&&item.stamp===stamp,'状态已变动，请刷新')
      check(op==='clear'||item.candidates.includes(choice),'不属于该工作树')
      this.db.prepare('UPDATE pins SET fingerprint=?,choice=? WHERE tid=?').run(item.fingerprint,op==='clear'?'':choice,id)
      return this.refresh({op:'state'})
    }
    return {...base,at:f.at,threads:[...list.values()].map(({fingerprint,...i})=>i).sort((a,b)=>a.id.localeCompare(b.id))}
  }
}
