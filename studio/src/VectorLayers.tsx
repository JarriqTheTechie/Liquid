import { useEffect, useMemo, useRef, useState } from "react";
import {TaskDisclosure} from "./TaskDisclosure";
import { errorText, invoke, type Project } from "./data";

type Source = {source:string; revision:string};
type History = {past:string[]; current:string; future:string[]};
const empty:History = {past:[],current:"",future:[]};
const drawable = "g,path,rect,circle,ellipse,line,polyline,polygon,linearGradient,stop";
const geometry:Record<string,string[]> = {
  path:["d"],rect:["x","y","width","height","rx","ry"],circle:["cx","cy","r"],
  ellipse:["cx","cy","rx","ry"],line:["x1","y1","x2","y2"],polyline:["points"],polygon:["points"],
  linearGradient:["x1","y1","x2","y2"],stop:["offset"],
};
function parseDrawing(source:string) {
  const parser=new DOMParser();
  let doc=parser.parseFromString(source,"image/svg+xml");
  if(doc.documentElement.localName==="svg" && !doc.documentElement.namespaceURI){
    doc.documentElement.setAttribute("xmlns","http://www.w3.org/2000/svg");
    doc=parser.parseFromString(new XMLSerializer().serializeToString(doc),"image/svg+xml");
  }
  return doc;
}

function Field({label,value,change,placeholder}:{label:string;value:string;change:(value:string)=>void;placeholder?:string}) {
  const [draft,setDraft]=useState(value);
  useEffect(()=>setDraft(value),[value]);
  return <label className="field">{label}<input value={draft} placeholder={placeholder}
    onChange={e=>setDraft(e.target.value)} onBlur={()=>{if(draft!==value)change(draft.trim());}}
    onKeyDown={e=>{if(e.key==="Enter")e.currentTarget.blur();}}/></label>;
}

