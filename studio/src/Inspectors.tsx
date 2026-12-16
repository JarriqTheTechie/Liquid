import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {clipUses,type AnimationUse} from "./AnimationDeletion";
import {ClipLibrary,ClipWorkbench,secondsLabel,type WorkbenchOptions} from "./ClipWorkbench";
import { ProfileField, SamplingField } from "./ArtProfile";
import type { AnimationPreview } from "./RigPanel";
import { invoke, smooth, transform } from "./data";
import { Icon } from "./Icon";
import {TaskDisclosure} from "./TaskDisclosure";
import { Num } from "./Num";
import { MovementPanel, RoomCameraSettings, supportsRoomMotion } from "./MovementPanel";
import { SpriteClipPreview,registeredBounds } from "./SpriteClipPreview";
import {terrainNeighbors} from "./terrain";
import {tilePalette} from "./data";
import {StampTools,TileCollisionPolygon} from "./TileTools";
export { Num } from "./Num";
import {
  type Config,
  type Edit,
  type Level,
  type Project,
  type Region,
  type Node2D,
  type Tile,
  objectKinds,
  uid,
  loadImage,
  newLayer,
  layerFromTileSet,
} from "./data";

export function Swatch({ src, r, px = 40 }: { src?: string; r?: Region; px?: number }) {
  if (!src) return <span className="swatch" style={{ width: px, height: px }} />;
  if (!r) return <img className="whole-image" src={src} style={{ width: px, height: px }} />;
  const scale = Math.min(px / r.width, px / r.height);
  return (
    <span className="swatch" style={{ width: px, height: px }}>
      <span style={{ width: r.width * scale, height: r.height * scale }}>
        <img
          src={src}
          draggable={false}
          style={{ left: -r.x * scale, top: -r.y * scale, transform: "scale(" + scale + ")" }}
        />
      </span>
    </span>
  );
}
export function TilePanel({
  doc,
  layer,
  tile,
  setTile,
  edit,
  project,
  addLayer,
  rename,
  share,updateTile,terrainBrush,setTerrainBrush,stamp,chooseStamp,saveStamps,reorder,
}: {
  doc: Level;
  layer: number;
  tile: number;
  setTile: (n: number) => void;
  edit: Edit;
  project: Project;
  addLayer: () => void;
  rename:(name:string)=>void;
  share:(name:string)=>void;updateTile:(change:Partial<Tile>)=>void;
  terrainBrush:boolean;setTerrainBrush:(on:boolean)=>void;
  stamp:string;chooseStamp:(name:string)=>void;saveStamps:(stamps:Record<string,number[][]>)=>void;
  reorder:(delta:number)=>void;
}) {
  const [resourceName,setResourceName]=useState("");
  const n = doc.world2d.entities[layer],
    ts = n?.tileset,
    palette=tilePalette(ts?.tiles??[]),record = palette.get(tile);
  if (!ts) return <div className="empty"><p>Add a tile layer to paint this room.</p><button onClick={addLayer}>Add tile layer</button></div>;
  return (
    <>
      <div className="section-head">
        Tile palette <span>{ts.tiles.length}</span>
      </div>
      <div className="tile-grid">
        {[...palette].map(([id,t]) => (
          <button
            className={id === tile&&!stamp ? "selected" : ""}
            key={id}
            title={"Tile " + id + " · " + t.collision}
            aria-label={"Tile " + id}
            onClick={() => {setTile(id);chooseStamp("");}}
          >
            <Swatch src={project.assetURLs[ts.texture]} r={t.region} px={32} />
          </button>
        ))}
      </div>
      {record && (
        <TaskDisclosure scope="classic.build.tiles" name="Tile collision" summary={record.collision==="empty"?"None":record.collision==="top"?"One-way top":"Solid"}>
          <div className="asset-line">
            <Swatch src={project.assetURLs[ts.texture]} r={record.region} px={40} />
            <div>
              <strong>Tile {tile}</strong>
              <small>
                {record.region.width} x {record.region.height} px / {ts.tile_width} x {ts.tile_height} world
                units
              </small>
            </div>
          </div>
          <label className="field">
            Collision
            <select
              value={record.collision}
              onChange={e=>updateTile({collision:e.target.value as Tile["collision"],collision_polygon:undefined})}
            >
              <option value="empty">None</option>
              <option value="solid">Solid</option>
              <option value="top">One-way top</option>
            </select>
          </label>
          {record.collision==="solid"&&<TileCollisionPolygon key={tile} tile={record} set={ts} url={project.assetURLs[ts.texture]}
            change={points=>updateTile({collision_polygon:points})}/>}
        </TaskDisclosure>
      )}
      {record&&<TaskDisclosure scope="classic.build.tiles" name="Terrain connections" summary={record.terrain}>
        <label className="field">Terrain name<input key={layer+"/"+tile+"/"+(record.terrain??"")} defaultValue={record.terrain??""}
          data-commit-on-save onBlur={e=>{const value=e.currentTarget.value.trim();if(value!==(record.terrain??""))updateTile({terrain:value||undefined,connections:value?record.connections??0:undefined});}}
          onKeyDown={e=>{if(e.key==="Enter")e.currentTarget.blur();}}/></label>
        {record.terrain&&<fieldset><legend>Connected neighbors for this tile</legend>
          {terrainNeighbors.map(({label,bit})=><label key={bit}><input type="checkbox" checked={Boolean((record.connections??0)&bit)}
            onChange={e=>updateTile({connections:e.target.checked?(record.connections??0)|bit:(record.connections??0)&~bit})}/>{label}</label>)}
        </fieldset>}
        <label><input type="checkbox" checked={terrainBrush} onChange={e=>setTerrainBrush(e.target.checked)}/>Connect terrain while painting</label>
      </TaskDisclosure>}
      {n.rows&&<StampTools set={ts} rows={n.rows} grid={transform(doc,n.transform).scale(ts.tile_width,ts.tile_height)}
        stamp={stamp} choose={chooseStamp} save={saveStamps}/>}
      <TaskDisclosure scope="classic.build.tiles" name="Reusable TileSet" summary={n.tileset_source?.split("/").pop()??"Local to layer"}>
        {record&&ts.tiles.length>1&&<div className="actions">
          <button disabled={record===ts.tiles[0]} onClick={()=>reorder(-1)}>Move tile earlier</button>
          <button disabled={record===ts.tiles.at(-1)} onClick={()=>reorder(1)}>Move tile later</button>
        </div>}
        {n.tileset_source?<p className="quiet">Editing {n.tileset_source} updates every linked layer.</p>:<>
          <label className="field">TileSet name<input value={resourceName} onChange={e=>setResourceName(e.target.value)} placeholder={n.name??"terrain"}/></label>
          <button type="button" onClick={()=>share(resourceName||n.name||"terrain")}>Save as shared TileSet</button>
        </>}
      </TaskDisclosure>
      <TaskDisclosure scope="classic.build.tiles" name="Layer settings" summary={n.name}>
      <label className="field">
        Name
        <input
          key={layer+"/"+(n.name??"")}
          data-commit-on-save
          defaultValue={n.name ?? ""}
          onBlur={e=>{const name=e.currentTarget.value.trim();if(name!==(n.name??""))rename(name);e.currentTarget.value=n.name??"";}}
          onKeyDown={e=>{if(e.key==="Enter")e.currentTarget.blur();}}
        />
      </label>
      <p className="quiet file-label">{ts.texture}</p>
      </TaskDisclosure>
    </>
  );
}
export function DoorDestination({
  doc,
  project,
  id,
  edit,
}: {
  doc: Level;
  project: Project;
  id: string;
  edit: Edit;
}) {
  const o = doc.objects.find((item) => item.id === id)!;
  const docs = { ...project.documents, [doc.id]: doc };
  const arrivals = (level: string) => docs[level]?.objects.filter((item) => item.kind === "arrival") ?? [];
  function set(level: string, arrival: string) {
    edit((d) =>
      Object.assign(
        d.objects.find((item) => item.id === id)!,
        { targetLevel: level, targetArrival: arrival },
      ),
    );
  }
  return (
    <>
      <div className="section-head">Door destination</div>
      <label className="field">
        Destination room
        <select
          aria-label="Destination room"
          value={o.targetLevel ?? ""}
          onChange={(e) => set(e.target.value, arrivals(e.target.value)[0]?.id ?? "")}
        >
          <option value="">Choose a room…</option>
          {project.config.levels.map((l) => (
            <option key={l.id} value={l.id}>
              {docs[l.id]?.name ?? l.id}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        Destination arrival
        <select
          aria-label="Destination arrival"
          value={o.targetArrival ?? ""}
          onChange={(e) => set(o.targetLevel ?? "", e.target.value)}
        >
          <option value="">Choose an arrival…</option>
          {arrivals(o.targetLevel ?? "").map((a) => (
            <option key={a.id} value={a.id}>{a.displayName??a.id}</option>
          ))}
        </select>
      </label>
      {o.targetLevel && !arrivals(o.targetLevel).length && (
        <p className="warning">Place an arrival in the destination room to link this door.</p>
      )}
      <p className="quiet">Press Interact inside the door to travel to its destination.</p>
    </>
  );
}
export function ObjectPanel({
  doc,
  project,
  id,
  kind,
  setKind,
  select,
  edit,
  place,
  previewing,
  togglePreview,
  related,
  rename,
}: {
  doc: Level;
  project: Project;
  id: string;
  kind: string;
  setKind: (s: string) => void;
  select: (s: string) => void;
  edit: Edit;
  place: () => void;
  previewing: boolean;
  togglePreview: () => void;
  related: (id: string) => void;
  rename: (id: string, newId: string) => boolean;
}) {
  const o = doc.objects.find((o) => o.id === id);
  return (
    <>
      <TaskDisclosure scope="scene.objects" name="Place an object" defaultOpen={!o}>
      <label className="field">
        Object type to place
        <select
          aria-label="Object type to place"
          value={kind}
          onChange={(e) => {
            setKind(e.target.value);
            place();
          }}
        >
          {(project.definition?.kinds ?? objectKinds(project.config)).map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
      </label>
      <button className="wide" onClick={place}>
        <Icon name="place" />
        Place on canvas
      </button>
      </TaskDisclosure>
      <div className="section-head">
        Edit a placed object <span>{doc.objects.length}</span>
      </div>
      <select
        className="wide"
        aria-label="Selected object"
        value={o?.id ?? ""}
        onChange={(e) => select(e.target.value)}
      >
        <option value="">Select an object…</option>
        {doc.objects.map((o) => (
            <option key={o.id} value={o.id}>{o.displayName??o.id}</option>
        ))}
      </select>
      {o && (
        <>
          {o.kind === "door" && <DoorDestination doc={doc} project={project} id={id} edit={edit} />}
          <TaskDisclosure scope="classic.build.objects" name="Object identity" summary={o.id}>
          <label className="field">
            ID
            <input
              key={o.id}
              defaultValue={o.id}
              onBlur={(e) => {
                const v = e.target.value.trim();
                if (v && v !== o.id && !doc.objects.some((a) => a.id === v)) {
                  if (rename(o.id, v)) {
                    e.target.value = o.id;
                    return;
                  }
                  edit((d) => {
                    d.objects.find((a) => a.id === o.id)!.id = v;
                  });
                  select(v);
                } else e.target.value = o.id;
              }}
            />
          </label>
          <button onClick={() => related(o.id)}>
            <Icon name="rules" size={14} />
            Rules using this object
          </button>
          </TaskDisclosure>
          <TaskDisclosure scope="classic.build.objects" name="Placement" defaultOpen summary={o.x+", "+o.y}>
          <div className="two-col">
            {(["x", "y", "width", "height"] as const).map((k) =>
              o[k] != null ? (
                <Num
                  key={k}
                  label={
                    o.kind === "lift"
                      ? {
                          x: "X (px)",
                          y: "Y (px)",
                          width: "Width (px)",
                          height: "Height (px)",
                        }[k]
                      : k
                  }
                  value={o[k]!}
                  positive={k === "width" || k === "height"}
                  change={(v) =>
                    edit((d) => {
                      d.objects.find((a) => a.id === o.id)![k] = v;
                    })
                  }
                />
              ) : null,
            )}
          </div>
          </TaskDisclosure>
          {(["range","speed","travelX","travelY"] as const).some(k=>o[k]!=null) && <div className="two-col">
            {(["range","speed","travelX","travelY"] as const).map(k=>o[k]!=null && <Num key={k}
              label={o.kind==="lift"?({range:"Range (px)",speed:"Speed (px/s)",travelX:"Travel X (px)",travelY:"Travel Y (px)"})[k]:k}
              value={o[k]!} positive={k==="speed"||k==="range"}
              change={value=>edit(d=>{d.objects.find(a=>a.id===id)![k]=value;})}/>)}
          </div>}
          {o.kind === "arrival" && (
            <p className="quiet">
              Doors use this ID to place the player at this point when entering the room.
            </p>
          )}
          {o.kind === "lift" && (
            <>
              <p className="quiet">
                Travel is relative to the starting position. Positive Y moves down. The one-way platform
                reverses at each end.
              </p>
              {o.travelX || o.travelY ? (
                <div className="lift-preview">
                  <small>
                    One way · {(Math.hypot(o.travelX ?? 0, o.travelY ?? 0) / (o.speed ?? 1)).toFixed(2)} s
                  </small>
                  <button onClick={togglePreview}>
                    <Icon name={previewing ? "stop" : "play"} size={12} />
                    {previewing ? "Stop preview" : "Preview lift"}
                  </button>
                </div>
              ) : (
                <p role="alert" className="warning">
                  Set a nonzero travel distance on at least one axis.
                </p>
              )}
            </>
          )}
        </>
      )}
    </>
  );
}
export function AddLayer({
  doc,
  project,
  asset,
  submit,
  cancel,
  notify,
}: {
  doc: Level;
  project: Project;
  asset: string;
  submit: (layer: Node2D, doc: Level) => void;
  cancel: () => void;
  notify: (s: string) => void;
}) {
  const [resource,setResource]=useState(project.tileSets?.[asset??""]?asset??"":"");
  const [marginX,setMarginX]=useState(0),[marginY,setMarginY]=useState(0),[gapX,setGapX]=useState(0),[gapY,setGapY]=useState(0);
  const [texture, setTexture] = useState(project.assets.includes(asset??"")?asset!:project.assets[0]||""),
    [name, setName] = useState(
      uid(
        "layer",
        doc.world2d.entities.map((e) => e.name ?? ""),
      ),
    ),
    [w, setWidth] = useState(16),
    [h, setHeight] = useState(16),
    [sw, setSourceWidth] = useState(project.config.artProfile === "hand-painted" ? 64 : 16),
    [sh, setSourceHeight] = useState(project.config.artProfile === "hand-painted" ? 64 : 16);
  async function add() {
    try {
      if (!name.trim() || doc.world2d.entities.some((n) => n.name === name))
        throw Error("Choose a unique layer name.");
      const copy=structuredClone(doc),shared=project.tileSets?.[resource];
      let layer:Node2D;
      if(shared)layer=layerFromTileSet(copy,name,shared,resource);
      else{
        const im=await loadImage(project.assetURLs[texture]);
        layer=newLayer(copy,name,texture,w,h,im.width,im.height,sw,sh,[marginX,marginY],[gapX,gapY]);
      }
      copy.world2d.entities.push(layer);
      submit(layer, copy);
    } catch (e) {
      notify(String(e));
    }
  }
  return (
    <div className="modal-back">
      <section className="modal">
        <h2>Add tile layer</h2>
        <label className="field">
          Layer name
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        {!!Object.keys(project.tileSets??{}).length&&<label className="field">TileSet source<select value={resource} onChange={e=>setResource(e.target.value)}>
          <option value="">New from image</option>{Object.keys(project.tileSets??{}).map(file=><option key={file}>{file}</option>)}
        </select></label>}
        {!resource&&<><label className="field">
          Tileset image
          <select value={texture} onChange={(e) => setTexture(e.target.value)}>
            {project.assets.map((a) => (
              <option key={a}>{a}</option>
            ))}
          </select>
        </label>
        <TaskDisclosure scope="classic.build.new-layer" name="Tile dimensions"
          summary={sw + " × " + sh + " px · " + w + " × " + h + " in the room"}>
          <p className="quiet">Source dimensions divide the image into tiles. Room dimensions set their size on the grid.</p>
          <div className="two-col">
            <Num
              label="Source tile width (px)"
              value={sw}
              min={1}
              change={(v) => setSourceWidth(Math.round(v))}
            />
            <Num
              label="Source tile height (px)"
              value={sh}
              min={1}
              change={(v) => setSourceHeight(Math.round(v))}
            />
            <Num label="Tile width" value={w} min={1} change={(v) => setWidth(Math.round(v))} />
            <Num label="Tile height" value={h} min={1} change={(v) => setHeight(Math.round(v))} />
            <Num label="Left margin (px)" value={marginX} min={0} change={v=>setMarginX(Math.round(v))}/>
            <Num label="Top margin (px)" value={marginY} min={0} change={v=>setMarginY(Math.round(v))}/>
            <Num label="Column gap (px)" value={gapX} min={0} change={v=>setGapX(Math.round(v))}/>
            <Num label="Row gap (px)" value={gapY} min={0} change={v=>setGapY(Math.round(v))}/>
          </div>
        </TaskDisclosure>
        </>}
        <footer>
          <button onClick={cancel}>Cancel</button>
          <button className="primary" onClick={add}>
            Add layer
          </button>
        </footer>
      </section>
    </div>
  );
}
export function ClipsPanel({
  doc,
  edit,
  project,
  srcIndex,
  snapshot,
  preview,
  previewHost,
  setSrcIndex,
  notify,
  initialClip,
  initialFrame,
  onClip,
  openAnimationUse,
  placementAspect,
  workbench,
  onFrame,
}: {
  doc: Level;
  edit: Edit;
  project: Project;
  srcIndex: number;
  snapshot: (p: Project) => void;
  preview?: (v: AnimationPreview | null) => void;
  previewHost?: HTMLElement | null;
  setSrcIndex: (n: number) => void;
  notify: (s: string) => void;
  initialClip?:string;
  initialFrame?:number;
  onClip?:(clip:string,index:number)=>void;
  openAnimationUse?:(use:AnimationUse)=>void;
  workbench?: WorkbenchOptions;
  onFrame?: (frame:number)=>void;
  placementAspect?: {locked: boolean; change: (locked: boolean) => void};
}) {
  const sprites = doc.world2d.entities.map((n, i) => ({ n, i })).filter((r) => r.n.kind === "sprite");
  const placementOnly = Boolean(placementAspect);
  const firstAnimated = sprites.find(({ n }) => Object.keys(n.clips ?? {}).length > 0);
  const index = sprites.some((s) => s.i === srcIndex) ? srcIndex : placementOnly ? -1 :
      (firstAnimated?.i ?? sprites[0]?.i ?? -1),
    node = doc.world2d.entities[index],
    clips = node?.clips ?? {};
  const [selected, setSelectedClip] = useState(initialClip??""),
    [requestedFrame, setFrame] = useState(initialFrame ?? 0),
    [playing, setPlaying] = useState(false),
    [w, setWidth] = useState(32),
    [h, setHeight] = useState(32),
    [sheet, setSheet] = useState<Region[]>([]),
    [onion, setOnion] = useState(false),
    [imageSize, setImageSize] = useState({ width: 1, height: 1 }),
    [animationAspect, setAnimationAspect] = useState(true);
  const lockAspect = placementAspect?.locked ?? animationAspect;
  const id = Object.hasOwn(clips,selected) ? selected :
      node?.initial_clip && Object.hasOwn(clips,node.initial_clip) ? node.initial_clip : (Object.keys(clips)[0] ?? ""),
    clip = clips[id],
    frame = Math.max(0, Math.min(requestedFrame, (clip?.frames.length ?? 1) - 1)),
    f = clip?.frames[frame];
  const previewBounds = useMemo(() => !placementOnly && clip ? registeredBounds(clip.frames,node?.pivot) : undefined, [clip,node?.pivot,placementOnly]);
  const importScope=useRef(0);
  useEffect(()=>()=>{importScope.current++;},[project.path,doc.id,index]);
  function setSelected(value:string){setSelectedClip(value);onClip?.(value,index);}
  useEffect(()=>{if(initialClip)setSelectedClip(initialClip);},[initialClip]);
  useEffect(() => {
    setFrame(0);
    setPlaying(false);
    setSheet([]);
  }, [id,index,doc.id]);
  useEffect(()=>{
    if(initialFrame!==undefined && (!initialClip || initialClip===id)){
      setPlaying(false);
      setFrame(initialFrame);
    }
  },[initialFrame,initialClip,id,index,doc.id]);
  useEffect(() => {
    if (!playing || !clip?.frames.length) return;
    const t = setTimeout(
      () => {
        if (frame + 1 >= clip.frames.length && !clip.loop) {
          setPlaying(false);
          return;
        }
        setFrame((frame + 1) % clip.frames.length);
      },
      (f?.seconds ?? 0.12) * 1000,
    );
    return () => clearTimeout(t);
  }, [playing, clip, frame, f]);
  useEffect(() => {
    let active = true;
    const url = project.assetURLs[node?.texture ?? ""];
    if (url)
      loadImage(url)
        .then((im) => {
          if (active) setImageSize({ width: im.width, height: im.height });
        })
        .catch(() => {});
    return () => {
      active = false;
    };
  }, [project.assetURLs, node?.texture]);
  useEffect(() => {
    if (placementOnly || !preview) return;
    if (clip) preview({ index, clip: id, frame, time: 0 });
    else preview(null);
    return () => preview(null);
  }, [id, index, frame, clip, preview, placementOnly]);
  const target = (d: Level) => d.world2d.entities[index];
  const wx = node?.size?.x ?? node?.region?.width ?? f?.region.width ?? imageSize.width,
    wy = node?.size?.y ?? node?.region?.height ?? f?.region.height ?? imageSize.height;
  const bound = Object.entries(project.story?.combat?.fighters??{}).some(([fighterId,fighter])=>
    (fighter.entity??"player")===node?.name && Object.values(project.story?.combat?.encounters??{}).some(encounter=>
      encounter.room===doc.id && (encounter.player===fighterId || encounter.rival===fighterId)) &&
    Object.entries(fighter.moves).some(([moveId,move])=>(move.clip??moveId)===id&&move.timeline));
  function selectFrame(position:number) {
    setPlaying(false);
    setFrame(position);
    onFrame?.(position);
  }
  function moveFrame(from:number,to:number) {
    if (bound || !clip || !Number.isInteger(from) || from === to ||
        from < 0 || from >= clip.frames.length || to < 0 || to >= clip.frames.length) return;
    edit(d=>{
      const frames=target(d).clips![id].frames;
      frames.splice(to,0,frames.splice(from,1)[0]);
    });
    selectFrame(to);
  }
  function createClip(name:string) {
    edit(d=>{
      const n=target(d);
      const region=n.region ?? (f && !f.texture ? f.region : undefined) ??
        {x:0,y:0,width:imageSize.width,height:imageSize.height};
      (n.clips??={})[name]={loop:true,frames:[{region:{...region},seconds:.12}]};
      n.initial_clip??=name;
    });
    setSelected(name);
  }
  function duplicateClip() {
    const name=uid(id+"-copy",Object.keys(clips));
    edit(d=>{target(d).clips![name]=structuredClone(clip);});
    setSelected(name);
  }
  function renameClip(name:string) {
    if(workbench?.renameClip)return workbench.renameClip(index,id,name);
    edit(d=>{
      const n=target(d);
      n.clips![name]=n.clips![id];
      delete n.clips![id];
      if(n.initial_clip===id)n.initial_clip=name;
    });
    setSelected(name);
  }
  function useSheetCells() {
    const matches=sheet.length===clip.frames.length;
    const key=bound && !matches ? uid(id+"-revision",Object.keys(clips)) : id;
    edit(d=>{
      target(d).clips![key]={...clip,frames:sheet.map((region,i)=>({
        ...(matches ? clip.frames[i] : {seconds:f?.seconds??.12}),region,texture:undefined,
      }))};
    });
    if(key!==id)setSelected(key);
    selectFrame(0);
  }
  async function importFrames(fromSheet = false) {
    const scope=importScope.current;
    try {
      let basePng: string | undefined;
      if (fromSheet && window.studio.nativeHost === "tauri" && /\.svg$/i.test(node.texture ?? "")) {
        const image = await loadImage(project.assetURLs[node.texture!]);
        const preview = document.createElement("canvas");
        preview.width = image.naturalWidth;
        preview.height = image.naturalHeight;
        preview.getContext("2d")!.drawImage(image, 0, 0);
        basePng = preview.toDataURL("image/png");
      }
      const result = await invoke<{
        project: Project;
        target?: string;
        sources?: string[];
        regions: Region[];
        original?: Region;
        relocations?: Record<string,Region>;
      } | null>("importFrameSequence", {
        base: node.texture, basePng, level: doc.id, loose:!fromSheet, sheetCell:fromSheet ? {width:w,height:h} : undefined,
        selection: {region:node.region, initialClip:node.initial_clip, clip:id, keepClipOnCountChange:bound,
          clips:Object.fromEntries(Object.entries(clips).map(([key,value])=>[key,value.frames.filter(frame=>!frame.texture).map(frame=>frame.region)]))},
      });
      if (!result || scope!==importScope.current) return;
      const matchesFrameCount=clip?.frames.length===result.regions.length;
      const key=bound&&!matchesFrameCount?uid(id+"-revision",Object.keys(clips)):id||"sequence";
      edit((d) => {
        const n = target(d);
        if(d.id!==doc.id || !n || n.kind!=="sprite" || n.name!==node.name || n.texture!==node.texture)
          throw Error("The selected sprite changed during import.");
        if (JSON.stringify(n.clips??{})!==JSON.stringify(clips) || JSON.stringify(n.region)!==JSON.stringify(node.region))
          throw Error("The sprite frames changed during import. Try again with the current clips.");
        if (result.relocations) {
          const relocations = result.relocations;
          for (const [name, existing] of Object.entries(n.clips??{})) {
            if (name===key) continue;
            for (const frame of existing.frames) {
              if (frame.texture) continue;
              const {x,y,width,height} = frame.region;
              const region = relocations[[x,y,width,height].join(",")];
              if (!region) throw Error("A frame in another clip could not be preserved.");
              frame.region = region;
            }
          }
          n.region = result.original;
        }
        if (result.target) n.texture = result.target;
        n.size ??= { x: wx, y: wy };
        n.region ??= result.original;
        n.clips ??= {};
        n.clips[key] = {
          loop: clip?.loop ?? true,
          frames: result.regions.map((region,position) => ({
            ...(matchesFrameCount && clip ? clip.frames[position] : {seconds:f?.seconds??.12}),
            region, texture:result.sources?.[position],
          })),
        };
        n.initial_clip ??= key;
      });
      snapshot(result.project);
      setSelected(key);
      selectFrame(0);
      setSheet([]);
      notify("Imported "+result.regions.length+" PNG "+(result.regions.length===1?"frame":"frames")+" into "+key+".");
    } catch (e) {
      const detail=(e instanceof Error?e.message:String(e)).replace(/^Error invoking remote method 'studio': Error: /,"");
      notify("Could not import "+(fromSheet?"sprite sheet":"PNG frames")+" into "+(node.name??"the sprite")+" / "+(id||"new clip")+". "+detail);
    }
  }
  async function slice() {
    try {
      if (!node.texture) throw Error("Choose a sprite with an image.");
      const image = await loadImage(project.assetURLs[node.texture]),
        out: Region[] = [];
      for (let y = 0; y + h <= image.height; y += h)
        for (let x = 0; x + w <= image.width; x += w) out.push({ x, y, width: w, height: h });
      if (!out.length || out.length > 4096)
        throw Error("Choose dimensions that produce between 1 and 4096 frames.");
      setSheet(out);
    } catch (e) {
      notify(String(e));
    }
  }
  async function replaceDrawing(){
    const scope=importScope.current;
    try {
      const file=await invoke<{project:Project;sources:string[];regions:Region[]}|null>("importFrameSequence",{
        level:doc.id,base:node.texture,loose:true,single:true});
      if(!file || scope!==importScope.current)return;
      edit(d=>{
        const n=target(d);
        if(d.id!==doc.id || !n || n.kind!=="sprite" || n.name!==node.name || n.texture!==node.texture)
          throw Error("The selected sprite changed during import.");
        const item=n.clips?.[id]?.frames[frame];
        if(!item || JSON.stringify(item)!==JSON.stringify(f)) throw Error("The frame changed during import.");
        item.texture=file.sources[0];item.region=file.regions[0];
      });
      snapshot(file.project);
      notify("Replaced drawing for frame "+(frame+1)+".");
    } catch(error) {notify(error instanceof Error?error.message:String(error));}
  }
  const uses = useMemo(()=>clip && !placementOnly ? clipUses(project,doc,node,id) : [],
    [project,doc,node,id,clip,placementOnly]);
  if (index < 0)
    return <p className="empty">{placementOnly && sprites.length ? "Select a sprite on the canvas or in Room artwork." :
      placementOnly ? "Place a sprite from Assets." : "Place an image as a sprite from the asset browser to animate it."}</p>;
  const artwork = project.assetURLs[f?.texture ?? node.texture ?? ""];
  const clipSeconds = clip?.frames.reduce((total, item) => total + item.seconds, 0) ?? 0;
  const isSmooth = smooth(project.config.artProfile, node.sampling);
  const prior = onion && clip && clip.frames.length > 1 && (frame > 0 || clip.loop)
    ? clip.frames[(frame + clip.frames.length - 1) % clip.frames.length] : undefined;
  const priorRegion = prior?.region, priorSrc = project.assetURLs[prior?.texture ?? node.texture ?? ""];
  const selector = (
      <label className="field">
        Sprite
        <select aria-label="Sprite" value={index} onChange={(e) => setSrcIndex(+e.target.value)}>
          {sprites.map((s) => (
            <option value={s.i} key={s.i}>
              {s.n.displayName ?? s.n.name ?? "Sprite " + s.i}
            </option>
          ))}
        </select>
      </label>
  );
  const placement = <>
      <label className="field">
        Image
        <select
          value={node.texture ?? ""}
          onChange={(e) =>
            edit((d) => {
              target(d).texture = e.target.value;
            })
          }
        >
          {project.assets.map((a) => (
            <option key={a}>{a}</option>
          ))}
        </select>
      </label>
      <details open={placementOnly || undefined}>
        <summary>Sprite placement</summary>
        <div className="two-col">
          {(["x", "y"] as const).map((k) => (
            <Num
              key={k}
              label={k}
              value={doc.world2d.transforms[node.transform]?.position?.[k] ?? 0}
              change={(v) =>
                edit((d) => {
                  const pose = d.world2d.transforms[target(d).transform];
                  pose.position ??= { x: 0, y: 0 };
                  pose.position[k] = v;
                })
              }
            />
          ))}
        </div>
        <div className="two-col">
          {(["x", "y"] as const).map((k) => (
            <Num
              key={k}
              label={k === "x" ? "World width" : "World height"}
              min={0.001}
              step={0.5}
              value={k === "x" ? wx : wy}
              change={(v) =>
                edit((d) => {
                  const size = { x: wx, y: wy };
                  if (lockAspect) {
                    size.x *= v / size[k];
                    size.y *= v / (k === "x" ? wx : wy);
                  }
                  size[k] = v;
                  target(d).size = size;
                })
              }
            />
          ))}
          {(["x", "y"] as const).map((k) => (
            <Num
              key={k}
              label={"Pivot " + k}
              step={0.05}
              value={node.pivot?.[k] ?? 0.5}
              change={(v) =>
                edit((d) => {
                  (target(d).pivot ??= { x: 0.5, y: 0.5 })[k] = v;
                })
              }
            />
          ))}
        </div>
        <label className="check">
          <input type="checkbox" checked={lockAspect} onChange={(e) =>
            (placementAspect?.change ?? setAnimationAspect)(e.target.checked)} />
          Lock aspect ratio
        </label>
        <SamplingField
          value={node.sampling}
          change={(v) =>
            edit((d) => {
              target(d).sampling = v;
            })
          }
        />
        <Num
          label="Draw order"
          value={node.layer ?? 0}
          change={(v) =>
            edit((d) => {
              target(d).layer = Math.round(v);
            })
          }
        />
        <div className="inline">
          {(["flip_x", "flip_y"] as const).map((k) => (
            <label className="check" key={k}>
              <input
                type="checkbox"
                checked={!!node[k]}
                onChange={(e) =>
                  edit((d) => {
                    target(d)[k] = e.target.checked;
                  })
                }
              />
              {k === "flip_x" ? "Flip X" : "Flip Y"}
            </label>
          ))}
        </div>
      </details>
  </>;
  if (placementOnly) return <>{selector}{placement}</>;
  const stage = <SpriteClipPreview key={JSON.stringify([doc.id,index])} src={artwork} region={f?.region??node.region}
    pivot={f?.pivot??node.pivot} previousSrc={priorSrc} previousPivot={prior?.pivot??node.pivot}
    previous={priorRegion} bounds={previewBounds} smooth={isSmooth} flipX={node.flip_x} flipY={node.flip_y}/>;
  const transport = clip && <div className="clip-transport">
    <button className="iconbtn" aria-label={playing?"Pause clip":"Play clip"} title={playing?"Pause clip":"Play clip"}
      onClick={()=>{if(!playing && !clip.loop && frame===clip.frames.length-1)setFrame(0);setPlaying(!playing);}}>
      <Icon name={playing?"stop":"play"}/></button>
    <input type="range" min={0} max={clip.frames.length-1} value={frame} aria-label="Scrub clip" onChange={e=>selectFrame(+e.target.value)}/>
    <output>{frame+1} / {clip.frames.length}</output>
    <label className="check"><input type="checkbox" checked={onion} onChange={e=>setOnion(e.target.checked)}/>Onion skin</label>
  </div>;
  return <ClipWorkbench options={workbench} artwork={previewHost?createPortal(stage,previewHost):stage} transport={transport}
    library={<>
      {workbench?.actorTools==null && selector}
      <ClipLibrary key={doc.id+":"+index} items={Object.entries(clips).map(([name,entry])=>({name,detail:String(entry.frames.length)}))}
        selected={id} initial={node.initial_clip} select={setSelected} uses={uses} openUse={openAnimationUse}
        renameUses={uses.filter(use=>workbench?.renameClip ? use.kind==="starter" : use.kind!=="actor")}
        create={createClip} duplicate={duplicateClip} rename={renameClip}
        remove={()=>{edit(d=>{delete target(d).clips![id];});setSelected(Object.keys(clips).find(key=>key!==id)??"");}}/>
      <TaskDisclosure scope="animation.sprite" name="Import drawn frames">
      <p className="quiet">Choose numbered PNG drawings in playback order.</p>
      <button disabled={!node.texture} onClick={()=>void importFrames()}>
        Import PNG frames
      </button>
      </TaskDisclosure><TaskDisclosure scope="animation.sprite" name="Slice sprite sheet">
      <div className="two-col">
        <Num label="Frame width" min={1} value={w} change={(v) => setWidth(Math.round(v))} />
        <Num label="Frame height" min={1} value={h} change={(v) => setHeight(Math.round(v))} />
      </div>
      <button className="wide" disabled={!node.texture} onClick={()=>void importFrames(true)}>Import sprite sheet</button>
      <button className="wide" onClick={slice}>
        Slice grid
      </button>
      {sheet.length > 0 && (
        <>
          <p className="quiet">Choose cells to append to {id || "a clip"}.</p>
          <div className="tile-grid">
            {sheet.map((r, i) => (
              <button
                key={i}
                disabled={!clip || bound}
                title={"Append frame " + (i + 1)}
                onClick={() =>
                  edit((d) => {
                    target(d).clips![id].frames.push({ region: r, seconds: f?.seconds ?? 0.12 });
                  })
                }
              >
                <Swatch src={project.assetURLs[node.texture!]} r={r} px={30} />
              </button>
            ))}
          </div>
          <button
            disabled={!clip}
            className="wide"
            onClick={useSheetCells}
          >
            Use full sequence
          </button>
        </>
      )}
      </TaskDisclosure>

    </>}
    timeline={<>
      <div className="clip-timeline-head"><div><h3>{id||"Frames"}</h3><small>{clip && clip.frames.length+" frames · "+secondsLabel(clipSeconds)}</small></div>
        {clipSeconds>0 && <Num label="Clip FPS" min={.1} max={1000} step={.1} value={Number((clip.frames.length/clipSeconds).toFixed(2))}
          change={fps=>edit(d=>{const ratio=clip.frames.length/(fps*clipSeconds);for(const item of target(d).clips![id].frames)item.seconds*=ratio;})}/>}
      </div>
      {clip ? <>
        <div className="clip-filmstrip" role="group" aria-label="Clip frames">
          {clip.frames.map((item,i)=><button type="button" key={i} aria-label={"Frame "+(i+1)} aria-pressed={frame===i}
            style={{width:Math.max(65,Math.min(235,item.seconds*120))}}
            title={"Frame "+(i+1)+" · "+item.seconds+" s"+(item.marker?" · "+item.marker:"")}
            draggable={!bound} onDragStart={e=>{e.dataTransfer.setData("application/x-studio-frame",String(i));e.dataTransfer.effectAllowed="move";}}
            onDragOver={e=>{if(!bound && e.dataTransfer.types.includes("application/x-studio-frame"))e.preventDefault();}}
            onDrop={e=>{const from=e.dataTransfer.getData("application/x-studio-frame");if(from!==""){e.preventDefault();moveFrame(Number(from),i);}}}
            onClick={()=>selectFrame(i)}>
            <Swatch src={project.assetURLs[item.texture??node.texture??""]} r={item.region} px={36}/>
            <span className="frame-caption">{i+1}<small>{secondsLabel(item.seconds)}</small></span>
          </button>)}
        </div>
        <div className="clip-frame-actions">
          <button disabled={bound||frame===0} onClick={()=>moveFrame(frame,frame-1)}>Move earlier</button>
          <button disabled={bound||frame===clip.frames.length-1} onClick={()=>moveFrame(frame,frame+1)}>Move later</button>
          <button disabled={bound} onClick={()=>{edit(d=>{const list=target(d).clips![id].frames;list.splice(frame+1,0,structuredClone(list[frame]));});selectFrame(frame+1);}}>Duplicate frame</button>
          <button disabled={bound||clip.frames.length===1} onClick={()=>{edit(d=>{target(d).clips![id].frames.splice(frame,1);});selectFrame(Math.max(0,frame-1));}}>Remove frame</button>
        </div>
        {bound && <p className="quiet">This clip drives a combat timeline. Duplicate it to change the frame sequence.</p>}
      </> : <p className="empty">Create a clip or import PNG frames to start a timeline.</p>}
    </>}
    inspectorTitle={f?"Frame "+(frame+1):"Frame properties"}
    inspector={<>{clip && f ? <>
          <Num
            label="Frame duration (seconds)"
            min={0.001}
            step={0.01}
            value={f.seconds}
            change={(v) =>
              edit((d) => {
                target(d).clips![id].frames[frame].seconds = v;
              })
            }
          />
          <TaskDisclosure scope="animation.sprite" name="Frame registration" defaultOpen>
            {f.texture && <p className="quiet">{f.texture}</p>}
            <button onClick={()=>void replaceDrawing()}>Replace frame drawing</button>
            <label className="field">Frame marker<input value={f.marker??""} onChange={event=>edit(d=>{
              const item=target(d).clips![id].frames[frame];if(event.target.value)item.marker=event.target.value;else delete item.marker;
            })}/></label>
            <div className="two-col">{(["x","y"] as const).map(axis=><Num key={axis}
              label={"Anchor "+axis.toUpperCase()} value={f.pivot?.[axis]??node.pivot?.[axis]??.5} step={.01} min={0} max={1}
              change={value=>edit(d=>{const item=target(d).clips![id].frames[frame];
                item.pivot={x:item.pivot?.x??node.pivot?.x??.5,y:item.pivot?.y??node.pivot?.y??.5,[axis]:value};
              })}/>)}</div>
            <button onClick={()=>edit(d=>{target(d).clips![id].frames[frame].pivot={x:.5,y:1};})}>Anchor at feet</button>
            {f.pivot && <button onClick={()=>edit(d=>{delete target(d).clips![id].frames[frame].pivot;})}>Use sprite anchor</button>}
          </TaskDisclosure>

      <TaskDisclosure scope="animation.sprite" name="Clip settings" defaultOpen>
            <label className="check">
              <input
                type="checkbox"
                checked={clip.loop}
                onChange={(e) =>
                  edit((d) => {
                    target(d).clips![id].loop = e.target.checked;
                  })
                }
              />
              Loop
            </label>
            <button
              disabled={node.initial_clip === id}
              onClick={() =>
                edit((d) => {
                  target(d).initial_clip = id;
                })
              }
            >
              {node.initial_clip === id ? "Initial clip" : "Use on start"}
            </button>
            {node.initial_clip === id && <button onClick={()=>edit(d=>{delete target(d).initial_clip;})}>Clear start clip</button>}

      </TaskDisclosure>
    </> : <p className="empty">Select a frame to edit its properties.</p>}
    </>}/>;
}
export function Settings({
  config, purpose, tileHeight,
  change,
  project,
  notify,
}: {
  config: Config;
  purpose: import("./studioNavigation").StudioLocation["settingsPurpose"];
  tileHeight?: number;
  change: (c: Config) => void;
  project: Project;
  notify: (message: string) => void;
}) {
  const set = (fn: (c: Config) => void) => {
    const copy = structuredClone(config);
    fn(copy);
    change(copy);
  };
  return (
    <>
      {purpose==="Project" && <><label className="field">
        Game title
        <input
          value={config.title}
          onChange={(e) =>
            set((c) => {
              c.title = e.target.value;
            })
          }
        />
      </label>
      <ProfileField
        value={config.artProfile}
        change={(v) =>
          set((c) => {
            c.artProfile = v;
          })
        }
      />
      </>}
      {purpose==="Movement" && <MovementPanel
        config={config}
        tileHeight={tileHeight}
        change={change}
        compatibilityNotice={project.compatibilityNotice}
        notify={notify}
      />
      }
      {purpose==="Camera" && (supportsRoomMotion(config) ? <RoomCameraSettings config={config} change={change}/> : <>
      {Object.entries(config.settings)
        .filter(([key, v]) => key.startsWith("camera") && typeof v === "number")
        .map(([k, v]) => (
          <Num
            key={k}
            label={k.replace(/([A-Z])/g, " $1")}
            min={0.001}
            value={v}
            change={(n) =>
              set((c) => {
                c.settings[k] = n;
              })
            }
          />
        ))}
      </>)}
      {purpose==="Campaign" && <>
      <label className="field">
        Starting room
        <select
          value={config.startLevel}
          onChange={(e) =>
            set((c) => {
              c.startLevel = e.target.value;
            })
          }
        >
          {config.levels.map((l) => (
            <option key={l.id}>{l.id}</option>
          ))}
        </select>
      </label>
      {config.levels.map((l, i) => (
        <div className="reorder" key={l.id}>
          <span>
            {i + 1}. {l.id}
          </span>
          {[-1, 1].map((delta) => (
            <button
              key={delta}
              title={delta < 0 ? "Move room up" : "Move room down"}
              disabled={i + delta < 0 || i + delta >= config.levels.length}
              onClick={() =>
                set((c) => {
                  [c.levels[i], c.levels[i + delta]] = [c.levels[i + delta], c.levels[i]];
                })
              }
            >
              <Icon name={delta < 0 ? "up" : "down"} size={13} />
            </button>
          ))}
        </div>
      ))}
      </>}
      {purpose==="Artwork" && <>
      {Object.entries(config.art ?? {}).map(([k, a]) => (
        <label key={k} className="field">
          {k}
          <select
            value={a}
            onChange={(e) =>
              set((c) => {
                c.art![k] = e.target.value;
              })
            }
          >
            {project.assets.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        </label>
      ))}
      </>}
    </>
  );
}
