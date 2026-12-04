import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm, mkdir, chmod } from 'node:fs/promises';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createServer, connect } from 'node:net';
import { SshWorkspaces } from '../ssh-workspace.mjs';
const exec=promisify(execFile);
// Explicit integration target: CI sets BRIDGAIN_TEST_OPENSSH=1 on a Linux host
// with sshd. The normal cross-platform suite uses an in-process SSH fixture.
test('OpenSSH: key authentication, files, Git, PTY and reconnection', {skip:process.env.BRIDGAIN_TEST_OPENSSH!=='1'}, async t=>{
 const dir=await mkdtemp(join(tmpdir(),'bridgain-openssh-')),root=join(dir,'repo');
 await mkdir(root);
 const bare=join(dir,'origin.git'),bin=join(dir,'bin');await mkdir(bin);await exec('git',['init','--bare',bare]);
 const realGit=(await exec('which',['git'])).stdout.trim();
 // Only GitHub network transport is replaced. Git clone/fetch/push still run
 // against a real temporary bare repository over the real SSH connection.
 const wrapper=`#!${process.execPath}
import {spawnSync} from 'node:child_process';
const real=${JSON.stringify(realGit)},bare=${JSON.stringify(bare)},url='https://github.com/example/project';
let args=process.argv.slice(2),clone=args.includes('clone');
if(clone||args.includes('ls-remote'))args=args.map(a=>a===url?bare:a);
if(args.includes('push')||args.includes('fetch'))args=['-c','url.'+bare+'.insteadOf='+url,...args];
const r=spawnSync(real,args,{stdio:'inherit'});
if(clone&&r.status===0)spawnSync(real,['remote','set-url','origin',url],{stdio:'inherit'});
process.exit(r.status??1);`;
 await writeFile(join(bin,'git'),wrapper);await chmod(join(bin,'git'),0o755);
 const host=join(dir,'host'),key=join(dir,'key');
 await exec('ssh-keygen',['-t','ed25519','-N','','-f',host]);await exec('ssh-keygen',['-t','ed25519','-N','','-f',key]);
 const listener=createServer();await new Promise(r=>listener.listen(0,'127.0.0.1',r));const port=listener.address().port;await new Promise(r=>listener.close(r));
 const config=join(dir,'sshd_config');await writeFile(config,`Port ${port}\nListenAddress 127.0.0.1\nHostKey ${host}\nPidFile ${dir}/pid\nAuthorizedKeysFile ${key}.pub\nStrictModes no\nPasswordAuthentication no\nKbdInteractiveAuthentication no\nUsePAM no\nPrintMotd no\nSetEnv PATH=${bin}:/usr/bin:/bin\nSubsystem sftp internal-sftp\n`);
 const daemon=spawn('/usr/sbin/sshd',['-D','-e','-f',config]);let log='';daemon.stderr.on('data',d=>log+=d);
 const transport=new SshWorkspaces({confirmHost:async()=>true});
 t.after(async()=>{transport.release();daemon.kill();await rm(dir,{recursive:true,force:true});});
 for(let n=0;n<30;n++){if(daemon.exitCode!==null)throw Error(log);const ready=await new Promise(r=>{const s=connect(port,'127.0.0.1');s.once('connect',()=>{s.destroy();r(true);});s.once('error',()=>r(false));});if(ready)break;await new Promise(r=>setTimeout(r,100));}
 await exec('git',['init','-b','work'],{cwd:root});await exec('git',['remote','add','origin','https://github.com/example/project'],{cwd:root});
 await exec('git',['config','user.name','Test'],{cwd:root});await exec('git',['config','user.email','test@example.test'],{cwd:root});
 await writeFile(join(root,'sample.txt'),'hello');
 const server={id:'openssh',name:'Fixture',host:'127.0.0.1',port,username:userInfo().username,auth:'key',keyPath:key,nodePath:process.execPath};
 const known={};const trust=async({address,fingerprint})=>known[address]=fingerprint;
 const {connectionId}=await transport.connect('owner',server,{},known,trust);
 const call=(action,options={})=>transport.request('owner',server.id,{root,action,options,allowedRepositories:['https://github.com/example/project']},connectionId);
 const file=await call('read',{path:'sample.txt'});assert.equal(file.content,'hello');
 await call('write',{...file,content:'remote saved'});await assert.rejects(call('write',{...file,content:'conflict'}));
 await exec('git',['add','sample.txt'],{cwd:root});await exec('git',['commit','-m','initial'],{cwd:root});await writeFile(join(root,'sample.txt'),'commit this');
 const state=await call('state');assert.equal(state.branch,'work');
 await call('taskGit',{action:'commit',binding:{path:root,branch:'work',baseBranch:'main',repositoryUrl:'https://github.com/example/project'},paths:['sample.txt'],message:'SSH commit',expectedHead:state.head});
 assert.equal((await call('state')).files.length,0);
 const binding={path:root,branch:'work',baseBranch:'main',repositoryUrl:'https://github.com/example/project'};
 await call('taskGit',{action:'push',binding});await call('fetch');
 const pushed=await call('state');assert.equal(pushed.ahead,0);assert.equal(pushed.behind,0);
 await call('taskGit',{action:'pull',binding,expectedHead:pushed.head});
 const cloneRoot=join(dir,'clone');await mkdir(cloneRoot);await exec('git',['symbolic-ref','HEAD','refs/heads/work'],{cwd:bare});
 const clone=await transport.request('owner',server.id,{root:cloneRoot,action:'clone',options:{repositoryUrl:'https://github.com/example/project'},allowedRepositories:['https://github.com/example/project']},connectionId);
 assert.equal(clone.branch,'work');
 await assert.rejects(transport.request('owner',server.id,{root:cloneRoot,action:'clone',options:{repositoryUrl:'https://github.com/example/project'},allowedRepositories:['https://github.com/example/project']},connectionId));
 const prepared=await call('prepare',{branch:'feature/ssh',baseBranch:'work',existing:false,repositoryUrl:'https://github.com/example/project'});
 assert.equal(prepared.branch,'feature/ssh');await call('taskGit',{action:'push',binding:prepared});
 assert.equal((await call('state')).branch,'feature/ssh');
 const term=await transport.terminal('owner',server.id,'project',root,'open',{connectionId});
 await transport.terminal('owner',server.id,'project',root,'input',{connectionId,id:term.id,data:"printf 'BRIDGAIN_%s\\n' SSH_OK\n"});
 let output='';for(let n=0;n<40;n++){output=(await transport.terminal('owner',server.id,'project',root,'read',{connectionId,id:term.id,cursor:0})).data;if(output.includes('BRIDGAIN_SSH_OK'))break;await new Promise(r=>setTimeout(r,50));}
 assert.match(output,/BRIDGAIN_SSH_OK/);
 await transport.terminal('owner',server.id,'project',root,'resize',{connectionId,id:term.id,cols:100,rows:30});
 await transport.terminal('owner',server.id,'project',root,'close',{connectionId,id:term.id});
 transport.disconnect('owner',server.id);
 const second=await transport.connect('owner',server,{},known,trust);assert.notEqual(second.connectionId,connectionId);
 await exec('ssh-keygen',['-p','-P','','-N','fixture-passphrase','-f',key]);
 await assert.rejects(transport.connect('owner',server,{passphrase:'wrong'},known,trust));
 await transport.connect('owner',server,{passphrase:'fixture-passphrase'},known,trust);
 // Restore an unencrypted ephemeral key solely for the isolated agent fixture.
 await exec('ssh-keygen',['-p','-P','fixture-passphrase','-N','','-f',key]);
 const agent=(await exec('ssh-agent',['-s'])).stdout;
 const socket=/SSH_AUTH_SOCK=([^;]+)/.exec(agent)[1],agentPid=/SSH_AGENT_PID=(\d+)/.exec(agent)[1];
 const previous=process.env.SSH_AUTH_SOCK;
 try{
  process.env.SSH_AUTH_SOCK=socket;
  await exec('ssh-add',[key],{env:{...process.env,SSH_AUTH_SOCK:socket}});
  await transport.connect('owner',{...server,auth:'agent'}, {},known,trust);
 }finally{
  if(previous===undefined)delete process.env.SSH_AUTH_SOCK;else process.env.SSH_AUTH_SOCK=previous;
  await exec('ssh-agent',['-k'],{env:{...process.env,SSH_AUTH_SOCK:socket,SSH_AGENT_PID:agentPid}});
 }
});
