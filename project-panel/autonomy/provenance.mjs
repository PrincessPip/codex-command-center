// Reject example data before it can enter the owner database. This is a
// consistency check for trusted local operators, not a host signature.
export function markedSimulation(...values) {
  return values.some(x=>x && (['demo','simulated','mock','fixture','synthetic','sample']
    .some(k=>Boolean(x[k])) || /^(demo|simulated|mock|fixture|synthetic|sample)$/i.test(x.mode)))
}
export function requireHostReceipt(s) {
  const t=s?.thread
  if(!t || t.hostId!=='local' || t.kind!=='codex' ||
    !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(t.id) ||
    !/^gpt-[0-9][a-z0-9.-]*$/i.test(t.model) ||
    /(?:^|[.-])(?:demo|simulated|test|mock|fixture|synthetic|sample)(?:$|[.-])/i.test(t.model) ||
    markedSimulation(s,t,...(s.turns||[]))) {
    throw Error('缺少原生宿主身份或收到模拟回执')
  }
}
