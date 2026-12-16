import {transform, type Project, type Level, type RoomCollider, type XY} from "./data";
import {editableColliderPose} from "./roomPhysics";
import {stageTravel} from "./stageViewport";
import type {Frame, StoryRoom} from "./storyData";
import {mechanicTarget, type MechanicSelection, type ViewportSelection} from "./viewportItems";

const clamp=(n:number,min:number,max:number)=>Math.max(min,Math.min(n,max));

const sideviewAspect = 1120/640;

// Fit the game's launch aspect inside the visible editor canvas, preserving its center.
export function captureStartingFrame(freeCamera:boolean, center:XY, visible:XY):Frame {
  const aspect=freeCamera?960/540:sideviewAspect;
  const height=Math.min(visible.y,visible.x/aspect);
  const width=height*aspect;
  return {width,height,x:center.x-width/2,y:center.y-height/2};
}

// Frame the authored starting position at the starter's play-window aspect ratio.
export function gameCameraFrame(doc:Level,project:Project,room?:StoryRoom,selected?:ViewportSelection|null):Frame {
  const {config}=project;
  const {starter,settings}=config;
  const spawn=doc.objects.find(obj=>obj.kind==="spawn")??{x:doc.width/2,y:doc.height/2};
  if(starter==="empty-2d"){
    const camera=doc.world2d.camera, zoom=camera?.zoom??1;
    return {...(camera?.position??{x:0,y:0}),width:960/zoom,height:540/zoom};
  }
  const side=starter==="sideview"||starter==="sideview-action", fighter=starter==="platformfighter";
  const fight=fighter&&Object.values(project.story?.combat?.encounters??{}).find(f=>f.room===doc.id);
  const grounded=fighter&&((fight&&fight.style)||config.fighterRules)==="grounded";
  const player=fight&&doc.objects.find(obj=>obj.id===fight.playerSpawn)||spawn;
  const rival=fight&&doc.objects.find(obj=>obj.id===fight.rivalSpawn);
  const start=rival?{x:(player.x+rival.x)/2,y:(player.y+rival.y)/2}:player;
  const shots=fighter&&!grounded?[]:room?.camera?.shots??[];
  const opening=side&&room?.startingCamera;
  if(opening && !(selected?.kind==="shot" && shots.some(shot=>shot.id===selected.id))) {
    const width=opening.height*sideviewAspect;
    return {x:opening.x-width/2,y:opening.y-opening.height/2,width,height:opening.height};
  }
  const shot=selected?.kind==="shot"?shots.find(s=>s.id===selected.id):
    shots.filter(s=>start.x>=s.x&&start.x<s.x+s.width&&start.y>=s.y&&start.y<s.y+s.height)
      .sort((a,b)=>(b.priority??0)-(a.priority??0))[0];
  const camera=fighter&&!grounded?undefined:shot?.camera??room?.camera;
  const x=camera?.x??0,y=camera?.y??0,w=camera?.width??doc.width-x,h=camera?.height??doc.height-y;
  const fixed=camera?.mode==="fixed" || grounded&&!camera;
  const bounded=fighter||fixed||!!shot||settings.cameraBoundsEnabled!==0;
  const aspect=side?sideviewAspect:starter==="depot"?960/600:16/9;
  const defaultHeight=shot||fighter||(side&&settings.cameraFollowEnabled===undefined)?360:settings.cameraViewHeight??360;
  let height=fixed?h:camera?.viewHeight??(fighter&&!grounded?250:defaultHeight);
  if(bounded&&(starter!=="bellhop"||settings.cameraBoundsEnabled===1))height=Math.min(height,h,w/aspect);
  const lantern=config.tutorialStarter==="hollowmere-lantern-post";
  if(starter==="bellhop")height=Math.min(height,(lantern?660:640)/aspect);
  height/=camera?.zoom??1;
  if(rival&&!fixed)height=Math.max(height,(Math.abs(player.x-rival.x)+124)/aspect,Math.abs(player.y-rival.y)+128);
  const width=height*aspect;
  const px=start.x-width*(lantern?.4:starter==="bellhop"?.38:.5);
  const py=start.y-height*(lantern?.67:starter==="depot"?.5:.64);
  const centered=(size:number,bounds:number)=>fixed||((side||fighter)&&bounded&&size>bounds);
  return {x:centered(width,w)?x+(w-width)/2:bounded?clamp(px,x,x+w-width):px,
    y:centered(height,h)?y+(h-height)/2:bounded?clamp(py,y,y+h-height):py,width,height};
}

