import test from 'node:test'
import assert from 'node:assert/strict'
import {join,resolve} from 'node:path'
import {mkdtempSync,readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {sample,save} from '../autonomy/sample.mjs'
import {Directory} from '../autonomy/directory.mjs'
import {serve} from '../server.mjs'

function lab(t){
  const f=sample(mkdtempSync(join(tmpdir(),'dir-test-')))
  const d=new Directory(f.config)
  t.after(()=>d.close())
  return {...f,d,refresh:()=>{if(f.cfg.snapshot)save(f.cfg.snapshot,f.feed);save(f.config,f.cfg);return d.run({op:'state'})}}
}
test('A01 register, add, refresh twice without duplicate',async t=>{
  const {d,cfg,refresh}=lab(t)
  {
    const original={projects:Array.from({length:15},(_,i)=>({id:'pilot-'+i,repository:'org/repo-'+i%9,component:'unit-'+i}))}
    save(cfg.registry,original)
    let s=await refresh()
    assert.equal(s.projects.length,15)
    assert.equal(new Set(s.projects.map(p=>p.repository)).size,9)
    original.projects.push({id:'fresh',repository:'sample/empty'})
    save(cfg.registry,original)
    for(let i=0;i<2;i++){
      s=await refresh();assert.equal(s.projects.length,16);assert(!s.threads.some(t=>t.project==='fresh'))
    }
  }
  const reg=JSON.parse(readFileSync(cfg.registry));reg.projects.push(reg.projects[0])
  save(cfg.registry,reg);await assert.rejects(d.run({op:'state'}),/登记/)
})
test('A02 scoped same names, component roots, archive exclusion, replay',async t=>{
  const {feed,refresh}=lab(t)
  const s=await refresh()
  assert.deepEqual(s.threads.map(t=>t.project),['notes','notes','voice','mirror',undefined])
  feed.threads.reverse();feed.threads.push(feed.threads[3])
  assert.deepEqual((await refresh()).threads,s.threads)
})
test('A03 operator mapping, account/root change, stale update and unbind',async t=>{
  const {d,feed,refresh}=lab(t)
  const last=s=>s.threads.at(-1)
  const pick=(i,choice)=>d.run({id:i.id,stamp:i.stamp,op:choice?'pin':'clear',choice})
  const old=last(await refresh())
  await assert.rejects(pick(old,'mirror'))
  let row=last(await pick(old,'voice'));assert.equal(row.project,'voice')
  await assert.rejects(pick(old,'notes'))
  row=last(await pick(row,''));assert(!row.project)
  row=last(await pick(row,'notes'))
  feed.threads[4].cwd=feed.threads[3].cwd
  const moved=last(await refresh());assert(!moved.project);assert.match(moved.reason,/变化/)
  await assert.rejects(pick(row,'notes'));assert.equal(last(await pick(moved,'mirror')).project,'mirror')
  feed.host='different'
  assert.equal((await refresh()).threads.length,0)
  await assert.rejects(pick(moved,'mirror'))
  await assert.rejects(d.run({op:'prepare'}))
})
test('A04 ownership explicitly transferred, review cannot silently become owner',async t=>{
  const {feed,cfg,refresh}=lab(t)
  assert.equal((await refresh()).threads[0].role,'负责人')
  feed.threads.push({...feed.threads[0],id:'demo-7'})
  cfg.roles=[{thread:'demo-2',role:'owner',project:'notes',createdAt:101},{thread:'demo-7',role:'review',project:'notes',createdAt:100}]
  let rows=(await refresh()).threads
  assert.deepEqual([rows[0].role,rows[1].role,rows.at(-1).role],['项目会话','负责人','验收'])
  feed.threads[1].createdAt++
  assert(!(await refresh()).threads[1].project)
})
test('A05 no commander, list-only paging, offline registry, no project messages',async t=>{
  const {cfg,config,d,feed,refresh}=lab(t)
  delete cfg.snapshot
  let calls=[]
  d.host={key:cfg.host,close(){},async call(name,p){calls.push(name)
    assert.equal(p.archived,false);assert.equal(p.currentAccountOnly,true)
    return p.cursor?{data:feed.threads.slice(1)}:{data:[feed.threads[0]],nextCursor:'next'}}}
  assert.equal((await refresh()).threads.length,5)
  assert.deepEqual(calls,['thread/list','thread/list'])
  d.host.call=()=>{throw Error('offline')}
  const result=await refresh();assert.equal(result.projects.length,3);assert.equal(result.threads.length,0);assert(result.warning)
})
test('production fallback, root-only workspace, commander exclusion and exclusive alias',async t=>{
  const {cfg,feed,refresh}=lab(t)
  cfg.fallback=cfg.registry;cfg.registry+='.unavailable'
  cfg.cachedAt='local-copy'
  cfg.commander='demo-1'
  cfg.local=[{id:'local',repository:'sample/local'}]
  cfg.roots.push({path:resolve(cfg.snapshot,'../'),repository:'sample/local',exact:true})
  feed.threads.push({...feed.threads[0],id:'root',cwd:cfg.roots.at(-1).path})
  const s=await refresh()
  assert.match(s.warning,/local-copy/)
  assert.equal(s.projects.length,4)
  assert.ok(!s.threads.some(x=>x.id==='demo-1'))
  assert.equal(s.threads.find(x=>x.id==='demo-2').project,'notes')
  assert.equal(s.threads.find(x=>x.id==='root').project,'local')
  cfg.roots[1]={...cfg.roots[1],only:'notes',repository:'sample/studio'}
  feed.threads.push({...feed.threads[3],id:'new'})
  const rows=(await refresh()).threads
  assert.equal(rows.find(x=>x.id==='new').project,'notes')
  assert.equal(rows.find(x=>x.id==='demo-4').project,undefined)
})
test('directory mode only exposes metadata and requires local session key',async t=>{
  const {config}=lab(t)
  const app=await serve(false,0,new Directory(config));t.after(()=>app.close())
  const html=await (await fetch(app.origin)).text()
  const key=html.match(/'x-panel':'([a-f0-9]{64})'/)[1]
  const call=(token,op)=>fetch(app.origin+'/api',{method:'POST',body:JSON.stringify({op}),headers:{'content-type':'application/json',origin:app.origin,'x-panel':token}})
  assert.equal((await call('wrong','state')).status,403)
  assert.equal((await call(key,'prepare')).status,400)
  const body=await (await call(key,'state')).json()
  assert.equal(body.threads.length,5);assert(!JSON.stringify(body).includes('cwd'))
})
