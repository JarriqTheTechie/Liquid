import { useState } from "react";
import { clone, uid, type Level } from "./data";
import { Num } from "./Num";
import { TaskDisclosure } from "./TaskDisclosure";
import {RoomPaths, ShootingMarkers} from "./RoomPaths";
import {placementHint, type Placement} from "./scenePaths";
import type {SceneSelection} from "./scenePaths";
import type { Camera, Frame, Interaction, RGB, Scenery, Story, StoryRoom as Room, Weather } from "./storyData";
import {namesUsed, type RuleDocument} from "./ruleData";
import {RemoveStoryRecord, ruleUses, sequenceUses} from "./StoryRemoval";

import { ChoiceField, FlagField, type FlagChoices } from "./StoryChoices";

export function CheckField({label,value,change}: {label:string; value:boolean; change:(value:boolean)=>void}) {
  return <label className="story-checkbox"><input type="checkbox" checked={value} onChange={event=>change(event.target.checked)} />{label}</label>;
}

function Geometry({value, change, prefix = ""}: {value:Frame; change:(patch:Partial<Frame>)=>void; prefix?:string}) {
  return <div className="story-fields">
    <Num label={prefix+"X"} value={value.x} change={x=>change({x})} />
    <Num label={prefix+"Y"} value={value.y} change={y=>change({y})} />
    <Num label={prefix+"Width"} value={value.width} min={1} change={width=>change({width})} />
    <Num label={prefix+"Height"} value={value.height} min={1} change={height=>change({height})} />
  </div>;
}

function CameraFields({camera,doc,change}: {camera:Camera; doc:Level; change:(patch:Partial<Camera>)=>void}) {
  return <>
    <label className="field">Camera mode<select value={camera.mode} onChange={event=>change({mode:event.target.value as Camera["mode"]})}>
      <option value="fixed">Fixed shot</option><option value="follow">Bounded follow</option>
    </select></label>
    <Geometry value={{x:camera.x??0,y:camera.y??0,width:camera.width??doc.width-(camera.x??0),height:camera.height??doc.height-(camera.y??0)}} change={change} />
    <Num label="Zoom" value={camera.zoom??1} min={1} step={0.05} change={zoom=>change({zoom})} />
    {camera.mode==="follow"&&<Num label="Follow view height (px)" value={camera.viewHeight??360} min={1} change={viewHeight=>change({viewHeight})}/>}
  </>;
}

function ColorField({label,value,change}:{label:string; value:RGB; change:(value:RGB)=>void}) {
  const hex = "#" + value.map(component=>Math.round(255*component).toString(16).padStart(2,"0")).join("");
  return <label className="field">{label}<input type="color" value={hex} onChange={event=>{
    const color = event.target.value;
    change([1,3,5].map(i=>parseInt(color.slice(i,i+2),16)/255) as RGB);
  }}/></label>;
}

const weatherFields: { key:keyof Weather; label:string; initial:number; min:number; max:number; step:number }[] = [
  {key:"density",label:"Rain density",initial:0,min:0,max:1,step:0.05},
  {key:"speed",label:"Rain speed (px/s)",initial:720,min:1,max:5000,step:10},
  {key:"slant",label:"Rain slant",initial:-0.16,min:-4,max:4,step:0.05},
  {key:"opacity",label:"Rain opacity",initial:0.55,min:0,max:1,step:0.05},
  {key:"wind",label:"Wind",initial:0,min:-4,max:4,step:0.05},
];
const sceneryFields: {key:Exclude<keyof Scenery,"entity">;label:string; min?:number;max?:number;step:number}[] = [
  {key:"parallaxX",label:"Parallax X",step:0.05},
  {key:"parallaxY",label:"Parallax Y",step:0.05},
  {key:"sway",label:"Sway (°)",min:0,max:90,step:1},
  {key:"swaySpeed",label:"Sway cycles/s",min:0,max:20,step:0.1},
  {key:"pivotX",label:"Pivot X (px)",step:1},
  {key:"pivotY",label:"Pivot Y (px)",step:1},
];

export function storyEntities(doc:Level, player?:string) {
  return doc.world2d.entities.flatMap(entity=>entity.name && entity.name!==player && ["sprite","rig"].includes(entity.kind) ? [entity.name] : []);
}

