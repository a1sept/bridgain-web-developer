import { readFile } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import ssh2 from 'ssh2';
const {Client}=ssh2;

export const quote = value => "'" + String(value).replaceAll("'", "'\\''") + "'";
export function validateServer(value) {
  const {host, username, auth='agent'}=value || {};
  const port=Number(value?.port ?? 22);
  if(typeof host!=='string'||!host||host.length>253||!/^[-a-zA-Z0-9.:[\]]+$/.test(host)||host.startsWith('-'))throw Error('서버 주소를 확인해주세요.');
  if(typeof username!=='string'||!/^[-a-zA-Z0-9_.@]+$/.test(username)||username.length>100||username.startsWith('-'))throw Error('SSH 사용자 이름을 확인해주세요.');
  if(!Number.isInteger(port)||port<1||port>65535)throw Error('포트는 1~65535 사이여야 합니다.');
  if(!['agent','key','password'].includes(auth))throw Error('인증 방식을 확인해주세요.');
  const name=typeof value.name==='string'?value.name.trim():host;
  if(!name||name.length>100)throw Error('서버 이름은 1~100자로 입력해주세요.');
  const nodePath=value.nodePath||'node';
  if(typeof nodePath!=='string'||nodePath.length>4096||/[\0\r\n]/.test(nodePath)||(nodePath!=='node'&&!nodePath.startsWith('/')))throw Error('Node.js 실행 파일의 절대 경로를 입력해주세요.');
  return {name,host,port,username,auth,nodePath};
}
// Ship the exact tested filesystem/Git implementation over stdin. No installation,
// remote listener, credential forwarding, or interpolated user code is involved.
const bundles=new Map();
async function moduleUrl(name) {
  if(bundles.has(name))return bundles.get(name);
  let source=await readFile(new URL(name,import.meta.url),'utf8');
  for(const dependency of new Set([...source.matchAll(/from\s+['"](\.\/[^'"]+\.mjs)['"]/g)].map(m=>m[1]))) {
    source=source.replaceAll(dependency,await moduleUrl(dependency));
  }
  const url='data:text/javascript;base64,'+Buffer.from(source).toString('base64');bundles.set(name,url);return url;
}
export async function helperScript(request) {
  const imports=await Promise.all(['./development-space.mjs','./local-git.mjs','./git-integration.mjs','./task-workspace.mjs','./ssh-files.mjs'].map(moduleUrl));
  return `import * as files from ${JSON.stringify(imports[0])};
import * as repo from ${JSON.stringify(imports[1])};
import * as integration from ${JSON.stringify(imports[2])};
import * as workspace from ${JSON.stringify(imports[3])};
import * as remoteFiles from ${JSON.stringify(imports[4])};
import {realpath,readdir,mkdtemp,rename,mkdir} from 'node:fs/promises';
import {join,dirname,basename} from 'node:path';
import {homedir} from 'node:os';
const req=JSON.parse(Buffer.from(${JSON.stringify(Buffer.from(JSON.stringify(request)).toString('base64'))},'base64').toString());
async function run(){
 if(Number(process.versions.node.split('.')[0])<22)throw Error('원격 서버에 Node.js 22 이상이 필요합니다.');
 const {action,options:o={},allowedRepositories:allowed=[]}=req;
 if(action==='browse'){
  const path=await realpath(o.path||homedir());
  const entries=await readdir(path,{withFileTypes:true});
  return {path,parent:dirname(path),entries:entries.filter(e=>e.isDirectory()&&!e.isSymbolicLink()&&!e.name.startsWith('.')).sort((a,b)=>a.name.localeCompare(b.name)).slice(0,2000).map(e=>({name:e.name,path:join(path,e.name)}))};
 }
 const root=await realpath(req.root);
 if(action==='clone')return repo.cloneRepository(root,o.repositoryUrl,allowed);
 if(action==='prepare')return workspace.prepareTaskWorkspace({...o,folder:root,path:root,allowedRepositories:allowed});
 const binding=await repo.inspectRepository(root,allowed);
 if(o.expectedRoot&&o.expectedRoot!==binding.path)throw Error('작업 폴더가 변경되었습니다. 다시 연결해주세요.');
 const writes=['write','create','rename','trash','replaceApply'];
 if(writes.includes(action)&&o.expectedBranch!==undefined&&o.expectedBranch!==binding.branch)throw Error('작업 브랜치가 변경되었습니다. 편집 내용은 유지됩니다.');
 if(action==='state')return {...binding,...await files.developmentGitState(root,o.count),integration:await integration.integrationState(root),bindings:[],folders:[root],fetchedAt:null};
 if(action==='list')return files.directoryEntries(root,o.path||'');
 if(action==='read')return files.readEditorFile(root,o.path);
 if(action==='write')return remoteFiles.writeRemoteFile(root,o.path,o.content,o.revision);
 if(action==='create')return files.createEditorFile(root,o.path);
 if(action==='rename')return files.renameEditorFile(root,o.path,o.nextPath,o.revision);
 if(action==='trash')return files.trashEditorFile(root,o.path,o.revision,async target=>{
  const trash=join(root,(await repo.git(root,'rev-parse','--git-path','bridgain-trash')).trim());await mkdir(trash,{recursive:true,mode:0o700});
  const entry=await mkdtemp(join(trash,'file-'));await rename(target,join(entry,basename(target)));
 });
 if(action==='search')return files.searchEditorFiles(root,o.query);
 if(action==='replacePreview')return files.previewReplace(root,o.query,o.replacement);
 if(action==='replaceApply')return remoteFiles.replaceRemoteFiles(root,o.query,o.replacement,o.expected);
 if(action==='diff')return repo.fileDiff(binding,o.path);
 if(action==='commitDetail')return repo.commitDetail(binding,o.sha,true);
 if(action==='fetch'){await repo.git(root,'fetch','origin');return null;}
 if(action==='taskGit'){
  const b=o.binding;if(!b||b.path!==root)throw Error('업무 폴더 연결을 확인해주세요.');
  const state=await integration.integrationState(root);
  await repo.verifyBinding(b,allowed,['resolve','continue','abort'].includes(o.action)?state.branch:'');
  if(['merge','rebase','resolve','continue','abort'].includes(o.action))return integration.integrate(b,o.action,o);
  if(state.kind&&['commit','push','pull','submit'].includes(o.action))throw Error('진행 중인 통합을 먼저 완료해주세요.');
  if(o.action==='commit')return repo.commitFiles(b,o.paths,o.message,o.expectedHead);
  if(o.action==='push')return repo.pushBranch(b);
  if(o.action==='pull'){await files.pullFastForward(b,o.expectedHead);return repo.gitState(b);}
  if(o.action==='submit')return repo.submissionState(b);
  if(o.action==='state')return repo.gitState(b);
  throw Error('지원하지 않는 원격 Git 작업입니다.');
 }
 throw Error('지원하지 않는 원격 작업입니다.');
}
try{process.stdout.write(JSON.stringify({ok:true,value:await run()}));}catch(e){
 const safe=e.code?'원격 파일 작업에 실패했습니다. 경로·권한·남은 공간과 작업 결과를 다시 확인해주세요.':e.message;
 process.stdout.write(JSON.stringify({ok:false,error:safe}));process.exitCode=1;
}`;
}

