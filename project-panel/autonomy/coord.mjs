// A disposable projection. Read project-owned records in a consistent read-only
// transaction. Rebuilding needs neither the command conversation nor a chat log.
import {DatabaseSync} from 'node:sqlite'
import {realpathSync} from 'node:fs'
import {digest,key,displayState,requireThat as ok} from './project.mjs'
import {accepted} from './verdict.mjs'

export function projection(t,at){
  const r=t.rounds.at(-1)
  const approved=accepted(t)&&r?.archive==='已归档'&&r.version===t.baselines.length&&
    (t.result==='通过'&&r.status==='通过'||t.result==='存疑通过'&&t.cases.at(-1).ticket===r.ticket)
  let phase=displayState(t)
  if(accepted(t)&&!approved)phase='待核归档'
  const waiting=['待裁决','待体验'].includes(phase)
  return {project:t.project,id:t.id,owner:t.owner,revision:t.rev,phase,waiting,at,
    next:t.next.slice(0,160),count:t.repairs?.length||0,progress:r?r.status+' · '+r.commit.slice(0,8):'基线 v'+t.baselines.length,
    proof:r?{ticket:r.ticket,commit:r.commit,version:r.version,archive:r.archive}:null,
    accepted:!!approved&&!waiting,notice:waiting?t.pause?.id??r.ticket:null}
}
export function feed({file,project,repo},managed=false){
  const root=realpathSync.native(repo)
  const db=new DatabaseSync(file,{readOnly:true})
  try{
    db.exec('BEGIN')
    if(managed){
      const enrolled=['sync_anchor','relay_anchor'].some(table=>{
        if(!db.prepare('SELECT 1 FROM sqlite_master WHERE type=? AND name=?').get('table',table))return false
        const a=db.prepare('SELECT project FROM '+table).all()
        return a.length===1&&a[0].project===project
      })
      ok(enrolled,'项目未完成独立登记')
    }
    const rows=db.prepare('SELECT rowid AS seq,id,rev,sha,at FROM history ORDER BY rowid').all()
    const latest=new Map(rows.map(e=>[e.id,e]))
    const ver=db.prepare('PRAGMA user_version').get().user_version
    ok([0,2].includes(ver),'任务库版本不兼容')
    const tasks=db.prepare(ver===2?'SELECT id,project,request,payload AS body FROM tasks':'SELECT * FROM tasks').all()
    ok(tasks.length===latest.size,'任务历史缺失')
    for(const row of tasks){
      const t=JSON.parse(row.body),e=latest.get(row.id)
      ok(e&&row.id===t.id&&row.project===project&&t.project===project&&t.versions.repo===root&&
        row.request===t.request&&e.rev===t.rev&&e.sha===digest(t),'项目、目录或记录摘要不符')
      e.summary=projection(t,e.at)
    }
    return rows.map(e=>({project,...e}))
  }finally{db.close()}
}
export class Index{
  constructor(project){
    this.project=key(project);this.buffer=new Map();this.records=new Map()
    this.superseded=new Map();this.revs=new Map();this.seq=0;this.seen=new Map();this.snapshots=new Map();this.github=new Map()
  }
  ingest(e){
    ok(e.project===this.project&&Number.isSafeInteger(e.seq)&&e.seq>0,'无效的项目序号')
    const fingerprint=digest([e.id,e.rev,e.sha,e.at])
    if(e.summary&&this.snapshots.has(e.seq)&&this.snapshots.get(e.seq)!==digest(e.summary)){
      this.error='同版摘要冲突';throw Error(this.error)
    }
    if(e.summary)this.snapshots.set(e.seq,digest(e.summary))
    // Only a task's newest event carries a summary. A bare copy proves
    // a successor exists, even if it arrives after the former tip.
    const newer=Math.max(this.superseded.get(e.id)??0,e.summary?0:e.rev)
    this.superseded.set(e.id,newer)
    if((this.records.get(e.id)?.revision??Infinity)<=newer)this.records.delete(e.id)
    if(this.seen.has(e.seq)){
      if(this.seen.get(e.seq)!==fingerprint){this.error='重复序号内容冲突';throw Error(this.error)}
      return
    }
    this.seen.set(e.seq,fingerprint);this.buffer.set(e.seq,structuredClone(e))
    while(this.buffer.has(this.seq+1)){
      const x=this.buffer.get(this.seq+1),s=x.summary
      if(x.rev!==(this.revs.get(x.id)??0)+1||s&&(s.id!==x.id||s.project!==this.project||s.revision!==x.rev)){
        this.error='任务版本不连续';throw Error(this.error)
      }
      this.revs.set(x.id,x.rev)
      if(s&&s.revision>this.superseded.get(x.id))this.records.set(x.id,s)
      else this.records.delete(x.id)
      this.buffer.delete(++this.seq)
    }
  }
  external(id,ref,status,at=new Date().toISOString()){
    ok(this.records.has(id)&&/^[\w.-]+\/[\w.-]+$/.test(ref.repository)&&['issue','pr'].includes(ref.type)&&
      Number.isSafeInteger(ref.number)&&ref.number>0,'请提供仓库全名、类型及编号')
    const link=ref.repository+'/'+ref.type+'/'+ref.number
    const old=this.github.get(link)
    ok(!old||old.id===id,'远端关联冲突')
    ok(['offline','open','closed'].includes(status),'无效的远端状态')
    this.github.set(link,{id,link,status:status==='offline'?old?.status:status,offline:status==='offline',
      at:status==='offline'?old?.at:at})
  }
  view(){
    const warning=this.error||((this.buffer.size||this.records.size!==this.revs.size)?'记录不完整，等待补齐':'')
    const tasks=Array.from(this.records.values(),s=>{
      const remote=[...this.github.values()].filter(g=>g.id===s.id).map(g=>({...g,conflict:!!g.status&&(g.status==='closed')!==s.accepted}))
      return {...structuredClone(s),accepted:s.accepted&&!warning,remote}
    })
    return {project:this.project,seq:this.seq,warning,tasks}
  }
}
export function rebuild(spec,managed=false){
  const idx=new Index(spec.project)
  for(const e of feed(spec,managed))idx.ingest(e)
  for(const g of spec.remote??[]){
    ok(g.status==='offline'||Number.isFinite(Date.parse(g.at)),'缺少远端同步时间')
    if(g.status==='offline'&&g.last&&Number.isFinite(Date.parse(g.at)))idx.external(g.id,g,g.last,g.at)
    idx.external(g.id,g,g.status,g.at)
  }
  return idx
}
export class Sources{
  constructor(specs,managed=false){this.managed=managed;this.specs=specs;this.cache=new Map()}
  read(directory,account){
    const groups=[]
    for(const s of this.specs){
      if(s.host!==account||!account||!directory.projects.some(p=>p.id===s.project&&p.repository===s.repository))continue
      const k=digest([account,s.project,s.repo,s.file,s.repository])
      let status=s.sync===true?'':'项目同步已停用'
      if(!status)try{
        const v=rebuild(s,this.managed).view()
        if(v.warning)status=v.warning
        else this.cache.set(k,{...v,synced:Date.now()})
      }catch{status='项目记录待核对'}
      const cached=this.cache.get(k)??{tasks:[]}
      groups.push({...cached,project:s.project,warning:status,tasks:status?cached.tasks.map(t=>({...t,accepted:false,waiting:false,phase:'上次记录 · '+t.phase})):cached.tasks})
    }
    return groups
  }
}
