// Resolve from project records. Neither directory labels nor fields supplied by the web client are authority.
import {existsSync,readFileSync,realpathSync,readdirSync} from 'node:fs'
import {join,resolve,dirname,relative,isAbsolute,sep} from 'node:path'
import {Journal,digest,requireThat as check} from './project.mjs'
import {rebuild} from './coord.mjs'
import {Relay,instruction} from './relay.mjs'

export const read=p=>JSON.parse(readFileSync(p,'utf8').replace(/^\uFEFF/,''))
const within=(a,b)=>{const r=relative(a,b);return r!=='..'&&!r.startsWith('..'+sep)&&!isAbsolute(r)}
const real=p=>realpathSync.native(p)
const ledger=s=>join(dirname(s.file),'relay.sqlite')
const command=row=>(row.write?'按已定方案执行，保留宿主审批。':'只分析，不改文件、不对外操作。')+'\n'+row.text
export function routes(dir,index,host){
  const cfgPath=join(dir,'coordination.json'),records=resolve(dir,'../records')
  const specs=existsSync(cfgPath)?read(cfgPath).projects:[]
  const registered=new Map(),owners=new Map(),targets=new Map()
  check(Array.isArray(specs),'协同配置无效')
  for(const s of specs){
    check(/^[a-z][a-z0-9-]{0,63}$/.test(s.project)&&!registered.has(s.project),'项目登记冲突')
    const p=index.projects.find(x=>x.id===s.project)
    const path=join(records,'project-'+s.project,'tasks.sqlite')
    check(p&&p.repository===s.repository&&s.host===host&&s.file===path&&real(path)===path&&real(s.repo)===s.repo,'协同身份或任务库变化')
    const cfg=read(join(dir,'config.json'))
    check(!cfg.snapshot&&cfg.host===host&&cfg.roots.some(r=>r.repository===s.repository&&resolve(r.path)===s.repo&&(!r.only||r.only===s.project)),'请核对仓库根登记')
    registered.set(s.project,s)
    const v=rebuild(s,true).view()
    check(!v.warning,'项目历史不完整')
    for(const t of v.tasks){
      if(!owners.has(t.owner))owners.set(t.owner,[])
      owners.get(t.owner).push({t,s,p})
    }
  }
  if(existsSync(records))for(const n of readdirSync(records)){
    if(n.startsWith('project-')&&existsSync(join(records,n,'relay.sqlite')))
      check(registered.has(n.slice(8)),'传话项目登记丢失')
  }
  for(const row of index.threads){
    if(!row.project)continue
    const choices=[],owned=owners.get(row.id)||[]
    if(!owned.length&&!registered.has(row.project))continue
    for(const {t,s,p} of owned){
      if(s.relay!==true||s.sync!==true||!existsSync(ledger(s))||!index.at||index.warning)continue
      if(registered.has(row.project)&&row.project!==s.project)continue
      const stamp=digest([s,p.identity,row.stamp,row.project,t.id,t.owner,t.revision])
      choices.push({project:s.project,task:t.id,revision:t.revision,stamp})
    }
    targets.set(row.id,choices)
  }
  return {registered,targets,sections:new Map(index.threads.map(r=>[r.id,r.project]))}
}
export function selectRoute(map,t,part){
  const choices=map.targets.get(t.id)
  if(!choices){
    check(!part.route,'原受管项目不可用，不能转普通投递')
    return null
  }
  const selected=choices.find(x=>x.stamp===part.route)
  check(selected,'请核对所属任务、负责人及传话开关')
  const s=map.registered.get(selected.project)
  check((!s.projectId||!t.ref.project||s.projectId===t.ref.project)&&
    (within(t.ref.root,s.repo)||map.sections.get(t.id)===s.project&&within(s.repo,t.ref.root)),'负责人目录不属于已登记工作区')
  return selected
}
export function openRelay(s,commander){
  check(s?.relay===true&&s.sync===true&&existsSync(ledger(s))&&real(s.file)===s.file,'项目停用或账本缺失')
  const j=new Journal(s.file,{commander})
  try{
    const relay=new Relay(ledger(s),s,j)
    return {relay,j,close(){relay.close();j.close()}}
  }catch(e){j.close();throw e}
}
export function link(row,route,ref,s,commander){
  const h=openRelay(s,commander)
  try{
    const t=h.j.read(route.task)
    check(t.rev===route.revision&&t.project===s.project&&t.owner===row.target&&!t.active&&!t.pause&&!t.redirect,'任务变化、冻结或暂停')
    const order=instruction(t,ref,row.id,command(row))
    h.relay.check(order,ref)
    return {...route,config:digest(s),order,ref}
  }finally{h.close()}
}
const phases={'待发送':'pending','待核对':'unknown','已投递':'delivered','已收到':'received','已执行':'executed','已验收':'accepted'}
export function receiptFromLedger(row,s){
  const {order,ref}=row.managed
  check(s?.project===order.project&&digest(s)===row.managed.config,'登记已变')
  const h=openRelay(s,row.source)
  try{
    h.relay.check(order,ref)
    const r=h.relay.status(order)
    if(!r){
      check(['pending','sent'].includes(row.state),'原号丢失')
      return row
    }
    const state=phases[r.stage]
    check(state,'回执未知')
    return {...row,state,detail:r.stage+(r.ticket?' · 独立验收票 '+r.ticket:''),ticket:r.ticket}
  }finally{h.close()}
}
export function refreshOrders(panel,map){
  panel.unverified=new Set()
  for(const row of panel.rows('orders')){
    if(!row.managed||row.state==='closed')continue
    let next
    try{next=receiptFromLedger(row,map?.registered.get(row.managed.project))}
    catch{panel.unverified.add(row.id);continue}
    if(digest(next)===digest(row))continue
    panel.tx(()=>{
      if(digest(panel.get('orders',row.id))===digest(row))panel.put('orders',next)
    })
  }
}
