import {open,lstat,rename,unlink,mkdir} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {editorPath,readEditorFile,previewReplace} from './development-space.mjs';
import {git} from './local-git.mjs';
// Cooperating Bridgain writers serialize with an exclusive lock. A sibling temp
// file prevents a broken connection from leaving a partially overwritten target.
// Other editors do not honor this lock: the final revision check is optimistic.
export async function writeRemoteFile(root,path,content,revision){
 if(typeof content!=='string'||Buffer.byteLength(content)>2*1024*1024||content.includes('\0')||typeof revision!=='string')throw Error('저장할 텍스트와 파일 버전을 확인해주세요.');
 const target=await editorPath(root,path),locks=join(root,(await git(root,'rev-parse','--git-path','bridgain-locks')).trim());
 await mkdir(locks,{recursive:true,mode:0o700});
 const lockPath=join(locks,createHash('sha256').update(target).digest('hex'));
 let lock;try{lock=await open(lockPath,'wx',0o600);}catch{throw Error('다른 저장 작업의 잠금이 있습니다. 진행 중인 작업을 확인해주세요.');}
 let temporary;
 try{
  const previous=await readEditorFile(root,path),stat=await lstat(target);
  if(stat.nlink>1)throw Error('하드 링크는 저장할 수 없습니다.');
  if(previous.revision!==revision)throw Error('파일이 외부에서 변경되었습니다. 편집 내용은 유지됩니다. 디스크 내용과 비교해주세요.');
  temporary=join(dirname(target),'.bridgain-'+randomUUID()+'.tmp');
  const file=await open(temporary,'wx',0o600);
  try{await file.writeFile(content);await file.chown(stat.uid,stat.gid);await file.chmod(stat.mode&0o777);await file.sync();}finally{await file.close();}
  const now=await lstat(await editorPath(root,path));
  if(now.ino!==stat.ino||now.dev!==stat.dev||(await readEditorFile(root,path)).revision!==revision)throw Error('저장 중 파일이 변경되었습니다. 편집 내용은 유지됩니다.');
  await rename(temporary,target);temporary=undefined;
  const directory=await open(dirname(target),'r');try{await directory.sync();}finally{await directory.close();}
  return {path,content,revision:createHash('sha256').update(Buffer.from(content)).digest('hex')};
 }finally{if(temporary)await unlink(temporary).catch(()=>{});await lock.close();await unlink(lockPath).catch(()=>{});}
}
export async function replaceRemoteFiles(root,query,replacement,expected){
 if(!Array.isArray(expected)||expected.length>100)throw Error('바꾸기 미리보기를 다시 실행해주세요.');
 const preview=await previewReplace(root,query,replacement);
 if(preview.files.length!==expected.length||preview.files.some(f=>!expected.some(e=>e.path===f.path&&e.revision===f.revision)))throw Error('검색 결과가 변경되었습니다. 미리보기를 다시 확인해주세요.');
 const applied=[];
 try{for(const f of preview.files){await writeRemoteFile(root,f.path,f.after,f.revision);applied.push(f.path);}}
 catch(e){return {applied,error:`${applied.length}개 파일 적용 후 중단: ${e.message}`};}
 return {applied};
}
