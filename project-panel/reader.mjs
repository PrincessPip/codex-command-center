// Private read transport. The desktop remains the sole writer of all chat turns.
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'

const local=join(homedir(),'.codex/packages/app-server-daemon/current/bin/codex.exe')
const installed=process.env.CODEX_APP_RUNTIME_CLI_PATH
const candidates=()=>[installed,local].filter((p,i)=>p && (i===1||/\\WindowsApps\\OpenAI\.Codex_[^\\]+\\app\\resources\\codex\.exe$/i.test(p)) && existsSync(p))
const allowed=new Set(['initialize','account/read','thread/list','thread/read','thread/turns/list'])

export class Reader {
  seq=0
  waiting=new Map()
  get connected(){return !!this.child && !this.child.killed && this.child.exitCode===null}
  async connect(){
    this.close()
    for(const path of candidates()){
      const child=spawn(path,['app-server','--listen','stdio://','-c','plugins."command-center@command-center-local".enabled=false'],{
        windowsHide:true,stdio:['pipe','pipe','ignore'],cwd:homedir()
      })
      this.child=child
      const lost=()=>{if(this.child===child)this.close()}
      child.once('error',lost);child.once('exit',lost)
      child.stdin.on('error',lost);child.stdout.on('error',lost)
      const lines=createInterface({input:child.stdout,crlfDelay:Infinity})
      lines.once('close',lost)
      lines.on('line',line=>{
        if(this.child!==child)return
        let m
        try{m=JSON.parse(line)}catch{return lost()}
        if(!m.method)this.waiting.get(m.id)?.(m)
      })
      try{
        const result=await this.call('initialize',{clientInfo:{name:'project_panel',title:'项目指挥台',version:'0.1.0'},capabilities:{experimentalApi:true}},5500)
        child.stdin.write('{"jsonrpc":"2.0","method":"initialized","params":{}}\n')
        this.lifetime=setTimeout(lost,30*60*1000).unref()
        return result
      }catch{lost()}
    }
    throw Error('无法启动本机只读连接')
  }
  call(method,params={},timeout=8500){
    if(!allowed.has(method))throw Error('只读连接禁止此操作')
    if(!this.connected)throw Error('本机读取进程已结束')
    if(method==='thread/list' && (!params.currentAccountOnly||params.archived!==false))throw Error('需要限定当前账号与活动会话')
    if(method==='thread/read'&&params.includeTurns!==false)throw Error('禁止整段读取')
    const id=++this.seq
    clearTimeout(this.idle)
    this.idle=setTimeout(()=>this.close(),90000).unref()
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>this.close(),timeout)
      this.waiting.set(id,m=>{
        clearTimeout(timer);this.waiting.delete(id)
        if(m.error)reject(Error('本机读取失败，请重新同步'))
        else resolve(m.result)
      })
      try{this.child.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n')}catch{this.close()}
    })
  }
  close(){
    clearTimeout(this.idle);clearTimeout(this.lifetime)
    const child=this.child;this.child=null
    for(const done of this.waiting.values())done({error:true})
    if(!child)return
    child.stdin.end()
    if(child.exitCode===null && !child.killed){
      const hard=setTimeout(()=>{if(child.exitCode===null)child.kill()},2500)
      child.once('exit',()=>clearTimeout(hard))
    }
  }
}
