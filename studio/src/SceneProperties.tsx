import { useEffect, useState, type ReactNode } from "react";
import {SamplingField} from "./ArtProfile";
import {PolygonEditor} from "./PolygonEditor";
import {meshFromOutline} from "./polygonArt";
import { invoke, loadImage, transform, type Level, type Project, type RoomCollider, type XY } from "./data";
import { Icon } from "./Icon";
import type { Camera, Frame, StoryRoom } from "./storyData";
import { TaskDisclosure } from "./TaskDisclosure";
import type { ViewportSelection } from "./viewportItems";
import {colliderOwner, editableColliderPose, editableEntityPose} from "./roomPhysics";
import {previewSceneBranches} from "./sceneBranches";
import "./scene-properties.css";

type Props = {
  doc: Level;
  storyRoom?: StoryRoom;
  selection: ViewportSelection | null;
  project: Project;
  edit: (change: (draft: Level) => void, changeRoom?: (room: StoryRoom) => void) => void;
  editStory: (change: (draft: StoryRoom) => void) => void;
  openArtwork?: (index: number) => void;
  openAnimation?: (index: number) => void;
  aspectLocked:boolean;
  setAspectLocked:(value:boolean)=>void;
  openDetails: (selection: ViewportSelection) => void;
};

type NumberProps = {
  label: string;
  tag?: string;
  value: number;
  set: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  nonzero?: boolean;
  integer?: boolean;
};

function NumberCell({label,tag,value,set,min,max,step=1,nonzero,integer}: NumberProps) {
  const [draft,setDraft] = useState<string | null>(null);
  return <label className="scene-property-cell">
    {tag && <span aria-hidden="true">{tag}</span>}
    <input type="number" aria-label={label} title={label} min={min} max={max} step={step}
      value={draft ?? value} data-commit-on-save="true"
      onFocus={event=>setDraft(event.currentTarget.value)}
      onChange={event=>setDraft(event.currentTarget.value)}
      onBlur={event=>{
        const next=event.currentTarget.valueAsNumber;
        setDraft(null);
        if (Number.isFinite(next) && next!==value && (!nonzero || next!==0) &&
          (!integer || Number.isInteger(next)) && (min===undefined || next>=min) && (max===undefined || next<=max)) set(next);
      }}
      onKeyDown={event=>{
        if (event.key==="Escape") {
          event.preventDefault();
          event.stopPropagation();
          event.currentTarget.value=String(value);
          event.currentTarget.blur();
        } else if (event.key==="Enter") event.currentTarget.blur();
      }}/>
  </label>;
}

function Row({label,children}: {label:string;children:ReactNode}) {
  return <div className="scene-property-row"><span>{label}</span><div className="scene-property-values">{children}</div></div>;
}

function Scalar(props: NumberProps) {
  return <Row label={props.label}><NumberCell {...props}/></Row>;
}

const collisionGroups = [[1n,"Characters"],[2n,"Ground & obstacles"],[4n,"Triggers"]] as const;

export function CollisionCategories({layer=1,mask=-1,change}: {
  layer?:number; mask?:number; change:(key:"layer"|"mask",value:number)=>void;
}) {
  return <>{(["layer","mask"] as const).map(key=>{
    const value=key==="layer"?layer:mask;
    const bits=BigInt(Number.isInteger(value)?value:0);
    return <fieldset className="collision-groups" key={key}><legend>{key==="layer"?"Object belongs to":"Collides with"}</legend>
      {collisionGroups.map(([bit,name])=><label key={name}><input type="checkbox"
        checked={Boolean(bits & bit)} disabled={!Number.isSafeInteger(value)}
        onChange={()=>change(key,Number(bits ^ bit))}/>{name}</label>)}
      {Boolean(bits & ~7n)&&<small>Also includes custom groups.</small>}
    </fieldset>;
  })}
    <details><summary>Advanced collision settings</summary>
      <Scalar label="Collision layer" min={0} integer value={layer} set={v=>change("layer",v)}/>
      <Scalar label="Collision mask" integer value={mask} set={v=>change("mask",v)}/>
      <small>A mask of −1 includes every group.</small>
    </details></>;
}

function Pair({label,value,set,axes=["X","Y"],names=[label+" X",label+" Y"],min,max,nonzero,step}: {
  label:string;value:XY;set:(axis:keyof XY,value:number)=>void;axes?:[string,string];names?:[string,string];
  min?:number;max?:Partial<XY>;nonzero?:boolean;step?:number;
}) {
  return <Row label={label}>{(["x","y"] as const).map((axis,index)=><NumberCell key={axis} value={value[axis]}
    min={min} max={max?.[axis]} step={step} nonzero={nonzero} label={names[index]} tag={axes[index]} set={next=>set(axis,next)}/>)}</Row>;
}

