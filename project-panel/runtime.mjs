import { readFileSync,existsSync } from 'node:fs'
import { join } from 'node:path'
import { routes,refreshOrders } from './autonomy/routing.mjs'
import { Sources } from './autonomy/coord.mjs'
import { Board,demoIndex } from './board.mjs'
import { Directory } from './autonomy/directory.mjs'
import { Host,check } from './host.mjs'
import { Panel,home,visible } from './panel.mjs'
import {files,preview} from './evidence.mjs'

export function page(mode,key='') {
  const read=file=>readFileSync(new URL('./web/'+file, import.meta.url),'utf8')
  return read('index.html').replace('/*STYLES*/',()=>read('styles.css'))
    .replace('/*APP*/',()=> 'const MODE='+JSON.stringify(mode)+', KEY='+JSON.stringify(key)+';\n'+read('app.js'))
}
// Desktop wraps app-authored text as untrusted_input. This probe establishes
// the destination of ui/message only. It can never grant permission to act.
export function probeMatch(turns,nonce){
  if(!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(nonce))return false
  const probe='[面板连接 '+nonce+'] 仅核验当前指挥会话。只回复「面板连接确认」，不调用工具、不转发。'
  const prefix='codex-untrusted-app-input:'
  return turns.some(t=>t.items.some(i=>i.type==='userMessage'&&i.content?.some(c=>{
    if(c.type!=='text')return false
    if(c.text===probe)return true
    return c.text_elements?.some(el=>{
      const tag=el.placeholder
      if(typeof tag!=='string'||!tag.startsWith(prefix)||tag.length>4096)return false
      try{
        const {version,message}=JSON.parse(tag.slice(prefix.length))
        return version===1 && message?.source==='mcp_app' &&
          /^session:[0-9a-f-]{36}$/.test(message.sourceId) && message.text===probe
      }catch{return false}
    })
  })))
}
export class Runtime {
  constructor(panel=new Panel(new Host()),dir=join(home,'production')){
    this.panel=panel
    this.standalone=!panel.demo&&dir===join(home,'production')
    this.dir=dir
    if(!panel.demo&&existsSync(join(dir,'config.json')))
      this.directory=new Directory(join(dir,'config.json'),join(dir,'directory.sqlite'),panel.host)
    if(!panel.demo)this.sourcePath=join(dir,'coordination.json')
    this.board=new Board(panel,this.directory)
    this.last=Promise.resolve()
  }
  async load(offline=false){
    if(!this.directory)return {projects:[],threads:[],at:offline?null:Date.now(),warning:'未配置登记目录'}
    this.directory.host=this.panel.host
    this.directory.manual=new Map(this.panel.rows('tasks').filter(t=>!t.scope).map(t=>[t.id,t]))
    try{return await this.directory.run({op:'state',offline})}
    catch{return {projects:[],threads:[],warning:'请核对登记表与工作区映射'}}
  }
  run(input){
    const call=this.last.then(async()=>{
      const result=await this.operation(input)
      if(!result?.tasks)return result
      if(this.panel.demo){
        const d=demoIndex(result)
        for(const x of d.projects)x.pinned=this.panel.get('favorite',x.id)?.pinned??true
        d.projects.sort((a,b)=>Number(b.pinned)-Number(a.pinned))
        return {...result,directory:d}
      }
      if(!this.index||result.disconnected)this.index=await this.load(!!result.disconnected)
      let map
      if(!result.disconnected)try{map=routes(this.dir,this.index,this.panel.host.key)}catch{}
      refreshOrders(this.panel,map)
      result.orders=this.panel.state().orders
      const directory=this.board.view(this.index,result)
      directory.routes=map?Object.fromEntries(map.targets):null
      if(!result.disconnected){
        try{
          const raw=this.sourcePath&&existsSync(this.sourcePath)?readFileSync(this.sourcePath,'utf8').replace(/^\uFEFF/,''):null
          if(raw!==this.sourceText&&(raw||this.sourceText)){
            this.sources=raw?new Sources(JSON.parse(raw).projects,true):null
            this.sourceText=raw
          }
          if(this.sources)directory.groups=this.sources.read(directory,this.panel.host.key)
        }catch{directory.warning='请核对项目摘要配置'}
      }
      const permitted=new Set(directory.threads.filter(t=>t.project).map(t=>t.id))
      return {...result,tasks:result.tasks.filter(t=>permitted.has(t.id)&&this.board.validate(this.index,t)),directory}
    })
    this.last=call.catch(()=>{})
    return call
  }
  async operation({op,...args}){
    const p=this.panel
    if(!p.demo){
      if(this.standalone){
        const cfg=JSON.parse(readFileSync(join(this.dir,'config.json'),'utf8'))
        check(cfg.enabled===true&&p.leader&&cfg.commander===p.leader.id&&cfg.host===p.leader.host,'请先由指挥会话连接本机')
        check(!['catalog','add'].includes(op),'请通过登记目录添加项目')
      }
      try{
        if(!p.host.key||!p.host.rpc.connected){p.host.close();await p.host.open()}
        else await p.host.verify()
        check(!p.leader||p.host.key===p.leader.host,'宿主与原绑定不一致')
      }catch{
        p.online=false;p.leadTurns=[];p.host.close()
        if(op==='state')return {online:false,tasks:[],queues:[],orders:[],chat:[],leader:p.leader?.id,disconnected:true}
        throw Error('无法核实本机账号或连接')
      }
    }
    if(op==='favorite'&&p.demo){
      this.board.favorite(demoIndex(p.state()),args)
      return p.state()
    }
    if(!p.demo&&['state','partition','favorite','focus','prepare','add'].includes(op)){
      this.index=await this.load()
      const index=this.index
      if(op==='partition'){
        check(this.directory&&['pin','clear'].includes(args.action),'不支持此分区操作')
        this.index=await this.directory.run({op:args.action,choice:args.choice,id:args.id,stamp:args.stamp})
      }
      if(op==='favorite')this.board.favorite(index,args)
      if(['partition','favorite','state'].includes(op)){
        await this.board.sync(this.index,Array.isArray(args.selected)?args.selected.slice(0,12):[])
        return p.state()
      }
      if(op==='focus'){
        const row=index.threads.find(r=>r.id===args.id)
        const registered=row?.project&&args.stamp===row.stamp&&args.project===row.project
        check(index.at&&registered,'项目归属已变化，请刷新')
        if(registered){
          const ref=this.directory.refs.get(row.id)
          const target=(await p.host.list([row.id])).find(t=>t.id===row.id)
          check(visible(target)&&target.id!==p.leader?.id&&ref,'目标不可用')
          p.host.validate(ref,target)
          this.index=await this.load()
          check(this.index.threads.some(t=>t.id===row.id&&t.project===row.project&&t.stamp===row.stamp),'请重新核对项目归属')
          const label=index.projects.find(x=>x.id===row.project).label.slice(0,48)
          p.tx(()=>{
            const t=p.register(target,label)
            p.put('tasks',{...t,project:label,scope:row.explicit?undefined:row.stamp})
          })
        }
        await p.refresh([args.id])
        const t=p.get('tasks',args.id)
        check(p.online&&t?.online&&p.observed?.has(args.id),'无法核对最新进展，请刷新')
        if(args.read)p.update({id:t.id,revision:t.revision,action:'seen'})
        if(row){
          this.board.failed?.delete(t.id)
          await this.board.observe(row,p.observed.get(t.id),Date.now(),!!args.read)
        }
        return p.state()
      }
      if(op==='prepare'){
        check(index.at&&Array.isArray(args.parts)&&args.parts.every(x=>{
          const t=p.get('tasks',x.target)
          return t&&this.board.validate(index,t)
        }),'项目归属有变化，请重新核对')
      }
      if(op==='add')check(!index.threads.some(t=>t.id===args.id),'会话已在目录中，请直接点击或调整分区')
    }
    if(op==='catalog'){
      const r=await p.catalog(args.cursor)
      return {...r,data:r.data.filter(t=>!this.index?.threads.some(x=>x.id===t.id))}
    }
    if(op==='state') await p.refresh()
    else if(op==='add'){
      await p.add(args)
      this.index=await this.load()
      const row=this.index.threads.find(t=>t.id===args.id)
      if(row&&p.observed?.has(row.id))await this.board.observe(row,p.observed.get(row.id),Date.now())
    }
    else if(op==='update'){
      if(['decide','seen'].includes(args.action))await p.refresh([args.id])
      p.update(args)
    }
    else if(op==='queue')p.queue(args)
    else if(op==='prepare')return p.prepare(args,p.demo?undefined:async()=>{
      const idx=this.index=await this.load()
      check(idx.at&&args.parts.every(x=>this.board.validate(idx,p.get('tasks',x.target))),'投递目标已变化')
      const map=routes(this.dir,idx,p.host.key)
      refreshOrders(p,map)
      return map
    })
    else if(op==='sent')p.mark(args)
    else if(op==='resolve')p.resolve(args)
    else if(op==='bound'){
      check(/^[a-f0-9-]{36}$/.test(args.nonce),'绑定编号无效')
      await p.refresh([])
      return {bound:p.online&&probeMatch(p.leadTurns||[],args.nonce)}
    }
    else if(op==='evidence') {
      const t=p.get('tasks',args.id)
      check(t?.online,'该项目不可用')
      if (p.demo)return {text:t.events[0]?.text||'暂无新进展'}
      await p.host.inspect(t.ref)
      const item=(await p.host.recent(t.id,3)).flatMap(t=>t.items).find(i=>i.id===args.item&&i.type==='agentMessage'&&i.phase==='final_answer')
      check(item,'版本已经变化，请刷新')
      const links=files(item.text,t.ref.cwd)
      if(Number.isInteger(args.n))return preview(links,args.n,args.stamp)
      return {text:item.text.slice(0,12000),media:links.map(({name,stamp})=>({name,stamp}))}
    }
    else throw Error('不支持的操作')
    return p.state()
  }
  close(){this.directory?.close();this.panel.host.close();this.panel.close()}
}

