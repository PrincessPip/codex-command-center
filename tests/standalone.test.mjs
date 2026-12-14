import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync,spawn,execFileSync } from 'node:child_process'
import { renameSync, existsSync, mkdtempSync, mkdirSync, realpathSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { createInterface } from 'node:readline'
import { randomUUID } from 'node:crypto'
import { pathToFileURL } from 'node:url'

const cwd=resolve(import.meta.dirname,'..')
const cli=join(cwd,'center.mjs')
const flags=['--disable-warning=ExperimentalWarning']
function fixture(t){
  const base=realpathSync.native(tmpdir())
  const root=mkdtempSync(join(base,'center-check-'))
  const data=join(root,'CodexCommandCenter')
  const env={...process.env,USERPROFILE:root,HOME:root,LOCALAPPDATA:root,CODEX_HOME:join(root,'.codex'),
    GIT_CONFIG_GLOBAL:join(root,'no-global'),GIT_CONFIG_NOSYSTEM:'1'}
  for(const k of ['CODEX_THREAD_ID','CODEX_SESSION_ID','CODEX_APP_RUNTIME_CLI_PATH','NODE_OPTIONS','NODE_PATH','GIT_DIR','GIT_WORK_TREE'])delete env[k]
  const options={cwd,env,windowsHide:true,timeout:15000,encoding:'utf8'}
  t.after(()=>{
    assert.equal(dirname(realpathSync.native(root)),base)
    assert(root.startsWith(join(base,'center-check-')))
    rmSync(root,{recursive:true,maxRetries:4,retryDelay:200})
  })
  function call(args,fail=false,input){
    const r=spawnSync(process.execPath,[...flags,cli,...args],{...options,input})
    assert.ifError(r.error)
    if(fail){assert.notEqual(r.status,0,'unexpected success: '+args[1]);return r.stderr}
    assert.equal(r.status,0,r.stderr)
    return r.stdout
  }
  const run=(...args)=>JSON.parse(call(args))
  function repo(name){
    const path=join(root,name)
    const git=(...args)=>execFileSync('git',args,options)
    git('init','-q',path)
    git('-C',path,'-c','user.name=Test','-c','user.email=test@example.invalid','-c','commit.gpgsign=false','commit','-qm','fixture','--allow-empty')
    return realpathSync.native(path)
  }
  async function page(mode){
    const child=spawn(process.execPath,[...flags,cli,mode],{cwd,env,stdio:['ignore','pipe','pipe'],windowsHide:true,timeout:12000})
    const done=once(child,'exit')
    try{
      const origin=(await createInterface({input:child.stdout})[Symbol.asyncIterator]().next()).value
      assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/)
      const html=await (await fetch(origin)).text()
      const key=html.match(mode==='demo'?/KEY="([a-f0-9]+)"/:/'X-Panel':'([a-f0-9]+)'/)[1]
      async function post(op,token=key){
        return fetch(origin+'/api',{method:'POST',headers:{origin,'content-type':'application/json','x-panel':token},body:JSON.stringify({op})})
      }
      assert.equal((await post('state','invalid')).status,403)
      if(mode==='board')assert.equal((await post('add')).status,400)
      return await (await post('state')).json()
    }finally{child.kill();await done}
  }
  return {root,data,env,call,run,repo,page,options}
}

