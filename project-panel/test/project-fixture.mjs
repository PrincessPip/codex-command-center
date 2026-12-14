import {mkdtempSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {git} from '../autonomy/project.mjs'

export const criteria=[
 ['AC1','选中的待办能标记为稍后处理','未选中的条目也变了','只选第二项并读回','三个标记值'],
 ['AC2','重启后标记仍在','重启后丢失选择','从本地持久化内容重新加载','重启前后标记'],
 ['AC3','另一项目同名待办不变','同名条目联动','对照另一项目同名待办','另一个项目的标记'],
 ['AC4','取消后恢复原顺序','原中间项被追加到末尾','给第二项加标再取消','比对前后全部序号']
].map(([id,expected,negative,test,proof])=>({id,expected,negative,test,proof}))
export function task(repository){
  return {op:'create',id:'T1',project:'notes',request:'REQ-001',repository,running:'demo-0.2',
    requirement:'在本地任务清单中，我想把一条待办标成稍后处理。重启后标记还在，其他项目里同名的待办不受影响。取消标记后，它要回到原来的位置。',
    scope:'本地单用户清单数据操作。项目内条目编号唯一。调用方传入有效的项目和待办编号。',
    excluded:'不含界面、远端同步和多人并发。',criteria,next:'独立审查'}
}
export function fixture(){
  const dir=mkdtempSync(join(tmpdir(),'project-')),repo=join(dir,'repo')
  git(dir,'init','-q',repo)
  git(repo,'config','core.autocrlf','false')
  writeFileSync(join(repo,'list.mjs'),'export const x=1\n')
  git(repo,'add','list.mjs')
  git(repo,'-c','user.name=Pilot','-c','user.email=pilot@localhost.invalid','-c','commit.gpgsign=false','commit','-qm','base')
  return {dir,repo,db:join(dir,'project.sqlite'),req:task(repo)}
}
