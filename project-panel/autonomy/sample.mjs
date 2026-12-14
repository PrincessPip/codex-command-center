import {mkdirSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
export const save=(p,x)=>writeFileSync(p,JSON.stringify(x,null,2)+'\n')
export function sample(root){
  const a=join(root,'studio'),b=join(root,'mirror','notes')
  for(const p of [join(a,'notes'),join(a,'voice'),b])mkdirSync(p,{recursive:true})
  const cfg={host:'demo-account-1',demo:true,registry:join(root,'registry.json'),snapshot:join(root,'sessions.json'),
    roots:[{path:a,repository:'sample/studio'},{path:b,repository:'sample/notebook'}],roles:[]}
  const projects=[
    {id:'notes',label:'任务清单',repository:'sample/studio',component:'notes'},
    {id:'voice',label:'播客编辑器',repository:'sample/studio',component:'voice'},
    {id:'mirror',label:'笔记归档',repository:'sample/notebook'}]
  const paths=[join(a,'notes'),join(a,'notes'),join(a,'voice'),b,a,b]
  const names=['稍后处理与顺序恢复','同名任务隔离检查','语音播报与队列','稍后处理与顺序恢复','共用仓库的维护工作','上一轮归档']
  const threads=paths.map((cwd,i)=>({id:'demo-'+(i+1),name:names[i],cwd,createdAt:100+i,
    modelProvider:'openai',source:'vscode',originator:'sample',archived:i===5}))
  cfg.roles=[{thread:'demo-1',project:'notes',role:'owner',createdAt:100},{thread:'demo-2',project:'notes',role:'research',createdAt:101}]
  const feed={host:cfg.host,threads,at:Date.now()}
  const config=join(root,'config.json')
  save(cfg.registry,{projects});save(cfg.snapshot,feed);save(config,cfg)
  return {config,cfg,feed,projects}
}
