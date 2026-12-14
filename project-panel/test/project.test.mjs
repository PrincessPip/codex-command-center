import test from 'node:test'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {spawnSync} from 'node:child_process'
import {fixture} from './project-fixture.mjs'
import {head,Journal,describe} from '../autonomy/project.mjs'
import {DatabaseSync} from 'node:sqlite'

test('R2 reject unknown structure version and preserve its data',()=>{
  const f=fixture(),j=new Journal(f.db)
  j.update('owner',f.req)
  j.db.exec('PRAGMA user_version=91')
  const before=j.db.prepare('SELECT payload FROM tasks').get().payload
  j.close()
  assert.throws(()=>new Journal(f.db,{upgradeProject:'notes'}),/不兼容/)
  const probe=new DatabaseSync(f.db,{readOnly:true})
  assert.equal(probe.prepare('PRAGMA user_version').get().user_version,91)
  assert.equal(probe.prepare('SELECT payload FROM tasks').get().payload,before)
  probe.close()
})

test('B01/B02 standalone process restart, baseline, evidence and recovery gap',()=>{
  const {db,repo,req}=fixture()
  function run(actor,op,body){
    const r=spawnSync(process.execPath,['--disable-warning=ExperimentalWarning',fileURLToPath(new URL('../autonomy/task.mjs',import.meta.url)),db,op,'T1'],
      {encoding:'utf8',timeout:8000,windowsHide:true,env:{...process.env,CODEX_THREAD_ID:actor},input:JSON.stringify(body)})
    assert.equal(r.status,0,r.stderr);return JSON.parse(r.stdout)
  }
  run('owner','create',req)
  const t=run('owner','show',{})
  assert.equal(t.original,req.requirement);assert.equal(t.baselines[0].criteria.length,4)
  assert.equal(t.versions.start,head(repo));assert.equal(t.versions.running,'demo-0.2');assert.equal(t.versions.recovery,'未演练')
  const h=run('owner','transfer',{id:'T1',rev:1,version:1,commit:t.versions.start,to:'second',next:'接手后复验'})
  assert.equal(h.owner,'second')
  const back=run('second','show',{})
  assert.equal(back.current,t.versions.start);assert.equal(back.next,'接手后复验')
  assert.equal(back.original,req.requirement);assert.deepEqual(back.baselines,t.baselines)
  assert.match(describe(back),/AC4/)
})
test('B03 same request deduplicated, similar requests kept, conflicting reuse rejected',t=>{
  const f=fixture(),db=new Journal(f.db);t.after(()=>db.close())
  const run=x=>db.update('first',{...f.req,...x})
  run({});assert.equal(run({id:'T2'}).replayed,true)
  assert.equal(run({}).rev,1)
  assert.throws(()=>run({requirement:'改变需求'}),/冲突/)
  assert.deepEqual(run({request:'REQ-002',id:'T2'}).similar,['T1'])
  assert.throws(()=>run({id:'T3',request:'REQ-003',criteria:[]}),/验收项/)
  assert.equal(db.db.prepare('SELECT count(*) n FROM tasks').get().n,2)
})
test('B04 handover has one writer, two baselines, differences and retest list',t=>{
  const f=fixture(),db=new Journal(f.db);t.after(()=>db.close())
  const x=db.update('first',f.req)
  const handover={id:x.id,rev:1,op:'transfer',to:'second',version:1,next:'重验排序'}
  assert.throws(()=>db.update('first',handover),/版本不符/)
  db.update('first',{...handover,commit:x.versions.start})
  const patch={...f.req,op:'revise',rev:2,reason:'补充取消后的顺序',criteria:structuredClone(f.req.criteria)}
  patch.criteria[3].test='连续取消三次后再检查'
  assert.throws(()=>db.update('first',patch),/负责人/)
  const y=db.update('second',patch)
  assert.deepEqual(y.baselines[1].retest,['AC4'])
  assert.equal(y.baselines.length,2);assert.deepEqual(y.baselines[0],x.baselines[0])
  assert.throws(()=>db.update('second',patch),/修订/)
  const z=db.update('second',{...patch,rev:y.rev,requirement:'新要求'})
  assert.equal(z.baselines[2].retest.length,4);assert.equal(z.original,x.original)
})
