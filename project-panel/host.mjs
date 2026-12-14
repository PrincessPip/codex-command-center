import { realpathSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { Reader } from './reader.mjs'

export const canonical = path => realpathSync.native(path).toLowerCase()
export function check(condition, message) { if (!condition) throw new Error(message) }

export class Host {
  constructor(bridge=new Reader()) { this.rpc=bridge }
  close(){ this.key=null;this.rpc.close() }
  call(...args) { return this.rpc.call(...args) }
  async open() {
    const init = await this.rpc.connect()
    this.codexHome=init.codexHome
    return this.verify()
  }
  async verify() {
    const {account} = await this.call('account/read')
    check(account?.type==='chatgpt' && account.email,'请在兼容的 Codex 桌面客户端登录 ChatGPT 账户')
    const current=createHash('sha256').update([this.codexHome,account.email,account.workspaceName].join('|')).digest('hex')
    check(!this.key||current===this.key,'当前账号发生变化')
    this.key=current
    return this
  }
  binding(t) {
    return {id:t.id,host:this.key,cwd:t.cwd,root:canonical(t.cwd),project:t.projectId??null,
      source:t.source, origin:t.originator, born:t.createdAt}
  }
  async list(ids) {
    const {data}=await this.call('thread/list',{currentAccountOnly:true,archived:false,
      ...(ids ? {includedThreadIds:ids} : {}), limit:100,
      sourceKinds:['appServer','vscode','cli']})
    return data
  }
  validate(ref,t) {
    check(t && this.key===ref.host && t.id===ref.id && t.createdAt===ref.born &&
      t.originator===ref.origin && t.source===ref.source && (t.projectId??null)===ref.project &&
      t.modelProvider==='openai' && canonical(t.cwd)===ref.root && canonical(ref.cwd)===ref.root,
      '目标已归档、移位或不属于当前账号，已阻止发送')
  }
  async inspect(ref) {
    const {id:threadId}=ref
    const t=(await this.list([threadId])).find(x=>x.id===threadId)
    this.validate(ref,t)
    let {thread}=await this.call('thread/read',{threadId,includeTurns:false})
    this.validate(ref,thread)
    return thread
  }
  async recent(threadId,limit=4) {
    return (await this.call('thread/turns/list',{threadId,itemsView:'full',limit,sortDirection:'desc'})).data
  }
}
