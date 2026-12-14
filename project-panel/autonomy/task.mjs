import {readFileSync,mkdirSync,existsSync} from 'node:fs'
import {Journal,describe,head,requireThat,digest} from './project.mjs'
import {exceptions,consultation,accepted} from './verdict.mjs'
import {requireHostReceipt} from './provenance.mjs'
import {request,intact} from './review.mjs'
import {homedir} from 'node:os'
const dataRoot=process.env.LOCALAPPDATA||homedir()
import {join} from 'node:path'
const managed=process.argv[2]==='--project'
const [first,op,id]=process.argv.slice(managed?3:2)
let db
try{
  let file=first,project
  if(managed){
    project=first
    requireThat(dataRoot&&/^[a-z][a-z0-9-]{0,63}$/.test(project||'')&&op,'用法：node center.mjs owner 项目代号 命令 [任务号]')
    const root=join(dataRoot,'CodexCommandCenter','records','project-'+project)
    if(op==='create')mkdirSync(root,{recursive:true})
    else requireThat(existsSync(join(root,'tasks.sqlite')),'项目尚未立项')
    file=join(root,'tasks.sqlite')
  }
  requireThat(file&&op,'用法：node autonomy/task.mjs 项目数据库 命令 [任务号]')
  let commander
  if(managed){
    const settings=join(dataRoot,'CodexCommandCenter','production','config.json')
    const cfg=existsSync(settings)&&JSON.parse(readFileSync(settings,'utf8').replace(/^\uFEFF/,''))
    if(['claim','executed','delivery'].includes(op))
      requireThat(cfg?.enabled===true&&cfg.commander,'桌面接入配置缺失或已停用')
    commander=cfg?.commander
  }
  const upgrading=managed&&op==='upgrade'
  if(upgrading)requireThat(existsSync(file)&&process.env.CODEX_THREAD_ID&&commander!==process.env.CODEX_THREAD_ID,'缺任务库或不允许中心升级')
  db=new Journal(file,{commander,upgradeProject:upgrading?project:undefined})
  if(upgrading)console.log(JSON.stringify({project,version:db.db.prepare('PRAGMA user_version').get().user_version}))
  else if(managed&&op==='enroll'&&id==='sync-only'){
    const home=join(dataRoot,'CodexCommandCenter')
    const cfg=JSON.parse(readFileSync(join(home,'production','coordination.json'),'utf8').replace(/^\uFEFF/,''))
    const items=cfg.projects.filter(s=>s.project===project)
    requireThat(items.length===1&&items[0].file===file&&items[0].relay===false,'请核对只同步项目登记')
    requireThat(process.env.CODEX_THREAD_ID&&commander!==process.env.CODEX_THREAD_ID,'中心不能开通同步')
    const c=db.db
    c.exec('BEGIN IMMEDIATE')
    try{
      const projects=c.prepare('SELECT DISTINCT project FROM tasks').all()
      requireThat(projects.length===1&&projects[0].project===project,'任务库归属不符')
      requireThat(!c.prepare("SELECT 1 FROM sqlite_master WHERE name='relay_anchor'").get()&&!existsSync(join(file,'..','relay.sqlite')),'已有传话记录，须核对原账')
      c.exec('CREATE TABLE sync_anchor(project TEXT PRIMARY KEY)')
      c.prepare('INSERT INTO sync_anchor VALUES(?)').run(project)
      c.exec('COMMIT')
    }catch(e){c.exec('ROLLBACK');throw e}
    console.log(JSON.stringify({project,syncOnly:true}))
  }else if(managed&&op==='enroll'){
    const {enroll}=await import('./relay.mjs')
    requireThat(process.env.CODEX_THREAD_ID&&commander!==process.env.CODEX_THREAD_ID,'中心不能开通投递')
    enroll(join(file,'..','relay.sqlite'),{file,project},id)
    console.log(JSON.stringify({project,enrolled:true}))
  }else if(managed&&['claim','executed','delivery'].includes(op)){
    const {Relay}=await import('./relay.mjs')
    const home=join(dataRoot,'CodexCommandCenter')
    const specs=JSON.parse(readFileSync(join(home,'production','coordination.json'),'utf8').replace(/^\uFEFF/,'')).projects
    const matches=specs.filter(s=>s.project===project&&s.file===file&&s.relay===true)
    requireThat(matches.length===1,'请核对本项目的投递配置')
    const input=JSON.parse(readFileSync(0,'utf8').replace(/^\uFEFF/,''))
    const relay=new Relay(join(file,'..','relay.sqlite'),matches[0],db)
    try{
      const actor=process.env.CODEX_THREAD_ID
      const {order,ref}=relay.pending(input.request,input.token,actor)
      requireThat(order.task===input.id,'任务与请求不符')
      const claim=op==='claim'?relay.claim(order,ref,actor):undefined
      if(op==='executed')relay.executed(order,ref,actor)
      console.log(JSON.stringify({claim,...relay.status(order)}))
    }finally{relay.close()}
  }else if(['show','markdown','history','packet','report','consult','exceptions'].includes(op)){
    const t=db.read(id)
    const last=t.rounds.at(-1)
    if(accepted(t)&&last&&!t.active&&!intact(t,last))t.result='通过版本已变化，需重验'
    if(op==='exceptions')console.log(JSON.stringify(exceptions(t,process.argv.at(-1)===id?'':process.argv.at(-1))))
    else if(op==='consult'){
      requireThat(t.owner===process.env.CODEX_THREAD_ID,'请核对负责人')
      console.log(JSON.stringify(consultation(t,process.argv.at(-1))))
    }else if(op==='packet'){
      requireThat(t.owner===process.env.CODEX_THREAD_ID&&t.active&&intact(t,t.active),'请核对送审人和版本')
      console.log(JSON.stringify(request(t)))
    }else if(op==='report'){
      requireThat(last,'尚无报告')
      const {files,observations,...out}=last
      console.log(JSON.stringify({...out,reportHash:digest(last.report??last.reason),revision:t.rev}))
    }else if(op==='markdown')process.stdout.write(describe(t))
    else if(op==='history')console.log(JSON.stringify(db.db.prepare('SELECT * FROM history WHERE id=? ORDER BY rev').all(id)))
    else{
      let current=null
      try{current=head(t.versions.repo)}catch{}
      console.log(JSON.stringify({...t,current}))
    }
  }else{
    const req=JSON.parse(readFileSync(0,'utf8').replace(/^\uFEFF/,''))
    if(op==='receive'||op==='receiveCase')requireHostReceipt(req.transcript)
    if(project&&op==='create'){
      requireThat(req.project===project,'任务与项目代号不一致')
    }
    const handler=['create','revise','transfer'].includes(op)?null:(await import('./review.mjs')).review
    const t=db.update(process.env.CODEX_THREAD_ID,{...req,op},handler)
    console.log(JSON.stringify({id:t.id,owner:t.owner,rev:t.rev,replayed:t.replayed,similar:t.similar,
       ticket:t.active?.ticket,thread:t.active?.thread,result:t.active?'送审冻结':t.result,next:t.next}))
  }
}catch(e){console.error(JSON.stringify({error:e.message}));process.exitCode=1}
finally{db?.close()}