export function VectorLayers({project,target,preview,refresh}:{project:Project;target:string;
  preview:(url:string)=>void;refresh:(p:Project)=>void}) {
  const key="studio-vector-draft:"+project.path+"/"+target;
  const [base,setBase]=useState<Source|null>(null), [history,setHistory]=useState<History>(empty),
    [index,setIndex]=useState(0),[error,setError]=useState(""),[busy,setBusy]=useState(false);
  const host=useRef<HTMLDivElement>(null), saveLatest=useRef<()=>void>(()=>{});
  const [inputPending,setInputPending]=useState(false);
  const tree=useMemo(()=>parseDrawing(history.current),[history.current]);
  const nodes=Array.from(tree.querySelectorAll<SVGElement>(drawable)), node=nodes[index];
  const modified=!!base && history.current!==base.source;
  useEffect(()=>{
    let active=true;
    invoke<Source>("readVector",{target}).then(result=>{
      if(!active)return;
      let source=result.source;
      try{
        const recovered=JSON.parse(sessionStorage.getItem(key)??localStorage.getItem(key)??"null");
        if(recovered?.revision===result.revision && typeof recovered.source==="string")source=recovered.source;
      }catch{/* Draft storage is optional. */}
      setBase(result);setHistory({...empty,current:source});setError("");
    }).catch(e=>active&&setError(errorText(e)));
    return ()=>{active=false;preview("");};
  },[key,target,preview]);
  useEffect(()=>{
    if(!base)return;
    preview("data:image/svg+xml;charset=utf-8,"+encodeURIComponent(new XMLSerializer().serializeToString(tree)));
    try{
      if(modified)sessionStorage.setItem(key,JSON.stringify({revision:base.revision,source:history.current}));
      else {sessionStorage.removeItem(key);localStorage.removeItem(key);}
    }catch{/* The editor still works when browser storage is full. */}
  },[base,history.current,modified,key,preview,tree]);
  function edit(attr:string,value:string){
    if(!node)return;
    const next=tree.cloneNode(true) as XMLDocument;
    const el=next.querySelectorAll<SVGElement>(drawable)[index];
    // Presentation attributes and inline styles have different precedence in SVG.
    el.style.removeProperty(attr);
    if(!el.style.length)el.removeAttribute("style");
    if(value)el.setAttribute(attr,value);else el.removeAttribute(attr);
    if(el.localName==="g" && value && (attr==="fill" || attr==="stroke")){
      for(const child of el.querySelectorAll<SVGElement>(drawable)){
        const paint=child.style.getPropertyValue(attr)||child.getAttribute(attr);
        if(!paint||paint==="none")continue;
        child.style.removeProperty(attr);
        if(!child.style.length)child.removeAttribute("style");
        child.setAttribute(attr,value);
      }
    }
    const source=new XMLSerializer().serializeToString(next);
    if(source!==history.current)setHistory(h=>({past:[...h.past.slice(-39),h.current],current:source,future:[]}));
  }
  function undo(){setHistory(h=>h.past.length?{past:h.past.slice(0,-1),current:h.past[h.past.length-1],future:[h.current,...h.future]}:h);}
  function redo(){setHistory(h=>h.future.length?{past:[...h.past,h.current],current:h.future[0],future:h.future.slice(1)}:h);}
  async function save(){
    if(!base||!modified||busy)return;
    setBusy(true);
    try{
      const snap=await invoke<Project>("saveVector",{target,source:history.current,revision:base.revision});
      const current=await invoke<Source>("readVector",{target});
      setBase(current);refresh(snap);setError("");
    }catch(e){setError(errorText(e));}finally{setBusy(false);}
  }
  async function reload(){
    if(modified&&!window.confirm("Discard these layer edits and reload the SVG from disk?"))return;
    setBusy(true);
    try{
      const current=await invoke<Source>("readVector",{target});
      const snap=await invoke<Project>("reloadVector",{target});
      setBase(current);setHistory({...empty,current:current.source});setIndex(0);refresh(snap);setError("");
    }catch(e){setError(errorText(e));}finally{setBusy(false);}
  }
  saveLatest.current=()=>void save();
  useEffect(()=>{
    function keydown(e:KeyboardEvent) {
      if(!(e.ctrlKey||e.metaKey)||!host.current?.getClientRects().length||document.querySelector("[data-studio-overlay]"))return;
      const key=e.key.toLowerCase();
      if(key==="s"){
        e.preventDefault();e.stopImmediatePropagation();
        if(e.target instanceof HTMLInputElement && host.current.contains(e.target))e.target.blur();
        requestAnimationFrame(()=>saveLatest.current());
      }
      if((key==="z"||key==="y")&&!(e.target instanceof HTMLInputElement)){
        e.preventDefault();e.stopImmediatePropagation();if(key==="y"||e.shiftKey)redo();else undo();
      }
    }
    window.addEventListener("keydown",keydown,true);return()=>window.removeEventListener("keydown",keydown,true);
  });
  const property=(attr:string)=>node?.style.getPropertyValue(attr)||node?.getAttribute(attr)||"";
  function paint(label:string,attr:string){
    const value=property(attr);
    return <div className="vector-paint" key={attr}>
      <Field label={label} value={value} change={v=>edit(attr,v)} placeholder="Inherit"/>
      <input type="color" aria-label={label+" picker"} value={/^#[a-f\d]{6}$/i.test(value)?value:"#000000"}
        onChange={e=>edit(attr,e.target.value)}/>
    </div>;
  }
  return <div ref={host} className="vector-layers">
    <label className="field">SVG layer<select aria-label="SVG layer" value={index} onChange={e=>setIndex(+e.target.value)}>
      {nodes.map((n,i)=><option key={i} value={i}>{n.id||n.localName+" "+(i+1)} · {n.localName}</option>)}
    </select></label>
    {node && <fieldset key={index} disabled={busy} onInput={()=>setInputPending(true)} onBlur={()=>setInputPending(false)}>
      {node.localName==="stop"?paint("Stop color","stop-color"):node.localName!=="linearGradient"&&<>
        {node.localName==="g"&&<small className="quiet">Group colors apply to the shapes inside.</small>}
        {paint("Fill","fill")}{paint("Stroke","stroke")}
        <Field label="Stroke width" value={property("stroke-width")} change={v=>edit("stroke-width",v)} placeholder="Inherit"/>
        <label className="check"><input type="checkbox" checked={property("display")!=="none"}
          onChange={e=>edit("display",e.target.checked?"":"none")}/>Visible</label>
      </>}
      {(geometry[node.localName] || node.localName!=="stop") && <TaskDisclosure scope="art.svg" name="Geometry">
        {geometry[node.localName]?.map(attr=><Field key={attr} label={attr==="d"?"Path data":attr}
          value={property(attr)} change={v=>edit(attr,v)}/>)}
        {node.localName!=="stop" && <Field label="Layer transform" value={property(node.localName==="linearGradient"?"gradientTransform":"transform")}
          placeholder="translate(0 0) rotate(0) scale(1)"
          change={v=>edit(node.localName==="linearGradient"?"gradientTransform":"transform",v)}/>}
      </TaskDisclosure>}
    </fieldset>}
    <div className="inline"><button disabled={!history.past.length||busy} onClick={undo}>Undo layer edit</button>
      <button disabled={!history.future.length||busy} onClick={redo}>Redo layer edit</button></div>
    <button className="primary wide" disabled={(!modified&&!inputPending)||busy} onClick={save}>Save SVG</button>
    <button className="wide" disabled={busy} onClick={reload}>Reload SVG from disk</button>
    {error&&<p role="alert" className="warning">{error}</p>}
  </div>;
}
