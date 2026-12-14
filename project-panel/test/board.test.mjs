import test from 'node:test'
import assert from 'node:assert/strict'
import {lab} from './board-fixture.mjs'
import {creationTime} from '../autonomy/directory.mjs'
import {sortBoard} from '../board.mjs'
import {uuid} from '../panel.mjs'
const setup=t=>{const x=lab();t.after(()=>x.close());return x}
const keys=s=>s.directory.projects.map(p=>p.id)
const proj=(s,id)=>s.directory.projects.find(p=>p.id===id)
const row=(s,thread)=>s.directory.threads.find(r=>r.id===thread.id)
test('U3 identical update time cannot mask a new completion, even below a later interrupted turn',async t=>{
 const f=setup(t),a=f.notes[1],b=f.notes[2]
 const s=await f.state()
 assert.equal(row(s,a).unread,false)
 const time=a.updatedAt
 f.advance(a);f.advance(a,'interrupted');a.updatedAt=time
 f.advance(b);b.updatedAt=time
 const after=await f.state()
 assert.ok(row(after,a).unread&&row(after,b).unread)
 assert.equal(row(after,a).phase,'unknown')
 assert.equal(f.full().length,0)
 const read=await f.focus(row(after,a))
 assert.ok(!row(read,a).unread&&row(read,b).unread)
 f.reopen()
 const again=await f.state()
 assert.ok(!row(again,a).unread&&row(again,b).unread)
})
test('U3 all 21 ordinary rows get cursors before the first refresh returns, last old conversation updates',async t=>{
 const f=setup(t)
 for(let n=0;n<11;n++){
   const old={...f.voice,id:uuid()}
   f.all.push(old);f.advance(old)
 }
 const last=f.all.filter(x=>x.id!==f.leader.id).sort((a,b)=>a.id.localeCompare(b.id)).at(-1)
 let s=await f.state()
 assert.equal(s.directory.threads.length,21)
 assert.ok(s.directory.threads.every(t=>!t.unread))
 f.advance(last)
 s=await f.state()
 assert.equal(row(s,last).unread,true)
 assert.equal(s.directory.threads.filter(x=>x.unread).length,1)
 assert.equal(f.full().length,0)
})
test('U4 old running detail must not mask interrupted status from same turn',async t=>{
 const f=setup(t),a=f.notes[2]
 f.advance(a,'inProgress')
 const s=await f.focus(row(await f.state(),a))
 assert.equal(row(s,a).phase,'running')
 f.advance(a,'interrupted',false)
 const b=await f.state()
 assert.equal(f.p.get('tasks',a.id).phase,'running')
 assert.equal(f.p.get('tasks',a.id).latest,f.p.get('signal',a.id).head)
 assert.equal(row(b,a).phase,'unknown')
 assert.equal(b.directory.threads.filter(x=>x.phase==='running').length,0)
})
test('U3 completion B followed by C interrupted between polls, including multiple pages',async t=>{
 for(const pinned of [false,true])for(const gap of [1,37]){
   const f=setup(t),a=f.notes[0]
   let s=await f.state()
   if(pinned)s=await f.pin(proj(s,'notes'))
   await f.focus(row(s,a))
   f.calls.length=0
   f.advance(a)
   for(let i=0;i<gap;i++)f.advance(a,'interrupted')
   s=await f.state()
   assert.equal(row(s,a).unread,true,'missed B pinned='+pinned+' gap='+gap)
   assert.equal(row(s,a).phase,'unknown')
   if(!pinned)assert.equal(f.full().length,0)
   assert.equal(row(await f.focus(row(s,a)),a).unread,false)
   f.reopen()
   assert.equal(row(await f.state(),a).unread,false)
   f.advance(a,'interrupted')
   assert.equal(row(await f.state(),a).unread,false)
 }
})
test('U2 only declared creation fields count, never activity or migration',async()=>{
 const {registry}=await import('../autonomy/directory.mjs')
 const raw=[{updatedAt:100,migratedAt:200,firstSeen:123},{createdAt:900},{created_at:'2025-01-02'}]
 const items=registry({projects:raw.map((x,n)=>({...x,id:'test-'+n,repository:'unit/repo'}))})
 assert.deepEqual(items.map(x=>x.createdAt),[null,900000,Date.parse('2025-01-02')])
})
test('U4 online reader, notLoaded conversation and interrupted turn stay unknown',async t=>{
 const f=setup(t),a=f.notes[0]
 f.advance(a,'interrupted')
 const s=await f.state()
 assert.equal(s.online,true);assert.equal(row(s,a).phase,'unknown')
 assert.equal(row(s,a).unread,false)
})
test('U2 dates reject missing and invalid, ties stable, activity ignored',()=>{
 assert.equal(creationTime('2024-02-31'),null)
 assert.equal(creationTime('yesterday'),null)
 assert.equal(creationTime(undefined),null)
 assert.equal(creationTime(1777000000),creationTime(1777000000000))
 const unknown=[{id:'i'},{id:'a'}]
 const rows=[{id:'b',createdAt:3,updatedAt:150},{id:'a',createdAt:3,updatedAt:1}]
 const result=sortBoard(unknown,rows)
 assert.equal(result.projects[0].id,'i')
 assert.equal(result.threads[0].id,'a')
})
test('U2 project-wide pin across restarts, position by creation, unpin keeps notes and checks',async t=>{
 const f=setup(t)
 let s=await f.state()
 assert.deepEqual(keys(s),['voice','notes','empty','mirror'])
 assert.equal(s.tasks.length,0);assert.equal(f.full().length,0)
 s=await f.pin(proj(s,'notes'))
 assert.equal(f.full().length,8)
 assert.deepEqual(keys(s),['notes','voice','empty','mirror'])
 s=await f.pin(proj(s,'voice'))
 assert.deepEqual(keys(s),['voice','notes','empty','mirror'])
 f.reopen();s=await f.state()
 assert.deepEqual(s.directory.projects.map(p=>p.pinned),[true,true,false,false])
 const r=row(s,f.notes[4])
 s=await f.focus(r)
 for(const [action,value] of [['draft','原草稿'],['criteria','保留这一条'],['next','下一步']])
   await f.r.run({op:'update',action,id:r.id,value})
 s=await f.pin(proj(s,'notes'),false)
 const x=f.p.get('tasks',r.id)
 assert.deepEqual([x.draft,x.checks[0].label,x.next],['原草稿','保留这一条','下一步'])
 await assert.rejects(f.pin({...proj(s,'notes'),identity:'wrong'}))
 assert.ok(!proj(s,'notes').pinned)
})
test('U3 new progress lights two rows and persists, opening only one clears only that one',async t=>{
 const f=setup(t)
 const initial=await f.state(), ids=initial.directory.threads.map(x=>x.id)
 assert.ok(initial.directory.threads.every(x=>!x.unread))
 const a=f.notes[6],b=f.notes[3]
 a.name='新标题';a.updatedAt++
 assert.equal(row(await f.state(),a).unread,false)
 f.advance(a,'inProgress')
 assert.equal(row(await f.state(),a).phase,'running')
 f.advance(a,'completed',false);f.advance(b)
 let s=await f.state()
 assert.equal(s.directory.threads.filter(t=>t.unread).length,2)
 assert.deepEqual(s.directory.threads.map(x=>x.id),ids)
 f.reopen();s=await f.focus(row(s,a),false)
 assert.ok(row(s,a).unread)
 s=await f.focus(row(s,a));assert.ok(!row(s,a).unread&&row(s,b).unread)
 f.reopen();s=await f.state();assert.ok(!row(s,a).unread&&row(s,b).unread)
 assert.deepEqual(s.directory.threads.map(x=>x.id),ids)
 assert.ok(!f.full().includes(b.id))
})
test('U4 cold conversations metadata only; hot, waiting and unresolved auto-sync without pin',async t=>{
 const f=setup(t)
 let s=await f.state()
 assert.equal(f.calls.filter(x=>x.itemsView==='notLoaded').length,10)
 f.calls.length=0
 s=await f.state();assert.deepEqual(f.full(),[])
 assert.equal(f.calls.filter(x=>x.itemsView==='notLoaded').length,10)
 const a=f.notes[1],b=f.notes[2],c=f.notes[3]
 a.status={type:'active',activeFlags:[]}
 b.status={type:'active',activeFlags:['waitingOnUserInput']}
 await f.focus(row(s,c))
 f.p.put('orders',{id:uuid(),target:c.id,state:'sent',at:Date.now()})
 f.calls.length=0
 s=await f.state()
 assert.deepEqual(f.full(),[c.id])
 assert.deepEqual(f.calls.filter(x=>x.itemsView==='notLoaded').map(x=>x.id).sort(),[...f.notes,f.voice,f.mirror].filter(x=>x!==c).map(x=>x.id).sort())
 assert.equal(row(s,a).phase,'running');assert.equal(row(s,b).phase,'decision');assert.ok(row(s,c).important)
 f.r.panel.host.verify=async()=>{throw Error('offline')}
 s=await f.state()
 assert.equal(s.online,false);assert.equal(s.directory.projects.length,4);assert.equal(s.directory.threads.length,0)
})
test('U4 identity and assignment drift blocks focus and prepare; stale records not exposed',async t=>{
 const f=setup(t),a=f.notes[1]
 const r=row(await f.state(),a)
 const x=await f.focus(r)
 const req={op:'prepare',batch:uuid(),parts:[{target:a.id,revision:x.tasks[0].revision,text:'old',mode:'read'}]}
 a.createdAt++
 await assert.rejects(f.focus(r),/变化/)
 await assert.rejects(f.r.run(req),/变化/)
 const y=await f.state()
 assert.ok(!row(y,a).project)
 assert.equal(y.tasks.length,0);assert.equal(f.p.rows('orders').length,0)
})
test('U5 legacy conversation pin migrates once, scoped to the right project only',async t=>{
 const f=setup(t)
 let s=await f.state()
 const task=f.p.register(f.notes[0],'旧任务')
 f.p.put('tasks',{...task,pin:true,checks:[{label:'旧标准'}]})
 s=await f.state()
 assert.equal(proj(s,'notes').pinned,true)
 assert.equal(proj(s,'voice').pinned,false)
 s=await f.pin(proj(s,'notes'),false)
 f.reopen();s=await f.state()
 assert.equal(proj(s,'notes').pinned,false)
 assert.equal(f.p.get('tasks',task.id).checks[0].label,'旧标准')
})
test('U2 new conversations in a pinned project join automatically, unrelated projects do not',async t=>{
 const f=setup(t)
 const s=await f.state()
 await f.pin(proj(s,'voice'))
 const newest={...f.voice,id:uuid(),createdAt:Math.floor(Date.now()/1000)+1}
 f.all.push(newest);f.advance(newest)
 f.calls.length=0
 const d=await f.state()
 assert.deepEqual(f.full().sort(),[f.voice.id,newest.id].sort())
 assert.equal(d.directory.threads[0].id,newest.id)
 assert.equal(row(d,newest).unread,true)
 assert.equal(d.tasks.length,0)
})
test('U5 explicit project outside registered trees can be pinned; neighbours excluded and archived IDs blocked',async t=>{
 const f=setup(t)
 const a={...f.voice,cwd:f.dir,id:uuid()},b={...a,id:uuid()}
 f.all.push(a,b);f.advance(a);f.advance(b)
 assert.equal(row(await f.state(),a),undefined)
 const initial=await f.r.run({op:'add',id:a.id,cwd:a.cwd,project:'本机手动'})
 const r=row(initial,a)
 assert.equal(row(initial,b),undefined)
 assert.ok(r.explicit)
 await f.pin(proj(initial,r.project))
 f.reopen()
 const s=await f.state()
 assert.ok(proj(s,r.project).pinned)
 assert.ok(row(await f.focus(r),a))
 a.archived=true
 await assert.rejects(f.focus(r),/变化/)
 assert.equal(row(await f.state(),a),undefined)
})
test('U3 partial view of unread state, registry removal does not leak cached work',async t=>{
 const f=setup(t)
 const a=f.notes[0],b=f.notes[1]
 let s=await f.state()
 await f.focus(row(s,a))
 f.advance(a);f.advance(b)
 s=await f.state();assert.ok(row(s,a).unread&&row(s,b).unread)
 const prev=row(s,a)
 const d=await f.r.run({op:'partition',action:'clear',id:a.id,stamp:prev.stamp})
 assert.equal(row(d,a).project,undefined);assert.equal(d.tasks.length,0)
 await assert.rejects(f.focus(prev),/变化/)
 assert.equal(row(d,b).unread,true)
})
