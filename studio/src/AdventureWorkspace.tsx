import {useEffect,useLayoutEffect,useMemo,useRef,useState,type ReactNode} from "react";
import {Art,artFieldCommands,artPurposeLabels,type ArtPurpose} from "./Art";
import {AssetGenerationProgress} from "./ArtGeneration";
import {EditorLayout,ProjectAssetsDock,type WorkflowDock} from "./EditorLayout";
import {FloatingDock,focusFloatingDock,getPersistedFloatingDocks,useDockDetached,type DockId,type DockShortcut} from "./FloatingDock";
import {ShaderMaterials} from "./ShaderMaterials";
import {HudEditor} from "./HudEditor";
import {SceneCatalog} from "./SceneCatalog";
import {RenderEnvironmentPanel} from "./RenderEnvironmentPanel";
import type {RenderEnvironment,CameraEffectsDocument} from "./rendering2d";
import {composeInstance} from "./adventureData";
import {campaignTimelineTargets} from "./adventureBranches";
import {NavigationRegions,type NavigationData} from "./NavigationRegions";
import {PropertyTimeline,type PropertyTimelineData} from "./PropertyTimeline";
import {useEditorDocks} from "./useEditorDocks";
import {readLocation,rememberLocation} from "./editorLocation";
import {useAssistantFocus} from "./useAssistantFocus";
import {useSceneClipboard} from "./useSceneClipboard";
import {RenameObjectDialog} from "./RenameObjectDialog";
import {BuildTutorial} from "./BuildTutorial";
import {getBuildGuide} from "./hollowmereTutorials";
import {StatusDetails} from "./StatusDetails";
import {Icon} from "./Icon";
import {PurposeTabs,WorkflowShell,WorkspaceNavigation,type StudioCommand,type Workflow} from "./WorkflowShell";
import {useControllerSettings} from "./ControllerSettings";
import {panelLabels, panelCommands, useEditorPanel} from "./editorDestinations";
import {useWorkflowHistory} from "./workflowHistory";
import {revealAfterNavigation,revealControl} from "./TaskDisclosure";
import {adventureWorkflow,animationSections,fieldPurpose,gameplayCollections,initialDestination,locationLabel,playtestSections,workflowPurpose,workspaceLabel} from "./adventureWorkflows";
import {errorText,importProjectArtwork,importedArtworkMessage,invoke,loadImage,type Project} from "./data";
import {AdventureMap} from "./AdventureMap";
import type {WorldItem} from "./adventureViewport";
import type {ViewportSelectionAccess} from "./ViewportSelectionTools";
import {MechanicBindings,type MechanicBindingCatalog,type MechanicBindingOverride} from "./MechanicBindings";
import {AdventureFields,findInspectorControl} from "./AdventureFields";
import {AdventureMotion,playerMotion,useAdventureMotion} from "./AdventureMotion";
import {AdventureChecks,AdventureDraft,AdventureScreens,AdventureTable} from "./AdventureViews";
import {recordRemovalBlockers, type RemovalBlocker} from "./adventureRemoval";
import {useWindowsExport,type CheckRow} from "./DraftChecks";
import {eventTitle,fieldLabel,findRecord,label,newRecord,nextId,num,object,optional,recordName,records,sectionTitle,str,titleOf,worlds,
  type AdventureSnapshot,type AdventureTab,type CityMapView,type Edit,type Location,type RecordData} from "./adventureData";
import "./adventure.css";
import {useProjectArtwork} from "./useProjectArtwork";

type PendingArtwork={file:string;name:string;width:number;height:number};
const decorativePrefabFields=new Set(["id","name","kind","art","width","height","scene_asset","scene_size"]);
const campaignDocks = {Campaign:"gameplay",Screens:"screens",Art:"art",Animation:"animation",Playtests:"playtest"} as const;
type ToolTab=keyof typeof campaignDocks;

function appendRecord(doc:RecordData,section:string,template?:RecordData,offset=0) {
  const next=newRecord(doc,section,template);
  if(offset){
    if(typeof next.x==="number")next.x+=offset;
    if(typeof next.y==="number")next.y+=offset;
    if(Array.isArray(next.points))next.points=next.points.map(point=>
      Array.isArray(point)?point.map(value=>typeof value==="number"?value+offset:value):point);
  }
  const group=doc[section];
  if(Array.isArray(group))group.push(next);
  else doc[section]=[next];
  return next;
}