export function StoryRoom({doc,story,player,flags,change,placement,onPlace,starter,preview,onPreview,selected,onSelect,rules,openRule,openSequence}: {
  doc:Level; story:Story; player?:string; change:(action:(draft:Room)=>void)=>void;
  flags:FlagChoices; placement:Placement|null; onPlace:(mode:Placement|null)=>void;
  starter?:string; preview:string; onPreview:(id:string)=>void;
  selected:SceneSelection;onSelect:(kind:keyof SceneSelection,id:string)=>void;
  rules?:RuleDocument; openRule?:(id:string)=>void; openSequence?:(id:string)=>void;
}) {
  const room = story.rooms[doc.id] ?? {};
  const camera = room.camera ?? {mode:"follow"};
  const lights = room.lighting?.lights ?? [];
  const ambient = room.lighting?.ambient;
  const interactions = room.interactions ?? [];
  const entities = storyEntities(doc,player);
  const [selectedEntity,setEntity] = useState("");
  const unused = doc.world2d.entities.flatMap(item=>item.kind==="sprite"&&item.name&&item.name!==player&&
    !(room.scenery??[]).some(binding=>binding.entity===item.name)?[item.name]:[]);
  const entity = unused.includes(selectedEntity) ? selectedEntity : unused[0] ?? "";
  function editInteraction(index:number,patch:Partial<Interaction>) {
    change(draft=>Object.assign(draft.interactions![index],patch));
  }
  function presentationUses(kind:"camera" | "light" | "shake", id:string) {
    const actionType = kind === "light" ? "light.set" : kind === "shake" ? "prop.shake" : undefined;
    return [...sequenceUses(story,kind,id,{room:doc.id,rules,openSequence}),...ruleUses(rules,rule=>!!actionType &&
      [...rule.then,...(rule.else??[])].some(action=>action.type===actionType&&action.target===doc.id+"/"+id),openRule)];
  }
  const markerUses = (id: string) => ruleUses(rules, rule => namesUsed(rule).includes(doc.id + "/" + id), openRule);
  return <div className="story-room-fields">
    <CheckField label="Allow jumping in this room" value={room.jump??false} change={jump=>change(draft=>{draft.jump=jump;})} />
    {placement && <div className="story-action-row"><span role="status">{placementHint(placement)}</span><button onClick={()=>onPlace(null)}>Cancel placement</button></div>}
    {(starter==="sideview"||starter==="sideview-action")&&<RoomPaths {...{doc,room,player,change,placement,onPlace,preview,onPreview}}
      selected={selected.crossing} onSelect={id=>onSelect("crossing",id)}/>}
    {starter==="sideview-action"&&<ShootingMarkers {...{doc,room,change,placement,onPlace,entities,selected,onSelect}} usesFor={markerUses}/>}
    <TaskDisclosure scope="sideview.scene" name="Camera and shots" defaultOpen>
      <CameraFields camera={camera} doc={doc} change={patch=>change(draft=>{draft.camera={...camera,...patch};})}/>
      <button onClick={()=>change(draft=>{
        const shots=(draft.camera??={mode:"follow"}).shots??=[];
        shots.push({id:uid("shot",shots.map(shot=>shot.id)),x:0,y:0,width:Math.min(doc.width,160),height:doc.height,
          camera:{mode:"fixed",x:0,y:0,width:Math.min(doc.width,640),height:doc.height}});
      })}>Add shot zone</button>
      {camera.shots?.map((shot,index)=><TaskDisclosure key={shot.id} scope="sideview.shot" name={shot.id}>
        <Geometry value={shot} prefix="Zone " change={patch=>change(draft=>Object.assign(draft.camera!.shots![index],patch))}/>
        <div className="story-fields">
          <Num label="Shot priority" value={shot.priority??0} change={priority=>change(draft=>{draft.camera!.shots![index].priority=priority;})} />
          <Num label="Shot transition (s)" value={shot.duration??0} min={0} max={60} step={0.1} change={duration=>change(draft=>{draft.camera!.shots![index].duration=duration;})} />
        </div>
        <CameraFields camera={shot.camera} doc={doc} change={patch=>change(draft=>Object.assign(draft.camera!.shots![index].camera,patch))}/>
        <RemoveStoryRecord label="Remove shot zone" uses={presentationUses("camera",shot.id)}
          remove={()=>change(draft=>{draft.camera!.shots!.splice(index,1);})}/>
      </TaskDisclosure>)}
    </TaskDisclosure>
    <TaskDisclosure scope="sideview.scene" name="Lighting" summary={`${lights.length} / 8`}>
      <ColorField label="Ambient color" value={ambient?.color??[1,1,1]} change={color=>change(draft=>{(draft.lighting??={}).ambient={...ambient,color};})}/>
      <Num label="Ambient intensity" value={ambient?.intensity??1} min={0} max={1} step={0.05} change={intensity=>change(draft=>{(draft.lighting??={}).ambient={...ambient,intensity};})}/>
      <button disabled={lights.length>=8 || !!placement} onClick={()=>onPlace({kind:"light"})}>Place point light</button>
      {lights.map((light,index)=><TaskDisclosure key={light.id} scope="sideview.light" name={light.id}>
        <CheckField label="Light enabled" value={light.enabled??true} change={enabled=>change(draft=>{draft.lighting!.lights![index].enabled=enabled;})}/>
        <div className="story-fields">
          <Num label="Light X" value={light.x} change={x=>change(draft=>{draft.lighting!.lights![index].x=x;})}/>
          <Num label="Light Y" value={light.y} change={y=>change(draft=>{draft.lighting!.lights![index].y=y;})}/>
          <Num label="Radius (px)" value={light.radius} min={1} change={radius=>change(draft=>{draft.lighting!.lights![index].radius=radius;})}/>
          <Num label="Light intensity" value={light.intensity??1} min={0} max={1} step={0.05} change={intensity=>change(draft=>{draft.lighting!.lights![index].intensity=intensity;})}/>
        </div>
        <ColorField label="Light color" value={light.color??[1,1,1]} change={color=>change(draft=>{draft.lighting!.lights![index].color=color;})}/>
        <RemoveStoryRecord label="Remove light" uses={presentationUses("light",light.id)}
          remove={()=>change(draft=>{draft.lighting!.lights!.splice(index,1);})}/>
      </TaskDisclosure>)}
    </TaskDisclosure>
    <TaskDisclosure scope="sideview.scene" name="Rain and wind">
      <div className="story-fields">{weatherFields.map(({key,label,initial,min,max,step})=><Num key={key} label={label}
        value={room.weather?.[key]??initial} min={min} max={max} step={step} change={value=>change(draft=>{(draft.weather??={})[key]=value;})}/>)}</div>
    </TaskDisclosure>
    <TaskDisclosure scope="sideview.scene" name="Parallax and prop motion">
      <p className="quiet">Select artwork in the room to set Parallax in the Inspector. These advanced X and Y offsets subtract from its speed. For example, 0.2 subtracts 20 percentage points.</p>
      <ChoiceField label="Scenery sprite" value={entity} options={unused} nameOf={id=>doc.world2d.entities.find(item=>item.name===id)?.displayName} change={setEntity} empty="Choose a sprite"/>
      <button disabled={!entity} onClick={()=>change(draft=>{(draft.scenery??=[]).push({entity});})}>Add scenery motion</button>
      {room.scenery?.map((item,index)=><TaskDisclosure key={item.entity} scope="sideview.scenery" name={item.entity}>
        <div className="story-fields">{sceneryFields.map(({key,label,min,max,step})=><Num key={key} label={label}
          value={item[key]??(key==="swaySpeed"?0.6:0)} min={min} max={max} step={step} change={value=>change(draft=>{draft.scenery![index][key]=value;})}/>)}</div>
        <RemoveStoryRecord label="Remove scenery motion" uses={presentationUses("shake",item.entity)}
          remove={()=>change(draft=>{draft.scenery!.splice(index,1);})}/>
      </TaskDisclosure>)}
    </TaskDisclosure>
    <TaskDisclosure scope="sideview.scene" name="NPCs and inspections" summary={interactions.length} defaultOpen>
      <div className="story-action-row">
        <button disabled={!!placement} onClick={()=>onPlace({kind:"npc"})}>Place NPC interaction</button>
        <button disabled={!!placement} onClick={()=>onPlace({kind:"inspection"})}>Place inspection</button>
      </div>
      {interactions.map((item,index)=><TaskDisclosure key={item.id} scope="sideview.interaction" name={item.id} defaultOpen>
        <label className="field">Interaction label<input value={item.label??""} maxLength={100} onChange={event=>editInteraction(index,{label:event.target.value||undefined})}/></label>
        <ChoiceField label="NPC sprite or rig" value={item.target??""} options={entities} nameOf={id=>doc.world2d.entities.find(item=>item.name===id)?.displayName} empty="Inspection point" change={target=>editInteraction(index,{target:target||undefined})}/>
        <div className="story-fields">
          <Num label="Interaction X" value={item.x} min={0} max={doc.width} change={x=>editInteraction(index,{x})}/>
          <Num label="Interaction Y" value={item.y} min={0} max={doc.height} change={y=>editInteraction(index,{y})}/>
          <Num label="Interaction radius" value={item.radius??40} min={1} max={512} change={radius=>editInteraction(index,{radius})}/>
        </div>
        <ChoiceField label="Conversation" value={item.conversation??""} options={Object.keys(story.conversations)} empty="None"
          change={conversation=>editInteraction(index,conversation?{conversation,sequence:undefined}:{conversation:undefined})}/>
        <ChoiceField label="Sequence" value={item.sequence??""} options={Object.keys(story.sequences)} empty="None"
          change={sequence=>editInteraction(index,sequence?{sequence,conversation:undefined}:{sequence:undefined})}/>
        <FlagField key={item.id} label="Required flag" value={item.flag??""} flags={flags} empty="None"
          change={flag=>editInteraction(index,flag?{flag}:{flag:undefined,value:undefined})}/>
        {item.flag && <CheckField label="Flag must be set" value={item.value??true} change={value=>editInteraction(index,{value})}/>}
        <div className="story-action-row">
          <button disabled={!!placement} onClick={()=>onPlace({kind:"move-interaction",id:item.id})}>Move marker</button>
          <RemoveStoryRecord label="Remove interaction" uses={markerUses(item.id)}
            remove={()=>change(draft=>{draft.interactions!.splice(index,1);delete draft.depth?.interactions?.[item.id];})}/>
        </div>
      </TaskDisclosure>)}
    </TaskDisclosure>
  </div>;
}

export const roomDraft = (story:Story,id:string,action:(draft:Room)=>void) => {
  const draft = clone(story);
  action(draft.rooms[id]??={});
  return draft;
};