function Size({width,height,update,min,max}: {
  width:number;height:number;update:(key:"width"|"height",value:number)=>void;min:number;max?:Partial<XY>;
}) {
  return <Pair label="Size" axes={["W","H"]} names={["Width","Height"]} value={{x:width,y:height}}
    set={(axis,next)=>update(axis==="x"?"width":"height",next)} min={min} max={max}/>;
}

function Bounds({value,update,doc}: {value:Frame;update:(patch:Partial<Frame>)=>void;doc:Level}) {
  return <>
    <Pair label="Position" value={value} set={(axis,next)=>update({[axis]:next})} min={0}
      max={{x:doc.width-value.width,y:doc.height-value.height}}/>
    <Size width={value.width} height={value.height} min={.001} max={{x:doc.width-value.x,y:doc.height-value.y}}
      update={(key,next)=>update({[key]:next})}/>
  </>;
}

export function RoomSize({doc,resize}:{doc:Level;resize:(w:number,h:number)=>void}){
  const [width,setWidth]=useState(String(doc.width)),[height,setHeight]=useState(String(doc.height));
  return <form onSubmit={event=>{event.preventDefault();resize(Number(width),Number(height));}}>
    <div className="two-col">
      <label className="field">Room width (px)<input required type="number" min={Math.min(128,doc.width)} max={Math.max(8192,doc.width)} value={width} onChange={e=>setWidth(e.target.value)}/></label>
      <label className="field">Room height (px)<input required type="number" min={Math.min(96,doc.height)} max={Math.max(8192,doc.height)} value={height} onChange={e=>setHeight(e.target.value)}/></label>
    </div>
    <button disabled={Number(width)===doc.width && Number(height)===doc.height}>Apply room size</button>
  </form>;
}

function Appearance({doc,project,edit,index}:Pick<Props,"doc"|"project"|"edit"> & {index:number}){
  const node=doc.world2d.entities[index];
  const [materials,setMaterials]=useState<string[]>([]);
  useEffect(()=>{
    let active=true;
    void invoke<{files:string[]}>("materialLibrary",{projectPath:project.path}).then(r=>{if(active)setMaterials(r.files);},()=>{});
    return ()=>{active=false;};
  },[project.path]);
  const refresh=()=>invoke<{files:string[]}>("materialLibrary",{projectPath:project.path}).then(r=>setMaterials(r.files),()=>{});
  function choice(label:string,key:"texture"|"normal_map"|"material"|"canvas_layer",options:string[],fallback:string){
    const value=node[key]??"";
    return <label className="field">{label}<select value={value} onFocus={key==="material"?refresh:undefined}
      onChange={e=>edit(d=>{const target=d.world2d.entities[index];if(e.target.value)target[key]=e.target.value;else delete target[key];})}>
      <option value="" disabled={key==="texture"}>{fallback}</option>
      {[...new Set([...options,...(value?[value]:[])])].map(file=><option key={file} value={file}>{file}</option>)}
    </select></label>;
  }
  return <TaskDisclosure scope="scene.appearance" name="Appearance">
    {node.kind==="sprite" && choice("Image","texture",project.assets,"Choose image")}
    <SamplingField label="Image sharpness" value={node.sampling} change={value=>edit(d=>{d.world2d.entities[index].sampling=value;})}/>
    {choice("Material","material",materials,"Default material")}
    {choice("Normal map","normal_map",project.assets.filter(f=>/\.(png|svg)$/i.test(f)),"Flat surface")}
    {choice("Canvas layer","canvas_layer",doc.world2d.rendering?.layers?.map(l=>l.name)??[],"Default layer")}
    {node.kind==="sprite" && <>
      <Pair label="Pivot" names={["Pivot x","Pivot y"]} value={node.pivot??{x:.5,y:.5}} step={.05}
        set={(axis,value)=>edit(d=>{(d.world2d.entities[index].pivot??={x:.5,y:.5})[axis]=value;})}/>
      <div className="inline">{(["flip_x","flip_y"] as const).map((key,i)=><label className="check" key={key}>
        <input type="checkbox" checked={!!node[key]} onChange={e=>edit(d=>{d.world2d.entities[index][key]=e.target.checked;})}/>
        {i?"Flip Y":"Flip X"}</label>)}</div>
    </>}
  </TaskDisclosure>;
}

