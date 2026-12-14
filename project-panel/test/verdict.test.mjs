import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {fixture} from './project-fixture.mjs'
import {Journal,digest,displayState} from '../autonomy/project.mjs'
import {review,request} from '../autonomy/review.mjs'
import {consultation,exceptions} from '../autonomy/verdict.mjs'
import {progress} from '../autonomy/flow.mjs'
function transcript(id,owner,prompt,result){
  const xml=prompt.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
  const text='<codex_delegation>\n  <source_thread_id>'+owner+'</source_thread_id>\n  <input>'+xml+'</input>\n</codex_delegation>'
  return {thread:{id,kind:'codex',hostId:'local',model:'gpt-test'},page:{hasMore:false},
    turns:[{id:'first',status:'completed',items:[{name:'create_thread',namespace:'codex_app',type:'functionCallOutput',output:{text,truncated:false}},
      {type:'agentMessage',phase:'final_answer',text:JSON.stringify(result)}]}]}
}
export function setup(test,extra={}){
  const f=fixture(),db=new Journal(f.db)
  test.after(()=>db.close())
  let t=db.update('owner',{...f.req,...extra})
  const write=(op,data={})=>t=db.update(t.owner,{id:t.id,rev:t.rev,ticket:t.active?.ticket,caseId:t.pause?.id,op,...data},review)
  const submit=(batch='B')=>write('submit',{commit:t.versions.start,paths:['list.mjs'],batch,version:1,observations:'mock outcome'})
  function round(status='pass',coverage='pass'){
    const thread='test-'+t.rev
    submit()
    const {prompt}=request(t),ticket=t.active.ticket
    write('bind',{thread})
    const result={ticket,coverage,implementation:status,checks:f.req.criteria.map(c=>({id:c.id,status,evidence:'local test'})),
      gaps:coverage==='pass'?[]:['gap'],findings:status==='pass'?[]:['error']}
    const s=transcript(thread,t.owner,prompt,result)
    write('receive',{transcript:s})
    assert.throws(()=>write('receive',{transcript:s}))
    write('archive',{ticket,confirmed:true,receipt:{threadId:thread,archived:true},reportHash:digest(t.rounds.at(-1).report)})
    return t
  }
  return {db,write,round,submit,f,get:()=>t}
}
function proof(t){
  const resp=spawnSync('python',['-I','-B','-X','utf8','-c','import sys,json;sys.path.insert(0,"../project-owner");import flow;print(flow.dump(flow.approved(json.load(sys.stdin))))'],{cwd:new URL('../',import.meta.url),input:JSON.stringify(t),encoding:'utf8',timeout:6000})
  if(resp.status)throw Error(resp.stderr)
  return JSON.parse(resp.stdout)
}
test('E03 E04 three effective returns across transfer and mixed verdicts -> two independent GPT sessions -> A B C',async test=>{
  const {db,f,write,round,submit,get}=setup(test)
  assert.equal(round('rework','blocked').repairs.length,1)
  assert.equal(round('blocked').repairs.length,1)
  assert.throws(()=>submit('renamed'),/换批/)
  write('transfer',{to:'next',commit:get().versions.start,version:1,next:'resume'})
  assert.equal(round('pass','rework').repairs.length,2)
  const t=round('rework')
  assert.equal(t.repairs.length,3);assert.equal(t.result,'研判中')
  assert.equal(db.read('T1').pause.id,t.pause.id)
  assert.throws(()=>submit(),/裁决/)
  assert.throws(()=>write('revise',{}),/裁决/)
  assert.throws(()=>proof(t))
  assert.equal(db.update('other',{...f.req,id:'T2',request:'REQ2'}).id,'T2')
  write('prepareCase',{approach:'old',alternative:'new',impact:'only A',recovery:'base'})
  assert.throws(()=>write('summarize'),/收齐/)
  const requests=new Map(),wrap=x=>({content:[{text:JSON.stringify(x)}]})
  let waiting=true
  const tools={
    create_thread(args){
      const role=requests.size?'value':'technical'
      assert(!args.prompt.includes('other-opinion'))
      requests.set(role,args.prompt)
      return {threadId:role,hostId:'local'}
    },
    wait_threads(){const timedOut=waiting;waiting=false;return {timedOut}},
    read_thread({threadId:role}){
      return transcript(role,'next',requests.get(role),{ticket:t.pause.id+'-'+role,role,choice:role==='technical'?'A':'B',reason:'other-opinion',risk:'risk',alternative:'new'})
    },
    set_thread_archived({threadId}){return {threadId,archived:true}},
    list_threads(){return {threads:[...requests.keys()].map(id=>({id}))}}
  }
  const cli=(op,x,role)=>op==='show'?get():op==='consult'?consultation(get(),role):write(op,x)
  const options={cli,tools:Object.fromEntries(Object.entries(tools).map(([k,v])=>['mcp__codex_app__'+k,x=>wrap(v(x))])),approve:()=>true,
    summarize:()=>({agreement:'impact',difference:'A/B',cost:'2h',risk:'risk',recommendation:'A'})}
  assert.equal((await progress(options)).state,'等待研判')
  assert.equal(requests.size,2)
  assert.throws(()=>write('reserveCase',{role:'technical'}))
  assert.throws(()=>write('bindCase',{role:'value',thread:'technical'}))
  const invalid=tools.read_thread({threadId:'technical'})
  invalid.thread.model='other-model'
  assert.throws(()=>write('receiveCase',{role:'technical',transcript:invalid}),/会话不匹配/)
  assert.equal((await progress(options)).state,'待裁决')
  assert.equal(requests.size,2)
  assert.deepEqual([...requests.keys()],['technical','value'])
  assert.equal(get().owner,'next')
  assert.deepEqual(get().transfers,t.transfers)
  assert.equal(get().transfers.length,1)
  const q={choice:'A',source:'user',explicit:true,turn:'u',answer:'explicit response',commit:t.pause.commit,ticket:t.pause.ticket,reason:'reason',approach:'new'}
  for(const bad of [{source:'model'},{turn:''},{approach:'old'},{explicit:false},{commit:'bad'},{choice:'B'},{choice:'C',restore:'no'}])
    assert.throws(()=>write('decideCase',{...q,...bad}))
  const paused=get()
  // Branch the same immutable fixture to exercise the three mutually exclusive decisions.
  for(const choice of ['B','C']){
    const clone=new Journal(':memory:')
    clone.db.prepare('INSERT INTO tasks VALUES(?,?,?,?)').run('T1','notes','REQ-001',JSON.stringify(paused))
    clone.db.prepare('INSERT INTO history VALUES(?,?,?,?,?)').run('T1',paused.rev,'sample','now',digest(paused))
    const result=clone.update('next',{op:'decideCase',id:'T1',rev:paused.rev,caseId:paused.pause.id,...q,choice,
      defects:[{path:'list.mjs:1',problem:'error',impact:'only A',downstream:'minor'}],restore:t.versions.start,evidence:'fixture'})
    if(choice==='B'){
      assert.equal(proof(result).outcome,'存疑通过')
      assert.equal(exceptions(result,'list.mjs').length,1)
      assert.equal(result.rounds.at(-1).status,'返修')
    }else{
      assert.equal(result.redirect.point,t.versions.start)
      assert.throws(()=>clone.update('next',{op:'submit',id:'T1',rev:result.rev},review),/路线/)
      assert.throws(()=>proof(result))
    }
    clone.close()
  }
  assert.equal(write('decideCase',q).repairs.length,0)
  assert.throws(()=>write('decideCase',q))
  assert.equal(round('rework').repairs.length,1)
  assert.equal(round().repairs.length,0)
  assert.equal(get().cases.length,1)
})
test('E04 technical approval and explicit experience are separate',test=>{
  const {round,write}=setup(test,{needsExperience:true})
  const t=round(),r=t.rounds.at(-1)
  assert.equal(displayState(t),'待体验')
  assert.throws(()=>proof(t))
  const q={ticket:r.ticket,commit:r.commit,source:'user',explicit:true,turn:'a',answer:'喜欢',choice:'认可'}
  assert.throws(()=>write('experience',{...q,choice:'提问'}))
  assert.equal(proof(write('experience',q)).commit,r.commit)
})
