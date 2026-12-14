import test from 'node:test'
import assert from 'node:assert/strict'
import {fixture} from './project-fixture.mjs'
import {Journal,digest} from '../autonomy/project.mjs'
import {request,review} from '../autonomy/review.mjs'
import {advance} from '../autonomy/flow.mjs'

function sample(t){
  const f=fixture(),db=new Journal(f.db)
  t.after(()=>db.close())
  const actor='owner',call=(op,x)=>db.update(actor,{...x,op},review)
  const init=call('create',f.req)
  const a=call('submit',{id:'T1',rev:1,commit:init.versions.start,paths:['list.mjs'],batch:'B01',version:1,observations:'1 < 2'})
  const ticket=a.active.ticket
  const cli=async(op,x)=>{
    const t=db.read('T1')
    if(op==='show')return t
    if(op==='packet')return request(t)
    if(op==='report'){
      const r=t.rounds.at(-1)
      return {...r,revision:t.rev,reportHash:digest(r.report)}
    }
    const y=call(op,x);return {rev:y.rev,thread:y.active?.thread,ticket:y.active?.ticket}
  }
  let created=0,msg='',waits=0
  const id='pilot'
  const answer=JSON.stringify({ticket,coverage:'pass',implementation:'pass',findings:[],gaps:[],checks:f.req.criteria.map(c=>({id:c.id,status:'pass',evidence:'local test'}))})
  const wrap=value=>({content:[{text:JSON.stringify(value)}]})
  const tools={
    mcp__codex_app__create_thread:q=>{created++;msg=q.prompt.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');return wrap({threadId:id,hostId:'local'})},
    mcp__codex_app__wait_threads:()=>wrap({timedOut:++waits===1}),
    mcp__codex_app__read_thread:()=>wrap({thread:{id,kind:'codex',model:'gpt-sample',hostId:'local'},page:{hasMore:false},turns:[
      {id:'turn',status:'completed',items:[{type:'functionCallOutput',name:'create_thread',namespace:'codex_app',output:{truncated:false,text:'<codex_delegation>\n  <source_thread_id>owner</source_thread_id>\n  <input>'+msg+'</input>\n</codex_delegation>'}},
        {type:'agentMessage',phase:'final_answer',text:answer}]}]}),
    mcp__codex_app__set_thread_archived:x=>wrap({archived:true,threadId:x.threadId}),
    mcp__codex_app__list_threads:()=>wrap({threads:[{id}]})
  }
  return {tools,cli,ticket,approve:()=>true,count:()=>created}
}
test('native adapter waits for authorization, resumes timeout, checks archived readback',async t=>{
  const a=sample(t)
  assert.equal((await advance({...a,approve:()=>false})).state,'待确认创建')
  assert.equal(a.count(),0)
  assert.equal((await advance(a)).state,'等待原会话')
  assert.equal((await advance({...a,approve:()=>false})).state,'待确认归档')
  assert.equal((await advance(a)).archive,'已归档')
  assert.equal((await advance(a)).status,'通过')
  assert.equal(a.count(),1)
})
test('native adapter never retries an uncertain creation',async t=>{
  const a=sample(t)
  a.tools.mcp__codex_app__create_thread=()=>{throw Error('timeout')}
  await assert.rejects(advance(a),/timeout/)
  assert.equal((await advance(a)).state,'需核对创建结果')
})
