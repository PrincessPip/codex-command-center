"""Foreground, single-use Windows send gate. No chat or database writes."""
import hashlib,json,os,re,sqlite3,sys,threading,time
from contextlib import ExitStack,closing
from pathlib import Path
from _winapi import CreateFile,CloseHandle

def check(x):
    if not x:raise ValueError('stale')
def sha(v):
    return hashlib.sha256(json.dumps(v,ensure_ascii=False,separators=(',',':')).encode()).hexdigest()
def gate(stack,request,stamp):
    base=Path(os.environ['LOCALAPPDATA'])/'CodexCommandCenter'
    root=base/'production'
    def locked(path):
        # GENERIC_READ, FILE_SHARE_READ only. Deny overwrite and replacement.
        handle=CreateFile(str(path),0x80000000,1,0,3,0x80,0)
        stack.callback(CloseHandle,handle)
        return path.read_bytes().decode('utf8')
    def db(path):
        c=stack.enter_context(closing(sqlite3.connect(path.as_uri()+'?mode=rw',uri=True,timeout=.2)))
        c.execute('BEGIN IMMEDIATE')
        def query(sql,*args):return c.execute(sql,args).fetchone()
        query.all=lambda sql:c.execute(sql).fetchall()
        return query
    cfg=locked(root/'config.json')
    coord=locked(root/'coordination.json')
    conf=json.loads(cfg.lstrip('\ufeff'))
    check(conf.get('enabled') is not False)
    registry=locked(Path(conf['registry']))
    panel=db(base/'panel.sqlite')
    pins=db(root/'directory.sqlite')
    def entry(k,v):
        return json.loads(panel('SELECT body FROM entries WHERE kind=? AND id=?',k,v)[0])
    leader=entry('config','commander')['ref']
    row=entry('orders',request)
    m=row['managed']
    person=leader['id']
    check(person==row['source']==conf['commander']==os.environ['CODEX_THREAD_ID'])
    check(row['id']==request and row['state'] in ('pending','sent','unknown') and row['target']==m['order']['owner'])
    target=entry('tasks',row['target'])
    check(target['revision']==row['revision'] and target['ref']==m['ref'])
    pin=pins('SELECT fingerprint,choice FROM pins WHERE tid=?',row['target'])
    current=dict(zip(('fingerprint','choice'),pin)) if pin else None
    check(stamp==sha([cfg,coord,registry,leader,m,row['text'],row['write'],row['revision'],current]))
    name=m['project']
    check(re.fullmatch('[a-z][a-z0-9-]{0,63}',name))
    s,=[s for s in json.loads(coord.lstrip('\ufeff'))['projects'] if s['project']==name]
    check(s['relay'] is True and s['sync'] is True)
    folder=base/'records'/('project-'+name)
    check(str(folder/'tasks.sqlite')==s['file'])
    ledger=db(folder/'relay.sqlite')
    task=db(folder/'tasks.sqlite')
    t=json.loads(task('SELECT payload FROM tasks WHERE id=?',m['task'])[0])
    check(t['project']==name and t['owner']==row['target'] and t['rev']==m['revision'])
    check(not any(t.get(k) for k in ('active','pause','redirect')))
    token,body=ledger('SELECT token,body FROM relay WHERE project=? AND request=?',name,request)
    check(token==sha(m['order']) and json.loads(body)['stage']=='待核对')
    uid,signature=task('SELECT uid,sha FROM relay_anchor WHERE project=?',name)
    check(ledger('SELECT uid FROM relay_identity')==(uid,))
    rows=ledger.all('SELECT project,request,token,body FROM relay ORDER BY project,request')
    check(sha(rows)==signature)
def main():
    request,stamp=sys.argv[1:]
    check(re.fullmatch('[a-f0-9-]{36}',request) and re.fullmatch('[a-f0-9]{64}',stamp))
    timeout=threading.Timer(45,os._exit,args=(2,))
    timeout.daemon=True
    timeout.start()
    print('GATE-READY',flush=True)
    check(input()=='GO')
    with ExitStack() as stack:
        gate(stack,request,stamp)
        timeout.cancel()
        # Even if the caller disappears, Windows releases all locks on exit.
        limit=threading.Timer(7,os._exit,args=(3,))
        limit.daemon=True
        limit.start()
        expires=int(time.time()*1000)+6000
        print('GATE-HELD-'+str(expires),flush=True)
        check(input()=='COMMIT' and int(time.time()*1000)+1000<expires)
        print('GATE-COMMITTED-'+str(expires),flush=True)
        input()
    print('GATE-END',flush=True)
if __name__=='__main__':
    try:main()
    except Exception:
        print('GATE-STOP',flush=True)
        sys.exit(1)
