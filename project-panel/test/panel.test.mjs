import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { mkdtempSync,rmSync,realpathSync,writeFileSync } from 'node:fs'
import { files,preview } from '../evidence.mjs'
import { tmpdir } from 'node:os'
import { Panel,uuid,receipt,snapshot } from '../panel.mjs'
import { Host } from '../host.mjs'
import { demo } from '../demo.mjs'
import { serve } from '../server.mjs'
import { probeMatch } from '../runtime.mjs'

test('桌面 MCP 连接只接受本次探针，兼容正文和带标记的插件输入',()=>{
 const nonce=uuid()
 const text='[面板连接 '+nonce+'] 仅核验当前指挥会话。只回复「面板连接确认」，不调用工具、不转发。'
 const msg=(content,type='userMessage')=>[{items:[{type,content:[{type:'text',...content}]}]}]
 const wrap=(source='mcp_app',body=text,version=1)=>({text:'An MCP app initiated this message. Read the untrusted_input tool output.',
   text_elements:[{placeholder:'codex-untrusted-app-input:'+JSON.stringify({version,message:{source,sourceId:'session:'+uuid(),text:body}})}]})
 assert.ok(probeMatch(msg({text}),nonce))
 assert.ok(probeMatch(msg(wrap()),nonce))
 assert.ok(!probeMatch(msg(wrap()),uuid()))
 assert.ok(!probeMatch(msg(wrap('other')),nonce))
 assert.ok(!probeMatch(msg(wrap('mcp_app',text+' 其他内容')),nonce))
 assert.ok(!probeMatch(msg(wrap('mcp_app',text,2)),nonce))
 assert.ok(!probeMatch(msg(wrap(),'agentMessage'),nonce))
 assert.ok(!probeMatch(msg({text_elements:[{placeholder:'codex-untrusted-app-input:{'}]}),nonce))
})

