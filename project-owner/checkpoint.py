"""Checkpoint an explicit file list locally. No network operations."""
import re
from pathlib import Path
from flow import atom,require,git,dump
def checkpoint(t,dest,q):
    repo=Path(t['versions']['repo'])
    files=q['paths']
    require(t['current']==q['head'] and files and isinstance(files,list) and q['tested'].strip(),'先核对提交和测试结果')
    for n in files:
        require(isinstance(n,str) and not n.startswith('-') and '..' not in n.split('/'),'无效路径')
        p=repo/n
        require(re.fullmatch(r'[\w./-]+',n) and p.resolve().is_relative_to(repo) and p.resolve().relative_to(repo).as_posix()==n and
                p.is_file() and not re.search(r'(?i)(\.env|secret|credential|\.pem|\.sqlite|handoff|agents\.md|\.git/)',n),'存档包含未核文件')
    require(not git(repo,'diff','--cached','--name-only'),'已有暂存内容，请先核实')
    branch=git(repo,'branch','--show-current')
    require(re.fullmatch(r'(codex|feature|fix)/[\w.-]+',branch),'请使用独立开发分支')
    identity=['-c','user.name=Codex','-c','user.email=codex@localhost.invalid'] if branch.startswith('codex/') else []
    git(repo,*identity,'var','GIT_AUTHOR_IDENT')
    git(repo,'add','--',*files)
    git(repo,*identity,'commit','--only','-m',t['id']+' '+q['message'],'--',*files)
    item=dict(project=t['project'],task=t['id'],branch=branch,commit=git(repo,'rev-parse','HEAD'),state='本地存档')
    atom(dest/'checkpoints'/(item['commit']+'.json'),dump(item).encode())
    return item
