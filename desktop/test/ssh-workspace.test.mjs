import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { validateServer, quote, helperScript } from '../ssh-workspace.mjs';
const exec=promisify(execFile);
test('SSH server configuration rejects shell syntax, malformed ports and secret persistence',()=>{
 assert.throws(()=>validateServer({host:'x; touch /tmp/oops',username:'me',port:22}));
 assert.throws(()=>validateServer({host:'localhost',username:'me',port:0}));
 const s=validateServer({name:'Dev',host:'localhost',username:'me',port:22,auth:'password',password:'secret'});
 assert.equal(s.password,undefined);assert.equal(s.host,'localhost');
 assert.equal(quote("a'b"),"'a'\\''b'");
});
test('remote helper preserves read/write conflict and path boundaries, Git and clone contracts',async t=>{
 const root=await mkdtemp(join(tmpdir(),'bridgain-ssh-'));t.after(()=>rm(root,{recursive:true,force:true}));
 await exec('git',['init','-b','work'],{cwd:root});await exec('git',['remote','add','origin','https://github.com/example/project'],{cwd:root});
 await writeFile(join(root,'hello.txt'),'before');
 async function call(action,options={}){
  const script=await helperScript({root,action,options,allowedRepositories:['https://github.com/example/project']});
  const child=execFile(process.execPath,['--input-type=module'],{maxBuffer:8*1024*1024});
  let out='',err='';child.stderr.on('data',d=>err+=d); child.stdout.on('data',d=>out+=d); child.stdin.end(script);
  await new Promise((resolve,reject)=>{child.on('error',reject);child.on('close',resolve);});
  assert.ok(out,err.slice(-3000));const result=JSON.parse(out);if(!result.ok)throw Error(result.error);return result.value;
 }
 const f=await call('read',{path:'hello.txt'});assert.equal(f.content,'before');
 await call('write',{...f,content:'after'});assert.equal(await readFile(join(root,'hello.txt'),'utf8'),'after');
 await assert.rejects(call('write',{...f,content:'lost'}),/변경/);
 await assert.rejects(call('read',{path:'../outside'}));
 await symlink('/etc/passwd',join(root,'escape'));await assert.rejects(call('read',{path:'escape'}));
 const state=await call('state');assert.equal(state.branch,'work');assert.ok(state.files.some(f=>f.path==='hello.txt'));
 await call('create',{path:'new.txt'});await assert.rejects(call('create',{path:'new.txt'}));
 const renamed=await call('rename',{path:'hello.txt',nextPath:'moved.txt',revision:(await call('read',{path:'hello.txt'})).revision});
 assert.equal(renamed.path,'moved.txt');
 await call('trash',{path:'moved.txt',revision:renamed.revision});
 assert.equal((await call('list')).entries.some(e=>e.name==='moved.txt'),false);
});
