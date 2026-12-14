// Project preferences and unread cursors are independent of conversation records.
import {check} from './host.mjs'
import {creationTime} from './autonomy/directory.mjs'
import {unresolved} from './panel.mjs'

export function sortBoard(projects,threads){
  const newest=(a,b)=>a.createdAt===b.createdAt?0:(b.createdAt??-Infinity)-(a.createdAt??-Infinity)
  projects.sort((a,b)=>Number(!!b.pinned)-Number(!!a.pinned)||newest(a,b))
  threads.sort((a,b)=>newest(a,b)||a.id.localeCompare(b.id))
  return {projects,threads}
}
export function flags(t){
  if(!t?.online)return 'unknown'
  if(t.decision?.revision===t.revision&&t.revision)return 'decision'
  if(t.phase==='review')return 'completed'
  return t.phase
}
export function transition(old,row,head,first,read=false){
  const current=old?.stamp===row.stamp?old:null
  // A completed turn is a progress event. Title, update time, pin and selection are not.
  const done=head.done??(head.status==='completed'?head.head:current?.done)
  const sinceStart=row.createdAt>=first||creationTime(head.doneAt)>=first
  const unread=!read&&!!(current?.unread||(done&&(current?done!==current.done:!old&&sinceStart)))
  return {id:row.id,stamp:row.stamp,updated:row.updatedAt,head:head.head,status:head.status,done,unread}
}
export class Board {
  constructor(panel,directory){
    this.p=panel
    this.directory=directory
  }
  projects(index){
    const p=this.p
    const pinned=new Set(p.rows('tasks').filter(t=>t.pin).map(t=>t.id))
    return index.projects.map(x=>{
      let pref=p.get('favorite',x.id)
      if(!pref&&pinned.size&&index.threads.some(t=>t.project===x.id&&pinned.has(t.id)&&this.validate(index,p.get('tasks',t.id)))){
        p.db.prepare('INSERT OR IGNORE INTO entries VALUES (?,?,?)').run('favorite',x.id,JSON.stringify({id:x.id,identity:x.identity,pinned:true}))
        pref=p.get('favorite',x.id)
      }
      return {...x,pinned:!!pref?.pinned&&pref.identity===x.identity}
    })
  }
  favorite(index,{id,identity,pinned}){
    const x=index.projects.find(x=>x.id===id)
    check(x&&x.identity===identity&&typeof pinned==='boolean','项目已变化，请刷新')
    this.p.put('favorite',{id,identity,pinned})
  }
  validate(index,t){
    const row=index.threads.find(r=>r.id===t.id)
    if(!row?.project)return false
    const ref=this.directory?.refs?.get(t.id)
    return !!ref&&['id','host','root','born','origin','source','project'].every(k=>ref[k]===t.ref[k])
       &&(!t.scope||t.scope===row.stamp)
  }
  async sync(index,selected=[]){
    const p=this.p
    const start=p.get('board','start')?.at??Date.now()
    const pinned=new Set(this.projects(index).filter(x=>x.pinned).map(x=>x.id))
    const pending=new Set(p.rows('orders').filter(unresolved).map(o=>o.target))
    const tasks=new Map(p.rows('tasks').map(t=>[t.id,t]))
    const full=new Set(), transient=[],light=[]
    this.preview=new Map()
    this.failed=new Set()
    for(const row of index.threads){
      if(!row.project)continue
      const task=tasks.get(row.id),ref=this.directory.refs.get(row.id)
      if(!ref||(task&&!this.validate(index,task))){this.failed.add(row.id);continue}
      const waiting=task&&task.decision?.revision&&task.decision.revision===task.revision
      if(pinned.has(row.project)||pending.has(row.id)||selected.includes(row.id)||waiting){
        if(task)full.add(row.id)
        else transient.push({id:row.id,ref,transient:true})
      }else light.push(row)
    }
    await p.refresh([...full],transient)
    for(const t of transient)full.add(t.id)
    if(!p.online||!index.at)return
    if(!p.get('board','start'))p.put('board',{id:'start',at:start})
    for(const row of index.threads){
      const observed=p.observed?.get(row.id)
      if(observed){
        try{await this.observe(row,observed,start)}catch{this.failed.add(row.id);continue}
        if(observed.preview)this.preview.set(row.id,observed.preview)
      }else if(full.has(row.id))this.failed.add(row.id)
    }
    // Establish every eligible baseline on this sweep; bound concurrency, not coverage.
    // updatedAt can repeat. Probe one status even for rows that look unchanged.
    for(let n=0;n<light.length;n+=5)await Promise.all(light.slice(n,n+5).map(async row=>{
      try{await this.observe(row,null,start)}
      catch{this.failed.add(row.id)}
    }))
  }
  async observe(row,observed,start,read=false){
    const saved=this.p.get('signal',row.id)
    const prev=saved?.stamp===row.stamp?saved:null
    let head=observed
    // An interrupted/running turn can obscure a completed one. Walk status-only pages
    // until a completion or the previous cursor. Never consume an incomplete scan.
    if(!head||!head.done&&head.status!=='empty'&&head.head!==prev?.head){
      const visited=new Set()
      let cursor=null
      pages:do{
        check(!visited.has(cursor)&&visited.size<32,'状态分页不完整')
        visited.add(cursor)
        const {data,nextCursor}=await this.p.host.call('thread/turns/list',{
          threadId:row.id,limit:cursor?24:1,cursor,sortDirection:'desc',itemsView:'notLoaded'})
        if(!head)head={head:data[0]?.id,status:data[0]?.status||'empty'}
        else if(!cursor)check(head.head===data[0]?.id,'刷新期间轮次变化')
        for(const t of data){
          if(t.status==='completed'){head.done=t.id;head.doneAt=t.completedAt;break pages}
          if(t.id===prev?.head)break pages
        }
        cursor=nextCursor
      }while(cursor)
    }
    const p=this.p
    p.tx(()=>{
      const old=p.get('signal',row.id)
      const next=transition(old,row,head,start,read)
      if(JSON.stringify(old)!==JSON.stringify(next))p.put('signal',next)
    })
  }
  view(index,state){
    const p=this.p
    const projects=this.projects(index)
    const tasks=new Map(state.tasks.map(t=>[t.id,t]))
    const live=!!state.online&&!!index.at
    const threads=index.threads.map(row=>{
      const task=tasks.get(row.id)
      const s=p.get('signal',row.id)
      const valid=live&&!!row.project&&!this.failed?.has(row.id)&&(!task||this.validate(index,task))
      const fresh=valid&&s?.stamp===row.stamp&&s.updated===row.updatedAt
      const current=task&&fresh&&task.latest===s.head&&task.online&&s.status==='completed'&&task.phase==='review'
      const important=state.orders.some(o=>o.target===row.id&&unresolved(o))
      const phase=!valid?'unknown':row.waiting?'decision':row.running||fresh&&s.status==='inProgress'?'running':
        current?flags(task):fresh&&s.status==='completed'?'completed':fresh&&s.status==='empty'?'idle':'unknown'
      const preview=current?task.events[0]?.text:this.preview?.get(row.id)
      return {...row,phase,important,unread:!!(valid&&s?.stamp===row.stamp&&s.unread),
        preview:valid?preview?.slice(0,120):undefined}
    })
    return {...index,...sortBoard(projects,threads)}
  }
}

// Demo data never enters the live directory.
export function demoIndex(state){
  const projects=[],threads=[]
  for(const t of state.tasks){
    const id=t.ref.root
    if(!projects.some(x=>x.id===id))projects.push({id,label:t.project,repository:'local/demo',identity:id,pinned:true,createdAt:t.ref.born})
    threads.push({id:t.id,title:t.name,project:id,phase:flags(t),createdAt:t.ref.born,unread:t.seen!==t.revision,
      candidates:[],preview:t.events[0]?.text})
  }
  return {projects,threads,at:Date.now()}
}
