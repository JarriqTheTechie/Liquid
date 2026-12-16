import { useEffect, useState } from "react";
import { uid, type Level } from "./data";
import { Num } from "./Num";
import { ChoiceField } from "./StoryChoices";
import {WorkspaceInspector} from "./WorkspaceInspector";
import {interactionUses, playsSequence, RemoveStoryRecord, roomUsesSequence, ruleUses} from "./StoryRemoval";
import type {RuleDocument} from "./ruleData";
import type { Cue, CueKind, Story } from "./storyData";

const kinds:Record<CueKind,string> = {
  dialogue:"Conversation",battle:"Start fight",wait:"Wait",camera:"Camera shot",light:"Change light",weather:"Change weather",gust:"Wind gust",
  shake:"Shake prop",fade:"Screen fade",move:"Move actor",animation:"Play animation",sound:"Play sound",
};
const timed = new Set<CueKind>(["wait","camera","light","weather","gust","shake","fade","move"]);

export function StorySequences({story,documents,sounds,importSound,change,sequenceRequest,openInteraction,rules,openRule,openConversation,openEncounter,onSelection}:{
  onSelection:(selection:string)=>void;
  story:Story; documents:Record<string,Level>; sounds:string[]; importSound:()=>Promise<string|undefined>; change:(edit:(draft:Story)=>void)=>void;
  sequenceRequest?:{id:string;nonce:number};
  openInteraction?:(room:string,id:string)=>void;
  rules?:RuleDocument; openRule?:(id:string)=>void; openConversation:(id:string)=>void; openEncounter:(id:string)=>void;
}) {
  const [selected,setSelected] = useState("");
  useEffect(()=>{if(sequenceRequest)setSelected(sequenceRequest.id);},[sequenceRequest]);
  const [name,setName] = useState("");
  const [importing,setImporting] = useState(false);
  const [focusedCue,setFocusedCue] = useState(0);
  const [dragIndex,setDragIndex] = useState<number|null>(null);
  const [dragOver,setDragOver] = useState<number|null>(null);
  const ids=Object.keys(story.sequences);
  const id=ids.includes(selected)?selected:ids[0]??"";
  const sequence=story.sequences[id];
  const currentCue=sequence?.length?Math.min(focusedCue,sequence.length-1):0;
  useEffect(()=>onSelection(id?id+" / Cue "+(currentCue+1):""),[id,currentCue,onSelection]);
  const linkedRooms=Object.keys(documents).filter(room=>roomUsesSequence(story,id,room,rules));
  const relevant=linkedRooms.length?linkedRooms:Object.keys(documents);
  const actors=relevant.flatMap(key=>documents[key]?.world2d.entities.filter(entity=>entity.name&&["sprite","rig"].includes(entity.kind))??[]);
  const options:Partial<Record<CueKind,string[]>> = {
    dialogue:Object.keys(story.conversations),
    battle:Object.keys(story.combat?.encounters??{}),
    camera:relevant.flatMap(key=>story.rooms[key]?.camera?.shots?.map(shot=>shot.id)??[]),
    light:relevant.flatMap(key=>story.rooms[key]?.lighting?.lights?.map(light=>light.id)??[]),
    weather:["density","speed","slant","opacity","wind"],
    move:actors.map(actor=>actor.name!), animation:actors.filter(actor=>Object.keys(actor.clips??{}).length).map(actor=>actor.name!),
    shake:relevant.flatMap(key=>story.rooms[key]?.scenery?.map(binding=>binding.entity)??[]), sound:sounds,
  };
  function cueOf(kind:CueKind):Cue {
    const target=options[kind]?.[0];
    const cue:Cue={kind};
    if(target) cue.target=target;
    if(timed.has(kind)) cue.seconds=kind==="camera"?0:0.5;
    if(["light","weather","gust","shake","fade"].includes(kind)) cue.value=kind==="shake"?6:1;
    if(kind==="move") Object.assign(cue,{x:0,y:0});
    if(kind==="animation") cue.clip=Object.keys(actors.find(actor=>actor.name===target)?.clips??{})[0]??"";
    return cue;
  }
  function add() {
    const preferred=name.toLowerCase().trim().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"");
    const newId=preferred&&!ids.includes(preferred)?preferred:uid(preferred||"sequence",ids);
    change(draft=>{draft.sequences[newId]=[cueOf("wait")];});setSelected(newId);setName("");
  }
  function edit(index:number,patch:Partial<Cue>) {change(draft=>Object.assign(draft.sequences[id][index],patch));}
  function reorder(index:number,delta:number) {
    change(draft=>{
      const cues=draft.sequences[id];
      [cues[index],cues[index+delta]]=[cues[index+delta],cues[index]];
    });
    setFocusedCue(index + delta);
  }
  function moveCue(from:number, to:number) {
    if (from === to || from < 0 || to < 0) return;
    change(draft => {
      const cues = draft.sequences[id];
      const [item] = cues.splice(from, 1);
      cues.splice(to, 0, item);
    });
    setFocusedCue(to);
  }
  function insertCueAt(index:number) {
    change(draft => { draft.sequences[id].splice(index, 0, cueOf("wait")); });
    setFocusedCue(index);
  }
  function cueTargetLabel(cue: Cue): string {
    if (cue.kind === "battle") return story.combat?.encounters[cue.target ?? ""]?.name || cue.target || "No encounter";
    if (cue.kind === "dialogue") return cue.target || "No conversation";
    if (cue.kind === "sound") return cue.target || "No WAV";
    if (cue.kind === "move" || cue.kind === "animation") {
      const actor = actors.find(a => a.name === cue.target);
      const base = actor?.displayName || cue.target || "No actor";
      return cue.kind === "animation" && cue.clip ? `${base} · ${cue.clip}` : base;
    }
    if (cue.kind === "camera") return cue.target || "Release camera";
    if (cue.kind === "wait") return "Pause";
    return cue.target || kinds[cue.kind];
  }
  function cueBadge(cue: Cue): string {
    if (timed.has(cue.kind)) return `${Number(cue.seconds ?? 0).toFixed(cue.seconds && cue.seconds < 1 ? 2 : 1)}s`;
    if (cue.kind === "dialogue") return "Dialogue";
    if (cue.kind === "battle") return "Fight";
    if (cue.kind === "animation") return "Anim";
    if (cue.kind === "sound") return "SFX";
    return cue.kind;
  }
  function focusCueCard(index:number) {
    setFocusedCue(index);
  }
  const totalSeconds = (sequence ?? []).reduce((sum, cue) => sum + (timed.has(cue.kind) ? Number(cue.seconds ?? 0) : 0), 0);
  return <>
    <h2>Sequences</h2>
    <div className="story-action-row">
      <ChoiceField label="Sequence" value={id} options={ids} change={value=>{setSelected(value);setFocusedCue(0);}} empty={ids.length?undefined:"No sequences"}/>
      <label className="field">New sequence name<input value={name} onChange={event=>setName(event.target.value)}/></label>
      <button onClick={add}>Add sequence</button>
      {sequence&&<RemoveStoryRecord label="Remove sequence" uses={[...interactionUses(story,"sequence",id,openInteraction),...ruleUses(rules,rule=>playsSequence(rule,id),openRule)]}
        remove={()=>change(draft=>{delete draft.sequences[id];})}/>}
    </div>
    {sequence && <div className="gp-graph-wrap" role="region" aria-label="Sequence storyboard">
      <div className="gp-graph-bar">
        <div className="gp-graph-title">
          <strong>Storyboard timeline</strong>
          <span>{sequence.length} {sequence.length === 1 ? "cue" : "cues"}{totalSeconds > 0 ? ` · ${totalSeconds.toFixed(1)}s timed` : ""}</span>
        </div>
        <div className="gp-graph-actions">
          <span className="quiet" style={{fontSize:"11px"}}>Drag blocks to reorder</span>
        </div>
      </div>
      <div className="gp-storyboard">
        {sequence.map((cue, index) => {
          const active = Math.min(focusedCue, sequence.length - 1) === index;
          return (
            <div key={index} style={{ display: "flex", alignItems: "stretch" }}>
              <button
                type="button"
                draggable
                data-kind={cue.kind}
                aria-pressed={active}
                className={"gp-cue-block" + (active ? " selected" : "") + (dragOver === index ? " drag-over" : "")}
                onClick={() => focusCueCard(index)}
                onDragStart={e => {
                  setDragIndex(index);
                  e.dataTransfer.effectAllowed = "move";
                  e.dataTransfer.setData("text/plain", String(index));
                }}
                onDragOver={e => {
                  e.preventDefault();
                  if (dragOver !== index) setDragOver(index);
                }}
                onDragLeave={() => { if (dragOver === index) setDragOver(null); }}
                onDrop={e => {
                  e.preventDefault();
                  const from = dragIndex ?? Number(e.dataTransfer.getData("text/plain"));
                  setDragIndex(null);
                  setDragOver(null);
                  if (Number.isInteger(from)) moveCue(from, index);
                }}
                onDragEnd={() => { setDragIndex(null); setDragOver(null); }}
              >
                <div className="gp-cue-head">
                  <span className="gp-cue-index">{String(index + 1).padStart(2, "0")}</span>
                  <span className="gp-cue-badge">{cueBadge(cue)}</span>
                </div>
                <span className="gp-cue-title">{kinds[cue.kind]}</span>
                <span className="gp-cue-target">{cueTargetLabel(cue)}</span>
              </button>
              <div className="gp-cue-connector">
                <span aria-hidden="true">→</span>
                <button
                  type="button"
                  className="gp-cue-insert"
                  title={`Insert cue after Cue ${index + 1}`}
                  aria-label={`Insert cue after Cue ${index + 1}`}
                  onClick={() => insertCueAt(index + 1)}
                >+</button>
              </div>
            </div>
          );
        })}
      </div>
    </div>}
    {sequence && <WorkspaceInspector scope="sequences"><div className="story-stack story-ordered">
      <button onClick={()=>{change(draft=>{draft.sequences[id].push(cueOf("wait"));});setFocusedCue(sequence.length);}}>Add cue</button>
      {sequence.map((cue,index)=>{
        if(index!==currentCue)return null;
        const targets=options[cue.kind];
        const sprite=actors.find(actor=>actor.name===cue.target);
        const clips=Object.keys(sprite?.clips??{});
        const weather=cue.kind==="weather"?cue.target:undefined;
        const valueType=cue.kind==="shake"?{label:"Shake (°)",min:0,max:90,step:1}:cue.kind==="gust"||weather==="wind"||weather==="slant"
          ?{label:"Amount",min:-4,max:4,step:0.05}:weather==="speed"?{label:"Rain speed (px/s)",min:1,max:5000,step:5}
          :{label:cue.kind==="fade"?"Fade opacity":"Intensity",min:0,max:1,step:0.05};
        return <section className={"story-card" + (Math.min(focusedCue, sequence.length - 1) === index ? " gp-focused-card" : "")}
          key={index} aria-label={`Cue ${index+1}`} onFocus={() => setFocusedCue(index)}>
          <div className="story-action-row"><h3>Cue {index+1}</h3>
            <button disabled={index===0} aria-label={`Move cue ${index+1} up`} onClick={()=>reorder(index,-1)}>Move up</button>
            <button disabled={index===sequence.length-1} aria-label={`Move cue ${index+1} down`} onClick={()=>reorder(index,1)}>Move down</button>
            <button disabled={sequence.length===1} onClick={()=>change(draft=>{draft.sequences[id].splice(index,1);})}>Remove cue</button>
          </div>
          <label className="field">Cue type<select aria-label="Cue type" value={cue.kind} onChange={event=>{
            const kind=event.target.value as CueKind;
            change(draft=>{draft.sequences[id][index]=cueOf(kind);});
          }}>{Object.entries(kinds).map(([type,title])=><option value={type} key={type}>{title}</option>)}</select></label>
          {targets&&<ChoiceField label={cue.kind==="sound"?"Sound file":cue.kind==="battle"?"Fight encounter":"Cue target"} value={cue.target??""} options={[...new Set(targets)]}
            nameOf={key=>cue.kind==="sound"?key:cue.kind==="battle"?story.combat?.encounters[key]?.name:actors.find(actor=>actor.name===key)?.displayName}
            empty={cue.kind==="camera"?"Release camera override":"Choose a target"} change={target=>{
              const actor=actors.find(item=>item.name===target);
              edit(index,cue.kind==="animation"?{target,clip:Object.keys(actor?.clips??{})[0]??""}:{target});
            }}/>}
          {cue.kind==="dialogue" && <button onClick={()=>openConversation(cue.target??"")}>{cue.target?"Edit conversation":"Create a conversation"}</button>}
          {cue.kind==="battle" && <button onClick={()=>openEncounter(cue.target??"")}>{cue.target?"Edit fight encounter":"Set up a fight"}</button>}
          {cue.kind==="sound"&&<button disabled={importing} onClick={async()=>{
            setImporting(true);
            try {const target=await importSound();if(target)edit(index,{target});}
            finally {setImporting(false);}
          }}>Import WAV</button>}
          {cue.kind==="animation"&&(clips.length?
            <ChoiceField label="Clip" value={cue.clip??""} options={clips} empty="Choose a clip" change={clip=>edit(index,{clip})}/>:
            <label className="field">Clip name<input value={cue.clip??""} onChange={event=>edit(index,{clip:event.target.value})}/></label>)}
          {cue.kind==="move"&&<div className="story-fields">
            <Num label="Destination X" value={cue.x??0} change={x=>edit(index,{x})}/>
            <Num label="Destination Y" value={cue.y??0} change={y=>edit(index,{y})}/>
          </div>}
          {["light","weather","gust","shake","fade"].includes(cue.kind)&&<Num {...valueType} value={cue.value??0} change={value=>edit(index,{value})}/>}
          {timed.has(cue.kind)&&<Num label="Duration (s)" value={cue.seconds??0} min={0} max={60} step={0.05} change={seconds=>edit(index,{seconds})}/>}
        </section>;
      })}
    </div></WorkspaceInspector>}
  </>;
}
