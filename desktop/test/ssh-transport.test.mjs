import test from 'node:test';
import assert from 'node:assert/strict';
import ssh2 from 'ssh2';
const {Server}=ssh2;
import { generateKeyPairSync } from 'node:crypto';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {promisify} from 'node:util';
import {createServer} from 'node:net';
import { spawn,execFile } from 'node:child_process';
import { SshWorkspaces } from '../ssh-workspace.mjs';
const key=generateKeyPairSync('rsa',{modulusLength:2048,privateKeyEncoding:{type:'pkcs1',format:'pem'},publicKeyEncoding:{type:'pkcs1',format:'pem'}}).privateKey;
async function fixture(t){
 let dropReply=false;const clients=new Set(),children=new Set();
 const server=new Server({hostKeys:[key]},client=>{
  clients.add(client);client.on('error',()=>{});client.on('close',()=>clients.delete(client));
  client.on('authentication',ctx=>ctx.method==='password'&&ctx.username==='test'&&ctx.password==='test-password'?ctx.accept():ctx.reject());
  client.on('ready',()=>client.on('session',accept=>{const session=accept();session.on('pty',accept=>accept());session.on('exec',(accept,reject,info)=>{
   const drop=dropReply;dropReply=false;const channel=accept(),child=spawn('/bin/sh',['-c',info.command],{stdio:['pipe','pipe','pipe']});children.add(child);
   channel.pipe(child.stdin);child.stdin.on('error',()=>{});if(drop)child.stdout.once('data',()=>client.end());else child.stdout.pipe(channel,{end:false});child.stderr.pipe(channel.stderr,{end:false});
   child.on('close',code=>{children.delete(child);channel.exit(code||0);channel.end();});channel.on('close',()=>child.kill());
  });}));
 });
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
 t.after(async()=>{for(const c of clients)c.end();for(const c of children)c.kill();await new Promise(r=>{server.close(r);setTimeout(r,1000).unref();});});
 return {id:'test-server',name:'Test',host:'127.0.0.1',port:server.address().port,username:'test',auth:'password',dropNextReply:()=>dropReply=true};
}
test('real SSH protocol: trust pinning, rejected key change, wrong authentication and owner isolation',async t=>{
 const server=await fixture(t),known={},confirmations=[];
 let allow=true;
 const transport=new SshWorkspaces({timeout:2000,confirmHost:async info=>{confirmations.push(info);return allow;}});t.after(()=>transport.release());
 const save=async t=>{known[t.address]=t.fingerprint;};
 await assert.rejects(transport.connect('owner',server,{password:'wrong'},known,save),/실패/);
 assert.equal(Object.keys(known).length,0);
 const first=await transport.connect('owner',server,{password:'test-password'},known,save);
 assert.ok(first.connectionId);assert.equal(Object.keys(known).length,1);
 assert.throws(()=>transport.get('other',server.id),/끊겼/);
 const before=confirmations.length;
 await transport.connect('owner',server,{password:'test-password'},known,save);assert.equal(confirmations.length,before);
 known[`${server.host}:${server.port}`]='SHA256:changed';allow=false;
 await assert.rejects(transport.connect('owner',server,{password:'test-password'},known,save));
 assert.equal(confirmations.at(-1).previous,'SHA256:changed');
});
test('real SSH exec sends helper over stdin and release invalidates sessions',async t=>{
 const server=await fixture(t),transport=new SshWorkspaces({confirmHost:async()=>true});t.after(()=>transport.release());
 const {connectionId}=await transport.connect('owner',server,{password:'test-password'},{},async()=>{});
 const listing=await transport.request('owner',server.id,{action:'browse',options:{path:'/tmp'}},connectionId);
 assert.equal(listing.path,'/tmp');assert.ok(Array.isArray(listing.entries));
 await assert.rejects(transport.request('owner',server.id,{action:'browse'},'old-generation'),/변경/);
 transport.release();assert.throws(()=>transport.get('owner',server.id));
});
test('releasing during a host confirmation cancels pending authentication',async t=>{
 const server=await fixture(t);let confirm,ready;
 const waiting=new Promise(r=>ready=r);
 const transport=new SshWorkspaces({confirmHost:()=>{ready();return new Promise(r=>confirm=r);}});
 const pending=transport.connect('owner',server,{password:'test-password'},{},async()=>{throw Error('must not persist');});
 const rejected=assert.rejects(pending);await waiting;transport.release();confirm(true);await rejected;
 assert.equal(transport.sessions.size,0);
});

test('lost save reply is uncertain, never retried, and the committed file can be checked after reconnect',async t=>{
 const server=await fixture(t),transport=new SshWorkspaces({confirmHost:async()=>true});t.after(()=>transport.release());
 const root=await mkdtemp(join(tmpdir(),'ssh-lost-reply-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const exec=promisify(execFile);await exec('git',['init','-b','work'],{cwd:root});await exec('git',['remote','add','origin','https://github.com/example/project'],{cwd:root});await writeFile(join(root,'file.txt'),'old');
 const secret={password:'test-password'},trust=async()=>{};
 let {connectionId}=await transport.connect('owner',server,secret,{},trust);
 const call=(action,options)=>transport.request('owner',server.id,{root,action,options,allowedRepositories:['https://github.com/example/project']},connectionId);
 const before=await call('read',{path:'file.txt'});server.dropNextReply();
 await assert.rejects(call('write',{...before,content:'committed once'}));
 assert.equal(await readFile(join(root,'file.txt'),'utf8'),'committed once');
 ({connectionId}=await transport.connect('owner',server,secret,{},trust));
 assert.equal((await call('read',{path:'file.txt'})).content,'committed once');
 await assert.rejects(call('write',{...before,content:'stale retry'}),/변경/);
});
test('silent SSH endpoint times out and leaves no connection',async t=>{
 const sockets=new Set(),server=createServer(socket=>{sockets.add(socket);socket.on('close',()=>sockets.delete(socket));});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 t.after(async()=>{for(const s of sockets)s.destroy();await new Promise(r=>server.close(r));});
 const transport=new SshWorkspaces({timeout:100});t.after(()=>transport.release());
 await assert.rejects(transport.connect('owner',{id:'silent',name:'Silent',host:'127.0.0.1',port:server.address().port,username:'test',auth:'password'},{password:'test'}, {},async()=>{}),/초과|실패/);
 assert.equal(transport.sessions.size,0);assert.equal(transport.pending.size,0);
});