export function storyMarker(room:StoryRoom,item:ViewportSelection){
  switch(item.kind){
    case "light":return room.lighting?.lights?.find(row=>row.id===item.id);
    case "shot":return room.camera?.shots?.find(row=>row.id===item.id);
    case "target":return room.shooting?.targets?.find(row=>row.id===item.id);
    case "pickup":return room.shooting?.pickups?.find(row=>row.id===item.id);
    case "interaction":return room.interactions?.find(row=>row.id===item.id);
  }
}

export function colliderFrame(shape:RoomCollider["shape"]):Frame {
  if("points" in shape){
    const xs=shape.points.map(p=>p.x),ys=shape.points.map(p=>p.y),x=Math.min(...xs),y=Math.min(...ys);
    return {x,y,width:Math.max(...xs)-x,height:Math.max(...ys)-y};
  }
  const width=shape.kind==="box"?shape.width:shape.radius*2,height=shape.kind==="circle"?width:shape.height;
  return {x:-width/2,y:-height/2,width,height};
}

// Work in the collider's own space. Its owner can rotate, mirror or share the original transform.
export function resizeCollider(draft:Level,base:Level,index:number,corner:XY,start:XY,at:XY) {
  const before=base.world2d.colliders![index],shape=before.shape,box=colliderFrame(shape);
  const matrix=transform(base,before.transform),inverse=matrix.inverse();
  const a=inverse.transformPoint(start),b=inverse.transformPoint(at);
  if(!Number.isFinite(b.x)||!Number.isFinite(b.y))return false;
  let width=Math.max(.01,box.width+(b.x-a.x)*corner.x),height=Math.max(.01,box.height+(b.y-a.y)*corner.y);
  if(shape.kind==="circle")width=height=(width+height)/2;
  if(shape.kind==="capsule")height=Math.max(width,height);
  const x=box.x+(corner.x<0?box.width-width:0),y=box.y+(corner.y<0?box.height-height:0);
  const collider=draft.world2d.colliders![index];
  if("points" in shape){
    collider.shape={kind:shape.kind,points:shape.points.map(p=>({x:x+(p.x-box.x)*width/box.width,y:y+(p.y-box.y)*height/box.height}))};
  }else{
    collider.shape=shape.kind==="box"?{kind:"box",width,height}:shape.kind==="circle"?{kind:"circle",radius:width/2}:{kind:"capsule",height,radius:width/2};
    const pose=editableColliderPose(draft,index);
    const world=matrix.transformPoint({x:x+width/2,y:y+height/2});
    const point=transform(draft,pose.parent??-1).inverse().transformPoint(world);
    pose.position={x:point.x,y:point.y};
  }
  return Math.abs(width-box.width)+Math.abs(height-box.height)>.0001;
}

export function resizeMechanic(draft:Level,base:Level,item:MechanicSelection,corner:XY,delta:XY) {
  if(item.kind==="power-up"){
    const radius=base.mechanics?.player?.powerUps?.find(row=>row.id===item.id)?.radius??20;
    const power=draft.mechanics?.player?.powerUps?.find(row=>row.id===item.id);
    if(!power)return false;
    power.radius=Math.max(1,Math.round(radius+(delta.x*corner.x+delta.y*corner.y)/2));
    return power.radius!==radius;
  }
  const next=mechanicTarget(draft,item),before=mechanicTarget(base,item);
  if(!next||!before||!("width" in before)||!("width" in next))return false;
  const travel=item.kind==="stage"?stageTravel(base,item.id):{x:0,y:0};
  const right=before.x+before.width,bottom=before.y+before.height;
  next.x=corner.x<0?clamp(Math.round(before.x+delta.x),Math.max(0,-travel.x),right-1):before.x;
  next.y=corner.y<0?clamp(Math.round(before.y+delta.y),Math.max(0,-travel.y),bottom-1):before.y;
  const maxWidth=base.width-next.x-Math.max(0,travel.x);
  next.width=corner.x<0?right-next.x:clamp(Math.round(before.width+delta.x),1,maxWidth);
  if("alternateX" in before && before.kind==="variant"){
    next.width=Math.min(next.width,base.width-Number(before.alternateX??64));
    if(corner.x<0)next.x=right-next.width;
  }
  next.height=corner.y<0?bottom-next.y:clamp(Math.round(before.height+delta.y),1,base.height-next.y-Math.max(0,travel.y));
  return next.x!==before.x||next.y!==before.y||next.width!==before.width||next.height!==before.height;
}
