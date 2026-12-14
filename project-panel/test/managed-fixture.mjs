import {join,resolve} from 'node:path'
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {execFileSync} from 'node:child_process'
import assert from 'node:assert/strict'
import {uuid} from '../panel.mjs'
import {lab} from './board-fixture.mjs'
import {save} from '../autonomy/sample.mjs'
import {git,head,Journal,digest} from '../autonomy/project.mjs'
import {request,review} from '../autonomy/review.mjs'
import {task} from './project-fixture.mjs'
import {enroll} from '../autonomy/relay.mjs'
import {command} from '../autonomy/commander.mjs'
import {guarded} from './guard-fixture.mjs'
import {relayViaCodex} from '../autonomy/codex-host.mjs'
export async function managed(second=false,shared=false){
 const root=mkdtempSync(join(tmpdir(),'e41-'))
 const home=join(root,'CodexCommandCenter'),dir=join(home,'production')
 const f=lab(dir,join(home,'panel.sqlite')),repo=join(dir,'studio'),a=f.notes[0]
 if(shared){
   const cfg=f.cfg,reg=JSON.parse(readFileSync(cfg.registry))
   reg.projects.push({id:'workspace',label:'共同工作区',repository:'sample/root'})
   cfg.roots.push({path:dir,repository:'sample/root',exact:true})
   save(cfg.registry,reg);save(join(dir,'config.json'),cfg)
   a.cwd=dir
 }
 const rec=join(home,'records/project-notes'),file=join(rec,'tasks.sqlite'),ledger=join(rec,'relay.sqlite')
 mkdirSync(rec,{recursive:true})
 git(repo,'init','-q')
 writeFileSync(join(repo,'list.mjs'),'export const item=1\n')
 git(repo,'add','list.mjs')
 git(repo,'-c','user.name=Test','-c','user.email=unit@localhost.invalid','-c','commit.gpgsign=false','commit','-qm','base')
 const s={file,repo,host:f.cfg.host,project:'notes',repository:'sample/studio',relay:true,sync:true}
 const settings=()=>save(join(dir,'coordination.json'),{projects:[s]})
 const j=new Journal(file,{commander:f.leader.id})
 const create=id=>j.update(a.id,{...task(repo),request:'REQ-'+id,id})
 create('T1')
 if(second)create('T2')
 settings()
 enroll(ledger,s,'first-use')
 function input(text='按刚才核对的分项执行',extra={}){
  f.data.set(f.leader.id,{id:uuid(),status:'inProgress',items:[{id:uuid(),type:'userMessage',content:[{type:'text',text,...extra}]}]})
 }
 input()
 const row=(await f.state()).directory.threads.find(t=>t.id===a.id)
 const state=await f.focus(row,false)
 function args(id='T1'){
   const choice=state.directory.routes[a.id].find(x=>x.task===id)
   return {op:'prepare',batch:uuid(),parts:[{target:a.id,mode:'read',route:choice.stamp,revision:f.p.get('tasks',a.id).revision,text:'只分析本项目清单'}]}
 }
 const calls=[],sent=[]
 const port={
   async exec_command({cmd}){
     assert.match(cmd,/commander\.mjs"/)
     const [op,request,approval,hostId,threadId]=cmd.split('commander.mjs" ')[1].split(' ')
     calls.push(op)
     const v=await command(f.r,f.leader.id,{op,request,approval,activeTurn:hostId,ack:{hostId,threadId}})
     return {exit_code:0,output:JSON.stringify(v)}
   },
   async mcp__codex_app__read_thread({threadId}){
     assert.equal(threadId,f.leader.id)
     return {content:[{text:JSON.stringify({thread:{id:threadId,kind:'codex',hostId:'local'},turns:[f.data.get(threadId)]})}]}
   },
   async mcp__codex_app__send_message_to_thread(msg){
     sent.push(msg)
     return {content:[{text:JSON.stringify({hostId:'local',threadId:msg.threadId})}]}
   }
 }
 const inspect=id=>relayViaCodex(port,id)
 const send=(id,grant)=>relayViaCodex(port,id,{grant,source:'user',explicit:true})
 const prepare=async req=>(await f.r.run(req??args()))
 const stateOf=async id=>(await f.state()).orders.find(o=>o.id===id)
 save(join(home,'projects.json'),{version:1,projects:[{id:'notes',repo}]})
 const cliEnv={...process.env,CODEX_THREAD_ID:a.id,LOCALAPPDATA:root,USERPROFILE:root,HOME:root}
 guarded(port,{...cliEnv,CODEX_THREAD_ID:f.leader.id})
 let ready=false
 const cli=(op,msg=sent[0],taskId='T1')=>{
   const packet=JSON.parse(msg.prompt.match(/^项目任务 (\{.*?\})，/)[1])
   assert.equal(packet.project,'notes');assert.equal(packet.task,taskId)
   const app=resolve(import.meta.dirname,'../../project-owner')
   if(!ready){
     const run=(op,...args)=>JSON.parse(execFileSync('python',['-I','-B','-X','utf8',join(app,'flow.py'),'notes',op,repo,...args],{env:cliEnv,timeout:12000,windowsHide:true,stdio:'pipe'}))
     const {digest}=run('rules')
     assert.equal(run('ack',digest).digest,digest)
     ready=true
   }
   const cmd=['python','-I','-B','-X','utf8',join(app,'flow.py')]
   return JSON.parse(execFileSync(cmd[0],[...cmd.slice(1),'notes',op],{input:JSON.stringify({id:taskId,request:packet.request,token:packet.token}),
     env:cliEnv,timeout:11000,windowsHide:true,stdio:'pipe'}))
 }
 const mutate=(op,params={},id='T1')=>{
   const t=j.read(id)
   return j.update(a.id,{op,id,rev:t.rev,ticket:t.active?.ticket,...params},review)
 }
 function pass(requestId,id='T1'){
   const active=mutate('submit',{batch:uuid(),commit:head(repo),version:1,paths:['list.mjs'],observations:'fixture',requestId},id)
   const xml=request(active).prompt.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
   const ticket=active.active.ticket,thread=uuid()
   mutate('bind',{thread},id)
   const packet='<codex_delegation>\n  <source_thread_id>'+a.id+'</source_thread_id>\n  <input>'+xml+'</input>\n</codex_delegation>'
   const report={ticket,coverage:'pass',implementation:'pass',gaps:[],findings:[],checks:task(repo).criteria.map(c=>({id:c.id,status:'pass',evidence:'mock'}))}
   const received=mutate('receive',{transcript:{thread:{id:thread,hostId:'local',model:'gpt-fixture',kind:'codex'},page:{hasMore:false},turns:[{id:uuid(),status:'completed',items:[
    {type:'functionCallOutput',name:'create_thread',namespace:'codex_app',output:{truncated:false,text:packet}},
    {type:'agentMessage',phase:'final_answer',text:JSON.stringify(report)}]}]}},id)
   return ()=>mutate('archive',{ticket,receipt:{threadId:thread,archived:true},confirmed:true,reportHash:digest(received.rounds.at(-1).report)},id)
 }
 return {root,home,dir,f,s,a,j,ledger,port,calls,sent,create,settings,input,inspect,send,prepare,stateOf,cli,mutate,pass,args,close(){j.close();f.close()}}
}
