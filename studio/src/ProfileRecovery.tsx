import {useEffect, useRef, useState, type ReactNode} from "react";
import {invoke,errorText} from "./data";

const migrationKey = "studio.tauri.legacy-import.v1";
export function ProfileRecovery({children}: {children:ReactNode}) {
  const [entries,setEntries] = useState<Record<string,string>>({});
  const [error,setError] = useState("");
  const [ready,setReady] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const [attempt,setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    if (window.studio?.nativeHost !== "tauri" || localStorage.getItem(migrationKey)) {
      setReady(true); return;
    }
    invoke<Record<string,string>>("recoverBrowserStorage").then(rows => {
      if (!live) return;
      const items=Object.fromEntries(Object.entries(rows).filter(([key])=>localStorage.getItem(key)===null));
      if (!Object.keys(items).length) {localStorage.setItem(migrationKey,"done");setReady(true);}
      else setEntries(items);
    }).catch(e => {if(live)setError(errorText(e));});
    return ()=>{live=false;};
  }, [attempt]);
  useEffect(()=>{if(!ready && (error || Object.keys(entries).length))dialog.current?.showModal();},[entries,error,ready]);
  function finish(importEntries:boolean) {
    try {
      if(importEntries)for(const [key,value] of Object.entries(entries))
        if(localStorage.getItem(key)===null)localStorage.setItem(key,value);
      localStorage.setItem(migrationKey,"done");setReady(true);
    } catch(e) {setError(errorText(e));}
  }
  if (ready) return children;
  const keys=Object.keys(entries);
  return <dialog ref={dialog} className="appearance-dialog" aria-label="Import previous Studio profile"
    onCancel={e=>{e.preventDefault();setReady(true);}}>
    <h2>Import previous Studio profile</h2>
    {error && <p role="alert">{error}</p>}
    {!!keys.length && <><p>Bring these drafts, libraries and preferences into this editor. You can review drafts before saving a project.</p>
      <ul style={{maxHeight:"35vh",overflow:"auto"}}>{keys.map(key=><li key={key}>{key}</li>)}</ul></>}
    <footer><button onClick={()=>setReady(true)}>Later</button>
      {!!keys.length && <button onClick={()=>finish(true)}>Import {keys.length} items</button>}
      {error && <button onClick={()=>{setError("");setAttempt(n=>n+1);}}>Retry</button>}</footer>
  </dialog>;
}
