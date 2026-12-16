import {useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode} from "react";
import {FloatingDock, DockShortcutContext, resetDockLayout, useDockDetached, type DockId, type DockShortcut} from "./FloatingDock";
import {resetEditorDocks} from "./useEditorDocks";
import {Icon} from "./Icon";
import {MapDrawingProvider} from "./MapDrawing";
import {folderRows, type AssetRow} from "./projectAssetRows";
import {VIEWPORT_ASSET_TYPE} from "./viewportItems";
import type {CameraEffectsDocument, RenderEnvironment} from "./rendering2d";
import {panelLabels, type MapName, type useEditorPanel} from "./editorDestinations";
import {PurposeTabs} from "./WorkflowShell";
import {InspectorOutlet} from "./WorkspaceInspector";
import "./editor-layout.css";

export type WorkflowDock = {id:DockId; title:string; content:ReactNode};
type EditorLayoutProps = {
  mapName:MapName; panels:ReturnType<typeof useEditorPanel>; mapAction:()=>void; showMapActions:boolean;
  tree: ReactNode; assets: ReactNode; viewport: ReactNode; inspector: ReactNode; workspaces:ReactNode; inspectorScope:string;
  tasks:WorkflowDock[]; activeTask?:DockId; navigation?:number; onShortcut:(action:DockShortcut,id:DockId)=>void; shaderMaterials?: ReactNode; onCloseTask: () => void;
  hudEditor?: (close: () => void) => ReactNode;
  onHudOpen?: () => void;
  rendering?: (openHud: () => void) => ReactNode; previewKey?:string; cameraPreview?:(seconds:number,split:boolean)=>Promise<{image:string;driver:string}>;
  cameraSettings?:CameraEffectsDocument;
  hudSettings?:RenderEnvironment;
  catalog?:ReactNode; tutorial?:ReactNode;
  treeOpen?: boolean; inspectorOpen?: boolean; onToggleTree?: () => void; onToggleInspector?: () => void;
};

const panelSizeKey = "studio.layout.taskPercent";
const clampSize = (size: number) => Math.max(26, Math.min(68, size));