export class SshWorkspaces {
  sessions=new Map(); pending=new Set(); pendingByKey=new Map(); connecting=new Map(); generation=0;
  constructor({confirmHost=async()=>false,clientFactory=()=>new Client(),timeout=60000}={}){Object.assign(this,{confirmHost,clientFactory,timeout});}
  key(owner,id){return `${owner}:${id}`;}
  get(owner,id){const s=this.sessions.get(this.key(owner,id));if(!s||s.closed)throw Error('원격 연결이 끊겼습니다. 서버에 다시 연결해주세요. 편집 내용은 유지됩니다.');return s;}
  async connect(owner,server,secret,knownHosts,saveTrust){
    const tokenKey=this.key(owner,server.id);
    if(this.connecting.has(tokenKey))throw Error('서버 연결이 이미 진행 중입니다.');
    this.disconnect(owner,server.id);
    const token=Symbol();this.connecting.set(tokenKey,token);
    const epoch=this.generation,client=this.clientFactory();client.on('error',()=>{});this.pending.add(client);this.pendingByKey.set(tokenKey,client);
    const config={...validateServer(server),readyTimeout:this.timeout,keepaliveInterval:10000,keepaliveCountMax:3};
    delete config.name;delete config.auth;delete config.nodePath;
    const check=()=>{if(epoch!==this.generation||this.connecting.get(tokenKey)!==token)throw Error('원격 연결이 취소되었습니다.');};
    try{
      if(server.auth==='key'){
        if(!server.keyPath)throw Error('SSH 개인 키 파일을 선택해주세요.');
        config.privateKey=await readFile(server.keyPath);config.passphrase=secret?.passphrase;
      }else if(server.auth==='password'){
        if(typeof secret?.password!=='string'||!secret.password)throw Error('SSH 비밀번호를 입력해주세요.');config.password=secret.password;
      }else {config.agent=process.env.SSH_AUTH_SOCK || (process.platform==='win32'?'pageant':undefined);if(!config.agent)throw Error('SSH agent를 실행하거나 키 파일 인증을 선택해주세요.');}
      check();
      let trust;
      config.hostVerifier=(key,done)=>{
        const fingerprint='SHA256:'+createHash('sha256').update(key).digest('base64').replace(/=+$/,'');
        const address=`${server.host}:${server.port}`,previous=knownHosts[address];
        if(previous===fingerprint){done(epoch===this.generation&&this.connecting.get(tokenKey)===token);return;}
        Promise.resolve(this.confirmHost({host:server.host,port:server.port,fingerprint,previous})).then(accepted=>{
          if(accepted&&epoch===this.generation&&this.connecting.get(tokenKey)===token){trust={address,fingerprint};done(true);}else done(false);
        },()=>done(false));
      };
      await new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>{client.destroy();reject(Error('SSH 연결 시간이 초과되었습니다.'));},this.timeout);
        const finish=fn=>value=>{clearTimeout(timer);fn(value);};
        client.once('ready',finish(resolve));client.once('error',finish(error=>reject(Error('SSH 인증 또는 연결에 실패했습니다. 서버 주소·인증 정보·호스트 키를 확인해주세요.',{cause:error}))));
        client.once('close',finish(()=>reject(Error('SSH 연결이 종료되었습니다.'))));
        try{client.connect(config);}catch{clearTimeout(timer);reject(Error('SSH 키 또는 키 암호를 확인해주세요.'));}
      });
      check();if(trust)await saveTrust(trust);check();
      const session={client,id:randomUUID(),serverId:server.id,nodePath:server.nodePath||'node',closed:false,terminals:new Map(),busy:false};
      client.on('close',()=>{session.closed=true;for(const t of session.terminals.values()){t.exited=true;t.exitCode=null;}});
      this.sessions.set(this.key(owner,server.id),session);return {connectionId:session.id};
    }catch(e){client.destroy();throw e;}finally{this.pending.delete(client);if(this.pendingByKey.get(tokenKey)===client)this.pendingByKey.delete(tokenKey);if(this.connecting.get(tokenKey)===token)this.connecting.delete(tokenKey);}
  }
  async request(owner,id,request,expectedConnection){
    const s=this.get(owner,id);if(expectedConnection&&expectedConnection!==s.id)throw Error('원격 연결이 변경되었습니다. 다시 확인해주세요.');
    if(s.busy)throw Error('다른 원격 작업이 진행 중입니다. 잠시 후 다시 시도해주세요.');s.busy=true;
    try{
      const script=await helperScript(request);
      const output=await this.exec(s,quote(s.nodePath)+' --input-type=module',script);
      if(s.closed||this.get(owner,id)!==s)throw Error('원격 연결이 변경되었습니다. 저장 결과를 다시 확인해주세요.');
      let result;try{result=JSON.parse(output);}catch{throw Error('원격 응답을 확인하지 못했습니다. 서버의 Node.js 22 이상 설치와 셸 설정을 확인해주세요.');}
      if(!result.ok)throw Error(result.error);return result.value;
    }finally{s.busy=false;}
  }
  exec(s,command,input){return new Promise((resolve,reject)=>{
    let output='',bytes=0,stream,settled=false;
    const done=(error)=>{if(settled)return;settled=true;clearTimeout(timer);s.client.removeListener('close',lost);error?reject(error):resolve(output);};
    const lost=()=>done(Error('원격 연결이 끊겼습니다. 저장·Git 작업 결과를 다시 확인해주세요. 자동 재시도하지 않습니다.'));
    const timer=setTimeout(()=>{stream?.close();done(Error('원격 작업 시간이 초과되었습니다. 작업 결과를 다시 확인해주세요.'));},150000);
    s.client.once('close',lost);
    s.client.exec(command,(error,ch)=>{
      if(error){done(Error('원격 작업을 시작하지 못했습니다.'));return;}stream=ch;if(settled){ch.close();return;}
      ch.setEncoding('utf8');ch.on('data',data=>{bytes+=Buffer.byteLength(data);if(bytes>8*1024*1024){ch.close();done(Error('원격 응답 크기가 제한을 초과했습니다.'));}else output+=data.toString();});
      ch.stderr.resume();ch.on('error',lost);ch.on('close',()=>done());ch.end(input);
    });
  });}
  async terminal(owner,id,project,root,action,o){
    const s=this.get(owner,id);if(o.connectionId!==s.id)throw Error('원격 연결이 변경되었습니다. 터미널을 다시 시작해주세요.');
    if(action==='open'){
      const existing=[...s.terminals.values()].find(t=>t.project===project&&t.root===root&&!t.exited);if(existing)return this.snapshot(existing,0);
      if([...this.sessions.values()].reduce((n,s)=>n+s.terminals.size,0)>=4)throw Error('터미널은 최대 4개까지 열 수 있습니다.');
      const t={id:randomUUID(),project,root,buffer:'',offset:0,exited:false,exitCode:null};s.terminals.set(t.id,t);
      try{
        t.channel=await new Promise((resolve,reject)=>s.client.exec(`cd -- ${quote(root)} && exec "\${SHELL:-/bin/sh}" -l`,{pty:{term:'xterm-256color',cols:this.size(o.cols,80,500),rows:this.size(o.rows,24,200)}},(e,ch)=>e?reject(Error('원격 터미널을 시작하지 못했습니다.')):resolve(ch)));
        if(s.closed){t.channel.close();throw Error('원격 연결이 종료되었습니다.');}
        const append=d=>{t.buffer+=d.toString();if(t.buffer.length>262144){const n=t.buffer.length-262144;t.offset+=n;t.buffer=t.buffer.slice(n);}};
        t.channel.setEncoding('utf8');t.channel.stderr.setEncoding('utf8');t.channel.on('data',append);t.channel.stderr.on('data',append);t.channel.on('error',()=>{t.exited=true;});t.channel.on('close',code=>{t.exited=true;t.exitCode=code??null;});
        return this.snapshot(t,0);
      }catch(e){s.terminals.delete(t.id);throw e;}
    }
    const t=s.terminals.get(o.id);if(!t||t.project!==project||t.root!==root)throw Error('터미널 연결을 확인해주세요.');
    if(action==='read')return this.snapshot(t,o.cursor);
    if(action==='close'){t.channel?.close();s.terminals.delete(t.id);return;}
    if(t.exited)throw Error('터미널이 종료되었습니다.');
    if(action==='input'){if(typeof o.data!=='string'||o.data.length>65536)throw Error('터미널 입력이 너무 큽니다.');t.channel.write(o.data);}
    else if(action==='resize')t.channel.setWindow(this.size(o.rows,24,200),this.size(o.cols,80,500),0,0);
    else throw Error('지원하지 않는 터미널 작업입니다.');
  }
  size(value,fallback,max){return Math.max(2,Math.min(max,Math.floor(Number(value)||fallback)));}
  snapshot(t,cursor){const end=t.offset+t.buffer.length,from=Math.max(t.offset,Math.min(end,Number(cursor)||0));return {id:t.id,cwd:t.root,data:t.buffer.slice(from-t.offset),cursor:end,truncated:Number(cursor)<t.offset,exited:t.exited,exitCode:t.exitCode};}
  disconnect(owner,id){const key=this.key(owner,id);this.connecting.delete(key);this.pendingByKey.get(key)?.destroy();this.pendingByKey.delete(key);const s=this.sessions.get(key);if(s){s.closed=true;for(const t of s.terminals.values())t.channel?.close();s.client.destroy();this.sessions.delete(key);}}
  release(){this.generation++;this.connecting.clear();for(const client of this.pending)client.destroy();this.pending.clear();this.pendingByKey.clear();for(const s of this.sessions.values()){s.closed=true;s.client.destroy();}this.sessions.clear();}
}
