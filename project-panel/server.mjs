import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { Runtime,page } from './runtime.mjs'
import { demo } from './demo.mjs'

export async function serve(simulate=false,port=0,directory=null) {
 const runtime=directory??new Runtime(simulate?demo():undefined)
 const key=randomBytes(32).toString('hex')
 let origin
 const server=createServer(async(req,res)=>{
   const end=(status,body,type='application/json')=>{
     res.writeHead(status,{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store',
       'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
       'Content-Security-Policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src data:; media-src data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"})
     res.end(typeof body==='string'?body:JSON.stringify(body))
   }
   if(req.headers.host!==origin?.slice(7))return end(403,{})
   if(req.url==='/'&&req.method==='GET')return end(200,directory?directory.page(key):page(simulate?'demo':'browser',key),'text/html')
   if(req.method!=='POST'||req.url!=='/api'||req.headers.origin!==origin||req.headers['x-panel']!==key||
     req.headers['content-type']!=='application/json')return end(403,{})
   try{
     let raw='';req.setEncoding('utf8')
     for await (const chunk of req){raw+=chunk;if(raw.length>60000)return end(413,{})}
     end(200,await runtime.run(JSON.parse(raw)))
   }catch(e){end(400,{error:e.message})}
 })
 server.requestTimeout=30000
 await new Promise((resolve,reject)=>server.once('error',reject).listen(port,'127.0.0.1',resolve))
 origin='http://127.0.0.1:'+server.address().port
 return {origin,runtime,close:()=>{server.close();server.closeAllConnections();runtime.close()}}
}
if (process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const s=await serve(!process.argv.includes('--live'),Number(process.env.PANEL_PORT)||0)
 console.log(s.origin)
 const stop=()=>{s.close();process.exit(0)}
 process.once('SIGINT',stop);process.once('SIGTERM',stop)
 setTimeout(stop,2*60*60*1000).unref()
}
