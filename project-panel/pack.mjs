import { lstatSync,realpathSync,existsSync,cpSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join,resolve } from 'node:path'
import { home } from './panel.mjs'
const root=resolve((import.meta.main && process.argv[2]) || home,'marketplace')
if(existsSync(root))throw Error('此市场目录已存在，请先核对旧安装')
const plugin=join(root,'plugins','command-center')
const dir=import.meta.dirname
const license=resolve(dir,'../LICENSE')
if(!lstatSync(license).isFile()||realpathSync.native(license)!==license) throw Error('请检查源文件 LICENSE')
const version=JSON.parse(readFileSync(join(dir,'package.json'))).version
function json(where,data){
  const path=join(where,'..')
  mkdirSync(path,{recursive:true})
  writeFileSync(where,JSON.stringify(data,null,2)+'\n')
}
json(join(root,'.agents/plugins/marketplace.json'),{
  name:'command-center-local',interface:{displayName:'独立指挥中心'},
  plugins:[{name:'command-center',source:{source:'local',path:'./plugins/command-center'},
    policy:{installation:'AVAILABLE',authentication:'ON_INSTALL'},category:'Productivity'}]
})
json(join(plugin,'.codex-plugin/plugin.json'),{
  name:'command-center',version,description:'本机多项目进展、统一指令与回执。',mcpServers:'./.mcp.json',
  interface:{displayName:'项目指挥台',shortDescription:'从固定会话核对各个项目的进展与指令。',category:'Productivity'}
})
cpSync(license,join(plugin,'LICENSE'))
const dist=join(plugin,'runtime',version)
for(const name of [
  "board.mjs",
  "mcp.mjs",
  "panel.mjs",
  "host.mjs",
  "runtime.mjs",
  "reader.mjs",
  "evidence.mjs",
  "server.mjs",
  "preview.mjs",
  "demo.mjs",
  "autonomy/codex-host.mjs",
  "autonomy/commander.mjs",
  "autonomy/coord.mjs",
  "autonomy/directory.html",
  "autonomy/directory.mjs",
  "autonomy/flow.mjs",
  "autonomy/guard.py",
  "autonomy/preview.mjs",
  "autonomy/project.mjs",
  "autonomy/provenance.mjs",
  "autonomy/relay.mjs",
  "autonomy/review.mjs",
  "autonomy/routing.mjs",
  "autonomy/sample.mjs",
  "autonomy/task.mjs",
  "autonomy/verdict.mjs",
  "web/app.js",
  "web/index.html",
  "web/styles.css"
]){
  const file=join(dir,name)
  if(!lstatSync(file).isFile()||realpathSync.native(file)!==file) throw Error('请检查源文件 '+name)
  cpSync(file,join(dist,name))
}
json(join(plugin,'.mcp.json'),{mcpServers:{command_center:{
  command:process.execPath,args:['--disable-warning=ExperimentalWarning',join(dist,'mcp.mjs')],
  startup_timeout_sec:12,tool_timeout_sec:40
}}})
console.log(root)

