import { useEffect, useId, useRef, useState } from 'react';
import ControlIcon from '../components/ControlIcon';

/** Kept inside the native connection dialog so its options remain interactive. */
export default function ProjectPicker({ projects, value, disabled, onChange, label = '프로젝트', placement = 'below', icon = 'folder' }: {
  projects: { id: string; name: string; description?: string }[];
  label?: string;
  icon?: 'folder' | 'server';
  placement?: 'above' | 'below';
  value: string;
  disabled?: boolean;
  onChange: (id: string) => void;
}) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const options = projects.filter(p => `${p.name} ${p.description || ''}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const activeIndex = Math.min(active, options.length - 1);
  function close() { setOpen(false); trigger.current?.focus(); }
  function choose(next: string) { close(); if (next !== value) onChange(next); }
  useEffect(() => {
    if (!open) return;
    search.current?.focus();
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);
  useEffect(() => { if (disabled) setOpen(false); }, [disabled]);
  useEffect(() => { if (open) document.getElementById(`${id}-${activeIndex}`)?.scrollIntoView({ block: 'nearest' }); }, [activeIndex, open, id]);
  return <div className="dev-project-picker" ref={root}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}
    onKeyDown={event => { if (open && event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); } }}>
    <button ref={trigger} type="button" className="dev-project-picker-trigger" disabled={disabled}
      aria-label={`${label}: ${projects.find(p => p.id === value)?.name || `${label} 선택`}`}
      aria-expanded={open} aria-haspopup="dialog" aria-controls={open ? id : undefined}
      onClick={() => { setQuery(''); setActive(0); setOpen(!open); }}
      onKeyDown={event => { if (event.key === 'ArrowDown') { event.preventDefault(); setQuery(''); setActive(0); setOpen(true); } }}>
      <ControlIcon name={icon} size={16}/><span>{projects.find(p => p.id === value)?.name || `${label} 선택`}</span><ControlIcon name="chevron" size={14}/>
    </button>
    {open && <div id={id} className={`dev-project-picker-popover${placement === 'above' ? ' opens-above' : ''}`} role="dialog" aria-label={`${label} 선택`}>
      <input ref={search} type="search" role="combobox" aria-label={`${label} 검색`} placeholder={`${label} 이름 또는 주소 검색…`}
        aria-expanded="true" aria-autocomplete="list" aria-controls={`${id}-list`}
        aria-activedescendant={activeIndex >= 0 ? `${id}-${activeIndex}` : undefined}
        value={query} onChange={event => { setQuery(event.target.value); setActive(0); }}
        onKeyDown={event => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            setActive(Math.max(0, Math.min(options.length - 1, activeIndex + (event.key === 'ArrowDown' ? 1 : -1))));
          }
          if (event.key === 'Enter') { event.preventDefault(); if (options[activeIndex]) choose(options[activeIndex].id); }
        }}/>
      <div id={`${id}-list`} role="listbox" aria-label={label} className="dev-project-picker-options">
        {options.map((p, index) => <div key={p.id} id={`${id}-${index}`} role="option" aria-selected={p.id === value}
          className={`dev-project-picker-option${activeIndex === index ? ' is-active' : ''}`}
          onPointerMove={() => setActive(index)} onMouseDown={event => event.preventDefault()} onClick={() => choose(p.id)}>
          <ControlIcon name={icon} size={14}/><span>{p.name}{p.description && <small>{p.description}</small>}</span>{p.id === value && <ControlIcon name="check" size={14}/>} 
        </div>)}
      </div>
      {!options.length && <p role="status">{query ? `일치하는 ${label}가 없어요.` : `선택할 ${label}가 없어요.`}</p>}
    </div>}
  </div>;
}
