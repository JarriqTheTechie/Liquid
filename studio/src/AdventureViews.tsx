import {useEffect,useRef,useState} from "react";
import {Icon} from "./Icon";
import {AdventureHUD} from "./AdventureHUD";
import {DraftChecks,type CheckRow,type useWindowsExport} from "./DraftChecks";
import {TaskDisclosure} from "./TaskDisclosure";
import {errorText,invoke,loadImage,type ArtState,type Project} from "./data";
import {drawCampaignBranch} from "./adventureBranches";
import {Num} from "./Num";
import {byId,composeInstance,eventTitle,fieldLabel,label,num,object,options,recordName,records,sectionTitle,str,titleOf,type Edit,type RecordData,type Value} from "./adventureData";

const money=(v:number)=>"$"+v.toLocaleString("en-US");
const columns:Record<string,string[]>={holdings:["value","seconds","stage"],items:["kind","price"],vehicles:["price","speed","capacity"],
  missions:["stage","kind","objective"],contacts:["instance"],encounters:["kind","duration","damage"],endings:["text"],rules:["event","enabled"]};
function cell(key:string,v:Value|undefined){
  if(v===undefined||v===null||v==="")return "—";
  if(key==="event"&&typeof v==="string")return eventTitle(v);
  if(typeof v==="number" && ["value","price","reward"].includes(key))return money(v);
  if(typeof v==="number" && key==="seconds")return Math.floor(v/60)+"m "+Math.round(v%60)+"s";
  if(typeof v==="boolean")return v?"On":"Off";
  return typeof v==="object"?(Array.isArray(v)?String(v.length):"Configured"):String(v);
}
export function AdventureTable({data,section,id,select,create,search,setSearch}:{data:RecordData;section:string;id:string;select:(id:string)=>void;create:(event?:string)=>void;search:string;setSearch:(value:string)=>void}){
  const [newEvent,setNewEvent]=useState<string|null>(null);
  const [showIds,setShowIds]=useState(false);
  useEffect(()=>setNewEvent(null),[section]);
  const rows=records(data,section);
  const fields=(columns[section]||Object.keys(rows[0]||{}).filter(k=>!["id","name","title"].includes(k))).slice(0,3);
  const items=rows.filter(r=>[titleOf(r),str(r.id),str(r.kind)].join(" ").toLowerCase().includes(search.toLowerCase()));
  return <div className="adv-sheet"><div className="adv-sheet-head"><div><h2>{sectionTitle(section)}</h2>
    {section==="holdings"?<p>{money(rows.reduce((n,r)=>n+num(r.value),0))} total portfolio</p>:<p>{rows.length} {rows.length===1?"entry":"entries"}</p>}</div>
    <button onClick={()=>section==="rules"?setNewEvent(""):create()}><Icon name="plus" size={14}/>Add {recordName(section)}</button></div>
    {section==="rules"&&newEvent!==null&&<form className="rule-toolbar" onSubmit={e=>{
      e.preventDefault();if(newEvent){create(newEvent);setNewEvent(null);}
    }}>
      <label className="adv-field">When<select autoFocus value={newEvent} onChange={e=>setNewEvent(e.target.value)}>
        <option value="">Choose an event…</option>
        {options["rules.event"].map(event=><option key={event} value={event} title={event}>{eventTitle(event)}</option>)}
      </select></label>
      <button type="button" onClick={()=>setNewEvent(null)}>Cancel</button>
      <button type="submit" className="primary" disabled={!newEvent}>Create rule</button>
    </form>}
    <label className="adv-search"><Icon name="search"/><input aria-label="Search records" placeholder={"Find "+sectionTitle(section).toLowerCase()+"…"} value={search}
      onChange={e=>setSearch(e.target.value)}/></label>
    <div className="adv-table-scroll"><table className="adv-record-table"><thead><tr><th>Name{" "}
      <button className="adv-minor" aria-label="Show record IDs" title={showIds?"Hide record IDs":"Show record IDs"} aria-pressed={showIds}
        onClick={()=>setShowIds(!showIds)}>IDs</button></th>{fields.map(k=><th key={k}>{fieldLabel(section,k)}</th>)}</tr></thead>
      <tbody>{items.map(r=><tr key={str(r.id)} className={r.id===id?"selected":""} onClick={()=>select(str(r.id))}>
        <td><button onClick={e=>{e.stopPropagation();select(str(r.id));}} aria-pressed={r.id===id} title={str(r.id)}>{titleOf(r)}</button>{showIds&&<small>{str(r.id)}</small>}</td>
        {fields.map(k=><td key={k}>{cell(k,r[k])}</td>)}</tr>)}</tbody></table>
      {!items.length&&<p className="empty">{search?"No matches. Try another search.":"Use Add "+recordName(section)+" to create the first one."}</p>}</div>
  </div>;
}
function screenPreview(data:RecordData,sample:string) {
  const choices=Object.entries({missions:"On mission",encounters:"In encounter",holdings:"After settlement"}).flatMap(([section,prefix])=>
    records(data,section).map(row=>({key:section+"/"+row.id,section,row,label:prefix+" · "+titleOf(row)})));
  const picked=choices.find(entry=>entry.key===sample), settings=object(data.settings)?data.settings:{};
  const mission=picked?.section==="missions"?picked.row:undefined, districts=records(data,"districts");
  const source=byId(data,"instances",str(mission?.source)), first=districts[0];
  const x=num(source?.x,num(settings.startX,num(first?.x)+num(first?.width)/2));
  const y=num(source?.y,num(settings.startY,num(first?.y)+num(first?.height)/2));
  const district=districts.find(d=>x>=num(d.x)&&x<num(d.x)+num(d.width)&&y>=num(d.y)&&y<num(d.y)+num(d.height));
  const holdings=records(data,"holdings"),settled=picked?.section==="holdings",released=settled?num(picked.row.value):0;
  const cash=num(settings.startCash,8400)+released,fare=num(settings.escapeFare,25000);
  const minutes=Math.round(num(settings.openingHour,8)*60)%1440,stages=records(data,"stages");
  const homes=records(data,"instances").map(r=>composeInstance(data,r)).filter(r=>r.kind==="safehouse"&&!r.price);
  const stageIndex=num(picked?.row.stage,1);
  return {choices,sample:picked?.key??"",location:{x,y,goal:byId(data,"instances",str(mission?.target))},
    values:{district:district?titleOf(district):"—",day:"1",clock:[Math.floor(minutes/60),minutes%60].map(n=>String(n).padStart(2,"0")).join(":"),
      cash:money(cash),fund:money(0),pending:money(0),remaining:money(holdings.reduce((n,r)=>n+num(r.value),0)-released),fare:money(fare),
      escapeNet:money(Math.max(0,cash-fare)),countdown:"—",health:"100%",stamina:"100%",investigation:"0%",bounty:"0%",
      mission:mission?titleOf(mission):"No active mission",stage:stages[stageIndex-1]?titleOf(stages[stageIndex-1]):String(stageIndex),
      vehicle:"On foot",inventory:"0 items",properties:String(homes.length),relationships:"0",settled:Number(settled)+" / "+holdings.length,
      encounter:picked?.section==="encounters"?titleOf(picked.row):"No encounter"}};
}
export function AdventureScreens({data,project,id,select,edit,sample,setSample}:{data:RecordData;project:Project;id:string;select:(id:string)=>void;edit:Edit;sample:string;setSample:(v:string)=>void}){
  const presentation=object(data.presentation)?data.presentation:{},hudScene=str(presentation.hudScene);
  const hud=useRef<HTMLCanvasElement>(null),position=object(presentation.hudPosition)?presentation.hudPosition:{};
  const x=num(position.x),y=num(position.y);
  useEffect(()=>{
    if(!hudScene||!hud.current)return;
    let live=true;const loaded=new Map<string,HTMLImageElement>();
    Promise.allSettled(Object.entries(project.assetURLs).map(async([file,url])=>loaded.set(file,await loadImage(url)))).then(()=>{
      const ctx=hud.current?.getContext("2d");if(!live||!ctx)return;
      ctx.resetTransform();ctx.clearRect(0,0,1280,720);ctx.translate(x,y);drawCampaignBranch(ctx,{scene_asset:hudScene},project,loaded);
    });return()=>{live=false;};
  },[hudScene,x,y,project]);
  function hudEdit(key:string,value:Value){edit(doc=>{doc.presentation={...(object(doc.presentation)?doc.presentation:{}),[key]:value};});}
  const [delta,setDelta]=useState<[number,number]>([0,0]);
  const board=useRef<HTMLDivElement>(null),drag=useRef<{id:string;x:number;y:number;resize:boolean}|null>(null);
  const selected=byId(data,"screens",id),visible=records(data,"screens").filter(r=>r.kind==="hud"&&r.visible!==false||r.id===id);
  const preview=screenPreview(data,sample);
  function begin(e:React.PointerEvent<HTMLElement>,row:RecordData,resize=false){
    e.stopPropagation();if(e.button!==0)return;select(str(row.id));setDelta([0,0]);
    drag.current={id:str(row.id),x:e.clientX,y:e.clientY,resize};board.current?.setPointerCapture(e.pointerId);
  }
  function coords(e:React.PointerEvent){const b=board.current!.getBoundingClientRect(),d=drag.current!;
    return [Math.round((e.clientX-d.x)*1280/b.width),Math.round((e.clientY-d.y)*720/b.height)] as [number,number];}
  return <div className="adv-screen-canvas"><div className="adv-sheet-head"><div><h2>{selected?titleOf(selected):"Screen layout"}</h2><p>1280 × 720 viewport</p></div>
    <label className="adv-sample">Preview state<select value={preview.sample} aria-label="Screen preview state" onChange={e=>setSample(e.target.value)}>
      <option value="">Game start</option>{preview.choices.map(s=><option key={s.key} value={s.key}>{s.label}</option>)}</select></label></div>
    {!!Object.keys(project.sceneAssets??{}).length&&<TaskDisclosure scope="campaign.screens" name="HUD scene" summary={hudScene}>
      <label className="field">HUD scene<select aria-label="HUD scene" value={hudScene} onChange={e=>hudEdit("hudScene",e.target.value)}>
        <option value="">No HUD scene</option>{Object.keys(project.sceneAssets??{}).map(file=><option key={file}>{file}</option>)}</select></label>
      {hudScene&&<div className="two-col"><Num label="HUD X" value={x} change={v=>hudEdit("hudPosition",{x:v,y})}/>
        <Num label="HUD Y" value={y} change={v=>hudEdit("hudPosition",{x,y:v})}/></div>}
    </TaskDisclosure>}
    <div className="adv-gameframe" ref={board} onPointerMove={e=>{if(drag.current)setDelta(coords(e));}}
      onPointerCancel={()=>{drag.current=null;setDelta([0,0]);}} onPointerUp={e=>{const d=drag.current;if(!d)return;
        const [dx,dy]=coords(e);drag.current=null;setDelta([0,0]);
        if(dx||dy)edit(doc=>{const r=byId(doc,"screens",d.id);if(!r)return;
          if(d.resize){r.width=Math.max(24,num(r.width)+dx);r.height=Math.max(16,num(r.height)+dy);}
          else{r.x=Math.max(0,Math.min(1280-num(r.width),num(r.x)+dx));r.y=Math.max(0,Math.min(720-num(r.height),num(r.y)+dy));}
        });}}>
      {hudScene&&<canvas ref={hud} width={1280} height={720} aria-label="HUD scene artwork" style={{position:"absolute",inset:0,width:"100%",height:"100%",pointerEvents:"none"}}/>}
      {visible.map(r=>{const current=r.id===id,d=drag.current,active=d?.id===r.id,dx=active?delta[0]:0,dy=active?delta[1]:0;
        const left=num(r.x)+(d?.resize?0:dx),top=num(r.y)+(d?.resize?0:dy),w=num(r.width,240)+(d?.resize?dx:0),h=num(r.height,120)+(d?.resize?dy:0);
        return <div key={str(r.id)} className={"adv-widget "+(current?"selected":"")} aria-label={"Screen "+titleOf(r)}
          onPointerDown={e=>begin(e,r)} style={{left:left/12.8+"%",top:top/7.2+"%",width:w/12.8+"%",height:h/7.2+"%",
            borderLeftColor:str(r.accent,"#f1cf88"),backgroundColor:str(r.background,"#1d3439"),zIndex:r.kind==="menu"?2:1}}>
          <AdventureHUD data={data} row={r} projectName={project.name} location={preview.location} values={preview.values} w={w} h={h}/>
          {current&&<button aria-label="Resize screen" className="adv-resize" onPointerDown={e=>begin(e,r,true)}/>}
        </div>;})}
    </div><small className="quiet">Drag a panel to move it. Drag its corner to resize.</small></div>;
}

