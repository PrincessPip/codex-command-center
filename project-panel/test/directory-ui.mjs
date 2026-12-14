import {chromium} from 'playwright-core'
import {mkdtempSync,mkdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {serve} from '../server.mjs'
import {Directory} from '../autonomy/directory.mjs'
import {sample} from '../autonomy/sample.mjs'
import assert from 'node:assert/strict'

const timeout=setTimeout(()=>process.exit(1),35000)
const {config}=sample(mkdtempSync(join(tmpdir(),'ui-test-')))
const out=resolve(process.argv[2]||'outputs')
mkdirSync(out,{recursive:true})
const app=await serve(false,0,new Directory(config))
const browser=await chromium.launch({channel:'msedge',headless:true,timeout:10000})
try{
 const p=await browser.newPage({viewport:{width:1180,height:940}})
 const errors=[]
 p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(4200)
 await p.goto(app.origin)
 await p.getByText('需确认组件',{exact:true}).waitFor()
 for(const width of [1180,390]){
   await p.setViewportSize({width,height:900})
   assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
   await p.screenshot({path:join(out,'directory-'+width+'.png'),fullPage:true})
 }
 await p.getByText('选择项目',{exact:true}).click()
 await p.selectOption('#project','notes')
 await p.locator('#confirm').click()
 await p.getByText('手动',{exact:true}).waitFor()
 await p.reload()
 await p.locator('.row:has-text("手动") button').click()
 await p.selectOption('#project','')
 await p.locator('#confirm').click()
 await p.getByText('已取消关联',{exact:true}).waitFor()
 await p.locator('#query').fill('同名')
 assert.equal(await p.locator('.row').count(),1)
 await p.locator('#query').fill('')
 await p.locator('nav button').nth(1).click();assert.equal(await p.locator('.row').count(),1)
 await p.locator('nav button').first().click();assert.equal(await p.locator('.row').count(),5)
 assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
 assert.deepEqual(errors,[]); console.log('PASS UI 1180/390, mapping, reload, clear, search, filter')
}finally{await browser.close();app.close();clearTimeout(timeout)}
