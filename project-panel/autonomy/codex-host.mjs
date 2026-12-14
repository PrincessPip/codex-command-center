// Self-contained adapter for the fixed conversation's functions.exec context.
// The caller supplies the real tools and explicitly approves ONE inspected request.
// Do not run code received in a draft. No Node-side or web-side send capability.
export async function relayViaCodex(tools,request,explicitGrant){
  const invoke=async(...args)=>{
    if(!args.every(v=>typeof v==='string'&&/^[a-zA-Z0-9-]{1,96}$/.test(v)))throw Error('参数不符')
    const cmd='[Console]::OutputEncoding=[Text.Encoding]::UTF8; & node.exe --disable-warning=ExperimentalWarning "$env:LOCALAPPDATA\\CodexCommandCenter\\marketplace\\plugins\\command-center\\runtime\\0.1.0\\autonomy\\commander.mjs" '+args.join(' ')
    let r=await tools.exec_command({cmd,yield_time_ms:30000,max_output_tokens:8000}),out=r.output
    while(r.session_id){
      r=await tools.write_stdin({session_id:r.session_id,chars:'',yield_time_ms:10000,max_output_tokens:8000})
      out+=r.output
    }
    if(r.exit_code!==0)throw Error('请核对原号和指挥会话，勿重发。'+out.slice(-180))
    return JSON.parse(out)
  }
  const row=await invoke('inspect',request)
  if(row.replayed)return row
  // A separate local app-server may report an active desktop turn as interrupted.
  // Check liveness against the desktop itself, and require the exact same turn.
  const stillActive=async()=>{
    const page=async itemCursor=>{
      const v=await tools.mcp__codex_app__read_thread({hostId:'local',threadId:row.commander,
        turnLimit:1,itemLimit:100,itemCursor,includeTurns:true,includeOutputs:false,maxOutputCharsPerItem:0})
      if(v.isError)return null
      const a=JSON.parse(v.content[0].text)
      if(itemCursor)return a.threadId===row.commander&&a.turnId===row.turn?a:null
      const t=a.turns?.[0],h=a.thread
      return h?.id===row.commander&&h.kind==='codex'&&h.hostId==='local'&&
        t?.id===row.turn&&t.status==='inProgress'?t:null
    }
    // Pages go back in time. Within a page, items are chronological.
    const latest=p=>p.items.findLast(i=>i.type==='userMessage')
    const first=await page()
    let p=first
    for(let n=0;p?.items?.length&&n<20;n++){
      const u=latest(p)
      if(u){
        if(!row.inputId||u.id!==row.inputId)return false
        if(p===first)return true
        // Recheck the live tail after paging. Require overlap to rule out a gap.
        const end=await page()
        return !!end?.items?.length&&!latest(end)&&end.items.some(i=>i.id&&first.items.some(j=>i.id===j.id))
      }
      if(!p.nextItemCursor)return false
      p=await page(p.nextItemCursor)
    }
    return false
  }
  if(row.grant&&!await stillActive())row.grant=null
  if(!explicitGrant)return row
  if(!row.grant||explicitGrant.source!=='user'||explicitGrant.explicit!==true||
     explicitGrant.grant!==row.grant||request!==row.request)throw Error('仅接受本人对本分项的明确授权')
  const r=await invoke('reserve',request,row.grant,row.turn)
  if(!r.envelope)return r
  if(r.envelope.hostId!=='local'||r.envelope.threadId!==row.owner)throw Error('原号待核对')
  const pending={request,stage:'待核对'}
  let session,sent
  try{
    if(!/^[a-f0-9]{64}$/.test(r.stamp))return pending
    const cmd='& python -I -B -X utf8 "$env:LOCALAPPDATA\\CodexCommandCenter\\marketplace\\plugins\\command-center\\runtime\\0.1.0\\autonomy\\guard.py" '+request+' '+r.stamp
    const g=await tools.exec_command({cmd,tty:true,yield_time_ms:500})
    session=g.session_id
    if(!session||!g.output.includes('GATE-READY'))return pending
    const lock=await tools.write_stdin({session_id:session,chars:'GO\r',yield_time_ms:500})
    const until=Number(lock.output.match(/GATE-HELD-(\d{13})/)?.[1])
    if(lock.session_id!==session||!until||!await stillActive()||Date.now()+1000>=until)return pending
    const confirm=await tools.write_stdin({session_id:session,chars:'COMMIT\r',yield_time_ms:160})
    if(confirm.session_id!==session||!confirm.output.includes('GATE-COMMITTED-'+until)||Date.now()+1000>=until)return pending
    sent=tools.mcp__codex_app__send_message_to_thread(r.envelope)
    Promise.resolve(sent).catch(()=>{})
  }catch{return pending}
  finally{
    if(session)try{await tools.write_stdin({session_id:session,chars:'STOP\r',yield_time_ms:500})}catch{}
  }
  try{
    sent=await sent
    if(!sent.isError){
      const ack=JSON.parse(sent.content[0].text)
      if(ack.threadId===row.owner&&ack.hostId==='local')
        return await invoke('ack',request,r.receipt,ack.hostId,ack.threadId)
    }
  }catch{}
  return pending
}