export function AdventureChecks({data,play,projectName,section,active,playing,playDisabled,check,checkRequest,checkRevision,linkIssue,publish}:{
  data:RecordData;play:(debug:boolean)=>Promise<void>;projectName:string;
  section:string;active:boolean;playing:boolean;playDisabled:boolean;
  check:()=>Promise<CheckRow[]>;checkRequest:number;checkRevision:string;linkIssue:(detail:string)=>(()=>void)|undefined;publish:ReturnType<typeof useWindowsExport>}) {
  const [results,setResults]=useState<{id:string;name:string;passed:boolean;detail:string}[]>([]),[busy,setBusy]=useState(false);
  const [issue,setIssue]=useState(""),[live,setLive]=useState(false),[rows,setRows]=useState<{serial:number;id:string;room:string;source:string;tick:number;payload:unknown}[]>([]);
  const [filter,setFilter]=useState("");
  useEffect(()=>{if(!active||section!=="Live Trace")return;let mounted=true,timer:ReturnType<typeof setTimeout>,last="",serial=0;
    async function poll(){try{const r=await invoke<{session:string;live:boolean;serial:number;entries:typeof rows}>("adventureTrace",{after:serial});
      if(!mounted)return;const fresh=last!==r.session;last=r.session;serial=r.serial;setLive(r.live);setRows(old=>[...(fresh?[]:old),...r.entries].slice(-200));
    }catch(e){if(mounted)setIssue(errorText(e));}if(mounted)timer=setTimeout(poll,800);}void poll();return()=>{mounted=false;clearTimeout(timer);};
  },[active,section]);
  return <div className="adv-checks">
    <section hidden={section!=="Run" && section!=="Issues"}>{section==="Run" && <><h2>Playtest</h2>
      {playing&&<p>The game is running. Use Stop in the toolbar to return to editing.</p>}
      <div className="play-target-actions"><button className="primary" disabled={playing||playDisabled}
        onClick={()=>void play(false)}>Play {projectName}</button></div></>}
      <DraftChecks run={check} request={checkRequest} revision={checkRevision} publish={publish} disabled={playDisabled} description="Validate campaign data and artwork, then run the scenarios using your current edits."/></section>
    {section==="Scenarios"&&<section><div className="adv-sheet-head"><div><h2>Campaign scenarios</h2>
    <p>{results.length?results.filter(r=>r.passed).length+" of "+results.length+" passed":"Test the current campaign draft."}</p></div>
    <button className="primary" disabled={busy} onClick={async()=>{setBusy(true);setIssue("");try{
      const r=await invoke<{results:typeof results}>("adventureScenarios",{data});setResults(r.results);
    }catch(e){setIssue(errorText(e));}finally{setBusy(false);}}}>{busy?"Testing…":"Run scenarios"}</button></div>
    {results.filter(r=>!r.passed).map(r=><div key={r.id} className="adv-test-row"><b className="fail">FAIL</b><div>{r.name}<small>{r.detail}</small></div>
      {linkIssue(r.detail)&&<button onClick={linkIssue(r.detail)}>Open</button>}</div>)}
    {results.some(r=>r.passed) && <details><summary>Passed scenarios ({results.filter(r=>r.passed).length})</summary>
      {results.filter(r=>r.passed).map(r=><div key={r.id} className="adv-test-row"><b className="pass">PASS</b><div>{r.name}<small>{r.detail}</small></div></div>)}</details>}</section>}
    {section==="Live Trace"&&<section><div className="adv-sheet-head"><div><h2>Gameplay trace</h2><p>{live?"Receiving game events":"Inspect a playtest as it runs."}</p></div>
      <button disabled={playing||playDisabled||live||busy} onClick={async()=>{try{await play(true);}catch(e){setIssue(errorText(e));}}}><Icon name="play"/>Start inspected playtest</button></div>
      <label className="adv-search"><Icon name="search"/><input aria-label="Filter gameplay events" placeholder="Filter event, source, or district" value={filter}
        onChange={e=>setFilter(e.target.value)}/></label>
      {rows.filter(r=>[r.id,r.room,r.source].join(" ").toLowerCase().includes(filter.toLowerCase())).slice(-50).reverse().map(r=><details className="adv-trace-row" key={r.serial}>
        <summary><code>{r.tick}</code> {r.id} <small>{r.room} {r.source}</small></summary><pre>{JSON.stringify(r.payload,null,2)}</pre></details>)}</section>}
    {issue&&<p className="warning" role="alert">{issue}</p>}</div>;
}
function overview(before:RecordData,after:RecordData) {
  const changes:string[]=[];
  function fields(name:string,old:RecordData,next:RecordData){
    const display=(v:Value|undefined)=>v===undefined?"(empty)":typeof v==="string"?v:JSON.stringify(v);
    for(const k of new Set([...Object.keys(old),...Object.keys(next)]))
      if (JSON.stringify(old[k])!==JSON.stringify(next[k])) changes.push(name+" · "+label(k)+" · "+display(old[k])+" → "+display(next[k]));
  }
  for(const section of new Set([...Object.keys(before),...Object.keys(after)])){
    if(JSON.stringify(before[section])===JSON.stringify(after[section]))continue;
    if(Array.isArray(before[section])||Array.isArray(after[section])){
      const a=records(before,section),b=records(after,section);
      for(const id of new Set([...a,...b].map(r=>r.id))){
        const old=a.find(r=>r.id===id),next=b.find(r=>r.id===id);
        const name=sectionTitle(section)+" · "+titleOf((next||old)!);
        if(!old||!next)changes.push(name+" · "+(!old?"Added":"Removed"));
        if(old&&next)fields(name,old,next);
      }
    }else {const old=before[section],next=after[section];
      if(object(old)&&object(next))fields(sectionTitle(section),old,next);else changes.push(sectionTitle(section));}
  }
  return changes;
}
export function AdventureDraft({data,section,id,required,actor,apply,close,activity,asset}:{data:RecordData;section:string;id:string;required?:{model:string;effort:string};asset?:string;
  actor?:{campaign:RecordData;slot:"rig"|"controller"};
  apply:(d:RecordData)=>void;close:()=>void;activity:(v:boolean)=>void}) {
  const [prompt,setPrompt]=useState(""),[models,setModels]=useState<ArtState["models"]>([]),[model,setModel]=useState(""),[effort,setEffort]=useState("");
  const [draft,setDraft]=useState<{data:RecordData;summary:string;base:string}|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState("");
  useEffect(()=>{let here=true;invoke<{models:typeof models;defaults:{model:string;effort:string};issue?:string}>("authorModels").then(r=>{
    if(!here)return;const available=required?r.models.filter(m=>m.id===required.model&&m.efforts.includes(required.effort)):r.models;
    setModels(available);const m=available.find(m=>m.id===r.defaults.model)||available[0];setModel(m?.id||"");
    setEffort(required?.effort||m?.defaultEffort||"");if(r.issue)setError(r.issue);
    else if(required&&!m)setError("The required project model is unavailable.");
    }).catch(e=>here&&setError(errorText(e)));return()=>{here=false;};},[]);
  const stale=!!draft&&draft.base!==JSON.stringify(data),changes=draft?overview(data,draft.data):[];
  return <section className="adv-draft" role="dialog" aria-label="Ask Studio"><header><Icon name="sparks"/><h2>Ask Studio</h2>
    <button aria-label="Close AI draft" disabled={busy} onClick={close}><Icon name="close"/></button></header>
    <p className="quiet">{sectionTitle(section)}{id?" / "+id:""}{asset?" · Artwork "+asset:""}</p>
    <label className="adv-field"><span>{draft?"Revision request":"Describe the change"}</span><textarea aria-label="Campaign draft instructions"
      autoFocus value={prompt} onChange={e=>setPrompt(e.target.value)} rows={4}/></label>
    <TaskDisclosure scope="adventure.authoring" name="Generation settings" summary={required ? required.model + " · " + required.effort : undefined}>
    <label className="adv-field"><span>Model</span><select aria-label="Draft model" disabled={!!required} value={model} onChange={e=>{setModel(e.target.value);setEffort(models.find(m=>m.id===e.target.value)?.defaultEffort||"");}}>
      {models.map(m=><option key={m.id} value={m.id}>{m.name||m.id}</option>)}</select></label>
    <label className="adv-field"><span>Reasoning effort</span><select aria-label="Draft effort" disabled={!!required} value={effort} onChange={e=>setEffort(e.target.value)}>
      {models.find(m=>m.id===model)?.efforts.map(e=><option key={e}>{e}</option>)}</select></label>
    </TaskDisclosure>
    <button className="primary" disabled={!prompt.trim()||!model||busy} onClick={async()=>{
      setBusy(true);activity(true);setError("");try{
        const r=await invoke<{data:RecordData;summary:string}>("draftAdventure",{data:draft&&!stale?draft.data:data,section,selection:id,prompt:asset?"Selected artwork: "+asset+"\n"+prompt:prompt,model,effort,actor});
        setDraft({...r,base:JSON.stringify(data)});setPrompt("");
      }catch(e){setError(errorText(e));}finally{setBusy(false);activity(false);}
    }}>{busy?"Drafting…":draft?"Revise draft":"Generate draft"}</button>
    {busy&&<button onClick={()=>void invoke("cancelProposal").catch(e=>setError(errorText(e)))}>Cancel generation</button>}
    {draft&&<><h3>Review draft</h3><p>{draft.summary}</p><ul>{changes.map((s,i)=><li key={i}>{s}</li>)}</ul>
      {stale&&<p className="warning">The campaign changed since this draft. Generate a fresh draft.</p>}
      <button className="primary" disabled={stale||!changes.length||busy} onClick={()=>{apply(draft.data);close();}}>Use draft</button>
      <button onClick={()=>setDraft(null)} disabled={busy}>Discard draft</button></>}
    {error&&<p className="warning" role="alert">{error}</p>}
  </section>;
}
