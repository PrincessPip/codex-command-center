#!/usr/bin/env node
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { home } from './project-panel/panel.mjs'
import { serve } from './project-panel/server.mjs'
import { init, settings, register, summary, owner, read } from './lib/workspace.mjs'
import { connect, connected, disconnect, share } from './lib/desktop.mjs'

const [command='help',...args]=process.argv.slice(2)
function usage(){
  return [
    'Codex Command Center · 0.1.0',
    'node center.mjs demo [--open]                仅虚构数据 / Sample projects',
    'node center.mjs init                         本机初始化 / Initialize',
    'node center.mjs add <id> <git-root> [label]  登记项目 / Register',
    'node center.mjs list | board [--open]        本地任务 / Offline tasks',
    'node center.mjs local <id> <action> [args]   本地操作员 / Local operator',
    'node center.mjs owner <id> <action> [args]   Codex 负责人 / Session owner',
    'node center.mjs doctor                       离线检查 / Diagnostics',
    'node center.mjs connect <id> ... | live [--open] | disconnect',
    'node center.mjs share <id> summary|relay|pause',
    'node center.mjs plugin                       生成本机插件 / Stage plugin',
    'node center.mjs detach                       断开并保留数据 / Detach',
    'See README.md / README.zh-CN.md'
  ].join('\n')
}
const jsonOps=new Set(['create','transfer','revise','submit','claim','executed','delivery','checkpoint','reserve','bind','receive','blocked','archive','prepareCase','reserveCase','bindCase','receiveCase','archiveCase','summarize','decideCase','experience'])
function invoke(){
  const [id,action,...params]=args
  let input
  const i=params.indexOf('--file')
  if(i>=0){
    if(!jsonOps.has(action)||i!==params.length-2)throw Error('请将 --file <JSON> 放在参数末尾')
    input=read(params.splice(i,2)[1])
  } else if(jsonOps.has(action)){
    if(process.stdin.isTTY)throw Error('请通过 --file 或 UTF-8 标准输入提供请求 JSON')
    input=JSON.parse(readFileSync(0,'utf8').replace(/^\uFEFF/,''))
  }
  return owner(id,action,params,command==='local',input)
}
function doctor(){
  function version(cmd){
    const v=spawnSync(cmd,['--version'],{encoding:'utf8',windowsHide:true,timeout:4000})
    return v.status===0?v.stdout.trim():'unavailable'
  }
  return {node:process.version,git:version('git'),python:version('python'),home,
    projects:settings().projects.map(p=>p.id),desktop:'未探测 / not contacted'}
}
async function preview(mode){
  if(mode==='live')connected()
  let local
  if(mode==='board'){
    settings()
    const html=readFileSync(join(import.meta.dirname,'lib/local.html'),'utf8')
    local={
      page:key=>html.replace('__SESSION__',key),
      run:({op})=>{
        if(op!=='state')throw Error('本地看板只支持查看')
        return {projects:summary()}
      },
      close(){}
    }
  }
  const app=await serve(mode==='demo',0,local)
  const stop=()=>{app.close();process.exit(0)}
  process.once('SIGINT',stop)
  process.once('SIGTERM',stop)
  setTimeout(stop,2*60*60*1000).unref()
  console.log(app.origin)
  if(process.platform==='win32'&&args.includes('--open')){
    const open=spawn('explorer.exe',[app.origin],{windowsHide:true,stdio:'ignore'})
    open.on('error',()=>console.error('请在浏览器打开上方地址'))
    open.unref()
  }
}
async function main(){
  switch(command){
    case 'help':case '--help':return usage()
    case 'demo':case 'board':case 'live':return preview(command)
    case 'init':return init()
    case 'add':return register(...args)
    case 'list':return summary()
    case 'local':case 'owner':return invoke()
    case 'doctor':return doctor()
    case 'connect':return connect(args)
    case 'disconnect':case 'detach':return disconnect()
    case 'share':return share(...args)
    case 'plugin':
      settings()
      if(args.length)throw Error('plugin 不接收额外参数')
      await import('./project-panel/pack.mjs')
      return
    default:throw Error(usage())
  }
}
try{
  const result=await main()
  if(result!==undefined)console.log(typeof result==='string'?result:JSON.stringify(result,null,2))
}catch(err){console.error(err.message);process.exitCode=1}
