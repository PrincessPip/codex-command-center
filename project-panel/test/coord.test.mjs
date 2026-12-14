import test from 'node:test'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {copyFileSync,writeFileSync} from 'node:fs'
import {fixture} from './project-fixture.mjs'
import {Journal,digest} from '../autonomy/project.mjs'
import {feed,Index,rebuild,Sources} from '../autonomy/coord.mjs'
import {Relay,instruction,enroll} from '../autonomy/relay.mjs'
import {request,review} from '../autonomy/review.mjs'
function project(test,project){
  const f=fixture(),spec={file:f.db,repo:f.repo,project,host:'account',repository:'demo/'+project,sync:true,relay:true,projectId:'p-'+project}
  const j=new Journal(f.db,{commander:'center'}),file=join(f.dir,'relay.sqlite')
  // Open the relay after the project exists.
  test.after(()=>j.close())
  const owner='owner-'+project
  const t=j.update(owner,{...f.req,project})
  enroll(file,spec,'first-use')
  const relay=new Relay(file,spec,j)
  test.after(()=>relay.close())
  const ref={id:owner,host:spec.host,root:f.dir,born:123}
  const get=()=>j.read('T1')
  const write=(op,x)=>j.update(get().owner,{id:t.id,rev:get().rev,ticket:get().active?.ticket,...x,op},review)
  const order=(id='req1')=>instruction(get(),ref,id,'only-'+project)
  const host={key:ref.host,verify(){},inspect(r){assert.deepEqual(r,ref)}}
  const sent=[],port={host,authorize:token=>({source:'user',explicit:true,token}),tools:{
    mcp__codex_app__send_message_to_thread(q){sent.push(q);return {content:[{text:JSON.stringify({...q,prompt:undefined})}]}}
  }}
  const send=(o=order(),extras={})=>relay.dispatch(o,ref,{...port,...extras})
  const transfer=()=>write('transfer',{to:'new',commit:t.versions.start,version:1,next:'接手'})
  function approve(requestId){
    const a=write('submit',{commit:t.versions.start,version:1,batch:'A',requestId,paths:['list.mjs'],observations:'data-for-review-only'})
    const xml=request(a).prompt.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
    write('bind',{thread:'reviewer'})
    const ticket=a.active.ticket
    const text='<codex_delegation>\n  <source_thread_id>'+owner+'</source_thread_id>\n  <input>'+xml+'</input>\n</codex_delegation>'
    const answer={ticket,coverage:'pass',implementation:'pass',checks:f.req.criteria.map(c=>({id:c.id,status:'pass',evidence:'fixture'})),gaps:[],findings:[]}
    write('receive',{transcript:{thread:{id:'reviewer',kind:'codex',model:'gpt-test',hostId:'local'},page:{hasMore:false},turns:[{id:'1',status:'completed',items:[
      {type:'functionCallOutput',name:'create_thread',namespace:'codex_app',output:{truncated:false,text}},
      {type:'agentMessage',phase:'final_answer',text:JSON.stringify(answer)}]}]}})
    assert.equal(rebuild(spec).view().tasks[0].accepted,false)
    write('archive',{ticket,receipt:{threadId:'reviewer',archived:true},confirmed:true,reportHash:digest(get().rounds[0].report)})
  }
  return {f,spec,j,relay,owner,ref,order,port,sent,send,transfer,get,approve,file,write}
}
test('R1 registered read-only sync needs a project-owned record without a relay',t=>{
  const f=fixture(),j=new Journal(f.db,{commander:'center'})
  t.after(()=>j.close())
  j.update('owner-a',{...f.req,project:'a'})
  const spec={file:f.db,repo:f.repo,project:'a',host:'account',repository:'demo/a',sync:true,relay:false}
  const read=()=>new Sources([spec],true).read({projects:[{id:'a',repository:'demo/a'}]},'account')[0]
  assert.equal(read().tasks.length,0)
  j.db.exec("CREATE TABLE sync_anchor(project TEXT PRIMARY KEY); INSERT INTO sync_anchor VALUES('b')")
  assert.equal(read().tasks.length,0)
  j.db.exec("UPDATE sync_anchor SET project='a'")
  assert.equal(read().tasks.length,1)
})
test('E01 same names and request, separate authority, once even on replay, owner claim and execution',async t=>{
  const a=project(t,'a'),b=project(t,'b')
  assert.throws(()=>feed({...a.spec,file:b.spec.file}))
  await assert.rejects(a.send(b.order()))
  for(const x of [a,b]){
    const o=x.order()
    for(const m of [{source:'model'},{explicit:false},{token:'stale'}]){
      assert.equal((await x.send(o,{authorize:token=>({explicit:true,source:'user',token,...m})})).stage,'待澄清')
    }
    assert.equal(x.sent.length,0)
    assert.equal((await x.send()).stage,'已投递')
    await x.send()
    await assert.rejects(x.send({...o,text:'different'}))
    assert.equal(x.sent.length,1)
    assert.equal(x.sent[0].threadId,x.owner)
    assert.ok(!x.sent[0].prompt.includes(x===a?'only-b':'only-a'))
    assert.throws(()=>x.relay.claim(o,x.ref,'other'))
    assert.throws(()=>x.relay.pending(o.request,digest(o),'other'))
    assert.deepEqual(x.relay.pending(o.request,digest(o),x.owner),{order:o,ref:x.ref})
    assert.equal(x.relay.claim(o,x.ref,x.owner),true)
    assert.equal(x.relay.claim(o,x.ref,x.owner),false)
    assert.equal(x.relay.executed(o,x.ref,x.owner).stage,'已执行')
    assert.throws(()=>x.relay.executed(o,x.ref,x.owner))
    assert.equal(x.relay.status(o).stage,'已执行')
  }
  const before=feed(b.spec)[0],stale=b.order('old')
  a.approve('req1')
  assert.equal(a.relay.status(a.order()).stage,'已验收')
  b.transfer()
  await assert.rejects(b.send(stale))
  assert.equal(b.sent.length,1)
  const idx=new Index('b')
  idx.ingest(before)
  for(const e of feed(b.spec).reverse())idx.ingest(e)
  assert.deepEqual(idx.view(),rebuild(b.spec).view())
  assert.equal(idx.view().tasks[0].owner,'new')
  assert.equal(rebuild(a.spec).view().tasks[0].accepted,true)
  assert.ok(!JSON.stringify(feed(a.spec)).includes('data-for-review-only'))
})
test('E01 stop on changed directory, account, handover, ambiguous timeout after restart, isolated new task',async t=>{
  const a=project(t,'a'),o=a.order()
  await assert.rejects(a.relay.dispatch(o,{...a.ref,root:'other'},a.port))
  await assert.rejects(a.send(o,{host:{...a.port.host,key:'other'}}))
  await assert.rejects(a.send(o,{tools:{mcp__codex_app__send_message_to_thread(){throw Error('timeout')}}}))
  const again=new Relay(a.file,a.spec,a.j)
  assert.equal((await again.dispatch(o,a.ref,a.port)).stage,'待核对')
  assert.equal(a.sent.length,0);again.close()
  await assert.rejects(a.send(a.order('second'),{host:{...a.port.host,inspect(){a.transfer()}}}))
  assert.equal(a.sent.length,0)
  const q={project:'a',host:'account',request:'create',text:'new',repo:a.f.repo,projectId:'p-a'}
  let n=0
  const adapter={verifyProject:()=>true,authorize:token=>({token,source:'user',explicit:true,create:true}),tools:{mcp__codex_app__create_thread({target}){
    assert.equal(target.projectId,'p-a');n++;return {content:[{text:JSON.stringify({hostId:'local',threadId:'new-owner'})}]}
  }}}
  assert.equal((await a.relay.create(q,adapter)).owner,'new-owner')
  await a.relay.create(q,adapter)
  assert.equal(n,1)
})
test('E02 / E06 gap blocks acceptance, reordered events, GitHub conflict, offline and opt-out',async t=>{
  const a=project(t,'a'),directory={projects:[{id:'a',repository:'demo/a'}]}
  const sources=new Sources([a.spec])
  const read=()=>sources.read(directory,'account')[0]
  assert.equal(sources.read(directory,'wrong').length,0)
  const initial=read()
  assert.equal(initial.tasks.length,1)
  a.spec.sync=false;a.spec.relay=false
  await assert.rejects(a.send())
  a.approve()
  assert.ok(read().warning)
  assert.equal(read().synced,initial.synced)
  assert.equal(read().tasks[0].accepted,false)
  const all=feed(a.spec),idx=new Index('a')
  for(const e of all.slice(1).reverse()){idx.ingest(e);idx.ingest(e)}
  assert.match(idx.view().warning,/不完整/)
  assert.equal(idx.view().tasks.length,0)
  idx.ingest(all[0])
  assert.deepEqual(idx.view(),rebuild(a.spec).view())
  a.spec.sync=true
  assert.equal(read().tasks[0].accepted,true)
  const link={repository:'demo/a',type:'issue',number:1}
  idx.external('T1',link,'open')
  let remote=()=>idx.view().tasks[0].remote[0]
  assert.ok(remote().conflict)
  const at=remote().at
  idx.external('T1',link,'offline')
  assert.ok(remote().offline);assert.equal(remote().at,at)
  const b=project(t,'b'),other=rebuild(b.spec)
  other.external('T1',{...link,repository:'demo/b'},'closed')
  assert.equal(other.view().tasks[0].accepted,false)
  assert.equal(other.view().tasks[0].remote[0].conflict,true)
  assert.throws(()=>idx.ingest({...all.at(-1),summary:{...all.at(-1).summary,owner:'other'}}),/摘要冲突/)
  assert.throws(()=>idx.ingest({...all[0],sha:'changed'}))
  assert.equal(idx.view().tasks[0].accepted,false)
})
test('E02 same event with and without tip summary in both orders, before and after gap repair',t=>{
  const a=project(t,'a')
  a.approve()
  const prior=feed(a.spec),tip=prior.at(-1)
  assert.equal(tip.summary.accepted,true)
  a.write('revise',{...a.f.req,requirement:'newer',reason:'changed',next:'verify'})
  const after=feed(a.spec),bare=after.at(-2),end=after.at(-1)
  assert.equal(bare.seq,tip.seq)
  assert.equal(bare.summary,undefined)
  const ready=rebuild(a.spec).view()
  assert.equal(ready.tasks[0].accepted,false)
  for(const order of [[tip,bare],[bare,tip]])for(const buffered of [true,false]){
    const ix=new Index('a')
    const prefix=prior.slice(0,-1)
    if(!buffered)for(const e of prefix)ix.ingest(e)
    for(const e of order)ix.ingest(e)
    if(buffered)for(const e of prefix.reverse())ix.ingest(e)
    assert.match(ix.view().warning,/不完整/)
    assert.deepEqual(ix.view().tasks,[])
    ix.ingest(end)
    for(const e of order)ix.ingest(e)
    assert.deepEqual(ix.view(),ready)
  }
})
test('E07 registered commander cannot claim, write, create or take ownership',async t=>{
  const a=project(t,'a'),o=a.order(),b=a.get()
  await a.send()
  assert.throws(()=>a.relay.claim(o,a.ref,'center'))
  assert.throws(()=>a.j.update('center',{...a.f.req,id:'T2',request:'R2'}),/指挥中心/)
  assert.throws(()=>a.j.update('center',{...a.f.req,id:b.id,rev:b.rev,op:'revise'}),/指挥中心/)
  assert.throws(()=>a.write('transfer',{to:'center',version:1,commit:b.versions.start,next:'take over'}),/指挥中心/)
  assert.equal(a.get().rev,b.rev)
  assert.equal(a.relay.claim(o,a.ref,a.owner),true)
  assert.equal(a.transfer().owner,'new')
})
test('R1 missing, empty, crossed and stale ledgers stop before transport',async t=>{
  const x=project(t,'a'),y=project(t,'b')
  const missing=join(x.f.dir,'absent.sqlite'),bad=join(x.f.dir,'bad.sqlite')
  assert.throws(()=>new Relay(missing,x.spec,x.j),/缺失/)
  assert.throws(()=>enroll(missing,x.spec,'first-use'),/已登记/)
  writeFileSync(bad,'')
  assert.throws(()=>new Relay(bad,x.spec,x.j))
  assert.throws(()=>new Relay(y.file,x.spec,x.j),/错配/)
  copyFileSync(x.file,bad)
  await x.send()
  assert.throws(()=>new Relay(bad,x.spec,x.j),/错配/)
  x.relay.db.exec('DELETE FROM relay')
  await assert.rejects(x.send(),/错配/)
  assert.equal(x.sent.length,1)
})
test('R1 live receipt edits are rejected on replay, status, claim and post-send read',async t=>{
  const x=project(t,'a'),y=project(t,'b')
  const forge=z=>z.relay.db.prepare("UPDATE relay SET body=json_set(body,'$.stage','已验收')").run()
  const o=x.order()
  await x.send(o)
  assert.ok(x.relay.claim(o,x.ref,x.owner))
  assert.equal(x.relay.executed(o,x.ref,x.owner).stage,'已执行')
  forge(x)
  await assert.rejects(x.send(o),/错配/)
  assert.throws(()=>x.relay.status(o),/错配/)
  assert.throws(()=>x.relay.pending(o.request,digest(o),x.owner),/错配/)
  assert.throws(()=>x.relay.claim(o,x.ref,x.owner),/错配/)
  assert.equal(x.sent.length,1)
  const deliver=y.port.tools.mcp__codex_app__send_message_to_thread
  y.port.tools.mcp__codex_app__send_message_to_thread=msg=>{
    const r=deliver(msg);forge(y);return r
  }
  await assert.rejects(y.send(),/错配/)
  assert.equal(y.sent.length,1)
})