// Keep scenery above the room backdrop (-20) and behind playable structures.
const depths = [
  {label:"Sky", percent:0, layer:-19},
  {label:"Moon and clouds", percent:5, layer:-18},
  {label:"Distant buildings", percent:20, layer:-16},
  {label:"Nearby buildings", percent:50, layer:-12},
  {label:"Gameplay", percent:100, layer:2},
  {label:"Foreground", percent:115, layer:10},
];

function Parallax({doc,storyRoom,edit,index}:Pick<Props,"doc"|"storyRoom"|"edit"> & {index:number}) {
  const node=doc.world2d.entities[index];
  const canvas=doc.world2d.rendering?.layers?.find(layer=>layer.name===node.canvas_layer);
  const motion=storyRoom?.scenery?.find(item=>item.entity===node.name);
  const legacy=motion?.parallaxX!==undefined || motion?.parallaxY!==undefined;
  function speed(axis:"x"|"y") {
    const scroll=canvas?.space==="screen"?0:canvas?.scroll?.[axis]??1;
    const offset=motion?.[axis==="x"?"parallaxX":"parallaxY"]??0;
    return Number(((scroll*(node.parallax??1)-offset)*100).toFixed(4));
  }
  const x=speed("x"), y=speed("y");
  const preset=x===y?depths.find(d=>d.percent===x):undefined;
  function apply(percent:number,order?:number) {
    edit(draft=>{
      const target=draft.world2d.entities[index];
      delete target.canvas_layer;
      if(percent===100)delete target.parallax;
      else target.parallax=percent/100;
      if(order!==undefined) target.layer=order;
    },legacy?room=>{
      const prop=room.scenery?.find(item=>item.entity===node.name);
      if(prop){delete prop.parallaxX;delete prop.parallaxY;}
    }:undefined);
  }
  return <div className="scene-parallax" role="group" aria-label="Parallax">
    <label>Parallax
      <select aria-label="Parallax preset" value={preset?.percent??""} onChange={event=>{
        const depth=depths.find(d=>String(d.percent)===event.target.value);
        if(depth)apply(depth.percent,depth.layer);
      }}>
        {!preset&&<option value="" disabled>Custom</option>}
        {depths.map(d=><option key={d.percent} value={d.percent}>{d.label} · {d.percent}%</option>)}
      </select>
    </label>
    <div><span>Speed (%)</span>
      <NumberCell label="Parallax speed (%)" value={x} step={1} min={0} set={n=>apply(n)}/>
    </div>
    <small>{canvas ? `Editing moves this object off “${canvas.name}”. ` : ""}
      {x!==y ? `X ${x}%, Y ${y}%. Editing sets both axes.` :
        "Presets set draw order. Edit speed for finer control."}</small>
  </div>;
}

