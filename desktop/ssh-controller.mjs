import { randomUUID } from 'node:crypto';
import { SshWorkspaces, validateServer } from './ssh-workspace.mjs';
import { identifier } from './security.mjs';

export class SshController {
 constructor(runtime,options){this.runtime=runtime;this.transport=new SshWorkspaces(options);this.chooseKey=options?.chooseKey;}
 release(){this.transport.release();}
 async context(pid){
  const r=this.runtime;pid=identifier(pid);const owner=await r.owner();
  const snapshot=await r.api('/api/workspace'),project=snapshot.projects?.find(p=>p.id===pid);
  if(!project||(project.permissions&&!project.permissions.includes('tasks.read')))throw Error('프로젝트 접근 권한을 확인해주세요.');
  owner.settings.ssh??={servers:{},knownHosts:{},locations:{},bindings:{}};
  return {pid,owner,project,data:owner.settings.ssh};
 }
 async call(pid,action,o={}){
  const r=this.runtime,c=await this.context(pid),{owner,project,data}=c;
  const publicServer=s=>({...s,keyPath:undefined,hasKey:!!s.keyPath,connected:!!this.transport.sessions.get(this.transport.key(owner.key,s.id))&&!this.transport.sessions.get(this.transport.key(owner.key,s.id)).closed});
  if(action==='cancel'){if(data.servers[o.serverId])this.transport.disconnect(owner.key,o.serverId);return;}
  if(action==='settings')return {servers:Object.values(data.servers).map(publicServer),locations:data.locations[pid]||[]};
  const lock=`${owner.key}:${pid}`;
  if(r.taskLocks.has(lock))throw Error('다른 작업이 진행 중입니다. 잠시 후 다시 시도해주세요.');
  r.taskLocks.add(lock);
  try{
   await r.assertOwner(owner.key);
   if(action==='saveServer'){
    const id=o.id?identifier(o.id):randomUUID(),previous=data.servers[id];if(o.id&&!previous)throw Error('서버를 다시 선택해주세요.');
    const config=validateServer(o);
    this.transport.disconnect(owner.key,id);
    data.servers[id]={...config,id,...(previous?.keyPath?{keyPath:previous.keyPath}:{})};
    await r.save();return publicServer(data.servers[id]);
   }
   const server=data.servers[identifier(o.serverId)];if(!server)throw Error('원격 서버를 선택해주세요.');
   if(action==='chooseKey'){
    const path=await this.chooseKey?.();await r.assertOwner(owner.key);
    if(path){server.keyPath=path;await r.save();}return publicServer(server);
   }
   if(action==='disconnect'){this.transport.disconnect(owner.key,server.id);return;}
   if(action==='removeServer'){
    this.transport.disconnect(owner.key,server.id);delete data.servers[server.id];
    for(const key of Object.keys(data.locations))data.locations[key]=data.locations[key].filter(l=>l.serverId!==server.id);
    for(const key of Object.keys(data.bindings))if(data.bindings[key].serverId===server.id)delete data.bindings[key];
    await r.save();return;
   }
   if(action==='connect'){
    return await this.transport.connect(owner.key,server,o,data.knownHosts,async trust=>{await r.assertOwner(owner.key);data.knownHosts[trust.address]=trust.fingerprint;await r.save();});
   }
   const session=this.transport.get(owner.key,server.id);
   if(o.connectionId!==session.id)throw Error('원격 연결이 변경되었습니다. 다시 연결해주세요.');
   const request=async(action,root,options={})=>{
    await r.assertOwner(owner.key);
    const result=await this.transport.request(owner.key,server.id,{action,root,options,allowedRepositories:project.repositoryUrls||[]},session.id);
    await r.assertOwner(owner.key);return result;
   };
   if(action==='browse')return request('browse',null,{path:o.path});
   if(action==='link'||action==='clone'){
    if(typeof o.root!=='string'||!o.root.startsWith('/')||o.root.includes('\0'))throw Error('원격 폴더의 절대 경로를 선택해주세요.');
    if(action==='clone'){
     const result=await request('clone',o.root,{repositoryUrl:o.repositoryUrl});
     if(result?.ok===false)throw Error('원격 서버에서 저장소에 접근하지 못했습니다. 서버의 Git 인증·권한과 빈 폴더를 확인해주세요.');
    }
    const state=await request('state',o.root);
    const locations=data.locations[pid]??=[];
    if(!locations.some(l=>l.serverId===server.id&&l.root===state.path))locations.push({serverId:server.id,root:state.path});
    await r.save();return {...state,serverId:server.id,serverName:server.name,connectionId:session.id};
   }
   const location=(data.locations[pid]||[]).find(l=>l.serverId===server.id&&l.root===o.expectedRoot);
   if(!location)throw Error('이 프로젝트에 연결된 원격 폴더를 선택해주세요.');
   const bindingKey=`${pid}:${server.id}:${location.root}:${o.taskId||o.workspaceTaskId||''}`;
   if(action==='prepare'){
    const id=identifier(o.taskId);
    const {tasks}=await r.api(`/api/workspace/projects/${pid}/tasks`),task=tasks.find(t=>t.id===id);
    await r.api(`/api/workspace/projects/${pid}/tasks/${id}/git/context`,{});
    if(!task||!task.assignees.some(a=>a.userId===owner.user.id)||!['todo','in_progress'].includes(task.status)||task.assignees.some(a=>a.completedAt))throw Error('진행 가능한 업무의 담당자만 브랜치를 연결할 수 있습니다.');
    if(task.workBranch&&task.workBranch!==o.branch)throw Error('업무에 연결된 브랜치를 사용해주세요.');
    const prepared=await request('prepare',location.root,{branch:o.branch,baseBranch:o.baseBranch,existing:!!data.bindings[bindingKey]||!!o.existing,repositoryUrl:task.repositoryUrl});
    data.bindings[bindingKey]={...prepared,serverId:server.id,taskId:id};await r.save();
    await request('taskGit',location.root,{action:'push',binding:prepared});
    await r.api(`/api/workspace/projects/${pid}/tasks/${id}`,{expectedVersion:task.version,status:'in_progress',workBranch:prepared.branch,liveBranch:prepared.baseBranch,repositoryUrl:prepared.repositoryUrl},'PATCH');
    return {folder:location.root,binding:prepared};
   }
   if(action==='taskGit'){
    const id=identifier(o.taskId),write=['commit','push','pull','submit','merge','rebase','resolve','continue','abort'].includes(o.action);
    const context=await r.api(`/api/workspace/projects/${pid}/tasks/${id}/git/context`,write?{}:undefined);
    const binding=data.bindings[bindingKey];
    if(!binding||binding.branch!==context.task.workBranch||binding.repositoryUrl!==context.task.repositoryUrl)throw Error('업무와 원격 브랜치 연결을 확인해주세요.');
    const result=await request('taskGit',location.root,{...o,binding});
    if(o.action==='submit')return r.api(`/api/workspace/projects/${pid}/tasks/${id}/git/submit`,{headSha:result.head,expectedRevision:context.task.workRevision});
    return result;
   }
   const permitted=['state','list','read','write','search','diff','commitDetail','fetch','create','rename','trash','replacePreview','replaceApply'];
   if(!permitted.includes(action))throw Error('지원하지 않는 원격 작업입니다.');
   const value=await request(action,location.root,o);
   if(action==='state')return {...value,serverId:server.id,serverName:server.name,connectionId:session.id,bindings:Object.values(data.bindings).filter(b=>b.serverId===server.id&&b.path===location.root&&b.repositoryUrl===value.repositoryUrl&&data.bindings[`${pid}:${server.id}:${location.root}:${b.taskId}`]===b).map(b=>({taskId:b.taskId,branch:b.branch}))};
   return value;
  }finally{r.taskLocks.delete(lock);}
 }
 async terminal(pid,action,o){
  let context;try{context=await this.context(pid);}catch(e){if(this.runtime.terminalOwner)this.transport.disconnect(this.runtime.terminalOwner,o.serverId);throw e;}
  const {owner,data}=context;
  const location=(data.locations[pid]||[]).find(l=>l.serverId===o.serverId&&l.root===o.expectedRoot);
  if(!location)throw Error('원격 작업 폴더를 다시 확인해주세요.');
  if(action==='open')await this.call(pid,'state',o);
  await this.runtime.assertOwner(owner.key);
  return this.transport.terminal(owner.key,o.serverId,pid,location.root,action,o);
 }
}