test('demo is isolated and starts without a profile or a desktop',async t=>{
  const f=fixture(t),s=await f.page('demo')
  assert.equal(s.directory.projects.length,3)
  assert.equal(s.tasks.length,6)
  assert(!existsSync(f.data))
  assert.match(f.call(['live'],true),/connect/)
  assert(!existsSync(f.data))
})
test('empty profile, two same-name tasks, changed rules and read-only restart',async t=>{
  const {data,repo,run,call,page,root}=fixture(t)
  const a=repo('中文 项目'), b=repo('second')
  run('init')
  assert.equal(run('init').projects,0)
  run('add','alpha',a,'<示例>')
  assert.match(call(['add','alpha',b],true),/已登记/)
  assert.match(call(['add','other',a],true),/重叠/)
  assert.match(call(['add','../bad',b],true),/用法/)
  run('add','beta',b)
  for(const id of ['alpha','beta']){
    const args=['local',id]
    const {digest}=run(...args,'rules')
    assert.match(call([...args,'ack','old'],true),/重读/)
    run(...args,'ack',digest)
    const create=[...args,'create','--file','examples/task.json']
    assert.equal(run(...create).rev,1)
    assert.equal(run(...create).replayed,true)
    assert.equal(run(...args,'ready','T1').version,1)
    assert.match(call([...args,'submit','--file','examples/task.json'],true),/本地操作员/)
    assert.match(call(['owner',id,'rules'],true),/会话号/)
  }
  writeFileSync(join(a,'AGENTS.md'),'test only')
  assert.match(call(['local','alpha','ready','T1'],true),/当前规则/)
  assert.equal(run('local','beta','ready','T1').version,1)
  const item=run('local','alpha','show','T1')
  const digest=run('local','alpha','rules').digest
  run('local','alpha','ack',digest)
  const change={...item.baselines[0],id:'T1',rev:1,scope:'更小范围',reason:'确认范围',next:'仅第一项'}
  call(['local','alpha','revise'],false,JSON.stringify(change))
  assert.equal(run('list')[1].tasks[0].revision,1)
  assert.equal((await page('board')).projects[0].tasks[0].revision,2)
  assert.equal(run('detach').enabled,false)
  assert.equal(run('local','alpha','show','T1').rev,2)
  assert(!existsSync(join(root,'.codex')))
  assert(!existsSync(join(data,'production')))
  assert(!existsSync(join(data,'panel.sqlite')))
})
test('plugin staging is explicit, self-contained and cannot overwrite',t=>{
  const f=fixture(t)
  f.run('init')
  f.call(['plugin'])
  const plugin=join(f.data,'marketplace/plugins/command-center')
  const m=JSON.parse(readFileSync(join(plugin,'.mcp.json')))
  assert(existsSync(m.mcpServers.command_center.args.at(-1)))
  assert.match(f.call(['plugin'],true),/已存在/)
  assert(!existsSync(join(f.root,'.codex')))
})
test('simulated desktop: bind, limit scope, opt into summary, relay and pause', t=>{
  const f=fixture(t)
  const id=randomUUID(),other=randomUUID(),repo=f.repo('demo')
  f.run('init')
  f.run('add','demo',repo)
  f.env.CODEX_THREAD_ID=other
  f.run('owner','demo','ack',f.run('owner','demo','rules').digest)
  f.run('owner','demo','create','--file','examples/task.json')
  const url=pathToFileURL(join(cwd,'lib/desktop.mjs')).href
  function bind(actor,fail=false,project='demo'){
    const js="import {connect} from "+JSON.stringify(url)+";const account={key:'example',open(){},list(){return [{id:process.env.CODEX_THREAD_ID,cwd:process.cwd(),modelProvider:'openai'}]},binding(t){return {...t,host:this.key}},validate(){},inspect(){},close(){}};await connect([process.env.SAMPLE_ID],account)"
    const r=spawnSync(process.execPath,[...flags,'--input-type=module','-e',js],{...f.options,env:{...f.env,CODEX_THREAD_ID:actor,SAMPLE_ID:project}})
    assert.equal(r.status===0,!fail,r.stderr)
  }
  bind(other,true)
  bind(id)
  bind(randomUUID(),true)
  const state=()=>JSON.parse(readFileSync(join(f.data,'production/coordination.json'))).projects
  assert.deepEqual(state(),[])
  f.run('share','demo','summary')
  assert.equal(state()[0].relay,false)
  f.run('share','demo','relay')
  assert.equal(state()[0].relay,true)
  f.run('add','other',f.repo('another'))
  const config=join(f.data,'production/config.json')
  const saved=config+'.bak'
  renameSync(config,saved)
  try {
    bind(id,true,'other')
    assert.equal(existsSync(config),false)
    assert.equal(state()[0].relay,true)
  } finally {renameSync(saved,config)}
  f.run('share','demo','pause')
  assert.equal(state()[0].sync,false)
  f.run('share','demo','relay')
  f.run('disconnect')
  assert.equal(state()[0].relay,false)
  assert.equal(state()[0].sync,false)
  bind(id)
  assert.equal(state()[0].relay,false)
  f.run('disconnect')
  assert.match(f.call(['share','demo','relay'],true),/connect/)
  assert.equal(f.run('owner','demo','show','T1').rev,1)
})

