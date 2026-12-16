import { useEffect, useImperativeHandle, useMemo, useRef, useState, type SetStateAction } from "react";
import {drawNavigation} from "./NavigationRegions";
import {MapDrawingSurface} from "./MapDrawing";
import {
  clone, smooth, uid,
  createObject,
  loadImage,
  transform,
  type Level,
  type Node2D,
  type Obj,
  type Project,
  type Tool,
  type XY,
} from "./data";
import type {AnimationPreview} from "./RigPanel";
import {drawRegion} from "./atlas";
import {drawPolygon} from "./polygonArt";
import {editableColliderPose,editableEntityPose} from "./roomPhysics";
import {captureStartingFrame,colliderFrame,gameCameraFrame,resizeCollider,resizeMechanic,storyMarker} from "./roomCanvasGeometry";
import {previewSceneBranches} from "./sceneBranches";
import {drawRig, posedParts} from "./rig";
import {connectTerrain} from "./terrain";
import {tilePalette} from "./data";
import { Icon } from "./Icon";
import {useViewportSelection, type SelectionEntry, type ViewportSelectionAccess} from "./ViewportSelectionTools";
import {transformRoomSelection} from "./roomHierarchy";
import {StudioViewport, ViewportTools, ViewportNavigation, beginViewportFrame, useViewportSize, viewportPoint, viewportZoom, type CanvasView} from "./StudioViewport";
import { RotationDial, type RotationDialGeometry } from "./RotationDial";
import { drawLadderPreview, mechanicPreviewCorners, mechanicPreviewHit, mechanicPreviews } from "./mechanicPreview";
import type { Frame, StoryRoom } from "./storyData";
import {playerLayer, type Placement} from "./scenePaths";
import {
  canRenameViewportItem, containsFrame, isMechanicItem, mechanicTarget, objectFrame, objectLayer, overlayCorners, overlayHit, sameViewportItem, sceneItemDisplayName, viewportOverlays,
  type ViewportCamera, type ViewportLayers, type ViewportOverlay, type ViewportSelection,
  type ViewportTransform, type MechanicSelection,
} from "./viewportItems";
import { addStageStop, drawStageHandles, drawStageLinks, moveStageHandle, pickStageHandle, pickStageLink, stageGraph,
  stageTravel, toggleStageLink, type StageHandle } from "./stageViewport";

export { VIEWPORT_ASSET_TYPE } from "./viewportItems";
export type { ViewportCamera, ViewportLayers, ViewportSelection, ViewportTransform } from "./viewportItems";

const colors: Record<string, string> = {
  spawn: "#94e5ba",
  solid: "#dbc49e",
  oneway: "#d2bdff",
  goal: "#ffd978",
  chime: "#ffd978",
  hazard: "#ff9b87",
  zone: "#83c6ae",
  switch: "#a9a4d1",
  plate: "#98b2d9",
  beetle: "#f9b185",
  checkpoint: "#77cbe5",
  lift: "#8cf5d3",
  door: "#98dbfc",
  arrival: "#f6d480",
  pickup: "#f8cc92",
};
const starterSheets: Record<string, { width: number; height: number; frameWidth: number }> = {
  chime: { width: 64, height: 24, frameWidth: 16 },
  beetle: { width: 48, height: 16, frameWidth: 24 },
  hazard: { width: 64, height: 32, frameWidth: 32 },
};
const starterArtKinds = new Set(["chime", "goal", "beetle", "hazard", "solid", "oneway", "lift", "door", "pickup"]);
const linkedColor = "#ffce68";
const resizeCorners = [
  { x: -1, y: -1 }, { x: 1, y: -1 }, { x: 1, y: 1 }, { x: -1, y: 1 },
];

function spriteFrame(node: Node2D, preview?: AnimationPreview | null) {
  return node.clips?.[preview?.clip ?? node.initial_clip ?? ""]?.frames[preview?.frame ?? 0];
}

function spriteBounds(node: Node2D, image?: HTMLImageElement, preview?: AnimationPreview | null) {
  const frame=spriteFrame(node,preview);
  const region = frame?.region ?? node.region;
  let width = node.size?.x ?? region?.width ?? image?.width ?? 0;
  let height = node.size?.y ?? region?.height ?? image?.height ?? 0;
  if(node.size && frame?.texture){
    const clip=node.clips![preview?.clip??node.initial_clip!];
    const basis=clip.frames.reduce((s,f)=>({x:Math.max(s.x,f.region.width),y:Math.max(s.y,f.region.height)}),{x:1,y:1});
    width*=frame.region.width/basis.x; height*=frame.region.height/basis.y;
  }
  const pivot = frame?.pivot ?? { x: node.pivot?.x ?? 0.5, y: node.pivot?.y ?? 0.5 };
  return { x: -width * pivot.x, y: -height * pivot.y, width, height, pivot, region };
}

function displayedCorners(rect: Frame, matrix: DOMMatrix) {
  return resizeCorners.map(({ x, y }) => matrix.transformPoint({
    x: rect.x + (x > 0 ? rect.width : 0),
    y: rect.y + (y > 0 ? rect.height : 0),
  }));
}

function enclosingFrame(points: XY[]): Frame | undefined {
  if (!points.length) return;
  const x = Math.min(...points.map(point => point.x)), y = Math.min(...points.map(point => point.y));
  return {x, y, width: Math.max(...points.map(point => point.x)) - x, height: Math.max(...points.map(point => point.y)) - y};
}

function drawOverlay(ctx: CanvasRenderingContext2D, overlay: ViewportOverlay, zoom: number, selected: boolean, linked: boolean) {
  const {shape,matrix} = overlay;
  const color = selected ? "#fff4b6" : linked ? linkedColor : overlay.color;
  ctx.save();
  if (matrix) ctx.transform(matrix.a,matrix.b,matrix.c,matrix.d,matrix.e,matrix.f);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = (selected||linked?2:1.5)/zoom;
  if (shape.kind === "rect") {
    const {x,y,width,height} = shape.frame;
    ctx.strokeRect(x,y,width,height);
  } else if(shape.kind==="polygon") {
    ctx.beginPath();
    shape.points.forEach((point,i)=>i?ctx.lineTo(point.x,point.y):ctx.moveTo(point.x,point.y));
    ctx.closePath();ctx.stroke();
  } else {
    ctx.beginPath(); ctx.arc(shape.center.x,shape.center.y,shape.radius,0,2*Math.PI); ctx.stroke();
    if (shape.marker) {
      ctx.beginPath(); ctx.arc(shape.center.x,shape.center.y,4/zoom,0,2*Math.PI); ctx.fill();
    }
  }
  ctx.restore();
  if (matrix && !selected && !linked) return;
  const anchor = shape.kind === "rect" ? shape.frame : shape.kind==="polygon"?shape.points[0]:shape.center;
  const {x,y} = matrix ? matrix.transformPoint(anchor) : anchor;
  ctx.save();
  ctx.font = `${11/zoom}px sans-serif`;
  ctx.fillStyle = "#202833";
  ctx.fillRect(x+4/zoom,y-14/zoom,ctx.measureText(overlay.label).width+8/zoom,16/zoom);
  ctx.fillStyle = color;
  ctx.fillText(overlay.label,x+8/zoom,y-2/zoom);
  ctx.restore();
}

type SpriteDrag = {
  index: number;
  matrix: DOMMatrix;
  inverse: DOMMatrix;
  parentInverse: DOMMatrix;
  rect: Frame & {pivot?: XY};
  corner?: XY;
  rotation?: {previous?: number; delta: number};
};

export type OpenSceneObjectMenu = (event: React.MouseEvent<HTMLElement>, item: ViewportSelection | null) => void;

type ViewportScene = {
  objectMenuRef?: React.RefObject<OpenSceneObjectMenu | null>;
  onRename?: (item: ViewportSelection) => void;
  selectionRef?:React.RefObject<ViewportSelectionAccess<ViewportSelection> | null>;
  toolbar?: React.ReactNode;
  onAdd: () => void;
  layers: ViewportLayers;
  selection: ViewportSelection | null;
  onSelect: (selection: ViewportSelection | null) => void;
  canDuplicate?: (selection: ViewportSelection | null) => boolean;
  onDuplicate?: (selection: ViewportSelection) => void;
  camera?: ViewportCamera;
  onCameraChange: (camera: ViewportCamera | undefined) => void;
  frameRequest?: number;
  transform?: ViewportTransform;
  onTransform?: (tool: ViewportTransform) => void;
  onLayersChange?: (layers: ViewportLayers) => void;
  assetPlacement?: {file: string; cancel: () => void};
  onDropAsset?: (asset: string, position: XY) => void;
  highlights?: string[];
};


