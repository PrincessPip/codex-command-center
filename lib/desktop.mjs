// No account access until the operator explicitly selects connect.
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Panel, visible, home } from '../project-panel/panel.mjs'
import { Host, check } from '../project-panel/host.mjs'
import { rebuild } from '../project-panel/autonomy/coord.mjs'
import { production as dir, taskFile, settings, edit, save, read, find, owner } from './workspace.mjs'

const config=join(dir,'config.json'), coordination=join(dir,'coordination.json')
const registry=join(dir,'registry.json')
export function connected() {
  check(existsSync(config) && read(config).enabled===true,'请在指挥会话中先执行 connect')
  return read(config)
}
export function disconnect() {
  return edit(()=>{
    if(existsSync(config))save(config,{...read(config),enabled:false})
    if(existsSync(coordination)){
      const state=read(coordination)
      for(const s of state.projects){s.sync=false;s.relay=false}
      save(coordination,state)
    }
    return {enabled:false,data:'已暂停摘要和传话。本机项目和绑定保留'}
  })
}
export async function connect(ids,host=new Host()) {
  const actor=process.env.CODEX_THREAD_ID
  check(actor && ids.length && new Set(ids).size===ids.length,'请在固定的 Codex 会话中明确选择项目代号')
  const projects=ids.map(find)
  try {
    await host.open()
    const target=(await host.list([actor])).find(t=>t.id===actor)
    check(visible(target),'无法核对当前活动会话')
    const ref=host.binding(target)
    await host.inspect(ref)
    return edit(()=>{
      for(const p of projects)check(find(p.id).repo===p.repo,'登记已变化')
      mkdirSync(dir,{recursive:true})
      // First use has no previous binding or relay data. Missing settings
      // cannot be treated as consent to rebuild a working configuration.
      const first=!existsSync(config)
      if(first){
        check(![registry,coordination,join(dir,'directory.sqlite')].some(existsSync)
          && !settings().projects.some(p=>existsSync(join(taskFile(p.id),'..','relay.sqlite'))),
          '接入配置缺失，请核对备份，禁止自动沿用传话登记')
      }
      const old=first?null:read(config)
      if(!first){
        check(typeof old?.enabled==='boolean'&&old.registry===registry&&existsSync(join(home,'panel.sqlite')),'原桌面配置或绑定不完整')
        check(old.commander===actor && old.host===host.key,'不能自动替换账号或指挥会话')
        check(existsSync(coordination)&&existsSync(registry),'接入文件缺失，请恢复原配置')
        if(!old.enabled)check(read(coordination).projects.every(s=>!s.relay&&!s.sync),'停用未完成，请重新执行 disconnect')
        check(old.roots.every(r=>projects.some(p=>p.repo===r.path&&p.repository===r.repository)),'重新连接需保留原项目，暂停全部请用 disconnect')
      }
      for(const p of settings().projects){
        if(existsSync(taskFile(p.id))){
          const view=rebuild({file:taskFile(p.id),repo:p.repo,project:p.id}).view()
          check(!view.warning && !view.tasks.some(t=>t.owner===actor),'任务负责人不能兼任指挥会话')
        }
      }
      const panel=new Panel(host)
      try {
        check(first?!panel.leader:!!panel.leader,'指挥绑定与配置不一致，请恢复原数据')
        if(!first)host.validate(panel.leader,target)
        panel.bindCommander(ref)
        if(!existsSync(coordination))save(coordination,{projects:[]})
        save(registry,{projects:projects.map(({id,label,repository,createdAt})=>({id,label,repository,createdAt}))})
        save(config,{enabled:true,host:host.key,commander:actor,registry,exclude:old?.exclude||[],
          roots:projects.map(p=>({path:p.repo,repository:p.repository}))})
        return {connected:ids,relay:read(coordination).projects.filter(p=>p.relay).map(p=>p.project)}
      } finally {panel.close()}
    })
  } finally {host.close()}
}
export function share(id,mode) {
  check(['summary','relay','pause'].includes(mode),'请选择 summary、relay 或 pause')
  return edit(()=>{
    const p=find(id),cfg=connected(), file=taskFile(id)
    check(cfg.roots.some(r=>r.repository===p.repository && r.path===p.repo),'请先接入该目录')
    const state=read(coordination), old=state.projects.find(s=>s.project===id)
    if(mode==='pause'){
      check(old,'项目未接入')
      old.sync=false
      old.relay=false
      save(coordination,state)
      return {project:id,mode}
    }
    const actor=process.env.CODEX_THREAD_ID
    const view=rebuild({file,project:id,repo:p.repo}).view()
    check(actor && actor!==cfg.commander && !view.warning && view.tasks.some(t=>t.owner===actor),'请由本项目任务负责人操作')
    owner(id,'check-rules',[p.repo])
    const db=new DatabaseSync(file,{readOnly:true})
    let tables
    try{tables=db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(x=>x.name)}
    finally{db.close()}
    const relay=mode==='relay'
    const spec={file,repo:p.repo,host:cfg.host,project:id,repository:p.repository,relay:false,sync:false}
    const next={projects:[...state.projects.filter(p=>p.project!==id),spec]}
    check(!old||old.host===spec.host && old.file===file && old.repo===p.repo,'原登记已变化')
    check(!old?.relay||relay,'请先暂停再变更方式')
    // Registration must be inert until the owner CLI verifies the current rule receipt.
    if(!old)save(coordination,next)
    const anchors=tables.includes('relay_anchor')
    if(relay && !anchors)owner(id,'enroll',['first-use'])
    else if(!anchors && !tables.includes('sync_anchor'))owner(id,'enroll',['sync-only'])
    check(!relay||existsSync(join(file,'..','relay.sqlite')),'缺少投递账，请核对备份')
    spec.sync=true
    spec.relay=relay
    save(coordination,next)
    return {project:id,mode}
  })
}
