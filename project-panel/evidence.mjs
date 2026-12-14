import { readFileSync, realpathSync, statSync } from 'node:fs'
import { isAbsolute, relative, extname, sep, basename } from 'node:path'
import { check } from './host.mjs'

const formats={'.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.mp3':'audio/mpeg','.wav':'audio/wav','.ogg':'audio/ogg'}
export function files(text,root) {
  const candidates=[]
  for(const m of text.matchAll(/!?\[[^\]\n]*\]\(<?([^<>\n)]+)>?\)/g)){
    const path=m[1]
    if(!isAbsolute(path)||/^(?:\\\\|\/\/)/.test(path)||path.slice(2).includes(':'))continue
    try{
      const file=realpathSync.native(path)
      const sub=relative(realpathSync.native(root),file)
      if(isAbsolute(sub)||sub.split(sep).some(s=>s.startsWith('.')))continue
      const mime=formats[extname(file).toLowerCase()]
      const stat=statSync(file)
      if(!stat.isFile()||!mime||stat.size>1500000)continue
      candidates.push({file,mime,name:basename(file),stamp:[stat.size,stat.mtimeMs].join('-')})
      if(candidates.length===6)break
    }catch{}
  }
  return candidates
}
export function preview(list,n,stamp){
  const f=list[n]
  check(f&&f.stamp===stamp,'文件版本已变化，请重新核对')
  const bytes=readFileSync(f.file)
  check(bytes.length<=1500000 && statSync(f.file).mtimeMs===Number(stamp.split('-')[1]),'文件版本已变化')
  return {url:'data:'+f.mime+';base64,'+bytes.toString('base64')}
}