function EntityProperties({doc,project,storyRoom,edit,openArtwork,openAnimation,index,aspectLocked,setAspectLocked}: Props & {index:number}) {
  const node = doc.world2d.entities[index];
  const pose = doc.world2d.transforms[node.transform];
  const source = node.texture ?? node.rig ?? node.tileset?.texture;
  const imageURL = source ? project.assetURLs[source] : undefined;
  const [image,setImage] = useState<{url:string;size:XY}>();
  const region = node.clips?.[node.initial_clip??""]?.frames[0]?.region ?? node.region;
  useEffect(()=>{
    if (node.kind!=="sprite" || node.size || region || !imageURL) return;
    let active = true;
    void loadImage(imageURL).then(asset=>{
      if (active && asset.naturalWidth && asset.naturalHeight)
        setImage({url:imageURL,size:{x:asset.naturalWidth,y:asset.naturalHeight}});
    },()=>{});
    return ()=>{active=false;};
  },[node.kind,node.size,region,imageURL]);
  function editPose(change: (value: Level["world2d"]["transforms"][number])=>void) {
    edit(draft=>{
      change(editableEntityPose(draft,index));
    });
  }
  const size=node.size ?? (region ? {x:region.width,y:region.height} : image?.url===imageURL ? image?.size : undefined);
  const artworkLabel=node.kind==="tile_layer"?"Tileset":node.kind==="rig"?"Rig":"Sprite";
  const openSource=()=>node.kind==="rig"?openAnimation?.(index):openArtwork?.(index);
  return <>
    <TaskDisclosure scope={`scene.entity.${node.kind}`} name="Transform" defaultOpen>
      {pose && <>
        <Pair label={pose.parent===undefined?"Position":"Local position"} names={["Position X","Position Y"]}
          value={pose.position??{x:0,y:0}} set={(axis,next)=>editPose(value=>{value.position={x:0,y:0,...value.position,[axis]:next};})}/>
        <Scalar label="Rotation (°)" value={pose.rotation_degrees??0} set={next=>editPose(value=>{value.rotation_degrees=next;})}/>
        <Pair label="Scale" value={pose.scale??{x:1,y:1}} step={.05} nonzero
          set={(axis,next)=>editPose(value=>{value.scale={x:1,y:1,...value.scale,[axis]:next};})}/>
      </>}
      {node.kind==="sprite" && size && <Pair label="World size" axes={["W","H"]} names={["World width","World height"]}
        value={size} min={.001} step={.5} set={(axis,next)=>edit(draft=>{
          const entity=draft.world2d.entities[index];
          if(entity){
            const other=axis==="x"?"y":"x";
            entity.size={...size,[axis]:next,[other]:aspectLocked?size[other]*next/size[axis]:size[other]};
          }
        })}/>}
      {node.kind==="sprite" && <label className="check"><input type="checkbox" checked={aspectLocked}
        onChange={event=>setAspectLocked(event.target.checked)}/>Lock aspect ratio</label>}
      <Scalar label="Draw order" value={node.layer??0} integer set={next=>edit(draft=>{
        const entity=draft.world2d.entities[index]; if(entity) entity.layer=next;
      })}/>
    </TaskDisclosure>
    {(node.kind==="sprite" || node.kind==="tile_layer") && <>
      <Parallax doc={doc} storyRoom={storyRoom} edit={edit} index={index}/>
      <Appearance doc={doc} project={project} edit={edit} index={index}/>
    </>}
    {source && <Row label={artworkLabel}>
      <button type="button" className="scene-property-source" title={source} onClick={openSource}
        aria-label={node.kind==="rig"?"Open rig":"Open artwork"} disabled={node.kind==="rig"?!openAnimation:!openArtwork}>
        <Icon name={node.kind==="rig"?"rig":"asset"} size={13}/><span>{source.split("/").at(-1)}</span>
      </button>
    </Row>}
    {node.kind==="sprite"&&source?.toLowerCase().endsWith(".png")&&imageURL&&
      <PolygonEditor key={source} url={imageURL} region={node.region} mesh={node.polygon}
        change={value=>edit(draft=>{const entity=draft.world2d.entities[index];if(value)entity.polygon=value;else delete entity.polygon;})}/>}
    {(node.kind==="sprite" || node.kind==="rig")&&openAnimation&&<Row label="Animation">
      <button type="button" className="scene-property-details" onClick={()=>openAnimation(index)}>
        <Icon name="film" size={13}/>Edit animation
      </button>
    </Row>}
    {(node.kind==="sprite" || node.kind==="rig") && project.config.starter==="empty-2d" &&
      !doc.world2d.entities.some(actor=>actor.motion?.input==="player") &&
      <button type="button" onClick={()=>edit(draft=>{
        const config = project.config;
        draft.world2d.entities[index].motion = {mode:config.movementFamily==="platformer"?"platformer":"top-down",
          input:"player", speed:config.movementPresets[config.movementPreset].speed, cell:32, target:""};
      })}>Make this the player</button>}
    {(node.kind==="sprite" || node.kind==="rig") && <TaskDisclosure scope="scene.motion" name="Movement controller">
      <label className="field">Movement<select value={node.motion?.mode??""} onChange={event=>edit(d=>{
        const actor=d.world2d.entities[index],mode=event.target.value;
        if(mode==="top-down" || mode==="platformer")
          actor.motion={input:"player",speed:140,cell:32,target:"",...actor.motion,mode};
        else delete actor.motion;
      })}><option value="">Use scene default</option><option value="top-down">Top-down</option><option value="platformer">Platformer</option></select></label>
      {node.motion && <>
        <label className="field">Driven by<select value={node.motion.input} onChange={event=>edit(d=>{
          const motion=d.world2d.entities[index].motion!;
          motion.input=event.target.value as typeof motion.input;
          if(motion.input==="follow" && !motion.target)motion.target=doc.world2d.entities.find((item,i)=>i!==index&&item.name)?.name??"";
        })}><option value="player">Player input</option><option value="idle">No input</option>
          <option value="follow" disabled={!doc.world2d.entities.some((n,i)=>i!==index&&n.name)}>Follow actor</option></select></label>
        <Scalar label="Speed (px/s)" value={node.motion.speed} min={.01} set={value=>edit(d=>{d.world2d.entities[index].motion!.speed=value;})}/>
        {node.motion.input==="follow" && <>
          <label className="field">Follow target<select value={node.motion.target} onChange={event=>edit(d=>{d.world2d.entities[index].motion!.target=event.target.value;})}>
            {doc.world2d.entities.map((n,i)=>i!==index&&n.name?<option key={i}>{n.name}</option>:null)}</select></label>
          {node.motion.mode==="top-down" && <Scalar label="Navigation grid (px)" min={1} value={node.motion.cell} set={v=>edit(d=>{d.world2d.entities[index].motion!.cell=v;})}/>}
        </>}
      </>}
    </TaskDisclosure>}
  </>;
}

