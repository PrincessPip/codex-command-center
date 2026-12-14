import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {resolve} from 'node:path'
import assert from 'node:assert/strict'
// Same foreground guard as the installed package, with a pipe instead of a desktop PTY.
export function guarded(port,env,path=resolve(import.meta.dirname,'../autonomy/guard.py')){
  const standard=port.exec_command
  const guards=new Map()
  let seq=0
  port.killGate=()=>{for(const v of guards.values())v.child.kill()}
  port.exec_command=async args=>{
    if(!args.tty)return standard(args)
    const values=args.cmd.split('guard.py" ')[1].split(' ')
    assert.equal(values.length,2)
    const child=spawn('python',['-I','-B','-X','utf8',path,...values],{env,stdio:['pipe','pipe','inherit'],windowsHide:true,timeout:15000})
    const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]()
    const session_id=++seq
    child.stdin.on('error',()=>{})
    guards.set(session_id,{child,lines})
    return {session_id,output:(await lines.next()).value||'failed'}
  }
  port.write_stdin=async({session_id,chars})=>{
    const {child,lines}=guards.get(session_id)
    child.stdin.write(chars.trim()+'\n')
    const output=(await lines.next()).value||'failed'
    if(chars.startsWith('STOP'))guards.delete(session_id)
    return {output,session_id:/^GATE-(HELD|COMMITTED)-/.test(output)?session_id:undefined}
  }
  return port
}
