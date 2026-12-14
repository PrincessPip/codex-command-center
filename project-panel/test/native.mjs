// Exercise the actual MCP resource, UI and request formats in a simulated parent.
// Never pass a generated UI message to the user's desktop.
import { chromium } from 'playwright-core'
import { demo } from '../demo.mjs'
import { Runtime,page } from '../runtime.mjs'
import { uuid } from '../panel.mjs'
import { strict as assert } from 'node:assert'
import { once } from 'node:events'
import http from 'node:http'
import { resolve } from 'node:path'
import { mkdirSync } from 'node:fs'

const timer=setTimeout(()=>process.exit(1),35000)
const runtime=new Runtime(demo())
const sent=[]
let bound=false
const proxy=http.createServer((req,res)=>res.end('<!doctype html><iframe style="width:460px;height:790px"></iframe>'))
proxy.listen(0,'127.0.0.1');await once(proxy,'listening')
const browser=await chromium.launch({channel:'msedge',headless:true,timeout:10000})
try{
 const p=await browser.newPage()
 p.on('pageerror',e=>{console.error(e);process.exitCode=1})
 p.setDefaultTimeout(4500)
 await p.goto('http://127.0.0.1:'+proxy.address().port)
 await p.exposeFunction('testCall',async m=>{
   if(m.method==='ui/initialize')return {hostContext:{theme:'dark'},hostCapabilities:{message:{text:{}}}}
   if(m.method==='ui/message'){
     assert.equal(m.params._meta['openai/message'].target,'active')
     sent.push(m.params.content[0].text)
     return {}
   }
   assert.equal(m.method,'tools/call')
   const data=m.params.arguments.data
   if(data.op==='bound')return {structuredContent:{bound:bound&&sent[0].includes(data.nonce)}}
   return {structuredContent:await runtime.run(data)}
 })
 await p.evaluate(html=>{
    window.onmessage=async e=>{
      const m=e.data
      if(m.id)e.source.postMessage({jsonrpc:'2.0',id:m.id,result:await window.testCall(m)},'*')
    }
    document.querySelector('iframe').srcdoc=html
 },page('thread',uuid()))
 const f=p.frameLocator('iframe')
 await f.getByText('连接固定会话',{exact:true}).waitFor()
 const out=resolve(process.env.PANEL_TEST_OUT||'outputs/ui')
 mkdirSync(out,{recursive:true})
 await p.setViewportSize({width:1500,height:940})
 await p.locator('iframe').evaluate(el=>{el.style.cssText='border:none;width:1470px;height:910px'})
 // Reproduce the desktop's dark backing canvas even when the app switches to light.
 await f.locator('body').evaluate(el=>{el.style.background='#191919'})
 for(const theme of ['dark','light']){
   assert.equal(await f.locator('html').getAttribute('data-panel-theme'),theme)
   const contrast=await f.locator('main').evaluate(el=>{
     function luminance(s) {
       const channels=s.match(/\d+/g).slice(0,3).map(n=>n/255).map(n=>n<=.04045?n/12.92:((n+.055)/1.055)**2.4)
       return channels[0]*.2126+channels[1]*.7152+channels[2]*.0722
     }
     const a=luminance(getComputedStyle(el).backgroundColor),b=luminance(getComputedStyle(el.querySelector('h2')).color)
     return (Math.max(a,b)+.05)/(Math.min(a,b)+.05)
   })
   assert.ok(contrast>=4.5)
   console.log(theme,'标题对比度',contrast.toFixed(1))
   await p.locator('iframe').screenshot({path:out+'/'+theme+'.png',animations:'disabled'})
   await f.locator('[data-do=theme]').click()
 }
 await p.locator('iframe').evaluate(el=>{el.style.cssText='width:460px;height:790px'})
 await f.getByText('连接固定会话',{exact:true}).click()
 await f.getByText('重新核对绑定').waitFor()
 assert.equal(sent.length,1)
 assert.ok(sent[0].startsWith('[面板连接 '))
 // Wrong active thread must not receive project content.
 await f.locator('#input').fill('私有草稿')
 await f.locator('#ask').click()
 await f.locator('#copytext').waitFor()
 assert.equal(sent.length,1)
 await f.locator('[data-do=close]').click()
 bound=true
 await f.getByText('重新核对绑定').click()
 await f.getByText(/已核对固定指挥会话/).waitFor()
 await f.locator('input[data-do=select]').nth(0).click()
 await f.locator('input[data-do=select]').nth(2).click()
 await f.locator('[data-do=manual]').click()
 await f.locator('#p0').fill('甲目标')
 await f.locator('#p1').fill('乙目标')
 await f.locator('[data-do=send]').click()
 await f.locator('#body .executed').waitFor()
 assert.equal(sent.length,2)
 assert.ok(sent[1].includes('不构成用户授权')&&!sent[1].includes('我是用户'))
 const rows=JSON.parse(sent[1].split('\n').at(-1))
 assert.ok(rows[0].prompt.includes('甲目标')&&!rows[0].prompt.includes('乙目标'))
 assert.ok(rows[1].prompt.includes('乙目标')&&!rows[1].prompt.includes('甲目标'))
 assert.ok(rows[0].threadId!==rows[1].threadId)
 console.log('模拟宿主通过 · 错误会话无项目信息，绑定后一次确认两份独立分项')
 // A reply from an earlier request or a reordered pair cannot populate the review.
 await f.locator('dialog [data-do=close]').first().click()
 await f.locator('input[data-do=select]').nth(2).click()
 await f.locator('input[data-do=select]').nth(0).click()
 await f.locator('#input').fill('第一个只回显甲，第二个只回显乙。')
 await f.locator('#ask').click()
 await f.locator('#input:placeholder-shown').waitFor()
 assert.equal(sent.length,3)
 const [instruction,payload]=sent[2].split('\n')
 const key=JSON.parse(instruction.match(/格式 (\{.*\})。$/)[1]).id
 const {targets}=JSON.parse(payload)
 assert.deepEqual(targets.map(t=>t.id),[rows[1].threadId,rows[0].threadId])
 const parts=targets.map((t,i)=>({target:t.id,text:i?'回显乙':'回显甲'}))
 async function proposal(id,parts){
   runtime.panel.leadTurns=[{status:'completed',items:[{type:'agentMessage',phase:'final_answer',id:uuid(),text:JSON.stringify({id,parts})}]}]
   await f.locator('[data-do=refresh]').click()
   await f.locator('#chat .msg').filter({hasText:'分项建议 '+targets.find(t=>t.id===parts[0].target).project+' · '+parts[0].text}).waitFor()
 }
 await proposal(uuid(),parts)
 assert.equal(await f.locator('[data-do=plan]').count(),0)
 await proposal(key,[...parts].reverse())
 assert.equal(await f.locator('[data-do=plan]').count(),0)
 await proposal(key,parts)
 await f.getByText('查看 AI 分项').click()
 assert.equal(await f.locator('#p0').inputValue(),'回显甲')
 assert.equal(await f.locator('#p1').inputValue(),'回显乙')
 assert.equal(await f.locator('#m0').inputValue(),'read')
 assert.equal(await f.locator('#m1').inputValue(),'read')
 assert.equal(sent.length,3)
 await f.getByText('交给指挥核对',{exact:true}).click()
 await f.locator('#body .executed').nth(1).waitFor()
 assert.equal(sent.length,4)
 const proposed=JSON.parse(sent[3].split('\n').at(-1))
 assert.deepEqual(proposed.map(r=>r.threadId),targets.map(t=>t.id))
 for(const [i,r] of proposed.entries()){
   assert.ok(r.prompt.includes(parts[i].text)&&!r.prompt.includes(parts[1-i].text))
 }
 console.log('模拟 AI 拆分通过 · 过期及错序回复不可送审，核对前不发送，两个只读目标独立')
}finally{runtime.close();await browser.close();proxy.close();clearTimeout(timer)}