export function InstanceOverrides({doc,project,edit,index}:Pick<Props,"doc"|"project"|"edit"> & {index:number}){
  const instance=doc.world2d.entities[index], asset=project.sceneAssets?.[instance.scene_asset??""];
  const [chosen,setMember]=useState("$root");
  const [materials,setMaterials]=useState<string[]>([]);
  useEffect(()=>{
    let active=true;
    invoke<{files:string[]}>("materialLibrary",{projectPath:project.path}).then(r=>{if(active)setMaterials(r.files);}).catch(()=>{});
    return ()=>{active=false;};
  },[project.path]);
  if(!asset)return null;
  const resolved=previewSceneBranches({...doc,world2d:asset.world2d},project.sceneAssets).level.world2d.entities;
  const targets=resolved.map((node,i)=>({node,key:i?node.name??String(i):"$root"}));
  const target=targets.find(item=>item.key===chosen)??targets[0];
  if(!target)return null;
  const {node:base,key:member}=target;
  const current=instance.overrides?.[member]??{};
  const change=(patch:typeof current)=>edit(draft=>{
    const owner=draft.world2d.entities[index];
    (owner.overrides??={})[member]={...owner.overrides?.[member],...patch};
  });
  return <TaskDisclosure scope="scene.instance" name="Instance overrides" defaultOpen>
    <Row label="Member"><select aria-label="Instance member" value={member} onChange={e=>setMember(e.target.value)}>
      {targets.map(({key,node})=><option key={key} value={key}>{key==="$root"?"Root":node.name??key}</option>)}</select></Row>
    <Row label="Visible"><input type="checkbox" aria-label="Instance member visible" checked={current.visible??base.visible??true}
      onChange={e=>change({visible:e.target.checked})}/></Row>
    <Scalar label="Instance draw order" integer value={current.layer??base.layer??0} set={layer=>change({layer})}/>
    {base.kind==="sprite"&&<>
      <Scalar label="Instance opacity" min={0} max={1} step={.05} value={current.opacity??base.opacity??1} set={opacity=>change({opacity})}/>
      <Row label="Texture"><select aria-label="Instance texture" value={current.texture??base.texture??""}
        onChange={e=>change({texture:e.target.value})}>{project.assets.map(file=><option key={file} value={file}>{file}</option>)}</select></Row>
    </>}
    {["sprite","tile_layer"].includes(base.kind)&&<Row label="Material"><select aria-label="Instance material"
      value={"material" in current?current.material??"":"inherit"} onChange={e=>{
        if(e.target.value==="inherit")edit(d=>{delete d.world2d.entities[index].overrides?.[member]?.material;});
        else change({material:e.target.value||null});
      }}><option value="inherit">Use source material</option><option value="">Default shader</option>
      {Array.from(new Set([...materials,...(current.material?[current.material]:[])])).map(file=><option key={file}>{file}</option>)}</select></Row>}
    {!!Object.keys(current).length&&<button type="button" onClick={()=>edit(d=>{
      const node=d.world2d.entities[index];delete node.overrides![member];
      if(!Object.keys(node.overrides!).length)delete node.overrides;
    })}>Reset member overrides</button>}
  </TaskDisclosure>;
}

export function PolygonVertices({points,convex,change}:{points:XY[];convex:boolean;change:(points:XY[])=>void}){
  const show=(vertices:XY[])=>vertices.map(p=>p.x+", "+p.y).join("\n");
  const [text,setText]=useState<string>();
  const [issue,setIssue]=useState("");
  return <><label>Vertices (x, y)<textarea rows={5} aria-label="Polygon vertices" value={text??show(points)}
    onChange={event=>{setText(event.target.value);setIssue("");}}/></label>
    <button type="button" disabled={text===undefined} onClick={()=>{
      const rows=text!.trim().split(/\r?\n/).map(line=>line.split(",").map(s=>s.trim()));
      if(rows.length<3||rows.length>128||rows.some(row=>row.length!==2||row.some(n=>!n||!Number.isFinite(Number(n))))){
        setIssue("Enter 3 to 128 points, one x, y pair per line.");return;
      }
      const vertices=rows.map(([x,y])=>({x:Number(x),y:Number(y)}));
      const turns=vertices.map((b,i)=>{
        const a=vertices[(i+vertices.length-1)%vertices.length],c=vertices[(i+1)%vertices.length];
        return (b.x-a.x)*(c.y-b.y)-(b.y-a.y)*(c.x-b.x);
      });
      if(turns.some(turn=>Math.abs(turn)<=1e-9)){setIssue("Remove repeated or collinear vertices.");return;}
      if(convex && turns.some(turn=>Math.sign(turn)!==Math.sign(turns[0]))){
        setIssue("A convex polygon cannot have inward corners.");return;
      }
      try{meshFromOutline(vertices);}catch(error){setIssue(error instanceof Error?error.message:String(error));return;}
      change(vertices);setText(undefined);setIssue("");
    }}>Apply vertices</button>{issue&&<span role="status">{issue}</span>}</>;
}

