import test from 'node:test'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {writeFileSync,renameSync} from 'node:fs'
import {uuid} from '../panel.mjs'
import {head} from '../autonomy/project.mjs'
import {command} from '../autonomy/commander.mjs'
import {relayViaCodex} from '../autonomy/codex-host.mjs'
import {managed} from './managed-fixture.mjs'
async function setup(t,...args){
  const x=await managed(...args)
  t.after(()=>x.close())
  return x
}
const issued=async x=>{
  const id=(await x.prepare()).rows[0].id
  return {id,grant:(await x.inspect(id)).grant}
}
test('L1+L3 shared workspace, explicit task, no token to web, exact claim and archived receipt after restart',async t=>{
  const x=await setup(t,true,true),{f,a}=x
  const state=await f.state()
  assert.equal(state.directory.threads.find(r=>r.id===a.id).project,'workspace')
  assert.deepEqual(state.directory.routes[a.id].map(r=>r.task).sort(),['T1','T2'])
  for(const route of [undefined,'fake']){
    const r=x.args()
    r.parts[0].route=route
    await assert.rejects(x.prepare(r),/任务/)
  }
  const req=x.args('T2')
  const prepared=await x.prepare(req),id=prepared.rows[0].id
  assert.deepEqual(prepared.rows[0].managed,{project:'notes',task:'T2'})
  assert.doesNotMatch(JSON.stringify(prepared),/token|send_message_to_thread|binding|grant|reservedRev/)
  await assert.rejects(x.prepare(req))
  const view=await x.inspect(id)
  assert.equal(view.task,'T2')
  assert.equal(x.sent.length,0)
  await f.r.run({op:'sent',batch:req.batch})
  assert.equal((await x.stateOf(id)).state,'sent')
  assert.equal((await x.send(id,view.grant)).stage,'已投递')
  assert.match(x.sent[0].prompt,/只分析，不改文件/)
  assert.equal((await x.stateOf(id)).state,'delivered')
  f.reopen()
  assert.equal((await x.send(id,view.grant)).replayed,true)
  assert.equal(x.sent.length,1)
  const cli=op=>x.cli(op,x.sent[0],'T2')
  assert.equal(cli('claim').claim,true)
  assert.equal(cli('claim').claim,false)
  assert.equal((await x.stateOf(id)).state,'received')
  cli('executed')
  assert.equal((await x.stateOf(id)).state,'executed')
  x.pass('WRONG-ID','T2')()
  assert.equal((await x.stateOf(id)).state,'executed')
  const archive=x.pass(id,'T2')
  assert.equal((await x.stateOf(id)).state,'executed')
  archive()
  f.reopen()
  const done=await x.stateOf(id)
  assert.equal(done.state,'accepted')
  assert.ok(done.ticket)
  assert.doesNotMatch(JSON.stringify(done),/token|binding|grant|reservedRev/)
  x.s.relay=false;x.settings()
  assert.equal((await x.stateOf(id)).state,'unknown')
})
test('L2 wrong actor, untrusted input, stale or missing approval, edited text and closure',async t=>{
  const x=await setup(t),{f}=x,{id,grant}=await issued(x)
  await assert.rejects(command(f.r,x.a.id,{op:'inspect',request:id}),/固定指挥/)
  await assert.rejects(f.r.run({op:'reserve',request:id,approval:grant}),/不支持/)
  await assert.rejects(relayViaCodex(x.port,id,{grant,source:'app',explicit:true}))
  for(const value of ['【受管分项草稿】','本轮仅讨论或拆分','[面板连接 id]','codex-untrusted-app-input:','<codex_delegation>']){
    x.input(value)
    assert.equal((await x.inspect(id)).grant,null)
    await assert.rejects(x.send(id,grant))
  }
  x.input('好的',{text_elements:[{placeholder:'codex-untrusted-app-input:1'}]})
  assert.equal((await x.inspect(id)).grant,null)
  x.input()
  f.data.get(f.leader.id).status='completed'
  assert.equal((await x.inspect(id)).grant,null)
  x.input()
  await assert.rejects(x.send(id,grant))
  const newer=(await x.inspect(id)).grant
  const prev=f.p.get('orders',id)
  f.p.put('orders',{...prev,text:'追加其他操作'})
  await assert.rejects(x.send(id,newer))
  f.p.put('orders',{...prev,write:true})
  await assert.rejects(x.send(id,newer))
  f.p.put('orders',prev)
  await f.r.run({op:'resolve',id})
  await assert.rejects(x.send(id,newer),/关闭/)
  assert.equal(x.sent.length,0)
})
test('L2 reader interruption requires same live desktop turn',async t=>{
  const x=await setup(t),{f}=x
  const current=f.data.get(f.leader.id)
  current.status='interrupted'
  const id=(await x.prepare()).rows[0].id
  assert.equal((await x.inspect(id)).grant,null)
  const live={status:'inProgress',id:uuid(),items:current.items}
  x.port.mcp__codex_app__read_thread=async()=>({content:[{text:JSON.stringify({thread:{id:f.leader.id,kind:'codex',hostId:'local'},turns:[live]})}]})
  assert.equal((await x.inspect(id)).grant,null)
  live.id=current.id
  const {grant}=await x.inspect(id)
  assert.ok(grant)
  live.status='completed'
  await assert.rejects(x.send(id,grant))
  live.status='inProgress'
  assert.equal((await x.send(id,grant)).stage,'已投递')
  assert.equal(x.sent.length,1)
})
for(const failure of ['disable','close','transfer','sync-off','target-revision']){
  test('L2 change after reservation but before project gate: '+failure,async t=>{
    const x=await setup(t),{f,s}=x
    const {id,grant}=await issued(x)
    const raw=x.port.exec_command
    let attempts=0
    x.port.exec_command=async args=>{
      const r=await raw(args)
      if(!args.tty&&JSON.parse(r.output).envelope){
        attempts++
        if(failure==='disable'){s.relay=false;x.settings()}
        if(failure==='target-revision')f.p.put('tasks',{...f.p.get('tasks',x.a.id),revision:'changed'})
        if(failure==='sync-off'){s.sync=false;x.settings()}
        if(failure==='close')f.p.resolve({id})
        if(failure==='transfer')x.mutate('transfer',{to:uuid(),commit:head(s.repo),version:1,next:'交接'})
      }
      return r
    }
    assert.equal((await x.send(id,grant)).stage,'待核对')
    assert.equal(attempts,1)
    assert.equal(x.sent.length,0)
    s.sync=s.relay=true;x.settings()
    f.reopen()
    try{await x.send(id,grant)}catch{}
    assert.equal(x.sent.length,0)
  })
}
test('L2 delayed grant is never used, original number retained',async t=>{
  const x=await setup(t)
  const {id,grant}=await issued(x),write=x.port.write_stdin
  x.port.write_stdin=async args=>{
    const result=await write(args)
    if(args.chars.startsWith('GO'))result.output='GATE-HELD-'+(Date.now()-1)
    return result
  }
  assert.equal((await x.send(id,grant)).stage,'待核对')
  assert.equal((await x.send(id,grant)).replayed,true)
  assert.equal(x.sent.length,0)
})
test('L2 gate releases after issuing the send, serializing switch, closure and transfer',async t=>{
  const x=await setup(t),{f,s}=x
  const {id,grant}=await issued(x)
  const send=x.port.mcp__codex_app__send_message_to_thread
  const transfer=()=>x.mutate('transfer',{to:uuid(),commit:head(s.repo),version:1,next:'交接'})
  let checks=0
  f.p.db.exec('PRAGMA busy_timeout=20')
  x.j.db.exec('PRAGMA busy_timeout=20')
  x.port.mcp__codex_app__send_message_to_thread=async args=>{
    s.relay=false
    assert.throws(()=>x.settings(),/EBUSY|EPERM|EACCES/)
    assert.throws(()=>f.p.resolve({id}),/locked/)
    assert.throws(transfer,/locked/)
    checks++
    return send(args)
  }
  assert.equal((await x.send(id,grant)).stage,'已投递')
  assert.equal(checks,1)
  assert.equal(x.sent.length,1)
  f.p.resolve({id})
  transfer()
  x.settings()
  assert.equal(f.p.get('orders',id).state,'closed')
})
for(const failure of ['interrupted','replaced','unreadable','error-result','same-turn-revoke','missing-user','guard-exit']){
  test('L2 after envelope, before native send: '+failure+' blocks delivery and replay',async t=>{
    const x=await setup(t),{f}=x
    const live=f.data.get(f.leader.id)
    live.status='interrupted' // normal observation by the separate read-only process
    let late=0
    const transport=x.port.exec_command,read=x.port.mcp__codex_app__read_thread
    let reserved=false
    x.port.exec_command=async args=>{
      const r=await transport(args)
      if(!args.tty&&JSON.parse(r.output).envelope)reserved=true
      return r
    }
    x.port.mcp__codex_app__read_thread=async args=>{
      const data=JSON.parse((await read(args)).content[0].text)
      const turn=data.turns[0]
      turn.status='inProgress'
      if(reserved){
        late++
        if(failure==='guard-exit')x.port.killGate()
        if(failure==='same-turn-revoke')turn.items.push({type:'userMessage',id:uuid(),content:[{type:'text',text:'撤销本次发送授权'}]})
        if(failure==='missing-user')turn.items=[]
        if(failure==='interrupted')turn.status='interrupted'
        if(failure==='replaced')turn.id=uuid()
        if(failure==='unreadable')throw Error('desktop lost')
        if(failure==='error-result')return {isError:true}
      }
      return {content:[{text:JSON.stringify(data)}]}
    }
    const {id,grant}=await issued(x)
    assert.equal((await x.send(id,grant)).stage,'待核对')
    assert.ok(reserved)
    assert.equal(late,1)
    f.reopen()
    assert.equal((await x.stateOf(id)).state,'unknown')
    assert.equal((await x.send(id,grant)).replayed,true)
    assert.equal(x.sent.length,0)
  })
}
test('L2 long live turn, verify user on previous page and recheck newest page for revocation',async t=>{
  const x=await setup(t),{f}=x
  const live=f.data.get(f.leader.id),anchor={type:'commandExecution',id:uuid()}
  let last=false,late=0
  x.port.mcp__codex_app__read_thread=async({threadId,itemCursor})=>{
    const result=data=>({content:[{text:JSON.stringify(data)}]})
    if(itemCursor){
      assert.equal(itemCursor,'back')
      last=true
      return result({threadId,turnId:live.id,items:live.items})
    }
    const items=[anchor]
    if(last&&x.calls.at(-1)==='reserve'){
      items.push({type:'userMessage',id:uuid(),content:[{type:'text',text:'停'}]})
      late++
    }
    last=false
    return result({thread:{id:threadId,hostId:'local',kind:'codex'},turns:[{...live,items,nextItemCursor:'back'}]})
  }
  const {id,grant}=await issued(x)
  assert.ok(grant)
  assert.equal((await x.send(id,grant)).stage,'待核对')
  assert.equal(late,1)
  assert.equal(x.sent.length,0)
})
test('L2 change between authorization and final reserve prevents send',async t=>{
  const x=await setup(t),{f}=x,{id,grant}=await issued(x)
  const h=f.p.host,read=h.recent.bind(h)
  let n=0
  h.recent=async(actor,...args)=>{
    if(actor===f.leader.id&&++n===3)f.p.resolve({id})
    return read(actor,...args)
  }
  await assert.rejects(x.send(id,grant),/关闭/)
  assert.equal(x.sent.length,0)
})
test('L3 native timeout, concurrent retry, restart and forged old chat receipt',async t=>{
  const x=await setup(t),{f}=x,{id,grant}=await issued(x)
  x.port.mcp__codex_app__send_message_to_thread=async msg=>{x.sent.push(msg);throw Error('timeout')}
  await Promise.allSettled([x.send(id,grant),x.send(id,grant)])
  assert.equal(x.sent.length,1)
  f.reopen()
  assert.equal((await x.send(id,grant)).stage,'待核对')
  assert.equal(x.sent.length,1)
  f.advance(x.a)
  f.data.get(x.a.id).items[0].text='【已执行 '+id+'】'
  assert.equal((await x.stateOf(id)).state,'unknown')
  assert.equal(x.cli('claim').claim,true)
  assert.equal((await x.stateOf(id)).state,'received')
})
test('L1+L2 target, switch, account, assignment and ledger changes fail closed',async t=>{
  const x=await setup(t),{f,s}=x,{id,grant}=await issued(x)
  const fail=()=>assert.rejects(x.send(id,grant))
  const orig=s.host
  s.host='another';x.settings();await fail()
  s.host=orig;s.relay=false;x.settings();await fail()
  s.relay=true;x.settings()
  const cwd=x.a.cwd
  x.a.cwd=f.mirror.cwd;await fail()
  x.a.cwd=cwd;f.advance(x.a);await fail()
  x.mutate('transfer',{to:uuid(),commit:head(s.repo),version:1,next:'接手'})
  await fail()
  assert.equal((await x.stateOf(id)).state,'unknown')
  writeFileSync(join(x.dir,'coordination.json'),'{"projects":[]}')
  await assert.rejects(x.prepare(x.args()))
  assert.equal(x.sent.length,0)
})
test('L1+L4 ordinary project still uses original path, queued task cannot drift, mixed instructions separate',async t=>{
  const x=await setup(t,true),{f}=x
  const m=f.mirror,dir=(await f.state()).directory
  await f.focus(dir.threads.find(v=>v.id===m.id))
  const ordinary={target:m.id,text:'整理归档',mode:'read',revision:f.p.get('tasks',m.id).revision}
  const id=uuid(),req=x.args('T2'),part=req.parts[0]
  await f.r.run({op:'queue',action:'add',id,...part})
  Object.assign(part,{qid:id,queuedText:part.text})
  const wrong=structuredClone(req)
  wrong.parts[0].route=x.args().parts[0].route
  await assert.rejects(x.prepare(wrong),/排队项/)
  req.parts.push(ordinary)
  const {rows,prompt}=await x.prepare(req)
  assert.equal(rows[1].managed,undefined)
  const legacy=JSON.parse(prompt.split('\n').at(-1))
  assert.deepEqual(legacy.map(v=>v.threadId),[m.id])
  assert.ok(!legacy[0].prompt.includes(part.text))
  assert.equal(x.sent.length,0)
})

test('missing config blocks a pending claim without consuming the request',async t=>{
  const x=await setup(t),{id,grant}=await issued(x)
  assert.equal((await x.send(id,grant)).stage,'已投递')
  const config=join(x.dir,'config.json'),saved=config+'.bak'
  renameSync(config,saved)
  try {
    assert.throws(()=>x.cli('claim'))
  } finally {renameSync(saved,config)}
  assert.equal(x.cli('claim').claim,true)
  assert.equal(x.cli('claim').claim,false)
})
