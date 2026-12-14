import { existsSync, mkdirSync, openSync, closeSync, writeFileSync, readFileSync, realpathSync, renameSync, unlinkSync, statSync } from 'node:fs'
import { join, resolve, relative, isAbsolute, sep } from 'node:path'
import { randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { home } from '../project-panel/panel.mjs'
import { head, git, requireThat as check, line } from '../project-panel/autonomy/project.mjs'
import { rebuild } from '../project-panel/autonomy/coord.mjs'

export const location = join(home,'projects.json')
export const production = join(home,'production')
export const read = file => JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,''))
export const taskFile = id => join(home,'records','project-'+id,'tasks.sqlite')
export function save(path, value) {
  const tmp = path+'.'+randomUUID()+'.tmp'
  writeFileSync(tmp, JSON.stringify(value,null,2)+'\n', { flag:'wx', mode:0o600 })
  try { renameSync(tmp,path) } catch(err) { unlinkSync(tmp); throw err }
}
export function edit(fn) {
  mkdirSync(home,{recursive:true,mode:0o700})
  const lock = join(home,'settings.lock')
  const fd = openSync(lock,'wx')
  try { return fn() } finally { closeSync(fd); unlinkSync(lock) }
}
export function settings() {
  check(existsSync(location),'请先执行 node center.mjs init')
  const s=read(location)
  check(s.version===1 && Array.isArray(s.projects) && /^local-[a-f0-9-]{36}$/.test(s.operator),'登记文件异常，保留原文件并检查')
  return s
}
export function init() {
  return edit(()=>{
    if(!existsSync(location)){
      check(!['records','production','panel.sqlite'].some(k=>existsSync(join(home,k))),'已有数据，缺失的项目登记需要从备份恢复')
      save(location,{version:1, operator:'local-'+randomUUID(), projects:[]})
    }
    return {home, projects:settings().projects.length}
  })
}
const contains = (a,b) => {
  const d=relative(a,b)
  return !isAbsolute(d) && d!=='..' && !d.startsWith('..'+sep)
}
export function register(id,path,name=id) {
  check(/^[a-z][a-z0-9-]{0,63}$/.test(id||'') && path,'用法：add <id> <git-root> [name]')
  const repo=realpathSync.native(resolve(path))
  check(statSync(repo).isDirectory() && realpathSync.native(git(repo,'rev-parse','--show-toplevel'))===repo,'请指定 Git 仓库根目录')
  check(!contains(repo,home)&&!contains(home,repo),'项目与本机数据目录不得重叠')
  head(repo)
  return edit(()=>{
    const s=settings(), existing=s.projects.find(p=>p.id===id)
    if(existing){
      check(existing.repo===repo && existing.label===name,'项目代号已登记，请核对目录和名称')
      return existing
    }
    check(!s.projects.some(p=>contains(repo,p.repo)||contains(p.repo,repo)),'项目根重复或重叠，请分别使用独立工作树')
    const project={id,label:line(name,64),repo,repository:'local/'+id,createdAt:new Date().toISOString()}
    s.projects.push(project)
    save(location,s)
    return project
  })
}
export function find(id) {
  const row=settings().projects.find(p=>p.id===id)
  check(row,'未登记的项目')
  return row
}
export function summary() {
  return settings().projects.map(({id,repo,label})=>{
    try {
      const file=taskFile(id)
      if(!existsSync(file))return {id,label,tasks:[]}
      const v=rebuild({file,project:id,repo}).view()
      check(!v.warning,'记录不完整')
      const tasks=v.tasks.map(({id,revision,phase,progress,next,count,accepted,waiting})=>({id,revision,phase,progress,next,count,accepted,waiting}))
      return {id,label,tasks}
    } catch { return {id,label,tasks:[],error:'无法核对目录或任务历史，请检查本地记录'} }
  })
}
export function owner(id,action,args=[],local=false,body) {
  const project=find(id)
  check(action && ![action,...args].includes('--local'),'请明确选择 local 或 owner 命令')
  if(['rules','ack','enroll'].includes(action))args=[project.repo,...args]
  if(action==='create'){
    check(body && (!body.project||body.project===id) && (!body.repository||realpathSync.native(body.repository)===project.repo),'任务与登记不符')
    body={...body,project:id,repository:project.repo}
  }
  const cli=join(import.meta.dirname,'../project-owner/flow.py')
  const cmd=['-I','-B','-X','utf8',cli,id,action,...args,...(local?['--local']:[])]
  const r=spawnSync('python',cmd,{encoding:'utf8',input:body===undefined?'':JSON.stringify(body),timeout:42000,maxBuffer:8*1024*1024,windowsHide:true})
  if(r.error)throw r.error
  check(r.status===0,r.stderr.trim()||'负责人命令未完成，核对原任务')
  return r.stdout.trimEnd()
}
