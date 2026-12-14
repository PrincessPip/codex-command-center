import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {mkdtempSync} from 'node:fs'
import {sample,save} from '../autonomy/sample.mjs'
import {Panel,uuid} from '../panel.mjs'
import {Host} from '../host.mjs'
import {Runtime} from '../runtime.mjs'
export function lab(dir=mkdtempSync(join(tmpdir(),'panel-040-')),db=join(dir,'db.sqlite')){
 const f=sample(dir)
 const {cfg,projects,feed}=f
 delete cfg.snapshot
 cfg.roles=[]
 cfg.demo=false
 projects[0].createdAt='2025-03-04'
 projects[1].createdAt=1777000000
 projects.push({id:'empty',label:'暂未开工',repository:'more/empty',createdAt:'2024-01-01'})
 save(cfg.registry,{projects})
 const now=Math.floor(Date.now()/1000)-1000
 const group=(t,i)=>({...t,id:uuid(),originator:'unit',createdAt:now-i,updatedAt:now,status:{type:'notLoaded'},archived:false})
 const leader=group(feed.threads[2],100)
 cfg.commander=leader.id
 cfg.enabled=true
 const notes=Array.from({length:8},(_,i)=>({...group(feed.threads[0],i+1),name:'清单任务 '+(i+1)}))
 const voice={...group(feed.threads[2],30),name:'声音调整'}
 const mirror={...group(feed.threads[3],50),name:'归档整理'}
 const all=[leader,voice,...notes,mirror].reverse()
 const calls=[],data=new Map(),history=new Map()
 function advance(t,status='completed',fresh=true){
   const turn={id:fresh?uuid():data.get(t.id).id,status,items:status==='completed'?[{id:uuid(),type:'agentMessage',phase:'final_answer',text:'结果 '+t.name}]:[],completedAt:now}
   if(fresh&&data.has(t.id))history.set(t.id,[data.get(t.id),...(history.get(t.id)||[])])
   data.set(t.id,turn);t.updatedAt++
 }
 all.forEach(t=>advance(t))
 save(f.config,cfg)
 const rpc={connected:true,close(){},async call(name,params){
   if(name==='thread/list'){
     const ids=params.includedThreadIds
     return {data:all.filter(x=>!x.archived&&(!ids||ids.includes(x.id)))}
   }
   if(name==='thread/read')return {thread:all.find(x=>x.id===params.threadId&&!x.archived)}
   if(name==='thread/turns/list'){
     const {threadId:id,itemsView}=params
     calls.push({id,itemsView})
     const turn=data.get(id)
     if(!turn)throw Error('not available')
     const offset=Number(params.cursor||0),end=offset+params.limit
     const turns=[turn,...(history.get(id)||[])]
     const part=turns.slice(offset,end),nextCursor=end<turns.length?String(end):null
     if(itemsView==='notLoaded')return {data:part.map(t=>({...t,items:[]})),nextCursor}
     if(itemsView==='full')return {data:part,nextCursor}
   }
   throw Error('unexpected call '+name)
 }}
 const create=()=>{
   const host=new Host(rpc)
   host.key=cfg.host;host.verify=async()=>host
   const panel=new Panel(host,db)
   panel.bindCommander(host.binding(leader))
   return new Runtime(panel,resolve(dir))
 }
 let runtime=create()
 const state=(extra={})=>runtime.run({op:'state',...extra})
 const focus=(r,read=true)=>runtime.run({op:'focus',id:r.id,stamp:r.stamp,project:r.project,read})
 const pin=(p,pinned=true)=>runtime.run({op:'favorite',id:p.id,identity:p.identity,pinned})
 const full=()=>calls.filter(x=>x.id!==leader.id&&x.itemsView==='full').map(x=>x.id)
 return {state,focus,pin,notes,voice,mirror,all,advance,calls,full,leader,dir,data,cfg,
   get r(){return runtime},get p(){return runtime.panel},
   reopen(){runtime.close();runtime=create()},close(){runtime.close()}}
}