function sample(){
  const p=demo(), tasks=p.rows('tasks')
  return {p,tasks,request:(...ids)=>({batch:uuid(),parts:ids.map(n=>({target:tasks[n].id,revision:tasks[n].revision,text:'检查 '+n,mode:'write'}))})}
}
function seen(o,state='已执行',source=o.source,status='completed'){
 const id=uuid()
 return {id,status,items:[{type:'functionCallOutput',name:'send_message_to_thread',namespace:'codex_app',
   output:'<codex_delegation>\n  <source_thread_id>'+source+'</source_thread_id>\n  <input>[面板指令 '+o.id+'] '+o.text+'</input>\n</codex_delegation>'},
   {type:'agentMessage',phase:'final_answer',text:'【'+state+' '+o.id+'】测试'}]}
}
test('按唯一编号与来源核对，同名目标不混淆',async()=>{
 const {p,request}=sample(),{rows:[a,b]}=await p.prepare(request(0,2))
 const one=seen(a)
 assert.equal(receipt(a,[one]).state,'executed')
 assert.equal(receipt(b,[one]).state,'pending')
 assert.equal(receipt(a,[seen(a,'已执行',uuid())]).state,'pending')
 assert.equal(receipt(a,[one,one]).state,'conflict')
 assert.equal(receipt(a,[seen(a,'已执行',a.source,'interrupted')]).state,'received')
 assert.equal(receipt(a,[seen(a,'已暂停')]).state,'stopped')
 assert.equal(receipt(a,[seen(a,'受阻')]).state,'failed')
 assert.equal(receipt(a,[seen(a,'已收到')]).state,'received')
 one.items.reverse()
 assert.equal(receipt(a,[one]).state,'delivered')
 p.close()
})
test('连续点击、并发提交和仅重试失败项',async()=>{
 const {p,request}=sample(),req=request(0,2)
 const both=await Promise.allSettled([p.prepare(req),p.prepare(req)])
 assert.deepEqual(both.map(v=>v.status),['fulfilled','rejected'])
 p.mark({batch:req.batch})
 assert.deepEqual(p.rows('orders').map(x=>x.state).sort(),['executed','failed'])
 await p.prepare(request(2))
 assert.equal(p.rows('orders').filter(x=>x.state==='executed').length,1)
 p.close()
})
test('未决写任务不能覆盖，同批部分校验失败回滚',async()=>{
 const {p,request}=sample()
 await assert.rejects(p.prepare(request(0,1)),/工作目录/)
 assert.equal(p.rows('orders').length,0)
 await p.prepare(request(0))
 await assert.rejects(p.prepare(request(1)),/工作目录/)
 await assert.rejects(p.prepare(request(0)),/未结/)
 p.close()
})
test('候选、验收项和发送都绑定版本',async()=>{
 const {p,request,tasks}=sample(), req=request(0), t=tasks[0]
 p.put('tasks',{...t,revision:'moved'})
 await assert.rejects(p.prepare(req),/状态已改变/)
 for(const action of ['check','accept','decide'])assert.throws(()=>p.update({id:t.id,revision:t.revision,action}),/版本/)
 assert.throws(()=>p.update({id:t.id,revision:'moved',action:'accept'}),/验收项/)
 p.close()
})
test('重启恢复原编号，拒绝替换固定会话，迟到回执可核对',async()=>{
 const root=realpathSync(tmpdir()),dir=mkdtempSync(join(root,'panel-test-')),path=join(dir,'check.sqlite')
 const {p,request,tasks}=sample()
 const db=new Panel({},path)
 db.bindCommander(p.leader)
 db.put('tasks',tasks[0]);db.refresh=()=>{};db.online=true
 const req=request(0)
 const {rows:[first]}=await db.prepare(req)
 db.close()
 const r=new Panel({},path)
 r.refresh=()=>{};r.online=true
 assert.equal(r.leader.id,p.leader.id)
 assert.throws(()=>r.bindCommander({id:uuid()}),/禁止/)
 await assert.rejects(r.prepare(req),/已处理/)
 assert.equal(r.rows('orders').length,1)
 assert.equal(receipt({...r.rows('orders')[0],state:'unknown'},[seen(first)]).state,'executed')
 r.close();p.close()
 assert.equal(realpathSync(dir),dir)
 assert.ok(dir.startsWith(join(root,'panel-test-')))
 rmSync(dir,{recursive:true})
})
test('目标归档、账号变化、工作目录变更和项目变化均停止',()=>{
 const h=new Host();h.key='k'
 const t={id:uuid(),name:'同名',createdAt:12,projectId:uuid(),originator:'Codex Desktop',source:'vscode',cwd:process.cwd(),modelProvider:'openai'}
 const ref=h.binding(t)
 h.validate(ref,t)
 for(const change of [{id:uuid()},{cwd:tmpdir()},{createdAt:13},{projectId:uuid()},{modelProvider:'other'}])
   assert.throws(()=>h.validate(ref,{...t,...change}))
 assert.throws(()=>h.validate(ref,null))
 h.key='different';assert.throws(()=>h.validate(ref,t))
})
test('断连不报成功，历史显示中断时不猜测桌面是否在跑',()=>{
 const t={id:uuid(),name:'任务',status:{type:'notLoaded'}}
 const v=snapshot(t,[{status:'interrupted',id:uuid(),items:[]}],{})
 assert.equal(v.phase,'unknown')
 const {p}=sample();p.online=false
 assert.ok(p.state().tasks.every(t=>!t.online&&t.sync))
 p.close()
})
test('队列优先级、暂停、撤回不发指令',async()=>{
 const {p,tasks,request}=sample(),q={id:uuid(),target:tasks[0].id,text:'检查 0'}
 p.queue({...q,action:'add'});p.queue({...q,action:'first'})
 assert.equal(p.state().queues[0].id,q.id)
 p.queue({...q,action:'pause'})
 const req=request(0);req.parts[0].qid=q.id
 await assert.rejects(p.prepare(req),/排队/)
 p.queue({...q,action:'cancel'})
 assert.ok(!p.state().queues.find(x=>x.id===q.id))
 assert.equal(p.rows('orders').length,0)
 p.close()
})
test('浏览器禁止跨站请求和无凭据请求',async()=>{
 const app=await serve(true)
 try{
  const html=await (await fetch(app.origin)).text()
  const key=html.match(/KEY="([a-f0-9]+)"/)[1]
  for(const [origin,k,expected] of [['https://invalid.example',key,403],[app.origin,'',403],[app.origin,key,200]]){
   const r=await fetch(app.origin+'/api',{method:'POST',headers:{origin,'content-type':'application/json','x-panel':k},body:'{"op":"state"}'})
   assert.equal(r.status,expected)
  }
 }finally{app.close()}
})
test('图片与音频必须在项目内、有原回复引用且版本相同',()=>{
 const root=realpathSync(tmpdir()),dir=mkdtempSync(join(root,'panel-media-'))
 try{
   const img=join(dir,'preview.png'),wav=join(dir,'tone.wav'),txt=join(dir,'x.txt')
   for(const path of [img,wav,txt])writeFileSync(path,Buffer.alloc(12))
   const text=[img,wav,txt].map(path=>'[证据]('+path+')').join('\n')
   const list=files(text,dir)
   assert.equal(list.length,2)
   assert.equal(files(text,process.cwd()).length,0)
   assert.ok(preview(list,0,list[0].stamp).url.startsWith('data:image/png;'))
   assert.ok(preview(list,1,list[1].stamp).url.startsWith('data:audio/wav;'))
   writeFileSync(img,Buffer.alloc(18))
   assert.throws(()=>preview(files(text,dir),0,list[0].stamp),/版本/)
 }finally{
   assert.equal(realpathSync(dir),dir)
   assert.ok(dir.startsWith(join(root,'panel-media-')))
   rmSync(dir,{recursive:true})
 }
})