export function EditorLayout({mapName, panels, mapAction, showMapActions, tree, assets, viewport, inspector, workspaces, inspectorScope, tasks, activeTask, navigation, onShortcut, shaderMaterials, hudEditor, onHudOpen, rendering, cameraPreview, previewKey, cameraSettings, hudSettings, catalog, tutorial, onCloseTask,
  treeOpen = true, inspectorOpen = true, onToggleTree, onToggleInspector}: EditorLayoutProps) {
  const {panel, setPanel, openPanel} = panels;
  const selected = panel ?? activeTask;
  const taskTitle = panel ?? tasks.find(tool=>tool.id===activeTask)?.title;
  const selectedDetached = useDockDetached(selected??"build");
  const treeDetached = useDockDetached("tree"), assetsDetached = useDockDetached("assets"), inspectorDetached = useDockDetached("inspector");
  const [splitOverrides, setSplitOverrides] = useState<Partial<Record<DockId, boolean>>>({});
  const [sideTab,setSideTab]=useState<"Hierarchy"|"Files">("Hierarchy");
  const [inspectorHost,setInspectorHost]=useState<HTMLDivElement|null>(null);
  useEffect(()=>{
    const show=()=>setSideTab("Files");
    window.addEventListener("studio-browse-files",show);
    return ()=>window.removeEventListener("studio-browse-files",show);
  },[]);
  const isSplit = selected ? !!splitOverrides[selected] : true;
  const centralTask = !!selected && !selectedDetached && !isSplit && !["rendering","shaders","hud"].includes(selected);
  useEffect(()=>{if(panel==="hud")onHudOpen?.();},[panel]);
  const [camera,setCamera]=useState<{image:string;driver:string}|null>(null), [previewTime,setPreviewTime]=useState(0);
  const [previewStatus,setPreviewStatus]=useState("");
  const [splitPreview,setSplitPreview]=useState(false);
  const [previewOptions,setPreviewOptions]=useState(false);
  const [compare,setCompare]=useState(false),[divider,setDivider]=useState(50);
  const latest=useRef(0);
  const previewRequested=useRef(false);
  useLayoutEffect(() => {
    setCamera(null);setPreviewStatus("");
    return () => {previewRequested.current=false;latest.current++;};
  }, [activeTask,navigation,previewKey]);
  function openHud(){openPanel("hud");}
  function closeCamera(){previewRequested.current=false;latest.current++;setCamera(null);setPreviewStatus("");}
  function closePanel(){setPanel(undefined);closeCamera();}
  async function preview(){
    if(!cameraPreview)return;
    previewRequested.current=true;
    const id=++latest.current;
    setPreviewStatus("Rendering camera…");
    try {const result=await cameraPreview(previewTime,splitPreview); if(id===latest.current){setCamera(result);setPreviewStatus("");}}
    catch(error){if(id===latest.current){
      previewRequested.current=Boolean(camera);
      setPreviewStatus(error instanceof Error?error.message:String(error));
    }}
  }
  const effectStack = JSON.stringify([cameraSettings, cameraSettings?.view_effects?.left, cameraSettings?.view_effects?.right]
    .map(stack => [stack?.effects ?? [], stack?.after_hud_effects ?? []]));
  const refreshOpenCamera = useEffectEvent(() => {if(previewRequested.current) void preview();});
  useLayoutEffect(() => {refreshOpenCamera();}, [effectStack]);
  const hudLayout = JSON.stringify([hudSettings?.hud, hudSettings?.hud_labels]);
  useEffect(() => {
    if(panel!=="hud" || !previewRequested.current)return;
    const timer=window.setTimeout(()=>refreshOpenCamera(),300);
    return ()=>window.clearTimeout(timer);
  }, [hudLayout,panel]);
  const center = useRef<HTMLDivElement>(null);
  const view = useRef<HTMLDivElement>(null);
  const previousTask = useRef(taskTitle);
  const id = useId();
  const [size, setSize] = useState(() => {
    try {
      const saved = Number(localStorage.getItem(panelSizeKey));
      if (saved > 0 && Number.isFinite(saved)) return clampSize(saved);
    } catch { /* Use the default in a read-only profile. */ }
    return 44;
  });
  useEffect(() => {
    try { localStorage.setItem(panelSizeKey, String(size)); } catch { /* Optional preference. */ }
  }, [size]);
  useLayoutEffect(() => {
    if (previousTask.current && !taskTitle) view.current?.focus({preventScroll:true});
    previousTask.current = taskTitle;
  }, [taskTitle]);
  const previewFields = <>
    <label>Preview time (s) <input type="number" min={0} max={120} step={.1} value={previewTime}
      onChange={e=>{if(Number.isFinite(e.currentTarget.valueAsNumber))setPreviewTime(e.currentTarget.valueAsNumber);}}/></label>
    <label><input type="checkbox" checked={splitPreview} onChange={e=>setSplitPreview(e.target.checked)}/>Split camera preview</label>
  </>;
  const previewButton = <button type="button" className="camera-preview-button" disabled={previewStatus==="Rendering camera…"} onClick={()=>void preview()}>
    <Icon name="visible" size={14}/>{camera?"Refresh camera preview":"Preview camera in viewport"}</button>;

  const assetTools:WorkflowDock[]=[
    ...(catalog?[{id:"game-scenes" as const,title:panelLabels["game-scenes"],content:catalog}]:[]),
    ...(shaderMaterials?[{id:"shaders" as const,title:panelLabels["shaders"],content:shaderMaterials}]:[]),
    ...(hudEditor?[{id:"hud" as const,title:panelLabels["hud"],content:hudEditor(closePanel)}]:[]),
    ...(rendering?[{id:"rendering" as const,title:panelLabels["rendering"],content:rendering(openHud)}]:[])
  ];
  function reset(){void resetDockLayout();resetEditorDocks();setSize(44);}
  useEffect(()=>{
    window.addEventListener("studio-reset-layout",reset);
    return ()=>window.removeEventListener("studio-reset-layout",reset);
  },[]);
  return <MapDrawingProvider location={`${previewKey}/${navigation}/${selected}`}><DockShortcutContext.Provider value={onShortcut}><div className="editor-layout" data-tree={treeOpen} data-inspector={inspectorOpen&&!inspectorDetached} data-task={selected} data-central={centralTask}>
    <div className="editor-dock-controls" role="group" aria-label="Editor docks">
      <button type="button" onClick={onToggleTree} aria-controls={id+"-left"} aria-expanded={treeOpen}><Icon name="layers" size={14}/> Tree &amp; Files</button>
      <button type="button" onClick={onToggleInspector} aria-controls={id+"-right"} aria-expanded={inspectorOpen}><Icon name="settings" size={14}/> Inspector</button>
      <button type="button" onClick={reset}>Reset layout</button>
    </div>
    <div className="editor-left" id={id+"-left"} hidden={!treeOpen} data-tree-out={treeDetached} data-assets-out={assetsDetached}>
      <div className="studio-project-navigation">{workspaces}</div>
      <div className="studio-sidebar-tabs"><PurposeTabs label="Project contents" items={["Hierarchy","Files"] as const} value={sideTab} onChange={setSideTab}/></div>
      <div className="studio-sidebar-content" data-current={sideTab}>
      <FloatingDock id="tree" title={mapName+" tree"}><div className="editor-tree">{tree}</div>
        {catalog && <button type="button" className="editor-catalog-button" onClick={()=>openPanel("game-scenes")}>{panelLabels["game-scenes"]}</button>}
      </FloatingDock>
      {tutorial && <aside className="editor-tutorial">{tutorial}</aside>}
      <FloatingDock id="assets" title="Files & Sprites">{assets}</FloatingDock>
      </div>
    </div>
    <div className="editor-center" ref={center} style={{"--task-size":size+"%"} as CSSProperties}>
      {showMapActions && !centralTask && <div className="map-editing-actions" role="group" aria-label={mapName+" editing"}>
        <button type="button" onClick={mapAction}>{mapName==="Room"?"Rooms":"Screens"}</button>
        {(["rendering","shaders"] as const).map(id=><button type="button" key={id} aria-pressed={panel===id} onClick={()=>openPanel(id)}>{panelLabels[id]}</button>)}
      </div>}
      <div className="editor-viewport" ref={view} tabIndex={-1} hidden={centralTask}>{viewport}
        {camera&&<div className="native-camera-view" data-compare={compare} aria-label="Native camera preview"><header><span>Game camera · {camera.driver}</span>
          <label><input type="checkbox" checked={compare} onChange={e=>setCompare(e.target.checked)}/> Compare with editor</label>
          <button onClick={closeCamera}>Return to editing</button></header>
          <div className="native-camera-frame" style={{"--camera-divider":divider+"%"} as CSSProperties}>
            <img src={camera.image} alt="Rendered game camera" />
            {compare&&<div className="native-camera-divider" aria-hidden="true"/>}
          </div>
          {compare&&<label className="native-camera-comparison">Editor<input type="range" min="0" max="100" value={divider}
            aria-label="Game camera comparison" onChange={e=>setDivider(e.target.valueAsNumber)}/>Game camera</label>}
        </div>}</div>
      <section className="editor-task-stack" data-central={centralTask} hidden={!selected}>
        <div className="editor-splitter" tabIndex={0} role="separator" aria-label="Resize task panel"
          aria-orientation="horizontal" aria-controls={id+"-task"} aria-valuemin={26} aria-valuemax={68}
          aria-valuenow={Math.round(size)} aria-valuetext={Math.round(size)+" percent"}
          onPointerDown={event => {
            if (event.button !== 0) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            event.preventDefault();
          }}
          onPointerMove={event => {
            const bounds = center.current?.getBoundingClientRect();
            if (event.currentTarget.hasPointerCapture(event.pointerId) && bounds?.height)
              setSize(clampSize((bounds.bottom - event.clientY) / bounds.height * 100));
          }}
          onKeyDown={event => {
            if (!["ArrowUp","ArrowDown","Home","End"].includes(event.key)) return;
            event.preventDefault();
            setSize(current => clampSize(event.key === "Home" ? 26 : event.key === "End" ? 68 :
              current + (event.key === "ArrowUp" ? 4 : -4)));
          }}/>
        <InspectorOutlet.Provider value={{scope:panel??inspectorScope,host:inspectorOpen||inspectorDetached?inspectorHost:null}}>
        {[...tasks,...assetTools].map(tool=><TaskDock key={tool.id} tool={tool} active={selected===tool.id}
          close={panel?closePanel:onCloseTask} visual={tool.id==="hud"||tool.id==="shaders"}
          canSplit={tool.id==="gameplay"||tool.id==="playtest"||tool.id==="art"}
          split={!!splitOverrides[tool.id]}
          onToggleSplit={()=>setSplitOverrides(prev=>({...prev, [tool.id]: !prev[tool.id]}))}
          onRestoreHud={onHudOpen}
          previewActions={cameraPreview&&<div className="shader-preview-tools">{previewButton}
            <button type="button" aria-label="Camera preview options" aria-expanded={previewOptions} onClick={()=>setPreviewOptions(!previewOptions)}><Icon name="settings" size={15}/></button></div>}
          previewControls={cameraPreview&&<><div className="shader-camera-options" hidden={!previewOptions}>{previewFields}</div>
            {previewStatus&&<output className="shader-camera-status" aria-live="polite">{previewStatus}</output>}</>}
          renderingControls={cameraPreview&&<div className="render-preview-controls">{previewFields}{previewButton}{previewStatus&&<output>{previewStatus}</output>}</div>}
          />)}</InspectorOutlet.Provider>
      </section>
    </div>
    <div className="editor-right" id={id+"-right"} hidden={!inspectorOpen||inspectorDetached}><FloatingDock id="inspector" title="Inspector">
      <div className="context-inspector-target" ref={setInspectorHost}/><div className="room-selection-inspector">{inspector}</div>
    </FloatingDock></div>
  </div></DockShortcutContext.Provider></MapDrawingProvider>;
}