test('owner receive rejects demo state and fixture transcripts, leaves the same ticket frozen',async t=>{
  const f=fixture(t)
  const {demo}=await import('../project-panel/demo.mjs')
  const sample=demo()
  t.after(()=>sample.close())
  const demoState=sample.state()
  const repo=f.repo('acceptance')
  writeFileSync(join(repo,'example.js'),'export const sample = true\n')
  const git=(...args)=>execFileSync('git',['-C',repo,...args],f.options).trim()
  git('add','example.js')
  git('-c','user.name=Test','-c','user.email=test@example.invalid','commit','-qm','sample')
  const actor=randomUUID(), thread=randomUUID()
  f.env.CODEX_THREAD_ID=actor
  f.run('init')
  f.run('add','review',repo)
  const read=(...args)=>f.run('owner','review',...args)
  const send=(op,body,fail=false)=>f.call(['owner','review',op],fail,JSON.stringify(body))
  read('ack',read('rules').digest)
  const created=read('create','--file','examples/task.json')
  const sub=JSON.parse(send('submit',{id:'T1',rev:created.rev,batch:'A',version:1,commit:git('rev-parse','HEAD'),paths:['example.js'],observations:'isolated fixture only'}))
  const {ticket}=sub
  const xml=read('packet','T1').prompt.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
  const {rev}=JSON.parse(send('bind',{id:'T1',ticket,rev:sub.rev,thread}))
  const answer={ticket,coverage:'pass',implementation:'pass',gaps:[],findings:[],
    checks:['AC1','AC2'].map(id=>({id,status:'pass',evidence:'synthetic test only'}))}
  const text='<codex_delegation>\n  <source_thread_id>'+actor+'</source_thread_id>\n  <input>'+xml+'</input>\n</codex_delegation>'
  const transcript={thread:{id:thread,hostId:'local',kind:'codex',model:'gpt-sample'},page:{hasMore:false},
    turns:[{id:'sample-turn',status:'completed',items:[
      {type:'functionCallOutput',namespace:'codex_app',name:'create_thread',output:{text,truncated:false}},
      {type:'agentMessage',phase:'final_answer',text:JSON.stringify(answer)}]}]}
  for(const data of [demoState,transcript,{...transcript,simulated:true,thread:{...transcript.thread,model:'gpt-6.3-astra'}}]){
    const err=send('receive',{id:'T1',ticket,rev,transcript:data},true)
    assert.match(err,/模拟|会话|宿主/)
    const state=read('show','T1')
    assert.equal(state.rev,rev)
    assert.equal(state.active.ticket,ticket)
    assert.equal(state.rounds.length,0)
  }
})

test('owner receipt shape accepts an unmarked numeric host descriptor and rejects simulation labels',async()=>{
  const {requireHostReceipt}=await import('../project-panel/autonomy/provenance.mjs')
  const data={thread:{id:randomUUID(),hostId:'local',kind:'codex',model:'gpt-6.3-astra'}}
  // Descriptor validation only. No task, database, ticket, or actual host.
  assert.doesNotThrow(()=>requireHostReceipt(data))
  for(const model of ['gpt-test','gpt-fixture','gpt-6.3-sample','gpt-mock','gpt-6-demo'])
    assert.throws(()=>requireHostReceipt({thread:{...data.thread,model}}))
  for(const mark of [{mode:'demo'},{simulated:true},{fixture:true},{mock:true}]){
    assert.throws(()=>requireHostReceipt({...data,...mark}))
    assert.throws(()=>requireHostReceipt({thread:{...data.thread,...mark}}))
    assert.throws(()=>requireHostReceipt({...data,turns:[mark]}))
  }
})
