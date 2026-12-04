/** Compact control glyphs. Size the clickable button independently. */
export default function ControlIcon({ name, size = 14 }: {
  name: "close" | "chevron" | "plus" | "add" | "folder" | "check" | "arrow" | "back" | "more" | "refresh" | "settings" | "monitor" | "server" | "download";
  size?: 12 | 14 | 16;
}) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" style={{ display: "block", flexShrink: 0 }}>
    {name === "download" && <><path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/></>}
    {name === "monitor" && <><rect x="3" y="3" width="18" height="13" rx="2"/><path d="M12 16v5M8 21h8"/></>}
    {name === "server" && <><rect x="3" y="3" width="18" height="7" rx="2"/><rect x="3" y="14" width="18" height="7" rx="2"/><path d="M7 6.5h.01M7 17.5h.01M11 6.5h6M11 17.5h6"/></>}
    {name === "settings" && <><path d="m9.5 3-.6 2.4-1.8 1-2.4-.6-2.5 4.4 1.8 1.8v2l-1.8 1.8 2.5 4.4 2.4-.6 1.8 1 .6 2.4h5l.6-2.4 1.8-1 2.4.6 2.5-4.4-1.8-1.8v-2l1.8-1.8-2.5-4.4-2.4.6-1.8-1L14.5 3Z" /><circle cx="12" cy="13" r="3" /></>}
    {name === "more" && <><circle cx="5" cy="12" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="19" cy="12" r="1" /></>}
    {name === "close" && <path d="m6 6 12 12M18 6 6 18" />}
    {name === "chevron" && <path d="m7 10 5 5 5-5" />}
    {name === "plus" && <><circle cx="12" cy="12" r="9" /><path d="M8 12h8M12 8v8" /></>}
    {name === "add" && <path d="M5 12h14M12 5v14" />}
    {name === "folder" && <path d="M3 7V5a2 2 0 0 1 2-2h5l3 3h6a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Zm0 2h18" />}
    {name === "check" && <path d="m5 12 4 4L19 6" />}
    {name === "arrow" && <path d="M7 17 17 7M7 7h10v10" />}
    {name === "back" && <path d="m10 5-7 7 7 7M3 12h18" />}
    {name === "refresh" && <path d="M20 7v5h-5M20 12a8 8 0 1 0-2.3 5.7M20 12a8 8 0 0 0-2.3-5.7" />}
  </svg>;
}
