// Native Codex adapter. The active project session supplies its own host tools,
// project CLI and approval check. The browser and ordinary Node tests have no tools.
import {markedSimulation} from './provenance.mjs'
export async function advance({tools,cli,approve,ticket}) {
  const call=async(name,args)=>{
    const r=await tools['mcp__codex_app__'+name](args)
    if(r.isError)throw Error('宿主未确认 '+name+'，请按原票号核对')
    return JSON.parse(r.content[0].text)
  }
  let t=await cli('show')
  const update=async(op,data={})=>{
    const x=await cli(op,{id:t.id,rev:t.rev,ticket,...data})
    t.rev=x.rev;return x
  }
  if(!ticket||ticket!==(t.active?.ticket??t.rounds.at(-1)?.ticket))throw Error('轮次已变化')
  if(t.active){
    let id=t.active.thread
    if(!id){
      if(t.active.reserved)return {state:'需核对创建结果'}
      const args=await cli('packet')
      if(!await approve('create',ticket,args))return {state:'待确认创建'}
      const lock=await update('reserve')
      if(lock.ticket!==ticket)return {state:'冻结已失效'}
      const created=await call('create_thread',args)
      if(created.hostId!=='local'||!created.threadId)throw Error('请核对新会话的宿主')
      id=created.threadId
      const bound=await update('bind',{thread:id})
      if(bound.thread!==id)return {state:'检查会话绑定',id}
    }
    const ref={hostId:'local',threadId:id}
    const w=await call('wait_threads',{targets:[ref],timeoutMs:20000})
    if(w.timedOut)return {state:'等待原会话',id}
    const r=await call('read_thread',{...ref,includeOutputs:true,turnLimit:4,itemLimit:100,maxOutputCharsPerItem:20000})
    if(r.turns?.[0]?.status!=='completed')return {state:'检查执行状态',id}
    const transcript={simulated:markedSimulation(r,r.thread,...r.turns),thread:{hostId:r.thread.hostId,id:r.thread.id,kind:r.thread.kind,model:r.thread.model},page:r.page,
      turns:r.turns.map(turn=>({id:turn.id,status:turn.status,durationMs:turn.durationMs,error:turn.error,
        items:turn.items.map(i=>i.type==='reasoning'?{type:i.type}:i)}))}
    await update('receive',{transcript})
  }
  const result=await cli('report')
  if(result.ticket!==ticket||result.revision!==t.rev)throw Error('报告版本已变化')
  if(result.archive!=='待归档')return result
  if(!result.inputHash||!result.answerHash||!result.report||!result.thread)return {state:'请核对异常会话',result}
  if(!await approve('archive',ticket,result))return {state:'待确认归档',result}
  const receipt=await call('set_thread_archived',{threadId:result.thread,hostId:'local',source:'codex',archived:true})
  const page=await call('list_threads',{mode:'history',archived:true,hostId:'local',limit:10})
  if(!page.threads.some(x=>(x.id??x.threadId)===result.thread))return {state:'待核对归档',result}
  await update('archive',{receipt,confirmed:true,reportHash:result.reportHash})
  return cli('report')
}

// Resume the same two requests after a timeout. The host supplies approval and
// an owner-written summary. Neither reviewer receives the other's output.
export async function assess({tools,cli,approve,caseId,summarize}){
  const host=async(name,args)=>{
    const res=await tools['mcp__codex_app__'+name](args)
    if(res.isError)throw Error('请核对原请求 '+name)
    return JSON.parse(res.content[0].text)
  }
  let t=await cli('show')
  if(!caseId||caseId!==t.pause?.id)throw Error('非当前裁决')
  const write=async(op,data)=>{
    await cli(op,{id:t.id,rev:t.rev,caseId,...data})
    t=await cli('show')
    if(t.pause?.id!==caseId)throw Error('裁决已变化')
  }
  if(!t.pause.materials)return {state:'待准备材料'}
  const roles=['technical','value']
  for(const role of roles){
    const a=t.pause.reviews[role]
    if(a?.thread)continue
    if(a)return {state:'需核对创建结果',role}
    const args=await cli('consult',null,role)
    if(!await approve('create',caseId,args))return {state:'等待宿主授权'}
    await write('reserveCase',{role})
    const c=await host('create_thread',args)
    if(c.hostId!=='local'||!c.threadId)throw Error('研判宿主不符')
    await write('bindCase',{role,thread:c.threadId})
  }
  for(const role of roles){
    let a=t.pause.reviews[role]
    if(a.archived)continue
    const ref={threadId:a.thread,hostId:'local'}
    if(!a.report){
      if((await host('wait_threads',{targets:[ref],timeoutMs:20000})).timedOut)return {state:'等待研判',role}
      const transcript=await host('read_thread',{...ref,includeOutputs:true,turnLimit:4,itemLimit:100,maxOutputCharsPerItem:20000})
      await write('receiveCase',{role,transcript})
      a=t.pause.reviews[role]
    }
    if(!await approve('archive',caseId,a))return {state:'等待归档授权',role}
    const receipt=await host('set_thread_archived',{...ref,source:'codex',archived:true})
    const page=await host('list_threads',{mode:'history',archived:true,hostId:'local',limit:10})
    const confirmed=page.threads.some(x=>(x.id??x.threadId)===a.thread)
    const {digest}=await import('./project.mjs')
    await write('archiveCase',{role,receipt,confirmed,reportHash:digest(a.report)})
  }
  if(!t.pause.summary&&summarize){
    const {agreement,difference,cost,risk,recommendation}=await summarize(t.pause)
    await write('summarize',{agreement,difference,cost,risk,recommendation})
  }
  return {state:t.result,summary:t.pause.summary}
}

export async function progress(options){
  const t=await options.cli('show')
  if(t.pause&&t.rounds.at(-1).archive==='已归档')return assess({...options,caseId:t.pause.id})
  const result=await advance({...options,ticket:options.ticket??t.active?.ticket??t.rounds.at(-1)?.ticket})
  const after=await options.cli('show')
  return after.pause&&result.archive==='已归档'?assess({...options,caseId:after.pause.id}):result
}
