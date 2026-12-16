import {useEffect,useMemo,useRef,useState} from "react";
import type {PointerEvent,ReactNode,RefObject} from "react";
import {Icon} from "./Icon";
import {drawNavigation,type NavigationData} from "./NavigationRegions";
import {MapDrawingSurface} from "./MapDrawing";
import {StudioViewport,ViewportTools,ViewportNavigation,beginViewportFrame,useViewportSize,viewportPoint,viewportZoom,type CanvasView} from "./StudioViewport";
import {adventureScene,adventureHits,drawAdventure,routePoints,transformAdventureItems,type WorldItem} from "./adventureViewport";
import {useViewportSelection,type GroupTransform,type ViewportSelectionAccess} from "./ViewportSelectionTools";
import {loadImage,type XY,type Project} from "./data";
import {byId,nextId,num,object,records,str,titleOf,type CityMapView,type Edit,type Location,type RecordData} from "./adventureData";

type Point=[number,number];
type View={x:number;y:number;width:number;height:number};
type Drag={pointer:number;origin:XY;latest:XY;client:XY;zoom:number;item:WorldItem;snapshot:RecordData};
type ArtworkPlacement={name:string;place:(position:Point)=>void;cancel:()=>void};
const mapLayers=[
  {key:"art",label:"Art",icon:"paintbox",tool:"place"},
  {key:"routes",label:"Routes",icon:"arrow",tool:"route"},
  {key:"guides",label:"District guides",icon:"map",tool:null},
] as const;
function bounds(rows:RecordData[]):View {
  if(!rows.length)return {x:0,y:0,width:1200,height:800};
  const x=Math.min(...rows.map(r=>num(r.x))),y=Math.min(...rows.map(r=>num(r.y)));
  return {x,y,width:Math.max(1,...rows.map(r=>num(r.x)+num(r.width,300)-x)),
    height:Math.max(1,...rows.map(r=>num(r.y)+num(r.height,300)-y))};
}
export function AdventureMap({data,urls,project,location,name,navigate,edit,notice,changeView,controls,artworkPlacement,onDropArtwork,selectionRef,locked}:{data:RecordData;urls:Record<string,string>;name:string;project?:Project;
  locked:boolean;
  controls?:ReactNode;
  selectionRef?:RefObject<ViewportSelectionAccess<WorldItem>|null>;
  artworkPlacement?:ArtworkPlacement;
  onDropArtwork?: (file:string, position:Point)=>void;
  location:Location;navigate:(section:string,id:string,inspect?:boolean)=>void;edit:Edit;notice:(s:string)=>void;changeView:(patch:CityMapView)=>void}) {
  const canvas=useRef<HTMLCanvasElement>(null),drag=useRef<Drag|null>(null);
  const dim=useViewportSize(canvas);
  const [images,setImages]=useState<Map<string,HTMLImageElement>>(new Map());
  useEffect(()=>{
    let active=true;
    const loaded=new Map<string,HTMLImageElement>();
    Promise.allSettled(Object.entries(urls).map(async ([key,url])=>{loaded.set(key,await loadImage(url));}))
      .then(()=>{if(active)setImages(loaded);});
    return ()=>{active=false;};
  },[urls]);
  const [live,setLive]=useState<XY|null>(null);
  const [prefabFilter,setPrefabFilter]=useState("");
  const map=location.map||{},offset=map.offset;
  const guides=map.guides!==false,routesVisible=map.routes!==false,artVisible=map.art!==false;
  const activeTool=(map.tool==="route"&&(location.section!=="routes"||!routesVisible)||map.tool==="place"&&!artVisible)
    ?"select":map.tool||"select";
  const tool=artworkPlacement?"artwork":activeTool;
  const setOffset=(next:View|null)=>changeView({offset:next});
  const ds=records(data,"districts"),prefabs=records(data,"prefabs");
  const stamp=map.stamp;
  const choices=prefabs.filter(r=>[titleOf(r),str(r.id),str(r.kind)].join(" ").toLowerCase().includes(prefabFilter.trim().toLowerCase()));
  const preferred=stamp||(location.section==="prefabs"?location.id:"");
  const prefab=str(choices.find(r=>r.id===preferred)?.id??choices[0]?.id);
  const whole=bounds(ds),pad=Math.max(whole.width,whole.height)*.035;
  const view=offset||{x:whole.x-pad,y:whole.y-pad,width:whole.width+2*pad,height:whole.height+2*pad};
  const scene=useMemo(()=>adventureScene(data,{guides,art:artVisible,routes:routesVisible}),[data,guides,artVisible,routesVisible]);
  const selectedItem={section:location.section,id:location.id};
  const selected=scene.find(shape=>shape.item.section===location.section&&shape.item.id===location.id);
  const editing=tool==="select"||tool==="rotate"||tool==="scale";
  const z=Math.max(.0001,Math.min(dim.w/view.width,dim.h/view.height));
  const projection={x:(dim.w-view.width*z)/2-view.x*z,y:(dim.h-view.height*z)/2-view.y*z,z};
  const startingFrameHeight=Math.min(dim.h,dim.w*9/16);
  function setStartingView(){
    const camera={
      x:(dim.w/2-projection.x)/z,
      y:(dim.h/2-projection.y)/z,
      height:startingFrameHeight/z,
    };
    edit(doc=>{
      if(!object(doc.presentation))doc.presentation={};
      doc.presentation.startingCamera=camera;
    });
    notice("Starting view set. New games use this view until the player moves.");
  }
  const setProjection=(next:CanvasView)=>{
    const width=view.width*z/next.z,height=view.height*z/next.z;
    const x=(dim.w/2-next.x)/next.z-width/2,y=(dim.h/2-next.y)/next.z-height/2;
    setOffset({x,y,width,height});
  };
  const minZoom=z*view.width/(whole.width*2),maxZoom=z*view.width/(whole.width/25);
  function zoom(factor:number){
    setProjection(viewportZoom(projection,Math.max(minZoom,Math.min(maxZoom,z*factor)),{x:dim.w/2,y:dim.h/2}));
  }
  function frameSelection(){
    if(!selected)return;
    const rect=selected.bounds;
    const width=Math.max(whole.width/25,rect.width*1.5),height=Math.max(whole.height/25,rect.height*1.5);
    setOffset({x:rect.x+(rect.width-width)/2,y:rect.y+(rect.height-height)/2,width,height});
  }
  function coords(e:{clientX:number;clientY:number}):XY {
    return viewportPoint(canvas.current!,projection,e);
  }
  const selection=useViewportSelection<WorldItem>({
    enabled:editing,selectionRef,primary:selected?.item??null,keyOf:item=>item.section+"/"+item.id,
    select:item=>navigate(item?.section??location.section,item?.id??""),
    entries:()=>scene.map(({item,label,bounds})=>({item,label,bounds,movable:true})),
    hits:at=>adventureHits(scene,at,z,selectedItem),toWorld:coords,view:projection,
    transform:tool==="rotate"||tool==="scale"?tool:"move",snapshot:data,
    canCapture:(at,event)=>event.shiftKey || adventureHits(scene,at,z,selectedItem)[0]?.point===undefined,
    commit:(items,change)=>edit(d=>transformAdventureItems(d,items,change)),
  });
  function gestureChange(current:Drag,at:XY,shift=false):GroupTransform|undefined {
    const row=scene.find(({item})=>item.section===current.item.section&&item.id===current.item.id);
    if(!row)return;
    const center={x:row.bounds.x+row.bounds.width/2,y:row.bounds.y+row.bounds.height/2};
    const start=current.origin;
    const end=selection.snapPoint({x:row.x+Math.round(at.x-start.x),y:row.y+Math.round(at.y-start.y)});
    const diff=Math.atan2(at.y-center.y,at.x-center.x)-Math.atan2(start.y-center.y,start.x-center.x);
    return {center,mode:tool==="rotate"||tool==="scale"?tool:"move",delta:{x:end.x-row.x,y:end.y-row.y},
      degrees:tool==="rotate"?selection.snapAngle(diff*180/Math.PI,shift):0,
      scale:tool==="scale"?Math.max(.01,Math.hypot(at.x-center.x,at.y-center.y)/Math.max(1,Math.hypot(start.x-center.x,start.y-center.y))):1};
  }
  useEffect(()=>{
    if(!canvas.current)return;
    const ctx=beginViewportFrame(canvas.current,dim,projection);
    if(!ctx)return;
    const gesture=drag.current;
    let layers=scene;
    if(gesture && live && gesture.item.point===undefined){
      const record=byId(data,gesture.item.section,gesture.item.id),change=gestureChange(gesture,live);
      if(record&&change){
        const sample:RecordData={prefabs:data.prefabs,[gesture.item.section]:[structuredClone(record)]};
        transformAdventureItems(sample,[gesture.item],change);
        const [shape]=adventureScene(sample,{guides:true,art:true,routes:true});
        if(shape)layers=scene.map(row=>row.item.section===gesture.item.section&&row.item.id===gesture.item.id?{...shape,color:row.color}:row);
      }
    }
    drawAdventure(ctx,layers,images,selectedItem,z,layers===scene&&gesture&&live?{...gesture,latest:live}:undefined,project);
    if(guides&&data.navigation)drawNavigation(ctx,data.navigation as NavigationData,z);
  },[scene,images,project,location.section,location.id,dim,projection.x,projection.y,z,live,guides,data.navigation]);
  function down(e:PointerEvent<HTMLCanvasElement>){
    const raw=coords(e),snapped=selection.snapPoint(raw),pos:Point=[Math.round(snapped.x),Math.round(snapped.y)];
    if(artworkPlacement){artworkPlacement.place(pos);return;}
    if(tool==="place"&&e.button===0){
      const definition=byId(data,"prefabs",prefab);
      if(!definition){notice("Choose a prefab to place.");return;}
      const id=nextId(data,"instances",prefab);
      edit(d=>{(d.instances as RecordData[]).push({id,name:titleOf(definition),prefab,x:pos[0],y:pos[1],overrides:{}});});
      navigate("instances",id);return;
    }
    if(tool==="route"&&e.button===0){
      if(location.section!=="routes"||!location.id){notice("Select a route to add a point.");return;}
      edit(d=>{const r=byId(d,"routes",location.id);if(r)r.points=[...routePoints(r).map(({x,y})=>[x,y]),pos];});return;
    }
    const item=adventureHits(scene,raw,z,selectedItem)[0];
    if(!item)return;
    navigate(item.section,item.id);
    drag.current={pointer:e.pointerId,item,origin:raw,latest:raw,client:{x:e.clientX,y:e.clientY},zoom:z,snapshot:data};
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function draggedPoint(start:Drag,event:{clientX:number;clientY:number}) {
    return {x:start.origin.x+(event.clientX-start.client.x)/start.zoom,y:start.origin.y+(event.clientY-start.client.y)/start.zoom};
  }
  function move(e:PointerEvent<HTMLCanvasElement>){
    const current=drag.current;
    if(current?.pointer!==e.pointerId)return;
    const at=draggedPoint(current,e);
    current.latest=current.item.point===undefined?at:selection.snapPoint(at);setLive(current.latest);
  }
  function up(e:PointerEvent<HTMLCanvasElement>,cancel=false){
    const current=drag.current;
    if(current?.pointer!==e.pointerId)return;
    drag.current=null;setLive(null);
    if(cancel||data!==current.snapshot)return;
    const {item}=current,end=draggedPoint(current,e);
    if(Math.hypot(e.clientX-current.client.x,e.clientY-current.client.y)<3){navigate(item.section,item.id,true);return;}
    edit(doc=>{
      const row=byId(doc,item.section,item.id);
      if(item.point!==undefined){
        if(!row)return;
        const points=routePoints(row).map(({x,y})=>[x,y]);
        const point=selection.snapPoint(end);
        points[item.point]=[Math.round(point.x),Math.round(point.y)];row.points=points;
      }else{
        const change=gestureChange(current,end,e.shiftKey);
        if(change)transformAdventureItems(doc,[item],change);
      }
    });
  }
  return <div className="adv-map-area">
    <div className="adv-maptools" role="toolbar" aria-label="Viewport tools">
      <span className="adv-map-title" title={"World · "+name}><Icon name="map" size={14}/><b>World · {name}</b></span>
      <ViewportTools className="adv-toolset adv-primary-tools" selected={tool==="select"} panning={tool==="pan"} adding={tool==="place"} disableAdd={!prefabs.length}
        select={()=>changeView({tool:"select"})} pan={()=>changeView({tool:"pan"})} add={()=>{setPrefabFilter("");changeView({tool:"place",art:true});}}/>
      <div className="adv-toolset" role="group" aria-label="Transform tools">
        <button aria-label="Rotate artwork" title="Rotate selection" aria-pressed={tool==="rotate"} onClick={()=>changeView({tool:"rotate"})}><Icon name="rotate"/></button>
        <button aria-label="Resize" title="Resize selection" aria-pressed={tool==="scale"} onClick={()=>changeView({tool:"scale"})}><Icon name="rectangle"/></button>
      </div>
      {editing&&selection.toolbar}
      <div className="adv-toolset adv-camera-tools" role="group" aria-label="Starting camera">
        <button type="button" className="adv-set-starting-view" disabled={locked||startingFrameHeight<=0}
          title="Use the 16:9 guide as the opening camera for a new game" onClick={setStartingView}>
          <Icon name="fit" size={14}/>Set starting view
        </button>
        {object(data.presentation)&&object(data.presentation.startingCamera)&&
          <button type="button" disabled={locked} title="Restore the default opening game camera" onClick={()=>{
            edit(doc=>{if(object(doc.presentation))delete doc.presentation.startingCamera;});
            notice("Starting view reset. New games follow the player from the start.");
          }}>Reset starting view</button>}
      </div>
      {location.section==="routes"&&<button type="button" aria-pressed={tool==="route"} disabled={!location.id} onClick={()=>changeView({tool:"route",routes:true})}>
        <Icon name="arrow"/>Add route point</button>}
      {tool==="place"?<><input type="search" aria-label="Find prefab" placeholder="Find prefab…" value={prefabFilter} onChange={e=>setPrefabFilter(e.target.value)}/>
        <select aria-label="Placement prefab" value={prefab} disabled={!choices.length} onChange={e=>{changeView({stamp:e.target.value});}}>
        {!choices.length&&<option value="">No matching prefabs</option>}
        {choices.map(r=><option key={str(r.id)} value={str(r.id)}>{titleOf(r)}</option>)}</select></>:null}
      <span className="grow"/>
      <div className="adv-toolset adv-map-layers" role="group" aria-label="Map layers">
        {mapLayers.map(layer=>{
          const checked=map[layer.key]!==false;
          return <button key={layer.key} type="button" aria-label={layer.label}
            title={(checked?"Hide ":"Show ")+layer.label.toLowerCase()} aria-pressed={checked}
            onClick={()=>changeView({[layer.key]:!checked,...(checked&&tool===layer.tool?{tool:"select"}:{})})}>
            <Icon name={layer.icon}/>
          </button>;
        })}
      </div>
      {controls}
    </div>
    {artworkPlacement&&<div className="canvas-instruction">
      <span role="status">Click the map to place {artworkPlacement.name}.</span>
      <button onClick={artworkPlacement.cancel}>Cancel</button>
    </div>}
    {(tool==="place"||tool==="route")&&<div className="canvas-instruction"><span>
      {tool==="place"?(prefab?"Click the map to place "+titleOf(byId(data,"prefabs",prefab)!)+".":"Search for a prefab to place."):"Click the map to add a point to this route."}</span>
      <button onClick={()=>changeView({tool:"select"})}>Cancel</button></div>}
    <div className="adv-mapboard">
      <StudioViewport {...selection.canvasProps} ref={canvas} role="img" aria-label="Adventure world map" className={"adv-canvas tool-"+tool}
        view={projection} onView={setProjection} zoomRange={[minZoom,maxZoom]}
        shouldPan={event=>tool==="pan" || tool==="select" && !adventureHits(scene,coords(event),z,selectedItem).length}
        onAssetDrop={onDropArtwork?(file,at)=>onDropArtwork(file,[Math.round(at.x),Math.round(at.y)]):undefined}
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={e=>up(e,true)} onLostPointerCapture={e=>up(e,true)}
        onKeyDown={e=>{
          if(!e.ctrlKey&&!e.metaKey&&!e.altKey){
            switch(e.key.toLowerCase()){
              case "f":e.preventDefault();frameSelection();break;
              case "v":e.preventDefault();changeView({tool:"select"});break;
              case "h":e.preventDefault();changeView({tool:"pan"});break;
            }
          }
          if(e.key==="Escape"){
            if(drag.current){drag.current=null;setLive(null);}
            else if(tool!=="select"&&tool!=="pan")changeView({tool:"select"});
            else navigate(location.section,"");
            e.preventDefault();e.stopPropagation();
          }
        }}/>
      {selection.overlay}
      <MapDrawingSurface view={projection}/>
      <div className="adv-starting-frame" role="img" aria-label="16:9 starting view guide"
        style={{width:startingFrameHeight*16/9,height:startingFrameHeight}}>
        <span>Starting view · 16:9</span>
      </div>
      <ViewportNavigation zoom={z} changeZoom={zoom} frame={()=>setOffset(null)} selection={!!selected} frameSelection={frameSelection}/>
    </div>
  </div>;
}
