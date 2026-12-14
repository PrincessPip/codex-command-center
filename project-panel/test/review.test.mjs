import test from 'node:test'
import assert from 'node:assert/strict'
import {appendFileSync} from 'node:fs'
import {join} from 'node:path'
import {fixture} from './project-fixture.mjs'
import {Journal,digest,describe} from '../autonomy/project.mjs'
import {review,request,intact} from '../autonomy/review.mjs'

function context(test){
  const f=fixture()
  const db=new Journal(f.db);test.after(()=>db.close())
  const actor='first'
  let t=db.update(actor,f.req)
  const write=(op,x={},by=actor)=>t=db.update(by,{op,id:t.id,rev:t.rev,ticket:t.active?.ticket,...x},review)
  function start(batch='B1',thread='gpt-1'){
    write('submit',{commit:t.versions.start,batch,version:1,paths:['list.mjs'],observations:'1 < 2 && 5 > 3'})
    const {prompt}=request(t)
    const xml=prompt.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
    const text='<codex_delegation>\n  <source_thread_id>'+actor+'</source_thread_id>\n  <input>'+xml+'</input>\n</codex_delegation>'
    write('bind',{thread})
    const answer={ticket:t.active.ticket,coverage:'pass',implementation:'pass',checks:f.req.criteria.map(c=>({id:c.id,status:'pass',evidence:'sample'})),gaps:[],findings:[]}
    const transcript={thread:{id:thread,hostId:'local',kind:'codex',model:'gpt-sample'},page:{hasMore:false},
      turns:[{id:'turn',status:'completed',items:[{type:'functionCallOutput',namespace:'codex_app',name:'create_thread',output:{truncated:false,text}},
        {type:'agentMessage',phase:'final_answer',text:JSON.stringify(answer)}]}]}
    return {transcript,answer}
  }
  return {f,db,start,write,get:()=>db.read('T1')}
}
test('C01 new context, message origin, exact XML, no tool side effects',t=>{
  const {start,write}=context(t)
  const {transcript}=start()
  for(const mutate of [
    s=>s.turns.push(s.turns[0]),s=>s.page.hasMore=true,s=>s.thread.id='other',
    s=>s.turns[0].items.push({type:'commandExecution'}),s=>s.turns[0].items[0].output.truncated=true,
    s=>s.turns[0].items[0].output.text+='injected',s=>s.turns[0].items[0].output.text=s.turns[0].items[0].output.text.replace('first','other')]){
    const clone=structuredClone(transcript);mutate(clone);assert.throws(()=>write('receive',{transcript:clone}))
  }
  assert.equal(write('receive',{transcript}).result,'通过')
})
test('C02 all checks pass but coverage is incomplete',t=>{
  const {start,write}=context(t)
  const {transcript,answer}=start()
  answer.coverage='rework';answer.gaps.push('漏项')
  transcript.turns[0].items[1].text=JSON.stringify(answer)
  assert.equal(write('receive',{transcript}).result,'返修')
})
test('C03 invalid or incomplete evidence, implementation error',t=>{
  const {start,write}=context(t)
  const {transcript,answer}=start()
  function submit(x){transcript.turns[0].items[1].text=JSON.stringify(x);return write('receive',{transcript})}
  assert.throws(()=>submit({...answer,checks:[]}))
  assert.throws(()=>submit({...answer,checks:answer.checks.map(()=>answer.checks[0])}))
  answer.checks[3].status='rework'
  assert.throws(()=>submit(answer))
  answer.implementation='rework';assert.equal(submit(answer).result,'返修')
})
test('C04 archive proof and independent next batch, reject reused thread',t=>{
  const {start,write,get}=context(t)
  const {transcript}=start()
  const x=write('receive',{transcript}),old=x.rounds[0]
  assert.throws(()=>start('B2'))
  const data={ticket:old.ticket,receipt:{threadId:old.thread,archived:true},confirmed:true,reportHash:digest(old.report)}
  assert.throws(()=>write('archive',{...data,reportHash:'wrong'}))
  write('archive',data);assert.throws(()=>start('B2'))
  write('bind',{thread:'gpt-2'})
  assert.notEqual(get().active.ticket,old.ticket)
  assert.throws(()=>write('receive',{transcript}))
  assert.equal(get().rounds[0].archive,'已归档')
})
test('C05 no stale receipt, freeze scope, missing proof, blocked and file drift',t=>{
  const {start,write,get,f}=context(t)
  const {transcript,answer}=start()
  assert.throws(()=>write('transfer',{to:'other'}),/冻结/)
  assert.throws(()=>write('revise'),/冻结/)
  assert.throws(()=>write('receive',{transcript,ticket:'old'}))
  const damaged=structuredClone(transcript)
  damaged.turns[0].items[1].text=JSON.stringify({...answer,ticket:'old'})
  assert.throws(()=>write('receive',{transcript:damaged}))
  answer.checks[0].evidence=''
  damaged.turns[0].items[1].text=JSON.stringify(answer)
  assert.throws(()=>write('receive',{transcript:damaged}))
  const current=get();assert(intact(current,current.active))
  // Simulate out-of-band drift in an isolated fixture. No real delivery is active.
  appendFileSync(join(f.repo,'list.mjs'),'// drift')
  assert.equal(write('receive',{transcript}).result,'失效')
  const c=context(t);c.start()
  assert.equal(c.write('blocked',{reason:'无可用独立验收会话'}).result,'受阻')
})
test('C06 handoff reads archived reports outside chat',t=>{
  const {start,write,f}=context(t)
  const {transcript}=start()
  const x=write('receive',{transcript}),r=x.rounds[0]
  write('archive',{ticket:r.ticket,receipt:{threadId:r.thread,archived:true},confirmed:true,reportHash:digest(r.report)})
  assert.throws(()=>write('transfer',{commit:x.versions.start,to:r.thread,next:'继续',version:1}))
  write('transfer',{commit:x.versions.start,to:'second',next:'核对证据',version:1})
  const db=new Journal(f.db);t.after(()=>db.close())
  const y=db.read('T1');assert.equal(y.owner,'second');assert.equal(y.rounds[0].report.checks.length,4)
  assert.match(describe(y),/已归档/)
})
