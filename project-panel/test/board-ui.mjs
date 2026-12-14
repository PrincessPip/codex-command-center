import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {join} from 'node:path'
import {serve} from '../server.mjs'
import {page} from '../runtime.mjs'
import {fixture} from './project-fixture.mjs'
import {Journal} from '../autonomy/project.mjs'
import {Sources} from '../autonomy/coord.mjs'
import {lab} from './board-fixture.mjs'
const f=lab()
const fixtureProject=fixture()
const book=new Journal(fixtureProject.db)
book.update(f.notes[0].id,{...fixtureProject.req,id:'NOTES-08',next:'核对重启后的列表顺序'})
book.close()
const sources=new Sources([{file:fixtureProject.db,project:'notes',repository:'sample/studio',repo:fixtureProject.repo,sync:true,host:f.p.host.key}])
f.r.sources=sources
const limit=setTimeout(()=>process.exit(2),45000)
f.r.page=k=>page('browser',k)
const server=await serve(false,0,f.r)
const browser=await chromium.launch({channel:'msedge',headless:true,timeout:10000})
try{
 const p=await browser.newPage({viewport:{width:1360,height:900}})
 const errors=[]
 p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(3900)
 const a=f.notes[6],b=f.notes[5],c=f.notes[7]
 const group=id=>p.locator('[data-project="'+id+'"]')
 const note=group('notes')
 const action=name=>p.locator('[data-do="'+name+'"]').first()
 const filter=i=>p.locator('[data-do=filter]').nth(i)
 const update=async()=>{
   const done=p.waitForResponse(r=>r.url().endsWith('/api')&&r.request().postDataJSON().op==='state')
   await action('refresh').click()
   await (await done).finished()
   await p.waitForFunction(()=>!pending)
 }
 const shot=async name=>{
   assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
   if(process.env.PANEL_TEST_OUT)await p.screenshot({path:join(process.env.PANEL_TEST_OUT,name+'.png')})
 }
 await p.goto(server.origin)
 await note.waitFor()
 assert.equal(await p.locator('#stats .stat').count(),4)
 assert.equal(await p.getByText(/跟踪/).count(),0)
 assert.equal(await note.locator('.thread').count(),0)
 f.advance(a);f.advance(b)
 await update()
 assert.equal(await note.locator('.folder .dot').count(),1)
 await note.locator('.folder').click()
 assert.equal(await note.locator('.thread').count(),5)
 await action('moreRows').click()
 assert.equal(await note.locator('.thread').count(),8)
 const list=()=>note.locator('.thread').evaluateAll(xs=>xs.map(x=>x.dataset.id))
 assert.deepEqual(await list(),f.notes.map(x=>x.id))
 await note.locator('[data-do=detail]').nth(6).click()
 await p.locator('dialog.detail').waitFor()
 assert.ok((await p.locator('dialog').innerText()).includes(a.name))
 await action('edit').click()
 await p.locator('#criteria').fill('可独立打开详情')
 await action('save').click()
 await p.getByText('可独立打开详情',{exact:true}).waitFor()
 await p.locator('dialog [data-do=close]').first().click()
 assert.equal(await note.locator('.thread .dot').count(),1)
 assert.deepEqual(await list(),f.notes.map(x=>x.id))
 await note.locator('[data-do=detail]').nth(5).click()
 await p.locator('dialog.detail').waitFor()
 await p.locator('dialog [data-do=close]').first().click()
 assert.equal(await note.locator('.folder .dot').count(),0)
 await note.locator('.favorite').click()
 await note.locator('[aria-pressed=true]').waitFor()
 assert.equal(await p.locator('.group').first().getAttribute('data-project'),'notes')
 await p.reload();await note.locator('[aria-pressed=true]').waitFor()
 c.status={type:'active',activeFlags:[]}
 f.advance(f.notes[1]);f.advance(f.voice)
 await update()
 // A personal note no longer turns a completed thread into an urgent human review.
 assert.equal(await note.locator('.thread').count(),6)
 assert.ok((await list()).includes(c.id))
 assert.equal(await filter(1).locator('b').textContent(),'1')
 assert.equal(await note.locator('.work').count(),1)
 await note.locator('.work').click()
 await p.locator('dialog').getByText('核对重启后的列表顺序').waitFor()
 assert.equal(await p.locator('dialog [data-do=accept],dialog [data-do=check]').count(),0)
 await p.locator('dialog [data-do=close]').first().click()
 const read=sources.read.bind(sources)
 sources.read=(...args)=>{
   const groups=read(...args)
   const job=groups[0].tasks[0]
   groups[0].tasks.push({...job,id:'NOTES-09',waiting:true,phase:'待裁决',next:'三轮返修完成，请选择后续路线',count:3})
   return groups
 }
 await update()
 assert.equal(await filter(2).locator('b').textContent(),'1')
 await shot('board')
 await filter(2).click()
 assert.equal(await note.locator('.work').count(),1)
 await note.locator('.work').click()
 await p.locator('dialog').getByText('待裁决',{exact:true}).waitFor()
 await p.locator('dialog [data-do=close]').first().click()
 await filter(0).click()
 await filter(1).click()
 assert.equal(await p.locator('.thread').count(),1)
 await filter(0).click()
 await p.locator('#lookup').fill('声音调整')
 assert.equal(await p.locator('.thread').count(),1)
 await p.locator('#lookup').fill('')
 await action('theme').click()
 await shot('board-dark')
 for(const width of [390,320]){
   await p.setViewportSize({width,height:850})
   await shot('board-'+width)
 }
 await note.locator('.favorite').click()
 await note.locator('[aria-pressed=false]').waitFor()
 assert.equal(await p.locator('.group').first().getAttribute('data-project'),'voice')
 assert.equal(f.p.get('tasks',a.id).checks[0].label,'可独立打开详情')
 // Populate only this fixture's SQLite, without using any real messaging tools.
 f.p.queue({id:crypto.randomUUID(),action:'add',target:a.id,text:'演练排队内容'})
 f.p.put('orders',{id:crypto.randomUUID(),target:a.id,project:'任务清单',text:'演练回执内容',at:Date.now(),state:'executed'})
 await update()
 const close=async()=>{await p.locator('dialog [data-do=close]').first().click();await p.locator('dialog').waitFor({state:'hidden'})}
 for(const width of [1360,390]){
   await p.setViewportSize({width,height:860})
   await note.locator('[data-do=detail][data-id="'+a.id+'"]').click()
   await p.locator('dialog.detail').waitFor()
   assert.equal(await p.locator('dialog [data-do=accept],dialog [data-do=check]').count(),0)
   await action('edit').click()
   await p.locator('#criteria').fill('验收检查 '+width)
   await action('save').click()
   await p.getByText('验收检查 '+width,{exact:true}).waitFor()
   await close()
   await action('queue').click()
   await p.locator('dialog').getByText('演练排队内容',{exact:true}).waitFor()
   await close()
   await action('receipts').click()
   await p.locator('dialog').getByText('演练回执内容',{exact:true}).waitFor()
   await close()
 }
 const adjust=p.locator('[data-do=assign][data-id="'+a.id+'"]')
 await adjust.click()
 await p.selectOption('#assignment','')
 await action('saveAssign').click()
 await p.locator('[data-project=""] [data-do=assign]').waitFor()
 await adjust.click()
 await p.selectOption('#assignment','notes')
 await action('saveAssign').click()
 await p.locator('dialog').waitFor({state:'hidden'})
 await p.locator('#lookup').fill(a.name)
 await note.locator('[data-do=detail][data-id="'+a.id+'"]').click()
 await p.getByText('验收检查 390',{exact:true}).waitFor()
 await close()
 console.log('PASS detail, edit checklist, queue and receipt contents at 1360/390, clear and restore assignment with original checks')
 assert.deepEqual(errors,[])
 console.log('PASS collapsed dots, per-row read, 5 + urgent, 8 expanded, stable sort, pin, reload, filters, edit, cancel, 1360/390/320')
}finally{await browser.close();server.close();clearTimeout(limit)}
