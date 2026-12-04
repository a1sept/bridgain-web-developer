import { useEffect, useRef, useState, type ReactNode } from 'react';
import ControlIcon from '../components/ControlIcon';
import ResizeHandle from './ResizeHandle';
export type DevelopmentTool = 'files' | 'search' | 'changes' | 'tasks';
export const toolNames: Record<DevelopmentTool,string> = {files:'파일',search:'검색',changes:'변경',tasks:'업무'};
export function readPanels(key:string):DevelopmentTool[] {
 try {const saved=JSON.parse(localStorage.getItem(key)||'null');if(Array.isArray(saved)&&saved.every(p=>typeof p==='string'&&Object.hasOwn(toolNames,p)))return [...new Set(saved as DevelopmentTool[])].slice(0,2);}catch{}
 return ['files','tasks'];
}
export default function DevelopmentPanels({panels,onChange,collapsed,onCollapsed,width,maxWidth,onWidth,split,onSplit,renderPanel}: {
 panels:DevelopmentTool[];onChange:(panels:DevelopmentTool[])=>void;collapsed:boolean;onCollapsed:(collapsed:boolean)=>void;
 width:number;maxWidth:number;onWidth:(width:number)=>void;split:number;onSplit:(height:number)=>void;renderPanel:(tool:DevelopmentTool)=>ReactNode;
}) {
 const [menu,setMenu]=useState(false),[placement,setPlacement]=useState(1),[height,setHeight]=useState(600);
 const host=useRef<HTMLDivElement>(null),menuHost=useRef<HTMLDivElement>(null),addButton=useRef<HTMLButtonElement>(null),positionInput=useRef<HTMLSelectElement>(null);
 const expanded=!collapsed&&panels.length>0;
 useEffect(()=>{if(!host.current)return;const observer=new ResizeObserver(entries=>setHeight(entries[0].contentRect.height));observer.observe(host.current);return()=>observer.disconnect();},[]);
 useEffect(()=>{if(!menu)return;positionInput.current?.focus();const close=(e:PointerEvent)=>{if(!menuHost.current?.contains(e.target as Node))setMenu(false);};document.addEventListener('pointerdown',close);return()=>document.removeEventListener('pointerdown',close);},[menu]);
 const focusAdd=()=>requestAnimationFrame(()=>addButton.current?.focus());
 function add(tool:DevelopmentTool){const next=panels.filter(p=>p!==tool);if(next.length===2)next.splice(placement,1);next.splice(Math.min(placement,next.length),0,tool);onChange(next);onCollapsed(false);setMenu(false);focusAdd();}
 const maxSplit=Math.max(140,height-146),actualSplit=Math.max(140,Math.min(maxSplit,split));
 return <aside className={`dev-dock${expanded?'':' dev-dock-collapsed'}`} aria-label="작업 패널">
 {expanded&&<ResizeHandle axis="x" reverse value={width} min={240} max={maxWidth} label="오른쪽 작업 패널 너비 조절" onChange={onWidth} onReset={()=>onWidth(300)}/>}
 <div className="dev-dock-heading"><strong>작업 패널</strong>{panels.length>0&&<button type="button" aria-label={expanded?'작업 패널 접기':'작업 패널 펼치기'} aria-expanded={expanded} onClick={()=>onCollapsed(expanded)}><ControlIcon name="chevron"/></button>}
 <div className="dev-panel-menu-host" ref={menuHost} onKeyDown={e=>{if(e.key==='Escape'&&menu){e.preventDefault();setMenu(false);focusAdd();}}}>
 <button type="button" ref={addButton} aria-label="작업 패널 추가" title="작업 패널 추가" aria-expanded={menu} onClick={()=>setMenu(v=>!v)}><ControlIcon name="plus"/></button>
 {menu&&<div className="dev-panel-menu"><label>배치 위치<select ref={positionInput} value={placement} onChange={e=>setPlacement(Number(e.target.value))}><option value={0}>{panels[0]?`위 패널 변경 · ${toolNames[panels[0]]}`:'위에 열기'}</option><option value={1}>{panels[1]?`아래 패널 변경 · ${toolNames[panels[1]]}`:'아래에 열기'}</option></select></label>{(Object.keys(toolNames) as DevelopmentTool[]).map(tool=><button type="button" key={tool} onClick={()=>add(tool)}>{toolNames[tool]}{panels.includes(tool)&&<small>열려 있음 · 이동</small>}</button>)}</div>}
 </div></div>
 <div ref={host} className="dev-dock-panes" hidden={!expanded}>{panels.map((tool,index)=><section className="dev-dock-pane" key={tool} aria-label={`${toolNames[tool]} 패널`} style={index===0&&panels.length>1?{flex:`0 0 ${actualSplit}px`}:undefined}>
 {index>0&&<ResizeHandle axis="y" value={actualSplit} min={140} max={maxSplit} label="작업 패널 상하 크기 조절" onChange={onSplit} onReset={()=>onSplit(Math.round(height/2))}/>}
 <div className="dev-dock-pane-heading"><strong>{toolNames[tool]}</strong>{panels.length>1&&<button type="button" aria-label={`${toolNames[tool]} ${index?'위로':'아래로'} 이동`} onClick={()=>{onChange([...panels].reverse());}}><span className={index?'dev-move-up':'dev-move-down'}><ControlIcon name="back"/></span></button>}<button type="button" aria-label={`${toolNames[tool]} 패널 닫기`} onClick={()=>{onChange(panels.filter(p=>p!==tool));focusAdd();}}><ControlIcon name="close"/></button></div>
 <div className="dev-dock-pane-content">{renderPanel(tool)}</div></section>)}</div>
 </aside>;
}
