// Trusted host-side adapter. Do not expose this to web inputs, project text or MCP drafts.
import {DatabaseSync} from 'node:sqlite'
import {realpathSync,existsSync,readFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {resolve,join,dirname,basename} from 'node:path'
import {key,digest,line,requireThat as ok,head} from './project.mjs'
import {projection} from './coord.mjs'
export function instruction(t,ref,request,text){
  ok(t.owner===ref.id,'目标并非任务负责人')
  return {project:key(t.project),task:key(t.id),owner:key(t.owner),request:key(request),repo:t.versions.repo,
    generation:t.transfers.length,baseline:t.baselines.length,host:ref.host,binding:digest(ref),text:line(text,2400)}
}
const same=(a,b)=>digest(a)===digest(b)
const stages=new Set(['待发送','待核对','已投递','已收到','已执行'])
const table='CREATE TABLE relay(project TEXT,request TEXT,token TEXT,body TEXT,PRIMARY KEY(project,request))'
const rows=db=>db.prepare('SELECT project,request,token,body FROM relay ORDER BY project,request').all()
const checksum=items=>digest(items.map(x=>[x.project,x.request,x.token,x.body]))
function attach(db,spec){
  db.exec('PRAGMA busy_timeout=4000; PRAGMA synchronous=FULL')
  db.prepare('ATTACH DATABASE ? AS authority').run(realpathSync.native(spec.file))
  for(const schema of ['main','authority']){
    const mode=db.prepare('PRAGMA '+schema+'.journal_mode').get().journal_mode
    ok(['delete','persist','truncate'].includes(mode),'投递双库需使用可原子提交的日志模式')
  }
}
// Explicit commissioning only. Never run on a send, retry or restore.
export function enroll(file,spec,mode){
  const fresh=mode==='first-use'
  ok(fresh||mode==='import-existing','需明确投递账来源')
  ok(fresh?!existsSync(file):existsSync(file),'投递账现场与登记意图不符')
  const source=new DatabaseSync(realpathSync.native(spec.file),{readOnly:true})
  try{
    const projects=source.prepare('SELECT DISTINCT project FROM tasks').all()
    ok(projects.length===1&&projects[0].project===spec.project,'任务库归属不符')
    ok(!source.prepare("SELECT 1 FROM sqlite_master WHERE name='relay_anchor'").get(),'已登记，缺账须恢复同批数据')
  }finally{source.close()}
  const db=new DatabaseSync(file)
  try{
    attach(db,spec)
    db.exec('BEGIN IMMEDIATE')
    if(fresh)db.exec(table)
    const items=rows(db)
    ok(items.every(i=>i.project===spec.project&&stages.has(JSON.parse(i.body).stage)),'投递账项目不符')
    const uid=randomUUID()
    db.exec('CREATE TABLE relay_identity(uid TEXT PRIMARY KEY); CREATE TABLE authority.relay_anchor(project TEXT PRIMARY KEY,uid TEXT NOT NULL,sha TEXT NOT NULL)')
    db.prepare('INSERT INTO relay_identity VALUES(?)').run(uid)
    db.prepare('INSERT INTO authority.relay_anchor VALUES(?,?,?)').run(spec.project,uid,checksum(items))
    db.exec('COMMIT')
  }finally{db.close()}
}
export class Relay{
  constructor(file,spec,journal){
    this.spec=spec;this.journal=journal
    ok(existsSync(file)&&realpathSync.native(file)===resolve(file)&&realpathSync.native(spec.file)===resolve(spec.file),'投递账缺失或路径改变，停止传话')
    ok(realpathSync.native(journal.db.location())===resolve(spec.file),'任务库与投递配置不符')
    this.file=file
    this.db=new DatabaseSync(file)
    try{
      attach(this.db,spec)
      this.db.exec('BEGIN IMMEDIATE')
      this.verifyLedger()
      this.db.exec('COMMIT')
    }catch(e){this.db.close();throw e}
  }
  verifyLedger(){
    const b=this.db.prepare('SELECT uid FROM relay_identity').all()
    const a=this.db.prepare('SELECT * FROM authority.relay_anchor').all()
    ok(a.length===1&&b.length===1&&a[0].uid===b[0].uid&&a[0].project===this.spec.project&&
      a[0].sha===checksum(rows(this.db)),'投递账错配或不完整，停止传话')
  }
  enabled(){
    const s=this.spec
    ok(s.relay===true,'项目未启用传话')
    const folder=dirname(s.file)
    if(basename(folder)==='project-'+s.project&&basename(dirname(folder))==='records'){
      const cfg=join(folder,'../../production/coordination.json')
      const settings=join(dirname(cfg),'config.json')
      ok(existsSync(settings),'缺少桌面配置，暂停传话')
      const c=JSON.parse(readFileSync(settings,'utf8').replace(/^\uFEFF/,''))
      ok(c.enabled===true && c.commander && c.commander===this.journal.commander && c.host===s.host &&
        c.roots?.some(r=>r.path===s.repo && r.repository===s.repository && (!r.only||r.only===s.project)),
        '桌面接入已暂停或不匹配')
      const list=JSON.parse(readFileSync(cfg,'utf8').replace(/^\uFEFF/,'')).projects.filter(x=>x.project===s.project)
      ok(list.length===1&&list[0].sync===true&&list[0].relay===true&&['host','repo','file','projectId','repository'].every(k=>s[k]===list[0][k]),'传话已停用或目标变化')
      ok(resolve(this.file)===join(folder,'relay.sqlite'),'投递账路径不符')
    }
  }
  close(){this.db.close()}
  // Validate and read the same SQLite snapshot, including duplicate sends,
  // delayed host acknowledgements, incoming claims and status lookups.
  readReceipt(request,token){
    const nested=this.db.isTransaction
    if(!nested)this.db.exec('BEGIN IMMEDIATE')
    try{
      this.verifyLedger()
      const r=this.db.prepare('SELECT token,body FROM relay WHERE project=? AND request=?').get(this.spec.project,key(request))
      ok(!r||r.token===token,'请求号冲突')
      const body=r&&JSON.parse(r.body)
      ok(!r||stages.has(body.stage),'投递账不能签发验收结论')
      if(!nested)this.db.exec('COMMIT')
      return body
    }catch(e){if(!nested)this.db.exec('ROLLBACK');throw e}
  }
  row(order){
    ok(order.project===this.spec.project,'请求跨项目')
    return this.readReceipt(order.request,digest(order))
  }
  store(order,stage,extra={},expected){
    this.enabled()
    ok(stages.has(stage),'无效的投递状态')
    this.db.exec('BEGIN IMMEDIATE')
    try{
      this.verifyLedger()
      if(stage==='已收到'){
        expected=this.row(order)?.stage
        if(!['待核对','已投递'].includes(expected)){this.db.exec('ROLLBACK');return null}
        const t=JSON.parse(this.db.prepare('SELECT payload FROM authority.tasks WHERE id=?').get(order.task).payload)
        ok(t.owner===extra.actor&&t.rev===extra.rev,'领取时负责人或任务状态已变')
      }
      if(stage==='待核对'&&expected==='待发送'){
        const t=JSON.parse(this.db.prepare('SELECT payload FROM authority.tasks WHERE id=?').get(order.task).payload)
        ok(t.rev===extra.reservedRev&&!t.active&&!t.pause&&!t.redirect&&
          same(order,instruction(t,this.row(order).ref,order.request,order.text)),'预约前任务已变化')
      }
      const body=this.persist(order,stage,extra,expected)
      this.db.prepare('UPDATE authority.relay_anchor SET sha=?').run(checksum(rows(this.db)))
      this.db.exec('COMMIT')
      return body
    }catch(e){this.db.exec('ROLLBACK');throw e}
  }
  persist(order,stage,extra,expected){
    const prev=this.row(order)
    ok(prev?.stage===expected,'请先核对原回执')
    const body={...prev,...extra,stage,at:new Date().toISOString()}
    if(!prev)this.db.prepare('INSERT INTO relay VALUES(?,?,?,?)').run(order.project,order.request,digest(order),JSON.stringify(body))
    else ok(this.db.prepare('UPDATE relay SET body=? WHERE project=? AND request=? AND body=?')
      .run(JSON.stringify(body),order.project,order.request,JSON.stringify(prev)).changes===1,'回执已变化')
    return body
  }
  check(order,ref){
    this.enabled()
    const t=this.journal.read(order.task),s=this.spec
    ok(t.owner!==this.journal.commander&&s.relay===true&&s.project===order.project&&s.host===ref.host&&realpathSync.native(s.repo)===t.versions.repo&&
      same(order,instruction(t,ref,order.request,order.text)),'当前负责人、授权或工作区已变化')
    return t
  }
  // An owner can recover the exact envelope from the private project store.
  pending(request,token,actor){
    const body=this.readReceipt(request,token)
    ok(body,'原投递不存在')
    const {order,ref}=body
    ok(order?.owner===actor&&digest(order)===token,'非指定负责人')
    this.check(order,ref)
    return {order,ref}
  }
  // A native host can reserve once, send outside this process, then return its receipt.
  async reserve(input,ref,{host,authorize,validate}){
    const o=structuredClone(input),dest=structuredClone(ref)
    const old=this.row(o)
    if(old&&old.stage!=='待发送')return {prior:old}
    this.check(o,dest)
    // Only the active user's authenticated intent can supply this grant.
    const grant=await authorize(digest(o))
    if(grant?.source!=='user'||grant.explicit!==true||grant.token!==digest(o))return {prior:{stage:'待澄清'}}
    if(!old)this.store(o,'待发送',{order:o,ref:dest})
    await host.verify()
    await host.inspect(dest)
    ok(host.key===o.host,'当前账号变化')
    if(validate)await validate()
    const current=this.check(o,dest)
    ok(!current.active&&!current.pause&&!current.redirect,'任务暂停或冻结')
    ok(grant.revision===undefined||grant.revision===current.rev,'授权后任务已变化')
    this.store(o,'待核对',{reservedRev:current.rev},'待发送')
    return {envelope:{hostId:'local',threadId:o.owner,
      prompt:'项目任务 '+JSON.stringify({project:o.project,task:o.task,request:o.request,token:digest(o)})+'，请先核对本地收件记录，仅首次领取后执行。\n'+o.text}}
  }
  async dispatch(input,ref,port){
    const o=structuredClone(input)
    const r=await this.reserve(o,ref,port)
    if(!r.envelope)return r.prior
    const res=await port.tools.mcp__codex_app__send_message_to_thread(r.envelope)
    if(res.isError)return this.row(o)
    const ack=JSON.parse(res.content[0].text)
    return this.acknowledge(o,ack)
  }
  acknowledge(o,ack){
    if(ack?.threadId!==o.owner||ack.hostId!=='local')return this.row(o)
    return this.row(o)?.stage==='待核对'?this.store(o,'已投递',{},'待核对'):this.row(o)
  }
  claim(o,ref,actor){
    const t=this.check(o,ref),r=this.row(o)
    ok(actor!==this.journal.commander&&actor===t.owner&&r&&!t.pause&&!t.redirect&&!t.active,'非收件人、无回执或暂停中')
    if(!['待核对','已投递'].includes(r.stage))return false
    return !!this.store(o,'已收到',{actor,rev:t.rev},r.stage)
  }
  executed(o,ref,actor){
    const t=this.check(o,ref)
    ok(actor===t.owner&&!t.active&&!t.pause&&!t.redirect,'非负责人或暂停中')
    return this.store(o,'已执行',{commit:head(t.versions.repo),rounds:t.rounds.length},'已收到')
  }
  status(o){
    const item=this.row(o)
    if(!item)return
    const {order,ref,...r}=item
    if(r.stage!=='已执行')return r
    const t=this.journal.read(o.task),last=t.rounds.at(-1)
    if(t.project!==o.project||t.transfers.length!==o.generation||t.rounds.length<=r.rounds||
       last?.commit!==r.commit||last.version!==o.baseline||last.requestId!==o.request||!projection(t,r.at).accepted)return r
    return {...r,stage:'已验收',result:t.result,ticket:last.ticket}
  }
  async create(input,{tools,authorize,verifyProject}){
    this.enabled()
    const o=structuredClone(input),s=this.spec
    ok(s.relay===true&&o.project===s.project&&o.host===s.host&&o.projectId===s.projectId&&key(o.projectId)&&
      realpathSync.native(s.repo)===o.repo&&line(o.text,2400),'缺少项目映射')
    if(this.row(o))return this.row(o)
    const token=digest(o),g=await authorize(token)
    if(g?.source!=='user'||g.explicit!==true||g.token!==token||g.create!==true)return {stage:'待澄清'}
    ok(await verifyProject(structuredClone(o))&&s.relay===true&&o.host===s.host&&o.projectId===s.projectId&&
      realpathSync.native(s.repo)===o.repo,'项目环境变化')
    this.store(o,'待核对')
    const res=await tools.mcp__codex_app__create_thread({target:{type:'project',projectId:o.projectId,environment:{type:'local'}},
      title:'项目任务 · '+o.request,prompt:'请先核对项目和验收基线。请求号 '+o.request+'\n'+o.text})
    if(res.isError)return this.row(o)
    const c=JSON.parse(res.content[0].text)
    ok(c.hostId==='local'&&key(c.threadId),'新会话待核对')
    return this.store(o,'已投递',{owner:c.threadId},'待核对')
  }
}
