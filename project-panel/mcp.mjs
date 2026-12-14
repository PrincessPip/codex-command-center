import { createInterface } from 'node:readline'
import { Runtime,page } from './runtime.mjs'
import { randomBytes } from 'node:crypto'

const app=new Runtime()
const mimeType='text/html;profile=mcp-app'
const modes={project_overview:'global',project_command:'thread'}
const uri=mode=>'ui://project-panel/'+mode+'.html'
const key=randomBytes(24).toString('hex')
const tools=Object.entries(modes).map(([name,mode])=>({
  name,title:mode==='global'?'多项目指挥面板':'项目指挥台',
  description:'打开本机项目面板，操作由用户在界面确认。',
  inputSchema:{type:'object',properties:{},additionalProperties:false},
  annotations:{readOnlyHint:true,openWorldHint:false},
  _meta:{ui:{resourceUri:uri(mode),visibility:['app']},'openai/ui':{entrypoints:[{type:mode}]}}
}))
tools.push({name:'panel_action',description:'本机面板界面专用。只读 Codex 状态、管理本地队列及生成草稿，不直接执行指令。',
  inputSchema:{type:'object',required:['key','data'],properties:{key:{type:'string'},data:{type:'object'}}},
  _meta:{ui:{visibility:['app']}},annotations:{destructiveHint:false,openWorldHint:false}})
async function request(method,p){
  switch(method){
    case 'initialize':return {protocolVersion:['2025-03-26','2025-06-18','2025-11-25'].includes(p.protocolVersion)?p.protocolVersion:'2025-11-25',
      capabilities:{tools:{},resources:{}},serverInfo:{name:'project-panel',version:'0.1.0'}}
    case 'ping':return {}
    case 'tools/list':return {tools}
    case 'resources/list':return {resources:Object.values(modes).map(m=>({name:'project-panel-'+m,uri:uri(m),mimeType}))}
    case 'resources/templates/list':return {resourceTemplates:[]}
    case 'resources/read':{
      const mode=Object.values(modes).find(m=>uri(m)===p.uri)
      if(mode)return {contents:[{uri:p.uri,mimeType,text:page(mode,key),_meta:{ui:{prefersBorder:false}}}]}
      break
    }
    case 'tools/call':
      if(Object.hasOwn(modes,p.name))return {content:[{type:'text',text:'项目面板已打开'}]}
      if(p.name==='panel_action'&&p.arguments?.key===key){
        try{
          const data=await app.run(p.arguments.data)
          return {content:[{type:'text',text:'本机面板已更新'}],structuredContent:data}
        }catch(e){return {isError:true,content:[{type:'text',text:e.message}]}}
      }
  }
  throw Error('无法访问此资源')
}

const send=msg=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',...msg})+'\n')
const lines=createInterface({input:process.stdin,crlfDelay:Infinity})
for await(const line of lines){
  let m
  try{
    m=JSON.parse(line)
    if(m.id==null)continue
    send({id:m.id,result:await request(m.method,m.params||{})})
  }catch(e){send({id:m?.id??null,error:{code:-32601,message:e.message}})}
}
app.close()

