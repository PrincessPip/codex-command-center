// Project-local authority. No panel, network or host process is required.
import {guard,verdict} from './verdict.mjs'
import {DatabaseSync} from 'node:sqlite'
import {execFileSync} from 'node:child_process'
import {realpathSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {resolve} from 'node:path'

export function requireThat(value,reason){if(!value)throw Error(reason)}
export function line(v,n=600){
  requireThat(typeof v==='string'&&v.trim()&&v.length<=n&&!/[\x00-\x08\x0b-\x1f]/.test(v),'文字缺失、过长或含控制符')
  return v.trim()
}
export function key(s){
  requireThat(typeof s==='string'&&/^[a-zA-Z0-9][\w.-]{0,95}$/.test(s),'编号无效')
  return s
}
export const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
export const git=(cwd,...args)=>execFileSync('git',['--no-pager','-C',cwd,...args],{
  timeout:6000,windowsHide:true,maxBuffer:1024*1024,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trimEnd()
export function head(path) {
  const sha=git(path,'rev-parse','--verify','HEAD^{commit}')
  requireThat(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(sha),'没有完整的开发起点')
  return sha
}
function baseline(source,version,previous){
  const {requirement,scope,excluded,criteria}=source
  requireThat(Array.isArray(criteria)&&criteria.length>=1&&criteria.length<=40,'请提供验收项')
  const rows=criteria.map(c=>({id:key(c.id),expected:line(c.expected),negative:line(c.negative),test:line(c.test),proof:line(c.proof)}))
  const ids=new Set(rows.map(c=>c.id))
  requireThat(ids.size===rows.length,'验收编号重复')
  const b={version,requirement:line(requirement,3000),scope:line(scope),excluded:line(excluded),criteria:rows}
  if(previous){
    // A requirement/scope change can affect even unchanged test wording.
    const all=['requirement','scope','excluded'].some(k=>b[k]!==previous[k])
    b.reason=line(source.reason)
    b.removed=previous.criteria.filter(r=>!ids.has(r.id)).map(r=>r.id)
    b.retest=rows.filter(r=>all||!previous.criteria.some(old=>digest(old)===digest(r))).map(r=>r.id)
    requireThat(b.retest.length||b.removed.length,'没有验收变更')
  }
  return b
}
function versions(req){
  const repo=realpathSync.native(resolve(line(req.repository)))
  requireThat(realpathSync.native(git(repo,'rev-parse','--show-toplevel'))===repo,'请给出 Git 根目录')
  const data={repo,start:head(repo),running:req.running?line(req.running):'未知',recovery:'未演练'}
  if(req.recovery)data.recovery={target:line(req.recovery.target),evidence:line(req.recovery.evidence)}
  return data
}
export const displayState=t=>t.active?'送审冻结':t.experience?.state==='待体验'?'待体验':t.result||'待验收'
export function describe(t){
  const current=t.baselines.at(-1)
  const rows=['# '+t.project+' / '+t.id,'','请求 '+t.request+'　｜　负责人 '+t.owner+'　｜　修订 '+t.rev+'　｜　'+displayState(t),
    '','## 原始需求',t.original,'','## 验收基线 v'+current.version,current.requirement,'','范围　'+current.scope,'范围外　'+current.excluded,'']
  for(const c of current.criteria)rows.push('### '+c.id+'　'+c.expected,'','- 反例　'+c.negative,'- 测法　'+c.test,'- 证据　'+c.proof,'')
  rows.push('## 版本基线','- 开发起点　'+t.versions.start,'- 实际运行　'+t.versions.running,'- 恢复目标　'+(typeof t.versions.recovery==='string'?t.versions.recovery:t.versions.recovery.target+' / '+t.versions.recovery.evidence))
  rows.push('','## 变更与交接')
  for(const b of t.baselines.slice(1))rows.push('- v'+b.version+'　'+b.reason+'　重验 '+b.retest.join('、')+'　移除 '+b.removed.join('、'))
  for(const h of t.transfers)rows.push('- '+h.from+' → '+h.to+'　'+h.commit+'　'+h.next)
  if(t.active)rows.push('- 在审　'+t.active.batch+' / '+t.active.round+'　'+t.active.commit)
  for(const r of t.rounds)rows.push('- '+r.batch+' / '+r.round+'　'+r.status+'　基线 v'+r.version+'　'+r.commit+'　'+r.archive)
  rows.push('','计数器 N: '+(t.repairs?.length||0))
  for(const c of t.cases||[])rows.push('- 裁决 '+c.id+'　'+c.decision.choice+'　'+c.decision.reason)
  rows.push('','下一步　'+t.next)
  return rows.join('\n')+'\n'
}
export class Journal{
  constructor(file,{commander,upgradeProject}={}){
    this.commander=commander?key(commander):null
    this.db=new DatabaseSync(file)
    // An old owner assumes column "body". Keep that binary from silently
    // overwriting decisions it cannot interpret, including during a UI rollback.
    const db=this.db
    try{
      db.exec('PRAGMA busy_timeout=4000; PRAGMA synchronous=FULL')
      db.exec(upgradeProject||db.prepare('PRAGMA user_version').get().user_version!==2?'BEGIN IMMEDIATE':'BEGIN')
      const version=db.prepare('PRAGMA user_version').get().user_version
      const fields=db.prepare('PRAGMA table_info(tasks)').all().map(c=>c.name).join(',')
      const tables=db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(t=>t.name)
      if(!fields&&!version&&!tables.length){
        requireThat(!upgradeProject,'缺少待升级任务库')
        db.exec('CREATE TABLE tasks(id TEXT PRIMARY KEY,project TEXT NOT NULL,request TEXT UNIQUE NOT NULL,payload TEXT NOT NULL);'+
          'CREATE TABLE history(id TEXT,rev INTEGER,action TEXT,at TEXT,sha TEXT,PRIMARY KEY(id,rev));'+
          'CREATE TABLE reviews(thread TEXT PRIMARY KEY,task TEXT,ticket TEXT UNIQUE); PRAGMA user_version=2')
      }else if(!version&&fields==='id,project,request,body'){
        requireThat(upgradeProject,'旧版任务库，请先备份并显式升级')
        requireThat(tables.every(n=>['tasks','reviews','history','relay_anchor'].includes(n))&&tables.includes('reviews'),'无法识别的旧版结构')
        for(const row of db.prepare('SELECT * FROM tasks').all()){
          const t=JSON.parse(row.body)
          const h=db.prepare('SELECT rev,sha FROM history WHERE id=? ORDER BY rev DESC LIMIT 1').get(row.id)
          requireThat(t.project===upgradeProject&&row.project===t.project&&row.id===t.id&&t.request===row.request&&
            !t.active&&h?.rev===t.rev&&h.sha===digest(t),'任务归属不符、冻结中或历史校验失败')
        }
        db.exec('ALTER TABLE tasks RENAME COLUMN body TO payload; PRAGMA user_version=2')
      }else requireThat(version===2&&fields==='id,project,request,payload'&&tables.includes('reviews')&&tables.includes('history'),'任务库版本不兼容')
      db.exec('COMMIT')
    }catch(e){db.close();throw e}
  }
  close(){this.db.close()}
  read(id){
    const r=this.db.prepare('SELECT payload AS body FROM tasks WHERE id=?').get(key(id))
    requireThat(r,'任务不存在')
    const t=JSON.parse(r.body)
    const saved=this.db.prepare('SELECT sha FROM history WHERE id=? ORDER BY rev DESC LIMIT 1').get(id)
    requireThat(saved?.sha===digest(t),'记录校验不符')
    return t
  }
  update(actor,req,review){
    key(actor)
    requireThat(actor!==this.commander&&!(req.op==='transfer'&&req.to===this.commander),'指挥中心只能汇总和传话')
    this.db.exec('BEGIN IMMEDIATE')
    try{
      const result=this.mutate(actor,req,review)
      this.db.exec('COMMIT')
      return result
    }catch(e){this.db.exec('ROLLBACK');throw e}
  }
  mutate(actor,req,review){
    const {op}=req
    let t
    if(op==='create'){
      const project=key(req.project),request=key(req.request),id=key(req.id)
      const initial=baseline(req,1)
      const old=this.db.prepare('SELECT id FROM tasks WHERE request=?').get(request)
      if(old){
        const prior=this.read(old.id)
        requireThat(project===prior.project&&!!prior.needsExperience===(req.needsExperience===true)&&digest(prior.baselines[0])===digest(initial)&&
          realpathSync.native(resolve(req.repository))===prior.versions.repo,'请求编号冲突')
        return {...prior,replayed:true}
      }
      const existing=this.db.prepare('SELECT project,id,payload AS body FROM tasks').all()
      const v=versions(req)
      requireThat(existing.every(e=>e.project===project&&JSON.parse(e.body).versions.repo===v.repo),'请使用本项目独立的记录库')
      requireThat(!existing.some(e=>e.id===id),'任务编号已存在')
      t={id,project,request,owner:actor,rev:0,original:initial.requirement,baselines:[initial],versions:v,
        similar:existing.filter(e=>JSON.parse(e.body).original===initial.requirement).map(e=>e.id),
        needsExperience:req.needsExperience===true,transfers:[],rounds:[],next:line(req.next),result:'待验收'}
    }else{
      t=this.read(req.id)
      requireThat(t.rev===req.rev&&t.owner===actor,'负责人或修订已变化，请重新接手')
      guard(t,op)
      if(t.active)requireThat(['reserve','bind','receive','blocked'].includes(op),'送审期间冻结')
      if(op==='transfer')requireThat(!t.rounds.some(r=>r.archive==='待归档'),'先回读报告并核对归档')
      if(op==='revise'){
        const b=baseline(req,t.baselines.length+1,t.baselines.at(-1))
        if(t.redirect){
          requireThat(req.route===t.redirect.approach&&req.verified===t.redirect.point,'核对新路线与恢复点')
          delete t.redirect
        }
        t.baselines.push(b);t.next=line(req.next);t.result='待验收'
      }else if(op==='transfer'){
        const to=key(req.to),commit=head(t.versions.repo)
        requireThat(to!==actor&&req.commit===commit&&req.version===t.baselines.length,'交接版本不符')
        requireThat(!this.db.prepare('SELECT 1 FROM reviews WHERE thread=?').get(to),'验收会话不得接管项目')
        t.next=line(req.next)
        t.transfers.push({from:actor,to,commit,version:req.version,next:t.next,at:new Date().toISOString()})
        t.owner=to
      }else{
        if(['prepareCase','reserveCase','bindCase','receiveCase','archiveCase','summarize','decideCase','experience'].includes(op))review=verdict
        requireThat(review,'不支持此操作')
        review(this.db,t,req)
      }
    }
    t.rev++
    this.db.prepare('INSERT INTO tasks VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload').run(t.id,t.project,t.request,JSON.stringify(t))
    this.db.prepare('INSERT INTO history VALUES(?,?,?,?,?)').run(t.id,t.rev,op,new Date().toISOString(),digest(t))
    return this.read(t.id)
  }
}
