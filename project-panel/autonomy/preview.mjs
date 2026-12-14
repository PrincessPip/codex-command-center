import {spawn} from 'node:child_process'
import {mkdtempSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createInterface} from 'node:readline'
import {serve} from '../server.mjs'
import {sample} from './sample.mjs'
import {Directory} from './directory.mjs'

const args=process.argv.slice(2)
if(args[0]==='--child'){
  const file=args[1]==='--demo'?sample(mkdtempSync(join(tmpdir(),'autonomy-'))).config:resolve(args[1])
  const app=await serve(false,0,new Directory(file,file+'.sqlite'))
  console.log(app.origin)
  const stop=()=>{app.close();process.exit(0)}
  process.once('SIGINT',stop);process.once('SIGTERM',stop)
  setTimeout(stop,30*60*1000).unref()
}else{
  const child=spawn(process.execPath,['--disable-warning=ExperimentalWarning',fileURLToPath(import.meta.url),'--child',args[0]||'--demo'],
    {stdio:['ignore','pipe','inherit'],windowsHide:true})
  const hard=setTimeout(()=>child.kill(),1810000)
  child.on('exit',code=>{clearTimeout(hard);process.exitCode=code??1})
  process.once('SIGINT',()=>child.kill())
  createInterface({input:child.stdout}).once('line',url=>{
    if(!/^http:\/\/127\.0\.0\.1:\d+$/.test(url))return child.kill()
    console.log(url)
    if(args.includes('--open')&&process.platform==='win32')spawn('explorer.exe',[url],{stdio:'ignore',windowsHide:true}).unref()
  })
}