type Props = {
  independent?:boolean;
  doc: Level;
  project: Project;
  layer: number;
  hidden: Set<number>;
  tool: Tool;
  tools?: Tool[];
  build?: boolean;
  tile: number;
  terrainBrush?: boolean;
  stamp?:number[][];
  kind: string;
  selected: string;
  selectedSprite?: number;
  excludedSprite?: number;
  lockSpriteAspect?: boolean;
  previewLift: string;
  animationPreview?:AnimationPreview|null;
  onSelect: (id: string) => void;
  onSelectSprite?: (index: number) => void;
  onCommit: (level: Level) => void;
  onTool: (t: Tool) => void;
  message: (s: string) => void;
  storyRoom?: StoryRoom;
  onStoryCommit?: (room:StoryRoom)=>void;
  onStartingView?: (frame:Frame|null)=>void;
  sceneIds?:string[];
  storyPlacement?:Placement|null;
  crossingPreview?:string;
  onStoryPlace?: (pos:XY)=>void;
  scene?: ViewportScene;
};
type Drag = {
  base: Level;
  draft: Level;
  start: XY;
  last: XY;
  type: Tool;
  changed: boolean;
  id?: string;
  view?: XY;
  sprite?: SpriteDrag;
  objectCorner?: XY;
  zone?: Obj;
  placed?: ViewportSelection;
  mechanic?: MechanicSelection;
  collider?: {index:number;origin:XY};
  resizeCorner?: XY;
  marker?: {origin:XY;point:XY;max?:XY};
  story?: {base:StoryRoom;draft:StoryRoom};
  stageHandle?: StageHandle;
};
export function MapCanvas(p: Props) {
  const canvas = useRef<HTMLCanvasElement>(null),
    images = useRef(new Map<string, HTMLImageElement>()),
    requestedImages = useRef(new Set<string>()),
    drag = useRef<Drag | null>(null);
  const [previewSeconds, setPreviewSeconds] = useState(0);
  const objectMenu = useRef<HTMLDivElement>(null);
  const contextItem = useRef<ViewportSelection | null>(null);
  const menuAnchor = useRef<HTMLElement | null>(null);
  useEffect(() => {
    setPreviewSeconds(0);
    if (!p.previewLift&&!p.crossingPreview) return;
    let request = 0,
      last = 0;
    const start = performance.now();
    const animate = (now: number) => {
      if (now - last >= 1000 / 30) {
        setPreviewSeconds((now - start) / 1000);
        last = now;
      }
      request = requestAnimationFrame(animate);
    };
    request = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(request);
  }, [p.previewLift,p.crossingPreview]);
  const [imageTick, tick] = useState(0),
    [rev, refresh] = useState(0);
  const dim=useViewportSize(canvas);
  const [localView, setLocalView] = useState<CanvasView>({ x: 12, y: 12, z: 1 }),
    [grid, setGrid] = useState(true),
    [cameraFrame,setCameraFrame]=useState(true),
    [guides, setGuides] = useState(true),
    [cursor, setCursor] = useState<XY>({ x: 0, y: 0 });
  const { scene } = p;
  const freeCamera=p.project.config.starter==="empty-2d";
  const customView=freeCamera?!!(p.doc.world2d.camera?.position || p.doc.world2d.camera?.zoom!==undefined):!!p.storyRoom?.startingCamera;
  const sceneActive = !!scene;
  const camera = scene?.camera;
  const { width: roomWidth, height: roomHeight } = p.doc;
  const view = useMemo(() => {
    if (!sceneActive) return localView;
    const center = camera?.center ?? { x: roomWidth / 2, y: roomHeight / 2 };
    const z = camera?.z ?? Math.max(0.08, Math.min((dim.w - 38) / roomWidth, (dim.h - 48) / roomHeight, 3));
    return { x: dim.w / 2 - center.x * z, y: dim.h / 2 - center.y * z, z };
  }, [sceneActive, localView, camera, roomWidth, roomHeight, dim]);
  const frameRequest = useRef(scene?.frameRequest);
  const artShown = scene?.layers.art ?? true;
  const rotateMode = scene?.transform === "rotate";
  const rotating = !!drag.current?.sprite?.rotation;
  const showDial = !!scene && p.tool === "select" && !p.storyPlacement && !p.onStoryPlace && (rotateMode || rotating);
  const selectedObject = scene ? (scene.selection?.kind === "object" ? scene.selection.id : "") : p.selected;
  const selectedSprite = scene ? (scene.selection?.kind === "entity" ? scene.selection.index : -1) : p.selectedSprite;
  const story=drag.current?.story?.draft??p.storyRoom;
  const overlays = scene ? viewportOverlays(drag.current?.draft ?? p.doc, story, scene.layers) : [];
  const mechanicArt=useMemo(()=>sceneActive?mechanicPreviews(p.doc,p.project.config.starter):[],
    [p.doc,p.project.config.starter,sceneActive]);
  const stageLinks = useMemo(() => scene?.layers.logic ? stageGraph(p.doc,scene.selection) : undefined,
    [p.doc,scene?.layers.logic,scene?.selection]);
  function setView(value: SetStateAction<CanvasView>) {
    if (!scene) { setLocalView(value); return; }
    const next = typeof value === "function" ? value(view) : value;
    scene.onCameraChange({
      center: { x: (dim.w / 2 - next.x) / next.z, y: (dim.h / 2 - next.y) / next.z },
      z: next.z,
    });
  }
  const startingFrame=captureStartingFrame(freeCamera,{x:(dim.w/2-view.x)/view.z,y:(dim.h/2-view.y)/view.z},
    {x:dim.w/view.z,y:dim.h/view.z});
  const aspectLabel=freeCamera?"16:9":"7:4";
  function setStartingView(reset:boolean) {
    p.onStartingView?.(reset?null:startingFrame);
    if(scene?.selection?.kind==="shot")scene.onSelect(null);
    setCameraFrame(true);
    p.message(reset?"Default starting view restored.":"Starting view set.");
  }
  const candidate=p.storyPlacement?.kind==="crossing"&&p.storyPlacement.near?cursor:null;
  const frameView = (full = false) => {
    if (scene) { scene.onCameraChange(undefined); return; }
    const z = Math.max(
      0.08,
      Math.min(
        (dim.w - 38) / (full ? p.doc.width : Math.min(p.doc.width, 512)),
        (dim.h - 48) / (full ? p.doc.height : Math.min(p.doc.height, 320)),
        3,
      ),
    );
    setView({
      x: full ? (dim.w - p.doc.width * z) / 2 : 20,
      y: full ? (dim.h - p.doc.height * z) / 2 : 18,
      z,
    });
  };
  useEffect(() => {
    if (!dim.w || !dim.h || sceneActive) return;
    drag.current = null;
    frameView();
  }, [p.project.path, p.doc.id, dim.w, dim.h, sceneActive]);
  useEffect(() => {
    images.current = new Map();
    requestedImages.current = new Set();
    return () => {
      images.current = new Map();
    };
  }, [p.project.assetURLs]);
  function texture(path?:string) {
    if (!path) return;
    const cache=images.current, pending=requestedImages.current, url=p.project.assetURLs[path];
    if (!url || cache.has(path) || pending.has(path)) return cache.get(path);
    pending.add(path);
    loadImage(url).then(image=>{
      if (images.current!==cache) return;
      cache.set(path,image);
      tick(value=>value+1);
    }).catch(()=>{});
  }
  function point(e: {clientX:number;clientY:number}) {
    return viewportPoint(canvas.current!,view,e);
  }
  const baseBranches=useMemo(()=>previewSceneBranches(p.doc,p.project.sceneAssets),[p.doc,p.project.sceneAssets]);
  function visualsFor(level:Level){return level===p.doc?baseBranches:previewSceneBranches(level,p.project.sceneAssets);}
  function spriteGeometry(level: Level, index: number): {rect:Frame;matrix:DOMMatrix;inverse:DOMMatrix;corners:XY[]}|null {
    const node = level.world2d.entities[index];
    if (!artShown || !node || p.hidden.has(index) || node.visible === false || node.opacity === 0) return null;
    if(node.kind==="scene_instance"){
      const visual=visualsFor(level),matrix=transform(level,node.transform),inverse=matrix.inverse();
      if(visual.level===level || visual.level.world2d.entities[index].kind==="scene_instance")return null;
      const points=visual.owners.flatMap((owner,i)=>{
        if(owner!==index)return [];
        const child=visual.level.world2d.entities[i];
        if(child.kind==="tile_layer" && child.tileset && child.rows){
          const box={x:0,y:0,width:(child.rows[0]?.length??0)*child.tileset.tile_width,height:child.rows.length*child.tileset.tile_height};
          return displayedCorners(box,transform(visual.level,child.transform));
        }
        return spriteGeometry(visual.level,i)?.corners??[];
      });
      if(!points.length)return null;
      const rect=enclosingFrame(points.map(point=>inverse.transformPoint(point)));
      return rect?{rect,matrix,inverse,corners:displayedCorners(rect,matrix)}:null;
    }
    const preview = p.animationPreview?.index === index ? p.animationPreview : null;
    const rig = scene && node.kind === "rig" && node.rig ? p.project.rigs?.[node.rig] : undefined;
    const rect = node.kind === "sprite" && node.texture
      ? spriteBounds(node, images.current.get(spriteFrame(node,preview)?.texture??node.texture), preview)
      : rig ? enclosingFrame(posedParts(rig,preview?.clip ?? node.initial_clip ?? "",preview?.time ?? 0)
        .flatMap(({part,m,positions})=>positions?positions.map(v=>m.transformPoint({x:(v.x-part.pivot.x)*part.size.x,y:(v.y-part.pivot.y)*part.size.y})):
          displayedCorners({x:-part.pivot.x*part.size.x,y:-part.pivot.y*part.size.y,width:part.size.x,height:part.size.y},m))
        .map(point=>({x:point.x*(node.flip_x?-1:1),y:point.y*(node.flip_y?-1:1)}))) : undefined;
    if (!rect || !(rect.width > 0 && rect.height > 0)) return null;
    const matrix = transform(level, node.transform);
    const inverse = matrix.inverse();
    if (!Number.isFinite(inverse.a) || !Number.isFinite(inverse.d)) return null;
    return { rect, matrix, inverse, corners: displayedCorners(rect, matrix) };
  }
  function hitCorner(level: Level, index: number, at: XY) {
    const geometry = spriteGeometry(level, index);
    if (!geometry) return undefined;
    return cornerAt(geometry.corners,at);
  }
  function cornerAt(corners: XY[], at: XY) {
    let distance = 9 / view.z;
    let hit: XY | undefined;
    for (const [i, corner] of corners.entries()) {
      const gap = Math.hypot(at.x - corner.x, at.y - corner.y);
      if (gap < distance) {
        distance = gap;
        hit = resizeCorners[i];
      }
    }
    return hit;
  }
  function hitSprite(level: Level, at: XY) {
    const entities = level.world2d.entities;
    let selected = -1;
    let highest = -Infinity;
    for (let index = 0; index < entities.length; index++) {
      const layer = entities[index].layer ?? 0;
      if ((!scene && index === p.excludedSprite) || layer < highest) continue;
      const geometry = spriteGeometry(level, index);
      if (!geometry) continue;
      const { rect, inverse } = geometry;
      const local = inverse.transformPoint(at);
      if (containsFrame(rect, local)) {
        selected = index;
        highest = layer;
      }
    }
    return selected;
  }
  function rotationHandle(corners: XY[], matrix: DOMMatrix) {
    const top = {x:(corners[0].x + corners[1].x)/2,y:(corners[0].y + corners[1].y)/2};
    const length = Math.hypot(matrix.c, matrix.d);
    const offset = 22 / view.z / length;
    return {top, knob:{x:top.x-matrix.c*offset,y:top.y-matrix.d*offset}};
  }
  function sceneDial(level: Level, index: number, geometry = spriteGeometry(level, index)): RotationDialGeometry | null {
    if (!geometry) return null;
    const pose = level.world2d.transforms[level.world2d.entities[index].transform];
    if (!pose) return null;
    const {e, f} = geometry.matrix;
    const bounds = Math.max(...geometry.corners.map(corner => Math.hypot(corner.x - e, corner.y - f)));
    return {
      center: {x: view.x + e * view.z, y: view.y + f * view.z},
      radius: Math.min(155, Math.max(42, bounds * view.z + 16)),
      degrees: pose.rotation_degrees ?? 0,
      parent: transform(level, pose.parent ?? -1),
    };
  }
  function hitRotation(level: Level, index: number, at: XY) {
    const geometry = spriteGeometry(level,index);
    if (!geometry) return false;
    if (rotateMode) {
      const dial = sceneDial(level, index, geometry);
      if (!dial) return false;
      const distance = Math.hypot(at.x - geometry.matrix.e, at.y - geometry.matrix.f) * view.z;
      return Math.abs(distance - dial.radius) <= 8;
    }
    const { knob } = rotationHandle(geometry.corners,geometry.matrix);
    return Math.hypot(at.x-knob.x,at.y-knob.y) <= 9/view.z;
  }
  function hitObjectCorner(level: Level, at: XY) {
    const object = level.objects.find(item=>item.id === selectedObject);
    if (!scene || !object?.width || !object.height || !objectSelectable(level,object)) return undefined;
    return cornerAt(displayedCorners(objectFrame(object),new DOMMatrix()),at);
  }
  function overlayHandles(level:Level) {
    const item=scene?.selection;
    if(item?.kind==="collider" && scene?.layers.collision){
      const collider=level.world2d.colliders?.[item.index];
      if(collider)return displayedCorners(colliderFrame(collider.shape),transform(level,collider.transform));
    }
    if(isMechanicItem(item)&&scene?.layers.logic){
      const row=mechanicTarget(level,item);
      if(row&&"width" in row)return displayedCorners(row,new DOMMatrix());
      if(row&&item.kind==="power-up"){
        const radius=Number("radius" in row?row.radius??20:20);
        return displayedCorners({x:row.x-radius,y:row.y-radius,width:2*radius,height:2*radius},new DOMMatrix());
      }
    }
    return [];
  }
  function objectOverlay(object: Obj) {
    return !!scene && (scene.layers[objectLayer(object)] || object.kind === "door" && scene.layers.collision);
  }
  function fallbackArt(level: Level, object: Obj) {
    const key = object.kind === "solid" || object.kind === "oneway" || object.kind === "lift" ? "platform" :
      object.kind === "goal" ? "bell_tower" : object.kind === "hazard" ? "vent" : object.kind;
    const image = p.project.config.art?.[key];
    if (!image || !starterArtKinds.has(object.kind) ||
      level.world2d.entities.some(node=>node.name===object.id && (node.kind==="sprite" || node.kind==="rig"))) return undefined;
    return image;
  }
  function objectSelectable(level: Level, object: Obj) {
    return objectOverlay(object) || artShown && !!fallbackArt(level,object);
  }
  function pickScene(level: Level, at: XY): ViewportSelection | null {
    const selected=overlays.find(row=>sameViewportItem(scene?.selection,row.item)&&overlayHit(row,at,view.z));
    if(selected && (selected.item.kind==="render-light" || p.storyRoom && storyMarker(p.storyRoom,selected.item)))return selected.item;
    const overlay = [...overlays].reverse().find(item=>overlayHit(item,at,view.z));
    if (overlay && overlay.item.kind !== "camera" && overlay.item.kind !== "shot" && overlay.item.kind !== "entity") return overlay.item;
    const objects = [...level.objects].reverse().filter(item=>containsFrame(objectFrame(item),at));
    const object = objects.find(item=>scene?.layers.logic && objectLayer(item)==="logic") ??
      objects.find(item=>objectSelectable(level,item));
    if (object) return {kind:"object",id:object.id};
    if (overlay) return overlay.item;
    const linked = stageLinks ? pickStageLink(stageLinks,at,view.z) : null;
    if (linked) return linked;
    if(artShown) for(let index=mechanicArt.length-1;index>=0;index--){
      const art=mechanicArt[index];
      if((art.kind==="ladder"||images.current.has(art.asset))&&mechanicPreviewHit(art,at)) return art.item;
    }
    const index = hitSprite(level,at);
    return index < 0 ? null : {kind:"entity",index};
  }
  function frameSelection(selection = scene?.selection) {
    if (!selection) { frameView(true); return; }
    const object = selection.kind === "object" ? p.doc.objects.find(item=>item.id===selection.id) : undefined;
    const artwork = selection.kind === "entity" ? spriteGeometry(p.doc,selection.index) : null;
    const points = artwork?.corners ?? overlays.filter(item=>sameViewportItem(selection,item.item)).flatMap(overlayCorners);
    if(artShown) for(const art of mechanicArt)
      if(sameViewportItem(selection,art.item)) points.push(...mechanicPreviewCorners(art));
    if(selection.kind==="stage"&&stageLinks) for(const link of stageLinks.lines)
      if(link.owner===selection.id) points.push(link.from,link.to);
    const frame = object ? objectFrame(object) : enclosingFrame(points);
    if (!frame) { frameView(true); return; }
    const z = Math.max(.08,Math.min((dim.w-80)/Math.max(1,frame.width),(dim.h-80)/Math.max(1,frame.height),8));
    setView({x:dim.w/2-(frame.x+frame.width/2)*z,y:dim.h/2-(frame.y+frame.height/2)*z,z});
  }
  function sceneEntries(at?:XY):SelectionEntry<ViewportSelection>[] {
    const found=new Map<string,SelectionEntry<ViewportSelection>>();
    function add(item:ViewportSelection,label:string,bounds:Frame|undefined,movable:boolean) {
      if(!bounds)return;
      const id=JSON.stringify(item);
      if(!found.has(id))found.set(id,{item,label:sceneItemDisplayName(p.doc,item,p.storyRoom)??label,bounds,movable});
    }
    for(const overlay of [...overlays].reverse()) if(!at||overlayHit(overlay,at,view.z))
      add(overlay.item,overlay.label,enclosingFrame(overlayCorners(overlay)),isMechanicItem(overlay.item));
    for(const obj of [...p.doc.objects].reverse()) {
      const box=objectFrame(obj);
      if(objectSelectable(p.doc,obj)&&(!at||containsFrame(box,at)))add({kind:"object",id:obj.id},obj.id,box,true);
    }
    if(artShown) {
      for(const art of [...mechanicArt].reverse()) if(!at||mechanicPreviewHit(art,at))
        add(art.item,"id" in art.item?art.item.id:art.item.kind,enclosingFrame(mechanicPreviewCorners(art)),isMechanicItem(art.item));
      const artwork=p.doc.world2d.entities.map((node,index)=>({node,index})).sort((a,b)=>(b.node.layer??0)-(a.node.layer??0)||b.index-a.index);
      for(const {node,index} of artwork) {
        const g=spriteGeometry(p.doc,index);
        if(g&&(!at||containsFrame(g.rect,g.inverse.transformPoint(at))))add({kind:"entity",index},node.name??node.kind,enclosingFrame(g.corners),true);
      }
    }
    return [...found.values()];
  }
  const openObjectMenu: OpenSceneObjectMenu = (event, item) => {
    event.preventDefault();
    const menu = objectMenu.current;
    if (!menu) return;
    menu.hidePopover();
    if (!item || drag.current || !scene) return;
    contextItem.current = item;
    menuAnchor.current = event.currentTarget;
    const clone = menu.querySelector<HTMLButtonElement>("[data-clone-object]");
    if (clone) clone.hidden = !scene.canDuplicate?.(item);
    const rename = menu.querySelector<HTMLButtonElement>("[data-rename-object]");
    if (rename) rename.hidden = !scene.onRename || !canRenameViewportItem(item);
    event.currentTarget.focus();
    const anchor = event.currentTarget.getBoundingClientRect();
    const keyboard = event.clientX === 0 && event.clientY === 0;
    const x = keyboard ? anchor.left : event.clientX, y = keyboard ? anchor.bottom : event.clientY;
    menu.style.left = x + "px";
    menu.style.top = y + "px";
    menu.showPopover();
    const bounds = menu.getBoundingClientRect();
    menu.style.left = Math.max(0, Math.min(x, window.innerWidth - bounds.width)) + "px";
    menu.style.top = Math.max(0, Math.min(y, window.innerHeight - bounds.height)) + "px";
    (clone && !clone.hidden ? clone : menu.querySelector("button"))?.focus();
  };
  useImperativeHandle(scene?.objectMenuRef, () => openObjectMenu);
  const selectionTools=useViewportSelection<ViewportSelection>({
    selectionRef:scene?.selectionRef,
    enabled:!!scene&&p.tool==="select"&&!p.storyPlacement&&!scene.assetPlacement, primary:scene?.selection??null,
    keyOf:item=>item.kind==="entity"?JSON.stringify(["entity",p.doc.world2d.entities[item.index]?.name??item.index]):JSON.stringify(item),
    select:item=>scene?.onSelect(item),entries:()=>sceneEntries(),hits:at=>{
      const first=pickScene(p.doc,at);
      const rest=sceneEntries(at).map(row=>row.item);
      return first?[first,...rest.filter(item=>!sameViewportItem(first,item))]:rest;
    },toWorld:point,view,transform:scene?.transform??"move",snapshot:p.doc,
    canCapture:(at,e)=>!(stageLinks && (pickStageHandle(stageLinks,at,view.z)||e.shiftKey&&stageLinks.hint)) &&
      !(selectedSprite!==undefined&&(hitCorner(p.doc,selectedSprite,at)||hitRotation(p.doc,selectedSprite,at))) &&
      !hitObjectCorner(p.doc,at) && !cornerAt(overlayHandles(p.doc),at),
    commit:(items,change)=>{
      const next=clone(p.doc);
      try {transformRoomSelection(next,items,change);}
      catch(error){p.message(error instanceof Error?error.message:String(error));return;}
      p.onCommit(next);
    },
  });
  useEffect(() => {
    if (scene?.frameRequest === undefined || scene.frameRequest === frameRequest.current) return;
    frameRequest.current = scene.frameRequest;
    frameSelection();
  }, [scene?.frameRequest]);

  function writeSpritePose(d: Drag, changed: boolean, update: Partial<Level["world2d"]["transforms"][number]>) {
    const index = d.sprite!.index;
    const oldNode = d.base.world2d.entities[index], node = d.draft.world2d.entities[index];
    d.changed = changed;
    if (!changed) {
      node.size = oldNode.size;
      node.transform = oldNode.transform;
      d.draft.world2d.transforms = structuredClone(d.base.world2d.transforms);
      if (d.base.world2d.colliders) d.draft.world2d.colliders = structuredClone(d.base.world2d.colliders);
      return;
    }
    Object.assign(editableEntityPose(d.draft,index),update);
  }

  function updateSprite(d: Drag, at: XY, lockAspect: boolean, snap: boolean) {
    const { index, matrix, inverse, parentInverse, rect, corner, rotation } = d.sprite!;
    const from = inverse.transformPoint(d.start), to = inverse.transformPoint(at);
    let dx = to.x - from.x, dy = to.y - from.y;
    const oldNode = d.base.world2d.entities[index];
    const node = d.draft.world2d.entities[index];
    const original = d.base.world2d.transforms[oldNode.transform];
    const previous = original?.position ?? { x: 0, y: 0 };
    if (rotation) {
      if (Math.hypot(at.x - matrix.e, at.y - matrix.f) * view.z < 4) return;
      const parentTo = parentInverse.transformPoint(at);
      const angle = Math.atan2(parentTo.y - previous.y, parentTo.x - previous.x);
      if (rotation.previous !== undefined)
        rotation.delta += (angle - rotation.previous + 3 * Math.PI) % (2 * Math.PI) - Math.PI;
      rotation.previous = angle;
      const before = original.rotation_degrees ?? 0;
      const degrees = before + rotation.delta * 180 / Math.PI;
      const next = selectionTools.snapAngle(degrees,snap);
      writeSpritePose(d,Math.abs(next-before)>1e-6,{rotation_degrees:next});
      return;
    }
    let nextScale: XY | undefined;
    if (corner) {
      const minimum = 0.1;
      let width = Math.max(minimum, rect.width + dx * corner.x);
      let height = Math.max(minimum, rect.height + dy * corner.y);
      if (lockAspect || oldNode.kind === "rig" || oldNode.kind==="scene_instance") {
        const scale = (width * rect.width + height * rect.height) /
          (rect.width ** 2 + rect.height ** 2);
        width = rect.width * scale;
        height = rect.height * scale;
      }
      // Keep the opposite corner fixed even when this sprite has a custom pivot.
      const fixed = {x:rect.x + (corner.x < 0 ? rect.width : 0),y:rect.y + (corner.y < 0 ? rect.height : 0)};
      if (oldNode.kind === "rig" || oldNode.kind==="scene_instance") {
        const factor = width / rect.width;
        nextScale = {x:(original.scale?.x ?? 1)*factor,y:(original.scale?.y ?? 1)*factor};
        dx = fixed.x*(1-factor);
        dy = fixed.y*(1-factor);
      } else {
        node.size = { x: width, y: height };
        dx = (rect.width - width) * ((corner.x < 0 ? 1 : 0) - (rect.pivot?.x ?? .5));
        dy = (rect.height - height) * ((corner.y < 0 ? 1 : 0) - (rect.pivot?.y ?? .5));
      }
    }
    const worldPosition=matrix.transformPoint({x:dx,y:dy});
    const position = parentInverse.transformPoint(scene&&!corner?selectionTools.snapPoint(worldPosition):worldPosition);
    const sized = nextScale ? Math.abs(nextScale.x-(original.scale?.x??1)) > 1e-6 :
      !!corner && (Math.abs(node.size!.x - rect.width) > 1e-6 || Math.abs(node.size!.y - rect.height) > 1e-6);
    writeSpritePose(d,sized||Math.abs(position.x-previous.x)>1e-6||Math.abs(position.y-previous.y)>1e-6,
      {position:{x:position.x,y:position.y},...(nextScale ? {scale:nextScale} : {})});
  }
  function zoom(z: number, cx = dim.w / 2, cy = dim.h / 2) {
    setView(v=>viewportZoom(v,Math.max(.08,Math.min(20,z)),{x:cx,y:cy}));
  }
  useEffect(() => {
    const el=canvas.current;
    if (!el) return;
    const context=beginViewportFrame(el,dim,view);
    if (!context) return;
    const ctx=context;
    ctx.imageSmoothingEnabled=smooth(p.project.config.artProfile);
    const level = drag.current?.draft ?? p.doc;
    ctx.fillStyle = p.project.config.starter === "depot" ? "#30363d" : "#9dcfd8";
    ctx.fillRect(0, 0, level.width, level.height);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, level.width, level.height);
    ctx.clip();
    const art = p.project.config.art ?? {},
      sky = texture(art.sky),
      skyline = texture(art.skyline);
    if (artShown && sky) for (let x = 0; x < level.width; x += 512) ctx.drawImage(sky, x, 0, 512, level.height);
    if (artShown && skyline)
      for (let x = 0; x < level.width; x += 512)
        ctx.drawImage(skyline, x, Math.max(0, level.height - 208), 512, 208);
    const depth=p.storyRoom?.depth;
    const crossing=depth?.crossings?.find(row=>row.id===p.crossingPreview);
    const nearLayer=depth?.nearLayer??playerLayer(level,p.project.definition?.player),farLayer=depth?.farLayer??nearLayer-2;
    const duration=crossing?.seconds??0.35,hold=0.65,phase=previewSeconds%(2*(duration+hold));
    const progress=Math.max(0,Math.min(1,phase<duration+hold?phase/duration:1-(phase-duration-hold)/duration));
    const feet=crossing&&{x:crossing.near.x+(crossing.far.x-crossing.near.x)*progress,y:crossing.near.y+(crossing.far.y-crossing.near.y)*progress};
    const previewLayer=progress<0.5?nearLayer:farLayer;
    const visuals=visualsFor(level);
    const sorted = visuals.level.world2d.entities.map((node,index)=>{
      const previewPlayer=!!feet&&node.name===(p.project.definition?.player??"player");
      return {node,index,previewPlayer,layer:previewPlayer?previewLayer:node.layer??0};
    }).sort((a,b)=>a.layer-b.layer);
    for (const { node: n, index, previewPlayer } of sorted) {
      if (!artShown || p.hidden.has(visuals.owners[index]) || n.visible === false) continue;
      const mat = transform(visuals.level, n.transform);
      ctx.save();
      if(feet&&previewPlayer){
        const height=n.size?.y??n.region?.height??n.clips?.[n.initial_clip??""]?.frames[0]?.region.height??texture(n.texture)?.height??0;
        ctx.translate(feet.x,feet.y-(n.kind==="sprite"?height*(1-(n.pivot?.y??0.5))*mat.d:0));
        ctx.transform(mat.a,mat.b,mat.c,mat.d,0,0);
      }else ctx.transform(mat.a, mat.b, mat.c, mat.d, mat.e, mat.f);
      ctx.globalAlpha = n.opacity ?? 1;
      ctx.imageSmoothingEnabled=smooth(p.project.config.artProfile,n.sampling);
      const preview=p.animationPreview?.index===index ? p.animationPreview : null;
      if (n.kind === "tile_layer" && n.tileset && n.rows) {
        const ts = n.tileset,
          img = texture(ts.texture),palette=tilePalette(ts.tiles);
        if (img)
          for (let y = 0; y < n.rows.length; y++)
            for (let x = 0; x < n.rows[y].length; x++) {
              const r = palette.get(n.rows[y][x])?.region;
              if (r)
                drawRegion(
                  ctx,img,r,
                  x * ts.tile_width,
                  y * ts.tile_height,
                  ts.tile_width,
                  ts.tile_height,
                );
            }
      } else if (n.kind === "rig" && n.rig && p.project.rigs?.[n.rig]) {
        for(const part of p.project.rigs[n.rig].parts) texture(part.texture);
        ctx.scale(n.flip_x ? -1 : 1,n.flip_y ? -1 : 1);
        drawRig(ctx,p.project.rigs[n.rig],preview?.clip??n.initial_clip??"",preview?.time??0,images.current);
      } else if (n.kind === "sprite") {
        const img = texture(spriteFrame(n,preview)?.texture ?? n.texture);
        if (img) {
          const { x, y, width: w, height: h, region } = spriteBounds(n, img, preview);
          ctx.translate(x, y);
          if (n.flip_x || n.flip_y) {
            ctx.translate(n.flip_x ? w : 0, n.flip_y ? h : 0);
            ctx.scale(n.flip_x ? -1 : 1, n.flip_y ? -1 : 1);
          }
          if(n.polygon)drawPolygon(ctx,img,region,n.polygon,w,h);
          else drawRegion(
            ctx,img,region,
            0,
            0,
            w,
            h,
          );
        }
      }
      ctx.restore();
    }
    if(scene&&artShown) {
      const previews=level===p.doc?mechanicArt:mechanicPreviews(level,p.project.config.starter);
      for(const art of previews) {
        const img=art.kind==="image"?texture(art.asset):undefined;
        if(art.kind==="image"&&!img) continue;
        ctx.save();
        ctx.translate(art.center.x,art.center.y);
        if(art.angle) ctx.rotate(art.angle);
        if(img) ctx.drawImage(img,-art.width/2,-art.height/2,art.width,art.height);
        else drawLadderPreview(ctx,art.width,art.height);
        ctx.restore();
      }
    }
    if (scene?.layers.collision) for (const {node:n} of sorted) {
      if (n.kind !== "tile_layer" || !n.tileset || !n.rows) continue;
      const {tile_width:w,tile_height:h,tiles} = n.tileset;
      const palette=tilePalette(tiles);
      const matrix = transform(level,n.transform);
      const inverse = matrix.inverse();
      const visible = enclosingFrame(displayedCorners({x:-view.x/view.z,y:-view.y/view.z,
        width:dim.w/view.z,height:dim.h/view.z},inverse));
      if (!visible || !Number.isFinite(visible.x) || !Number.isFinite(visible.y)) continue;
      const minX = Math.max(0,Math.floor(visible.x/w)), maxX = Math.ceil((visible.x+visible.width)/w);
      const minY = Math.max(0,Math.floor(visible.y/h)), maxY = Math.min(n.rows.length,Math.ceil((visible.y+visible.height)/h));
      ctx.save();
      ctx.transform(matrix.a,matrix.b,matrix.c,matrix.d,matrix.e,matrix.f);
      ctx.strokeStyle = "#f6b480";
      ctx.fillStyle = "#f6b48028";
      ctx.lineWidth = 1/view.z;
      for (let row=minY;row<maxY;row++) for (let column=minX;column<Math.min(n.rows[row].length,maxX);column++) {
        const tile = palette.get(n.rows[row][column]),type=tile?.collision;
        if(type==="solid"&&tile?.collision_polygon?.length){
          ctx.beginPath();
          tile.collision_polygon.forEach(([x,y],i)=>{if(i)ctx.lineTo(column*w+x,row*h+y);else ctx.moveTo(column*w+x,row*h+y);});
          ctx.closePath();ctx.fill();ctx.stroke();
        } else if (type === "solid") {
          ctx.fillRect(column*w,row*h,w,h);
          ctx.strokeRect(column*w,row*h,w,h);
        } else if (type === "top") {
          ctx.beginPath(); ctx.moveTo(column*w,row*h); ctx.lineTo((column+1)*w,row*h); ctx.stroke();
        }
      }
      ctx.restore();
    }
    const active = level.world2d.entities[p.layer]?.tileset;
    if (grid && active && view.z * active.tile_width >= 6) {
      ctx.strokeStyle = "rgba(38,57,70,.18)";
      ctx.lineWidth = 1 / view.z;
      ctx.beginPath();
      for (let x = 0; x < level.width; x += active.tile_width) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x, level.height);
      }
      for (let y = 0; y < level.height; y += active.tile_height) {
        ctx.moveTo(0, y);
        ctx.lineTo(level.width, y);
      }
      ctx.stroke();
    }
    const linked = new Set(scene?.highlights);
    const isLinked = (id: string | undefined) => !!id && linked.has(`${level.id}/${id}`);
    for (const o of level.objects) {
      const {x,y,width:w,height:h} = objectFrame(o);
      const sel = o.id === selectedObject;
      const linkedObject = isLinked(o.id);
      const outlineShown = scene
        ? objectOverlay(o) || (sel||linkedObject) && objectSelectable(level,o) || drag.current?.zone?.id === o.id
        : guides || sel;
      const src = artShown ? fallbackArt(level,o) : undefined, im = texture(src);
      let displayX = x,
        displayY = y;
      if (o.kind === "lift" && outlineShown) {
        const dx = o.travelX ?? 0,
          dy = o.travelY ?? 0,
          dist = Math.hypot(dx, dy);
        const cx = x + w / 2,
          cy = y + h / 2;
        ctx.save();
        ctx.strokeStyle = colors.lift;
        ctx.lineWidth = (sel ? 2 : 1) / view.z;
        ctx.setLineDash([5 / view.z, 4 / view.z]);
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + dx, cy + dy);
        ctx.stroke();
        ctx.strokeRect(x + dx, y + dy, w, h);
        ctx.setLineDash([]);
        ctx.fillStyle = colors.lift;
        ctx.beginPath();
        ctx.arc(cx + dx, cy + dy, 3 / view.z, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        if (o.id === p.previewLift && dist > 0) {
          const phase = ((previewSeconds * (o.speed ?? 0)) / dist) % 2;
          const fraction = phase <= 1 ? phase : 2 - phase;
          displayX += dx * fraction;
          displayY += dy * fraction;
        }
      }
      if (im) {
        const authored=level.world2d.entities.find(n=>n.kind==="sprite" && n.texture===src);
        const region=authored?.clips?.[authored.initial_clip??""]?.frames[0]?.region??authored?.region;
        const sheet = starterSheets[o.kind];
        const fw =
          sheet && im.width === sheet.width && im.height === sheet.height ? sheet.frameWidth : im.width;
        drawRegion(ctx,im,region??{x:0,y:0,width:fw,height:im.height},displayX,displayY,w,h);
      }
      if (o.kind === "arrival" && outlineShown) {
        ctx.strokeStyle = colors.arrival;
        ctx.lineWidth = 2 / view.z;
        ctx.beginPath();
        ctx.arc(o.x, o.y, 5, 0, Math.PI * 2);
        ctx.moveTo(o.x - 9, o.y);
        ctx.lineTo(o.x + 9, o.y);
        ctx.moveTo(o.x, o.y - 9);
        ctx.lineTo(o.x, o.y + 9);
        ctx.stroke();
      }
      if (o.kind === "checkpoint" && artShown && (!scene || !texture(level.mechanics?.graphics?.[o.id]))) {
        ctx.fillStyle = "#344452";
        ctx.fillRect(o.x - 1, o.y - 45, 2, 45);
        ctx.fillStyle = "#f2b85f";
        ctx.beginPath();
        ctx.moveTo(o.x + 1, o.y - 46);
        ctx.lineTo(o.x + 14, o.y - 42);
        ctx.lineTo(o.x + 1, o.y - 36);
        ctx.fill();
      }
      if (outlineShown) {
        if (scene && o.kind === "zone") {
          ctx.fillStyle = "#83c6ae20";
          ctx.fillRect(x,y,w,h);
        }
        ctx.strokeStyle = sel ? "#fff4b6" : linkedObject ? linkedColor : (colors[o.kind] ?? "white");
        ctx.lineWidth = (sel||linkedObject ? 2 : 1) / view.z;
        ctx.setLineDash(sel ? [] : linkedObject ? [6/view.z,3/view.z] : [3/view.z,3/view.z]);
        ctx.strokeRect(x, y, w, h);
        ctx.setLineDash([]);
        if (sel || linkedObject) {
          ctx.font = 11 / view.z + "px sans-serif";
          ctx.fillStyle = "#252b31";
          const label = o.displayName ?? o.id;
          ctx.fillRect(x, y - 15 / view.z, ctx.measureText(label).width + 8 / view.z, 15 / view.z);
          ctx.fillStyle = sel ? "#fff4b6" : linkedColor;
          ctx.fillText(label, x + 4 / view.z, y - 4 / view.z);
        }
      }
    }
    if(story||p.storyPlacement) {
      ctx.lineWidth=1.5/view.z;
      ctx.font=`${12/view.z}px sans-serif`;
      function label(id:string,x:number,y:number) {
        ctx.fillStyle="#202833";
        ctx.fillRect(x,y-14/view.z,ctx.measureText(id).width+8/view.z,16/view.z);
        ctx.fillStyle="#f5f7f8";
        ctx.fillText(id,x+4/view.z,y-2/view.z);
      }
      function outline(frame:Frame,id:string,color:string) {
        ctx.strokeStyle=color;
        ctx.strokeRect(frame.x,frame.y,frame.width,frame.height);
        label(id,frame.x,frame.y);
      }
      function marker(at:XY,radius:number,id:string,color:string) {
        ctx.strokeStyle=color;
        ctx.beginPath();ctx.arc(at.x,at.y,radius,0,Math.PI*2);ctx.stroke();
        ctx.beginPath();ctx.arc(at.x,at.y,3/view.z,0,Math.PI*2);ctx.stroke();
        label(id,at.x+4/view.z,at.y);
      }
      function connection(a:XY,b:XY) {
        ctx.save();ctx.strokeStyle="#224153";ctx.lineWidth=3/view.z;
        ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.stroke();
        ctx.setLineDash([6/view.z,5/view.z]);ctx.lineWidth=1.5/view.z;ctx.strokeStyle="#c9f9eb";ctx.stroke();ctx.restore();
      }
      if(!scene || scene.layers.logic) for(const row of depth?.crossings??[]) connection(row.near,row.far);
      if (!scene) for (const entry of viewportOverlays(level,story,{art:true,logic:true,collision:false}))
        if (entry.shape.kind === "rect") outline(entry.shape.frame,entry.label,entry.color);
        else if(entry.shape.kind==="circle")marker(entry.shape.center,entry.shape.radius,entry.label,entry.color);
      if((!scene || scene.layers.logic)&&p.storyPlacement?.kind==="crossing"&&p.storyPlacement.near&&candidate){
        connection(p.storyPlacement.near,candidate);marker(p.storyPlacement.near,8/view.z,"Near","#ffe386");marker(candidate,8/view.z,"Place far end","#84e9ed");
      }
      if(feet&&(!scene||scene.layers.logic)){
        ctx.fillStyle=progress<0.5?"#ffe386":"#84e9ed";
        ctx.beginPath();ctx.arc(feet.x,feet.y,3/view.z,0,2*Math.PI);ctx.fill();
        label((progress<0.5?"Near":"Far")+" · layer "+previewLayer,feet.x+5/view.z,feet.y+18/view.z);
      }
    }
    const graph = stageLinks && (level===p.doc ? stageLinks : stageGraph(level,scene?.selection));
    if(graph) drawStageLinks(ctx,graph,view.z);
    if (scene) for (const entry of overlays) {
      const id = "id" in entry.item ? entry.item.id : entry.item.kind === "entity" ? level.world2d.entities[entry.item.index]?.name : undefined;
      drawOverlay(ctx,entry,view.z,sameViewportItem(scene.selection,entry.item),isLinked(id));
    }
      if (scene?.layers.logic && level.world2d.navigation) {
        drawNavigation(ctx,level.world2d.navigation,view.z);
      }
      if(graph) drawStageHandles(ctx,graph,view.z);
    if (linked.size && artShown) level.world2d.entities.forEach((node,index)=>{
      if (!isLinked(node.name) || index===selectedSprite) return;
      const geometry=spriteGeometry(level,index);
      if (!geometry) return;
      ctx.save();
      ctx.strokeStyle=linkedColor;
      ctx.lineWidth=2/view.z;
      ctx.setLineDash([6/view.z,3/view.z]);
      ctx.beginPath();
      for (const [corner,point] of geometry.corners.entries()) {
        if (corner===0) ctx.moveTo(point.x,point.y);
        else ctx.lineTo(point.x,point.y);
      }
      ctx.closePath();
      ctx.stroke();
      ctx.restore();
    });
    ctx.restore();
    if(scene&&cameraFrame){
      const frame=gameCameraFrame(level,p.project,story,scene.selection);
      ctx.save();
      ctx.strokeStyle="#c9330c";ctx.lineWidth=2/view.z;ctx.setLineDash([8/view.z,4/view.z]);
      ctx.strokeRect(frame.x,frame.y,frame.width,frame.height);
      ctx.font=`650 ${10/view.z}px "IBM Plex Mono", Consolas, monospace`;
      const label=scene.selection?.kind==="shot"?"SHOT CAMERA VIEW":"STARTING CAMERA VIEW";
      const tagW=ctx.measureText(label).width+10/view.z, tagH=16/view.z;
      const tagY=frame.y-tagH-3/view.z;
      ctx.fillStyle="#f9f7f2e6";ctx.fillRect(frame.x,tagY,tagW,tagH);
      ctx.fillStyle="#b12b08";ctx.fillText(label,frame.x+5/view.z,tagY+11.5/view.z);
      ctx.restore();
    }
    if (p.tool === "select" && selectedSprite !== undefined && !p.storyPlacement) {
      const geometry = spriteGeometry(level, selectedSprite);
      if (geometry) {
        ctx.save();
        ctx.strokeStyle = "#213c4a";
        ctx.lineWidth = 4 / view.z;
        ctx.beginPath();
        geometry.corners.forEach((corner, index) => index === 0
          ? ctx.moveTo(corner.x, corner.y) : ctx.lineTo(corner.x, corner.y));
        ctx.closePath();
        ctx.stroke();
        ctx.strokeStyle = "#fff4b6";
        ctx.lineWidth = 1.5 / view.z;
        ctx.stroke();
        if (!showDial) for (const corner of geometry.corners) {
          const radius = 4 / view.z;
          ctx.fillStyle = "#fff4b6";
          ctx.fillRect(corner.x - radius, corner.y - radius, 2 * radius, 2 * radius);
          ctx.strokeStyle = "#213c4a";
          ctx.strokeRect(corner.x - radius, corner.y - radius, 2 * radius, 2 * radius);
        }
        if (scene && !showDial) {
          const {top,knob} = rotationHandle(geometry.corners,geometry.matrix);
          ctx.beginPath(); ctx.moveTo(top.x,top.y); ctx.lineTo(knob.x,knob.y);
          ctx.strokeStyle = "#fff4b6";
          ctx.stroke();
          ctx.beginPath(); ctx.arc(knob.x,knob.y,4/view.z,0,Math.PI*2); ctx.fill();
          ctx.strokeStyle = "#213c4a";
          ctx.stroke();
        }
        ctx.restore();
      }
    }
    const selectedPlacement = scene && p.tool === "select" && level.objects.find(object=>object.id===selectedObject);
    if (scene && p.tool==="select" && !p.storyPlacement) {
      const radius = 4/view.z;
      ctx.lineWidth = 1.5/view.z;
      const corners=selectedPlacement && selectedPlacement.width && selectedPlacement.height && objectSelectable(level,selectedPlacement)
        ? displayedCorners(objectFrame(selectedPlacement),new DOMMatrix()):overlayHandles(level);
      for (const corner of corners) {
        ctx.fillStyle = "#fff4b6";
        ctx.fillRect(corner.x-radius,corner.y-radius,2*radius,2*radius);
        ctx.strokeStyle = "#213c4a";
        ctx.strokeRect(corner.x-radius,corner.y-radius,2*radius,2*radius);
      }
    }
  }, [
    p.doc,
    p.project.config,
    p.project.rigs, p.animationPreview,
    p.hidden,
    selectedObject, selectedSprite, p.tool,
    p.previewLift,
    p.storyRoom,
    p.project.definition?.player,p.storyPlacement,p.crossingPreview,candidate,
    p.layer,
    dim,
    view,
    rev,
    imageTick,
    grid,cameraFrame,
    guides,
    artShown, scene?.selection, scene?.layers, scene?.highlights, showDial,
    previewSeconds,
  ]);
  function cell(doc: Level, pos: XY) {
    const layer = doc.world2d.entities[p.layer],
      ts = layer?.tileset;
    if (!ts || !layer.rows) return null;
    const q = transform(doc, layer.transform).inverse().transformPoint(pos);
    return { x: Math.floor(q.x / ts.tile_width), y: Math.floor(q.y / ts.tile_height), rows: layer.rows };
  }
  function stroke(d: Drag, pos: XY) {
    const hit = cell(d.draft, pos);
    if (!hit) return;
    const { x, y, rows } = hit,
      from = cell(d.draft, d.type === "rectangle" ? d.start : d.last)!;
    const tile = d.type === "erase" ? 0 : p.tile;
    const tiled:XY[]=[];
    const inside = (cx: number, cy: number) => cy >= 0 && cy < rows.length && cx >= 0 && cx < rows[cy].length;
    const put = (cx: number, cy: number,value=tile) => {
      if (inside(cx, cy) && rows[cy][cx] !== value) {
        rows[cy][cx] = value;
        if(p.terrainBrush)tiled.push({x:cx,y:cy});
        d.changed = true;
      }
    };
    if(d.type==="paint"&&p.stamp){
      p.stamp.forEach((row,dy)=>row.forEach((id,dx)=>put(x+dx,y+dy,id)));
      return;
    } else if (d.type === "fill") {
      if (!inside(x, y)) return;
      const old = rows[y][x];
      const palette=tilePalette(d.draft.world2d.entities[p.layer].tileset!.tiles);
      const oldTerrain=p.terrainBrush?palette.get(old)?.terrain:undefined;
      if (old === tile || oldTerrain && oldTerrain===palette.get(tile)?.terrain) return;
      const q = [[x, y]];
      put(x, y);
      for (let i = 0; i < q.length; i++) {
        const [a, b] = q[i];
        for (const [nx, ny] of [
          [a - 1, b],
          [a + 1, b],
          [a, b - 1],
          [a, b + 1],
        ])
          if (inside(nx, ny) && (oldTerrain?palette.get(rows[ny][nx])?.terrain===oldTerrain:rows[ny][nx]===old)) {
            put(nx, ny);
            q.push([nx, ny]);
          }
      }
    } else if (d.type === "rectangle") {
      for (
        let yy = Math.max(0, Math.min(y, from.y));
        yy <= Math.min(rows.length - 1, Math.max(y, from.y));
        yy++
      )
        for (
          let xx = Math.max(0, Math.min(x, from.x));
          xx <= Math.min(rows[yy].length - 1, Math.max(x, from.x));
          xx++
        )
          put(xx, yy);
    } else {
      const steps = Math.max(1, Math.abs(x - from.x), Math.abs(y - from.y));
      for (let i = 0; i <= steps; i++)
        put(Math.round(from.x + ((x - from.x) * i) / steps), Math.round(from.y + ((y - from.y) * i) / steps));
    }
    if(tiled.length)connectTerrain(rows,d.draft.world2d.entities[p.layer].tileset!.tiles,tiled);
  }
  function start(e: React.PointerEvent<HTMLCanvasElement>) {
    if (e.button === 2) return;
    e.currentTarget.focus();
    const at = point(e),
      tool = e.button === 1 || e.altKey ? "pan" : p.tool;
    e.currentTarget.style.removeProperty("cursor");
    if (scene?.assetPlacement && e.button === 0 && !e.altKey) {
      if (containsFrame({x:0,y:0,width:p.doc.width,height:p.doc.height},at))
        scene.onDropAsset?.(scene.assetPlacement.file,at);
      return;
    }
    if (p.onStoryPlace && e.button === 0 && !e.altKey) {
      if(at.x>=0 && at.y>=0 && at.x<p.doc.width && at.y<p.doc.height) p.onStoryPlace({x:Math.round(at.x),y:Math.round(at.y)});
      return;
    }
    const selectingSprite = tool === "select" && selectedSprite !== undefined && (scene || p.onSelectSprite);
    const rotation = !!scene && selectingSprite && hitRotation(p.doc,selectedSprite!,at);
    const corner = selectingSprite && !rotation && !rotateMode ? hitCorner(p.doc, selectedSprite!, at) : undefined;
    const objectCorner = tool === "select" && !corner && !rotation ? hitObjectCorner(p.doc,at) : undefined;
    const resizeCorner=tool==="select"&&!rotateMode?cornerAt(overlayHandles(p.doc),at):undefined;
    const stageHandle = tool==="select" && stageLinks ? pickStageHandle(stageLinks,at,view.z) : undefined;
    if (tool !== "pan" && !corner && !rotation && !objectCorner && !resizeCorner && !stageHandle &&
      (at.x < 0 || at.y < 0 || at.x >= p.doc.width || at.y >= p.doc.height)) return;
    const d: Drag = { base: p.doc, draft: clone(p.doc), start: at, last: at, type: tool, changed: false };
    drag.current = d;
    e.currentTarget.setPointerCapture(e.pointerId);
    if (tool === "pan") d.view = { x: e.clientX - view.x, y: e.clientY - view.y };
    else if (tool === "place") {
      const singleton = ["spawn", "goal"].includes(p.kind)
        ? d.draft.objects.find((o) => o.kind === p.kind)
        : undefined;
      const o = singleton ?? createObject(p.kind, Math.round(at.x), Math.round(at.y), d.draft.objects);
      if(!singleton&&p.sceneIds?.includes(o.id))o.id=uid(p.kind,p.sceneIds);
      if (o.kind === "door") {
        const docs = { ...p.project.documents, [d.draft.id]: d.draft };
        const target = [...Object.values(docs).filter((level) => level.id !== d.draft.id), d.draft].find(
          (level) => level.objects.some((item) => item.kind === "arrival"),
        );
        if (target) {
          o.targetLevel = target.id;
          o.targetArrival = target.objects.find((item) => item.kind === "arrival")!.id;
        }
      }
      o.x = Math.round(at.x);
      o.y = Math.round(at.y);
      if (!singleton) d.draft.objects.push(o);
      d.changed = true;
      if (scene) {
        d.placed = {kind:"object",id:o.id};
        if (o.kind === "zone") {
          o.x = Math.min(o.x,Math.ceil(p.doc.width)-1);
          o.y = Math.min(o.y,Math.ceil(p.doc.height)-1);
          o.width = Math.min(o.width!,p.doc.width-o.x);
          o.height = Math.min(o.height!,p.doc.height-o.y);
          d.zone = {...o};
        }
      } else p.onSelect(o.id);
    } else if (tool === "select" && scene) {
      if(stageHandle) {
        d.stageHandle=stageHandle;
        e.currentTarget.style.cursor="grabbing";
        return;
      }
      const picked: ViewportSelection | null = corner || rotation ? {kind:"entity",index:selectedSprite!} :
        objectCorner ? {kind:"object",id:selectedObject} : resizeCorner?scene.selection:pickScene(p.doc,at);
      d.resizeCorner=resizeCorner;
      if(e.shiftKey && stageLinks && (toggleStageLink(d.draft,scene.selection,picked)||addStageStop(d.draft,scene.selection,at))){
        d.changed=true;
        refresh((r)=>r+1);
        return;
      }
      if (!picked || !sameViewportItem(scene.selection,picked)) scene.onSelect(picked);
      if (picked?.kind === "entity") {
        const index = picked.index;
        const geometry = spriteGeometry(p.doc,index);
        const pose = p.doc.world2d.transforms[p.doc.world2d.entities[index].transform];
        if (pose && geometry && (scene.transform !== "scale" || corner || rotation)) {
          const parentInverse = transform(p.doc, pose.parent ?? -1).inverse();
          d.sprite = {...geometry, index, corner, parentInverse};
          if (rotation || rotateMode) {
            const from = parentInverse.transformPoint(at);
            const pivot = pose.position ?? {x: 0, y: 0};
            const closeToPivot = Math.hypot(at.x - geometry.matrix.e, at.y - geometry.matrix.f) * view.z < 4;
            d.sprite.rotation = {previous: closeToPivot ? undefined : Math.atan2(from.y - pivot.y, from.x - pivot.x), delta: 0};
            e.currentTarget.style.cursor = "crosshair";
          }
        }
      } else if (picked?.kind === "collider" && (resizeCorner || (scene.transform ?? "move")==="move")) {
        const shape=p.doc.world2d.colliders![picked.index];
        const matrix=transform(p.doc,shape.transform);
        d.collider={index:picked.index,origin:{x:matrix.e,y:matrix.f}};
      } else if (picked?.kind === "object" && ((scene.transform ?? "move") === "move" || objectCorner)) {
        d.id = picked.id;
        d.objectCorner = objectCorner;
      } else if (isMechanicItem(picked) && (resizeCorner || (scene.transform ?? "move") === "move")) {
        d.mechanic = picked;
      } else if(picked && (scene.transform??"move")==="move"){
        if(picked.kind==="render-light"){
          const point=d.draft.world2d.rendering?.lights?.[picked.index]?.position;
          if(point)d.marker={origin:{...point},point};
        }else if(p.storyRoom && p.onStoryCommit && storyMarker(p.storyRoom,picked)){
          d.story={base:p.storyRoom,draft:clone(p.storyRoom)};
          const point=storyMarker(d.story.draft,picked)!;
          const width=picked.kind==="shot"&&"width" in point?point.width:0,height=picked.kind==="shot"&&"height" in point?point.height:0;
          d.marker={origin:{x:point.x,y:point.y},point,max:picked.kind==="light"?undefined:{x:p.doc.width-width,y:p.doc.height-height}};
        }
      }
    } else if (tool === "select") {
      const spriteMode = p.selectedSprite !== undefined && !!p.onSelectSprite;
      const index = spriteMode ? (corner ? p.selectedSprite! : hitSprite(p.doc, at)) : -1;
      if (spriteMode && (index >= 0 || p.selectedSprite! >= 0)) p.onSelectSprite?.(index);
      const geometry = spriteGeometry(p.doc, index);
      if (geometry) {
        const node = p.doc.world2d.entities[index];
        const pose = p.doc.world2d.transforms[node.transform];
        // The first selection can change inspector layout and frame the room again.
        if (pose && p.selectedSprite === index) d.sprite = {
          ...geometry, index, corner,
          parentInverse: transform(p.doc, pose.parent ?? -1).inverse(),
        };
      } else {
        const o = [...p.doc.objects].reverse().find((o) => containsFrame(objectFrame(o),at));
        p.onSelect(o?.id ?? "");
        d.id = o?.id;
      }
    } else if (!cell(d.draft, at)) {
      p.message("Choose a tile layer to paint.");
      drag.current = null;
    } else stroke(d, at);
    refresh((r) => r + 1);
  }
  function move(e: React.PointerEvent<HTMLCanvasElement>) {
    const at = point(e);
    setCursor(at);
    const d = drag.current;
    if (!d) {
      if (p.tool === "select" && scene && !p.storyPlacement && !scene.assetPlacement) {
        const rotation = selectedSprite !== undefined && hitRotation(p.doc,selectedSprite,at);
        const corner = rotation || rotateMode ? undefined : (selectedSprite===undefined?undefined:hitCorner(p.doc,selectedSprite,at)) ?? hitObjectCorner(p.doc,at) ?? cornerAt(overlayHandles(p.doc),at);
        const handle=stageLinks&&pickStageHandle(stageLinks,at,view.z);
        e.currentTarget.style.cursor = handle ? "move" : rotation ? "crosshair" : corner ? (corner.x*corner.y>0?"nwse-resize":"nesw-resize") :
          pickScene(p.doc,at) ? "pointer" : "";
      } else if (p.tool === "select" && p.selectedSprite !== undefined && p.onSelectSprite && !p.storyPlacement) {
        const corner = p.selectedSprite === undefined ? undefined : hitCorner(p.doc, p.selectedSprite, at);
        const index = p.selectedSprite ?? -1;
        const matrix = corner ? spriteGeometry(p.doc, index)?.matrix : undefined;
        if (corner && matrix) {
          const x = matrix.a * corner.x + matrix.c * corner.y;
          const y = matrix.b * corner.x + matrix.d * corner.y;
          e.currentTarget.style.cursor = x * y >= 0 ? "nwse-resize" : "nesw-resize";
        } else {
          const target = hitSprite(p.doc, at);
          e.currentTarget.style.cursor = target < 0 ? "" : target === index ? "move" : "pointer";
        }
      } else e.currentTarget.style.removeProperty("cursor");
      return;
    }
    if (d.type === "pan" && d.view) {
      const { x, y } = d.view;
      setView((v) => ({ ...v, x: e.clientX - x, y: e.clientY - y }));
      return;
    }
    if (d.sprite) {
      const lockAspect = p.lockSpriteAspect ?? true;
      updateSprite(d, at, e.shiftKey ? !lockAspect : lockAspect,e.shiftKey);
    } else if (d.zone) {
      const zone = d.draft.objects.find(item=>item.id===d.zone!.id)!;
      if (Math.hypot(at.x-d.start.x,at.y-d.start.y)*view.z < 3) Object.assign(zone,d.zone);
      else {
        const x = Math.max(0,Math.min(p.doc.width,Math.round(at.x)));
        const y = Math.max(0,Math.min(p.doc.height,Math.round(at.y)));
        zone.x = Math.min(d.zone.x,x);
        zone.y = Math.min(d.zone.y,y);
        zone.width = Math.max(1,Math.abs(x-d.zone.x));
        zone.height = Math.max(1,Math.abs(y-d.zone.y));
      }
    } else if(d.marker){
      const {origin,point,max}=d.marker;
      const snapped=selectionTools.snapPoint({x:origin.x+at.x-d.start.x,y:origin.y+at.y-d.start.y});
      point.x=max?Math.max(0,Math.min(max.x,snapped.x)):snapped.x;
      point.y=max?Math.max(0,Math.min(max.y,snapped.y)):snapped.y;
      d.changed=point.x!==origin.x||point.y!==origin.y;
    } else if(d.collider && d.resizeCorner){
      d.changed=resizeCollider(d.draft,d.base,d.collider.index,d.resizeCorner,d.start,at);
    } else if(d.collider){
      const {index,origin}=d.collider;
      const world=selectionTools.snapPoint({x:origin.x+at.x-d.start.x,y:origin.y+at.y-d.start.y});
      d.changed=Math.abs(world.x-origin.x)>.0001 || Math.abs(world.y-origin.y)>.0001;
      if(d.changed){
        const pose=editableColliderPose(d.draft,index);
        const local=transform(d.draft,pose.parent??-1).inverse().transformPoint(world);
        pose.position={x:local.x,y:local.y};
      }else d.draft=clone(d.base);
    } else if (d.stageHandle) {
      const point={x:d.stageHandle.point.x+at.x-d.start.x,y:d.stageHandle.point.y+at.y-d.start.y};
      d.changed=moveStageHandle(d.draft,d.stageHandle,point)||d.changed;
    } else if(d.mechanic&&d.resizeCorner){
      d.changed=resizeMechanic(d.draft,d.base,d.mechanic,d.resizeCorner,{x:at.x-d.start.x,y:at.y-d.start.y});
    } else if (d.mechanic) {
      moveMechanic(d, d.mechanic, at);
    } else if (d.type === "select" && d.id) {
      const o = d.draft.objects.find((o) => o.id === d.id)!,
        b = d.base.objects.find((o) => o.id === d.id)!;
      const dx = Math.round(at.x-d.start.x), dy = Math.round(at.y-d.start.y);
      if (d.objectCorner) {
        const {x,y} = d.objectCorner;
        o.width = Math.max(1,b.width!+dx*x);
        o.height = Math.max(1,b.height!+dy*y);
        o.x = b.x+(x < 0 ? b.width!-o.width : 0);
        o.y = b.y+(y < 0 ? b.height!-o.height : 0);
      } else {
        const next=selectionTools.snapPoint({x:b.x+at.x-d.start.x,y:b.y+at.y-d.start.y});
        o.x = Math.round(next.x);
        o.y = Math.round(next.y);
      }
      d.changed = o.x !== b.x || o.y !== b.y || o.width !== b.width || o.height !== b.height;
    } else if (["paint", "erase", "rectangle"].includes(d.type)) {
      if(d.type==="paint"&&p.stamp)return;
      if (d.type === "rectangle") d.draft = clone(d.base);
      stroke(d, at);
    }
    d.last = at;
    refresh((r) => r + 1);
  }
  function moveMechanic(d: Drag, item: MechanicSelection, at: XY) {
    const before = mechanicTarget(d.base, item);
    const next = mechanicTarget(d.draft, item);
    if (!before || !next) return;
    const maxX = d.base.width - ("width" in before ? Number(before.width??0) : 0);
    const maxY = d.base.height - ("height" in before ? Number(before.height??0) : 0);
    const travel=item.kind==="stage"?stageTravel(d.base,item.id):{x:0,y:0};
    const snapped=selectionTools.snapPoint({x:before.x+at.x-d.start.x,y:before.y+at.y-d.start.y});
    next.x = Math.max(Math.max(0,-travel.x), Math.min(maxX-Math.max(0,travel.x), Math.round(snapped.x)));
    next.y = Math.max(Math.max(0,-travel.y), Math.min(maxY-Math.max(0,travel.y), Math.round(snapped.y)));
    d.changed = before.x !== next.x || before.y !== next.y;
  }
  function finish(cancel = false) {
    const d = drag.current;
    drag.current = null;
    if (d?.changed && !cancel && ((!scene && !d.sprite) || d.base === p.doc)) {
      if(d.story){if(d.story.base===p.storyRoom)p.onStoryCommit?.(d.story.draft);}
      else p.onCommit(d.draft);
      if (d.placed) scene?.onSelect(d.placed);
    }
    refresh((r) => r + 1);
  }
  const dial = showDial && selectedSprite !== undefined ? sceneDial(drag.current?.draft ?? p.doc, selectedSprite) : null;
  const gridToggle = (
    <button className={"iconbtn " + (grid ? "on" : "")} aria-pressed={grid} title="Toggle tile grid"
      onClick={() => setGrid(!grid)}><Icon name="grid" /></button>
  );
  return (
    <section className="map-pane">
      <div className="workspace-bar" role={scene?"toolbar":undefined} aria-label={scene?"Viewport tools":undefined}>
        {scene && <ViewportTools selected={p.tool==="select" && (scene.transform??"move")==="move"} panning={p.tool==="pan"}
          select={()=>{p.onTool("select");scene.onTransform?.("move");}} pan={()=>p.onTool("pan")} add={scene.onAdd}/>}
        <div className="tool-strip">
          {p.build && !scene && <>{(["paint","place"] as const).map(t=><button key={t}
            className={"build-task-tool "+(p.tool===t?"on":"")} aria-pressed={p.tool===t}
            onClick={()=>p.onTool(t)}><Icon name={t}/>{t==="paint"?"Paint tiles":"Place object"}</button>)}</>}
          {scene?.onTransform && ([
            ["rotate","Rotate artwork","rotate"],["scale","Resize","rectangle"],
          ] as const).map(([id,label,icon])=><button key={id} type="button"
            aria-label={label} title={id==="rotate"?label+" · Hold Shift to snap by 15°":label}
            aria-pressed={p.tool==="select"&&(scene.transform??"move")===id}
            className={"scene-transform-button "+(p.tool==="select"&&(scene.transform??"move")===id?"on":"")}
            onClick={()=>{p.onTool("select"); scene.onTransform?.(id);}}><Icon name={icon}/>{id==="rotate"?"Rotate":label}</button>)}
          {(p.tools ?? ["select", "paint", "erase", "fill", "rectangle", "place", "pan"] as Tool[])
            .filter(t=>scene ? t!=="select" && t!=="pan" : !p.build||t!=="place"&&t!=="paint").map((t) => (
            <button
              key={t}
              className={"iconbtn " + (p.tool === t ? "on" : "")}
              title={t === "place" ? "Place gameplay object" : t[0].toUpperCase() + t.slice(1)}
              aria-label={t}
              aria-pressed={p.tool===t}
              onClick={() => p.onTool(t)}
            >
              <Icon name={t} />
            </button>
          ))}
        </div>
        {scene && selectionTools.toolbar}
        {scene?.toolbar}
        {scene ? <div className="scene-tool-group" role="group" aria-label="Viewport layers">
          {scene.onLayersChange && ([
            ["art","Art","art"],["logic","Logic","rules"],["collision","Collision","rectangle"],
          ] as const).map(([id,label,icon])=><button key={id} type="button" className={"iconbtn "+(scene.layers[id]?"on":"")}
            title={label+" layer"} aria-label={"Show "+id+" layer"} aria-pressed={scene.layers[id]}
            onClick={()=>scene.onLayersChange?.({...scene.layers,[id]:!scene.layers[id]})}><Icon name={icon}/></button>)}
          {gridToggle}
          <button type="button" className={"iconbtn "+(cameraFrame?"on":"")} aria-label="Show game camera frame"
            aria-pressed={cameraFrame} title="Show the starting camera frame or the selected shot" onClick={()=>setCameraFrame(!cameraFrame)}><Icon name="fit"/></button>
        </div> : <>
          <span className="grow" />
          {gridToggle}
          <button className={"iconbtn " + (guides ? "on" : "")} title="Toggle object bounds"
            onClick={() => setGuides(!guides)}><Icon name="visible" /></button>
        </>}
        {scene && p.onStartingView && <div className="scene-tool-group" role="group" aria-label="Starting camera">
          <button type="button" className="scene-text-button room-set-starting-view" disabled={!dim.w||!dim.h}
            title={"Use the "+aspectLabel+" guide as the opening game camera"} onClick={()=>setStartingView(false)}><Icon name="fit" size={14}/>Set starting view</button>
          {customView && <button type="button" className="scene-text-button" title="Restore the default opening game camera"
            onClick={()=>setStartingView(true)}>Reset starting view</button>}
        </div>}
      </div>
      {scene?.assetPlacement ? <div className="canvas-instruction">
        <span role="status">Click the scene to place {scene.assetPlacement.file.split("/").pop()}.</span>
        <button aria-label="Cancel artwork placement" onClick={scene.assetPlacement.cancel}>Cancel</button>
      </div> : (p.build || scene) && !["pan","select"].includes(p.tool) && <div className="canvas-instruction">
        <span>{p.tool==="place" ? scene && p.kind==="zone" ? "Draw a trigger zone in the room." : "Click the room to place a "+p.kind+"."
          :p.tool==="erase"?"Drag to erase tiles.":p.tool==="fill"?"Click a tile to fill its connected area.":p.tool==="rectangle"?"Drag to paint a rectangle.":p.stamp?"Click the room to place the stamp.":"Choose a tile, then drag to paint."}</span>
        <button onClick={()=>{finish(true);p.onTool("select");}}>Cancel</button>
      </div>}
      <div className="canvas-holder">
        <StudioViewport independent={p.independent} view={view} onView={setView} shouldPan={()=>p.tool==="pan" && !scene?.assetPlacement && !p.onStoryPlace}
          {...selectionTools.canvasProps} ref={canvas}
          aria-label="Room canvas"
          tabIndex={0}
          className={"tool-" + (p.onStoryPlace || scene?.assetPlacement?"place":p.tool)}
          onPointerDown={start}
          onPointerMove={move}
          onPointerUp={() => finish()}
          onPointerCancel={() => finish(true)}
          onLostPointerCapture={() => { if (drag.current) finish(true); }}
          onAssetDrop={scene?.onDropAsset ? (asset,at)=>{
            if(containsFrame({x:0,y:0,width:p.doc.width,height:p.doc.height},at))scene.onDropAsset?.(asset,at);
          } : undefined}
          onKeyDown={event => {
            if (scene && event.key.toLowerCase() === "f" && !event.ctrlKey && !event.metaKey && !event.altKey) {
              event.preventDefault();
              event.stopPropagation();
              frameSelection();
            } else if (event.key === "Escape" && (scene?.assetPlacement || (scene ? drag.current : drag.current?.sprite))) {
              event.preventDefault();
              event.stopPropagation();
              finish(true);
              scene?.assetPlacement?.cancel();
            }
          }}
          onContextMenu={event => openObjectMenu(event, scene ? pickScene(p.doc, point(event)) : null)}
        />
        {scene && <MapDrawingSurface view={view}/>}
        {scene && p.onStartingView && <div className="room-starting-guide" role="img" aria-label={aspectLabel+" starting view guide"}
          style={{width:startingFrame.width*view.z,height:startingFrame.height*view.z}}><span>Starting view · {aspectLabel}</span></div>}
        {scene?.onDuplicate && <div className="viewport-object-menu" ref={objectMenu} popover="auto"
          role="group" aria-label="Object actions"
          onKeyDown={event => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            event.stopPropagation();
            objectMenu.current?.hidePopover();
            menuAnchor.current?.focus();
          }}>
          <button type="button" onClick={() => {
            const item = contextItem.current;
            objectMenu.current?.hidePopover();
            if (item) { scene.onSelect(item); frameSelection(item); }
            menuAnchor.current?.focus();
          }}><Icon name="fit" size={15}/> Frame selection</button>
          <button type="button" data-rename-object onClick={() => {
            const item = contextItem.current;
            objectMenu.current?.hidePopover();
            menuAnchor.current?.focus();
            if (item) scene.onRename?.(item);
          }}><Icon name="art" size={15}/> Rename object</button>
          <button type="button" data-clone-object onClick={() => {
            const item = contextItem.current;
            objectMenu.current?.hidePopover();
            if (item) scene.onDuplicate?.(item);
            menuAnchor.current?.focus();
          }}><Icon name="copy" size={15}/> Clone object</button>
        </div>}
        {selectionTools.overlay}
        {dial && <RotationDial dial={dial} viewport={dim} dragging={rotating}/>}
      </div>
      <ViewportNavigation zoom={view.z} cursor={cursor} changeZoom={factor=>zoom(view.z*factor)} frameName="Fit room"
        frame={()=>frameView(true)} selection={!!scene?.selection} frameSelection={scene?frameSelection:undefined}/>
    </section>
  );
}
