import {useEffect,useState} from 'react';
import type {DevelopmentState} from '../desktop';
import ProjectPicker from './ProjectPicker';
import './remote-connection.css';
type Server={id:string;name:string;host:string;port:number;username:string;auth:'key'|'agent'|'password';nodePath?:string;hasKey?:boolean;connected?:boolean};
type Listing={path:string;parent:string;entries:{name:string;path:string}[]};
const initial={name:'',host:'',port:22,username:'',nodePath:'node',auth:'key' as Server['auth']};
export default function RemoteConnection({projectId,repositories,onAttached,canSwitch,selectedServerId,onBusyChange}: {projectId:string;repositories:string[];onAttached:(state:DevelopmentState)=>void;canSwitch:(serverId?:string,root?:string)=>boolean;selectedServerId?:string;onBusyChange:(busy:boolean)=>void}){
 const bridge=window.bridgainDesktop;
 const [servers,setServers]=useState<Server[]>([]),[selected,setSelected]=useState(''),[adding,setAdding]=useState(false),[editingId,setEditingId]=useState(''),[form,setForm]=useState(initial);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[connectionId,setConnectionId]=useState('');
 const [password,setPassword]=useState(''),[passphrase,setPassphrase]=useState('');
 const [listing,setListing]=useState<Listing>(),[path,setPath]=useState(''),[method,setMethod]=useState<'existing'|'clone'>('existing'),[repository,setRepository]=useState(repositories[0]||'');
 const [locations,setLocations]=useState<{serverId:string;root:string}[]>([]);
 const server=servers.find(s=>s.id===selected);
 const call=(action:string,options:Record<string,unknown>={})=>{if(!bridge?.remoteWorkspace)throw Error('정식 데스크톱 앱을 업데이트해주세요.');return bridge.remoteWorkspace(projectId,action,{serverId:selected,connectionId,...options});};
 async function run(fn:()=>Promise<void>){if(busy)return;setBusy(true);onBusyChange(true);setError('');try{await fn();}catch(e){setError((e as Error).message);}finally{setBusy(false);onBusyChange(false);}}
 async function load(){const data=await call('settings');setServers(data.servers);setLocations(data.locations);return data;}
 useEffect(()=>{if(!bridge?.remoteWorkspace){setError('원격 연결은 최신 정식 데스크톱 앱에서 사용할 수 있습니다.');return;}let cancelled=false;void call('settings').then(data=>{if(cancelled)return;setServers(data.servers);setLocations(data.locations);setSelected(selectedServerId||data.servers[0]?.id||'');setAdding(!data.servers.length);}).catch(e=>{if(!cancelled)setError(e.message);});return()=>{cancelled=true;};},[projectId]);
 function select(id:string){setSelected(id);setConnectionId('');setListing(undefined);setPassword('');setPassphrase('');setError('');}
 async function browse(next:string,connection=connectionId){const data=await call('browse',{path:next,connectionId:connection});setListing(data);setPath(data.path);}
 return <div className="dev-ssh" aria-busy={busy}>
  <div className="dev-ssh-heading"><h3>서버</h3><button type="button" disabled={busy} onClick={()=>{setEditingId('');setForm(initial);setAdding(v=>!v);}}>{adding?'입력 닫기':'서버 추가'}</button></div>
  {server&&!connectionId&&!adding&&<button type="button" disabled={busy} onClick={()=>{setEditingId(server.id);setForm({...initial,...server,nodePath:server.nodePath||'node'});setAdding(true);}}>서버 설정 수정</button>}
  {!!servers.length&&<ProjectPicker icon="server" label="서버" projects={servers.map(s=>({id:s.id,name:s.name,description:`${s.username}@${s.host}:${s.port}`}))} value={selected} disabled={busy} onChange={select}/>}
  {adding&&<fieldset className="dev-ssh-form" disabled={busy}><legend>서버 추가</legend>
   <label>이름<input value={form.name} onChange={e=>setForm({...form,name:e.target.value})} maxLength={100} placeholder="개발 서버"/></label>
   <div className="dev-ssh-pair"><label>서버 주소<input value={form.host} onChange={e=>setForm({...form,host:e.target.value})} autoCapitalize="none" spellCheck={false} placeholder="dev.example.com"/></label><label>포트<input type="number" min={1} max={65535} value={form.port} onChange={e=>setForm({...form,port:Number(e.target.value)})}/></label></div>
   <label>SSH 사용자<input value={form.username} onChange={e=>setForm({...form,username:e.target.value})} autoComplete="username" autoCapitalize="none" spellCheck={false}/></label>
   <fieldset className="dev-ssh-auth"><legend>인증 방식</legend>{(['key','agent','password'] as const).map(auth=><label key={auth}><input type="radio" name="ssh-auth" checked={form.auth===auth} onChange={()=>setForm({...form,auth})}/>{auth==='key'?'키 파일':auth==='agent'?'SSH agent':'비밀번호'}</label>)}</fieldset>
   <details><summary>고급 설정</summary><label>Node.js 실행 파일<input value={form.nodePath} onChange={e=>setForm({...form,nodePath:e.target.value})} placeholder="node 또는 /usr/local/bin/node"/></label><p className="dev-connection-help">SSH 환경에서 node를 찾지 못하면 절대 경로를 입력하세요.</p></details>
   <button type="button" disabled={!bridge?.remoteWorkspace||!form.name||!form.host||!form.username} onClick={()=>void run(async()=>{const saved=await call('saveServer',{...form,...(editingId?{id:editingId}:{})});await load();select(saved.id);setAdding(false);setForm(initial);})}>서버 저장</button>
  </fieldset>}
  {server&&!connectionId&&<div className="dev-ssh-authentication">
   {server.auth==='key'&&<><button type="button" disabled={busy} onClick={()=>void run(async()=>{await call('chooseKey');await load();})}>{server.hasKey?'다른 키 파일 선택':'개인 키 파일 선택'}</button><small>{server.hasKey?'키 파일 선택됨':'이 PC에 있는 SSH 개인 키를 선택하세요.'}</small><label>키 암호 <span>(설정한 경우)</span><input disabled={busy} type="password" autoComplete="off" value={passphrase} onChange={e=>setPassphrase(e.target.value)}/></label></>}
   {server.auth==='password'&&<label>SSH 비밀번호<input disabled={busy} type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)}/></label>}
   {server.auth==='agent'&&<p className="dev-connection-help">이 PC의 SSH agent에 등록된 키로 인증합니다.</p>}
   <div className="dev-ssh-actions"><button type="button" className="dev-primary" disabled={busy||!bridge?.remoteWorkspace||(server.auth==='key'&&!server.hasKey)||(server.auth==='password'&&!password)} onClick={()=>void run(async()=>{
    if(!canSwitch(selected))return;
    try{const result=await call('connect',{password,passphrase});setConnectionId(result.connectionId);await browse(locations.find(l=>l.serverId===selected)?.root||'',result.connectionId);}finally{setPassword('');setPassphrase('');}
   })}>{busy?'연결 확인 중…':'서버 연결'}</button><button type="button" disabled={busy} onClick={()=>void run(async()=>{if(!window.confirm('이 서버의 연결 설정을 삭제할까요? 원격 파일은 유지됩니다.'))return;await call('removeServer');const data=await load();select(data.servers[0]?.id||'');})}>설정 삭제</button></div>
  </div>}
  {connectionId&&<>
   <div className="dev-ssh-heading"><p role="status">{server?.name} · 연결됨</p><button type="button" disabled={busy} onClick={()=>void run(async()=>{await call('disconnect');setConnectionId('');setListing(undefined);})}>연결 끊기</button></div>
   <fieldset className="dev-ssh-auth" disabled={busy}><legend>소스 폴더 연결 방법</legend>{(['existing','clone'] as const).map(m=><label key={m}><input type="radio" name="ssh-method" checked={method===m} onChange={()=>setMethod(m)}/>{m==='existing'?'기존 폴더 연결':'프로젝트 저장소 복제'}</label>)}</fieldset>
   {method==='clone'&&<><ProjectPicker label="저장소" projects={repositories.map(id=>({id,name:id.replace('https://github.com/','')}))} value={repository} disabled={busy} onChange={setRepository}/><p className="dev-connection-help">빈 원격 폴더를 선택하세요. 비공개 저장소는 원격 서버의 Git 인증이 필요합니다.</p></>}
   <label htmlFor="ssh-folder-path">원격 폴더 경로</label><div className="dev-ssh-path"><input disabled={busy} id="ssh-folder-path" value={path} onChange={e=>setPath(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();void run(()=>browse(path));}}} spellCheck={false}/><button type="button" disabled={busy} onClick={()=>void run(()=>browse(path))}>열기</button></div>
   {listing&&<div className="dev-ssh-folders" aria-label="원격 폴더"><button type="button" disabled={busy||listing.parent===listing.path} onClick={()=>void run(()=>browse(listing.parent))}>상위 폴더</button>{listing.entries.map(e=><button type="button" key={e.path} disabled={busy} onClick={()=>void run(()=>browse(e.path))}>{e.name}</button>)}{!listing.entries.length&&<p>하위 폴더가 없습니다.</p>}</div>}
   <button type="button" className="dev-primary" disabled={busy||!listing||(method==='clone'&&!repository)} onClick={()=>void run(async()=>{if(!canSwitch(selected,listing?.path))return;const state=await call(method==='clone'?'clone':'link',{root:listing!.path,repositoryUrl:repository});onAttached(state);})}>{busy?'처리 중…':method==='clone'?'이 폴더에 복제하고 연결':'이 폴더 연결'}</button>
  </>}
  {busy&&!connectionId&&<button type="button" onClick={()=>void call('cancel').catch(e=>setError(e.message))}>연결 취소</button>}
  {error&&<p className="dev-connection-error" role="alert">{error}</p>}
  <p className="dev-connection-help">Linux 서버의 SSH·Node.js 22 이상·Git이 필요합니다. 비밀번호와 키 암호는 저장하지 않습니다.</p>
 </div>;
}
