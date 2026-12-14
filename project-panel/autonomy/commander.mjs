// Private command-line boundary for the fixed Codex conversation. Never register as an MCP or HTTP operation.
import {pathToFileURL} from 'node:url'
import {join} from 'node:path'
import {readFileSync} from 'node:fs'
import {Runtime} from '../runtime.mjs'
import {snapshot} from '../panel.mjs'
import {read,routes,link,openRelay,selectRoute} from './routing.mjs'
import {digest,key,requireThat as ok} from './project.mjs'

// Bind to the latest native input, not an injected panel message, model answer or delegation.
// The trusted caller still has to determine intent; presence of a user message is not permission.
async function nativeInput(host,actor){
  const [turn]=await host.recent(actor,1)
  const item=turn?.items?.findLast(i=>i.type==='userMessage'||i.type==='functionCallOutput'&&i.namespace==='codex_app'&&['create_thread','send_message_to_thread'].includes(i.name)&&
    /<codex_delegation>/.test(i.output?.text??i.output))
  if(!turn?.id||!['inProgress','interrupted'].includes(turn.status)||item?.type!=='userMessage'||!item.id||!item.content?.length)return null
  if(item.content.some(c=>c.type!=='text'||!c.text?.trim()||
     /【受管分项草稿】|本轮仅讨论或拆分|\[面板连接 |codex-untrusted-app-input:|<codex_delegation>|这是项目指挥台送来的待确认分项/.test(c.text)||
     [...(c.text_elements||[]),...(c.textElements||[])].some(e=>e.placeholder?.includes('codex-untrusted-app-input:'))))return null
  return {turn:turn.id,id:item.id,key:digest([actor,turn.id,item.id,item.content])}
}
function summary(o){
  return {request:o.id,batch:o.batch,project:o.managed.project,task:o.managed.task,
    owner:o.target,cwd:o.cwd,title:o.name,mode:o.write?'write':'read',text:o.text}
}
export async function command(rt,actor,{op,request,approval,ack,activeTurn}){
  const p=rt.panel,h=p.host,leader=p.leader
  ok(actor&&actor===leader?.id&&!p.demo,'仅固定指挥会话可核对分项')
  key(request)
  ok(read(join(rt.dir,'config.json')).enabled!==false,'桌面接入已暂停')
  if(!h.key)await h.open()
  await h.verify()
  await h.inspect(leader)
  const config=()=>read(join(rt.dir,'config.json'))
  const verify=()=>{
    const c=config(),row=p.get('orders',request)
    ok(c.enabled!==false&&c.commander===actor&&c.host===h.key&&h.key===leader.host&&digest(p.leader)===digest(leader),'原指挥绑定已变化')
    ok(row?.managed&&row.id===request&&row.source===actor&&row.state!=='closed','分项无效或已经关闭')
    return row
  }
  const row=verify(),m=row.managed
  const unchanged=()=>{
    const current=verify()
    ok(digest(current.managed)===digest(m)&&digest(summary(current))===digest(summary(row)),'分项已变化')
  }
  const load=async()=>{
    const index=await rt.load()
    ok(index.at&&!index.warning,'目录不完整')
    const map=routes(rt.dir,index,h.key)
    const s=map.registered.get(m.project)
    ok(s?.relay===true&&s.sync===true&&digest(s)===m.config,'登记或传话开关变化')
    return {s,index,map}
  }
  const {s}=await load()
  const b=openRelay(s,actor)
  try{
    const {relay}=b
    const prior=relay.row(m.order)
    if(op==='ack'){
      ok(prior&&approval===digest(m.order)&&ack?.hostId==='local'&&ack.threadId===row.target,'宿主回执不匹配')
      return {stage:relay.acknowledge(m.order,ack).stage}
    }
    ok(['inspect','reserve'].includes(op),'未知指挥操作')
    if(prior&&prior.stage!=='待发送'){
      relay.check(m.order,m.ref)
      return {stage:relay.status(m.order).stage,replayed:true}
    }
    // guard.py compares these same UTF-8 snapshots under file and SQLite writer locks.
    const seal=()=>{
      const raw=path=>readFileSync(path,'utf8')
      const pin=rt.directory.db.prepare('SELECT fingerprint,choice FROM pins WHERE tid=?').get(row.target)
      return digest([raw(join(rt.dir,'config.json')),raw(join(rt.dir,'coordination.json')),raw(config().registry),
        p.leader,row.managed,row.text,row.write,row.revision,pin??null])
    }
    const verifyTarget=async()=>{
      const {index,map}=await load()
      const t=p.get('tasks',row.target)
      ok(t&&rt.board.validate(index,t)&&digest(t.ref)===digest(m.ref),'分区或会话变化')
      const route=selectRoute(map,t,{route:m.stamp})
      const next=link(row,route,t.ref,s,actor)
      ok(digest(next)===digest(m),'分项或任务版本变化')
      const live=await h.inspect(t.ref)
      const recent=await h.recent(t.id,3)
      ok(snapshot(live,recent,t).revision===row.revision,'目标进展变化，请重新核对')
      unchanged()
    }
    await verifyTarget()
    const input=await nativeInput(h,actor)
    const grant=input?digest([input,summary(row),m]):null
    if(op==='inspect')return {...summary(row),commander:actor,turn:input?.turn,inputId:input?.id,grant}
    ok(grant&&approval===grant&&activeTurn===input.turn,'缺少本轮本人明确授权或分项已变化')
    const stamp=seal()
    const reserved=await relay.reserve(m.order,m.ref,{host:h,
      authorize:token=>({token,revision:m.revision,source:'user',explicit:true}),
      validate:async()=>{
        await verifyTarget()
        ok(input.key===(await nativeInput(h,actor))?.key,'授权上下文变化')
        unchanged()
        ok(stamp===seal(),'项目配置变化')
      }})
    if(!reserved.envelope)return {stage:reserved.prior.stage,replayed:true}
    return {envelope:reserved.envelope,receipt:digest(m.order),stamp}
  }finally{b.close()}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [op,request,approval,hostId,threadId]=process.argv.slice(2)
  const rt=new Runtime(),timer=setTimeout(()=>process.exit(2),30000)
  try{
    const result=await command(rt,process.env.CODEX_THREAD_ID,{op,request,approval,activeTurn:op==='reserve'?hostId:undefined,ack:{threadId,hostId}})
    console.log(JSON.stringify(result))
  }catch(e){console.error(e.message);process.exitCode=1}
  finally{clearTimeout(timer);rt.close()}
}