export function AdventureWorkspace({project:initial,onHome,firstPlayLabel,onFirstPlay,onOpenScene,tutorialOpen,setTutorialOpen}:{
  onOpenScene:(path:string,target?:{room:string;entity:string})=>Promise<void>;
  project:Project; onHome:()=>void; firstPlayLabel?:string; onFirstPlay:()=>void;
  tutorialOpen:boolean; setTutorialOpen:(open:boolean)=>void;
}) {
  const panels=useEditorPanel();
  const controllers=useControllerSettings();
  const [project,setProject]=useState(initial);
  const buildGuide=getBuildGuide(project.config.tutorialStarter);
  const [controlsCatalog,setControlsCatalog]=useState<MechanicBindingCatalog>();
  useEffect(()=>{let active=true;void invoke<MechanicBindingCatalog>("mechanicBindingCatalog",{}).then(
    catalog=>{if(active)setControlsCatalog({...catalog,actions:[]});},error=>{if(active)message(errorText(error),true);});
    return ()=>{active=false;};
  },[initial.path]);
  const motion=useAdventureMotion(initial);
  const base=useRef(initial.adventure!),cacheKey="studio-adventure-draft:"+project.path;
  const [data,setData]=useState(()=>{
    try{const entry=JSON.parse(localStorage.getItem(cacheKey)||"null");
      if(entry?.revision===base.current.revision&&object(entry.data))return entry.data as RecordData;
    }catch{/* A malformed local recovery does not prevent opening the saved project. */}
    return base.current.data;
  });
  const current=useRef(data);
  const [savedView]=useState(()=>readLocation<{location:Location;world:Location;tools:Partial<Record<ToolTab,Location>>;clip:string;panel?:keyof typeof panelLabels}>(project.path));
  function validLocation(value:Location|undefined):value is Location {
    return !!value&&["World","Campaign","Screens","Animation","Art","Playtests"].includes(value.tab)&&
      typeof value.section==="string"&&typeof value.id==="string";
  }
  const [location,setLocation]=useState<Location>(()=>validLocation(savedView?.location)?savedView.location:initialDestination(data,"World","districts"));
  const [toolLocations,setToolLocations]=useState<Partial<Record<ToolTab,Location>>>(savedView?.tools??{});
  const [inspectedTool,setInspectedTool]=useState<Location>();
  const [draftLocation,setDraftLocation]=useState<Location>();
  const [navigationCount,setNavigationCount]=useState(0);
  const [restorePreview,setRestorePreview]=useState(false);
  const animationFloating=useDockDetached("animation"),previewFloating=useDockDetached("animation-preview");
  const floatingTools={Animation:animationFloating,Art:useDockDetached("art"),Playtests:useDockDetached("playtest"),
    Screens:useDockDetached("screens"),Campaign:useDockDetached("gameplay")};
  useEffect(()=>{let active=true;void getPersistedFloatingDocks().then(docks=>{if(active)setRestorePreview(docks.includes("animation-preview"));}).catch(()=>{});
    return()=>{active=false;};},[]);
  useEffect(()=>{if(previewFloating)setRestorePreview(false);},[previewFloating]);
  const [sceneLocation,setSceneLocation]=useState(()=>validLocation(savedView?.world)&&savedView.world.tab==="World"?savedView.world:initialDestination(data,"World","districts"));
  const [inspectScene,setInspectScene]=useState(location.tab!=="Campaign"&&location.tab!=="Screens");
  const [sceneHistory,setSceneHistory]=useState(false);
  const animationTimelineFocused=useRef(false);
  const worldSelection=useRef<ViewportSelectionAccess<WorldItem>|null>(null);
  const last=useRef(new Map<string,Location>()),undo=useRef<RecordData[]>([]),redo=useRef<RecordData[]>([]);
  const [busy,setBusy]=useState(""),[msg,setMessage]=useState(""),[issue,setIssue]=useState(false);
  useProjectArtwork(project.path, setProject, setMessage);
  const [ai,setAi]=useState(false),[drafting,setDrafting]=useState(false),[creatingArt,setCreatingArt]=useState(false);
  useAssistantFocus(ai);
  const [artSeen,setArtSeen]=useState(location.tab==="Art"),[playing,setPlaying]=useState(false);
  const [checkRequest,setCheckRequest]=useState(0);
  const [selectedClip,setSelectedClip]=useState(savedView?.clip??"");
  const [readyArt,setReadyArt]=useState<{target:string;id:string}|null>(null);
  const [reviewIntent,setReviewIntent]=useState<{target:string;kind:string;revision:string;nonce:number}>();
  const [pendingArtwork,setPendingArtwork]=useState<PendingArtwork>();
  const [worldAsset,setWorldAsset]=useState("");
  const worldDocks=useEditorDocks();
  const routeVersion=useRef(0);
  const compact=worldDocks.compact;
  useEffect(()=>{
    if (!tutorialOpen) return;
    if (compact) setLocation(current=>({...current,panel:"browse"}));
    else if (!worldDocks.docks.browse) worldDocks.toggle("browse");
  },[tutorialOpen,compact]);
  const [cropPicker,setCropPicker]=useState(false);
  const pendingFocus=useRef("");
  const [confirm,setConfirm]=useState<"remove"|"reload"|null>(null);
  const [renameTarget,setRenameTarget]=useState<WorldItem|null>(null);
  const [removeTarget,setRemoveTarget]=useState<Location>(location);
  const active=useRef(false),dirty=motion.dirty||JSON.stringify(base.current.data)!==JSON.stringify(data);
  const {section,id,tab}=location,row=findRecord(data,section,id);
  const worldActive=tab==="World";
  const animationVisible=tab==="Animation"||animationFloating||previewFloating||restorePreview;
  const timelineTargets=useMemo(()=>animationVisible?campaignTimelineTargets(data,project.sceneAssets):[],[data,project.sceneAssets,animationVisible]);
  const worldBrowse=worldDocks.compact ? location.panel==="browse" : worldDocks.docks.browse;
  const worldInspect=worldDocks.compact ? location.panel==="inspect" : worldDocks.docks.inspect;
  const worldLocation=worldActive?location:sceneLocation;
  useEffect(()=>{
    if(savedView?.panel && Object.hasOwn(panelLabels,savedView.panel))panels.setPanel(savedView.panel);
  },[]);
  useEffect(()=>{
    rememberLocation(project.path,{location,world:worldLocation,tools:toolLocations,clip:selectedClip,panel:panels.panel});
  },[project.path,location,worldLocation,toolLocations,selectedClip,panels.panel]);
  const inspectorLocation=inspectScene?worldLocation:inspectedTool??(tab==="Campaign"||tab==="Screens"?location:worldLocation);
  const inspectorRow=findRecord(data,inspectorLocation.section,inspectorLocation.id)??(inspectorLocation.section==="presentation"?{}:undefined);
  const worldRecord=worlds.includes(worldLocation.section)?findRecord(data,worldLocation.section,worldLocation.id):undefined;
  const renameRecord=renameTarget&&findRecord(data,renameTarget.section,renameTarget.id);
  const materialTarget = worldLocation.section==="instances" && worldRecord ? composeInstance(data,worldRecord)
    : worldLocation.section==="prefabs" ? worldRecord : undefined;
  const cameraSettings = {effects:data.cameraEffects, after_hud_effects:data.cameraAfterHudEffects,
    view_effects:data.cameraViewEffects} as CameraEffectsDocument;
  const removalBlockers=confirm==="remove"?recordRemovalBlockers(data,removeTarget.section,removeTarget.id):[];
  const player=playerMotion(data,motion.assets,project.legacyPlayerAssets);
  const locked=Boolean(busy||drafting||creatingArt);
  const navigationLocked=Boolean(busy||drafting);
  function message(value:string,error=false){setMessage(value);setIssue(error);}
  useEffect(()=>window.studio?.onStatus?.(s=>{
    const err=s.startsWith("Engine exited");message(s,err);if(err||s.startsWith("Playtest closed"))setPlaying(false);
  }),[]);
  function update(next:RecordData) {
    current.current=next;setData(next);
    try{if(JSON.stringify(next)===JSON.stringify(base.current.data))localStorage.removeItem(cacheKey);
      else localStorage.setItem(cacheKey,JSON.stringify({revision:base.current.revision,data:next}));
    }catch{message("Local recovery is full. Save the campaign to keep this edit.",true);}
  }
  function replace(next:RecordData){
    if(JSON.stringify(current.current)===JSON.stringify(next))return;
    undo.current.push(current.current);if(undo.current.length>50)undo.current.shift();
    redo.current=[];update(next);setIssue(false);
  }
  const edit:Edit=fn=>{const copy=structuredClone(current.current);fn(copy);replace(copy);};
  function historyStep(back:boolean,forceScene=false){
    if(tab==="Animation"&&!sceneHistory&&!forceScene){motion.history(back);return;}
    const from=back?undo:redo,to=back?redo:undo;
    const next=from.current.pop();if(!next)return;
    to.current.push(current.current);update(next);
    if(!findRecord(next,section,id))setLocation({...location,id:str(records(next,section)[0]?.id)});
    if(!worldActive&&!findRecord(next,worldLocation.section,worldLocation.id))
      setSceneLocation({...worldLocation,id:str(records(next,worldLocation.section)[0]?.id)});
    message(back?"Edit undone.":"Edit restored.");
  }
  const workflow=adventureWorkflow(tab),purpose=workflowPurpose(tab,section),gameplay=gameplayCollections(data);
  const firstArt=str(records(data,"prefabs").find(prefab=>project.assetURLs[str(prefab.art)])?.art,project.assets[0]??"");
  const singleton=tab==="Campaign"&&(section==="presentation"||object(data[section]));
  const purposeLists:Record<Workflow,string[]>={Build:["World","Screens"],Gameplay:Object.keys(gameplay).filter(k=>gameplay[k].length),
    Art:Object.values(artPurposeLabels),Animation:Object.keys(animationSections),Playtest:playtestSections};
  useEffect(()=>{
    last.current.set(workflow,location);
    last.current.set(workflow+"/"+purpose,location);
    last.current.set(tab+"/"+section,location);
  },[location,workflow,purpose,section,tab]);
  function flushInput(){
    const target=document.activeElement;
    if(target instanceof HTMLElement&&target.matches("input,textarea"))target.blur();
  }
  function resolveRecord(next:Location){
    const recordsInView=current.current[next.section];
    if(!Array.isArray(recordsInView)||!next.id||recordsInView.some(r=>object(r)&&r.id===next.id))return next;
    return {...next,id:str(records(current.current,next.section)[0]?.id),fieldGroup:undefined,entries:undefined};
  }
  function go(next:Location){
    panels.setPanel(undefined);
    routeVersion.current++;
    setPendingArtwork(undefined);
    flushInput();setAi(false);setConfirm(null);setCropPicker(false);
    if(next.tab==="Art")setArtSeen(true);
    const resolved=resolveRecord(next);
    const tool=resolved.tab==="World"?null:resolved.tab;
    if(tool){
      setToolLocations(old=>({...old,[tool]:resolved}));
      const workflow=adventureWorkflow(tool),purpose=workflowPurpose(tool,resolved.section);
      last.current.set(workflow,resolved);last.current.set(workflow+"/"+purpose,resolved);last.current.set(tool+"/"+resolved.section,resolved);
    }
    if((resolved.panel==="inspect"||pendingFocus.current)&&!compact&&!worldDocks.docks.inspect)worldDocks.toggle("inspect");
    if(tool==="Campaign"||tool==="Screens")setInspectedTool(resolved);
    if(tool&&tab!==tool&&focusFloatingDock(campaignDocks[tool])){
      if(tool==="Campaign"||tool==="Screens")setInspectScene(false);
      if(compact&&resolved.panel==="inspect")setLocation(l=>({...l,panel:"inspect"}));
      return;
    }
    setNavigationCount(n=>n+1);
    if(next.tab==="World")setSceneLocation(resolved);
    else if(worldActive)setSceneLocation(location);
    setInspectScene(next.tab!=="Campaign"&&next.tab!=="Screens");
    setSceneHistory(false);
    setLocation(resolved);
  }
  function selectWorld(next:Location,inspect=false){
    if(inspect&&!compact&&!worldDocks.docks.inspect)worldDocks.toggle("inspect");
    setSceneHistory(true);
    setInspectScene(true);
    setSceneLocation(next);
    if(worldActive)setLocation({...next,panel:inspect&&compact?"inspect":location.panel});
    else if(inspect&&compact)setLocation(l=>({...l,panel:"inspect"}));
  }
  function selectWorldRecord(section:string,id:string,inspect=false){
    const same=worldLocation.section===section&&worldLocation.id===id;
    selectWorld({...worldLocation,section,id,fieldGroup:same?worldLocation.fieldGroup:undefined,
      entries:same?worldLocation.entries:undefined,filter:worldLocation.section===section?worldLocation.filter:""},inspect);
  }
  function destination(t:AdventureTab,s:string):Location {
    const remembered=last.current.get(t+"/"+s);
    return {...(remembered||initialDestination(current.current,t,s)),panel:undefined,
      ...(t==="World"?{map:worldLocation.map}:{}),
      ...(t==="Art"?{asset:(tab==="Art"?location.asset:last.current.get("Art")?.asset)??firstArt}:{})};
  }
  function switchPurpose(w:Workflow,p:string){
    const saved=last.current.get(w+"/"+p);
    if(saved){go({...saved,panel:undefined});return;}
    if(w==="Build")go(destination(p as AdventureTab,p==="World"?"districts":"screens"));
    if(w==="Gameplay")go(destination("Campaign",gameplay[p][0]));
    if(w==="Animation")go(destination("Animation",animationSections[p as keyof typeof animationSections][0]));
    if(w==="Playtest")go(destination("Playtests",p));
    if(w==="Art")go(destination("Art",p));
  }
  function showWorld(){
    if(worldActive){setNavigationCount(n=>n+1);return;}
    go({...worldLocation,panel:undefined});
  }
  function switchWorkflow(w:Workflow){
    panels.setPanel(undefined);
    if(w==="Build"){showWorld();return;}
    if(w===workflow){if(tab!=="World")focusFloatingDock(campaignDocks[tab]);setNavigationCount(n=>n+1);return;}
    const saved=last.current.get(w);
    if(saved){go({...saved,panel:undefined});return;}
    switchPurpose(w,w==="Art"?"library":w==="Animation"?"Clips & Poses":w==="Gameplay"&&gameplay.Rules.length?"Rules":purposeLists[w][0]);
  }
  async function save(){
    const pending=current.current;
    const assets=motion.current.current,changes=motion.changes();
    if(!changes.length&&JSON.stringify(pending)===JSON.stringify(base.current.data))return;
    const result=await invoke<AdventureSnapshot>("saveAdventure",{data:pending,revision:base.current.revision,motion:changes});
    motion.accept(assets);
    base.current=result;
    const savedChanged=JSON.stringify(pending)!==JSON.stringify(result.data);
    update(current.current===pending&&savedChanged?result.data:current.current);
    message("Campaign saved.");
  }
  async function action(name:string,task:()=>Promise<void>){
    if(active.current)return;
    active.current=true;setBusy(name);setIssue(false);
    try{await task();}catch(e){message(errorText(e),true);}finally{setBusy("");active.current=false;}
  }
  function beginArtworkPlacement(file:string, position?:[number,number]){
    const url=project.assetURLs[file];
    const branch=project.sceneAssets?.[file];
    if((!url&&!branch)||locked)return;
    const startingRoute=routeVersion.current;
    void action("Preparing artwork",async()=>{
      const image=branch?undefined:await loadImage(url);
      if(routeVersion.current!==startingRoute)return;
      const scale=image?Math.min(1,96/Math.max(image.naturalWidth,image.naturalHeight)):1;
      const name=label(file.split("/").at(-1)!.replace(/(\.scene\.json|\.png|\.svg)$/i,""))||"Artwork";
      const base=branch?.world2d.entities[0],prepared={file,name,width:image?Math.max(1,Math.round(image.naturalWidth*scale)):base?.size?.x??32,
        height:image?Math.max(1,Math.round(image.naturalHeight*scale)):base?.size?.y??32};
      if (position) { placeArtwork(position,prepared); return; }
      const next:Location={...worldLocation,map:{...worldLocation.map,art:true,tool:"select"}};
      if(worldActive){
        selectWorld(next);
        if(compact)setLocation(l=>({...l,panel:undefined}));
      }else{
        go({...next,panel:compact?undefined:next.panel});
      }
      setPendingArtwork(prepared);
    });
  }
  function cancelArtworkPlacement(){setPendingArtwork(undefined);}
  function placeArtwork([x,y]:[number,number], prepared=pendingArtwork){
    if(!prepared||locked)return;
    const {file,name,width,height}=prepared;
    const branch=project.sceneAssets?.[file];
    if(!project.assetURLs[file]&&!branch){
      cancelArtworkPlacement();
      message("That artwork is no longer available.",true);
      return;
    }
    const field=branch?"scene_asset":"art";
    const existing=records(current.current,"prefabs").find(item=>item.kind==="decoration"&&item[field]===file&&
      item.width===width&&item.height===height&&Object.keys(item).every(key=>decorativePrefabFields.has(key)));
    const prefab=existing?str(existing.id):nextId(current.current,"prefabs",name);
    const id=nextId(current.current,"instances",name);
    edit(doc=>{
      if(!existing)doc.prefabs=[...records(doc,"prefabs"),{id:prefab,name,kind:"decoration",[field]:file,width,height,...(branch?{scene_size:[width,height]}:{})}];
      doc.instances=[...records(doc,"instances"),{id,name,prefab,x,y,overrides:{}}];
    });
    cancelArtworkPlacement();
    selectWorld({...worldLocation,section:"instances",id,fieldGroup:undefined,entries:undefined,
      map:{...worldLocation.map,art:true,tool:"select"}},true);
    message("Placed "+name+".");
  }
  function changeWorldView(patch:CityMapView){
    if(patch.tool||patch.art===false)cancelArtworkPlacement();
    const next={...worldLocation,map:{...worldLocation.map,...patch}};
    setSceneLocation(next);
    if(worldActive)setLocation(next);
  }
  async function play(debug=false){
    flushInput();
    await save();await invoke("play",{debug});setPlaying(true);onFirstPlay();message(debug?"Inspected playtest started.":"Game started.");
  }
  async function home(){
    if(locked)return;
    await action("Saving",async()=>{await save();onHome();});
  }
  async function stop(){await invoke("stopPlay");setPlaying(false);message("Game stopped.");}
  function closeDrawer(){
    flushInput();setLocation(l=>({...l,panel:undefined}));
    const side=location.panel==="inspect"?"right":"left";
    requestAnimationFrame(()=>document.querySelector<HTMLButtonElement>(`.editor-dock-controls button[aria-controls$="-${side}"]`)?.focus());
  }
  const overlay=renameTarget?{label:"Rename object",dismiss:()=>setRenameTarget(null)}:cropPicker?{label:"editor",dismiss:()=>setCropPicker(false)}:confirm?{label:"editor",dismiss:()=>setConfirm(null)}:ai?{label:"editor",dismiss:()=>setAi(false)}:
    pendingArtwork?{label:"artwork placement",dismiss:cancelArtworkPlacement}:
    compact&&location.panel?{label:purpose,dismiss:closeDrawer}:null;
  const route={...location,label:tab==="Art"?artPurposeLabels[section as ArtPurpose]:[locationLabel(location),row&&id?titleOf(row):""].filter(Boolean).join(" / ")};
  const navigation=useWorkflowHistory(route,l=>{const v=resolveRecord(l);return JSON.stringify([v.tab,v.section,v.id,v.fieldGroup,v.asset]);},project.path,
    restored=>go({...restored,panel:restored.tab==="World"||compact?restored.panel:undefined}),overlay,s=>message(s,true),navigationLocked,locked?undefined:{label:"Projects",run:home});
  useSceneClipboard({
    scope:project.path,
    active:target=>!locked&&!ai&&!confirm&&!renameTarget&&!cropPicker&&!pendingArtwork&&(worldActive||sceneHistory)&&
      (target===document.body||Boolean(target.closest(".editor-viewport,.adv-browser"))||
        inspectorLocation.tab==="World"&&Boolean(target.closest(".adv-inspector"))),
    copy:()=>{
      const selected=worldSelection.current?.read()??[];
      const items=selected.length?selected:[worldLocation];
      const objects=items.flatMap(({section,id})=>{
        const record=worlds.includes(section)?findRecord(current.current,section,id):undefined;
        return record?[{section,record}]:[];
      });
      if(!objects.length)return null;
      message(objects.length===1?"Copied "+titleOf(objects[0].record)+".":"Copied "+objects.length+" objects.");
      return objects;
    },
    paste:(snapshot,pasteNumber)=>{
      const pasted:WorldItem[]=[];
      edit(doc=>{
        for(const {section,record} of snapshot){
          const copy=appendRecord(doc,section,record,16*pasteNumber);
          pasted.push({section,id:str(copy.id)});
        }
      });
      if(pasted.length>1)worldSelection.current?.select(pasted);
      const last=pasted[pasted.length-1];
      selectWorldRecord(last.section,last.id,true);
      message(snapshot.length===1?"Pasted "+titleOf(snapshot[0].record)+".":"Pasted "+pasted.length+" objects.");
    },
  });
  useEffect(()=>{
    function key(e:KeyboardEvent){
      const key=e.key.toLowerCase(),target=e.target as HTMLElement;
      if(e.defaultPrevented||locked||ai||confirm||renameTarget||cropPicker||document.querySelector("[data-studio-overlay]"))return;
      if(key==="f2"&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey&&!e.altKey&&!pendingArtwork&&worldRecord&&
        (worldActive||sceneHistory)&&!target.closest("input,textarea,select,[contenteditable=true],.adv-task,[role=dialog]")&&
        (target===document.body||target.closest(".editor-viewport,.adv-browser,.adv-inspector"))){
        e.preventDefault();setRenameTarget({section:worldLocation.section,id:worldLocation.id});return;
      }
      if(!e.ctrlKey&&!e.metaKey)return;
      if(key==="s"){
        e.preventDefault();flushInput();void action("Saving",save);
      }else if(target.closest("[data-hud-task]")){
        if((key==="z"||key==="y")&&!target.matches("input,textarea,select")){
          e.preventDefault();historyStep(key==="z"&&!e.shiftKey,true);
        }
      }else if(key==="d"&&worldRecord&&(worldActive||sceneHistory)&&!target.closest("input,textarea,select,[contenteditable=true],.adv-task")){
        e.preventDefault();append(worldRecord,undefined,worldLocation,16);
      }else if((key==="z"||key==="y")&&!target.matches("input,textarea,select")&&(tab!=="Art"||sceneHistory)){
        e.preventDefault();historyStep(key==="z"&&!e.shiftKey);
      }
    }
    window.addEventListener("keydown",key,true);
    return()=>window.removeEventListener("keydown",key,true);
  });
  function append(template?:RecordData,event?:string,target=location,offset=0){
    const section=target.section;
    let id="";
    edit(doc=>{
      const next=appendRecord(doc,section,template,offset);
      if(section==="rules"&&event){
        next.event=event;
        next.name=next.message=eventTitle(event);
      }
      id=str(next.id);
    });
    if(target.tab==="Campaign")pendingFocus.current=fieldLabel(section,"name");
    if(target.tab==="World")selectWorldRecord(section,id,true);
    else go({...target,id,entries:undefined,fieldGroup:undefined,panel:compact?"inspect":undefined});
  }
  function drop(){
    const {section,id}=removeTarget;
    if(!findRecord(current.current,section,id)||recordRemovalBlockers(current.current,section,id).length) return;
    edit(d=>{const value=d[section];if(Array.isArray(value))d[section]=value.filter(r=>!object(r)||r.id!==id);});
    setConfirm(null);
    const next=str(records(data,section).find(r=>r.id!==id)?.id);
    if(removeTarget.tab==="World")selectWorldRecord(section,next,true);else go({...removeTarget,id:next,entries:undefined,fieldGroup:undefined});
  }
  function openRemovalBlocker(source:NonNullable<RemovalBlocker["location"]>) {
    const {section:s,id:sourceId,field,entries}=source;
    const record=findRecord(current.current,s,sourceId);
    if(!record)return;
    const t=worlds.includes(s)?"World":"Campaign";
    pendingFocus.current=fieldLabel(s,field);
    go({...destination(t,s),id:sourceId,fieldGroup:fieldPurpose(s,record,field),entries,
      panel:t==="World"||compact?"inspect":undefined});
  }
  const editable=["World","Campaign","Screens"].includes(tab);
  const canDraft=editable&&section!=="projectInputs"||tab==="Animation"&&section!=="Preview"&&!!player.raw.rig&&!!player.raw.controller;
  const draftLabel=tab==="Animation"?(section==="Poses & clips"?"Draft poses":"Draft transitions"):
    singleton?"Draft "+sectionTitle(section).toLowerCase():"Draft "+recordName(section);
  const togglePlay=()=>void action(playing?"Stopping":"Starting",playing?stop:()=>play());
  function issueDestination(detail:string) {
    const asset=project.assets.find(a=>detail.includes(a));
    if(asset)return ()=>go({...destination("Art","generate"),asset});
    const terms=new Set(detail.split(/[^\w-]+/));
    const matches=[...worlds,"screens",...Object.values(gameplay).flat()].flatMap(s=>
      records(data,s).filter(r=>!!r.id&&terms.has(str(r.id))).map(r=>({section:s,record:r})));
    if(!matches.length)for(const s of ["settings","presentation"]){
      const item=data[s];
      if(object(item)&&Object.keys(item).some(k=>terms.has(k)))matches.push({section:s,record:item});
    }
    if(matches.length===1){
      const {section:s,record}=matches[0],t=worlds.includes(s)?"World":s==="screens"?"Screens":"Campaign";
      const key=Object.keys(record).find(k=>k!=="id"&&terms.has(k));
      return ()=>{
        if(key)pendingFocus.current=fieldLabel(s,key);
        go({...destination(t,s),id:str(record.id),fieldGroup:key?fieldPurpose(s,record,key):undefined,
          panel:t==="World"||compact?"inspect":undefined});
      };
    }
  }
  async function checkAdventure():Promise<CheckRow[]> {
    const snapshot=current.current;
    try{await invoke("inspectAdventure",{data:snapshot,motion:motion.changes()});}
    catch(error){const detail=errorText(error);return [{name:"Campaign and assets",passed:false,detail,open:issueDestination(detail)}];}
    const {results}=await invoke<{results:{id:string;name:string;passed:boolean;detail:string}[]}>("adventureScenarios",{data:snapshot});
    return [{name:"Campaign and assets",passed:true},...results.map(r=>({...r,open:r.passed?undefined:issueDestination(r.detail)}))];
  }
  const publish=useWindowsExport(project.path,save,action,message);
  function importArtwork(){
    void action("Importing artwork",async()=>{
      const next=await importProjectArtwork();
      if(!next)return;
      setProject(next);
      if(next.imported?.[0])setWorldAsset(next.imported[0]);
      message(importedArtworkMessage(next.imported));
    });
  }
  const projectActions=[
    {id:"reset-layout",label:"Reset layout",run:()=>window.dispatchEvent(new Event("studio-reset-layout"))},
    ...(buildGuide?[{id:"build-tutorial",label:"Build tutorial",run:()=>{
      setTutorialOpen(true);
      if (compact) setLocation(current=>({...current,panel:"browse"}));
      else if (!worldBrowse) worldDocks.toggle("browse");
    }}]:[]),
    {id:"import-artwork",label:"Import artwork",keywords:"PNG SVG assets images",disabled:locked,run:importArtwork},
    {id:"art-requests",label:"Batch Art Queue",keywords:"Codex asset generation",run:()=>go(destination("Art","queue"))},
    {id:"undo",label:"Undo",disabled:locked||!(tab==="Animation"&&!sceneHistory?motion.canUndo:undo.current.length),run:()=>historyStep(true)},
    {id:"redo",label:"Redo",disabled:locked||!(tab==="Animation"&&!sceneHistory?motion.canRedo:redo.current.length),run:()=>historyStep(false)},
    {id:"export-game",label:"Check & Export",keywords:"validate project run checks export Windows game",disabled:locked,run:()=>{
      go(destination("Playtests","Run"));setCheckRequest(n=>n+1);}},
    {id:"export-editable",label:"Export editable project",disabled:locked,run:()=>void action("Exporting",async()=>{
      await save();const path=await invoke<string|null>("exportEditableAdventure");if(path)message("Editable project exported to "+path);})},
    {id:"reload",label:"Reload from disk",disabled:locked,run:()=>setConfirm("reload")},
  ];
  const fieldIndex=useMemo(()=>{
    const index=new Map<string,{records:RecordData[];fields:string[]}>();
    for(const s of [...worlds,"screens",...Object.values(gameplayCollections(data)).flat()]){
      const candidates=object(data[s])?[data[s] as RecordData]:records(data,s);
      const fields=candidates.length?[...new Set([...candidates.flatMap(r=>Object.keys(r)),...(optional[s]||[])])].filter(k=>k!=="id"):[];
      index.set(s,{records:candidates,fields});
    }
    return index;
  },[data]);
  useLayoutEffect(()=>{
    const label=pendingFocus.current;
    if(!label)return;
    pendingFocus.current="";
    const target=findInspectorControl(label);
    if(target){
      revealControl(target);
      if(target instanceof HTMLInputElement&&target.type==="text")target.select();
    }
  },[location]);
  const commands:StudioCommand[]=[...panelCommands(id=>{switchWorkflow(id==="hud"?"Gameplay":"Build");panels.openPanel(id);},"World"),...artFieldCommands(()=>go(destination("Art","generate"))),
    {id:"animation-simulation",label:"Controller simulation",group:"Animation · Simulate",keywords:"simulate tick inputs events",
      disabled:!player.raw.rig||!player.raw.controller,run:()=>{
        go(destination("Animation","Preview"));
        revealAfterNavigation(()=>document.querySelector<HTMLElement>(".simulation-controls [aria-label='Preview state']"));
      }}];
  const destinations:[AdventureTab,string[]][]=[
    ["World",worlds],["Screens",["screens"]],["Campaign",Object.values(gameplay).flat()],
    ["Animation",Object.values(animationSections).flat()],["Playtests",playtestSections],["Art",Object.keys(artPurposeLabels)]];
  for(const [t,names] of destinations){
    for(const s of names){
      const group=[workspaceLabel(t),workflowPurpose(t,s)].join(" / ");
      commands.push({id:t+"/"+s,label:t==="Art"?artPurposeLabels[s as ArtPurpose]:sectionTitle(s),group,
        keywords:[s,t].join(" "),run:()=>go(destination(t,s))});
      const indexed=fieldIndex.get(s);
      if(!indexed)continue;
      const {records:candidates,fields}=indexed;
      for(const key of fields){
        const label=fieldLabel(s,key);
        commands.push({id:t+"/"+s+"/"+key,label:s==="holdings"&&key==="seconds"?"Release duration":label,
          group:group+" / "+sectionTitle(s),keywords:key+" "+s+" "+label,run:()=>{
            const selected=tab===t&&section===s?row:findRecord(data,s,destination(t,s).id);
            const canAdd=optional[s]?.includes(key);
            const record=selected&&(key in selected || canAdd)?selected:candidates.find(r=>key in r)??candidates[0];
            pendingFocus.current=key in record||s==="instances"&&key==="overrides"?label:"Add "+label;
            go({...destination(t,s),id:str(record.id),fieldGroup:fieldPurpose(s,record,key),panel:t==="World"||compact?"inspect":undefined});
          }});
      }
    }
  }
  commands.unshift({id:"crop-sprite",label:"Crop sprite",group:"Art / Adjust",keywords:"raster PNG crop artwork",run:()=>{
    const current=(tab==="Art"?location:toolLocations.Art)?.asset,asset=current&&/\.png$/i.test(current)?current:project.assets.find(s=>/\.png$/i.test(s));
    if(asset)go({...destination("Art","crop"),asset});
    else setCropPicker(true);
  }},{id:"place-world-object",label:"Place object",keywords:"Place instance prefab",group:"World",run:()=>{
    const next=destination("World","instances");go({...next,map:{...next.map,tool:"place"}});
  }},{id:"append-route-point",label:"Add route point",group:"World / Routes",run:()=>{
    const next=destination("World","routes");go({...next,map:{...next.map,tool:"route"}});
  }});
  if(canDraft)commands.push({id:"ai-draft",label:draftLabel,keywords:"draft with AI",group:workspaceLabel(tab)+" / "+purpose,disabled:locked,run:()=>{setDraftLocation(location);setAi(true);}});
  function toggleDock(panel:"browse"|"inspect"){
    if(compact)setLocation(l=>({...l,panel:l.panel===panel?undefined:panel}));
    else worldDocks.toggle(panel);
  }
  function updateInspector(next:Location){
    if(next.tab==="World")selectWorld(next);
    else {setInspectedTool(next);setToolLocations(old=>({...old,[next.tab]:next}));if(tab===next.tab)setLocation(next);}
  }
  function editSharedSource(file:string){
    const branch=project.sceneAssets?.[file],owner=branch?.catalogSource?.owner;
    if(!owner)return false;
    flushInput();void action("Opening shared scene source",async()=>{
      await save();
      const path=await invoke<string>("sceneCatalog",{projectPath:project.path,method:"open",id:owner});
      await onOpenScene(path,branch.source);
    });
    return true;
  }
  const inspector=<aside id="adventure-inspect" className="adv-inspector" aria-label="World inspector">
    <header className="scene-pane-heading"><b>Inspector</b>
      <span className="scene-inspected-name">{inspectorRow?.id?titleOf(inspectorRow):sectionTitle(inspectorLocation.section)}</span><span className="grow"/>
      <button className="iconbtn" aria-label="Close world inspector" title="Collapse world inspector" onClick={()=>toggleDock("inspect")}><Icon name="close" size={14}/></button>
    </header>
    {inspectorRow?<><div className="adv-inspector-head"><small>{sectionTitle(inspectorLocation.section)}</small></div>
      <AdventureFields key={inspectorLocation.section+"/"+inspectorLocation.id} data={data} project={project}
        row={inspectorRow} location={inspectorLocation} edit={edit} openSource={editSharedSource}
        navigate={(s,id)=>worlds.includes(s)?selectWorldRecord(s,id,true):
          go({...destination(s==="screens"?"Screens":"Campaign",s),id,panel:"inspect"})}
        selectGroup={fieldGroup=>updateInspector({...inspectorLocation,fieldGroup})}
        selectEntry={(key,index)=>updateInspector({...inspectorLocation,entries:{...inspectorLocation.entries,[key]:index}})}
        duplicate={()=>append(inspectorRow,undefined,inspectorLocation)}
        remove={()=>{flushInput();setRemoveTarget(inspectorLocation);setConfirm("remove");}}/></>:
      <p className="empty">Choose a record to edit its properties.</p>}
    {inspectorLocation.section==="districts"&&inspectorRow&&<NavigationRegions key={inspectorLocation.id} data={data.navigation as NavigationData|undefined}
      bounds={{x:num(inspectorRow.x),y:num(inspectorRow.y),width:num(inspectorRow.width),height:num(inspectorRow.height)}}
      update={change=>edit(draft=>change((draft.navigation??={regions:[],links:[]}) as NavigationData))}/>}
  </aside>;
  const draftButton=canDraft&&<button className="adv-ai" disabled={locked} aria-label={draftLabel}
    title={draftLabel+" with AI"} onClick={()=>{setDraftLocation(location);setAi(true);}}><Icon name="sparks" size={15}/>{draftLabel}</button>;
  const worldRecords=records(data,worldLocation.section).filter(r=>[titleOf(r),str(r.id)].join(" ").toLowerCase().includes((worldLocation.filter||"").toLowerCase()));
  const tree=<nav id="adventure-browse" className="adv-browser" aria-label="World tree">
    <header className="scene-pane-heading"><b>World tree</b><span className="grow"/>
      <button className="iconbtn" aria-label="Close world tree" title="Collapse world tree" onClick={()=>toggleDock("browse")}><Icon name="close" size={14}/></button></header>
    <div className="adv-tree-root"><Icon name="map" size={15}/><b>World</b></div>
    <button className="adv-screens-action" aria-pressed={worldLocation.section==="presentation"} onClick={()=>selectWorldRecord("presentation","",true)}>Player</button>
    <nav aria-label="World collections">{worlds.map(s=><button key={s} aria-current={s===worldLocation.section?"page":undefined}
      onClick={()=>selectWorld({...destination("World",s),map:worldLocation.map})}>
      <span>{sectionTitle(s)}</span><small>{records(data,s).length}</small></button>)}</nav>
    {worlds.includes(worldLocation.section)&&<div className="adv-objects"><div className="adv-objects-head"><h3>{sectionTitle(worldLocation.section)}</h3>
      <button title={"Add "+recordName(worldLocation.section)} aria-label={"Add "+recordName(worldLocation.section)}
        onClick={()=>append(undefined,undefined,worldLocation)}><Icon name="plus" size={15}/></button></div>
      <label className="adv-search"><Icon name="search" size={13}/><input aria-label="Filter world records" value={worldLocation.filter||""}
        placeholder="Filter records" onChange={e=>selectWorld({...worldLocation,filter:e.target.value})}/></label>
      <div className="adv-object-list">{worldRecords.map(r=><button key={str(r.id)} className={r.id===worldLocation.id?"selected":""}
        aria-current={r.id===worldLocation.id?"true":undefined} onClick={()=>selectWorldRecord(worldLocation.section,str(r.id),true)}>
        <i/>{titleOf(r)}</button>)}
        {!worldRecords.length&&<p className="empty">{worldLocation.filter?"No matching records.":"No "+sectionTitle(worldLocation.section).toLowerCase()+" yet."}</p>}
      </div></div>}
  </nav>;
  function dockShortcut(command:DockShortcut,id:DockId){
    if(locked||ai||confirm||renameTarget||cropPicker)return;
    if(command==="save"){void action("Saving",save);return;}
    if(id==="animation-preview" || id==="animation"&&!animationTimelineFocused.current)motion.history(command==="undo");
    else if(id!=="art")historyStep(command==="undo",true);
  }
  function updateTool(next:Location){
    if(next.tab==="World")return;
    setToolLocations(old=>({...old,[next.tab]:next}));
    if(next.tab===tab)setLocation(next);
  }
  function renderMotionPreview(artwork:ReactNode,transport:ReactNode){
    return <FloatingDock id="animation-preview" title="Animation preview" className="workbench-preview">
      <div className="clip-stage-art">{artwork}</div>{transport}
    </FloatingDock>;
  }
  function renderTool(task:ToolTab,view:Location,visible:boolean) {
    const tab=task,{section,id}=view,rows=records(data,section);
    const workflow=adventureWorkflow(tab),purpose=workflowPurpose(tab,section);
    const editable=tab==="Campaign"||tab==="Screens",singleton=tab==="Campaign"&&(section==="presentation"||object(data[section]));
    const sections=tab==="Screens"?["screens"]:gameplay[purpose]||[];
    const canDraft=editable&&section!=="projectInputs"||tab==="Animation"&&section!=="Preview"&&!!player.raw.rig&&!!player.raw.controller;
    const label=tab==="Animation"?(section==="Poses & clips"?"Draft poses":"Draft transitions"):
      singleton?"Draft "+sectionTitle(section).toLowerCase():"Draft "+recordName(section);
    const taskDraftButton=canDraft&&<button className="adv-ai" disabled={locked} onClick={()=>{setDraftLocation(view);setAi(true);}}>
      <Icon name="sparks" size={15}/>{label}</button>;
    function selectRecord(selected:string){
      go({...view,id:selected,panel:compact?"inspect":undefined,fieldGroup:view.id===selected?view.fieldGroup:undefined,entries:view.id===selected?view.entries:undefined});
    }
    return <div className="adv-task" onFocusCapture={event=>{
      const timeline=tab==="Animation"&&Boolean((event.target as HTMLElement).closest(".adv-property-timeline"));
      if(tab==="Animation")animationTimelineFocused.current=timeline;
      setSceneHistory(timeline);
    }}>
    {tab!=="Art"&&<div className="adv-purposebar">{tab!=="Screens"&&<PurposeTabs label={workflow+" purposes"}
      items={purposeLists[workflow]} value={purpose}
      getLabel={p=>p==="Preview"?"Simulate":p} onChange={p=>switchPurpose(workflow,p)} panelId={"adventure-purpose-"+tab}/>}<span className="grow"/>
      {tab==="Campaign" && <button onClick={()=>panels.openPanel("hud")}>{panelLabels.hud}</button>}
      {taskDraftButton}
    </div>}
    {editable&&<div role="tabpanel" id={"adventure-purpose-"+tab} aria-label={purpose} className="adv-record-task">
      {(sections.length>1||tab==="Screens")&&<nav className="adv-task-collections" aria-label={purpose+" collections"}>
        {tab==="Screens"?<>
          <label>Screen<select aria-label="Screen layout" value={id} onChange={e=>selectRecord(e.target.value)}>
            {rows.map(r=><option key={str(r.id)} value={str(r.id)}>{titleOf(r)}</option>)}</select></label>
          <button onClick={()=>append(undefined,undefined,view)}>Add screen</button></>:
        sections.map(s=><button key={s} aria-pressed={s===section} onClick={()=>go(destination(tab,s))}>{sectionTitle(s)}</button>)}
      </nav>}
      {tab==="Campaign"&&section==="projectInputs"&&<MechanicBindings bindings={{catalog:controlsCatalog,
        current:(data.projectInputs??{}) as Record<string,MechanicBindingOverride>,change:(id,value)=>edit(draft=>{
          const inputs={...(object(draft.projectInputs)?draft.projectInputs:{})};
          if(value) inputs[id]=value;else delete inputs[id];
          if(Object.keys(inputs).length) draft.projectInputs=inputs;else delete draft.projectInputs;
        })}}/>}
      {tab==="Campaign"&&section!=="projectInputs"&&!singleton&&<AdventureTable data={data} section={section} id={id} select={selectRecord}
        create={event=>append(undefined,event,view)} search={view.filter||""} setSearch={filter=>updateTool({...view,filter})}/>}
      {tab==="Campaign"&&section==="contacts"&&<div className="adv-dialogue-preview" aria-label="Dialogue preview">{rows.filter(contact=>contact.id===id).map(contact=><section key={id}>
        <h3>{titleOf(contact)}</h3><p>{str(contact.dialogue)}</p>
        {records(contact,"choices").map((choice,index)=><button type="button" key={str(choice.id)||index} onClick={()=>{
          go({...view,fieldGroup:"Dialogue",entries:{...view.entries,choices:index},panel:"inspect"});
        }}><strong>{str(choice.label)||"Choice "+(index+1)}</strong><span>{str(choice.text)}</span></button>)}
      </section>)}</div>}
      {tab==="Campaign" && purpose==="Settings" && <button onClick={controllers}><Icon name="controls" size={15}/> Gamepads &amp; Input</button>}
      {tab==="Campaign"&&section==="presentation"&&view.fieldGroup==="Audio"&&<div className="adv-sound-library">
        <header><h2>Sound library</h2><button type="button" disabled={locked} onClick={()=>void action("Importing sound",async()=>{
          const result=await invoke<{file:string;sounds:string[];assetURLs:Project["assetURLs"]}|null>("importStorySound");
          if(result)setProject(previous=>({...previous,storySounds:result.sounds,assetURLs:result.assetURLs??previous.assetURLs}));
        })}><Icon name="upload" size={14}/> Import WAV</button></header>
        <label className="field">World music<select aria-label="World music" value={object(data.presentation)?str(data.presentation.music):""} onChange={event=>{
          const file=event.target.value;
          edit(doc=>{if(!object(doc.presentation))doc.presentation={};if(file)doc.presentation.music=file;else delete doc.presentation.music;});
        }}><option value="">None</option>{(project.storySounds??[]).map(file=><option key={file}>{file}</option>)}</select></label>
        {(project.storySounds??[]).map(file=><div className="adv-sound" key={file}><span>{file}</span>
          <audio controls preload="none" src={project.assetURLs[file]} aria-label={"Audition "+file}/></div>)}
      </div>}
      {tab==="Campaign"&&section!=="projectInputs"&&singleton&&!(section==="presentation"&&view.fieldGroup==="Audio")&&<button className="adv-inspect-settings" onClick={()=>{setInspectedTool(view);setInspectScene(false);
        if(compact)setLocation(l=>({...l,panel:"inspect"}));else if(!worldInspect)worldDocks.toggle("inspect");}}>
        <Icon name="settings" size={14}/>Inspect {sectionTitle(section).toLowerCase()}</button>}
      {tab==="Screens"&&<AdventureScreens data={data} project={project} id={id} select={selectRecord} edit={edit}
        sample={view.sample??""} setSample={sample=>updateTool({...view,sample})}/>}
    </div>}
    {tab==="Art"&&<div className="adv-art"><Art project={project} asset={view.asset??firstArt}
      active={visible} onQueueRequests={artRequests=>setProject(previous=>({...previous,artRequests}))}
      onPlaceAsset={beginArtworkPlacement} placementLabel="Place in scene"
      onAsset={asset=>updateTool({...view,asset})} onSnapshot={setProject}
      notice={message} busy={locked} ownBusy={creatingArt} onBusy={setCreatingArt} tab={(section||"generate") as ArtPurpose}
      intent={reviewIntent} onDraftReady={(target,id)=>setReadyArt({target,id})}
      onDraftUsed={v=>setReadyArt(previous=>previous?.id===v?null:previous)}
      beforeDelete={save}
      openArtworkUse={use=>{
        if(use.kind==="rig"){go(destination("Animation","Poses & clips"));return;}
        const collection=use.collection;
        if (!collection) return;
        const targetTab:AdventureTab=(worlds as string[]).includes(collection)?"World":collection==="screens"?"Screens":"Campaign";
        const target=use.id??str(records(current.current,collection)[0]?.id);
        const record=findRecord(current.current,collection,target);
        go({...destination(targetTab,collection),id:target,panel:targetTab==="World"||compact?"inspect":undefined,
          fieldGroup:record&&use.field?fieldPurpose(collection,record,use.field):undefined});
      }}
      onTab={(section,asset=view.asset)=>go({...view,section,asset})}/></div>}
    {tab==="Animation"&&<AdventureMotion project={project} data={data} motion={motion} section={section} select={s=>go(destination("Animation",s))}
      onSetup={()=>go({...destination("Campaign","presentation"),fieldGroup:"Characters"})}
      selectedClip={selectedClip||undefined} onClip={setSelectedClip} renderPreview={renderMotionPreview}
      art={asset=>go({...destination("Art","generate"),asset})}/>}
    {tab==="Animation"&&<div onFocusCapture={()=>setSceneHistory(true)} className="adv-property-timeline"><PropertyTimeline project={{...project,rigs:motion.assets.rigs}}
      entities={timelineTargets} lights={(data.rendering as RenderEnvironment|undefined)?.lights} timeline={data.timeline as PropertyTimelineData|undefined}
      preview={timeline=>invoke("materialCamera",{projectPath:project.path,campaign:{...data,timeline}})}
      update={change=>{setSceneHistory(true);edit(draft=>change((draft.timeline??={duration:2,loop:true,tracks:[]}) as PropertyTimelineData));}}/></div>}
    {tab==="Playtests"&&<div className="adv-checks-host" role="tabpanel" aria-label={section} id={"adventure-purpose-"+tab}><AdventureChecks active={visible} section={section}
      data={data} projectName={project.name} playing={playing} playDisabled={locked||ai||!!confirm||cropPicker}
      play={debug=>action("Starting",()=>play(debug))}
      check={checkAdventure} checkRequest={checkRequest} publish={publish} checkRevision={visible&&["Run","Issues"].includes(section)?JSON.stringify([data,motion.assets,project.assets]):""}
      linkIssue={issueDestination}/></div>}
    </div>;
  }
  const defaultSections:Record<ToolTab,string>={Screens:"screens",Animation:"Poses & clips",Campaign:gameplay.Rules[0]??"settings",Art:"generate",Playtests:"Run"};
  const tasks:WorkflowDock[]=(Object.keys(campaignDocks) as ToolTab[]).map(tool=>{
    const visible=tab===tool||floatingTools[tool];
    const mounted=visible || (tool==="Animation"&&animationVisible) || (tool==="Art"&&artSeen);
    const view=tab===tool?location:toolLocations[tool]??initialDestination(data,tool,defaultSections[tool]);
    return {id:campaignDocks[tool],title:tool==="Screens"?"Screens":workspaceLabel(tool),content:mounted?renderTool(tool,view,visible):null};
  });
  const draftView=draftLocation??location;
  return <main className="app adventure" data-art-profile={project.config.artProfile||"vector"}>
    <WorkflowShell workflow={workflow} projectName={project.name} onWorkflow={switchWorkflow} onProjects={()=>void home()}
      surface={panels.panel?panelLabels[panels.panel]:route.label} sidebarOpen={worldBrowse} toggleSidebar={()=>toggleDock("browse")}
      inspectorOpen={worldInspect} toggleInspector={()=>toggleDock("inspect")}
      ask={()=>{setDraftLocation(tab==="Art"?{...worldLocation,asset:location.asset??firstArt}:canDraft?location:inspectorLocation);setAi(true);}}
      playTarget="Game" playDescription={project.name} firstPlayLabel={firstPlayLabel}
      back={{label:navigation.label,run:()=>void navigation.back()}} onSave={()=>{flushInput();void action("Saving",save);}} dirty={dirty}
      playing={playing} onPlay={togglePlay} locked={!!busy||drafting||ai||!!confirm||cropPicker} navigationLocked={navigationLocked||ai||!!confirm||cropPicker}
      projectsDisabled={locked||ai||!!confirm||cropPicker} playDisabled={locked||ai||!!confirm||cropPicker} saveDisabled={locked||ai||!!confirm||cropPicker}
      projectActions={projectActions} commands={commands} mapName="World" onSettings={()=>go({...destination("Campaign","settings"),panel:"inspect"})}/>
    <EditorLayout mapName="World" panels={panels} showMapActions={workflow==="Build"} mapAction={()=>go(destination("Screens","screens"))} tree={tree} inspector={inspector} inspectorScope={tab.toLowerCase()}
      workspaces={<WorkspaceNavigation disabled={navigationLocked||ai||!!confirm||cropPicker} afterChoose={()=>{if(compact)setLocation(l=>({...l,panel:undefined}));}}
        links={[
          ...(["Build","Art","Animation","Gameplay","Playtest"] as const).map((w,i)=>({label:w==="Build"?"World":w,icon:["map","art","rig","rules","play"][i],
            active:!panels.panel&&workflow===w&&tab!=="Screens"&&!["contacts","presentation","encounters"].includes(section),
            run:()=>w==="Gameplay"&&gameplay.Rules.length?go(destination("Campaign",gameplay.Rules[0])):switchWorkflow(w)})),
          ...([["Dialogue","Campaign","contacts"],["Encounters","Campaign","encounters"],["Interface","Screens","screens"],["Audio","Campaign","presentation"]] as const).map(([label,t,s])=>({
            label,icon:label==="Interface"?"grid":label==="Audio"?"controls":"rules",active:!panels.panel&&tab===t&&section===s,
            run:()=>go({...destination(t,s),fieldGroup:label==="Audio"?"Audio":label==="Dialogue"?"Dialogue":undefined,panel:"inspect"})})),
          ...(["hud","rendering","shaders","game-scenes"] as const).map(id=>({label:panelLabels[id],icon:id==="hud"?"grid":"layers",
            active:panels.panel===id,run:()=>panels.openPanel(id)}))
        ]}/>}
      tutorial={buildGuide && tutorialOpen ? <BuildTutorial key={project.path} guide={buildGuide}
        tutorialId={project.config.tutorialStarter!} path={project.path} close={()=>setTutorialOpen(false)}
        openWorkflow={name=>{switchWorkflow(name);if(compact)setLocation(current=>({...current,panel:"browse"}));}}/> : undefined}
      catalog={<SceneCatalog project={project} open={async path=>{if(dirty)await save();await onOpenScene(path);}}/>}
      previewKey={project.path} cameraSettings={cameraSettings} hudSettings={data.rendering as RenderEnvironment|undefined}
      cameraPreview={(seconds,split)=>invoke("materialCamera",{projectPath:project.path,campaign:data,seconds,split})}
      hudEditor={close=><HudEditor key={project.path} project={project} roomName={project.name} selectedAsset={worldAsset}
        supportsHealth={false} supportsVariables={false} value={data.rendering as RenderEnvironment|undefined}
        onImport={importArtwork} onChange={value=>edit(draft=>{draft.rendering=value;})}
        onEditScreens={()=>{close();go(destination("Screens","screens"));}}/>}
      rendering={openHud=><RenderEnvironmentPanel openHud={openHud} project={project} value={data.rendering as RenderEnvironment|undefined} canvas={str(materialTarget?.canvas_layer)}
        normalMap={str(materialTarget?.normal_map)} setNormalMap={materialTarget?file=>edit(draft=>{const r=findRecord(draft,worldLocation.section,worldLocation.id);if(!r)return;
          if(worldLocation.section==="instances")r.overrides={...(object(r.overrides)?r.overrides:{}),normal_map:file||null};
          else if(file)r.normal_map=file;else delete r.normal_map;
        }):undefined}
        change={value=>edit(draft=>{draft.rendering=value;for(const section of ["prefabs","instances"])for(const r of records(draft,section)){
          const scope=object(r.overrides)?r.overrides:r;if(scope.canvas_layer&&!value.layers?.some(l=>l.name===scope.canvas_layer))delete scope.canvas_layer;
        }})} assign={materialTarget?name=>edit(draft=>{const r=findRecord(draft,worldLocation.section,worldLocation.id);if(!r)return;
          if(worldLocation.section==="instances")r.overrides={...(object(r.overrides)?r.overrides:{}),canvas_layer:name};
          else if(name)r.canvas_layer=name;else delete r.canvas_layer;
        }):undefined}/>}
      shaderMaterials={<ShaderMaterials project={project} scopeName={project.name} texture={str(materialTarget?.art)} material={str(materialTarget?.material)}
        cameraSettings={cameraSettings}
        onCameraSettingsChange={camera=>edit(draft=>{draft.cameraEffects=camera.effects??[];draft.cameraAfterHudEffects=camera.after_hud_effects??[];
          draft.cameraViewEffects=camera.view_effects??{};})}
        onAssign={materialTarget ? file=>edit(draft=>{
          const row=findRecord(draft,worldLocation.section,worldLocation.id);
          if (!row) return;
          if(worldLocation.section==="instances") row.overrides={...(object(row.overrides)?row.overrides:{}),material:file || null};
          else if(file) row.material=file;
          else delete row.material;
        }) : undefined}/>}
      assets={<ProjectAssetsDock files={[...project.assets,...Object.keys(project.sceneAssets??{})]} urls={project.assetURLs} selected={worldAsset} onSelect={setWorldAsset}
        onImport={importArtwork} onPlace={beginArtworkPlacement} onEdit={asset=>{
          if(editSharedSource(asset))return;
          if(project.sceneAssets?.[asset]){const match=records(data,"instances").find(r=>composeInstance(data,r).scene_asset===asset);
            if(match)selectWorldRecord("instances",str(match.id),true);else beginArtworkPlacement(asset);}
          else go({...destination("Art","generate"),asset});}}
        disabled={locked}/>}
      treeOpen={worldBrowse} inspectorOpen={worldInspect} onToggleTree={()=>toggleDock("browse")} onToggleInspector={()=>toggleDock("inspect")}
      viewport={<div className="adv-world-surface" onPointerDownCapture={()=>setSceneHistory(true)}>
        <AdventureMap data={data} urls={project.assetURLs} project={project} location={worldLocation} name={project.name} selectionRef={worldSelection} locked={locked}
          navigate={selectWorldRecord} edit={edit} notice={message} changeView={changeWorldView}
          artworkPlacement={pendingArtwork?{name:pendingArtwork.name,place:placeArtwork,cancel:cancelArtworkPlacement}:undefined}
          onDropArtwork={!locked?beginArtworkPlacement:undefined} controls={<>
            <div className="adv-toolset" role="group" aria-label="Scene editing">
              <button aria-label="Undo scene edit" title="Undo scene edit" disabled={!undo.current.length||locked} onClick={()=>historyStep(true,true)}><Icon name="undo"/></button>
              <button aria-label="Redo scene edit" title="Redo scene edit" disabled={!redo.current.length||locked} onClick={()=>historyStep(false,true)}><Icon name="redo"/></button>
              <button aria-label="Duplicate selection" title="Duplicate selection (Ctrl+D)" disabled={!worldRecord||locked}
                onClick={()=>append(worldRecord,undefined,worldLocation,16)}><Icon name="copy"/></button>
              <button aria-label="Rename object" title="Rename object (F2)" disabled={!worldRecord||locked}
                onClick={()=>setRenameTarget({section:worldLocation.section,id:worldLocation.id})}><Icon name="art"/></button>
            </div>
            {!compact&&<div className="adv-toolset" role="group" aria-label="Editor panels">
              <button aria-label="Show world tree" title="World tree and project assets" aria-expanded={worldBrowse} onClick={()=>toggleDock("browse")}><Icon name="layers"/></button>
              <button aria-label="Show world inspector" title="Inspector" aria-expanded={worldInspect} onClick={()=>toggleDock("inspect")}><Icon name="settings"/></button>
            </div>}
            {worldActive&&draftButton}</>}/>
      </div>}
      activeTask={tab==="World"?undefined:campaignDocks[tab]} tasks={tasks} navigation={navigationCount} onShortcut={dockShortcut} onCloseTask={showWorld}/>
    {renameTarget&&renameRecord&&<RenameObjectDialog name={titleOf(renameRecord)} onCancel={()=>setRenameTarget(null)} onRename={name=>{
      edit(doc=>{const record=findRecord(doc,renameTarget.section,renameTarget.id);if(record)record.name=name;});
      setRenameTarget(null);
    }}/>}
    {cropPicker&&<div className="adv-overlay" onClick={e=>{if(e.target===e.currentTarget&&!busy)setCropPicker(false);}}><section className="adv-confirm" role="dialog" aria-modal="true" aria-label="Choose a sprite to crop">
      <h2>Choose a sprite to crop</h2><p>Import a PNG to crop it in Art / Adjust.</p>
      <div><button disabled={!!busy} onClick={()=>setCropPicker(false)}>Cancel</button><button className="primary" disabled={!!busy} onClick={()=>void action("Importing artwork",async()=>{
        const next=await invoke<Project|null>("importAsset",{});if(!next)return;
        setProject(next);const name=next.assets.find(s=>/\.png$/i.test(s)&&!project.assets.includes(s))||next.assets.find(s=>/\.png$/i.test(s));
        if(name)go({...destination("Art","crop"),asset:name});else message("Choose a PNG sprite to crop.",true);
      })}>Import PNG</button></div></section></div>}
    {ai&&<div className="adv-overlay context-author"><AdventureDraft data={draftView.tab==="Animation"?player.document:data} section={draftView.section} id={draftView.id}
      asset={tab==="Art"?draftView.asset:undefined} actor={draftView.tab==="Animation"?{campaign:data,slot:draftView.section==="Poses & clips"?"rig":"controller"}:undefined}
      required={project.config.assetGeneration} apply={draftView.tab==="Animation"?d=>motion.edit(a=>{
        const revised=d as unknown as typeof player.raw;
        a.rigs[player.file]=revised.rig;a.controllers[player.controller]=revised.controller;
      }):replace} close={()=>setAi(false)} activity={setDrafting}/></div>}
    {confirm&&<div className="adv-overlay" onClick={e=>{if(e.target===e.currentTarget)setConfirm(null);}}><section className="adv-confirm" role="dialog" aria-modal="true" aria-labelledby="adventure-confirm-title">
      <h2 id="adventure-confirm-title">{confirm==="remove"?"Remove "+titleOf(findRecord(data,removeTarget.section,removeTarget.id)??{})+"?":"Reopen the saved campaign?"}</h2>
      <p>{confirm==="remove"?removalBlockers.length?"Resolve these references before removing the record.":"Undo restores this record.":"This replaces the current draft with the version on disk."}</p>
      {removalBlockers.length>0&&<ul>{removalBlockers.map(({description,location},index)=><li key={index}>
        {location?<button onClick={()=>openRemovalBlocker(location)}>{description}</button>:description}
      </li>)}</ul>}
      <div><button onClick={()=>setConfirm(null)}>Cancel</button><button className="primary" disabled={removalBlockers.length>0} onClick={()=>{
        if(confirm==="remove"){drop();return;}
        setConfirm(null);void action("Reopening",async()=>{const fresh=await invoke<Project>("openProject",{path:project.path});
          base.current=fresh.adventure!;setProject(fresh);motion.reset(fresh);undo.current=[];redo.current=[];update(base.current.data);message("Campaign reopened.");});
      }}>{confirm==="remove"?"Remove record":"Reload campaign"}</button></div>
    </section></div>}
    <footer className={"statusbar adv-status "+(issue?"warning":"")} role="status" hidden={!busy&&!msg&&!creatingArt&&!readyArt}><span className="adv-status-light"/><span className="studio-status-text" title={msg}>{busy?busy+"…":msg}</span>
      {!busy && (issue || msg.length>65) && <StatusDetails message={msg}/>}
      {creatingArt&&<AssetGenerationProgress projectPath={project.path} compact/>}
      {readyArt&&!creatingArt&&<button onClick={()=>{
        go({...destination("Art","history"),asset:readyArt.target});
        setReviewIntent({target:readyArt.target,kind:"sprite",revision:readyArt.id,nonce:Date.now()});
        setReadyArt(null);
      }}>Review draft</button>}</footer>
  </main>;
}
