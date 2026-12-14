import { chromium } from 'playwright-core'
import { serve } from '../server.mjs'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'

const timeout=setTimeout(()=>process.exit(1),50000)
const out=resolve(process.env.PANEL_TEST_OUT||'outputs/ui')
mkdirSync(out,{recursive:true})
const browser=await chromium.launch({channel:'msedge',headless:true,timeout:10000})
const errors=[]
const p=await browser.newPage({viewport:{width:1380,height:930}})
p.on('pageerror',e=>{console.error(e);errors.push(e.message)})
p.setDefaultTimeout(4500)
const click=async d=>p.locator('[data-do="'+d+'"]:visible').first().click()
const snap=async name=>{await p.screenshot({path:out+'/'+name+'.png',fullPage:name==='总览'})}
try {
 for(const demo of [true]){
   const app=await serve(demo)
   try{
     await p.goto(app.origin)
     await p.locator('.group').first().waitFor()
     console.log(demo?'demo':'live',await p.locator('.group').count(),await p.locator('.task').count())
     if(demo) {
       assert.equal(await p.locator('.task').count(),6)
       await snap('总览')
       await p.setViewportSize({width:394,height:840})
       assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
       await snap('速览')
       await p.setViewportSize({width:1380,height:930})
       await click('detail');await click('choiceA')
       await click('send');await p.locator('#body .executed').waitFor();await click('close')
       await p.locator('input[data-do=select]').nth(2).click()
       await p.locator('input[data-do=select]').nth(4).click()
       await click('manual')
       await p.locator('#p0').fill('只核对最后一条回执。')
       await p.locator('#p1').fill('检查完这个样本就停。')
       await snap('分项')
       await click('send');await p.locator('#body .failed').waitFor()
       assert.equal(await p.locator('#body .executed').count(),2)
       await click('retry');await click('send')
       await p.waitForFunction(()=>document.querySelectorAll('#body .executed').length===3)
       await click('close');await click('queue');await click('qpause')
       await p.getByText('恢复',{exact:true}).waitFor()
     }
   }catch(e){console.log((await p.locator('body').innerText()).slice(-650));throw e}
   finally{app.close()}
 }
 assert.deepEqual(errors,[])
}finally{await browser.close();clearTimeout(timeout)}

