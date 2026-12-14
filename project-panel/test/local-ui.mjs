import {launch} from './browser.mjs'
import { mkdtempSync, mkdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join,resolve } from 'node:path'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import assert from 'node:assert/strict'
import { fixture } from './project-fixture.mjs'

const root=mkdtempSync(join(tmpdir(),'local-view-'))
process.env.LOCALAPPDATA=root
const { init,register,owner }=await import('../../lib/workspace.mjs')
init()
const sample=JSON.parse(readFileSync(new URL('../../examples/task.json',import.meta.url)))
for(const [id,label] of [['orders','订单服务'],['reports','报表导出']]){
  const {repo}=fixture()
  register(id,repo,label)
  const {digest}=JSON.parse(owner(id,'rules',[],true))
  owner(id,'ack',[digest],true)
  owner(id,'create',[],true,{...sample,next:id==='orders'?sample.next:'验证两份同名报表。'})
}
const child=spawn(process.execPath,['--disable-warning=ExperimentalWarning',resolve(import.meta.dirname,'../../center.mjs'),'board'],
 {env:process.env,timeout:35000,windowsHide:true,stdio:['ignore','pipe','inherit']})
const done=once(child,'exit')
const limit=setTimeout(()=>{child.kill();process.exit(2)},40000)
let browser
try{
  const url=(await createInterface({input:child.stdout})[Symbol.asyncIterator]().next()).value
  assert.match(url,/^http:\/\/127\.0\.0\.1:\d+$/)
  browser=await launch()
  const p=await browser.newPage({viewport:{width:1152,height:820}})
  p.setDefaultTimeout(4500)
  const errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  await p.goto(url)
  await p.getByText('订单服务',{exact:true}).waitFor()
  assert.equal(await p.locator('summary').count(),2)
  await p.locator('summary').first().click()
  await p.getByText(/实现标记功能/).waitFor()
  const out=resolve(process.env.PANEL_TEST_OUT||'outputs/ui')
  mkdirSync(out,{recursive:true})
  for(const width of [1152,360]){
    await p.setViewportSize({width,height:820})
    assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    await p.screenshot({path:join(out,'local-'+width+'.png')})
  }
  await p.locator('#search').fill('报表导出')
  assert.equal(await p.locator('details').count(),1)
  await p.locator('#filter').selectOption('accepted')
  await p.getByText(/没有符合/).waitFor()
  await p.locator('#refresh').click()
  assert.deepEqual(errors,[])
  console.log('PASS offline UI, 1152/360, search, filter, detail')
}finally{
  await browser?.close()
  child.kill()
  await done
  clearTimeout(limit)
}
