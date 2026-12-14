import { Panel,uuid } from './panel.mjs'

export function demo(){
 const p=new Panel({close(){}},':memory:')
 p.demo=true;p.online=true
 p.bindCommander({id:uuid()})
 p.leadTurns=[{status:'completed',items:[{type:'agentMessage',phase:'final_answer',id:'intro',text:'两项需要你处理。播客编辑器有两个候选待选，订单服务的第三项检查还没收到回执。\n\n可以先选两个任务，分别下指令。'}]}]
 const specs=[
  ['播客编辑器','停顿调整','review','A 停顿 0.3 秒，B 停顿 0.5 秒。两段都通过了播放检查。','选择试听版本',8,4,5],
  ['播客编辑器','整理试听清单','accepted','试听清单已核对。','归档',16,3,3],
  ['订单服务','重连验证','unknown','前两项检查已保存，第三项回执缺失。','先核对原任务',3,2,3],
  ['订单服务','订单路由核对','accepted','目录与项目映射一致。','保留现有配置',22,2,2],
  ['数据报表','第二轮样本','running','正在核对第 4 份样本。','完成后复核',1,3,6],
  ['数据报表','汇总结果','queued','等待本轮样本完成。','整理报告',28,0,0]]
 for (const [project,name,phase,text,next,minutes,n,m] of specs.reverse()){
   const id=uuid(),revision=uuid(),at=Date.now()-minutes*60000
   const t={id,ref:{root:project,cwd:'演示 / '+project,born:Date.UTC(2026,11,7+p.rows('tasks').length)},revision,project,name,phase,events:[{id:uuid(),text,at}],progress:at,sync:Date.now(),next,online:true,
     accepted:phase==='accepted'?revision:'',seen:minutes>10?revision:'',checks:Array.from({length:m},(_,i)=>({label:'检查 '+(i+1),revision:i<n?revision:null}))}
   if(phase==='review')t.decision={revision,text}
   p.put('tasks',t)
   if(phase==='queued')p.queue({id:uuid(),target:id,action:'add',text:'整理本轮报告'})
 }
 p.catalog=()=>({data:[]})
 p.refresh=()=>{}
 p.mark=({batch})=>{
   for(const o of p.rows('orders').filter(x=>x.batch===batch)){
     const failed=o.project==='订单服务'&&!o.text.startsWith('先核对指令')
     p.put('orders',{...o,state:failed?'failed':'executed',detail:failed?'演示 · 检查受阻，请核对后返修':'演示 · 已返回指令编号'})
   }
 }
 return p
}