function ColliderProperties({doc,index,edit,project}:Pick<Props,"doc"|"project"|"edit">&{index:number}) {
  const world=doc.world2d, collider=world.colliders![index];
  const owner=world.entities[colliderOwner(doc,collider)];
  const character=owner && (owner.motion || owner.name===project.definition?.player ||
    Object.values(project.story?.combat?.fighters??{}).some(f=>f.entity===owner.name));
  const local=collider.transform===owner?.transform ? {} : world.transforms[collider.transform];
  const matrix=transform(doc,collider.transform);
  const sx=Math.hypot(matrix.a,matrix.b), sy=Math.hypot(matrix.c,matrix.d);
  const uniform=Math.abs(sx-sy)<=Math.max(sx,sy)*1e-8;
  const set=(change:(row:RoomCollider)=>void)=>edit(draft=>change(draft.world2d.colliders![index]));
  return <TaskDisclosure scope="scene.collider" name="Shape" defaultOpen>
    <Row label="Owner"><span>{owner?.name??owner?.kind??"Scene entity"}</span></Row>
    <Row label="Shape"><select aria-label="Collision shape" value={collider.shape.kind} onChange={event=>{
      const kind=event.target.value;
      set(row=>{
        const old=row.shape;
        const w="width" in old?old.width:"radius" in old?2*old.radius:Math.max(...old.points.map(p=>p.x))-Math.min(...old.points.map(p=>p.x));
        const h="height" in old?old.height:"radius" in old?2*old.radius:Math.max(...old.points.map(p=>p.y))-Math.min(...old.points.map(p=>p.y));
        const radius=Math.min(w,h)/2;
        if(kind==="box")row.shape={kind,width:w,height:h};
        else if(kind==="circle")row.shape={kind,radius};
        else if(kind==="capsule")row.shape={kind,radius:Math.min(radius,h/4),height:h};
        else if(kind==="convex"||kind==="polygon")row.shape={kind,points:
          [{x:-w/2,y:-h/2},{x:w/2,y:-h/2},{x:w/2,y:h/2},{x:-w/2,y:h/2}]};
        if(kind!=="box")delete row.one_way;
      });
    }}><option value="box">Box</option><option value="circle" disabled={!uniform}>Circle</option>
      <option value="capsule" disabled={!uniform}>Capsule</option><option value="convex">Convex polygon</option>
      <option value="polygon">Polygon</option></select></Row>
    {collider.shape.kind==="box"
      ? <Size width={collider.shape.width} height={collider.shape.height} min={.001}
          update={(key,value)=>set(row=>{if(row.shape.kind==="box") row.shape[key]=value;})}/>
      : "radius" in collider.shape?<Scalar label="Radius" min={.001} max={collider.shape.kind==="capsule"?collider.shape.height/2:undefined} value={collider.shape.radius}
          set={value=>set(row=>{if("radius" in row.shape) row.shape.radius=value;})}/>
      : <PolygonVertices points={collider.shape.points} convex={collider.shape.kind==="convex"}
          change={points=>set(row=>{if("points" in row.shape)row.shape.points=points;})}/>}
    {collider.shape.kind==="capsule"&&<Scalar label="Height" min={2*collider.shape.radius} value={collider.shape.height}
      set={height=>set(row=>{if(row.shape.kind==="capsule")row.shape.height=height;})}/>}
    <Pair label={collider.transform===owner?.transform || local.parent===owner?.transform?"Offset":"Local position"}
      names={["Collider X","Collider Y"]} value={local.position??{x:0,y:0}}
      set={(axis,value)=>edit(draft=>{const pose=editableColliderPose(draft,index);pose.position={x:0,y:0,...pose.position,[axis]:value};})}/>
    <CollisionCategories layer={collider.layer} mask={collider.mask} change={(key,value)=>set(row=>{row[key]=value;})}/>
    {collider.role!=="character" && !collider.sensor && !collider.one_way &&
      <Row label="Dynamic body"><input aria-label="Dynamic body" type="checkbox" checked={!!collider.body}
        disabled={!collider.body&&(!!character || world.colliders!.some(row=>row!==collider&&row.entity===collider.entity&&(!!row.body||row.role==="character")))}
        onChange={event=>{const checked=event.target.checked;set(row=>{
          if(checked){
            row.body={};
            // Studio's default solid is an obstacle for layer 1. A moving body must also collide with those obstacles.
            if(row.layer===2 && row.mask===1){row.layer=3;row.mask=3;}
          }else delete row.body;
        });}}/></Row>}
    {collider.body&&<>
      <Scalar label="Mass" min={.001} value={collider.body.mass??1} set={mass=>set(row=>{row.body!.mass=mass;})}/>
      <Pair label="Gravity" value={collider.body.gravity??{x:0,y:980}} set={(axis,v)=>set(row=>{row.body!.gravity={x:0,y:980,...row.body!.gravity,[axis]:v};})}/>
      <Pair label="Initial velocity" value={collider.body.velocity??{x:0,y:0}} set={(axis,v)=>set(row=>{row.body!.velocity={x:0,y:0,...row.body!.velocity,[axis]:v};})}/>
      <Scalar label="Restitution" min={0} max={1} step={.05} value={collider.body.restitution??0} set={v=>set(row=>{row.body!.restitution=v;})}/>
      <Scalar label="Friction" min={0} max={1} step={.05} value={collider.body.friction??.4} set={v=>set(row=>{row.body!.friction=v;})}/>
    </>}
    {collider.role!=="character" && !collider.body && <>
      <Row label="Trigger"><input aria-label="Trigger" type="checkbox" checked={!!collider.sensor}
        onChange={event=>{const checked=event.target.checked;set(row=>{row.sensor=checked;if(checked) delete row.one_way;});}}/></Row>
      {collider.shape.kind==="box" && !collider.sensor &&
        <Row label="One-way platform"><input aria-label="One-way platform" type="checkbox" checked={!!collider.one_way}
          onChange={event=>{const checked=event.target.checked;set(row=>{row.one_way=checked;});}}/></Row>}
    </>}
  </TaskDisclosure>;
}

