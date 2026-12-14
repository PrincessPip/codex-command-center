import test from 'node:test'
import assert from 'node:assert/strict'
import {Reader} from '../reader.mjs'
import {Host} from '../host.mjs'
test('read connection has no turn, name, resume, creation, interrupt or model operations',()=>{
  const rpc=new Reader()
  for(const name of ['thread/start','turn/start','turn/steer','thread/name/set','thread/resume','turn/interrupt','model/list'])
    assert.throws(()=>rpc.call(name),/只读/)
})
test('account change invalidates an existing reader',async()=>{
  const a={type:'chatgpt',email:'a@example.invalid',workspaceName:'example'}
  const rpc={connect:()=>({codexHome:'host'}),call:()=>({account:a})}
  const h=await new Host(rpc).open()
  a.workspaceName='other'
  await assert.rejects(h.verify(),/变化/)
})