function TaskDock({tool,active,close,visual,canSplit,split,onToggleSplit,onRestoreHud,previewActions,previewControls,renderingControls}:{
  tool:WorkflowDock;active:boolean;close:()=>void;visual:boolean;canSplit?:boolean;split?:boolean;onToggleSplit?:()=>void;onRestoreHud?:()=>void;
  previewActions:ReactNode;previewControls:ReactNode;renderingControls:ReactNode;
}) {
  const detached=useDockDetached(tool.id);
  const assetTool=["game-scenes","rendering","hud","shaders"].includes(tool.id);
  const visible=active||detached;
  return <FloatingDock id={tool.id} title={tool.title} active={active} className="editor-task-dock"
    onDetachedChange={floating=>{if(floating&&tool.id==="hud")onRestoreHud?.();}}
    actions={<>{visual&&previewActions}{!detached&&canSplit&&onToggleSplit&&<button type="button" className="workspace-split-toggle"
      aria-pressed={split} title={split?"Expand to full workspace":"Split below room"} onClick={onToggleSplit}>
      {split?"Full view":"Split view"}</button>}{!detached&&<button type="button" title={tool.id==="animation"?"Return to map":"Collapse task panel"}
      aria-label={tool.id==="animation"?"Return to map":"Collapse task panel"} onClick={close}>
      {tool.id==="animation"?"Return to map":<Icon name="down" size={14}/>}</button>}</>}>
    <section className="editor-task" aria-label={tool.title+" task"} data-visual-task={visual||undefined} data-hud-task={tool.id==="hud"||undefined}>
      {visual&&previewControls}
      <div className="editor-task-body">{(!assetTool||visible)&&tool.content}{tool.id==="rendering"&&renderingControls}</div>
    </section>
  </FloatingDock>;
}