function StoryProperties({doc,selection,room,edit}: {doc:Level;selection:ViewportSelection;room:StoryRoom;edit:Props["editStory"]}) {
  function change<T extends object>(find:(draft:StoryRoom)=>T|undefined,patch:Partial<T>) {
    edit(draft=>{const target=find(draft);if(target)Object.assign(target,patch);});
  }
  function position<T extends XY>(label:string,item:T,patch:(patch:Partial<XY>)=>void) {
    return <Pair label={label} value={item} min={0} max={{x:doc.width,y:doc.height}} set={(axis,next)=>patch({[axis]:next})}/>;
  }
  if(selection.kind==="camera") {
    const camera=room.camera??{mode:"follow" as const};
    const x=camera.x??0,y=camera.y??0;
    const patch=(values:Partial<Camera>)=>edit(draft=>{draft.camera={...draft.camera??{mode:"follow"},...values};});
    return <>
      <label className="field">Camera mode<select value={camera.mode} onChange={e=>patch({mode:e.target.value as Camera["mode"]})}>
        <option value="fixed">Fixed shot</option><option value="follow">Bounded follow</option></select></label>
      <Bounds value={{x,y,width:camera.width??doc.width-x,height:camera.height??doc.height-y}} doc={doc} update={patch}/>
      <Scalar label="Zoom" min={1} step={.05} value={camera.zoom??1} set={zoom=>patch({zoom})}/>
      {camera.mode==="follow"&&<Scalar label="View height" min={.001} value={camera.viewHeight??360} set={viewHeight=>patch({viewHeight})}/>}
    </>;
  }
  if(!("id" in selection)) return null;
  const {id}=selection;
  switch(selection.kind) {
    case "shot": {
      const find=(source:StoryRoom)=>source.camera?.shots?.find(item=>item.id===id),shot=find(room);
      return shot&&<>
        <Bounds value={shot} doc={doc} update={patch=>change(find,patch)}/>
        <Scalar label="Priority" value={shot.priority??0} set={priority=>change(find,{priority})}/>
        <Scalar label="Transition (s)" min={0} max={60} step={.1} value={shot.duration??0} set={duration=>change(find,{duration})}/>
      </>;
    }
    case "light": {
      const find=(source:StoryRoom)=>source.lighting?.lights?.find(item=>item.id===id),light=find(room);
      return light&&<>
        <Pair label="Position" value={light} set={(axis,next)=>change(find,{[axis]:next})}/>
        <Scalar label="Radius" min={1} value={light.radius} set={radius=>change(find,{radius})}/>
        <Scalar label="Intensity" min={0} max={1} step={.05} value={light.intensity??1} set={intensity=>change(find,{intensity})}/>
      </>;
    }
    case "interaction": {
      const find=(source:StoryRoom)=>source.interactions?.find(item=>item.id===id),interaction=find(room);
      return interaction&&<>
        {position("Position",interaction,patch=>change(find,patch))}
        <Scalar label="Radius" min={1} max={512} value={interaction.radius??40} set={radius=>change(find,{radius})}/>
      </>;
    }
    case "crossing": {
      const find=(source:StoryRoom)=>source.depth?.crossings.find(item=>item.id===id),crossing=find(room);
      return crossing&&<>
        {(["near","far"] as const).map(end=><Pair key={end} label={end==="near"?"Near end":"Far end"} value={crossing[end]}
          min={0} max={{x:doc.width,y:doc.height}} set={(axis,next)=>edit(draft=>{
            const item=find(draft);if(!item)return;
            const point={...item[end],[axis]:next}, opposite=item[end==="near"?"far":"near"];
            if (point.x!==opposite.x||point.y!==opposite.y) item[end]=point;
          })}/>)}
        <Scalar label="Radius" min={1} max={512} value={crossing.radius??40} set={radius=>change(find,{radius})}/>
        <Scalar label="Crossing time (s)" min={.05} max={10} step={.05} value={crossing.seconds??.35} set={seconds=>change(find,{seconds})}/>
      </>;
    }
    case "target": {
      const find=(source:StoryRoom)=>source.shooting?.targets?.find(item=>item.id===id),target=find(room);
      return target&&<>
        {position("Position",target,patch=>change(find,patch))}
        <Size width={target.width} height={target.height} min={1} max={{x:doc.width,y:doc.height}} update={(key,next)=>change(find,{[key]:next})}/>
        <Scalar label="Health" min={.01} max={100000} value={target.health} set={health=>change(find,{health})}/>
      </>;
    }
    case "pickup": {
      const find=(source:StoryRoom)=>source.shooting?.pickups?.find(item=>item.id===id),pickup=find(room);
      return pickup&&<>
        {position("Position",pickup,patch=>change(find,patch))}
        <Scalar label="Radius" min={1} max={512} value={pickup.radius??32} set={radius=>change(find,{radius})}/>
        <Scalar label="Amount" min={1} max={100000} integer value={pickup.amount} set={amount=>change(find,{amount})}/>
      </>;
    }
  }
}

