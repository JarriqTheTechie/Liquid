import {useEffect,useRef,useState} from "react";
import {errorText,invoke} from "./data";

export interface CheckRow {
  name:string;
  passed:boolean;
  warning?:boolean;
  detail?:string;
  open?:()=>void;
}

export function useWindowsExport(project:string|undefined,save:()=>Promise<void>,
  action:(name:string,job:()=>Promise<void>)=>Promise<void>,notify:(message:string)=>void) {
  const [last,setLast]=useState<{project:string;launcher:string}>();
  const [exporting,setExporting]=useState(false);
  return {
    exporting,
    cancelExport:async()=>{
      try{if(await invoke<boolean>("cancelExport"))notify("Cancelling export…");}
      catch(error){notify(errorText(error));}
    },
    launcher:last?.project===project ? last?.launcher : undefined,
    exportGame:()=>action("Exporting Windows game",async()=>{
      if(!project)return;
      await save();
      setExporting(true);
      try{
        const launcher=await invoke<string|null>("exportProject");
        if(launcher){setLast({project,launcher});notify("Game exported to "+launcher);}
      }finally{setExporting(false);}
    }),
    openFolder:()=>action("Opening export folder",()=>invoke<void>("openExportFolder")),
  };
}

export function DraftChecks({run,revision,description,request,publish,disabled}:{run:()=>Promise<CheckRow[]>;revision:string;
  description:string;request:number;publish:ReturnType<typeof useWindowsExport>;disabled:boolean}) {
  const [report,setReport]=useState<{revision:string;rows:CheckRow[]}|null>(null);
  const [running,setRunning]=useState(false);
  const seen=useRef(0);
  const heading=useRef<HTMLHeadingElement>(null);
  async function check(){
    setRunning(true);
    try{setReport({revision,rows:await run()});}
    catch(error){setReport({revision,rows:[{name:"Draft check",passed:false,detail:errorText(error)}]});}
    finally{setRunning(false);}
  }
  useEffect(()=>{
    if(request===seen.current)return;
    seen.current=request;
    if(!request)return;
    heading.current?.focus();
    if(!running)void check();
  },[request]);
  const failures=report?.rows.filter(row=>!row.passed&&!row.warning)??[];
  const warnings=report?.rows.filter(row=>row.warning)??[];
  const passed=report?.rows.filter(row=>row.passed)??[];
  const stale=report && revision!==report.revision;
  return <div className="draft-checks">
    <div className="draft-check-head"><div><h3 ref={heading} tabIndex={-1}>Check &amp; Export</h3><p>{description}</p></div>
      <button disabled={running||disabled} onClick={()=>void check()}>{running?"Checking…":"Run checks"}</button></div>
    {report && <><p role="status">{stale?"Draft changed since these checks. ": ""}{failures.length||warnings.length?
      [failures.length&&failures.length+" failed",warnings.length&&warnings.length+(warnings.length===1?" warning":" warnings"),passed.length+" passed"].filter(Boolean).join(" · "):
      "All "+passed.length+" checks passed"}</p>
      {[...failures,...warnings].map((row,i)=><div key={i} className="draft-check-failure"><strong>{row.warning?"Warning · ":""}{row.name}</strong>{row.detail&&<p>{row.detail}</p>}
        {row.open&&<button aria-label={"Open "+row.name} disabled={!!stale} onClick={row.open}>Open</button>}</div>)}
      {passed.length>0 && <details><summary>Passed checks ({passed.length})</summary>{passed.map((row,i)=><p key={i}>{row.name}{row.detail?" · "+row.detail:""}</p>)}</details>}
      <button disabled={disabled||running||!!stale} onClick={publish.exportGame}>
        {failures.length?"Export with failed checks":"Export Windows game"}</button>
    </>}
    {publish.exporting && window.studio?.nativeHost==="tauri" && <button onClick={publish.cancelExport}>Cancel export</button>}
    {publish.launcher && <div><small>{publish.launcher}</small> <button disabled={disabled} onClick={publish.openFolder}>Open exported folder</button></div>}
  </div>;
}
