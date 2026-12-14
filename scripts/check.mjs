import { mkdtempSync,mkdirSync,realpathSync,rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname,join,resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import assert from 'node:assert/strict'

const base=realpathSync.native(tmpdir())
const root=mkdtempSync(join(base,'codex-center-tests-'))
assert.equal(dirname(realpathSync.native(root)),base)
const cwd=resolve(import.meta.dirname,'../project-panel')
const out=resolve(import.meta.dirname,'../outputs/ui')
const env={...process.env,HOME:root,USERPROFILE:root,TMP:root,TEMP:root,TMPDIR:root,
  LOCALAPPDATA:root,CODEX_HOME:join(root,'.codex'),GIT_CONFIG_NOSYSTEM:'1',
  GIT_CONFIG_GLOBAL:join(root,'empty.gitconfig'),PANEL_TEST_OUT:out}
for(const key of ['CODEX_THREAD_ID','CODEX_SESSION_ID','CODEX_APP_RUNTIME_CLI_PATH','NODE_OPTIONS','NODE_PATH','GIT_DIR','GIT_WORK_TREE','GIT_INDEX_FILE'])delete env[key]
function run(args,timeout){
  const result=spawnSync(process.execPath,['--disable-warning=ExperimentalWarning',...args],
    {env,cwd,stdio:'inherit',windowsHide:true,timeout})
  if(result.error)throw result.error
  assert.equal(result.status,0,args[0]+' failed')
}
try{
  run(['--test','--test-timeout=65000','--test-reporter=spec','test/*.test.mjs','../tests/*.test.mjs'],150000)
  if(process.argv.includes('--ui')){
    mkdirSync(out,{recursive:true})
    for(const k of ['HOME','USERPROFILE','LOCALAPPDATA'])if(process.env[k])env['BROWSER_'+k]=process.env[k]
    for(const name of ['view','native','directory-ui','board-ui','confirmation','managed-ui','local-ui']){
      run(['test/'+name+'.mjs',out],70000)
      console.log('PASS '+name)
    }
  }
}finally{
  assert.equal(dirname(realpathSync.native(root)),base)
  assert(root.startsWith(join(base,'codex-center-tests-')))
  rmSync(root,{recursive:true,maxRetries:4,retryDelay:200})
}
