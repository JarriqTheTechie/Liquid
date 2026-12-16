import {useState} from "react";
import {ArtImageViewport} from "./ArtImageViewport";
import {Icon} from "./Icon";
import {WorkspaceInspector} from "./WorkspaceInspector";
import type {Project,Region} from "./data";

export type SheetClip = {name:string;frames:Region[]};

function SheetSettings({size,actor,create}:{size:{width:number;height:number};actor?:string;create:(clip:SheetClip)=>void}) {
  const [width,setWidth]=useState(Math.min(32,size.width)),[height,setHeight]=useState(Math.min(32,size.height));
  const [name,setName]=useState("Idle");
  const columns=Math.floor(size.width/width),rows=Math.floor(size.height/height),count=rows*columns;
  const valid=Number.isInteger(width)&&Number.isInteger(height)&&width>0&&height>0&&count>0&&count<=4096&&!!name.trim()&&!(name.trim() in Object.prototype);
  return <details className="studio-sheet-settings"><summary>Slice sprite sheet</summary>
    <div className="sheet-dimensions"><label className="field">Frame width<input type="number" min={1} max={size.width} value={width||""} onChange={e=>setWidth(e.target.valueAsNumber||0)}/></label>
      <label className="field">Frame height<input type="number" min={1} max={size.height} value={height||""} onChange={e=>setHeight(e.target.valueAsNumber||0)}/></label></div>
    <label className="field">Clip name<input value={name} onChange={e=>setName(e.target.value)}/></label>
    <output>{valid?columns+" columns × "+rows+" rows · "+count+" frames":"Choose dimensions for 1–4096 whole frames."}</output>
    <button disabled={!valid} onClick={()=>create({name:name.trim(),frames:Array.from({length:count},(_,i)=>({x:i%columns*width,y:Math.floor(i/columns)*height,width,height}))})}>
      {actor?"Add clip to "+actor:"Create animated sprite"}</button>
  </details>;
}

export function ArtworkLibrary({project,selected,size,choose,importFiles,place,adjust,animate,actor,busy}:{
  project:Project; selected:string; size?:{width:number;height:number}; choose:(file:string)=>void;
  importFiles:()=>void; place?:()=>void; adjust:()=>void; animate?:(clip:SheetClip)=>void; actor?:string; busy:boolean;
}) {
  const [filter,setFilter]=useState("");
  const files=project.assets.filter(file=>file.toLowerCase().includes(filter.toLowerCase()));
  const url=project.assetURLs[selected];
  return <div className="art-layout"><aside className="art-form studio-art-library" aria-label="Artwork library">
    <button disabled={busy} onClick={importFiles}><Icon name="upload"/> Import artwork</button>
    <input type="search" aria-label="Search artwork" placeholder="Search artwork" value={filter} onChange={e=>setFilter(e.target.value)}/>
    <div className="studio-library-grid">{files.map(file=><button key={file} title={file} aria-label={file} aria-pressed={file===selected} onClick={()=>choose(file)}>
      <img loading="lazy" src={project.assetURLs[file]} alt=""/><span>{file.split("/").at(-1)}</span></button>)}</div>
    {!files.length&&<p>{filter?"No matching artwork.":"Import your first image."}</p>}
  </aside><section className="art-stage" aria-label="Artwork preview">
    <WorkspaceInspector scope="art"><div className="art-preview-heading"><strong>{url?selected:"Artwork"}</strong>{url&&<>
      <button onClick={adjust}>Adjust</button>{place&&<button onClick={place}>Place in scene</button>}</>}</div>
    {url&&size&&animate&&<SheetSettings key={selected} size={size} actor={actor} create={animate}/>}</WorkspaceInspector>
    <ArtImageViewport key={selected} alt={selected} src={url} showDimensions><p>Select an image to preview it.</p></ArtImageViewport>
  </section></div>;
}
