import {useState, type ReactNode} from "react";
import {AnimationDeleteControl,type AnimationUse} from "./AnimationDeletion";
import {Icon} from "./Icon";
import {WorkspaceInspector} from "./WorkspaceInspector";
import "./clip-workbench.css";

export type WorkbenchOptions = {
  actorTools?: ReactNode;
  renameClip?: (index:number, from:string, to:string)=>void;
  renderPreview?: (artwork: ReactNode, transport: ReactNode) => ReactNode;
};

export function ClipWorkbench({options, library, artwork, transport, timeline, inspector, inspectorTitle}: {
  options?: WorkbenchOptions; library: ReactNode; artwork: ReactNode; transport?: ReactNode;
  timeline: ReactNode; inspector: ReactNode; inspectorTitle: string;
}) {
  return <div className="clip-workbench-host"><div className="clip-workbench">
    <aside className="clip-library-pane" aria-label="Clip library">
      {options?.actorTools}{library}
    </aside>
    <div className="clip-stage-pane">
      {options?.renderPreview ? options.renderPreview(artwork,transport) :
        <><div className="clip-stage-art">{artwork}</div>{transport}</>}
    </div>
    <section className="clip-timeline-pane animation-frames" aria-label="Timeline">{timeline}</section>
    <WorkspaceInspector scope="animation"><aside className="clip-inspector-pane" aria-label={inspectorTitle}>
      <h3>{inspectorTitle}</h3>{inspector}
    </aside></WorkspaceInspector>
  </div></div>;
}

export function ClipLibrary({items,selected,select,initial,create,duplicate,rename,remove,uses,renameUses,openUse,rig}: {
  items: {name:string; detail:string}[]; selected:string; select:(name:string)=>void; initial?:string;
  create:(name:string)=>void; duplicate:()=>void; rename:(name:string)=>void; remove:()=>void;
  uses:AnimationUse[]; renameUses?:AnimationUse[]; openUse?:(use:AnimationUse)=>void; rig?:boolean;
}) {
  const [name,setName] = useState("");
  const [renaming,setRenaming] = useState(false);
  const [replacement,setReplacement] = useState("");
  const available = (value:string) => !!value.trim() && !(value.trim() in Object.prototype) &&
    !items.some(item=>item.name===value.trim());
  const blockers = renameUses ?? uses;
  return <>
    <div className="clip-library-title"><h3>Clips</h3><span>{items.length}</span></div>
    <div className="clip-library-list clip-list" role="group" aria-label="Animation clips">
      {items.map(item=><button key={item.name} title={item.name===initial?"Initial clip":undefined}
        aria-label={item.name} aria-pressed={selected===item.name} className={selected===item.name?"on":""}
        onClick={()=>{select(item.name);setRenaming(false);}}>
        <Icon name={rig?"rig":"film"} size={15}/><span>{item.name}</span><small>{item.detail}</small>
      </button>)}
    </div>
    <form className="clip-add" onSubmit={e=>{e.preventDefault();if(available(name)){create(name.trim());setName("");setRenaming(false);}}}>
      <input aria-label={rig?"New rig clip name":"New clip name"} placeholder="Clip name" value={name} onChange={e=>setName(e.target.value)}/>
      <button type="submit" className="iconbtn" title="Create clip" aria-label={rig?"Add clip":"Create clip"} disabled={!available(name)}><Icon name="plus"/></button>
    </form>
    {selected && <div className="clip-library-actions">
      <button onClick={()=>{setReplacement(selected);setRenaming(!renaming);}}>Rename</button>
      <button onClick={()=>{setRenaming(false);duplicate();}}>Duplicate</button>
      <AnimationDeleteControl label={rig?"Delete rig clip":"Delete clip"} name={selected} uses={uses} remove={remove} openUse={openUse}/>
    </div>}
    {renaming && selected && <form className="clip-rename" onSubmit={e=>{
      e.preventDefault();if(!blockers.length && available(replacement)){rename(replacement.trim());setRenaming(false);}
    }}>
      {blockers.length>0 ? <><p>Change these references before renaming <strong>{selected}</strong>.</p>
        <ul>{blockers.map(use=><li key={use.label}>{openUse && use.kind!=="starter" ?
          <button type="button" onClick={()=>openUse(use)}>{use.label}</button> : use.label}</li>)}</ul></> :
        <>{uses.length>0 && <p>Linked animation references will use the new name.</p>}
          <label className="field">Rename clip<input autoFocus value={replacement} onChange={e=>setReplacement(e.target.value)}/></label>
          <button type="submit" disabled={!available(replacement)}>Save name</button></>}
      <button type="button" onClick={()=>setRenaming(false)}>Cancel</button>
    </form>}
  </>;
}

export function secondsLabel(value:number) {
  return Number(value.toFixed(4)) + " s";
}
