"""Per-session preflight for the local owner CLI. Not an OS access control."""
import hashlib, json, os, re, subprocess, sys, tempfile, sqlite3, shutil
from contextlib import closing
from pathlib import Path
HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE))
HOME=Path(os.environ.get('LOCALAPPDATA') or Path.home())/'CodexCommandCenter'
RULES=HERE.parent/'rules'
PANEL=HERE.parent/'project-panel'/'autonomy'/'task.mjs'
LOCAL='--local' in sys.argv[1:]
def require(value,message):
    if not value:raise ValueError(message)
def digest(b):return hashlib.sha256(b).hexdigest()
def sha(p):return digest(p.read_bytes())
def dump(o):return json.dumps(o,ensure_ascii=False,sort_keys=True,separators=(',',':'))
def atom(path,raw):
    path.parent.mkdir(parents=True,exist_ok=True)
    require(path.absolute()==path.resolve(),'写入路径重定向')
    with tempfile.NamedTemporaryFile(dir=path.parent,delete=False) as f:
        f.write(raw);f.flush();os.fsync(f.fileno())
    os.replace(f.name,path)
def read(p):return json.loads(p.read_bytes())
def run(argv,body=None,timeout=30):
    x=subprocess.run(argv,input=body,capture_output=True,timeout=timeout,creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0))
    if x.returncode:raise ValueError('操作失败 '+x.stderr.decode('utf8','replace')[:180])
    return x.stdout
def git(repo,*args):
    return run(['git','--no-pager','--literal-pathspecs','-C',repo,*args]).decode().strip()
def actor():
    ident=os.environ.get('CODEX_THREAD_ID') or os.environ.get('CODEX_SESSION_ID')
    if LOCAL:
        ident=read(HOME/'projects.json')['operator']
        require(re.fullmatch(r'local-[a-f0-9-]{36}',ident),'请先初始化本地身份')
    require(re.fullmatch(r'[\w.-]{1,96}',ident or '',re.ASCII),'缺少宿主会话号。离线管理请明确使用 --local')
    os.environ['CODEX_THREAD_ID']=ident
    return ident
def project_dir(project):
    require(re.fullmatch('[a-z][a-z0-9-]{0,63}',project or ''),'项目代号无效')
    return HOME/'records'/('project-'+project)
def unfrozen(project):
    path=project_dir(project)/'tasks.sqlite'
    if path.is_file():
        with closing(sqlite3.connect(path.as_uri()+'?mode=ro',uri=True)) as db:
            require(not any(json.loads(row[0]).get('active') for row in db.execute('SELECT payload FROM tasks')),'同项目送审冻结')
def rules(project,repo):
    root=Path(repo).resolve(strict=True)
    require(root==Path(git(root,'rev-parse','--show-toplevel')).resolve(),'请核对仓库根')
    docs={'协作规则':RULES/'general.md','Codex':RULES/'gpt-6.3.md',
          '场景':RULES/'scenarios.md','统一规范':RULES/'workflow.md','跨项目协同':RULES/'coordination.md'}
    for n in ['AGENTS.md','.project-flow.md']:
        p=root/n
        if p.exists():docs[n]=p
    for p in docs.values():require(p.is_file() and p.resolve()==p and p.stat().st_size<256000,'补充规则文件无效')
    texts={k:p.read_text(encoding='utf-8-sig') for k,p in docs.items()}
    token=digest(dump([project,str(root),actor(),texts,sha(Path(__file__)),sha(PANEL)]).encode())
    return token,texts
def ack(project,repo,op,proof=None):
    token,docs=rules(project,repo)
    path=project_dir(project)/'receipts'/('rules-'+digest(actor().encode())+'.json')
    if op=='rules':
        return dict(project=project,repository=str(repo),rules=docs,digest=token,
                    next='核读这些规则及项目交接后，执行同一入口的 ack '+token)
    if op=='ack':
        require(proof==token,'请重读 rules')
        atom(path,dump(dict(project=project,digest=token)).encode())
    require(path.exists() and read(path)==dict(project=project,digest=token),'本会话缺当前规则回执，请先 rules 与 ack')
    return dict(project=project,digest=token)
def native(project,op,args=(),body=None):
    node=shutil.which('node')
    require(node and PANEL.is_file(),'请检查 Node.js 和源码目录')
    return run([node,'--disable-warning=ExperimentalWarning',PANEL,'--project',project,op,*args],body)
def task(project,id):
    require((project_dir(project)/'tasks.sqlite').is_file(),'项目尚未立项')
    t=json.loads(native(project,'show',[id]))
    require(t['id']==id and t['project']==project and t['owner']==actor(),'项目或负责人不符')
    return t
def report_data(r):
    return {k:v for k,v in r['report'].items() if k!='ticket'}
def approved(t):
    require(not t.get('active') and t['rounds'],'没有独立验收')
    r=t['rounds'][-1]
    require(r['version']==len(t['baselines']) and r['archive']=='已归档' and r['model'].startswith('gpt-')
            and r['report']['ticket']==r['ticket'] and not t.get('pause') and not t.get('redirect')
            and (t.get('experience') or {}).get('state')!='待体验','尚无本版独立通过和归档')
    exception={}
    if t['result']=='存疑通过':
        case=t['cases'][-1]
        d=case['decision']
        require(r['status']=='返修' and case['ticket']==r['ticket'] and case['commit']==r['commit']
                and case['version']==r['version'] and d['choice']=='B' and d['defects'] and d['turn']
                and all(case['reviews'][role]['archived'] for role in ('technical','value')),'存疑裁决不完整')
        exception=dict(outcome='存疑通过',decision=digest(dump(case).encode()))
    else:
        require(t['result']==r['status']=='通过' and r['report']['coverage']==r['report']['implementation']=='pass','尚无本版独立通过和归档')
    return dict(task=t['id'],project=t['project'],commit=r['commit'],baseline=r['version'],
                report=digest(dump(report_data(r)).encode()),scope=[f['path'] for f in r['files']],**exception)
