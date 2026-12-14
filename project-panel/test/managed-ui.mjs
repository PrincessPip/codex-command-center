import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {join} from 'node:path'
import {serve} from '../server.mjs'
import {page} from '../runtime.mjs'
import {managed} from './managed-fixture.mjs'
const limit=setTimeout(()=>process.exit(2),45000)
const x=await managed(true,true),{f}=x
f.r.page=k=>page('browser',k)
const server=await serve(false,0,f.r)
const browser=await chromium.launch({channel:'msedge',headless:true,timeout:12000})
try{
  const p=await browser.newPage({viewport:{width:1360,height:900}})
  const errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  p.setDefaultTimeout(5000)
  const action=n=>p.locator('[data-do="'+n+'"]').first()
  const shot=async n=>{
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&document.querySelector('dialog').scrollWidth<=document.querySelector('dialog').clientWidth+1))
    if(process.env.PANEL_TEST_OUT)await p.screenshot({path:join(process.env.PANEL_TEST_OUT,n+'.png')})
  }
  await p.goto(server.origin)
  await p.locator('[data-project="notes"] .folder').click()
  await p.locator('[data-do=work][data-id="notes/T2"]').click()
  await action('routeWork').click()
  assert.equal(await p.locator('#route0 option:checked').textContent(),'notes / T2')
  assert.equal(await p.locator('#route0 option').count(),3)
  await p.locator('#m0').selectOption('write')
  await p.locator('#p0').fill('按已定方案调整清单顺序')
  await shot('task')
  await action('enqueue').click()
  await action('qsend').click()
  assert.equal(await p.locator('#route0 option:checked').textContent(),'notes / T2')
  assert.equal(await p.locator('#m0').inputValue(),'write')
  await action('send').click()
  const draft=await p.locator('#copytext').inputValue()
  assert.match(draft,/【受管分项草稿】/)
  assert.doesNotMatch(draft,/send_message_to_thread|token|grant/)
  assert.equal(x.sent.length,0)
  const id=f.p.rows('orders')[0].id
  assert.ok(draft.includes(id))
  const inspect=await x.inspect(id)
  assert.equal(inspect.task,'T2')
  assert.equal(inspect.mode,'write')
  assert.equal((await x.send(id,inspect.grant)).stage,'已投递')
  assert.equal(x.sent.length,1)
  assert.match(x.sent[0].prompt,/按已定方案执行/)
  assert.equal(x.cli('claim',x.sent[0],'T2').claim,true)
  x.cli('executed',x.sent[0],'T2')
  x.pass(id,'T2')()
  await p.setViewportSize({width:390,height:780})
  await p.reload()
  await p.locator('[data-project="notes"]').waitFor()
  await action('receipts').click()
  const dlg=p.locator('dialog')
  await dlg.getByText('已验收',{exact:true}).waitFor()
  assert.match(await dlg.innerText(),/notes \/ T2/)
  await shot('receipt')
  assert.deepEqual(errors,[])
  console.log('PASS 1360 shared workspace -> T2 -> write queue -> draft (0 sends) -> simulated host (1) -> claim/execute -> synthetic archived acceptance -> 390 reload, no overflow or page errors')
}finally{await browser.close();server.close();clearTimeout(limit)}
