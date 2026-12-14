import test from 'node:test'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {readFileSync,writeFileSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import assert from 'node:assert/strict'
import {guarded} from './guard-fixture.mjs'
import {managed} from './managed-fixture.mjs'
// Separate Windows processes run the packaged CLI. Replace only the desktop read and send endpoints.
test('L4 packed 0.1.0 fresh processes, genuine PowerShell invocation, simulated account and message transport',{skip:process.platform!=='win32'},async t=>{
  const x=await managed(true,true),{root,home,f}=x
  t.after(()=>x.close())
  const env={...process.env,USERPROFILE:root,HOME:root,CODEX_HOME:join(root,'.codex'),LOCALAPPDATA:root,CODEX_THREAD_ID:f.leader.id}
  const opts={env,stdio:'pipe',timeout:15000,windowsHide:true}
  execFileSync(process.execPath,['--disable-warning=ExperimentalWarning',resolve(import.meta.dirname,'../pack.mjs'),home],opts)
  const plugin=join(home,'marketplace/plugins/command-center')
  assert.deepEqual(readFileSync(join(plugin,'LICENSE')),readFileSync(resolve(import.meta.dirname,'../../LICENSE')))
  const dist=join(plugin,'runtime/0.1.0/autonomy')
  const boot=join(root,'read-only.mjs')
  writeFileSync(join(root,'feed.json'),JSON.stringify({key:f.cfg.host,all:f.all,data:Object.fromEntries(f.data)}))
  writeFileSync(boot,[
    "import {readFileSync} from 'node:fs'",
    "import {Host} from "+JSON.stringify(pathToFileURL(resolve(dist,'../host.mjs')).href),
    "const {key,all,data}=JSON.parse(readFileSync(new URL('./feed.json',import.meta.url)))",
    "Host.prototype.open=Host.prototype.verify=async function(){this.key=key;return this}",
    "Host.prototype.call=async function(name,p){",
    "if(name==='thread/list')return {data:all.filter(a=>!p.includedThreadIds||p.includedThreadIds.includes(a.id))}",
    "if(name==='thread/read')return {thread:all.find(a=>a.id===p.threadId)}",
    "if(name==='thread/turns/list')return {data:[data[p.threadId]]}",
    "throw Error('unexpected desktop method')}"
  ].join('\n'))
  env.NODE_OPTIONS='--import='+pathToFileURL(boot).href
  const api=await import(pathToFileURL(join(dist,'codex-host.mjs')).href)
  const port={...x.port,exec_command:async({cmd})=>{
    const output=execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',cmd],opts)
    return {output:output.toString(),exit_code:0}
  }}
  guarded(port,env,join(dist,'guard.py'))
  const id=(await x.prepare(x.args('T2'))).rows[0].id
  const inspect=await api.relayViaCodex(port,id)
  assert.equal(inspect.task,'T2')
  assert.equal(inspect.text,'只分析本项目清单')
  const grant={source:'user',explicit:true,grant:inspect.grant}
  assert.equal((await api.relayViaCodex(port,id,grant)).stage,'已投递')
  assert.equal((await api.relayViaCodex(port,id,grant)).replayed,true)
  assert.equal(x.sent.length,1)
  assert.equal(x.cli('claim',x.sent[0],'T2').claim,true)
  assert.equal((await x.stateOf(id)).state,'received')
})