export function ProjectAssetsDock({files, urls, selected, onSelect, onImport, onPlace, onEdit, disabled}: {
  files: string[]; urls: Record<string,string>; selected: string; onSelect: (file:string) => void;
  onImport: () => void; onPlace: (file:string) => void; onEdit: (file:string) => void; disabled?: boolean;
}) {
  const [filter, setFilter] = useState("");
  const [byFolder, setByFolder] = useState(() => {
    try { return localStorage.getItem("studio.assets.view") === "folders"; }
    catch { return false; }
  });
  const [openFolders, setOpenFolders] = useState(new Set<string>());
  const [closedMatches, setClosedMatches] = useState(new Set<string>());
  const query = filter.trim().toLowerCase();
  const visible = files.filter(file => file.toLowerCase().includes(query));
  const isExpanded = (path: string) => query ? !closedMatches.has(path) : openFolders.has(path);
  const rows: AssetRow[] = byFolder ? folderRows(visible, isExpanded) :
    visible.map(path => ({kind: "file", path, depth: 0}));
  const canAct = !disabled && rows.some(row => row.kind === "file" && row.path === selected);
  function toggleFolder(path: string) {
    const updateFolders = query ? setClosedMatches : setOpenFolders;
    updateFolders(previous => {
      const next = new Set(previous);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }
  function toggleView() {
    setByFolder(!byFolder);
    try { localStorage.setItem("studio.assets.view", byFolder ? "list" : "folders"); }
    catch { /* The view is still available in a read-only profile. */ }
  }
  return <section className="editor-assets" aria-label="Files & Sprites">
    <header><h2>Files &amp; Sprites</h2><button type="button" disabled={disabled} onClick={onImport}>
      <Icon name="upload" size={13}/> Import</button></header>
    <div className="editor-asset-toolbar">
      <label className="editor-assets-search"><Icon name="search" size={13}/><input aria-label="Filter project assets"
        type="search" placeholder="Filter assets" value={filter} onChange={event=>{
          setFilter(event.target.value);
          setClosedMatches(new Set());
        }}/></label>
      <button type="button" className="editor-folder-view" aria-pressed={byFolder} onClick={toggleView}
        title="Group assets by folder"><Icon name="folder" size={13}/>Folders</button>
    </div>
    <div className="editor-asset-files">
      {rows.map(({kind, path: file, depth}) => {
        const name = file.split("/").pop();
        const style = {"--folder-depth": depth} as CSSProperties;
        if (kind === "folder") return <button type="button" key={file} className="editor-folder-row" style={style}
          title={file} aria-label={file} aria-expanded={isExpanded(file)} onClick={()=>toggleFolder(file)}>
          <Icon name="chev" size={11}/><Icon name="folder" size={15}/><span>{name}</span>
        </button>;
        return <button type="button" key={file} style={style} title={file} aria-label={file} aria-pressed={selected===file}
        disabled={disabled} draggable={!disabled} onClick={()=>onSelect(file)} onDoubleClick={()=>onEdit(file)}
        onDragStart={event=>{
          onSelect(file);
          event.dataTransfer.setData(VIEWPORT_ASSET_TYPE,file);
          event.dataTransfer.effectAllowed="copy";
        }}>
          {urls[file] ? <img src={urls[file]} loading="lazy" alt="" draggable={false}/> : <Icon name={file.endsWith(".scene.json")?"map":file.startsWith("tilesets/")?"layers":"rig"} size={16}/>}
        <span>{name}</span>
      </button>;
      })}
      {!visible.length && <p className="quiet">{filter ? "No matching assets." : "Add PNG or SVG files to your project’s art folder."}</p>}
    </div>
    <div className="editor-asset-actions"><button type="button" disabled={!canAct} onClick={()=>onPlace(selected)}>
      <Icon name="place" size={13}/> Place</button><button type="button" disabled={!canAct} onClick={()=>onEdit(selected)}>Edit source</button></div>
  </section>;
}
