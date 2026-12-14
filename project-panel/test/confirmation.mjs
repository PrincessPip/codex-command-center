// No desktop transport. Only the local iframe's simulated parent receives UI messages.
import {chromium} from 'playwright-core'
import {once} from 'node:events'
import http from 'node:http'
import assert from 'node:assert/strict'
import {demo} from '../demo.mjs'
import {Runtime,page} from '../runtime.mjs'
import {Panel,uuid} from '../panel.mjs'

const limit=setTimeout(()=>process.exit(2),32000)
const proxy=http.createServer((req,res)=>res.end('<!doctype html><iframe style="width:1100px;height:850px"></iframe>'))
proxy.listen(0,'127.0.0.1');await once(proxy,'listening')
const browser=await chromium.launch({channel:'msedge',headless:true,timeout:10000})
try{
 for(const mode of ['wrong','cancel','reject','accept']){
  const panel=demo(),runtime=new Runtime(panel)
  panel.mark=Panel.prototype.mark
  const leader=panel.leader.id,active=mode==='wrong'?uuid():leader
  const attempts=[],delivered=[],calls=[]
  const p=await browser.newPage()
  p.setDefaultTimeout(4800)
  await p.goto('http://127.0.0.1:'+proxy.address().port)
  await p.exposeFunction('local',async m=>{
   if(m.method==='ui/initialize')return {hostContext:{},hostCapabilities:{message:{text:{}}}}
   if(m.method==='ui/message'){
    assert.equal(m.params._meta['openai/message'].target,'active')
    const text=m.params.content[0].text
    if(text.startsWith('[面板连接 ')){
     if(active===leader)panel.leadTurns=[{items:[{type:'userMessage',content:[{type:'text',text}]}]}]
     return {}
    }
    attempts.push(text)
    if(mode==='reject')return {isError:true}
    delivered.push({active,text})
    return {}
   }
   assert.equal(m.method,'tools/call')
   assert.equal(m.params.name,'panel_action')
   const data=m.params.arguments.data
   assert.ok(['state','bound','update','prepare','sent'].includes(data.op))
   calls.push(data.op)
   return {structuredContent:await runtime.run(data)}
  })
  await p.evaluate(html=>{
   window.onmessage=async e=>{
    if(e.data.id)e.source.postMessage({jsonrpc:'2.0',id:e.data.id,result:await window.local(e.data)},'*')
   }
   document.querySelector('iframe').srcdoc=html
  },page('thread',uuid()))
  const f=p.frameLocator('iframe')
  await f.getByText('连接固定会话',{exact:true}).click()
  await f.getByText(mode==='wrong'?/重新核对绑定/:/已核对固定指挥会话/).waitFor()
  await f.locator('input[data-do=select]').first().click()
  await f.locator('[data-do=manual]').click()
  await f.locator('#p0').fill('仅供核对的测试任务')
  assert.equal(attempts.length,0)
  if(mode==='cancel'){
   await f.getByText('取消',{exact:true}).click()
   await f.locator('dialog').waitFor({state:'hidden'})
   assert.ok(!calls.includes('prepare')&&panel.rows('orders').length===0)
  }else{
   await f.locator('[data-do=send]').click()
   if(mode==='wrong')await f.locator('#copytext').waitFor()
   if(mode==='reject')await f.getByText('宿主未确认发送').waitFor()
   if(mode==='accept'){
    await f.locator('#body .sent').waitFor()
    const msg=delivered[0]
    assert.equal(msg.active,leader)
    assert.ok(msg.text.includes('固定指挥会话 '+leader)&&msg.text.includes('仅供核对的测试任务'))
    assert.ok(msg.text.includes('不构成用户授权')&&msg.text.includes('若用户没有确认，不调用工具、不发送'))
    assert.ok(msg.text.includes('请先读取当前 CODEX_THREAD_ID 核对自己的会话'))
    assert.equal(panel.rows('orders')[0].state,'sent')
   }else assert.equal(panel.rows('orders')[0].state,'pending')
  }
  assert.equal(calls.includes('sent'),mode==='accept')
  assert.equal(attempts.length,Number(mode==='reject'||mode==='accept'))
  assert.equal(delivered.length,Number(mode==='accept'))
  console.log(mode,'requests',attempts.length,'delivered',delivered.length,'order',panel.rows('orders')[0]?.state??'none')
  runtime.close();await p.close()
 }
}finally{await browser.close();proxy.close();clearTimeout(limit)}
