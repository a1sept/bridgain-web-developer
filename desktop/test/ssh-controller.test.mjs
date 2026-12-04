import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {DesktopRuntime} from '../runtime.mjs';
const pid='abcdef01-1234-4321-abcd-123456789012';
async function fixture(t){
 const directory=await mkdtemp(join(tmpdir(),'ssh-controller-'));let id='first',allowed=true;
 const runtime=new DesktopRuntime({directory,api:async path=>path==='/api/auth/me'?{user:{id,accountType:'team'}}:{projects:allowed?[{id:pid,permissions:['tasks.read'],repositoryUrls:['https://github.com/example/project']}]:[]},chooseSshKey:async()=>'/selected/key',emit:()=>{}});
 runtime.origin='http://fixture';await runtime.load();t.after(async()=>{runtime.release();await rm(directory,{recursive:true,force:true});});
 return {runtime,switchUser:()=>id='second',revoke:()=>allowed=false,directory};
}
test('remote settings remain owner-scoped; secrets and renderer-supplied key paths are not persisted',async t=>{
 const {runtime,switchUser,directory}=await fixture(t);
 await assert.rejects(runtime.remoteWorkspace(pid,'saveServer',{id:'__proto__',name:'Bad',host:'localhost',username:'test'}));
 const server=await runtime.remoteWorkspace(pid,'saveServer',{name:'Server',host:'localhost',port:22,username:'test',auth:'password',password:'DO_NOT_SAVE',keyPath:'/untrusted/path'});
 assert.equal(server.keyPath,undefined);
 await runtime.remoteWorkspace(pid,'chooseKey',{serverId:server.id});
 const settings=await readFile(join(directory,'settings.json'),'utf8');assert.ok(!settings.includes('DO_NOT_SAVE'));assert.ok(!settings.includes('/untrusted/path'));assert.ok(settings.includes('/selected/key'));
 assert.equal((await runtime.remoteWorkspace(pid,'settings')).servers.length,1);
 switchUser();assert.equal((await runtime.remoteWorkspace(pid,'settings')).servers.length,0);
 await assert.rejects(runtime.remoteWorkspace(pid,'connect',{serverId:server.id}),/선택/);
});
test('project permission and linked root are checked before remote operations',async t=>{
 const {runtime,revoke}=await fixture(t);
 const server=await runtime.remoteWorkspace(pid,'saveServer',{name:'Server',host:'localhost',username:'test'});
 const owner=await runtime.owner();
 runtime.ssh.transport.sessions.set(`${owner.key}:${server.id}`,{id:'connection',closed:false,client:{destroy(){}},terminals:new Map()});
 await assert.rejects(runtime.developmentSpace(pid,'read',{serverId:server.id,connectionId:'connection',expectedRoot:'/unlinked',path:'secret'}),/연결된/);
 revoke();await assert.rejects(runtime.remoteWorkspace(pid,'settings'),/권한/);
});
test('account changes release remote connections and terminal sessions',async t=>{
 const {runtime,switchUser}=await fixture(t);await runtime.owner();let released=0;runtime.ssh.release=()=>released++;
 switchUser();await runtime.owner();assert.equal(released,1);
});