export function SceneProperties(props:Props) {
  const {doc,storyRoom,selection,edit,editStory,openDetails}=props;
  if (!selection) return null;
  const chosen=selection;
  let fields:ReactNode;
  let detailsLabel="Room settings";
  if (chosen.kind==="entity") {
    const entity=doc.world2d.entities[chosen.index];
    if (!entity) return null;
    detailsLabel="";
    fields=<><EntityProperties {...props} index={chosen.index}/>
      {entity.kind==="scene_instance"&&<InstanceOverrides {...props} index={chosen.index}/>}</>;
  } else if (chosen.kind==="collider") {
    if(!doc.world2d.colliders?.[chosen.index]) return null;
    detailsLabel="";
    fields=<ColliderProperties doc={doc} edit={edit} project={props.project} index={chosen.index}/>;
  } else if (chosen.kind==="object") {
    return null;
  } else if(chosen.kind==="render-light"){
    const light=doc.world2d.rendering?.lights?.[chosen.index];
    if(!light)return null;
    detailsLabel="";
    fields=<TaskDisclosure scope="scene.render-light" name="Point light" defaultOpen>
      <Pair label="Position" value={light.position} set={(axis,n)=>edit(d=>{d.world2d.rendering!.lights![chosen.index].position[axis]=n;})}/>
      <Scalar label="Radius" min={.01} value={light.radius} set={n=>edit(d=>{d.world2d.rendering!.lights![chosen.index].radius=n;})}/>
    </TaskDisclosure>;
  } else if (storyRoom) {
    fields=<TaskDisclosure scope={`scene.story.${chosen.kind}`} name="Properties" defaultOpen>
      <StoryProperties doc={doc} selection={chosen} room={storyRoom} edit={editStory}/>
    </TaskDisclosure>;
  }
  const key=chosen.kind+":"+("id" in chosen?chosen.id:"index" in chosen?chosen.index:doc.id);
  return <section className="scene-properties" aria-label="Selection properties" key={doc.id+":"+key}>
    {fields}
    {detailsLabel && <button type="button" className="scene-property-details" onClick={()=>openDetails(chosen)}>
      <Icon name="settings" size={13}/>{detailsLabel}
    </button>}
  </section>;
}