def preflight(project,t):
    v=t['versions']
    receipt=ack(project,v['repo'],'check')
    unfrozen(project)
    require(not t.get('active') and t['baselines'][-1]['criteria'] and v['start'] and v['running'] and v['recovery'],'缺基线或送审冻结')
    require(not any(r['archive']=='待归档' for r in t['rounds']),'先归档')
    require(t['current'] and git(v['repo'],'merge-base','--is-ancestor',v['start'],t['current'])=='','开发起点不符')
    return receipt
def unchanged(root):
    require(not git(root,'status','--porcelain','--untracked-files=normal'),'工作区已变化')
def record(t,proof,lab=None):
    require(not lab,'独立版仅证明原验收提交')
    require(t['current']==proof['commit'],'提交不同，必须提供隔离安装追溯目录')
    return dict(review=proof,merged=t['current'],remote='未发布',deployment='项目任务交接，不签发部署证明')
def main():
    project,op,*args=[v for v in sys.argv[1:] if v!='--local']
    if LOCAL:
        require(op in ('rules','ack','create','revise','transfer','ready','show','history','report','markdown'),
                '本地操作员不能执行宿主、送审和存档命令')
        actor()
    registry=HOME/'projects.json'
    if registry.exists() or op=='create':
        rows=[r for r in read(registry)['projects'] if r['id']==project]
        require(len(rows)==1,'请先登记项目')
        registered=rows[0]['repo']
        if op in ('rules','ack','enroll','check-rules'):
            require(Path(args[0]).resolve()==Path(registered),'项目根与登记不符')
    dest=project_dir(project)
    if op in ('rules','ack'):return ack(project,args[0],op,*args[1:])
    if op=='check-rules':
        return ack(project,args[0],'check')
    if op=='enroll':
        ack(project,args[0],'check')
        require(args[1] in ('first-use','import-existing','sync-only'),'核对接入方式')
        unfrozen(project)
        return json.loads(native(project,op,[args[1]]))
    if op in ('show','markdown','report','history','exceptions','consult','packet','receive','archive','blocked','bind','reserve'):
        if op not in ('show','markdown','report','history'):actor()
        sys.stdout.buffer.write(native(project,op,args,None if op in ('show','markdown','history','report','packet','consult','exceptions') else sys.stdin.buffer.read()))
        return
    if op in ('ready','attest','stamp','close','checkpoint'):
        t=task(project,args[0]); receipt=preflight(project,t)
        root=Path(t['versions']['repo'])
        if op in ('ready','checkpoint'):
            require(not t.get('pause') and not t.get('redirect') and (t.get('experience') or {}).get('state')!='待体验','等待最终裁决、路线基线或体验意见')
        if op=='ready':return dict(id=t['id'],version=len(t['baselines']),current=t['current'],**receipt)
        if op=='checkpoint':
            from checkpoint import checkpoint
            return checkpoint(t,dest,json.load(sys.stdin))
        proof=approved(t)
        if op=='attest':return proof
        unchanged(root)
        full=record(t,proof,*args[1 if op=='stamp' else 3:])
        line='FLOW-RECEIPT '+dump(full)
        if op=='stamp':return {'line':line}
        path=Path(args[1]).resolve(strict=True)
        raw=path.read_bytes()
        prooflines=[v for v in raw.decode('utf-8-sig').splitlines() if v.startswith('FLOW-RECEIPT ')]
        require(path.suffix.lower()=='.md' and prooflines==[line] and digest(raw)==args[2],'交接原件或摘要不符')
        result=dict(**full,handoff=digest(raw),rules=receipt['digest'])
        file=dest/'closed'/(t['id']+'-'+t['current']+'-'+digest(raw)+'.json')
        atom(file,dump(result).encode())
        require(read(file)==result and sha(path)==result['handoff'],'交接回读失败')
        return result
    require(op in ('create','revise','transfer','submit','prepareCase','reserveCase','bindCase','receiveCase','archiveCase','summarize','decideCase','experience','claim','executed','delivery'),'未知操作')
    actor()
    req=json.load(sys.stdin)
    if op=='create':
        require(Path(req['repository']).resolve()==Path(registered),'项目根与登记不符')
        require(req['project']==project,'项目不匹配')
        unfrozen(project)
        ack(project,req['repository'],op)
        require(req.get('running'),'请明确当前运行版或填写未知')
    else:
        t=task(project,req['id']);preflight(project,t)
        if op=='submit':unchanged(t['versions']['repo'])
    sys.stdout.buffer.write(native(project,op,args,dump(req).encode()))
if __name__=='__main__':
    sys.stdin.reconfigure(encoding='utf-8-sig')
    sys.stdout.reconfigure(encoding='utf-8')
    sys.stderr.reconfigure(encoding='utf-8')
    try:
        out=main()
        if out is not None:print(dump(out))
    except Exception as e:
        print(dump({'error':str(e)}),file=sys.stderr);sys.exit(1)
