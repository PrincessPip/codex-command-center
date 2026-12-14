import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { join } from 'node:path'
const child=spawn(process.execPath,['--disable-warning=ExperimentalWarning',join(import.meta.dirname,'server.mjs'),
  ...(process.argv.includes('--live')?['--live']:['--demo'])],{windowsHide:true,stdio:['ignore','pipe','inherit']})
const timer=setTimeout(()=>child.kill(),7250000)
child.on('exit',code=>{clearTimeout(timer);process.exitCode=code??1})
process.once('SIGINT',()=>child.kill())
process.once('SIGTERM',()=>child.kill())
createInterface({input:child.stdout}).once('line',url=>{
 if(!/^http:\/\/127\.0\.0\.1:\d+$/.test(url))return child.kill()
 console.log(url)
 if(process.argv.includes('--open')&&process.platform==='win32')spawn('explorer.exe',[url],{windowsHide:true,stdio:'ignore'})
})

