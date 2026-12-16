import "./desktopBridge";
import {ProfileRecovery} from "./ProfileRecovery";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {FloatingDock, getPersistedFloatingDocks, focusFloatingDock, listenToDockWindows, useDockDetached, type DockId} from "./FloatingDock";
import { createRoot } from "react-dom/client";
import {initializeViewport} from "./StudioViewport";
import { Icon, Wordmark } from "./Icon";
import { fieldsFor, movementConfig, roomTileHeight } from "./movement";
import { supportsRoomMotion } from "./MovementPanel";
import { Art, artFieldCommands, artPurposeLabels, type ArtworkUse, type ArtPurpose } from "./Art";
import type { AnimationUse } from "./AnimationDeletion";
import { AnimationWorkspace } from "./AnimationWorkspace";
import { AdventureWorkspace } from "./AdventureWorkspace";
import { useProjectArtwork } from "./useProjectArtwork";
import { controllerChanges, initialAnimationLocation, type Controllers } from "./animation";
import {panelLabels, panelCommands, useEditorPanel} from "./editorDestinations";
import { EditorLayout, ProjectAssetsDock, type WorkflowDock } from "./EditorLayout";
import { BuildTutorial } from "./BuildTutorial";
import { getBuildGuide } from "./hollowmereTutorials";
import { ShaderMaterials } from "./ShaderMaterials";
import { HudEditor } from "./HudEditor";
import {SceneCatalog} from "./SceneCatalog";
import {PropertyTimeline} from "./PropertyTimeline";
import {previewSceneBranches} from "./sceneBranches";
import {NavigationRegions} from "./NavigationRegions";
import {RenderEnvironmentPanel} from "./RenderEnvironmentPanel";
import { AppearanceProvider, initializeAppearance, useAppearance } from "./Appearance";
import { ControllerSettingsProvider, useControllerSettings } from "./ControllerSettings";
import { AssetGenerationProgress } from "./ArtGeneration";
import { useStudioBack, initialRuleLocation, type StudioLocation } from "./studioNavigation";
import {readLocation,rememberLocation} from "./editorLocation";
import {useAssistantFocus} from "./useAssistantFocus";
import {RigPanel,type AnimationPreview} from "./RigPanel";
import {loadImage,rigChanges,type Rig,type ArtProfile} from "./data";
import { MapCanvas, type OpenSceneObjectMenu, type ViewportCamera, type ViewportLayers, type ViewportSelection, type ViewportTransform } from "./MapCanvas";
import { canRenameViewportItem, isMechanicItem, mechanicTarget, objectLayer, sameViewportItem, sceneItemDisplayName, setSceneItemDisplayName, viewportOverlays, type MechanicSelection } from "./viewportItems";
import { RoomSize, SceneProperties } from "./SceneProperties";
import {extractSceneBranch,type SceneAsset} from "./sceneBranches";
import {colliderLabel,colliderOwner,editableEntityPose,sceneSlot} from "./roomPhysics";
import {canCopyRoomItem, pasteRoomItems, type RoomCopy} from "./roomClipboard";
import type {ViewportSelectionAccess} from "./ViewportSelectionTools";
import {useSceneClipboard} from "./useSceneClipboard";
import {sceneArtworkRows,reparentArtwork} from "./roomHierarchy";
import { SceneActionDialog } from "./SceneActionDialog";
import {RenameObjectDialog} from "./RenameObjectDialog";
import { nativeMechanics, type NativeMechanic } from "./mechanics";
import {MechanicGraphic,type MechanicArtAccess} from "./MechanicGraphic";
import {assignPresetGraphics,graphicKey,graphicSlots,pruneRemovedGraphics,writeGraphic,type GraphicChoices} from "./mechanicGraphics";
import {removePlacedMechanic, RoomMechanicsInspector} from "./RoomMechanicsInspector";
import { useEditorDocks } from "./useEditorDocks";
import { StatusDetails } from "./StatusDetails";
import { TilePanel, ObjectPanel, ClipsPanel, Settings, AddLayer, Num } from "./Inspectors";
import {
  clone,
  invoke,
  errorText,
  importProjectArtwork,
  importedArtworkMessage,
  recoveryKey,
  transform as worldTransform,
  uid,
  objectKinds, resourceChanges, layerFromTileSet, resolveRoomTileSets,tilePalette, type TileSet,
  type XY,
  type Level,
  type Config,
  type Project,
  type Tool,
  type Starter,
  type FighterRules,
  type ProposalKind,
  type Proposal,
  type ArtRequest,
  type ArtPlacement,
  type Version,
} from "./data";
import { Authoring } from "./Authoring";
import { RulesWorkspace, type RulesHandle } from "./RulesWorkspace";
import { objectReferences, namesUsed, type Problem, type ScenarioResult } from "./ruleData";
import {ProfileField} from "./ArtProfile";
import { ProjectLibrary, StarterBrowser, StarterOptions, type BrowserProject, type StarterMode } from "./StarterBrowser";
import { WorkflowShell, PurposeTabs, WorkspaceNavigation, type Workflow } from "./WorkflowShell";
import { MechanicBindings, type MechanicBindingCatalog, type MechanicBindingsAccess } from "./MechanicBindings";
import {TaskDisclosure,revealAfterNavigation} from "./TaskDisclosure";
import {DraftChecks,useWindowsExport,type CheckRow} from "./DraftChecks";
import { StoryRoom, roomDraft, storyEntities } from "./StoryRoom";
import { RoomDeletion, type RoomDeletionReview, type RoomUse } from "./RoomDeletion";
import {placeStoryItem,renamePathMember,sceneIds, type Placement, type SceneSelection} from "./scenePaths";
import { removeSceneArtwork, sceneryUses } from "./sceneryDeletion";
import { StoryConversations } from "./StoryConversations";
import { StoryInteraction } from "./StoryInteraction";
import { StoryCombat } from "./StoryCombat";
import { StorySequences } from "./StorySequences";
import { StoryPresets } from "./StoryPresets";
import { GameInterfaceWorkspace } from "./GameInterfaceWorkspace";
import { AudioWorkspace } from "./AudioWorkspace";
import { WorldMapGraph } from "./WorldMapGraph";
import { PlaytestHub } from "./PlaytestHub";
import { defaultGameUi, type GameUiChanges, type GameUiDocument, type UiFontPreset } from "./gameUiData";
import {newConversation, type Story, type StoryChanges, type StoryPreset, type StoryRoom as StoryRoomData} from "./storyData";
import type { CombatMoveOrigin, MatchMode, MoveTraining } from "./combatData";
import "./style.css";
import "./classic-workflows.css";
import "./authoring.css";
import "./theme.css";
import "./browser-experience.css";
import "./story.css";
import "./scene-workspace.css";
import "./room-editor-tasks.css";
import "./gameplay-visuals.css";
import "./rules-state-visuals.css";
import "./track-a-visuals.css";
import "./studio-workspace.css";

type State = { doc: Level; config: Config; tileSets?:Record<string,TileSet>; rigs?:Record<string,Rig>; controllers?:Controllers; story?:Story; storyPresets?:StoryPreset[]; gameUi?:GameUiDocument|null };
type HistoryEntry = State | { transaction: string };
type Modal = "new" | "empty" | "level" | "layer" | null;
const roomPurposeLabel = (p:string) => p==="Scene"?"Room":p==="Scene settings"?"Room settings":p==="Tiles"?"Edit tileset":p;
const buildPurposes = ["Scene","Rooms","Scenery","Tiles","Objects"] as const;
const storyBuildPurposes = ["Scene","Rooms","Scene settings","Scenery","Tiles","Objects"] as const;
const defaultViewportLayers:ViewportLayers = {art:true,logic:false,collision:false};
type ScenePick = {item:ViewportSelection; name?:string};
type RoomLocation={route:StudioLocation; pick?:ScenePick|null; camera?:ViewportCamera; panel?:keyof typeof panelLabels};
const playPurposes = ["Run","Scenarios","Live Trace","Issues"] as const;
const animationPurposes = ["Clips & Poses","Controller","Preview"] as const;
const settingsPurposes = ["Project","Movement","Controls","Camera","Campaign","Artwork"] as const;
const rulePurposes = ["Event sheet","State","Event catalog","Templates","Mechanics"] as const;
type Tab = StudioLocation["tab"];
const starterBackdrops: Record<string, string> = {
  "kiln-yard": "kiln-terrace", platform: "harbor", waiting: "waiting-room",
  "service-yard": "service-yard", "signal-workshop": "signal-deck", "signal-catwalks": "service-yard",
};
function roomBackground(room: Level) {
  const sprites = room.world2d.entities.filter(entity => entity.kind === "sprite");
  return sprites.find(entity => entity.name === "room-background") ??
    sprites.find(entity => entity.layer === -20 && entity.name === starterBackdrops[room.id]);
}
function App() {
  const appearance = useAppearance();
  const controllers = useControllerSettings();
  const [adventureProject,setAdventureProject]=useState<Project|null>(null);
  const [project, setProject] = useState<Project | null>(null),
    [state, setState] = useState<State | null>(null),
    [workspace, setMainWorkspace] = useState<StudioLocation["workspace"]>("home"),
    [recent, setRecent] = useState<BrowserProject[] | null>(null);
  const panels=useEditorPanel();
  const [navigation,setNavigation]=useState(0);
  const inspectorOut=useDockDetached("inspector");
  const animationOut=useDockDetached("animation"), previewOut=useDockDetached("animation-preview");
  const artOut=useDockDetached("art"), playOut=useDockDetached("playtest");
  const gameplayOut=useDockDetached("gameplay");
  const [gameplayRulesHost,setGameplayRulesHost]=useState<HTMLDivElement|null>(null);
  const [playtestRulesHost,setPlaytestRulesHost]=useState<HTMLDivElement|null>(null);
  function setWorkspace(next:StudioLocation["workspace"]){
    panels.setPanel(undefined);
    const gameplay=next==="rules"||next==="conversations"||next==="sequences"||next==="combat"||next==="interface"||next==="audio"||next==="worldmap";
    if(gameplay)lastGameplay.current=next;
    if(next==="animation")setAnimationMounted(true);
    if(next==="art")setArtMounted(true);
    const id:DockId|undefined=gameplay?"gameplay":next==="art"||next==="animation"||next==="playtest"?next:undefined;
    if(id&&focusFloatingDock(id)){refreshHistory(n=>n+1);return;}
    setNavigation(n=>n+1);setMainWorkspace(next);
  }
  const openProjectPath=useRef(project?.path);
  openProjectPath.current=project?.path;
  const [starters, setStarters] = useState<Starter[]>([]);
  const [tutorialProject, setTutorialProject] = useState<string>();
  const buildGuide = getBuildGuide(project?.config.tutorialStarter);
  const [showcases, setShowcases] = useState<BrowserProject[]>([]);
  const [artTab, setArtTab] = useState<ArtPurpose>("library");
  const [drawer,setDrawer]=useState<"Browser"|"Inspector">("Inspector");
  const [sceneryAspect, setSceneryAspect] = useState(true);
  function revealTaskField(name:string) {
    revealAfterNavigation(()=>Array.from(document.querySelectorAll<HTMLElement>(
      ":is(.room-editor-task,.scene-inspector,.project-settings-modal) :is(input,select,textarea,button)"
    )).find(el=>{
      if(el.closest("[hidden],[inert]")) return false;
      const label=el.closest("label");
      const caption=label && Array.from(label.childNodes).filter(n=>n.nodeType===Node.TEXT_NODE).map(n=>n.textContent).join("").trim();
      return [caption,el.getAttribute("aria-label"),el.title].includes(name);
    }));
  }
  const [homePurpose,setHomePurpose]=useState<StudioLocation["homePurpose"]>("Open");
  const [buildPurpose,setBuildPurpose]=useState<StudioLocation["buildPurpose"]>("Scene");
  const [viewportPicks,setViewportPicks]=useState<Record<string,ScenePick|null>>({});
  const sceneObjectMenu=useRef<OpenSceneObjectMenu|null>(null);
  const [renameItem,setRenameItem]=useState<ViewportSelection|null>(null);
  const [viewportCameras,setViewportCameras]=useState<Partial<Record<string,ViewportCamera>>>({});
  const [viewportPreferences,setViewportPreferences]=useState<Record<string,ViewportLayers>>({});
  const [viewportTransform,setViewportTransform]=useState<ViewportTransform>("move");
  const [frameRequest,setFrameRequest]=useState(0);
  const [scenePanel,setScenePanel]=useState<"tree"|"inspector"|null>(null);
  const sceneDocks=useEditorDocks();
  const showSceneTree=sceneDocks.compact ? scenePanel==="tree" : sceneDocks.docks.browse;
  const showSceneInspector=sceneDocks.compact ? scenePanel==="inspector" : sceneDocks.docks.inspect;
  function toggleSceneDock(panel:"tree"|"inspector") {
    if (sceneDocks.compact) setScenePanel(previous=>previous===panel?null:panel);
    else sceneDocks.toggle(panel==="tree"?"browse":"inspect");
  }
  function showBuildTutorial(path: string) {
    setTutorialProject(path);
    if (sceneDocks.compact) setScenePanel("tree");
    else if (!sceneDocks.docks.browse) sceneDocks.toggle("browse");
  }
  function showProjectAssets() {
    if(focusFloatingDock("assets"))return;
    if (!showSceneTree) toggleSceneDock("tree");
    window.dispatchEvent(new Event("studio-browse-files"));
    revealAfterNavigation(()=>document.querySelector<HTMLElement>('[aria-label="Filter project assets"]'));
  }
  const [sceneAssetPlacement,setSceneAssetPlacement]=useState<{viewport:string;file:string;actor?:{index:number;name?:string}}|null>(null);
  const [sceneAddOpen,setSceneAddOpen]=useState(false);
  const [sceneEventsHost,setSceneEventsHost]=useState<HTMLDivElement|null>(null);
  const [sceneHighlights,setSceneHighlights]=useState<string[]>([]);
  const [animationPurpose,setAnimationPurpose]=useState<StudioLocation["animationPurpose"]>("Clips & Poses");
  const [settingsPurpose,setSettingsPurpose]=useState<StudioLocation["settingsPurpose"]>("Project");
  const [playPurpose,setPlayPurpose]=useState<StudioLocation["playPurpose"]>("Run");
  const [playTarget,setPlayTarget]=useState("current");
  const [matchPlayMode,setMatchPlayMode]=useState<MatchMode|"preset">("preset");
  const [storyPreset,setStoryPreset]=useState("");
  const [storyPlacement,setStoryPlacement]=useState<Placement|null>(null);
  const [crossingPreview,setCrossingPreview]=useState("");
  const [sceneSelection,setSceneSelection]=useState<SceneSelection>({crossing:"",target:"",pickup:""});
  function selectSceneItem(kind:keyof SceneSelection,id:string) {
    setSceneSelection(old=>({...old,[kind]:id}));
  }
  const [checkRequest,setCheckRequest]=useState(0);
  const [tracePurpose,setTracePurpose]=useState<StudioLocation["tracePurpose"]>("Rules");
  const lastRulePurpose=useRef<typeof rulePurposes[number]>("Event sheet");
  const lastControllerSection=useRef<"Transitions"|"States & inputs"|"AI draft">("Transitions");
  const [rigLibraryOpen,setRigLibraryOpen]=useState(false);
  const clipTab=useRef<"Clips"|"Rigs">("Clips");
  const [ruleLocation, setRuleLocation] = useState(initialRuleLocation);
  const [animationLocation, setAnimationLocation] = useState(initialAnimationLocation);
  const [animationMounted, setAnimationMounted] = useState(false);
  useEffect(()=>{
    if(!project?.path)return;
    let current=true;
    void getPersistedFloatingDocks().then(ids=>{
      if(!current)return;
      if(ids.includes("animation")||ids.includes("animation-preview"))setAnimationMounted(true);
      if(ids.includes("art"))setArtMounted(true);
    }).catch(()=>{});
    return ()=>{current=false;};
  },[project?.path]);
  const rulesView = useRef<RulesHandle>(null);
  const [rulesMounted, setRulesMounted] = useState(false),
    [rulesDirty, setRulesDirty] = useState(false);
  const [ruleSelection, setRuleSelection] = useState<{ object: string; nonce: number }>();
  const [ruleProblem,setRuleProblem]=useState<{problem:Problem;nonce:number}>();
  const [roomDeleteReview, setRoomDeleteReview] = useState<RoomDeletionReview | null>(null);
  const [encounterRequest, setEncounterRequest] = useState<{id: string; nonce: number}>();
  const [fighterRequest, setFighterRequest] = useState<{id: string; nonce: number}>();
  const [sequenceRequest, setSequenceRequest] = useState<{id: string; nonce: number}>();
  const [conversationRequest, setConversationRequest] = useState<{id: string; nonce: number}>();
  const [conversationSelection,setConversationSelection]=useState("");
  const [sequenceSelection,setSequenceSelection]=useState("");
  const [manageRef, setManageRef] = useState<{
    room: string;
    id: string;
    newId: string;
    mode: "rename" | "delete";
  } | null>(null);
  const [artProfile,setArtProfile]=useState<ArtProfile>("pixel-art"),[animationPreview,setAnimationPreview]=useState<AnimationPreview|null>(null);
  const [emptyMovement, setEmptyMovement] = useState<"" | NonNullable<Config["movementFamily"]>>("");
  const [animationView, setAnimationView] = useState<"Artwork" | "In scene">("Artwork");

  const [preset, setPreset] = useState<Starter["id"]>("bellhop");
  const [starterMode, setStarterMode] = useState<StarterMode>("example");
  const [frameHeight,setFrameHeight]=useState(0);
  const newFraming=frameHeight ? {width:frameHeight*16/9,height:frameHeight}:undefined;
  const [firstPlay, setFirstPlay] = useState<{target: string; label: string}>();
  const [fighterRules, setFighterRules] = useState<FighterRules>("platform");
  const [author, setAuthor] = useState<{
    kind: ProposalKind;
    selection: string;
    request: number;
    room?: string;
  } | null>(null);
  const [showAuthor, setShowAuthor] = useState(false);
  useAssistantFocus(showAuthor);
  const [authorPending, setAuthorPending] = useState(false);
  const [textRunning, setTextRunning] = useState(false);
  const [switchRequest, setSwitchRequest] = useState<(() => Promise<void>) | null>(null);
  const stopBatch = useRef<(() => void) | null>(null);
  const activeWork = useRef({ art: false, text: false, waiters: [] as (() => void)[] });
  const [requests, setRequests] = useState<ArtRequest[]>([]);
  const [readyArt,setReadyArt] = useState<{target:string;id:string}|null>(null);
  const [artIntent, setArtIntent] = useState<{
    target: string;
    kind: string;
    nonce: number;
    width?: number;
    height?: number;
    revision?: string;
    grid?: string;
    placement?: ArtPlacement;
  }>();
  const [tool, setTool] = useState<Tool>("pan"),
    [tab, setTab] = useState<Tab>("Rooms"),
    [layer, setLayer] = useState(0),
    [requestedTile, setTile] = useState(1),
    [stampName,setStampName]=useState(""),
    [terrainBrush,setTerrainBrush]=useState(false),
    [kind, setKind] = useState("chime"),
    [selected, setSelected] = useState(""),
    [previewLift, setPreviewLift] = useState(""),
    [sprite, setSprite] = useState(-1),
    [hidden, setHidden] = useState(new Set<number>()),
    [asset, setAsset] = useState("");
  const [modal, setModal] = useState<Modal>(null),
    [name, setName] = useState(""),
    [newSize, setNewSize] = useState([640, 288]),
    [recovery, setRecovery] = useState<State | null>(null),
    [msg, setMessage] = useState(""),
    [busy, setBusy] = useState(""),
    [playing, setPlaying] = useState(false);
  const createTrigger = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (modal || !createTrigger.current) return;
    if (createTrigger.current.isConnected) createTrigger.current.focus({preventScroll:true});
    createTrigger.current = null;
  }, [modal]);
  const [, refreshHistory] = useState(0),
    undo = useRef<HistoryEntry[]>([]),
    redo = useRef<HistoryEntry[]>([]),
    saved = useRef(""),
    live = useRef<State | null>(null),
    busyRef = useRef(false);
  live.current = state;
  const [artMounted, setArtMounted] = useState(false),
    [generating, setGenerating] = useState(false);
  function activity(type: "art" | "text", value: boolean) {
    activeWork.current[type] = value;
    if (type === "art") setGenerating(value);
    else setTextRunning(value);
    if (!activeWork.current.art && !activeWork.current.text)
      activeWork.current.waiters.splice(0).forEach((resolve) => resolve());
  }
  function changeProject(fn: () => Promise<void>) {
    if (authorPending || activeWork.current.art || activeWork.current.text) setSwitchRequest(() => fn);
    else void action("Opening project", fn);
  }
  async function discardAndContinue() {
    const next = switchRequest;
    if (!next) return;
    if (activeWork.current.art || activeWork.current.text) {
      stopBatch.current?.();
      await invoke(activeWork.current.art ? "cancelArt" : "cancelProposal");
      if (activeWork.current.art || activeWork.current.text)
        await new Promise<void>((resolve) => activeWork.current.waiters.push(resolve));
    }
    setSwitchRequest(null);
    setAuthorPending(false);
    setAuthor(null);
    setShowAuthor(false);
    await next();
  }
  useEffect(() => {
    if (workspace === "art") setArtMounted(true);
  }, [workspace]);
  const doc = state?.doc,
    config = state?.config,
    dirty = !!state && JSON.stringify(state) !== saved.current;
  const brushSet=doc?.world2d.entities[layer]?.tileset,brushPalette=tilePalette(brushSet?.tiles??[]);
  const tile=brushPalette.has(requestedTile)?requestedTile:brushSet?.tiles[0]?.id??1;
  const stamp=stampName&&Object.hasOwn(brushSet?.stamps??{},stampName)?stampName:"";
  function chooseStamp(name:string){setStampName(name);if(name)setTool("paint");}
  const refreshHome = () =>
    invoke<{ recent: BrowserProject[]; starters?: Starter[]; showcases?: BrowserProject[] }>("home")
      .then((h) => {
        setRecent(h.recent);
        const recentPaths=new Set(h.recent.map(item=>item.path.replaceAll("\\","/").toLowerCase()));
        setShowcases((h.showcases ?? []).filter(item=>!recentPaths.has(item.path.replaceAll("\\","/").toLowerCase())));
        setStarters(h.starters ?? []);
      })
      .catch((e) => {
        setRecent(previous => previous ?? []);
        setMessage(errorText(e));
      });
  useEffect(() => {
    refreshHome();
    return window.studio?.onStatus?.((s) => {
      setMessage(s);
      if (s.startsWith("Playtest closed") || s.startsWith("Engine exited")) setPlaying(false);
    });
  }, []);
  function notify(s: string) {
    setMessage(s);
  }
  async function action(label: string, fn: () => Promise<void>) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(label);
    try {
      await fn();
    } catch (e) {
      setMessage(errorText(e));
    } finally {
      busyRef.current = false;
      setBusy("");
    }
  }
  function init(p: Project, d = p.document, c = p.config, preserveHistory = false) {
    const s = { doc: d, config: movementConfig(c), rigs:p.rigs??{}, tileSets:p.tileSets??{}, controllers:p.controllers??{}, story:p.story, storyPresets:p.storyPresets, gameUi:p.gameUi??null };
    if(openProjectPath.current!==p.path){panels.setPanel(undefined);setCheckRequest(0);}
    openProjectPath.current=p.path;
    setProject({ ...p, activeLevel: d.id });
    setSceneAssetPlacement(null);
    setRenameItem(null);
    saved.current = JSON.stringify(s);
    setState(s);
    live.current = s;
    if (!preserveHistory) {
      lastGameplay.current="rules";
      setRuleLocation(initialRuleLocation);
      setAnimationLocation(initialAnimationLocation);
      setAnimationMounted(false);
      setArtTab("library");
      setHomePurpose("Open");
      setAnimationPurpose("Clips & Poses");
      setSettingsPurpose("Project");
      setPlayPurpose("Run");
      setFirstPlay(undefined);
      setPlayTarget(p.definition?.matches?"campaign":"current");
      setMatchPlayMode("preset");
      setStoryPreset("");
      setTracePurpose("Rules");
      lastRulePurpose.current="Event sheet";
      lastControllerSection.current="Transitions";
      clipTab.current="Clips";setRigLibraryOpen(false);
      setRulesMounted(false);
      setRulesDirty(false);
      setRuleSelection(undefined);
      setRuleProblem(undefined);
      setRoomDeleteReview(null);
      setScenePanel(null);
      setSceneAddOpen(false);
      setEncounterRequest(undefined);
      setFighterRequest(undefined);
      setSequenceRequest(undefined);
      setConversationRequest(undefined);
      setManageRef(null);
      undo.current = [];
      redo.current = [];
      setAuthor(null);
      setShowAuthor(false);
      setAuthorPending(false);
      setArtIntent(undefined);
      setReadyArt(null);
      setRequests(p.artRequests ?? []);
    } else {
      setRequests(p.artRequests ?? []);
    }
    refreshHistory((n) => n + 1);
    try {
      const data = localStorage.getItem(recoveryKey(p.path, d.id));
      const draft: State | null = data ? JSON.parse(data) : null;
      if (draft) {draft.config = movementConfig(draft.config); draft.rigs??=p.rigs??{}; draft.controllers??=p.controllers??{};}
      setRecovery(draft && JSON.stringify(draft) !== saved.current ? draft : null);
      localStorage.setItem("studio-last:" + p.path, d.id);
    } catch {
      setRecovery(null);
    }
    setLayer(
      Math.max(
        0,
        d.world2d.entities.findIndex((n) => n.kind === "tile_layer"),
      ),
    );
    setTile(1);
    setSelected("");
    setPreviewLift("");
    setSprite(-1);
    setHidden(new Set());
    setBuildPurpose("Scene");
    setStoryPlacement(null);
    setCrossingPreview("");
    setSceneSelection({crossing:"",target:"",pickup:""});
    setTab("Rooms");
    setTool("select");
    setKind(p.definition?.matches||p.config.starter==="empty-2d" ? "solid" : p.definition?.story ? "door" : p.config.starter === "depot" ? "pickup" : "chime");
    setWorkspace("level");
    if (!preserveHistory) setPlaying(false);
    setAsset(p.assets.find((a) => a.endsWith("/courier.png")) ?? p.assets[0] ?? "");
    setMessage("");
  }
  function setNext(s: State) {
    live.current = s;
    setState(s);
    if (project)
      try {
        const key = recoveryKey(project.path, s.doc.id);
        if (JSON.stringify(s) === saved.current) localStorage.removeItem(key);
        else localStorage.setItem(key, JSON.stringify(s));
      } catch {
        setMessage("Recovery storage is full. Save the project to keep this edit.");
      }
  }
  function commit(s: State) {
    const prev = live.current;
    if (!prev) return;
    if(prev.doc!==s.doc) pruneRemovedGraphics(prev.doc,s.doc);
    if (JSON.stringify(prev) === JSON.stringify(s)) return;
    undo.current.push(prev);
    if (undo.current.length > 80) undo.current.shift();
    redo.current = [];
    setNext(s);
    refreshHistory((n) => n + 1);
  }
  function edit(fn: (d: Level) => void, changeRoom?:(room:StoryRoomData)=>void) {
    if (!live.current) return;
    const draft = clone(live.current.doc);
    fn(draft);
    const story=live.current.story;
    commit({ ...live.current, doc: draft, story:changeRoom&&story?roomDraft(story,draft.id,changeRoom):story });
  }
  function shareTileSet(name:string){
    const current=live.current;
    if(!current)return;
    const doc=clone(current.doc),node=doc.world2d.entities[layer];
    if(!node?.tileset)return;
    const file="tilesets/"+name.trim().toLowerCase().replace(/[^a-z0-9_-]+/g,"-").replace(/^-+|-+$/g,"")+".json";
    if(!/^tilesets\/[a-z0-9][a-z0-9_-]{0,59}\.json$/.test(file)){notify("Choose a TileSet name with letters or numbers.");return;}
    if(current.tileSets?.[file]){notify("A TileSet with this name already exists.");return;}
    node.tileset.version=1;node.tileset_source=file;
    node.tileset.tiles.forEach((slot,i)=>{slot.id??=i+1;});
    commit({...current,doc,tileSets:{...current.tileSets,[file]:node.tileset}});
  }
  function editTileSet(index:number,update:(set:TileSet)=>void){
    const current=live.current;
    if(!current)return;
    const doc=clone(current.doc),node=doc.world2d.entities[index],set=node?.tileset;
    if(!set)return;
    update(set);
    const file=node.tileset_source;
    if(!file){commit({...current,doc});return;}
    for(const other of doc.world2d.entities)if(other.tileset_source===file)other.tileset=set;
    commit({...current,doc,tileSets:{...current.tileSets,[file]:set}});
  }
  function updateTile(index:number,id:number,change:Partial<import("./data").Tile>){
    editTileSet(index,set=>{const slot=tilePalette(set.tiles).get(id);if(slot)Object.assign(slot,change);});
  }
  function editStory(edit: (draft:Story) => void) {
    const previous=live.current;
    if(!previous?.story || openProjectPath.current!==project?.path) throw Error("The story project changed.");
    const story=clone(previous.story);
    edit(story);
    commit({...previous,story});
  }
  function applyMechanic(preset: NativeMechanic, values: Record<string, unknown>,graphics:GraphicChoices) {
    if (!live.current || openProjectPath.current!==project?.path) throw Error("The project changed.");
    if(Object.values(graphics).some(file=>file&&!project?.assets.includes(file))) throw Error("Choose artwork from this project.");
    const draft = clone(live.current);
    preset.apply(draft, values);
    assignPresetGraphics(live.current.doc,draft.doc,preset.id,graphics);
    commit(draft);
    if (viewportOverlays(draft.doc,undefined,{art:false,logic:true,collision:false}).length) revealViewportLayer("logic");
    notify(preset.name + " applied.");
  }
  function editStoryRoom(edit: (draft:StoryRoomData) => void) {
    const previous=live.current;
    if(previous?.story) commit({...previous,story:roomDraft(previous.story,previous.doc.id,edit)});
  }
  function editStoryPresets(edit: (draft:StoryPreset[]) => void) {
    const previous=live.current;
    if(!previous?.story) return;
    const storyPresets=clone(previous.storyPresets??[]);
    edit(storyPresets);
    commit({...previous,storyPresets});
  }
  function editGameUi(next: GameUiDocument) {
    const previous = live.current;
    if (!previous || openProjectPath.current !== project?.path) return;
    commit({ ...previous, gameUi: next });
  }
  function uiChanges(base: State, draft: State): GameUiChanges | undefined {
    const before = base.gameUi ?? null;
    const after = draft.gameUi ?? null;
    if (JSON.stringify(before) === JSON.stringify(after)) return undefined;
    return { before, after };
  }
  function onUiFontsUpdated(uiFonts: UiFontPreset[], assetURLs?: Record<string, string>) {
    setProject(previous => previous ? {
      ...previous,
      uiFonts,
      ...(assetURLs ? { assetURLs: { ...previous.assetURLs, ...assetURLs } } : {}),
    } : previous);
  }
  function storyChanges(base:State,draft:State):StoryChanges|undefined {
    if(!base.story || !draft.story) return undefined;
    return {before:base.story,after:draft.story,beforePresets:base.storyPresets??[],presets:draft.storyPresets??[]};
  }
  async function step(back: boolean) {
    if (!live.current) return;
    const from = back ? undo : redo,
      to = back ? redo : undo;
    const s = from.current.at(-1);
    if (!s) return;
    if ("transaction" in s) {
      if (dirty) await save();
      const result = await invoke<{ project: Project; undoId: string }>("undoProposal", {
        id: s.transaction,
        level: live.current.doc.id,
      });
      from.current.pop();
      to.current.push({ transaction: result.undoId });
      init(result.project, result.project.document, result.project.config, true);
      setWorkspace(workspace);
      if (workspace === "art") setAsset(asset);
      setTab(tab); setTool(tool); setBuildPurpose(buildPurpose);
    } else {
      if (s.doc.id !== live.current.doc.id && project) {
        if (dirty) await save();
        const current = await invoke<Level>("readLevel", { level: s.doc.id });
        init({...project,story:live.current.story,storyPresets:live.current.storyPresets,gameUi:live.current.gameUi??undefined}, current, live.current.config, true);
        setWorkspace(workspace);
        setTab(tab); setTool(tool); setBuildPurpose(buildPurpose);
      }
      from.current.pop();
      to.current.push(live.current);
      setNext(s);
    }
    refreshHistory((n) => n + 1);
  }
  async function save() {
    if (!live.current || !project) return;
    if (rulesView.current) await rulesView.current.save();
    const s = live.current;
    if (!s || openProjectPath.current!==project.path || JSON.stringify(s) === saved.current) return;
    const stationary = s.doc.objects.find((o) => o.kind === "lift" && !o.travelX && !o.travelY);
    if (stationary) throw Error("Set Travel X or Travel Y for lift “" + stationary.id + "” before saving.");
    const base:State = JSON.parse(saved.current);
    const result=await invoke<{previousRuleRevision:string;ruleRevision:string}>("saveLevel", { level: s.doc.id, document: s.doc, config: s.config,
      rigChanges:rigChanges(base.rigs,s.rigs),tileSetChanges:resourceChanges(base.tileSets,s.tileSets), controllerChanges:controllerChanges(base.controllers,s.controllers),storyChanges:storyChanges(base,s),uiChanges:uiChanges(base,s) });
    rulesView.current?.roomSaved(result.previousRuleRevision,result.ruleRevision);
    saved.current = JSON.stringify(s);
    if (live.current === s) localStorage.removeItem(recoveryKey(project.path, s.doc.id));
    setProject((p) =>
      p
        ? {
            ...p,
            ruleRevision:result.ruleRevision,
            config: s.config, rigs:s.rigs, tileSets:s.tileSets, controllers:s.controllers, story:s.story, storyPresets:s.storyPresets,
            gameUi: s.gameUi ?? undefined,
            documents: resolveRoomTileSets({ ...p.documents, [s.doc.id]: s.doc },s.tileSets),
            name: s.config.title,
            levels: s.config.levels.map((l) => l.id),
          }
        : p,
    );
    refreshHistory((n) => n + 1);
    setMessage("Project saved.");
  }
  async function open(path?: string, create: false|"starter"|"empty" = false, target?:{room:string;entity:string}) {
    if (dirty || rulesDirty) await save();
    const p = await invoke<Project | null>(
      create ? "newProject" : "openProject",
      create==="empty" ? {mode:"empty",name:name.trim(),artProfile,movementFamily:emptyMovement,framing:newFraming} : create==="starter" ? {preset, name:name.trim(),artProfile,mode:starterMode,framing:newFraming,
        ...(preset === "platformfighter" ? {fighterRules} : {}) } : { path },
    );
    if (p) {
      const launchTutorial = create==="starter" && starterMode === "blank" && getBuildGuide(p.config.tutorialStarter);
      setTutorialProject(launchTutorial ? p.path : undefined);
      if (p.adventure) {
        setProject(null);
        setState(null);
        setModal(null);
        setWorkspace("home");
        setFirstPlay(create ? {target: "campaign", label: starterMode === "example" ? "Play example" : "Play new game"} : undefined);
        setAdventureProject(p);
        refreshHome();
        return;
      }
      const remembered=!create&&!target?readLocation<RoomLocation>(p.path):undefined;
      const location=remembered?.route;
      const last = target?.room ?? location?.room ?? localStorage.getItem("studio-last:" + p.path);
      const d =
        last && last !== p.activeLevel && p.levels.includes(last)
          ? await invoke<Level>("readLevel", { level: last })
          : p.document;
      init(p, d);
      if(location?.project===p.path && location.room===d.id && location.rules && location.animation && location.workspace!=="home"){
        const key=JSON.stringify([p.path,d.id]);
        const pick=remembered?.pick;
        if(pick)setViewportPicks(old=>({...old,[key]:pick}));
        const camera=remembered?.camera;
        if(camera&&camera.z>0&&Number.isFinite(camera.center?.x)&&Number.isFinite(camera.center?.y))setViewportCameras(old=>({...old,[key]:camera}));
        restoreRoute({...location,resumeAuthor:false},false);
        if(remembered?.panel&&Object.hasOwn(panelLabels,remembered.panel))panels.setPanel(remembered.panel);
      }
      if (launchTutorial) showBuildTutorial(p.path);
      setAdventureProject(null);
      if(target){
        const index=d.world2d.entities.findIndex(n=>n.name===target.entity);
        if(index>=0)pickSceneItem({kind:"entity",index},true);
      }
      setModal(null);
      if (create) {
        const solo = p.definition?.matches
          ? Object.entries(p.story?.combat?.matches ?? {}).find(([, match]) => match.mode === "solo") : undefined;
        const target = solo ? "match:" + solo[0] : create==="starter"&&starterMode === "example" || p.definition?.matches ? "campaign" : "current";
        const label = solo ? "Play first match" : create==="starter"&&starterMode === "example" ? "Play example"
          : target === "campaign" ? "Play new game" : "Play starting room";
        setPlayTarget(target);
        setFirstPlay({target, label});
      }
      refreshHome();
    }
  }
  async function switchLevel(id: string) {
    if (!project || !live.current || id === doc?.id) return;
    if (dirty || rulesDirty) await save();
    const d = await invoke<Level>("readLevel", { level: id });
    init(
      { ...project, rigs:live.current.rigs, tileSets:live.current.tileSets, controllers:live.current.controllers, story:live.current.story, storyPresets:live.current.storyPresets, gameUi:live.current.gameUi??undefined,
        documents: { ...project.documents, [live.current.doc.id]: live.current.doc, [id]: d } },
      d,
      live.current!.config,
      true,
    );
    if (workspace==="level") openBuild(buildPurpose);
  }
  async function selectTreeRoom(id:string) {
    await switchLevel(id);
    if (workspace!=="level") {
      setWorkspace(workspace);
      setTab(tab);
      setAsset(asset);
    }
  }
  async function resizeRoom(width:number,height:number) {
    const current=live.current;
    if(!current)return;
    const resized=structuredClone(current.doc);
    const retained:string[]=[];
    for(const layer of resized.world2d.entities){
      if(!layer.tileset || !layer.rows?.length)continue;
      const {tile_width:w,tile_height:h}=layer.tileset;
      const columns=Math.ceil(width/w),rows=Math.ceil(height/h);
      if(layer.rows.length!==Math.ceil(resized.height/h) || !layer.rows.every(row=>row.length===Math.ceil(resized.width/w)))continue;
      if(layer.rows.some((row,y)=>row.some((cell,x)=>cell!==0 && (y>=rows || x>=columns))))
        throw Error("Erase tiles outside the new room size in "+(layer.displayName??layer.name??"the tile layer")+".");
      // Leave very large grids at their authored size instead of allocating millions of empty cells.
      if(columns*rows>Math.max(1048576,layer.rows.length*layer.rows[0].length)){
        retained.push(layer.displayName??layer.name??"tile layer");continue;
      }
      layer.rows=Array.from({length:rows},(_,y)=>Array.from({length:columns},(_,x)=>layer.rows![y]?.[x]??0));
    }
    const outside=resized.objects.find(o=>(width<resized.width && o.x>width) || (height<resized.height && o.y>height));
    if(outside)throw Error("Move "+(outside.displayName??outside.id)+" inside the new room first.");
    Object.assign(resized,{width,height});
    if(width<current.doc.width || height<current.doc.height){
      const payload=checkPayload();
      await invoke("inspectProjectDraft",{...payload,documents:{...payload.documents,[resized.id]:resized}});
      if(live.current!==current)throw Error("The room changed during the resize. Apply the size again.");
    }
    commit({...current,doc:resized});
    if(retained.length)notify("Room resized. Large tile grids kept their original size: "+retained.join(", ")+".");
  }
  async function reviewRoomDelete() {
    const id = live.current?.doc.id;
    if (!id || playing) return;
    if (dirty || rulesDirty) await save();
    const review = await invoke<RoomDeletionReview | null>("inspectRoomDeletion", { room: id });
    if (!review) throw Error("This room is no longer in the project.");
    setRoomDeleteReview(review);
  }
  async function confirmRoomDelete() {
    if (!roomDeleteReview || roomDeleteReview.blockers.length) return;
    const { room, fingerprint } = roomDeleteReview;
    const result = await invoke<
      { missing: true } | { review: RoomDeletionReview } | { project: Project; undoId: string }
    >("deleteRoom", { room, fingerprint });
    if ("review" in result) {
      setRoomDeleteReview(result.review);
      notify("The project changed. Review the room again.");
      return;
    }
    if ("missing" in result) {
      setRoomDeleteReview(null);
      throw Error("This room is no longer in the project. Reopen the project to refresh the room list.");
    }
    undo.current.push({ transaction: result.undoId });
    redo.current = [];
    setRoomDeleteReview(null);
    init(result.project, result.project.document, result.project.config, true);
    openBuild("Rooms");
    notify("Room deleted. You can undo this edit.");
  }
  async function openRoomUse(use: RoomUse) {
    setRoomDeleteReview(null);
    switch (use.kind) {
      case "only":
        break;
      case "start":
        setSettingsPurpose("Campaign");
        setWorkspace("settings");
        break;
      case "door":
        await switchLevel(use.room);
        openBuild("Objects",{kind:"object",id:use.id});
        break;
      case "encounter":
        setEncounterRequest(current => ({ id: use.id, nonce: (current?.nonce ?? 0) + 1 }));
        setWorkspace("combat");
        break;
      case "preset":
        openPlay("Run");
        setStoryPreset(use.id);
        break;
      case "rule":
      case "scenario":
      case "rules-state": {
        routeRule(use.kind === "scenario" ? "Scenarios" : use.kind === "rule" ? "Event sheet" : "State");
        const problem: Problem = { severity: "error", path: use.path, message: use.label,
          ...(use.kind === "rule" ? { ruleId: use.id } : use.kind === "scenario" ? { scenarioId: use.id } : {}) };
        setRuleProblem(current => ({ problem, nonce: (current?.nonce ?? 0) + 1 }));
        break;
      }
    }
  }
  async function newLevel() {
    if (!doc || !config || !project) return;
    if (!name.trim()) throw Error("Enter a room name.");
    await save();
    const c = clone(config),
      d = clone(doc),
      base =
        name
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, "") || "level";
    const id = c.levels.some((l) => l.id === base)
      ? uid(
          base,
          c.levels.map((l) => l.id),
        )
      : base;
    d.id = id;
    d.name = name.trim();
    [d.width, d.height] = newSize;
    if(config.starter==="empty-2d"){
      d.objects=[];
      d.world2d={entities:[],transforms:[]};
      delete d.mechanics;
    } else {
      const topDown = project.definition?.movementFamily === "topdown" || config.starter === "depot";
      const sideview = !!project.definition?.story;
      const playerName = project.definition?.player ?? (topDown ? "player" : "courier");
      const spawn = { x: 48, y: topDown ? 48 : d.height - (sideview ? 56 : 48) };
      d.objects = [
        { id: "spawn", kind: "spawn", ...spawn },
        { id: "arrival", kind: "arrival", x:project.definition?.matches?d.width-48:spawn.x, y:spawn.y },
        ...(topDown
          ? []
          : [
              ...(sideview ? [] : [{ id: "goal", kind: "goal", x: d.width - 48, y: d.height - 32 }]),
              { id: "floor", kind: "solid", x: 0, y: d.height - 32, width: d.width, height: 32 },
            ]),
      ];
      // Reindex newly built layers and the player, preserving the campaign's atlas and clips.
      const keep = d.world2d.entities.filter((n) => n.kind === "tile_layer" || n.name === playerName);
      d.world2d.entities = keep;
      d.world2d.transforms = [];
      for (const n of keep) {
        delete n.scene_index;
        n.transform = d.world2d.transforms.push(n.name === playerName ? { position: spawn } : {}) - 1;
        if (n.tileset)
          n.rows = Array.from({ length: Math.ceil(d.height / n.tileset.tile_height) }, () =>
            Array(Math.ceil(d.width / n.tileset!.tile_width)).fill(0),
          );
      }
      delete (d.world2d as { colliders?: unknown }).colliders;
    }
    c.levels.push({ id, path: "levels/" + id + ".json" });
    await invoke("saveLevel", { level: id, document: d, config: c });
    init(
      {
        ...project,
        config: c,
        document: d,rigs:live.current?.rigs??project.rigs,tileSets:live.current?.tileSets??project.tileSets,controllers:live.current?.controllers??project.controllers,
        story:live.current?.story,storyPresets:live.current?.storyPresets,gameUi:live.current?.gameUi??undefined,
        documents: { ...project.documents, [doc.id]: doc, [id]: d },
        levels: c.levels.map((l) => l.id),
      },
      d,
      c,
      true,
    );
    setModal(null);
  }
  async function play(selection=playTarget, fighterMode?:MatchMode, fighterTraining?:MoveTraining,contactActor?:string) {
    await save();
    const preset=selection.startsWith("preset:")?live.current?.storyPresets?.find(value=>value.id===selection.slice(7)):undefined;
    const battle=selection.startsWith("battle:") ? selection.slice(7) : undefined;
    const fighterMatch=selection.startsWith("match:") ? selection.slice(6) : undefined;
    if (selection.startsWith("preset:") && !preset) {setPlayTarget("current");selection="current";}
    if (battle && !Object.hasOwn(live.current?.story?.combat?.encounters??{},battle)) {
      setPlayTarget("current"); throw Error("Choose an available combat encounter.");
    }
    if (fighterMatch && !Object.hasOwn(live.current?.story?.combat?.matches??{},fighterMatch)) {
      setPlayTarget("campaign"); throw Error("Choose an available match preset.");
    }
    const target=battle||fighterMatch||project?.definition?.matches?undefined:preset?.room??(selection==="current"?doc?.id:selection==="campaign"?undefined:selection.slice(5));
    const r = await invoke<string>("play", {level:target,storyPreset:preset,battle,fighterMatch,fighterMode,fighterTraining,contactActor});
    setPlaying(true);
    setFirstPlay(undefined);
    setMessage(r);

  }
  function trainCombatMove(origin: CombatMoveOrigin) {
    const training = origin.training;
    if (training) void action("Starting move training", async () => {
      await play(origin.match ? "match:" + origin.match : "campaign", "training", training);
      setMessage("Training " + origin.label + " · F4 to practice the move.");
    });
  }
  function snapshot(p: Project) {
    setProject((prev) => (prev ? { ...prev, assetURLs: p.assetURLs, assets: p.assets } : p));
  }
  const mechanicArt:MechanicArtAccess|undefined=project&&doc?{
    project:{...project,config:config??project.config},room:doc.id,
    refresh:next=>{if(openProjectPath.current===next.path) snapshot(next);},
    busy:generating||textRunning,activity:value=>activity("art",value),
  }:undefined;
  const projectPath=project?.path;
  useProjectArtwork(projectPath, setProject, setMessage);
  const bindingStarter=config?.starter;
  const [bindingCatalog,setBindingCatalog]=useState<{path:string; catalog:MechanicBindingCatalog}>();
  useEffect(()=>{
    if(!projectPath||!bindingStarter) return;
    let current=true;
    invoke<MechanicBindingCatalog>("mechanicBindingCatalog",{}).then(catalog=>{
      if(current) setBindingCatalog({path:projectPath,catalog});
    }).catch(error=>{if(current) setMessage(errorText(error));});
    return ()=>{current=false;};
  },[projectPath,bindingStarter]);
  const mechanicInputs:MechanicBindingsAccess={
    catalog:bindingCatalog?.path===projectPath?bindingCatalog?.catalog:undefined,
    current:config?.mechanicBindings??{},
    change:(id,value)=>{
      const current=live.current;
      if(!current) return;
      const next={...current.config};
      const overrides={...next.mechanicBindings};
      if(value) overrides[id]=value;
      else delete overrides[id];
      if(Object.keys(overrides).length) next.mechanicBindings=overrides;
      else delete next.mechanicBindings;
      commit({...current,config:next});
    },
  };
  async function importArtwork() {
    if (!project) return;
    const p = await importProjectArtwork(doc?.id);
    if (p) {
      snapshot(p);
      if (p.imported[0]) setAsset(p.imported[0]);
      setMessage(importedArtworkMessage(p.imported));
    }
  }
  async function importUiAudio() {
    try {
      const result=await invoke<{file:string;sounds:string[];assetURLs?:Project["assetURLs"]}|null>("importUiMusic");
      if(!result || openProjectPath.current!==project?.path) return undefined;
      setProject(previous=>previous?{...previous,storySounds:result.sounds,assetURLs:result.assetURLs??previous.assetURLs}:previous);
      return result.file;
    } catch(error) {setMessage(errorText(error)); return undefined;}
  }
  async function importStoryAudio() {
    try {
      const result=await invoke<{file:string;sounds:string[];assetURLs?:Project["assetURLs"]}|null>("importStorySound");
      if(!result || openProjectPath.current!==project?.path) return undefined;
      setProject(previous=>previous?{...previous,storySounds:result.sounds,assetURLs:result.assetURLs??previous.assetURLs}:previous);
      return result.file;
    } catch (error) {
      notify(errorText(error));
      return undefined;
    }
  }
  function insertSprite(image: string, width: number, height: number, position?:XY) {
    const scale=live.current?.config.artProfile==="hand-painted" ? 1/4 : 1;
    edit((d) => {
      const spawn = d.objects.find((o) => o.kind === "spawn");
      const transform =
        d.world2d.transforms.push({ position: position ?? { x: (spawn?.x ?? 32) + 48, y: spawn?.y ?? 32 } }) - 1;
      d.world2d.entities.push({
        kind: "sprite",
        name: uid(
          "sprite",
          d.world2d.entities.map((a) => a.name ?? ""),
        ),
        transform,
        texture: image,
        size:{x:width*scale,y:height*scale},
        layer: 2,
      });
    });
  }
  function setRoomBackground(image: string) {
    const current = live.current;
    if (!current || !image || roomBackground(current.doc)?.texture === image) return;
    edit((room) => {
      const { entities, transforms } = room.world2d;
      const existing = roomBackground(room);
      if (existing) {
        existing.texture = image;
        return;
      }
      const transform = transforms.push({ position: { x: room.width / 2, y: room.height / 2 } }) - 1;
      entities.push({
        kind: "sprite",
        name: "room-background",
        transform,
        texture: image,
        size: { x: room.width, y: room.height },
        sampling: current.config.artProfile === "pixel-art" ? "nearest" : "linear",
        layer: Math.min(-19, ...entities.map((entity) => entity.layer ?? 0)) - 1,
      });
    });
    setMessage("Room background updated. Press Ctrl+S to save.");
  }
  async function placeArtDraft(draft: Version, placement: ArtPlacement, adopted?: Project) {
    if (!project || openProjectPath.current !== project.path || !config?.levels.some(level => level.id === placement.room))
      throw Error("The original room is unavailable. The artwork is in the project library.");
    if (live.current?.doc.id !== placement.room) await switchLevel(placement.room);
    if (openProjectPath.current !== project.path || live.current?.doc.id !== placement.room)
      throw Error("The original room could not be opened. The artwork is in the project library.");
    if (adopted) snapshot(adopted);
    const { doc: room } = live.current;
    if (placement.kind === "replace-sprite") {
      const matches = room.world2d.entities.filter(entity => entity.kind === "sprite" && entity.name === placement.entity);
      const sprite = matches[0];
      if (matches.length !== 1 || !sprite.texture || ![placement.source, draft.target].includes(sprite.texture) ||
          sprite.region || sprite.clips || sprite.animation_controller) {
        notify("The original sprite changed. The artwork is in the project library.");
        openBuild("Rooms");
        return;
      }
      const index = room.world2d.entities.indexOf(sprite);
      edit(level => { level.world2d.entities[index].texture = draft.target; });
      openScenery(index);
    } else if (placement.kind === "background") {
      setRoomBackground(draft.target);
      openBuild("Rooms");
    } else {
      const index = room.world2d.entities.findIndex(entity => entity.kind === "sprite" && entity.texture === draft.target);
      if (index < 0)
        insertSprite(draft.target, draft.width, draft.height);
      openScenery(index < 0 ? room.world2d.entities.length : index);
    }
    setAsset(draft.target);
    notify("Artwork applied to " + room.name + ". Save the room to keep this edit.");
  }
  async function importRoomBackground() {
    if (!project || !doc) return;
    const result = await invoke<(Project & { imported: string[] }) | null>("importAsset", {
      level: doc.id, background: true,
    });
    if (!result || openProjectPath.current !== project.path) return;
    snapshot(result);
    if (live.current?.doc.id === doc.id) setRoomBackground(result.imported[0]);
  }
  function remove(id=selected) {
    if (busyRef.current || playing) return;
    const o = doc?.objects.find((o) => o.id === id);
    if (!o || o.kind === "spawn" || o.kind === "goal") return;
    if (project && doc && objectUses(doc.id, o.id).length) {
      setManageRef({ room: doc.id, id: o.id, newId: o.id, mode: "delete" });
      return;
    }
    edit((d) => {
      d.objects = d.objects.filter((o) => o.id !== id);
    },state?.story?.rooms[doc!.id]?.depth?.objects?.[id]?room=>renamePathMember(room,"objects",id):undefined);
    setSelected("");
    if (sceneEditor && selectedPlacement?.id === id) pickSceneItem(null, true);
  }
  function removeMechanic(item: MechanicSelection) {
    if (!doc || live.current?.doc !== doc || busyRef.current || playing || !mechanicTarget(doc, item)) return;
    if (objectUses(doc.id, item.id).length) {
      setManageRef({room:doc.id, id:item.id, newId:item.id, mode:"delete"});
      return;
    }
    edit(draft => removePlacedMechanic(draft, item));
    if (sameViewportItem(viewportPick, item)) pickSceneItem(null, true);
    notify("Mechanic removed. Use Undo to restore it.");
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const saveKey=(e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="s";
      if(document.querySelector(saveKey?'[data-studio-overlay]:not([data-studio-overlay="settings"])':"[data-studio-overlay]"))return;
      const target=e.target as HTMLElement|null;
      const dock=target?.closest?.<HTMLElement>("[data-floating-dock]")?.dataset.floatingDock;
      const child=target?.ownerDocument?.defaultView!==window;
      if(child&&(e.ctrlKey||e.metaKey)&&["s","z","y"].includes(e.key.toLowerCase()))return;
      const sceneKeyboard=dock ? ["tree","inspector"].includes(dock) : sceneEditor||!!target?.closest?.(".scene-viewport");
      if(child&&!sceneKeyboard)return;
      const typing =
        target && (target.matches?.("input,textarea,select") || target.isContentEditable);
      if (saveKey && state) {
        e.preventDefault();
        if (e.target instanceof HTMLInputElement&&(workspace === "animation"||e.target.hasAttribute("data-commit-on-save")))e.target.blur();
        void action("Saving", save);
        return;
      }
      if (e.target instanceof Element && e.target.closest("[data-hud-task]")) {
        if (!typing && (e.ctrlKey || e.metaKey) && ["z","y"].includes(e.key.toLowerCase())) {
          e.preventDefault();
          void action("Updating HUD history", () => step(e.key.toLowerCase() === "z" && !e.shiftKey));
        }
        return;
      }
      if (
        (workspace === "rules" || ruleTestVisible) && !sceneKeyboard &&
        !showAuthor &&
        !typing &&
        !manageRef &&
        (e.ctrlKey || e.metaKey) &&
        ["z", "y"].includes(e.key.toLowerCase())
      ) {
        e.preventDefault();
        void action("Updating rule history", async () => {
          await rulesView.current?.step(e.key.toLowerCase() === "z" && !e.shiftKey);
        });
        return;
      }
      if (e.key==="Escape" && !typing && !dismiss && !modal && !recovery && !showAuthor && !home && sceneKeyboard) {
        if (document.querySelector(":popover-open")) return;
        if (storyPlacement) setStoryPlacement(null);
        else if (scenePanel) setScenePanel(null);
        else if (tool!=="select" && tool!=="pan") chooseTool("select");
        else pickSceneItem(null);
        e.preventDefault();
        return;
      }
      if (typing || modal || recovery || showAuthor || home || !state || (!sceneKeyboard && workspace==="rules")) return;
      if (e.ctrlKey || e.metaKey) {
        if (sceneKeyboard && e.key.toLowerCase()==="d" && canDuplicateScene) {
          e.preventDefault();duplicateSceneItem();return;
        }
        if (["z", "y"].includes(e.key.toLowerCase())) {
          e.preventDefault();
          void action("Updating history", () => (sceneKeyboard?sceneHistory:step)(e.key.toLowerCase() === "z" && !e.shiftKey));
        }
        return;
      }
      if ((dock && !sceneKeyboard && dock!=="build") || (!sceneKeyboard && workspace !== "level") || (e.target instanceof Element && e.target.closest('[role="tablist"]'))) return;
      if (sceneKeyboard && e.key === "F2" && !e.repeat && !e.altKey && !e.shiftKey && !dismiss && viewportPick && viewportPick.kind!=="camera") {
        e.preventDefault();
        beginSceneRename(viewportPick);
        return;
      }
      if (e.key === "Delete") {
        if (e.repeat || e.altKey || e.shiftKey || dismiss || busyRef.current || playing || storyPlacement) return;
        e.preventDefault();
        if (sceneKeyboard) {
          if (viewportPick?.kind === "object") remove(viewportPick.id);
          else if (viewportPick?.kind === "entity") removeScenery(viewportPick.index);
          else if (isMechanicItem(viewportPick)) removeMechanic(viewportPick);
        } else if (tab === "Tiles") removeScenery(layer);
        else if (buildPurpose === "Scenery") removeScenery(sprite);
        else if (tab === "Objects") remove();
        return;
      }
      const t: Record<string, Tool> = {
        v: "select",
        b: "paint",
        e: "erase",
        g: "fill",
        r: "rectangle",
        h: "pan",
        o: "place",
      };
      if (t[e.key]) (sceneKeyboard?setSceneTool:chooseTool)(t[e.key]);
      const activeObject=sceneKeyboard ? selectedPlacement?.id : selected;
      if (activeObject && e.key.startsWith("Arrow")) {
        e.preventDefault();
        const dx = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0,
          dy = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
        edit((d) => {
          const o = d.objects.find((o) => o.id === activeObject);
          if (o) {
            o.x += dx * (e.shiftKey ? 8 : 1);
            o.y += dy * (e.shiftKey ? 8 : 1);
          }
        });
      }
    };
    return listenToDockWindows(win=>{
      win.addEventListener("keydown",key);
      return ()=>win.removeEventListener("keydown",key);
    });
  });
  function setSceneTool(next:Tool) {
    setSceneAssetPlacement(null);
    setTool(next);
  }
  function chooseTool(t: Tool) {
    setTool(t);
    if (t!=="pan") setDrawer("Inspector");
    if (sceneEditor) {setSceneAssetPlacement(null);return;}
    if (t === "place" || t === "select") {setTab("Objects"); setBuildPurpose("Objects");}
    else if (t !== "pan") {setTab("Tiles"); setBuildPurpose("Tiles");}
  }
  function openEmptyProject(){
    setFrameHeight(0);
    createTrigger.current=document.activeElement as HTMLElement|null;
    setName("My 2D Game");
    setEmptyMovement("");
    setArtProfile("pixel-art");
    setModal("empty");
  }
  function openModal(m: Exclude<Modal,"empty">, starter: Starter["id"] = "bellhop", mode: StarterMode = "example") {
    setFrameHeight(0);
    if (m === "new" || m === "level") createTrigger.current = document.activeElement as HTMLElement | null;
    setPreset(starter);
    setStarterMode(mode);
    setFighterRules("platform");
    const definition=starters.find(item=>item.id===starter);
    if (m==="new") setArtProfile(definition?.defaultProfile??"pixel-art");
    setName(m==="new" ? definition?.defaultName??"My Platformer" : m==="level" ? "New room" : "");
    setModal(m);
  }
  function changeStarter(id:Starter["id"]) {
    const before=starters.find(item=>item.id===preset);
    const defaults = before?.fighterRules?.find(item => item.id === fighterRules) ?? before;
    const next=starters.find(item=>item.id===id);
    if (next && name===defaults?.defaultName) setName(next.defaultName);
    if (next && artProfile===defaults?.defaultProfile) setArtProfile(next.defaultProfile);
    setPreset(id);
    if (id !== preset) {
      setFighterRules("platform");
      if (next?.tutorial) setStarterMode("blank");
    }
  }
  const starterDefinition = starters.find(item => item.id === preset);
  const ruleOptions = starterDefinition?.fighterRules;
  const exampleName = ruleOptions?.find(item => item.id === fighterRules)?.exampleName ?? starterDefinition?.exampleName;
  function changeFighterRules(id: FighterRules) {
    const before = ruleOptions?.find(item => item.id === fighterRules);
    const next = ruleOptions?.find(item => item.id === id);
    if (!next) return;
    if (name === before?.defaultName) setName(next.defaultName);
    if (artProfile === before?.defaultProfile) setArtProfile(next.defaultProfile);
    setFighterRules(id);
  }
  function ask(kind: ProposalKind, selection = "") {
    if (authorPending && (kind === "idea") !== (author?.kind === "idea")) {
      setSwitchRequest(() => async () => {
        setAuthor({ kind, selection, request: Date.now(), room: doc?.id });
        setShowAuthor(true);
      });
      return;
    }
    if (
      !author ||
      (!authorPending &&
        (author.kind !== kind ||
          author.selection !== selection ||
          (kind !== "idea" && author.room !== doc?.id)))
    ) {
      setAuthor({ kind, selection, request: Date.now(), room: doc?.id });
    }
    setShowAuthor(true);
  }
  function openArtworkUse(use:ArtworkUse) {
    if (use.kind === "room" && use.room && use.entity !== undefined) {
      const {room,entity} = use;
      void action("Opening artwork placement", async () => {
        await switchLevel(room);
        if (live.current?.doc.id !== room) return;
        const node = live.current.doc.world2d.entities[entity];
        if (node?.kind === "tile_layer") {openBuild("Tiles",{kind:"entity",index:entity});}
        else if (node) openEntityAnimation(entity);
      });
    } else if (use.kind === "mechanic" && use.room && use.id) {
      const {room,id}=use;
      void action("Opening mechanic artwork",async()=>{
        if(id.startsWith("@")) {
          if(live.current?.doc.id!==room) await switchLevel(room);
          routeRule("Mechanics");
        } else await showSceneTarget(room,id);
      });
    } else if (use.kind === "rig" && use.file) {
      const binding = Object.values({...project?.documents,[doc?.id ?? ""]:doc}).flatMap(room =>
        room ? room.world2d.entities.flatMap((node,index)=>node.rig===use.file?[{room:room.id,index}]:[]) : [])[0];
      void action("Opening rig artwork", async () => {
        if (binding) await switchLevel(binding.room);
        if(binding)openEntityAnimation(binding.index);else openClips("Rigs");
      });
    } else if (use.kind === "project") {
      setSettingsPurpose("Artwork");
      setWorkspace("settings");
    } else if (use.kind === "story") openBuild("Scene");
    else if (use.kind === "rules") openRules();
    else if (use.kind === "scenarios") openPlay("Scenarios");
  }
  function openAnimationUse(use:AnimationUse) {
    if ((use.kind==="actor" || use.kind==="controller") && use.room !== undefined && use.index !== undefined) {
      const {room,index} = use;
      void action("Opening animation use",async()=>{
        await switchLevel(room);
        const node=live.current?.doc.id===room ? live.current.doc.world2d.entities[index] : undefined;
        if (!node) return;
        if(use.kind==="controller"){
          openAnimation("Controller");setAnimationLocation({section:"States & inputs",actor:node.name??"Actor "+(index+1)});
        }else openEntityAnimation(index);
        setSprite(index);
      });
    }else if(use.kind==="rule"&&use.id) openRuleReference(use.id);
    else if(use.kind==="scenario"){openPlay("Scenarios");setRuleLocation(old=>({...old,scenario:use.id??""}));}
    else if(use.kind==="sequence"&&use.id){setSequenceRequest({id:use.id,nonce:Date.now()});setWorkspace("sequences");}
    else if(use.kind==="combat") setWorkspace("combat");
  }
  function artwork(target: string, kind: string, revision?: string, placement?: ArtPlacement) {
    const existing = Object.values(project?.assetURLs ?? {}).length && project?.assetURLs[target];
    const nonce = Date.now();
    setAsset(target);
    const tileSource = doc?.world2d.entities.find((n) => n.tileset?.texture === target)?.tileset;
    const spriteSource = doc?.world2d.entities.find((n) => n.texture === target);
    const frame = spriteSource?.region ?? Object.values(spriteSource?.clips ?? {})[0]?.frames[0]?.region;
    const grid = tileSource
      ? (tileSource.tiles[0]?.region.width??tileSource.tile_width) + " × " + (tileSource.tiles[0]?.region.height??tileSource.tile_height) + " px tiles, row-major order"
      : frame
        ? frame.width + " × " + frame.height + " px frames, preserve the current atlas positions"
        : "";
    const roomScale = doc && placement?.kind === "background" ? Math.min(1, 8192 / Math.max(doc.width, doc.height)) : undefined;
    setArtIntent({
      target,
      kind: tileSource ? "tileset" : spriteSource?.clips ? "sprite sheet" : kind,
      revision,
      nonce,
      grid,
      placement,
      ...(doc && roomScale ? {width: Math.max(1, Math.round(doc.width * roomScale)),
        height: Math.max(1, Math.round(doc.height * roomScale))} : {}),
    });
    setArtTab(revision ? "history" : "generate");
    setWorkspace("art");
    if (existing && !revision) {
      const img = new Image();
      img.onload = () =>
        setArtIntent((previous) =>
          previous?.nonce === nonce
            ? { ...previous, width: img.naturalWidth, height: img.naturalHeight }
            : previous,
        );
      img.src = existing;
    }
  }
  function generatePlacedArtwork(placement: ArtPlacement) {
    if (!project) return;
    const kind = placement.kind === "background" ? "background" : "sprite";
    const stem = placement.kind === "replace-sprite" ? "replacement-sprite" : kind;
    const target = uid("art/new-" + stem, project.assets.map(file => file.replace(/\.(png|svg)$/i, ""))) +
      (config?.artProfile === "vector" ? ".svg" : ".png");
    artwork(target, kind, undefined, placement);
  }
  async function acceptProposal(p: Proposal, reviewHash?: string, acknowledgeExpectations = false) {
    if (dirty || rulesDirty) await save();
    if (p.kind === "idea") {
      const created = await invoke<Project | null>("createIdea", { id: p.id, name: p.config.title });
      if (created) {
        init(created);
        if (created.artRequests?.length) notify("Project created. Artwork requests are ready in Art → Batch Art Queue.");
        refreshHome();
      }
      return;
    }
    const result = await invoke<
      { stale: true; proposal: Proposal } | { stale: false; project: Project; undoId: string }
    >("applyProposal", { id: p.id, level: live.current?.doc.id, reviewHash, acknowledgeExpectations });
    if (result.stale) return result.proposal;
    undo.current.push({ transaction: result.undoId });
    redo.current = [];
    init(result.project, result.project.document, result.project.config, true);
    if (p.kind === "rules") routeRule(lastRulePurpose.current);
    setAuthor(null);
    setShowAuthor(false);
    setAuthorPending(false);
    notify(p.artRequests?.length ? "Proposal applied. Artwork requests are ready in Art → Batch Art Queue." : "Proposal applied.");
  }
  function acceptRuleSave(next: Project, undoId: string) {
    if (undoId) {
      undo.current.push({ transaction: undoId });
      redo.current = [];
    }
    const active = live.current;
    if (active) {
      const synced = {
        doc: active.doc,
        config: {
          ...next.config,
          ...active.config,
          ...(next.config.rules ? { rules: next.config.rules } : {}),
        },rigs:active.rigs,tileSets:active.tileSets,controllers:active.controllers,story:active.story,storyPresets:active.storyPresets,
      };
      if (JSON.stringify(next.documents?.[active.doc.id]) === JSON.stringify(active.doc)) {
        saved.current = JSON.stringify({ doc: active.doc, config: movementConfig(next.config),rigs:next.rigs??{},tileSets:next.tileSets??{},controllers:next.controllers??{},
          story:next.story,storyPresets:next.storyPresets });
        if (JSON.stringify(synced) === saved.current)
          localStorage.removeItem(recoveryKey(next.path, active.doc.id));
      }
      live.current = synced;
      setState(synced);
    }
    setProject((p) => (p ? { ...next, activeLevel: live.current?.doc.id ?? next.activeLevel } : next));
    refreshHistory((n) => n + 1);
  }
  function referencesObject(room: string, id: string) {
    const docs = { ...project?.documents, ...(doc ? { [doc.id]: doc } : {}) };
    return (
      objectReferences([project?.rules, project?.scenarios], docs).includes(room + "/" + id) ||
      Object.values(docs).some((d) =>
        d.objects.some((o) => o.kind === "door" && o.targetLevel === room && o.targetArrival === id),
      )
    );
  }
  function objectUses(room: string, id: string): RoomUse[] {
    const reference = room + "/" + id;
    const uses: RoomUse[] = [];
    const docs = { ...project?.documents, ...(doc ? { [doc.id]: doc } : {}) };
    const draft = rulesView.current?.currentDraft();
    const rules = draft?.rules ?? project?.rules;
    for (const document of Object.values(docs)) {
      for (const door of document.objects) {
        if (door.kind === "door" && door.targetLevel === room && door.targetArrival === id)
          uses.push({kind: "door", room: document.id, id: door.id, label: document.name + " · Door " + door.id});
      }
    }
    for (const [i, rule] of (rules?.rules ?? []).entries()) {
      if (namesUsed(rule).includes(reference))
        uses.push({kind: "rule", id: rule.id, path: "rules[" + i + "]", label: "Rule · " + (rule.name || rule.id)});
    }
    for (const [i, scenario] of (draft?.scenarios ?? project?.scenarios ?? []).entries()) {
      if (namesUsed(scenario).includes(reference))
        uses.push({kind: "scenario", id: scenario.id, path: "scenarios[" + i + "]", label: "Scenario · " + (scenario.name || scenario.id)});
    }
    if (namesUsed(rules?.initial).includes(reference))
      uses.push({kind: "rules-state", path: "initial", label: "Rule starting state"});
    for (const preset of state?.storyPresets ?? []) {
      if (preset.room === room && preset.arrival === id)
        uses.push({kind: "preset", id: preset.id, label: "Playtest preset · " + (preset.name || preset.id)});
    }
    for (const [key, encounter] of Object.entries(state?.story?.combat?.encounters ?? {})) {
      if (encounter.room === room && (encounter.playerSpawn === id || encounter.rivalSpawn === id))
        uses.push({kind: "encounter", id: key, label: "Encounter · " + (encounter.name || key)});
    }
    return uses;
  }
  function openRules(ref?: string) {
    void action("Opening rules", async () => {
      if (ref) setRuleSelection({ object: ref, nonce: Date.now() });
      routeRule(ref ? "Event sheet" : lastRulePurpose.current);
    });
  }
  function openBuild(purpose: StudioLocation["buildPurpose"], target?:ViewportSelection) {
    if (purpose==="Assets") {openAssetQueue();return;}
    if(purpose!=="Scene"){
      const level=live.current?.doc;
      if(level){
        let item=target??null;
        if(!item && purpose==="Objects"){
          const object=level.objects.find(o=>o.id===selected)??level.objects[0];
          if(object)item={kind:"object",id:object.id};
        } else if(!item && (purpose==="Tiles" || purpose==="Scenery")){
          const kind=purpose==="Tiles"?"tile_layer":"sprite", current=purpose==="Tiles"?layer:sprite;
          const index=level.world2d.entities[current]?.kind===kind?current:level.world2d.entities.findIndex(n=>n.kind===kind);
          if(index>=0)item={kind:"entity",index};
        }
        pickSceneItem(item,true);
      }
      if(!focusFloatingDock("inspector")){
        if(sceneDocks.compact)setScenePanel("inspector");
        else if(!showSceneInspector)sceneDocks.toggle("inspect");
      }
    }
    setBuildPurpose(purpose);
    setDrawer("Inspector");
    setTab(purpose==="Scene"||purpose==="Scene settings"?"Rooms":purpose==="Scenery"?"Clips":purpose);
    setStoryPlacement(null);
    setCrossingPreview("");
    setTool("select");
    setWorkspace("level");
  }
  function openScenery(index: number) {
    openBuild("Scenery",{kind:"entity",index});
  }
  function openClips(target=clipTab.current) {
    const entities=live.current?.doc.world2d.entities??[];
    if(target===clipTab.current&&!animationLocation.actor){
      const selected=entities[sprite];
      const defaultActor=entities.find(n=>n.name===(project?.definition?.player??"player"))??
        entities.find(n=>n.kind==="rig"||Object.keys(n.clips??{}).length>0);
      const current=selected?.kind==="sprite"||selected?.kind==="rig"?selected:defaultActor;
      if(current)setAnimationLocation(old=>old.actor?old:{...old,actor:current.name??"Actor "+(entities.indexOf(current)+1)});
    }
    if(target!==clipTab.current){
      const index=entities.findIndex(n=>n.kind===(target==="Rigs"?"rig":"sprite"));
      if(index>=0){
        const node=entities[index];setSprite(index);
        setAnimationLocation(old=>({...old,actor:node.name??"Actor "+(index+1),clip:node.initial_clip,frame:undefined}));
      }
    }
    setRigLibraryOpen(target==="Rigs"&&!entities.some(n=>n.kind==="rig"));
    clipTab.current=target;
    setDrawer("Inspector");

    setAnimationPurpose("Clips & Poses");
    setWorkspace("animation");
  }
  function openEntityAnimation(index: number) {
    const node = live.current?.doc.world2d.entities[index];
    if (node?.kind !== "sprite" && node?.kind !== "rig") return;
    const rig = node.kind === "rig";
    clipTab.current=rig?"Rigs":"Clips";setRigLibraryOpen(false);setSprite(index);
    setAnimationView("Artwork");
    setAnimationLocation({actor: node.name ?? "Actor " + (index + 1), section: lastControllerSection.current, clip: node.initial_clip});
    openClips(rig ? "Rigs" : "Clips");
    revealAfterNavigation(() => {
      const library=document.querySelector('[data-floating-dock="animation"] .clip-library-pane');
      return library?.querySelector<HTMLElement>('.clip-library-list button[aria-pressed="true"],input[aria-label="New clip name"],input[aria-label="New rig clip name"]');
    });
  }
  function rememberClip(clip:string,index:number){
    const actor=live.current?.doc.world2d.entities[index]?.name??"Actor "+(index+1);
    setSprite(index);setAnimationLocation(old=>({...old,clip,frame:undefined,actor}));
  }
  function openAnimation(purpose: StudioLocation["animationPurpose"]) {
    if (purpose==="Clips & Poses") {openClips(); return;}
    setAnimationMounted(true);
    setAnimationPurpose(purpose);
    setAnimationLocation(old=>({...old,section:purpose==="Preview"?"Preview":lastControllerSection.current}));
    setWorkspace("animation");
  }
  function routeRule(section: typeof ruleLocation.section) {
    setRulesMounted(true);
    if (section==="Scenarios" || section==="Debugger") {
      setPlayPurpose(section==="Scenarios"?"Scenarios":"Live Trace");
      if(section==="Debugger") setTracePurpose("Rules");
      setWorkspace("playtest");
    } else {
      setRuleLocation(old=>({...old,section,issuesOpen:false}));
      lastRulePurpose.current=section;
      setWorkspace("rules");
    }
  }
  function openRuleReference(id: string) {
    routeRule("Event sheet");
    setRuleLocation(old => ({
      ...old, selected: id, refObject: "", clause: "Rule inspector", dependency: false,
    }));
  }
  function openSequenceReference(id: string) {
    setSequenceRequest(previous => ({id, nonce: (previous?.nonce ?? 0) + 1}));
    setWorkspace("sequences");
  }
  function openConversationReference(id:string) {
    setConversationRequest(previous=>({id,nonce:(previous?.nonce??0)+1}));
    setWorkspace("conversations");
  }
  function openEncounterReference(id:string) {
    setEncounterRequest(previous=>({id,nonce:(previous?.nonce??0)+1}));
    setWorkspace("combat");
  }
  function openInteractionReference(room: string, id: string) {
    void action("Opening interaction reference", async () => {
      if (live.current?.doc.id !== room) await switchLevel(room);
      openBuild("Scene");
      pickSceneItem({kind:"interaction",id},true);
      if(!focusFloatingDock("inspector") && !showSceneInspector) toggleSceneDock("inspector");
    });
  }
  function openPlay(purpose:StudioLocation["playPurpose"], trace=tracePurpose) {
    setPlayPurpose(purpose);
    setWorkspace("playtest");
    if (purpose==="Scenarios") routeRule("Scenarios");
    if (purpose==="Issues") {
      setRulesMounted(true);
    }
    if (purpose==="Live Trace") {
      setTracePurpose(trace);
      if(trace==="Rules") routeRule("Debugger");
      else {
        setAnimationMounted(true);

      }
    }
  }
  function navigate(view:"home") {
    setHomePurpose("Open");
    setWorkspace(view);
    void refreshHome();
  }
  async function refactorObject() {
    if (!manageRef || !project || manageRef.mode !== "rename") return;
    await save();
    const { room, id, newId } = manageRef;
    const current = await invoke<{ revision: string }>("rulesWorkspace");
    const result = await invoke<{ project: Project; undoId: string }>("retargetRuleObject", {
      room,
      id,
      level: doc?.id,
      revision: current.revision,
      newId,
    });
    undo.current.push({ transaction: result.undoId });
    redo.current = [];
    init(result.project, result.project.document, result.project.config, true);
    if (workspace === "rules") {
      setWorkspace("rules");
      setRuleSelection({ object: room + "/" + newId, nonce: Date.now() });
    } else {
      openBuild("Objects",{kind:"object",id:newId});
    }
    setManageRef(null);
    notify("Object and references renamed.");
  }
  const clipEditor=workspace==="animation" && animationPurpose==="Clips & Poses";

  const ruleTestVisible=workspace==="playtest" && (playPurpose==="Scenarios" || playPurpose==="Issues" || (playPurpose==="Live Trace" && tracePurpose==="Rules"));
  const animationTraceVisible=workspace==="playtest" && playPurpose==="Live Trace" && tracePurpose==="Animation";
  const sceneEditor=workspace==="level";
  const storyScene=sceneEditor && !!state?.story;
  const backgroundNode = doc ? roomBackground(doc) : undefined;
  const background = backgroundNode?.texture;
  const viewportKey=JSON.stringify([project?.path,doc?.id]);
  const placingSceneAsset=sceneEditor && sceneAssetPlacement?.viewport===viewportKey ? sceneAssetPlacement : null;
  useEffect(()=>{
    if (sceneAssetPlacement && !placingSceneAsset) setSceneAssetPlacement(null);
  },[sceneAssetPlacement,placingSceneAsset]);
  const layerKey="studio.scene.layers:"+(project?.path??"");
  const viewportLayers=viewportPreferences[layerKey]??defaultViewportLayers;
  const roomPick=viewportPicks[viewportKey];
  const picked=roomPick?.item;
  const placedNode=picked?.kind==="entity" && doc ? (roomPick?.name
    ? doc.world2d.entities.findIndex(node=>node.name===roomPick?.name) : picked.index) : -1;
  const viewportPick:ViewportSelection|null=picked?.kind==="entity"
    ? placedNode>=0 && doc?.world2d.entities[placedNode] ? {kind:"entity",index:placedNode} : null
    : picked?.kind==="collider" && !doc?.world2d.colliders?.[picked.index] ? null
    : picked?.kind==="render-light" && !doc?.world2d.rendering?.lights?.[picked.index] ? null
    : picked?.kind==="object" && !doc?.objects.some(object=>object.id===picked.id) ? null
    : isMechanicItem(picked) && (!doc || !mechanicTarget(doc,picked)) ? null : picked??null;
  const selectedPlacement=viewportPick?.kind==="object" ? doc?.objects.find(o=>o.id===viewportPick.id) : undefined;
  const selectedVisual=viewportPick?.kind==="entity" ? doc?.world2d.entities[viewportPick.index] : undefined;
  function sceneItemName(item:ViewportSelection):string {
    if (!doc) return "";
    const name=sceneItemDisplayName(doc,item,state?.story?.rooms[doc.id]);
    if (name) return name;
    if (item.kind==="collider") return colliderLabel(doc,item.index);
    if (item.kind==="entity") {
      const node=doc.world2d.entities[item.index];
      return node?.name && node.name===project?.definition?.player ? "Player" : node?.name??node?.kind??"";
    }
    if (item.kind==="object" && doc.objects.find(object=>object.id===item.id)?.kind==="spawn") return "Spawn";
    return "id" in item ? item.id : "Camera";
  }
  function beginSceneRename(item:ViewportSelection) {
    if (!canRenameViewportItem(item) || busyRef.current || playing) return;
    pickSceneItem(item);
    setRenameItem(item);
  }
  function sceneTreeActions(item:ViewportSelection): React.DOMAttributes<HTMLButtonElement> {
    return {
      onContextMenu:event=>sceneObjectMenu.current?.(event,item),
      onKeyDown:event=>{
        if (event.key!=="F2" || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.repeat || dismiss) return;
        event.preventDefault();
        beginSceneRename(item);
      },
    };
  }
  function applySceneRename(name:string) {
    if (!renameItem || !doc) return;
    const item=renameItem;
    setRenameItem(null);
    if (name===sceneItemName(item)) return;
    if (isMechanicItem(item) || item.kind==="entity" || item.kind==="object" || item.kind==="collider") {
      edit(draft=>setSceneItemDisplayName(draft,item,name));
    } else {
      editStoryRoom(room=>setSceneItemDisplayName(doc,item,name,room));
    }
  }
  const selectedFeature=viewportPick?.kind==="feature" ? doc?.mechanics?.features?.find(row=>row.id===viewportPick.id) : undefined;
  const selectedStage=viewportPick?.kind==="stage" ? doc?.mechanics?.stages?.find(row=>row.id===viewportPick.id) : undefined;
  const selectedCollider=viewportPick?.kind==="collider" ? doc?.world2d.colliders?.[viewportPick.index] : undefined;
  const triggerOwner=doc && selectedCollider?.sensor ? doc.world2d.entities[colliderOwner(doc,selectedCollider)] : undefined;
  const ownsTrigger=doc && viewportPick?.kind==="entity" &&
    doc.world2d.colliders?.some(shape=>shape.sensor && shape.entity===sceneSlot(doc,viewportPick.index));
  const eventSource=selectedPlacement??(triggerOwner?.name ? {id:triggerOwner.name,kind:"trigger",triggerShape:true}:
    selectedVisual?.name ? {id:selectedVisual.name,kind:ownsTrigger?"trigger":selectedVisual.kind}:
    viewportPick&&"id" in viewportPick ? {id:viewportPick.id,
      kind:selectedStage?.kind??selectedFeature?.kind??(viewportPick.kind==="physical-object"?"room-object":viewportPick.kind)}:undefined);
  const sceneHistory=(back:boolean)=>rulesView.current?.hasDraftHistory(back) ? rulesView.current.step(back) : step(back);
  useEffect(()=>{
    if(!project?.path) return;
    try {
      const stored=JSON.parse(localStorage.getItem(layerKey)??"null") as ViewportLayers|null;
      if(stored && [stored.art,stored.logic,stored.collision].every(value=>typeof value==="boolean"))
        setViewportPreferences(old=>({...old,[layerKey]:stored}));
    } catch { /* Editor preferences are optional. */ }
  },[layerKey,project?.path]);
  useEffect(()=>{
    if ((sceneEventsHost || gameplayOut || playOut) && !rulesMounted) setRulesMounted(true);
  },[sceneEventsHost,gameplayOut,playOut,rulesMounted]);

  function changeViewportLayers(next:ViewportLayers) {
    setViewportPreferences(old=>({...old,[layerKey]:next}));
    try { localStorage.setItem(layerKey,JSON.stringify(next)); } catch { /* Editor preferences are optional. */ }
  }
  function revealViewportLayer(layer:keyof ViewportLayers) {
    if(!viewportLayers[layer]) changeViewportLayers({...viewportLayers,[layer]:true});
  }
  function pickSceneItem(item:ViewportSelection|null, reveal=false) {
    const level=live.current?.doc,projectPath=openProjectPath.current;
    if(!level || !projectPath) return;
    setBuildPurpose("Scene");
    setStoryPlacement(null);setCrossingPreview("");
    const node=item?.kind==="entity"?level.world2d.entities[item.index]:undefined;
    const object=item?.kind==="object"?level.objects.find(row=>row.id===item.id):undefined;
    setViewportPicks(old=>({...old,[JSON.stringify([projectPath,level.id])]:item?{item,name:node?.name}:null}));
    if(item && sceneDocks.compact) setScenePanel("inspector");
    else if(!item && !reveal) setScenePanel(old=>old==="inspector"?null:old);
    if(reveal && item) {
      setDrawer("Inspector");
      revealViewportLayer(item.kind==="collider"?"collision":node?"art":object?objectLayer(object):"logic");
    }
    setSelected(object?.id??"");
    if(item?.kind==="entity") {
      if(node?.kind==="tile_layer") {setLayer(item.index);if(!tilePalette(node.tileset?.tiles??[]).has(tile))setTile(node.tileset?.tiles[0]?.id??1);}
      else if(node) setSprite(item.index);
    }
  }
  function placeInScene(objectKind:string) {
    const blocking=["solid","oneway","hazard","lift"].includes(objectKind);
    setKind(objectKind);setTool("place");revealViewportLayer(blocking?"collision":"logic");
  }
  function addSceneCollider(index:number,kind:"solid"|"trigger"|"character") {
    const level=live.current?.doc;
    if(!level || !project) return;
    const slot=sceneSlot(level,index), node=level.world2d.entities[index];
    const size=kind==="character"
      ? project.config.starter==="depot"?{x:13,y:12}:project.config.starter==="bellhop"?{x:18,y:32}
        :project.config.fighterRules==="grounded"?{x:32,y:70}:{x:18,y:48}
      : node.size??{x:node.region?.width??24,y:node.region?.height??24};
    const next=level.world2d.colliders?.length??0;
    edit(draft=>{
      const world=draft.world2d;
      (world.colliders??=[]).push({entity:slot,transform:world.transforms.push({parent:node.transform})-1,
        shape:{kind:"box",width:size.x,height:size.y},layer:kind==="character"?1:2,
        mask:kind==="character"?(project.config.starter==="bellhop"?6:2):1,
        ...(kind==="character"?{role:"character"}:kind==="trigger"?{sensor:true}:{})});
    });
    setTool("select");pickSceneItem({kind:"collider",index:next},true);
  }
  function openSceneItemDetails(item:ViewportSelection) {
    openBuild("Scene settings");
    if(item.kind==="crossing"||item.kind==="target"||item.kind==="pickup") selectSceneItem(item.kind,item.id);
    const name=item.kind==="camera"?"Camera and shots":"id" in item?item.id:"";
    revealAfterNavigation(()=>document.querySelector<HTMLElement>(
      '.story-scene-inspector details[data-task-section="'+CSS.escape(name)+'"] > summary'));
  }
  async function showSceneTarget(roomId:string,id:string) {
    if(roomId!==live.current?.doc.id) await switchLevel(roomId);
    openBuild("Scene");
    const level=live.current?.doc;
    if(!level) return;
    if(level.objects.some(object=>object.id===id)) {pickSceneItem({kind:"object",id},true);return;}
    const index=level.world2d.entities.findIndex(node=>node.name===id);
    if(index>=0) {pickSceneItem({kind:"entity",index},true);return;}
    const marker=viewportOverlays(level,live.current?.story?.rooms[level.id],{art:true,logic:true,collision:true})
      .find(({item})=>"id" in item && item.id===id);
    if(marker) pickSceneItem(marker.item,true);
  }
  function editProjectAsset(file:string) {
    const branch=project?.sceneAssets?.[file];
    if(branch){
      if(branch.catalogSource&&project){
        void action("Opening shared scene source",async()=>{
          const path=await invoke<string>("sceneCatalog",{projectPath:project.path,method:"open",id:branch.catalogSource!.owner});
          await open(path,false,branch.source);
        });return;
      }
      const source=branch.source,room=source?.room===doc?.id?doc:project?.documents?.[source?.room];
      if(!room?.world2d.entities.some(node=>node.name===source.entity)){
        notify("The reusable scene's original artwork is no longer in its source room.");return;
      }
      void action("Opening reusable scene source",()=>showSceneTarget(source.room,source.entity));
      return;
    }
    const shared=live.current?.tileSets?.[file];
    if(shared){
      const index=live.current!.doc.world2d.entities.findIndex(node=>node.tileset_source===file);
      if(index>=0){openBuild("Tiles",{kind:"entity",index});}
      else {setAsset(file);setModal("layer");}
      return;
    }
    if (!live.current?.rigs?.[file]) { artwork(file,"sprite"); return; }
    const index=live.current.doc.world2d.entities.findIndex(node=>node.kind==="rig" && node.rig===file);
    if(index>=0) openEntityAnimation(index);
    else notify("Place this rig in the scene to edit its animation.");
  }
  function beginSceneAssetPlacement(file:string) {
    if (!doc || busyRef.current || !(project?.assetURLs[file] || project?.sceneAssets?.[file] || live.current?.rigs?.[file] || live.current?.tileSets?.[file])) return;
    setAsset(file);
    openBuild("Scene");
    setScenePanel(null);
    setSceneAssetPlacement({viewport:viewportKey,file});
    revealAfterNavigation(()=>document.querySelector<HTMLElement>(".scene-viewport canvas"));
  }
  async function placeSceneAsset(file:string,position?:XY) {
    const roomId=live.current?.doc.id;
    const path=project?.path;
    if(!roomId || !path || !project) return;
    const index=live.current!.doc.world2d.entities.length;
    const rig=live.current?.rigs?.[file];
    const shared=live.current?.tileSets?.[file];
    const branch=project.sceneAssets?.[file];
    if(branch){
      edit(level=>{
        const spawn=level.objects.find(o=>o.kind==="spawn");
        const transform=level.world2d.transforms.push({...branch.placement,position:position??{x:(spawn?.x??32)+48,y:spawn?.y??32}})-1;
        const name=uid(file.split("/").at(-1)!.replace(/\.scene\.json$/,""),sceneIds(level,{}));
        level.world2d.entities.push({kind:"scene_instance",name,transform,scene_asset:file});
      });
    }else if(shared){
      edit(level=>{
        const name=uid(file.split("/").pop()!.replace(/\.json$/,""),level.world2d.entities.map(node=>node.name??""));
        const layer=layerFromTileSet(level,name,shared,file);
        if(position){
          const y=Math.floor(position.y/shared.tile_height),x=Math.floor(position.x/shared.tile_width);
          if(layer.rows?.[y]?.[x]!==undefined)layer.rows[y][x]=1;
        }
        level.world2d.entities.push(layer);
      });
      pickSceneItem({kind:"entity",index},true);setLayer(index);setTile(1);setTool("paint");return;
    }else if(rig) {
      edit(level=>{
        const spawn=level.objects.find(object=>object.kind==="spawn");
        const transform=level.world2d.transforms.push({position:position??{x:(spawn?.x??32)+48,y:spawn?.y??32}})-1;
        level.world2d.entities.push({kind:"rig",name:uid("rig",level.world2d.entities.map(node=>node.name??"")),
          transform,rig:file,layer:2,initial_clip:Object.keys(rig.clips)[0]});
      });
    } else {
      if(!project.assetURLs[file]) return;
      const image=await loadImage(project.assetURLs[file]);
      if(openProjectPath.current!==path || live.current?.doc.id!==roomId) return;
      insertSprite(file,image.naturalWidth,image.naturalHeight,position);
    }
    pickSceneItem({kind:"entity",index},true);setTool("select");
  }
  async function saveSceneBranch(index:number) {
    const current=live.current;
    if(!current||!project)return;
    const definition=extractSceneBranch(current.doc,index), library=project.sceneAssets??{};
    const existing=Object.entries(library).find(([,asset])=>!asset.catalogSource&&asset.source?.room===definition.source.room&&asset.source.entity===definition.source.entity);
    const stem=definition.source.entity.toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-+|-+$/g,"")||"scene";
    const preferred="scenes/"+stem+".scene.json";
    const file=existing?.[0]??(!library[preferred]?preferred:"scenes/"+uid(stem,Object.keys(library).map(name=>name.split("/").at(-1)!.replace(/\.scene\.json$/,"")))+".scene.json");
    const result=await invoke<SceneAsset>("saveSceneAsset",{file,definition,previous:existing?.[1]??null});
    setProject(old=>old&&old.path===project.path?{...old,sceneAssets:{...old.sceneAssets,[file]:result}}:old);
    setAsset(file);
    notify(existing?"Reusable scene updated in every placement.":"Reusable scene saved to Files & Sprites.");
  }
  const sceneSelectionAccess=useRef<ViewportSelectionAccess<ViewportSelection> | null>(null);
  const pastedSelection=useRef<ViewportSelection[]>([]);
  useLayoutEffect(()=>{
    if (pastedSelection.current.length) {
      sceneSelectionAccess.current?.select(pastedSelection.current);
      pastedSelection.current=[];
    }
  },[doc]);
  function canDuplicateSceneItem(item:ViewportSelection|null) {
    const level=live.current?.doc;
    return !!level && canCopyRoomItem(level,item);
  }
  const canDuplicateScene=canDuplicateSceneItem(viewportPick);
  function captureRoomItems(items:ViewportSelection[]):RoomCopy|null {
    const current=live.current;
    if (!current || !items.length || !items.every(item=>canCopyRoomItem(current.doc,item))) return null;
    return {source:current.doc,items,depth:current.story?.rooms[current.doc.id]?.depth};
  }
  function pasteRoomSelection(snapshot:RoomCopy, pasteNumber:number) {
    const current=live.current;
    if (!current || busyRef.current || playing) return false;
    const next=clone(current.doc);
    const room=current.story?.rooms[next.id];
    const draftRoom=clone(room??{});
    let selection:ViewportSelection[];
    try {
      selection=pasteRoomItems(snapshot,next,draftRoom,pasteNumber);
    } catch (error) {
      notify(errorText(error));
      return false;
    }
    const story=current.story && room ? {...current.story,rooms:{...current.story.rooms,[next.id]:draftRoom}} : current.story;
    commit({...current,doc:next,story});
    const primary=selection.at(-1);
    if (primary) pickSceneItem(primary,true);
    if (selection.length>1) pastedSelection.current=selection;
    setTool("select");
    setViewportTransform("move");
    return true;
  }
  function duplicateSceneItem(item:ViewportSelection|null=viewportPick) {
    const snapshot=item && captureRoomItems([item]);
    if (snapshot) pasteRoomSelection(snapshot,1);
  }
  useSceneClipboard({
    scope:project?.path??"",
    active:target=>!!project && !adventureProject && !home && !dismiss && !recovery && !busyRef.current && !playing && !storyPlacement &&
      (!!target.closest(".scene-viewport,.scene-tree,.scene-inspector") || sceneEditor && (target===document.body || target.matches(".editor-viewport"))),
    copy:()=>{
      const items=sceneSelectionAccess.current?.read() ?? (viewportPick ? [viewportPick] : []);
      const snapshot=captureRoomItems(items);
      if (snapshot) notify(items.length===1 ? "Object copied." : items.length+" objects copied.");
      return snapshot;
    },
    paste:(snapshot,number)=>{
      if (!pasteRoomSelection(snapshot,number)) return false;
      notify(snapshot.items.length===1 ? "Pasted object." : "Pasted "+snapshot.items.length+" objects.");
      return true;
    },
  });
  function removeScenery(index: number) {
    const active = live.current;
    const node = active?.doc.world2d.entities[index];
    if (!active || active.doc !== doc || busyRef.current || playing ||
        !node || !["sprite", "tile_layer", "rig","scene_instance"].includes(node.kind)) return;
    if (sceneryUses(active.doc, node, active.story, project?.definition?.player,rulesView.current?.currentDraft()?.rules??project?.rules).length) {
      if (sceneEditor) setScenePanel("inspector");
      notify("This artwork is in use. See Used by in the inspector.");
      return;
    }
    edit(room => removeSceneArtwork(room, index));
    const next = live.current!.doc.world2d.entities;
    const after = (previous: number, kind: string) => previous === index
      ? next.findIndex(entity => entity.kind === kind)
      : previous > index ? previous - 1 : previous;
    setLayer(after(layer, "tile_layer"));
    setSprite(after(sprite, node.kind === "rig" ? "rig" : "sprite"));
    setHidden(previous => new Set([...previous].filter(id => id !== index).map(id => id > index ? id - 1 : id)));
    setAnimationPreview(null);
    if (sceneEditor && viewportPick?.kind === "entity" && viewportPick.index === index) pickSceneItem(null, true);
    notify("Scene artwork removed. Use Undo to restore it.");
  }
  function sceneryDeleteControl(index: number, label: string, {referencesFirst = false} = {}) {
    const node = doc?.world2d.entities[index];
    if (!doc || !node || !["sprite", "tile_layer", "rig","scene_instance"].includes(node.kind)) return null;
    const uses = sceneryUses(doc, node, state?.story, project?.definition?.player,rulesView.current?.currentDraft()?.rules??project?.rules);
    const removeButton = <button disabled={!!busy || playing || !!uses.length} onClick={() => removeScenery(index)}>{label}</button>;
    return <div className="scenery-delete">
      {!referencesFirst && removeButton}
      {!!uses.length && <div className="scenery-uses">
        <strong>Used by</strong>
        <ul>{uses.map(({label, editor, section, record}, i) => <li key={i}>
          {label === "Player artwork" ? label : <button onClick={() => {
            if (editor === "Scene") {
              openBuild("Scene settings");
              if (section) revealAfterNavigation(() => document.querySelector<HTMLElement>(
                '.story-scene-inspector details[data-task-section="' + CSS.escape(section) + '"] > summary',
              ));
            } else if (editor === "Combat" && record) {
              setFighterRequest(previous => ({id: record, nonce: (previous?.nonce ?? 0) + 1}));
              setWorkspace("combat");
            } else if (editor === "Sequences" && record) {
              openSequenceReference(record);
            }
          }}>{label}</button>}
        </li>)}</ul>
      </div>}
      {referencesFirst && removeButton}
    </div>;
  }
  const backgroundFields = project && doc && <section className="room-background-fields">
    <div className="section-head">Background</div>
    {background && project.assetURLs[background] && <img src={project.assetURLs[background]} alt="Current room background" />}
    <label className="field">Choose image
      <select aria-label="Room background image" value={background ?? ""} disabled={!!busy}
        onChange={event => setRoomBackground(event.target.value)}>
        <option value="" disabled>No background</option>
        {background && !project.assets.includes(background) && <option value={background}>{background}</option>}
        {project.assets.map(image => <option key={image} value={image}>{image}</option>)}
      </select>
    </label>
    <button disabled={!!busy} onClick={() => void action("Importing room background", importRoomBackground)}>Import image</button>
    {backgroundNode && sceneryDeleteControl(doc.world2d.entities.indexOf(backgroundNode), "Remove background")}
    <button disabled={!!busy} onClick={() => generatePlacedArtwork({kind: "background", room: doc.id})}>Generate background</button>
  </section>;
  function revealRoomBackground() {
    if (workspace !== "level" || buildPurpose !== "Rooms") openBuild("Rooms");
    setDrawer("Inspector");
    revealAfterNavigation(() => document.querySelector<HTMLElement>('.scene-inspector [aria-label="Room background image"]'));
  }
  useEffect(()=>{
    if(!storyScene){setStoryPlacement(null);setCrossingPreview("");}
  },[storyScene]);
  const storyGameplay=workspace==="conversations" || workspace==="sequences" || workspace==="combat" || workspace==="interface" || workspace==="audio" || workspace==="worldmap";
  async function createVariable(name:string,type:"int"|"bool") {
    if(!rulesView.current) throw Error("Rules are loading. Try again.");
    const variable=await rulesView.current.createProjectVariable(name,type);
    refreshHistory(n=>n+1);
    return variable;
  }
  const activeStoryPreset=playTarget.startsWith("preset:")?state?.storyPresets?.find(preset=>preset.id===playTarget.slice(7)):undefined;
  const encounters=state?.story?.combat?.encounters??{};
  const activeBattle=playTarget.startsWith("battle:")&&Object.hasOwn(encounters,playTarget.slice(7))?playTarget.slice(7):undefined;
  const fighterProject=project?.definition?.matches===true;
  const hudVariables = (rulesView.current?.currentDraft()?.rules ?? project?.rules)?.variables ?? [];
  const storyFlags = {variables:hudVariables.filter(v=>v.type==="bool"), create:(name:string)=>createVariable(name,"bool")};
  const roomMechanics = doc?.mechanics;
  const hasRoomHealth = !!roomMechanics && (!!roomMechanics.combat || !!roomMechanics.enemies || !!roomMechanics.waves ||
    !!roomMechanics.player || roomMechanics.stages?.some(stage=>["guard","timed-parry","guard-break","attack-telegraph"].includes(stage.kind)));
  const activeMatchId=playTarget.startsWith("match:")?playTarget.slice(6):undefined;
  const matches=state?.story?.combat?.matches??{};
  const activeMatch=activeMatchId?matches[activeMatchId]:undefined;
  const selectedRoomId = playTarget.startsWith("room:") ? playTarget.slice(5) : undefined;
  const selectedPlayRoom = config?.levels.find(level=>level.id===selectedRoomId);
  const playSelection = fighterProject
    ? (activeMatch ? playTarget : "campaign")
    : (activeStoryPreset || activeBattle || selectedPlayRoom || playTarget === "campaign" ? playTarget : "current");
  const playLabel=activeMatch?"Match":activeBattle?"Fight":activeStoryPreset?"Preset":playSelection==="campaign"?"Game":"Room";
  const playRoomName = selectedPlayRoom && selectedPlayRoom.id !== doc?.id
    ? project?.documents?.[selectedPlayRoom.id]?.name ?? selectedPlayRoom.id
    : doc?.name;
  const playTargetName = (activeMatch && (activeMatch.name?.trim() || activeMatchId)) ??
    (activeBattle && (encounters[activeBattle].name?.trim() || activeBattle)) ??
    (activeStoryPreset && (activeStoryPreset.name.trim() || activeStoryPreset.id)) ??
    (playSelection === "campaign" ? config?.title : playRoomName);
  const workflow:Workflow=workspace==="rules"||storyGameplay?"Gameplay":workspace==="animation"?"Animation":workspace==="art"?"Art":workspace==="playtest"?"Playtest":"Build";
  const routeLabel = workspace==="home" ? (homePurpose==="New"?"New project":"Projects") :
    workspace==="settings" ? "Project Settings · "+settingsPurpose :
    workspace==="conversations" ? "Conversations" : workspace==="sequences" ? "Sequences" : workspace==="combat" ? "Combat" : workspace==="interface" ? "Interface" : workspace==="audio" ? "Audio" : workspace==="worldmap" ? "World Map" :
    workspace==="playtest" ? (playPurpose==="Live Trace"?tracePurpose+" trace":playPurpose) :
    workspace==="animation" ? (clipEditor?(clipTab.current==="Rigs"?"Cutout rigs":"Sprite clips"):animationPurpose==="Preview"?"Simulate":animationLocation.section) :
    workspace==="art" ? artPurposeLabels[artTab] :
    workspace==="rules" ? (ruleLocation.section==="Event sheet" && ruleLocation.dependency?"Map and references":
      ruleLocation.section==="Event sheet" && ruleLocation.clause!=="Rule inspector"?ruleLocation.clause:ruleLocation.section) :
    buildPurpose==="Rooms" ? (doc?.name??"Rooms") : roomPurposeLabel(buildPurpose);
  const route: StudioLocation = {
    project: project?.path,
    room: doc?.id,
    workspace,
    label: routeLabel,
    tab:workspace==="animation"?clipTab.current:tab,
    tool,
    layer,
    tile,
    sprite,
    selected,
    asset,
    artTab, homePurpose, buildPurpose, animationPurpose, settingsPurpose, playPurpose, tracePurpose, drawer,
    resumeAuthor: showAuthor,
    rules: ruleLocation,
    animation: animationLocation,
  };
  const dismiss = switchRequest
    ? () => setSwitchRequest(null)
    : roomDeleteReview
      ? () => setRoomDeleteReview(null)
    : renameItem
      ? () => setRenameItem(null)
    : manageRef
      ? () => setManageRef(null)
      : modal
        ? () => setModal(null)
        : showAuthor
            ? () => setShowAuthor(false)
            : sceneAddOpen ? () => setSceneAddOpen(false)
            : placingSceneAsset ? () => setSceneAssetPlacement(null) : null;
  function restoreRoute(target:StudioLocation,reveal=true) {
      if (target.workspace === "rules" || target.workspace==="playtest") setRulesMounted(true);
      if (target.workspace === "animation" || (target.workspace==="playtest" && target.tracePurpose==="Animation")) setAnimationMounted(true);
      setWorkspace(target.workspace);
      setTab(target.tab);
      setDrawer(target.drawer);
      if(reveal && target.workspace==="level" && target.buildPurpose!=="Scene"){
        const item:ViewportSelection|undefined=target.buildPurpose==="Objects" && target.selected?{kind:"object",id:target.selected}:
          target.buildPurpose==="Tiles"?{kind:"entity",index:target.layer}:target.buildPurpose==="Scenery"?{kind:"entity",index:target.sprite}:undefined;
        openBuild(target.buildPurpose,item);
      } else setBuildPurpose(target.buildPurpose); setHomePurpose(target.homePurpose);
      setSettingsPurpose(target.settingsPurpose); setPlayPurpose(target.playPurpose);
      setAnimationPurpose(target.animationPurpose); setTracePurpose(target.tracePurpose);
      if(target.workspace==="rules" && target.rules.section!=="Scenarios" && target.rules.section!=="Debugger") lastRulePurpose.current=target.rules.section;
      if(target.workspace==="animation" && (target.tab==="Clips"||target.tab==="Rigs")) clipTab.current=target.tab;
      if(target.workspace==="animation" && target.animation.section!=="Preview" && target.animation.section!=="Playtest trace") lastControllerSection.current=target.animation.section;
      setTool(target.tool);
      setLayer(target.layer);
      setTile(target.tile);
      setSprite(target.sprite);
      setSelected(target.selected);
      setAsset(target.asset);
      setArtTab(target.artTab);
      setRuleLocation(target.rules);
      setAnimationLocation(target.animation);
      setShowAuthor(target.resumeAuthor);
  }
  const rememberedRoom=JSON.stringify({route:{...route,resumeAuthor:false},pick:roomPick,camera:viewportCameras[viewportKey],panel:panels.panel});
  useEffect(()=>{
    if(project && doc && workspace!=="home" && workspace!=="settings" && !adventureProject)
      rememberLocation(project.path,JSON.parse(rememberedRoom));
  },[rememberedRoom,project?.path,adventureProject]);
  const backNav = useStudioBack(
    route,
    async (target) => {
      if (target.workspace !== "home" && target.room && target.room !== doc?.id)
        await switchLevel(target.room);
      restoreRoute(target);
      if (target.workspace === "home") await refreshHome();
    },
    dismiss ? { label: routeLabel, dismiss } : storyScene&&storyPlacement?{label:"Scene",dismiss:()=>setStoryPlacement(null)}:null,
    notify,
    !!adventureProject || !!recovery || !!busy,
  );
  const game = !!(project && doc && config),
    home = workspace === "home",
    message = busy ? busy + "…" : generating ? "Generating art…" : msg;
  const backButton = backNav.label && (
    <button
      className={"studio-back" + (dismiss ? " overlay-back" : "")}
      aria-label={"Back to " + backNav.label}
      title={"Back to " + backNav.label + " (Alt+Left)"}
      onClick={() => void backNav.back()}
    >
      <span aria-hidden="true">&larr;</span> Back<span className="back-destination"> to {backNav.label}</span>
    </button>
  );
  const lastGameplay=useRef<"rules"|"settings"|"conversations"|"sequences"|"combat"|"interface"|"audio"|"worldmap">("rules");

  function openWorkflow(next:Workflow) {
    panels.setPanel(undefined);
    if (next!=="Build"&&focusFloatingDock(next.toLowerCase() as DockId))return;
    if (next==="Build") openBuild("Scene");
    if (next==="Gameplay") {
      if(lastGameplay.current==="rules") routeRule(lastRulePurpose.current); else setWorkspace(lastGameplay.current);
    }
    if (next==="Art") {
      if (workspace==="level"&&selectedVisual?.texture)setAsset(selectedVisual.texture);
      setWorkspace("art");
    }
    if (next==="Animation") {
      if (workspace==="level" && viewportPick?.kind==="entity" && (selectedVisual?.kind==="sprite"||selectedVisual?.kind==="rig")) {
        openEntityAnimation(viewportPick.index);
        return;
      }
      openAnimation(animationPurpose);
    }
    if (next==="Playtest") openPlay(playPurpose);
  }
  function checkPayload() {
    const draft=live.current;
    if(!draft || !project) throw Error("Open a project to run checks.");
    const base:State=JSON.parse(saved.current);
    const rules=rulesView.current?.currentDraft();
    return {config:draft.config,documents:resolveRoomTileSets({...project.documents,[draft.doc.id]:draft.doc},draft.tileSets),rigs:draft.rigs,
      rules:rules?.rules??project.rules,scenarios:rules?.scenarios??project.scenarios??[],
      ruleDraft:rulesDirty?rules:undefined,
      rigChanges:rigChanges(base.rigs,draft.rigs),tileSetChanges:resourceChanges(base.tileSets,draft.tileSets),controllerChanges:controllerChanges(base.controllers,draft.controllers),
      storyChanges:storyChanges(base,draft)};
  }
  function openChecks(){openPlay("Run");setCheckRequest(n=>n+1);}
  async function checkCurrentDraft():Promise<CheckRow[]> {
    const payload=checkPayload();
    const rows:CheckRow[]=[];
    const openScenario=(id:string)=>{openPlay("Scenarios");setRuleLocation(old=>({...old,scenario:id}));};
    const [projectCheck,ruleCheck,scenarios]=await Promise.allSettled([
      invoke("inspectProjectDraft",payload),
      invoke<{problems:Problem[]}>("inspectRules",payload),
      invoke<{results:ScenarioResult[]}>("runRuleScenarios",payload),
    ]);
    const locate=(detail:string)=>{
      if(state?.story) {
        if(/\b(?:combat|fighter|encounter)\b/i.test(detail)) return ()=>setWorkspace("combat");
        if(/(?:^|\s)conversation [\w.-]+(?:[/:]|\s)/i.test(detail)) return ()=>setWorkspace("conversations");
        if(/(?:^|\s)sequence [\w.-]+(?:[,:]|\s)/i.test(detail)) return ()=>setWorkspace("sequences");
        const scene=/story room ([\w-]+)/i.exec(detail)?.[1] ?? Object.entries(state.story.rooms).find(([id,room])=>
          room.interactions?.some(item=>detail.includes(`${id}/${item.id}`)))?.[0];
        if(scene && config?.levels.some(room=>room.id===scene)) return ()=>void action("Opening scene",async()=>{await switchLevel(scene);openBuild("Scene");});
      }
      const asset=project?.assets.find(name=>detail.includes(name));
      if(asset)return ()=>artwork(asset,"sprite");
      const object=doc?.objects.find(o=>detail.split(/[^\w-]+/).includes(o.id));
      if(object)return ()=>{openBuild("Objects",{kind:"object",id:object.id});};
    };
    if(projectCheck.status==="fulfilled")rows.push({name:"Project and assets",passed:true});
    else {const detail=errorText(projectCheck.reason);rows.push({name:"Project and assets",passed:false,detail,open:locate(detail)});}
    if(ruleCheck.status==="rejected")rows.push({name:"Rule definitions",passed:false,detail:errorText(ruleCheck.reason)});
    else if(!ruleCheck.value.problems.length)rows.push({name:"Rule definitions",passed:true});
    else for(const problem of ruleCheck.value.problems){
      rows.push({name:problem.message,detail:problem.path,passed:false,warning:problem.severity==="warning",open:()=>{
        openPlay("Issues");setRuleProblem(old=>({problem,nonce:(old?.nonce??0)+1}));
      }});
    }
    if(scenarios.status==="rejected")rows.push({name:"Scenarios",passed:false,detail:errorText(scenarios.reason)});
    else for(const item of scenarios.value.results)rows.push({name:item.name??item.id,passed:item.passed,
      detail:item.error,open:()=>openScenario(item.id)});
    return rows;
  }
  const publish=useWindowsExport(project?.path,save,action,notify);
  const playSelected=()=>action("Starting playtest",()=>
    play(playSelection,activeMatch&&matchPlayMode!=="preset"?matchPlayMode:undefined));
  const togglePlay=()=>playing
    ? action("Stopping playtest",async()=>{await invoke("stopPlay");setPlaying(false);})
    : playSelected();
  const playRoom=doc&&!fighterProject&&<button disabled={!!busy||playing||!!dismiss||!!recovery}
    onClick={()=>void action("Starting room",async()=>{
      setPlayTarget("current");
      await play("current");
    })}>Play {doc.name}</button>;
  function openControllerSection(section:"Transitions"|"States & inputs"|"AI draft") {
    lastControllerSection.current=section;
    openAnimation("Controller");
  }
  const authorTask = workspace==="rules" ? "rules" : buildPurpose==="Tiles" ? "tiles" :
    buildPurpose==="Objects" ? "objects" : "room";
  const authorLabel = authorPending ? (textRunning ? "View proposal progress" : "Review proposal") : workflow==="Animation" ? "Draft transitions" :
    {rules:"Draft rule",tiles:"Draft tiles",objects:"Draft objects",room:"Draft room"}[authorTask];
  const showAuthorAction = workspace==="rules" && ruleLocation.section!=="Mechanics" ||
    workflow==="Build" && buildPurpose!=="Assets" || workspace==="animation" || authorPending;
  function authorWithAI() {
    if (authorPending && author) ask(author.kind,author.selection);
    else if (workflow==="Animation") openControllerSection("AI draft");
    else ask(authorTask, authorTask==="objects" ? selected : authorTask==="rules" ? ruleLocation.selected :
      authorTask==="tiles" ? doc?.world2d.entities[layer]?.name : "");
  }
  function openAssetQueue() {
    setArtTab("queue");
    setWorkspace("art");
  }
  const projectActions=[
    {id:"reset-layout",label:"Reset layout",run:()=>window.dispatchEvent(new Event("studio-reset-layout"))},
    ...(buildGuide && project ? [{id:"build-tutorial",label:"Build tutorial",run:()=>showBuildTutorial(project.path)}] : []),
    {id:"import-artwork",label:"Import artwork",keywords:"PNG SVG assets images",disabled:!!busy||generating||textRunning,
      run:()=>void action("Importing artwork",importArtwork)},
    {id:"art-requests",label:"Batch Art Queue",keywords:"Codex asset generation",run:openAssetQueue},
    {id:"export",label:"Check & Export",keywords:"validate project run checks export Windows game",run:openChecks},
  ];
  function settingsField(purpose: StudioLocation["settingsPurpose"], label:string) {
    setWorkspace("settings"); setSettingsPurpose(purpose); revealTaskField(label);
  }
  const tileLayer=doc?.world2d.entities[layer]?.tileset?layer:doc?.world2d.entities.findIndex(n=>n.tileset);
  function tileField(label:string) {
    if(tileLayer===undefined || tileLayer<0) return;
    openBuild("Tiles",{kind:"entity",index:tileLayer});
    const tiles=doc?.world2d.entities[tileLayer].tileset?.tiles ?? [];
    if(!tilePalette(tiles).has(tile)) setTile(tiles[0]?.id??1);
    revealTaskField(label);
  }
  function objectField(property:"id"|"x"|"y"|"width"|"height") {
    const objects=doc?.objects??[];
    const o=objects.find(o=>o.id===selected && o[property]!=null) ?? objects.find(o=>o[property]!=null);
    if(!o) return;
    openBuild("Objects",{kind:"object",id:o.id});
    const label=property==="id"?"ID":o.kind==="lift"?property[0].toUpperCase()+property.slice(1)+" (px)":property;
    revealTaskField(label);
  }
  function openRuleControl(selector:string,clause:typeof ruleLocation.clause="Rule inspector",map=false) {
    routeRule("Event sheet");
    setRuleLocation(old=>({...old,clause,dependency:map}));
    revealAfterNavigation(()=>document.querySelector<HTMLElement>('.room-rule-outlet:not([hidden]) .rules-workspace '+selector));
  }
  const ruleFieldCommands=[
    {label:"Trigger event",selector:'[aria-label="Trigger event"]',clause:"Trigger"},
    {label:"Event sources",selector:'[aria-label="Event sources"]',clause:"Trigger"},
    {label:"Source tag",selector:'[aria-label="Source tag"]',clause:"Trigger"},
    {label:"Firing policy",selector:'[aria-label="Firing policy"]'},
    {label:"Rule scope",selector:'[aria-label="Rule scope"]'},
    {label:"Alternate actions",selector:'[data-event-row="else"]',clause:"Alternate actions"},
    {label:"Map and references",selector:'[aria-label="Referenced object"]'},
  ] satisfies {label:string;selector:string;clause?:typeof ruleLocation.clause}[];
  const commands=[
    ...panelCommands(id=>{openWorkflow(id==="hud"?"Gameplay":"Build");panels.openPanel(id);},"Room"),
    {id:"scene-frame",label:"Frame selection",group:"Room",disabled:!viewportPick,run:()=>setFrameRequest(n=>n+1)},
    {id:"scene-duplicate",label:"Clone selection",keywords:"duplicate object Ctrl+D",group:"Room",disabled:!canDuplicateScene,run:duplicateSceneItem},
    {id:"scene-rename",label:"Rename object",keywords:"name selection F2",group:"Room",disabled:!viewportPick||!canRenameViewportItem(viewportPick)||!!busy||playing,run:()=>{if(viewportPick)beginSceneRename(viewportPick);}},
    ...(["move","rotate","scale"] as const).map(transform=>({id:"scene-transform-"+transform,
      label:transform==="scale"?"Scale selection":transform[0].toUpperCase()+transform.slice(1)+" selection",group:"Room",
      disabled:!sceneEditor,run:()=>{setTool("select");setViewportTransform(transform);}})),
    ...(["art","logic","collision"] as const).map(layer=>({id:"scene-layer-"+layer,label:"Toggle "+layer+" layer",group:"Room",
      disabled:!sceneEditor,run:()=>changeViewportLayers({...viewportLayers,[layer]:!viewportLayers[layer]})})),
    {id:"new-rule",label:"New rule",group:"Gameplay · Rules",keywords:"create when event template",run:()=>{
      routeRule("Event catalog");
      revealAfterNavigation(()=>document.querySelector<HTMLElement>('.rules-workspace [aria-label="Find events"]'));
    }},
    ...ruleFieldCommands.map(({label,selector,clause})=>({id:"rule-control-"+label,label,group:"Gameplay · Rules",
      disabled:label!=="Map and references" && !(rulesView.current?.currentDraft()?.rules.rules??project?.rules?.rules)?.length,
      run:()=>openRuleControl(selector,clause??"Rule inspector",label==="Map and references")})),
    ...(config ? fieldsFor(config) : []).map(f=>({id:"movement-"+f.key,label:f.label,group:"Gameplay · Movement",run:()=>settingsField("Movement",f.label)})),
    ...(config && supportsRoomMotion(config) ? ["Sprint speed multiplier", "Dodge speed (px/s)",
      "Dodge duration (s)", "Dodge recovery (s)"] : []).map(label=>({id:"movement-"+label,label,
      group:"Gameplay · Movement",run:()=>settingsField("Movement",label)})),
    ...(config && supportsRoomMotion(config) ? ["Camera follow","Camera bounds","Camera view height (px)",
      ...(config.settings.cameraFollowEnabled!==0?["Camera follow response"]:[])]
      : Object.entries(config?.settings??{}).filter(([key,value])=>key.startsWith("camera")&&typeof value==="number")
        .map(([key])=>key.replace(/([A-Z])/g," $1"))
    ).map(label=>({id:"camera-"+label,label,group:"Gameplay · Camera",run:()=>settingsField("Camera",label)})),
    ...(["Game title","Movement preset","Starting room"] as const).map(label=>({id:"field-"+label,label,group:"Gameplay · Settings",keywords:label==="Starting room"?"Starting level":"",
      run:()=>settingsField(label==="Game title"?"Project":label==="Starting room"?"Campaign":"Movement",label)})),
    ...(["Collision","Name","Draw order"] as const).map(label=>({id:"tile-field-"+label,label:label==="Name"?"Tile layer name":label==="Collision"?"Tile collision":"Tile layer draw order",
      group:"Room · Tiles",disabled:tileLayer===undefined || tileLayer<0 || (label==="Collision" && !doc?.world2d.entities[tileLayer].tileset?.tiles.length),run:()=>tileField(label)})),
    {id:"tile-grid",label:"Toggle tile grid",group:"Room · Tiles",run:()=>{openBuild("Tiles");requestAnimationFrame(()=>document.querySelector<HTMLButtonElement>('.scene-viewport [title="Toggle tile grid"]')?.click());}},
    ...(["id","x","y","width","height"] as const).map(key=>({id:"object-field-"+key,label:"Object "+(key==="id"?"ID":key),group:"Room · Objects",keywords:"transform position size identity",
      disabled:!doc?.objects.some(o=>o[key]!=null),run:()=>objectField(key)})),
    ...(state?.story?storyBuildPurposes:buildPurposes).map(p=>({id:"build-"+p,label:roomPurposeLabel(p),group:"Room",keywords:"build scene "+(p==="Rooms"?"room tools level map":p==="Scene settings"?"camera shots weather rain lighting parallax NPC inspections path crossing targets ammo pickups":""),run:()=>openBuild(p)})),
    ...(config?.starter==="sideview"||config?.starter==="sideview-action"?[{id:"scene-path-crossings",label:"Path crossings",group:"Room",keywords:"near far paths place crossing depth",
      run:()=>{openBuild("Scene settings");revealAfterNavigation(()=>document.querySelector<HTMLElement>("#room-crossings button"));}}]:[]),
    ...(config?.starter==="sideview-action"?[{id:"scene-shooting",label:"Targets and pickups",group:"Room",keywords:"ammo range targets",
      run:()=>{openBuild("Scene settings");revealAfterNavigation(()=>document.querySelector<HTMLElement>("#room-shooting button"));}}]:[]),
    ...(state?.story?[{id:"story-conversations",label:"Conversations",group:"Gameplay",keywords:"dialogue branches story",run:()=>setWorkspace("conversations")},
      {id:"story-sequences",label:"Sequences",group:"Gameplay",keywords:"story ordered cues",run:()=>setWorkspace("sequences")},
      {id:"story-combat",label:"Combat",group:"Gameplay",keywords:"fighter move arena encounter guard projectile",run:()=>setWorkspace("combat")}]:[]),
    {id:"game-interface",label:"Interface (HUD & Menus)",group:"Gameplay",keywords:"hud start menu pause screen fonts typography dialogue box ui",run:()=>setWorkspace("interface")},
    {id:"game-audio",label:"Audio & Soundscape",group:"Gameplay",keywords:"music sfx wav volume room soundscape mixer",run:()=>setWorkspace("audio")},
    {id:"game-worldmap",label:"World Map",group:"Gameplay",keywords:"rooms graph connections doors map metroidvania",run:()=>setWorkspace("worldmap")},
    ...rulePurposes.map(p=>({id:"rule-"+p,label:p,group:"Gameplay · Rules",run:()=>routeRule(p)})),
    ...settingsPurposes.map(p=>({id:"settings-"+p,label:p+" settings",group:"Gameplay",run:()=>{setSettingsPurpose(p);setWorkspace("settings");}})),
    ...Object.entries(artPurposeLabels).map(([key,label])=>({id:"art-"+key,label:key==="crop"?"Crop sprite":label,group:"Art",keywords:"art "+label,run:()=>{setArtTab(key as ArtPurpose);setWorkspace("art");}})),
    ...artFieldCommands(()=>{setArtTab("generate");setWorkspace("art");}),
    {id:"animation-simulation",label:"Controller simulation",group:"Animation · Preview",keywords:"simulate tick inputs events",
      disabled:!doc?.world2d.entities.some(n=>n.animation_controller),run:()=>{
        const actors=doc!.world2d.entities, index=actors.findIndex((n,i)=>n.animation_controller&&i===sprite);
        const selected=index>=0?index:actors.findIndex(n=>n.animation_controller);
        openAnimation("Preview");setSprite(selected);setAnimationLocation({section:"Preview",actor:actors[selected].name??"Actor "+(selected+1)});
        revealAfterNavigation(()=>document.querySelector<HTMLElement>(".animation-playback [aria-label='Preview state']"));
      }},
    ...animationPurposes.map(p=>({id:"animation-"+p,label:p==="Preview"?"Simulate":p,group:"Animation",run:()=>openAnimation(p)})),
    {id:"sprite-clips",label:"Sprite clips",group:"Animation",run:()=>openClips("Clips")},
    {id:"cutout-rigs",label:"Cutout rigs",group:"Animation",run:()=>openClips("Rigs")},
    ...(["Transitions","States & inputs","AI draft"] as const).map(p=>({id:"controller-"+p,label:p,group:"Animation · Controller",run:()=>openControllerSection(p)})),
    ...playPurposes.map(p=>({id:"playtest-"+p,label:p,group:"Playtest",keywords:p==="Issues"?"problems validate rules":"",run:()=>openPlay(p)})),
    {id:"animation-trace",label:"Animation trace",group:"Playtest",run:()=>openPlay("Live Trace","Animation")},
    {id:"rules-debugger",label:"Rules debugger",group:"Playtest",run:()=>openPlay("Live Trace","Rules")},
    {id:"play-campaign",label:"Play whole game",keywords:"Play campaign",group:"Playtest",disabled:playing,
      run:()=>{setPlayTarget("campaign");void action("Starting game",()=>play("campaign"));}},
    {id:"create-room",label:"New room",keywords:"New level",group:"Room · Rooms",run:()=>{openBuild("Rooms");openModal("level");}},
    {id:"room-inspector",label:"Room details",group:"Room · Rooms",run:revealRoomBackground},
    {id:"delete-room",label:"Delete room",group:"Room · Rooms",disabled:!doc||playing,run:()=>void action("Checking room references", reviewRoomDelete)},
    {id:"room-background",label:"Room background",group:"Room · Rooms",run:revealRoomBackground},
    {id:"paint-tiles",label:"Paint tiles",group:"Room · Tiles",run:()=>{openBuild("Tiles");chooseTool("paint");}},
    {id:"place-object",label:"Place object",group:"Room · Objects",run:()=>{openBuild("Objects");chooseTool("place");}},
    {id:"add-layer",label:"Add tile layer",group:"Room · Tiles",run:()=>{openBuild("Tiles");setModal("layer");}},
    ...(showAuthorAction?[{id:"author-ai",label:authorLabel,keywords:"author with AI",group:workflow,run:authorWithAI}]:[]),
    ...(["room","movement","tiles","objects","doors","clips","rules"] as const).map(p=>({id:"ai-"+p,label:"Revise "+p+" with AI",group:"AI authoring",run:()=>ask(p)})),
  ];
  if (adventureProject?.adventure) return <AdventureWorkspace key={adventureProject.path} project={adventureProject}
    onOpenScene={(path,target)=>open(path,false,target)}
    tutorialOpen={tutorialProject===adventureProject.path} setTutorialOpen={value=>setTutorialProject(value ? adventureProject.path : undefined)}
    firstPlayLabel={firstPlay?.label} onFirstPlay={()=>setFirstPlay(undefined)}
    onHome={()=>{setAdventureProject(null);setWorkspace("home");refreshHome();}}/>;
  const activeWorkflow=workflow;
  const toolSheetOpen=!home && !!game && !sceneEditor && workspace!=="settings";
  const sceneToolbar=doc && <>
            <div className="scene-tool-group">
              <button className="scene-room-button" title={"Room tree · "+doc.name} aria-label="Show room tree" aria-expanded={showSceneTree}
                onClick={()=>toggleSceneDock("tree")}><Icon name="layers" size={15}/><span>{doc.name}</span><Icon name="chev" size={11}/></button>
            </div>
            <div className="scene-tool-group">
              <button className="iconbtn" aria-label="Room files" title="Find artwork in Files & Sprites"
                onClick={showProjectAssets}><Icon name="asset" size={15}/></button>
              <button className="iconbtn" aria-pressed={showSceneInspector} aria-label="Inspector" title="Inspector"
                onClick={()=>toggleSceneDock("inspector")}><Icon name="settings" size={15}/></button>
            </div>
            <div className="scene-tool-group">
              <button className="iconbtn" aria-label="Undo" title="Undo (Ctrl+Z)" disabled={!!busy||(!undo.current.length&&!rulesView.current?.hasDraftHistory(true))}
                onClick={()=>void action("Undoing change",()=>sceneHistory(true))}><Icon name="undo" size={15}/></button>
              <button className="iconbtn" aria-label="Redo" title="Redo (Ctrl+Shift+Z)" disabled={!!busy||(!redo.current.length&&!rulesView.current?.hasDraftHistory(false))}
                onClick={()=>void action("Redoing change",()=>sceneHistory(false))}><Icon name="redo" size={15}/></button>
              <button className="iconbtn" aria-label="Duplicate selection" title="Duplicate selection (Ctrl+D)" disabled={!canDuplicateScene}
                onClick={()=>duplicateSceneItem()}><Icon name="copy" size={15}/></button>
            </div>
  </>;
  const branchDragType="application/x-liquidation-scene-branch";
  function changeParent(index:number,parent:number|null) {
    try {edit(draft=>reparentArtwork(draft,index,parent));}
    catch(error){notify(error instanceof Error?error.message:String(error));}
  }
  function branchTarget(event:React.DragEvent,parent:number|null) {
    const json=event.dataTransfer.getData(branchDragType);
    if(!json||!doc)return;
    event.preventDefault();event.stopPropagation();
    try {
      const source=JSON.parse(json);
      if(source.room===viewportKey && source.index!==parent && doc.world2d.entities[source.index]?.name===source.name)
        changeParent(source.index,parent);
    } catch { /* An external drag cannot identify a local branch. */ }
  }
  function acceptBranch(event:React.DragEvent) {
    if(event.dataTransfer.types.includes(branchDragType)){event.preventDefault();event.dataTransfer.dropEffect="move";}
  }
  const sceneTree=project && doc && config && state && (
          <nav className="scene-tree" aria-label="Room tree">
            <div className="scene-pane-heading"><b>Room tree</b><span className="grow"/>
              <button className="iconbtn" aria-label="New room" title="New room" onClick={()=>openModal("level")}><Icon name="plus" size={14}/></button>
              <button className="iconbtn" aria-label="Close room tree" title="Collapse room tree" onClick={()=>toggleSceneDock("tree")}><Icon name="close" size={14}/></button>
            </div>
            {config.levels.map(level=><button key={level.id} className="scene-tree-row"
              onDragOver={level.id===doc.id?acceptBranch:undefined} onDrop={level.id===doc.id?event=>branchTarget(event,null):undefined}
              aria-current={level.id===doc.id&&!viewportPick?"true":undefined} onClick={()=>{
                if(level.id===doc.id) {pickSceneItem(null,true);setScenePanel("inspector");}
                else void action("Opening room",()=>selectTreeRoom(level.id));
              }}><Icon name="map" size={14}/><span>{level.id===doc.id?doc.name:project.documents?.[level.id]?.name??level.id}</span></button>)}
            <TaskDisclosure scope="scene.tree" name="Artwork" defaultOpen>
              {sceneArtworkRows(doc).map(({index,depth})=>{
                const node=doc.world2d.entities[index];
                const item={kind:"entity",index} as const;
                const name=sceneItemName(item);
                return <div key={node.name??index} className="room-tree-entity" onDragOver={acceptBranch} onDrop={event=>branchTarget(event,index)}>
                  <button className="scene-tree-row" draggable style={depth?{paddingInlineStart:14+Math.min(depth,12)*12}:undefined}
                  onDragStart={event=>{event.dataTransfer.effectAllowed="move";event.dataTransfer.setData(branchDragType,JSON.stringify({room:viewportKey,index,name:node.name}));}}
                  {...sceneTreeActions(item)}
                  aria-current={viewportPick?.kind==="entity"&&viewportPick.index===index?"true":undefined}
                  onClick={()=>{
                    pickSceneItem({kind:"entity",index},true);setTool("select");
                    if (clipEditor && !animationOut && (node.kind==="rig" || node.kind==="sprite")) openEntityAnimation(index);
                  }}>
                  <Icon name={node.kind==="tile_layer"?"layers":"asset"} size={13}/><span>{name}</span></button>
                  <button type="button" className="room-tree-visibility" title="Toggle editor visibility"
                    aria-label={"Show "+(node.displayName??node.name??node.kind)+" in viewport"} aria-pressed={!hidden.has(index)}
                    onClick={()=>setHidden(previous=>{
                      const next=new Set(previous);
                      if(next.has(index)) next.delete(index); else next.add(index);
                      return next;
                    })}><Icon name={hidden.has(index)?"hidden":"visible"} size={13}/></button>
                </div>;})}
            </TaskDisclosure>
            {!!doc.world2d.colliders?.length && <TaskDisclosure scope="scene.tree" name="Collision shapes" defaultOpen>
              {doc.world2d.colliders.map((_,index)=><button key={index} className="scene-tree-row"
                {...sceneTreeActions({kind:"collider",index})}
                aria-current={viewportPick?.kind==="collider"&&viewportPick.index===index?"true":undefined}
                onClick={()=>{pickSceneItem({kind:"collider",index},true);setTool("select");}}>
                <Icon name="layers" size={13}/><span>{colliderLabel(doc,index)}</span></button>)}
            </TaskDisclosure>}
            <TaskDisclosure scope="scene.tree" name="Gameplay objects" defaultOpen>
              {doc.objects.map(object=><button key={object.id} className="scene-tree-row" aria-current={selectedPlacement?.id===object.id?"true":undefined}
                {...sceneTreeActions({kind:"object",id:object.id})}
                onClick={()=>{pickSceneItem({kind:"object",id:object.id},true);setTool("select");}}>
                <span className={"obj-dot "+object.kind}/><span>{object.displayName??(object.kind==="spawn"?"Spawn":object.id)}</span></button>)}
              {viewportOverlays(doc,state.story?.rooms[doc.id],{art:false,logic:true,collision:false})
                .filter(({item})=>item.kind!=="object"&&item.kind!=="entity")
                .filter(({item},i,rows)=>rows.findIndex(row=>sameViewportItem(row.item,item))===i)
                .map(({item,label})=><button key={JSON.stringify(item)} className="scene-tree-row" aria-current={sameViewportItem(viewportPick,item)?"true":undefined}
                  {...sceneTreeActions(item)}
                  onClick={()=>{pickSceneItem(item,true);setTool("select");}}><Icon name="rules" size={13}/><span>{label}</span></button>)}
            </TaskDisclosure>
          </nav>
  );
  const sceneViewport=project && doc && config && state && (
          <section aria-label="Scene viewport" className="scene-viewport">
            <MapCanvas key={viewportKey} stamp={stamp?brushSet?.stamps?.[stamp]:undefined} terrainBrush={terrainBrush} doc={doc} project={{...project,config,rigs:state.rigs}} build
              layer={layer} tile={tile} tool={tool} kind={kind} hidden={hidden} selected={selectedPlacement?.id??""}
              tools={selectedVisual?.kind==="tile_layer" || workspace==="level" && buildPurpose==="Tiles"?["select","paint","erase","fill","rectangle","pan"]:["select","pan"]}
              lockSpriteAspect={sceneryAspect} animationPreview={animationPreview} previewLift={selectedPlacement?.id===previewLift?previewLift:""}
              storyRoom={state.story?.rooms[doc.id]} sceneIds={state.story?sceneIds(doc,state.story.rooms[doc.id]??{}):undefined}
              onStoryCommit={room=>editStoryRoom(draft=>Object.assign(draft,room))}
              onStartingView={config.starter==="empty-2d"?frame=>edit(draft=>{
                if(frame){
                  const camera=draft.world2d.camera??={};
                  camera.position={x:frame.x,y:frame.y};
                  camera.zoom=540/frame.height;
                }else if(draft.world2d.camera){
                  delete draft.world2d.camera.position;
                  delete draft.world2d.camera.zoom;
                  if(!Object.keys(draft.world2d.camera).length)delete draft.world2d.camera;
                }
              }):state.story&&(config.starter==="sideview"||config.starter==="sideview-action")?frame=>editStoryRoom(room=>{
                if(frame)room.startingCamera={x:frame.x+frame.width/2,y:frame.y+frame.height/2,height:frame.height};
                else delete room.startingCamera;
              }):undefined}
                  storyPlacement={storyScene?storyPlacement:null} crossingPreview={storyScene?crossingPreview:""}
                  onStoryPlace={storyScene&&storyPlacement?position=>{
                    const kind=storyPlacement.kind;
                    if(kind==="crossing"&&!storyPlacement.near){setStoryPlacement({kind,near:position});return;}
                    const opposite=kind==="crossing"?storyPlacement.near:kind==="move-endpoint"?
                      state.story?.rooms[doc.id]?.depth?.crossings?.find(row=>row.id===storyPlacement.id)?.[storyPlacement.endpoint==="near"?"far":"near"]:undefined;
                    if(opposite?.x===position.x&&opposite.y===position.y){notify("Choose a different place for the other endpoint.");return;}
                    editStory(draft=>{
                      const room=draft.rooms[doc.id]??={};
                      let conversation=Object.keys(draft.conversations)[0];
                      if(!conversation && (kind==="npc"||kind==="inspection")) {
                        conversation="conversation-1";draft.conversations[conversation]=newConversation();
                      }
                      const id=placeStoryItem(room,position,storyPlacement,doc,storyEntities(doc,project.definition?.player),conversation);
                      if(id&&(kind==="npc"||kind==="inspection"))pickSceneItem({kind:"interaction",id},true);
                      if(id&&(kind==="crossing"||kind==="target"||kind==="pickup"))selectSceneItem(kind,id);
                    });
                    setStoryPlacement(null);
                  }:undefined}
              onSelect={()=>{}} onTool={setSceneTool} message={notify}
              onCommit={document=>{const current=live.current;if(current?.doc.id===document.id)commit({...current,doc:document});}}
              scene={{layers:viewportLayers,selection:viewportPick,selectionRef:sceneSelectionAccess,onSelect:pickSceneItem,camera:viewportCameras[viewportKey],
                toolbar:sceneToolbar,onAdd:()=>setSceneAddOpen(true),
                objectMenuRef:sceneObjectMenu,onRename:beginSceneRename,
                canDuplicate:canDuplicateSceneItem,onDuplicate:duplicateSceneItem,
                onCameraChange:camera=>setViewportCameras(old=>({...old,[viewportKey]:camera})),frameRequest,
                transform:viewportTransform,onTransform:value=>{setTool("select");setViewportTransform(value);},
                onLayersChange:changeViewportLayers,highlights:sceneHighlights,
                assetPlacement:placingSceneAsset ? {file:placingSceneAsset.file,cancel:()=>setSceneAssetPlacement(null)} : undefined,
                onDropAsset:(file,position)=>void action("Placing artwork",async()=>{
                  setSceneAssetPlacement(null);
                  const actor=placingSceneAsset?.file===file?placingSceneAsset.actor:undefined;
                  if(actor){
                    const level=live.current?.doc,node=level?.world2d.entities[actor.index];
                    if(!level||!node||node.name!==actor.name)return;
                    const parent=level.world2d.transforms[node.transform].parent;
                    const point=parent==null?position:worldTransform(level,parent).inverse().transformPoint(position);
                    if(!Number.isFinite(point.x)||!Number.isFinite(point.y))throw Error("The actor's parent transform cannot be inverted.");
                    edit(room=>{editableEntityPose(room,actor.index).position={x:point.x,y:point.y};});
                    pickSceneItem({kind:"entity",index:actor.index},true);
                    return;
                  }
                  await placeSceneAsset(file,position);
                })}}/>
          </section>
  );
  const sceneRemoval=viewportPick?.kind==="collider" ? <button type="button" onClick={()=>{
    edit(draft=>{draft.world2d.colliders!.splice(viewportPick.index,1);});pickSceneItem(null,true);
  }}>Remove collision shape</button>
    : selectedVisual ? sceneryDeleteControl(placedNode,selectedVisual.kind==="tile_layer"?"Delete tile layer":selectedVisual.kind==="rig"?"Delete rig placement":selectedVisual.kind==="scene_instance"?"Remove scene instance":"Delete sprite",{referencesFirst:true})
    : selectedPlacement&&!["spawn","goal"].includes(selectedPlacement.kind) ? <button type="button" onClick={()=>remove(selectedPlacement.id)}>Delete object</button>
    : null;
  const sceneInspector=project && doc && config && state && (
          <aside className="scene-inspector" aria-label="Room inspector">
            <div className="scene-pane-heading"><b>Inspector</b>
              <span className="scene-inspected-name">{viewportPick?sceneItemName(viewportPick):doc.name}</span>
              {viewportPick && viewportPick.kind!=="camera" &&
                <button className="iconbtn" aria-label="Rename object" title="Rename object (F2)" disabled={!!busy||playing}
                  onClick={()=>beginSceneRename(viewportPick)}><Icon name="art" size={14}/></button>}
              <span className="grow"/>
              <button className="iconbtn" aria-label="Close room inspector" title="Collapse room inspector" onClick={()=>toggleSceneDock("inspector")}><Icon name="close" size={14}/></button>
            </div>
            <div className="scene-inspector-body" key={JSON.stringify([viewportKey,viewportPick])}>
              {buildPurpose!=="Scene" && <PurposeTabs label="Room purposes" items={state.story?storyBuildPurposes:buildPurposes}
                value={buildPurpose} getLabel={roomPurposeLabel} onChange={p=>openBuild(p)}/>}
              {isMechanicItem(viewportPick)
                ? <RoomMechanicsInspector doc={doc} edit={edit} selection={viewportPick} art={mechanicArt} onRemove={removeMechanic}/>
                : <SceneProperties doc={doc} storyRoom={state.story?.rooms[doc.id]} selection={viewportPick} project={{...project,config,rigs:state.rigs}}
                aspectLocked={sceneryAspect} setAspectLocked={setSceneryAspect} edit={edit} editStory={editStoryRoom} openDetails={openSceneItemDetails}
                openArtwork={index=>{const texture=doc.world2d.entities[index]?.texture;if(texture) artwork(texture,"sprite sheet");}}
                openAnimation={openEntityAnimation}/>}
              {state.story && !fighterProject && (viewportPick?.kind==="interaction" ||
                (selectedVisual?.name && selectedVisual.name!==project.definition?.player && ["sprite","rig"].includes(selectedVisual.kind))) &&
                <StoryInteraction story={state.story} doc={doc} actor={selectedVisual} markerId={viewportPick?.kind==="interaction"?viewportPick.id:undefined}
                  change={editStory} openConversation={openConversationReference} openSequence={openSequenceReference}/>}
              {selectedVisual?.name && state.story?.combat && Object.entries(state.story.combat.fighters)
                .filter(([,fighter])=>(fighter.entity??"player")===selectedVisual.name)
                .map(([id,fighter])=><button key={id} onClick={()=>{setFighterRequest(previous=>({id,nonce:(previous?.nonce??0)+1}));setWorkspace("combat");}}>
                  Edit moves for {fighter.name || id}</button>)}
              {selectedPlacement?.kind==="checkpoint" && mechanicArt && graphicSlots("checkpoint").map(slot=>{
                const key=graphicKey(slot,selectedPlacement.id)!;
                return <MechanicGraphic key={key} access={mechanicArt} slot={slot} name="Checkpoint"
                  value={doc.mechanics?.graphics?.[key]??""} footprint={selectedPlacement}
                  builtIn={{kind:"checkpoint",values:{...selectedPlacement}}}
                  choose={file=>edit(draft=>writeGraphic(draft,key,file))}/>;
              })}
              {(selectedVisual?.kind==="tile_layer" || buildPurpose==="Tiles") && <TaskDisclosure scope="scene.inspector.tile" name="Paint tiles" defaultOpen>
                <TilePanel
                      terrainBrush={terrainBrush} setTerrainBrush={setTerrainBrush} share={shareTileSet}
                      updateTile={change=>updateTile(layer,tile,change)}
                      stamp={stamp} chooseStamp={chooseStamp} saveStamps={stamps=>editTileSet(layer,set=>{set.stamps=stamps;})}
                      reorder={delta=>editTileSet(layer,set=>{
                        set.tiles.forEach((slot,i)=>{slot.id??=i+1;});
                        const from=set.tiles.findIndex(slot=>slot.id===tile),to=from+delta;
                        if(from>=0&&to>=0&&to<set.tiles.length)set.tiles.splice(to,0,set.tiles.splice(from,1)[0]);
                      })}
                      doc={doc}
                      addLayer={()=>setModal("layer")}
                      layer={layer}
                      tile={tile}
                      setTile={id=>{setTile(id);setTool("paint");}}
                      edit={edit}
                      project={project}
                      rename={newName=>{
                        const oldName=doc.world2d.entities[layer].name??"",room=state.story?.rooms[doc.id];
                        if(newName&&newName!==oldName&&room&&sceneIds(doc,room).includes(newName)){
                          notify("Choose a name that is unused in this room.");return;
                        }
                        edit(d=>{d.world2d.entities[layer].name=newName;},room?.depth?.tiles?.[oldName]?draft=>renamePathMember(draft,"tiles",oldName,newName):undefined);
                      }}
                    />
              </TaskDisclosure>}
              {(selectedPlacement || buildPurpose==="Objects") && <ObjectPanel
                      doc={doc}
                      project={{ ...project, config }}
                      id={selectedPlacement?.id??""}
                      kind={kind}
                      setKind={setKind}
                      select={id=>pickSceneItem(id?{kind:"object",id}:null)}
                      edit={edit}
                      related={(id) => openRules(doc.id + "/" + id)}
                      rename={(id, newId) => {
                        const room=state.story?.rooms[doc.id];
                        if(room&&sceneIds(doc,room).includes(newId)){notify("Choose an ID that is unused in this room.");return true;}
                        if(!referencesObject(doc.id,id)&&room?.depth?.objects?.[id]){
                          edit(d=>{d.objects.find(o=>o.id===id)!.id=newId;},draft=>renamePathMember(draft,"objects",id,newId));
                          pickSceneItem({kind:"object",id:newId},true);return true;
                        }
                        if (!referencesObject(doc.id, id)) return false;
                        setManageRef({ room: doc.id, id, newId, mode: "rename" });
                        return true;
                      }}
                      place={() => setTool("place")}
                      previewing={previewLift === selected && !!selected}
                      togglePreview={() => setPreviewLift(previewLift === selected ? "" : selected)}
                    />}
              {!viewportPick && buildPurpose!=="Objects" && buildPurpose!=="Tiles" && <>
                <TaskDisclosure scope="scene.inspector.room" name="Room details" defaultOpen summary={doc.width+" × "+doc.height}>
                  <RoomSize key={doc.id+"/"+doc.width+"/"+doc.height} doc={doc} resize={(w,h)=>void action("Resizing room",()=>resizeRoom(w,h))}/>
                  {playRoom}
                  <button disabled={!!busy || playing} onClick={()=>void action("Checking room references",reviewRoomDelete)}>Delete room</button>
                </TaskDisclosure>
                <TaskDisclosure scope="scene.inspector.room" name="Background" summary={background?.split("/").pop()}>{backgroundFields}</TaskDisclosure>
                {state.story && <section className="story-scene-inspector"><StoryRoom key={doc.id} doc={doc} story={state.story} player={project.definition?.player} flags={storyFlags}
                  rules={rulesView.current?.currentDraft()?.rules ?? project.rules} openRule={openRuleReference} openSequence={openSequenceReference}
                  change={editStoryRoom} placement={storyPlacement} onPlace={mode=>{setCrossingPreview("");setStoryPlacement(mode);}}
                  starter={project.config.starter} selected={sceneSelection} onSelect={selectSceneItem} preview={crossingPreview} onPreview={setCrossingPreview}/></section>}
                <RoomMechanicsInspector doc={doc} edit={edit}/>
                <button onClick={authorWithAI}><Icon name="sparks" size={14}/> {authorLabel}</button>
              </>}
              {(!viewportPick || eventSource) && <TaskDisclosure scope={"scene.inspector."+(eventSource?.kind??"room")} name="Events" defaultOpen={eventSource?.kind==="zone" || eventSource?.kind==="trigger"}>
                <div ref={showSceneInspector||inspectorOut?setSceneEventsHost:undefined}/>
              </TaskDisclosure>}
              <TaskDisclosure scope={"scene.inspector."+(eventSource?.kind??"room")} name="Script hooks">
                <div className="scene-inspector-actions">
                  <button type="button" onClick={()=>{routeRule("State");setRuleLocation(old=>({...old,statePurpose:"Hooks"}));}}>Open registered hooks</button>
                </div>
              </TaskDisclosure>
              {!viewportPick&&<NavigationRegions data={doc.world2d.navigation} bounds={{x:0,y:0,width:doc.width,height:doc.height}}
                update={change=>edit(d=>change(d.world2d.navigation??={regions:[],links:[]}))}/>}
              {viewportPick && <TaskDisclosure scope={"scene.inspector."+(selectedVisual?.kind??selectedPlacement?.kind??viewportPick.kind)} name="Collision">
                <div className="scene-inspector-section">
                  <label className="scene-inspector-toggle">
                    <input type="checkbox" checked={viewportLayers.collision}
                      onChange={event=>changeViewportLayers({...viewportLayers,collision:event.target.checked})}/>
                    Show collision shapes
                  </label>
                  {selectedVisual && ["sprite","rig"].includes(selectedVisual.kind) && <>
                    <div className="scene-inspector-actions">
                      <button type="button" onClick={()=>addSceneCollider(placedNode,"solid")}>Add collider</button>
                      <button type="button" onClick={()=>addSceneCollider(placedNode,"trigger")}>Add trigger</button>
                      {(selectedVisual.name===project.definition?.player || Object.values(state.story?.combat?.fighters??{}).some(f=>f.entity===selectedVisual.name))
                        && !doc.world2d.colliders?.some(c=>c.entity===sceneSlot(doc,placedNode) && (c.role==="character"||c.body)) &&
                        <button type="button" onClick={()=>addSceneCollider(placedNode,"character")}>Edit character body</button>}
                    </div>
                    {selectedVisual.name && <div className="scene-inspector-actions">
                      <button type="button" disabled={!!busy||playing}
                        onClick={()=>void action("Starting contact playtest",()=>play("current",undefined,undefined,selectedVisual.name))}>Play with contact overlay</button>
                    </div>}
                  </>}
                </div>
              </TaskDisclosure>}
              {((selectedVisual?.name && selectedVisual.kind!=="scene_instance") || selectedVisual?.scene_asset) &&
                <div className="scene-inspector-actions" role="group" aria-label="Reusable scene">
                  {selectedVisual.name && selectedVisual.kind!=="scene_instance" && <button type="button"
                    onClick={()=>void action("Saving reusable scene",()=>saveSceneBranch(placedNode))}>
                    {Object.values(project.sceneAssets??{}).some(asset=>asset.source?.room===doc.id&&asset.source.entity===selectedVisual.name)?"Update reusable scene":"Save branch as reusable scene"}
                  </button>}
                  {selectedVisual.scene_asset && <button type="button" onClick={()=>editProjectAsset(selectedVisual.scene_asset!)}>Edit reusable scene source</button>}
                </div>}
              {(selectedPlacement || selectedVisual?.kind==="tile_layer" || selectedVisual?.kind==="sprite") &&
                <TaskDisclosure scope="scene.inspector" name="AI tools"><div className="author-tools">
                  {selectedPlacement && (()=>{
                    const role=({goal:"bell_tower",hazard:"vent",solid:"platform",lift:"platform",oneway:"platform"} as Record<string,string>)[selectedPlacement.kind]??selectedPlacement.kind;
                    return config.art?.[role] && <button onClick={()=>artwork(config.art![role],"prop")}>Revise object art</button>;
                  })()}
                  <button onClick={()=>ask(selectedPlacement?(selectedPlacement.kind==="door"?"doors":"objects"):selectedVisual?.tileset?"tiles":"clips",selectedPlacement?.id??selectedVisual?.name)}>
                    {selectedPlacement?"Revise objects":selectedVisual?.tileset?"Revise tile region":"Revise clips"}</button>
                  {selectedVisual?.tileset && <button onClick={()=>artwork(selectedVisual.tileset!.texture,"tileset")}>Revise tileset art</button>}
                  {selectedVisual?.kind==="sprite" && selectedVisual.texture && !selectedVisual.region && !selectedVisual.clips && !selectedVisual.animation_controller && selectedVisual.name &&
                    doc.world2d.entities.filter(n=>n.name===selectedVisual.name).length===1 &&
                    <button onClick={()=>generatePlacedArtwork({kind:"replace-sprite",room:doc.id,entity:selectedVisual.name!,source:selectedVisual.texture!})}>Generate replacement artwork</button>}
                </div></TaskDisclosure>}
              {sceneRemoval && <div className="scene-inspector-removal">{sceneRemoval}</div>}
            </div>
          </aside>
  );
  const sceneActions=project && config && doc && sceneAddOpen && <SceneActionDialog dismiss={()=>setSceneAddOpen(false)} actions={[
            {label:"Mechanics",group:"Logic",icon:"rules",run:()=>routeRule("Mechanics")},
            {label:"Artwork or rig",group:"Artwork",icon:"asset",run:()=>{showProjectAssets();revealViewportLayer("art");}},
            {label:"Import background",group:"Artwork",icon:"upload",run:()=>void action("Importing background",importRoomBackground)},
            {label:"Generate background",group:"Artwork",icon:"sparks",run:()=>generatePlacedArtwork({kind:"background",room:doc.id})},
            {label:"Tile layer",group:"Artwork",icon:"layers",run:()=>setModal("layer")},
            ...(project.definition?.kinds??objectKinds(config)).map(k=>({label:k==="zone"?"Trigger zone":k[0].toUpperCase()+k.slice(1),
              group:"Gameplay",icon:k==="zone"?"rules":"place",run:()=>{setScenePanel(null);placeInScene(k);}})),
          ]}/>;
  const animationActive=workspace==="animation"||animationOut||previewOut;
  const actors=(doc?.world2d.entities??[]).flatMap((node,index)=>node.kind==="sprite"||node.kind==="rig"?[{node,index,name:node.name??"Actor "+(index+1)}]:[]);
  const actor=actors.find(row=>row.name===animationLocation.actor)??actors.find(row=>row.index===sprite)??actors.find(row=>row.name===(project?.definition?.player??"player"))
    ??actors.find(row=>row.node.kind==="rig"||Object.keys(row.node.clips??{}).length>0)??actors[0];
  const chooseActor=(index:number)=>{
    if(index===-1){clipTab.current="Rigs";setRigLibraryOpen(true);return;}
    const node=live.current?.doc.world2d.entities[index];if(!node)return;
    setRigLibraryOpen(false);clipTab.current=node.kind==="rig"?"Rigs":"Clips";
    setSprite(index);setAnimationLocation(old=>({...old,actor:node.name??"Actor "+(index+1),clip:node.initial_clip,frame:undefined,combat:undefined}));
  };
  function renderSimulationPreview(art:ReactNode,transport:ReactNode){
    return <FloatingDock id="animation-preview" title="Animation preview" className="workbench-preview">
      <div className="clip-stage-art">{art}</div>{transport}</FloatingDock>;
  }
  function renderClipPreview(art:ReactNode,transport:ReactNode){
    return <FloatingDock id="animation-preview" title="Animation preview" className="workbench-preview"
      actions={<PurposeTabs label="Preview view" items={["Artwork","In scene"] as const} value={animationView} onChange={setAnimationView}/>}>
      <div className="clip-stage-art" hidden={animationView!=="Artwork"}>{art}</div>
      {animationView==="In scene"&&project&&doc&&state&&<div className="animation-map-preview"><MapCanvas independent
        doc={doc} project={{...project,config:state.config,rigs:state.rigs}} layer={layer} tile={tile} tool="pan" kind={kind}
        tools={["pan"]} selected="" previewLift="" hidden={hidden} animationPreview={animationPreview}
        onSelect={()=>{}} onCommit={()=>{}} onTool={()=>{}} message={notify}/></div>}
      {transport}</FloatingDock>;
  }
  const renderController=(trace=false)=>project&&doc&&state&&(<AnimationWorkspace key={"animation:"+project.path} project={project} doc={doc} rigs={state.rigs??{}}
          onEditClips={(index,clip)=>{if(index<0){openBuild("Assets");return;}
            setSprite(index);setAnimationLocation(old=>({...old,clip,actor:doc.world2d.entities[index].name??"Actor "+(index+1)}));
            openClips(doc.world2d.entities[index]?.kind==="rig"?"Rigs":"Clips");}}
          controllers={state.controllers??{}} renderPreview={trace?undefined:renderSimulationPreview} location={trace?{...animationLocation,section:"Playtest trace"}:{...animationLocation,actor:actor?.name??animationLocation.actor}} setLocation={v=>{
            const index=doc.world2d.entities.findIndex((n,i)=>(n.name??"Actor "+(i+1))===v.actor);
            if(index>=0)setSprite(index);
            if(v.section!=="Playtest trace" && v.section!=="Preview") lastControllerSection.current=v.section;
            setAnimationLocation(v);
          }}
          visible={trace||animationActive} dirty={dirty} save={save} notice={notify}
          changeRoom={async room=>{await switchLevel(room); setWorkspace(trace?"playtest":"animation");}}
          change={fn=>{
            const s=live.current; if(!s)return;
            const next=clone(s); next.controllers??={}; fn(next.doc,next.controllers); commit(next);
          }}
          history={step} canUndo={!!undo.current.length} canRedo={!!redo.current.length}
          playDebug={async()=>{await save(); const message=await invoke<string>("play",{level:doc.id,debug:true}); setPlaying(true); notify(message);}}
          activity={running=>activity("text",running)}
        />);
  const spriteTools=!rigLibraryOpen&&actor?.node.kind==="sprite"&&doc&&<TaskDisclosure scope="animation.actor" name="AI tools">
    <div className="author-tools">
      <button onClick={()=>ask("clips",actor.node.name)}>Revise clips</button>
      {actor.node.texture&&<button onClick={()=>artwork(actor.node.texture!,"sprite sheet")}>Revise sprite sheet</button>}
      {actor.node.name&&actor.node.texture&&!actor.node.region&&!actor.node.clips&&!actor.node.animation_controller&&
        actors.filter(a=>a.name===actor.name).length===1&&<button onClick={()=>generatePlacedArtwork({
          kind:"replace-sprite",room:doc.id,entity:actor.name,source:actor.node.texture!})}>Generate replacement artwork</button>}
    </div></TaskDisclosure>;
  function renameAnimationClip(index:number,from:string,to:string) {
    if(!doc)return;
    void action("Renaming animation clip",async()=>{
      await save();
      const result=await invoke<{project:Project;undoId:string}>("renameAnimationClip",{
        level:doc.id,index,actor:doc.world2d.entities[index].name,from,to,
      });
      undo.current.push({transaction:result.undoId});redo.current=[];
      init(result.project,result.project.document,result.project.config,true);
      if(animationOut)setMainWorkspace(workspace);else setWorkspace("animation");
      rememberClip(to,index);
      notify("Animation clip and references renamed.");
    });
  }
  const workbench={actorTools:<></>,renderPreview:renderClipPreview,renameClip:renameAnimationClip};
  async function changeAnimationRoom(room:string){
    const foreground=workspace;
    await switchLevel(room);
    if(animationOut)setMainWorkspace(foreground);else setWorkspace("animation");
  }
  const animationContent=(animationActive||animationMounted)&&project&&doc&&state&&<div className="room-animation-workbench">
    <header className="workbench-bar"><PurposeTabs label="Animation purposes" items={animationPurposes} value={animationPurpose}
      getLabel={p=>p==="Preview"?"Simulate":p} onChange={openAnimation}/>
      {animationPurpose==="Clips & Poses"&&<><label>Room<select aria-label="Animation room" value={doc.id} onChange={e=>{const room=e.target.value;void action("Opening room",()=>changeAnimationRoom(room));}}>
        {project.config.levels.map(l=><option key={l.id} value={l.id}>{project.documents?.[l.id]?.name??l.id}</option>)}</select></label>
      <label>Actor<select aria-label="Actor" value={rigLibraryOpen?-1:actor?.index??""} onChange={e=>chooseActor(Number(e.target.value))}>
        {actors.map(a=><option key={a.index} value={a.index}>{a.node.displayName||a.name}</option>)}<option value={-1}>Place a rig</option></select></label>
        {!rigLibraryOpen&&actor&&<button disabled={!!busy||playing} onClick={()=>{
          openBuild("Scene");pickSceneItem({kind:"entity",index:actor.index},true);setScenePanel(null);
          setSceneAssetPlacement({viewport:viewportKey,file:actor.name,actor:{index:actor.index,name:actor.node.name}});
          revealAfterNavigation(()=>document.querySelector<HTMLElement>(".scene-viewport canvas"));
        }}>Place actor in room</button>}{spriteTools}</>}
    </header>
      {animationPurpose==="Clips & Poses" && animationLocation.combat && <div className="classic-purpose-bar" aria-label="Combat move">
        <button onClick={()=>setWorkspace("combat")}>Back to combat move</button>
        <span>{animationLocation.combat.label}</span>
        {animationLocation.combat.training && <button disabled={!!busy||playing}
          onClick={()=>trainCombatMove(animationLocation.combat!)}>Train this move</button>}
      </div>}

    {animationPurpose==="Clips & Poses" ? rigLibraryOpen||actor?.node.kind==="rig" ?
      <RigPanel workbench={workbench} doc={doc} project={{...project,rigs:state.rigs,controllers:state.controllers,story:state.story}}
        index={rigLibraryOpen?-1:actor?.index??-1} select={chooseActor} initialClip={animationLocation.clip} onClip={rememberClip} openAnimationUse={openAnimationUse}
        preview={animationView==="In scene"?setAnimationPreview:undefined} art={target=>artwork(target,"rig part")}
        change={fn=>{if(!live.current)return;const next=clone(live.current);next.rigs??={};fn(next.doc,next.rigs);commit(next);}}/>
      : actor ? <ClipsPanel key={doc.id+"/"+actor.index} workbench={workbench} doc={doc} project={{...project,config:state.config,story:state.story,controllers:state.controllers}}
        srcIndex={actor.index} setSrcIndex={chooseActor} initialClip={animationLocation.clip} initialFrame={animationLocation.frame}
        onClip={rememberClip} onFrame={frame=>setAnimationLocation(old=>old.frame===frame?old:{...old,frame})}
        preview={animationView==="In scene"?setAnimationPreview:undefined}
        edit={edit} snapshot={snapshot} openAnimationUse={openAnimationUse} notify={notify}/>
      : <p className="empty">Place a sprite or rig in this room to animate it.</p>
      : renderController()}
      {project&&doc&&<PropertyTimeline key={doc.id} project={{...project,rigs:state.rigs}} timeline={doc.world2d.timeline}
        entities={previewSceneBranches(doc,project.sceneAssets).level.world2d.entities} lights={doc.world2d.rendering?.lights}
        preview={timeline=>invoke("materialCamera",{projectPath:project.path,level:doc.id,
          document:{...doc,world2d:{...doc.world2d,timeline}},hudDefaults:Object.fromEntries(hudVariables.map(v=>[v.id,v.default]))})}
        update={change=>edit(d=>change(d.world2d.timeline??={duration:2,loop:true,tracks:[]}))}/>}
  </div>;
  const playtestRulesSection=playPurpose==="Issues" || playPurpose==="Scenarios" ? playPurpose :
    playPurpose==="Live Trace" && tracePurpose==="Rules" ? "Debugger" : null;
  const showGameplayRules=lastGameplay.current==="rules" && (gameplayOut || workspace==="rules");
  const showPlaytestRules=!!playtestRulesSection && (playOut || workspace==="playtest");
  const rulesEditor=project && (rulesMounted || state?.story || showGameplayRules || showPlaytestRules) && (
        <RulesWorkspace
          ref={rulesView}
          problemRequest={ruleProblem}
          key={"rules:"+project.path}
          project={{...project,rigs:state?.rigs??project.rigs,controllers:state?.controllers??project.controllers,
            story:state?.story??project.story,storyPresets:state?.storyPresets??project.storyPresets}}
          levelDraft={dirty && doc && config ? { document: doc, config,rigChanges:rigChanges(project.rigs,state?.rigs),tileSetChanges:resourceChanges(project.tileSets,state?.tileSets),
            controllerChanges:controllerChanges(project.controllers,state?.controllers),
            storyChanges:state?.story && project.story ? {before:project.story,after:state.story,beforePresets:project.storyPresets??[],presets:state.storyPresets??[]} : undefined } : undefined}
          location={ruleLocation}
          setLocation={setRuleLocation}
          room={doc?.id ?? project.activeLevel}
          mechanics={doc&&config?nativeMechanics(config,doc,state?.story):[]}
          applyMechanic={applyMechanic}
          mechanicArt={mechanicArt}
          mechanicInputs={mechanicInputs}
          setPlaying={setPlaying} openSection={routeRule}
          openIssues={()=>openPlay("Issues")}
          openSequence={openSequenceReference} createSequence={()=>{
            const id=uid("sequence",Object.keys(live.current!.story!.sequences));
            editStory(draft=>{draft.sequences[id]=[{kind:"wait",seconds:0.5}];});return id;
          }}
          gameplayHost={gameplayRulesHost} playtestHost={playtestRulesHost}
          gameplayVisible={showGameplayRules} playtestVisible={showPlaytestRules} playtestSection={playtestRulesSection}
          sceneEvents={sceneEventsHost?{target:sceneEventsHost,object:eventSource,openRule:openRuleReference,
            showTarget:(room,id)=>action("Selecting rule target",()=>showSceneTarget(room,id)),highlights:setSceneHighlights}:undefined}
          selection={ruleSelection}
          updated={acceptRuleSave}
          ask={(s) => ask("rules", s)}
          dirty={setRulesDirty}
          notice={notify}
          history={step}
          canUndo={!!undo.current.length}
          canRedo={!!redo.current.length}
          showObject={(room,id)=>action("Selecting rule target",()=>showSceneTarget(room,id))}
          retarget={(room, id) => setManageRef({ room, id, newId: id, mode: "rename" })}
        />
      );
  function roomToolContent(owner:"Playtest"|"Gameplay"){
    const gameplay=owner==="Gameplay", playtest=owner==="Playtest";
    const workspace:StudioLocation["workspace"]=gameplay?lastGameplay.current:playtest?"playtest":"level";
    const workflow=owner;
    return <div className="room-editor-task workspace-shell-split">
      {!home && game && <aside className="workspace-nav-rail" aria-label={owner+" navigation"}>
        <div className="workspace-rail-section">
          <span className="workspace-rail-heading">{gameplay?"Systems & Story":"Testing"}</span>
          {workflow==="Gameplay" && <PurposeTabs label="Gameplay purposes" items={state?.story?["Mechanics","Rules","Conversations","Sequences","Combat","Interface","Audio","World Map"] as const:["Mechanics","Rules","Interface","Audio","World Map"] as const}
            value={workspace==="conversations"?"Conversations":workspace==="sequences"?"Sequences":workspace==="combat"?"Combat":workspace==="interface"?"Interface":workspace==="audio"?"Audio":workspace==="worldmap"?"World Map":ruleLocation.section==="Mechanics"?"Mechanics":"Rules"}
            onChange={v=>v==="Mechanics"?routeRule("Mechanics"):v==="Rules"?routeRule(lastRulePurpose.current==="Mechanics"?"Event sheet":lastRulePurpose.current):setWorkspace(v==="Conversations"?"conversations":v==="Sequences"?"sequences":v==="Combat"?"combat":v==="Interface"?"interface":v==="Audio"?"audio":"worldmap")}/>}
          {workflow==="Playtest" && <PurposeTabs label="Playtest purposes" items={playPurposes} value={playPurpose} onChange={p=>openPlay(p)}/>}
        </div>
        {workflow==="Gameplay" && <div className="workspace-rail-section workspace-rail-footer">
          <span className="workspace-rail-heading">Room Dock</span>
          <button type="button" className="workspace-rail-action" onClick={()=>panels.openPanel("hud")}><Icon name="asset" size={14}/>{panelLabels.hud}</button>
        </div>}
        {showAuthorAction && owner===activeWorkflow && <div className="workspace-rail-section workspace-rail-footer">
          <button type="button" className="workspace-rail-action classic-ai" title={authorLabel+" with AI"} onClick={authorWithAI}><Icon name="sparks" size={14}/>{authorLabel}</button>
        </div>}
      </aside>}
      <div className="workspace-main-stage">
      {playtest&&<>
        {playPurpose==="Live Trace" ? <div className="workspace-trace-bar"><PurposeTabs label="Trace source" items={["Rules","Animation"] as const} value={tracePurpose} onChange={t=>openPlay("Live Trace",t)}/></div> : null}
      {game && project && <section key={"run:"+project.path} hidden={(!playOut&&workspace!=="playtest")||playPurpose!=="Run"} className="classic-task-surface pt-run-surface">
        <PlaytestHub
          roomName={doc?.name ?? project.activeLevel}
          gameTitle={config?.title ?? project.name}
          hasStartMenu={Boolean(state?.gameUi?.screens?.start?.enabled)}
          fighterProject={Boolean(fighterProject)}
          playing={playing}
          disabled={!!busy || playing || !!dismiss || !!recovery}
          playSelection={playSelection}
          playTargetName={playTargetName ?? ""}
          playLabel={playLabel}
          onSelectTarget={value => { setPlayTarget(value); setMatchPlayMode("preset"); }}
          onPlay={target => {
            if (target) {
              setPlayTarget(target);
              setMatchPlayMode("preset");
              void action("Starting playtest", () => play(target));
            } else {
              playSelected();
            }
          }}
          levels={(config?.levels ?? []).map(l => ({ id: l.id, name: project.documents?.[l.id]?.name ?? l.id }))}
          currentRoomId={doc?.id ?? project.activeLevel}
          encounters={Object.entries(encounters).map(([id, enc]) => ({ id, name: enc.name?.trim() || id }))}
          matches={Object.entries(matches).map(([id, m]) => ({ id, name: m.name?.trim() || id }))}
          presets={(state?.storyPresets ?? []).map(p => ({ id: p.id, name: p.name.trim() || p.id }))}
          matchModeControl={fighterProject && activeMatch ? (
            <label className="field">Playtest mode<select aria-label="Playtest mode" value={matchPlayMode} disabled={!!busy || playing}
              onChange={event => setMatchPlayMode(event.target.value as MatchMode | "preset")}>
              <option value="preset">Use match preset</option>
              <option value="solo">Versus AI</option>
              <option value="local">Local versus</option>
              <option value="training">Training</option>
            </select></label>
          ) : undefined}
          storyPresetsEditor={!fighterProject && state?.story && doc ? (
            <StoryPresets presets={state.storyPresets ?? []} documents={{ ...project.documents, [doc.id]: doc }} flags={storyFlags}
              current={doc.id} selected={storyPreset} select={setStoryPreset} edit={editStoryPresets} disabled={!!busy || playing}
              play={id => { setPlayTarget("preset:" + id); void action("Starting preset", () => play("preset:" + id)); }} />
          ) : undefined}
          draftChecks={
            <DraftChecks run={checkCurrentDraft} request={checkRequest} publish={publish} disabled={!!busy} revision={(workspace === "playtest" || playOut) && playPurpose === "Run" ? JSON.stringify([state, project.ruleRevision, rulesDirty && rulesView.current?.currentDraft(), project.assets]) : ""}
              description="Validate rooms, assets and rules, then run the scenarios using your current edits." />
          }
        />
      </section>}
{(workspace==="playtest"&&(playOut||activeWorkflow==="Playtest")&&playPurpose==="Live Trace"&&tracePurpose==="Animation")&&renderController(true)}</>}
      {gameplay&&<>
        {state?.story && project && doc && <>
        <section key={"conversations:"+project.path} hidden={workspace!=="conversations"} className="classic-task-surface story-workspace">
          <div className="story-history"><button disabled={!undo.current.length} onClick={()=>void action("Undoing change",()=>step(true))}>Undo</button>
            <button disabled={!redo.current.length} onClick={()=>void action("Redoing change",()=>step(false))}>Redo</button></div>
          <StoryConversations story={state.story} flags={storyFlags} change={editStory} activity={running=>activity("text",running)}
            conversationRequest={conversationRequest} onSelection={setConversationSelection}
            openSequence={openSequenceReference} openInteraction={openInteractionReference}/>
        </section>
        <section key={"sequences:"+project.path} hidden={workspace!=="sequences"} className="classic-task-surface story-workspace">
          <div className="story-history"><button disabled={!undo.current.length} onClick={()=>void action("Undoing change",()=>step(true))}>Undo</button>
            <button disabled={!redo.current.length} onClick={()=>void action("Redoing change",()=>step(false))}>Redo</button></div>
          <StorySequences story={state.story} documents={{...project.documents,[doc.id]:doc}} sounds={project.storySounds??[]}
            sequenceRequest={sequenceRequest} openInteraction={openInteractionReference} onSelection={setSequenceSelection}
            rules={rulesView.current?.currentDraft()?.rules??project.rules} openRule={openRuleReference}
            openConversation={openConversationReference} openEncounter={openEncounterReference}
            importSound={importStoryAudio} change={editStory}/>
        </section>
        <section key={"combat:"+project.path} hidden={workspace!=="combat"} className="classic-task-surface story-workspace">
          <div className="story-history"><button disabled={!undo.current.length} onClick={()=>void action("Undoing change",()=>step(true))}>Undo</button>
            <button disabled={!redo.current.length} onClick={()=>void action("Redoing change",()=>step(false))}>Redo</button></div>
          <StoryCombat story={state.story} documents={{...project.documents,[doc.id]:doc}} activeRoom={doc.id} flags={storyFlags}
            rules={rulesView.current?.currentDraft()?.rules ?? project.rules} openRule={openRuleReference} openSequence={openSequenceReference}
            encounterRequest={encounterRequest}
            fighterRequest={fighterRequest}
            rigs={state.rigs??{}} project={{...project,config:state.config}} change={editStory} disabled={!!busy||playing}
            openRoom={id=>void action("Opening arena room",async()=>{await switchLevel(id);openBuild("Objects");})}
            editArt={(id,index,clip,combat,frame)=>void action("Opening animation clip",async()=>{
              await switchLevel(id);
              const actor=live.current?.doc.world2d.entities[index];
              openClips(actor?.kind==="rig"?"Rigs":"Clips");
              setSprite(index);
              setAnimationLocation(old=>({...old,clip,frame,combat,actor:actor?.name??"Actor "+(index+1)}));
            })} importSound={importStoryAudio}
            trainMove={fighterProject ? trainCombatMove : undefined}
            play={fighterProject?undefined:id=>{setPlayTarget("battle:"+id);void action("Starting fight",()=>play("battle:"+id));}}
            playMatch={fighterProject?(id,mode)=>{
              setPlayTarget("match:"+id);setMatchPlayMode(mode??"preset");void action("Starting match",()=>play("match:"+id,mode));
            }:undefined}/>
        </section>
      </>}
        {project && doc && config && (
          <section key={"interface:" + project.path} hidden={workspace !== "interface"} className="classic-task-surface story-workspace interface-workspace">
            <div className="story-history">
              <button disabled={!undo.current.length} onClick={() => void action("Undoing change", () => step(true))}>Undo</button>
              <button disabled={!redo.current.length} onClick={() => void action("Redoing change", () => step(false))}>Redo</button>
            </div>
            <GameInterfaceWorkspace
              project={{ ...project, config }}
              roomId={doc.id}
              roomName={doc.name}
              roomBackdropUrl={(() => {
                const sprites = doc.world2d.entities
                  .filter(e => e.kind === "sprite" && e.texture)
                  .slice()
                  .sort((a, b) => (a.layer ?? 0) - (b.layer ?? 0));
                const bg = roomBackground(doc) ?? sprites.find(e => (e.layer ?? 0) <= 0) ?? sprites[0];
                return bg?.texture ? project.assetURLs[bg.texture] : undefined;
              })()}
              value={state?.gameUi ?? defaultGameUi(config.title)}
              onChange={editGameUi}
              variables={hudVariables}
              sounds={project.storySounds ?? []}
              fonts={project.uiFonts ?? state?.gameUi?.fonts ?? []}
              onFontsUpdated={onUiFontsUpdated}
              onImportArtwork={() => void action("Importing artwork", importArtwork)}
              onImportSound={importUiAudio}
              onEditVariables={() => {
                routeRule("State");
                setRuleLocation(old => ({ ...old, statePurpose: "Variables" }));
              }}
              renderRoomHud={() => (
                <HudEditor
                  key={project.path + "|" + doc.id + "|room-custom"}
                  project={project}
                  roomName={doc.name}
                  value={doc.world2d.rendering}
                  selectedAsset={asset}
                  variables={hudVariables}
                  supportsHealth={!fighterProject}
                  supportsVariables={!fighterProject}
                  healthMaximum={hasRoomHealth ? roomMechanics?.combat?.health ?? 5 : undefined}
                  onCreateVariable={name => createVariable(name, "int")}
                  onChange={value => edit(d => { d.world2d.rendering = value; })}
                  onImport={() => void action("Importing artwork", importArtwork)}
                  onEditVariables={() => {
                    routeRule("State");
                    setRuleLocation(old => ({ ...old, statePurpose: "Variables" }));
                  }}
                />
              )}
            />
          </section>
        )}
        {project && doc && config && (
          <section key={"audio:" + project.path} hidden={workspace !== "audio"} className="classic-task-surface story-workspace interface-workspace">
            <div className="story-history">
              <button disabled={!undo.current.length} onClick={() => void action("Undoing change", () => step(true))}>Undo</button>
              <button disabled={!redo.current.length} onClick={() => void action("Redoing change", () => step(false))}>Redo</button>
            </div>
            <AudioWorkspace
              project={{ ...project, config }}
              value={state?.gameUi ?? defaultGameUi(config.title)}
              onChange={editGameUi}
              sounds={project.storySounds ?? []}
              levels={config.levels.map(l => ({ id: l.id, name: project.documents?.[l.id]?.name ?? l.id }))}
              onImportSound={importUiAudio}
            />
          </section>
        )}
        {project && doc && config && (
          <section key={"worldmap:" + project.path} hidden={workspace !== "worldmap"} className="classic-task-surface story-workspace interface-workspace">
            <WorldMapGraph
              projectPath={project.path}
              config={config}
              documents={{ ...project.documents, [doc.id]: doc }}
              activeRoomId={doc.id}
              assetURLs={project.assetURLs}
              onSelectRoom={roomId => void action("Opening room", async () => { await switchLevel(roomId); openBuild("Scene"); })}
              onNewRoom={() => openModal("level")}
              onSetStartRoom={roomId => {
                if (!live.current) return;
                commit({ ...live.current, config: { ...live.current.config, startLevel: roomId } });
              }}
            />
          </section>
        )}
      </>}
      {gameplay && <div className="room-rule-outlet" ref={setGameplayRulesHost} hidden={!showGameplayRules}/>}
      {playtest && <div className="room-rule-outlet" ref={setPlaytestRulesHost} hidden={!showPlaytestRules}/>}
      </div>
    </div>;
  }
  const artContent=project && (artMounted||artOut) && (
        <div style={{ display: workspace === "art"||artOut ? "flex" : "none", flex: 1, minHeight: 0 }}>
          <Art
            key={project.path}
            project={{...project,config:config??project.config,artRequests:requests}}
            active={workspace==="art"||artOut}
            stopBatch={stopBatch}
            onQueueRequests={setRequests}
            asset={asset}
            onAsset={setAsset}
            tab={artTab}
            onTab={setArtTab}
            onSnapshot={snapshot}
            notice={notify}
            busy={generating || textRunning}
            ownBusy={generating}
            onBusy={(v) => activity("art", v)}
            intent={artIntent}
            onDraftReady={(target,id)=>setReadyArt({target,id})}
            onDraftUsed={id=>setReadyArt(previous=>previous?.id===id?null:previous)}
            onPlaceAsset={beginSceneAssetPlacement}
            sheetActor={file=>doc?.world2d.entities.find(n=>n.kind==="sprite"&&n.texture===file)?.name}
            animateSheet={(file,clip)=>{
              if(!doc)return;
              let index=viewportPick?.kind==="entity"&&selectedVisual?.texture===file?viewportPick.index:doc.world2d.entities.findIndex(n=>n.kind==="sprite"&&n.texture===file);
              const first=clip.frames[0];
              let clipName=clip.name;
              edit(room=>{
                if(index<0){
                  const spawn=room.objects.find(o=>o.kind==="spawn");
                  const transform=room.world2d.transforms.push({position:{x:(spawn?.x??32)+48,y:spawn?.y??32}})-1;
                  const name=uid(file.split("/").at(-1)!.replace(/\.[^.]+$/,"")||"sprite",room.world2d.entities.map(n=>n.name??""));
                  index=room.world2d.entities.push({kind:"sprite",name,transform,texture:file,size:{x:first.width,y:first.height},layer:2})-1;
                }
                const node=room.world2d.entities[index],clips=node.clips??={};
                clipName=Object.hasOwn(clips,clip.name)?uid(clip.name,Object.keys(clips)):clip.name;
                clips[clipName]={loop:true,frames:clip.frames.map(region=>({region,seconds:.12}))};
                node.initial_clip??=clipName;
              });
              pickSceneItem({kind:"entity",index});
              openEntityAnimation(index);
              rememberClip(clipName,index);
              if(sceneDocks.compact)setScenePanel(null);
            }}
            placementLabel="Place in scene"
            onPlaceDraft={placeArtDraft}
            beforeDelete={save}
            onDeletion={(next,id)=>{
              undo.current.push({transaction:id});redo.current=[];snapshot(next);refreshHistory(n=>n+1);
            }}
            openArtworkUse={openArtworkUse}
            deletionHistory={{canUndo:!!undo.current.length,canRedo:!!redo.current.length,
              step:back=>void action("Updating history",()=>step(back))}}
          />
        </div>
      );
  const roomTasks:WorkflowDock[]=[
    {id:"animation",title:"Animation",content:animationContent},
    {id:"art",title:"Art",content:artContent},
    {id:"playtest",title:"Playtest",content:roomToolContent("Playtest")},
    {id:"gameplay",title:"Gameplay",content:roomToolContent("Gameplay")},
  ];
  return (
    <main className="app studio-redesign" data-art-profile={config?.artProfile??"pixel-art"}>
      {dismiss && backButton}
      {home || !game ? <header className="appbar">
        {!dismiss && backButton}
        <span className="brand"><Wordmark/></span>
        <span className="grow"/>
        <button className="iconbtn appearance-launch" aria-label="Gamepads & Input" title="Gamepads & Input" onClick={controllers} aria-haspopup="dialog"><Icon name="controls" size={15}/></button>
        <button className="iconbtn appearance-launch" aria-label="Appearance" title="Appearance" onClick={appearance} aria-haspopup="dialog"><Icon name="settings" size={15}/></button>
      </header> : <WorkflowShell workflow={workflow} projectName={config!.title} onWorkflow={openWorkflow}
        surface={panels.panel?panelLabels[panels.panel]:routeLabel} sidebarOpen={showSceneTree}
        toggleSidebar={()=>toggleSceneDock("tree")} inspectorOpen={showSceneInspector} toggleInspector={()=>toggleSceneDock("inspector")}
        ask={()=>ask(authorPending&&author?author.kind:workspace==="animation"?"clips":workspace==="level"&&viewportPick?.kind==="object"?"objects":authorTask,
          authorPending&&author?author.selection:workspace==="art"?asset:workspace==="rules"?ruleLocation.selected:
          workspace==="conversations"?conversationSelection:workspace==="sequences"?sequenceSelection:
          workspace==="animation"?[animationLocation.actor,animationLocation.clip].filter(Boolean).join(" / "):workspace==="playtest"&&ruleProblem?ruleProblem.problem.message:viewportPick?sceneItemName(viewportPick):doc?.name)}
        mapName="Room" onSettings={()=>{setSettingsPurpose("Project");setWorkspace("settings");}}
        onProjects={()=>navigate("home")} back={{label:dismiss?"":backNav.label,run:()=>void backNav.back()}}
        onSave={()=>void action("Saving",save)} dirty={dirty||rulesDirty} playing={playing} onPlay={togglePlay}
        firstPlayLabel={firstPlay?.target === playTarget ? firstPlay.label : undefined}
        playTarget={playLabel} playDescription={playTargetName}
        locked={!!busy || !!dismiss || !!recovery} projectActions={projectActions} commands={commands}/>}
      {home || !game ? <div className="studio-chassis"><section className="studio-home-surface" aria-label="Projects">
        <div className="home">
          <div className="home-wrap">
            <div className="library-heading">
              <h1>Projects</h1>
              <PurposeTabs label="Project browser" items={["Open","New"] as const} value={homePurpose} onChange={setHomePurpose}/>
              <button onClick={() => changeProject(() => open())}><Icon name="folder"/>Open project</button>
            </div>
            {homePurpose==="New" ? <StarterBrowser
              starters={starters}
              choose={(id, mode) => openModal("new", id, mode)} empty={openEmptyProject}
              idea={() => ask("idea")}
            /> : <ProjectLibrary key={recent?.[0]?.path ?? "first-project"} recent={recent} showcases={showcases}
              starter={starters.find(item=>item.id==="bellhop")} create={() => openModal("new", "bellhop")}
              open={path => {
                if (project?.path === path) {
                  const prior=readLocation<RoomLocation>(path);
                  if(prior?.route.project===path && prior.route.room===doc?.id)restoreRoute(prior.route,false);
                  else openBuild("Scene");
                }
                else changeProject(() => open(path));
              }} />}
          </div>
        </div>
      </section></div> : null}
      {game && project && <div className="room-studio-editor" hidden={home}><EditorLayout key={project.path} panels={panels} mapName="Room" showMapActions={workflow==="Build"} mapAction={()=>openBuild("Rooms")}
        workspaces={<WorkspaceNavigation disabled={!!busy||!!dismiss||!!recovery} afterChoose={()=>{if(sceneDocks.compact)setScenePanel(null);}} links={[
          ...(["Build","Art","Animation","Gameplay","Playtest"] as const).map((w,i)=>({label:w==="Build"?"Room":w,icon:["map","art","rig","rules","play"][i],
            active:!panels.panel&&workflow===w&&!storyGameplay,run:()=>w==="Gameplay"?routeRule("Event sheet"):openWorkflow(w)})),
          ...(["worldmap","interface","audio",...(state?.story?["conversations","sequences","combat"] as const:[])] as const).map(w=>({
            label:{worldmap:"World Map",interface:"Interface",audio:"Audio",conversations:"Dialogue",sequences:"Sequences",combat:"Combat"}[w],
            icon:{worldmap:"map",interface:"grid",audio:"controls",conversations:"rules",sequences:"layers",combat:"place"}[w],
            active:!panels.panel&&workspace===w,run:()=>setWorkspace(w)})),
          ...(["hud","rendering","shaders","game-scenes"] as const).map(id=>({label:panelLabels[id],icon:id==="hud"?"grid":"layers",
            active:panels.panel===id,run:()=>panels.openPanel(id)})),
        ]}/>}
        catalog={<SceneCatalog project={project} open={path=>open(path)}/>}
        previewKey={project.path+"|"+doc?.id}
        cameraSettings={doc?.world2d.camera}
        hudSettings={doc?.world2d.rendering}
        cameraPreview={doc?(seconds,split)=>invoke("materialCamera",{projectPath:project.path,level:doc.id,document:doc,seconds,split,
          hudDefaults:Object.fromEntries(hudVariables.map(v=>[v.id,v.default]))}):undefined}
        onHudOpen={()=>{setRulesMounted(true);refreshHistory(n=>n+1);}}
        hudEditor={doc?close=><HudEditor key={project.path+"|"+doc.id} project={project} roomName={doc.name} value={doc.world2d.rendering}
          selectedAsset={asset} variables={hudVariables} supportsHealth={!fighterProject} supportsVariables={!fighterProject}
          healthMaximum={hasRoomHealth ? roomMechanics?.combat?.health ?? 5 : undefined}
          onCreateVariable={name=>createVariable(name,"int")}
          onChange={value=>edit(d=>{d.world2d.rendering=value;})} onImport={()=>void action("Importing artwork",importArtwork)}
          onEditVariables={()=>{close();routeRule("State");setRuleLocation(old=>({...old,statePurpose:"Variables"}));}}/>:undefined}
        rendering={doc?openHud=><RenderEnvironmentPanel openHud={openHud} project={project} value={doc.world2d.rendering}
          change={value=>edit(d=>{d.world2d.rendering=value;for(const n of d.world2d.entities)if(n.canvas_layer&&!value.layers?.some(l=>l.name===n.canvas_layer))delete n.canvas_layer;})}
          />:undefined}
        shaderMaterials={<ShaderMaterials project={project} scopeName={doc?.name || doc?.id} texture={selectedVisual?.texture??selectedVisual?.tileset?.texture} material={selectedVisual?.material}
          region={selectedVisual?.region} clip={selectedVisual?.clips?.[selectedVisual.initial_clip??""]}
          targetLabel={selectedVisual?.kind==="tile_layer"?"tile layer":"sprite"}
          cameraSettings={doc?.world2d.camera} onCameraSettingsChange={doc?camera=>edit(d=>{d.world2d.camera=camera;}):undefined}
          onAssign={viewportPick?.kind==="entity" && selectedVisual && ["sprite","tile_layer"].includes(selectedVisual.kind) ? file=>edit(d=>{
            const sprite=d.world2d.entities[viewportPick.index];
            if (sprite&&["sprite","tile_layer"].includes(sprite.kind)) { if(file) sprite.material=file; else delete sprite.material; }
          }) : undefined}/>}
        tree={sceneTree} viewport={sceneViewport} inspector={sceneInspector} inspectorScope={workspace}
        tutorial={buildGuide && tutorialProject === project.path ? <BuildTutorial key={project.path} guide={buildGuide}
          tutorialId={project.config.tutorialStarter!} path={project.path} close={()=>setTutorialProject(undefined)} openWorkflow={openWorkflow}/> : undefined}
        assets={<ProjectAssetsDock files={[...project.assets,...Object.keys(state?.rigs??{}),...Object.keys(state?.tileSets??{}),...Object.keys(project.sceneAssets??{})]} urls={project.assetURLs}
          selected={asset} onSelect={setAsset} onImport={()=>void action("Importing artwork",importArtwork)}
          onPlace={beginSceneAssetPlacement} onEdit={editProjectAsset} disabled={!!busy||generating||textRunning}/>}
        treeOpen={showSceneTree} inspectorOpen={showSceneInspector}
        onToggleTree={()=>toggleSceneDock("tree")} onToggleInspector={()=>toggleSceneDock("inspector")}
        tasks={roomTasks} activeTask={toolSheetOpen?workflow.toLowerCase() as DockId:undefined} navigation={navigation}
        onShortcut={(actionName,id)=>{if(busyRef.current||dismiss||modal||recovery)return;
          if(actionName==="save"){void action("Saving",save);return;}
          const back=actionName==="undo";
          void action("Updating history",async()=>{if((id==="playtest"&&playtestRulesSection||id==="gameplay"&&lastGameplay.current==="rules")&&rulesView.current)
            await rulesView.current.step(back);else await step(back);});
        }}
        onCloseTask={()=>openBuild("Scene")}/>{rulesEditor}</div>}
      {!home && sceneActions}
      {!home && workspace==="settings" && state && config && project && (
        <div className="modal-back settings-modal-back" onMouseDown={e=>{if(e.target===e.currentTarget)openBuild("Scene");}}>
          <section className="modal project-settings-modal" role="dialog" aria-modal="true" aria-label="Project Settings"
            data-studio-overlay="settings" onKeyDown={e=>{if(e.key==="Escape"){e.stopPropagation();openBuild("Scene");}}}>
            <header className="settings-modal-header">
              <h2>Project Settings</h2>
              <span className="grow"/>
              <span className={"save-state "+(dirty?"dirty":"")}>{dirty?"Unsaved changes":"Saved"}</span>
              <button className="iconbtn" aria-label="Undo settings" disabled={!undo.current.length} onClick={()=>action("Undoing change",()=>step(true))}><Icon name="undo"/></button>
              <button className="iconbtn" aria-label="Redo settings" disabled={!redo.current.length} onClick={()=>action("Redoing change",()=>step(false))}><Icon name="redo"/></button>
              <button className="iconbtn" aria-label="Close settings" title="Close (Esc)" onClick={()=>openBuild("Scene")}><Icon name="close" size={15}/></button>
            </header>
            <div className="settings-modal-body">
              <aside className="workspace-nav-rail settings-nav-rail" aria-label="Project settings navigation">
                <PurposeTabs label="Settings categories" items={settingsPurposes} value={settingsPurpose} onChange={setSettingsPurpose}/>
              </aside>
              <div className="settings-modal-pane">
                <div className="classic-settings-head">
                  <h3>{settingsPurpose} settings</h3>
                  {(settingsPurpose==="Project" || settingsPurpose==="Controls") && <button onClick={controllers}><Icon name="controls" size={15}/> Gamepads &amp; Input</button>}
                  {settingsPurpose==="Movement" && <button onClick={()=>ask("movement",config.movementPreset)}><Icon name="sparks" size={14}/>Revise movement</button>}
                </div>
                {settingsPurpose==="Controls" ? <MechanicBindings bindings={mechanicInputs}/> :
                  <Settings config={config} change={c=>commit({...state,config:c})} project={project} notify={notify} purpose={settingsPurpose}
                    tileHeight={settingsPurpose==="Movement"?roomTileHeight(state.doc,tileLayer):undefined}/>}
              </div>
            </div>
            <footer className="settings-modal-footer">
              <button type="button" className="primary" onClick={()=>openBuild("Scene")}>Done</button>
            </footer>
          </section>
        </div>
      )}
      {renameItem && doc && <RenameObjectDialog name={sceneItemName(renameItem)} onRename={applySceneRename}
        onCancel={()=>setRenameItem(null)} onReset={sceneItemDisplayName(doc,renameItem,state?.story?.rooms[doc.id])
          ? ()=>applySceneRename("") : undefined}/>}
      {roomDeleteReview && project && <RoomDeletion review={roomDeleteReview} busy={!!busy}
        close={() => setRoomDeleteReview(null)} follow={use => void action("Opening room reference", () => openRoomUse(use))}
        confirm={() => void action("Deleting room", confirmRoomDelete)}/>}
      {manageRef && project && (
        <div className="modal-back">
          <section className="modal" role="dialog" aria-label="Object references">
            <h2>Manage object references</h2>
            <p>
              {manageRef.room} / {manageRef.id}
            </p>
            <h3>Used by</h3>
            <ul>{objectUses(manageRef.room, manageRef.id).map((use, index) => (
              <li key={index}>{manageRef.mode === "rename" ? use.label :
                <button disabled={!!busy} onClick={() => {
                  setManageRef(null);
                  void action("Opening object reference", () => openRoomUse(use));
                }}>{use.label}</button>}</li>
            ))}</ul>
            {manageRef.mode === "rename" ? (
              <label className="field">
                New object ID
                <input
                  value={manageRef.newId}
                  onChange={(e) => setManageRef({ ...manageRef, newId: e.target.value })}
                />
              </label>
            ) : <p>Resolve these references before deleting the object.</p>}
            <footer>
              <button onClick={() => setManageRef(null)}>{manageRef.mode === "rename" ? "Cancel" : "Close"}</button>
              {manageRef.mode === "rename" && <button
                className="primary"
                disabled={!!busy || !manageRef.newId.trim() || manageRef.newId === manageRef.id}
                onClick={() => void action("Updating object references", refactorObject)}
              >
                Apply reference changes
              </button>}
            </footer>
          </section>
        </div>
      )}
      {author && (
        <Authoring
          key={(author.kind === "idea" ? "home" : project?.path) + ":" + author.request}
          visible={showAuthor}
          initial={author.kind}
          selection={author.selection}
          starters={starters}
          project={author.kind === "idea" ? null : project}
          level={
            author.kind === "idea"
              ? undefined
              : author.room === doc?.id
                ? doc
                : project?.documents?.[author.room ?? ""]
          }
          config={author.kind === "idea" ? undefined : config}
          close={() => setShowAuthor(false)}
          pending={setAuthorPending}
          activity={(v) => activity("text", v)}
          artBusy={generating}
          beforeRequest={async () => {
            if ((dirty || rulesDirty) && author.kind !== "idea") await save();
          }}
          accept={acceptProposal}
          notify={notify}
        />
      )}
      <footer className="statusbar" role="status" hidden={!message&&!generating&&!readyArt}>
        {generating && project && <AssetGenerationProgress projectPath={project.path} compact />}
        {readyArt && !generating && workspace!=="home" &&
          <button onClick={()=>{artwork(readyArt.target,"sprite",readyArt.id);setReadyArt(null);}}>Review draft</button>}
        <span className="studio-status-text" title={message}>{message}</span>
        {!busy && !generating && message.length>65 && <StatusDetails message={message}/>}
        {message && !busy && !generating && <button className="iconbtn" title="Dismiss status" aria-label="Dismiss status" onClick={()=>notify("")}><Icon name="close" size={12}/></button>}
      </footer>
      {recovery && project && doc && (
        <div className="modal-back">
          <section className="modal">
            <h2>Recover unsaved changes?</h2>
            <p>A local draft is available for {doc.name}.</p>
            <footer>
              <button
                onClick={() => {
                  localStorage.removeItem(recoveryKey(project.path, doc.id));
                  setRecovery(null);
                }}
              >
                Discard draft
              </button>
              <button
                className="primary"
                onClick={() => {
                  commit(recovery);
                  setRecovery(null);
                }}
              >
                Recover draft
              </button>
            </footer>
          </section>
        </div>
      )}
      {modal === "layer" && project && doc && state && (
        <AddLayer
          doc={doc}
          project={{...project,config:config??project.config,tileSets:state.tileSets}}
          asset={asset}
          cancel={() => setModal(null)}
          notify={notify}
          submit={(n, d) => {
            commit({ ...state, doc: d });
            setLayer(d.world2d.entities.indexOf(n));
            setTile(1);
            if(sceneEditor) {pickSceneItem({kind:"entity",index:d.world2d.entities.indexOf(n)},true);setTool("paint");}
            else openBuild("Tiles");
            setModal(null);
          }}
        />
      )}
      {(modal === "new" || modal === "empty" || modal === "level") && (
        <div className="modal-back">
          <form
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="create-heading"
            onKeyDown={e => {
              if (e.key !== "Tab") return;
              const controls = [...e.currentTarget.querySelectorAll<HTMLElement>("button:enabled,input:enabled,select:enabled,summary")]
                .filter(control => control.checkVisibility());
              const first = controls[0], last = controls.at(-1);
              if ((e.shiftKey && e.target === first) || (!e.shiftKey && e.target === last)) {
                e.preventDefault();
                (e.shiftKey ? last : first)?.focus();
              }
            }}
            onSubmit={(e) => {
              e.preventDefault();
              if (modal === "new" || modal === "empty") changeProject(() => open(undefined,modal==="empty"?"empty":"starter"));
              else void action("Adding room", newLevel);
            }}
          >
            <h2 id="create-heading">{modal==="empty"?"Create empty 2D project":modal==="new"?"Create project":"New room"}</h2>
            {modal==="new" && <StarterOptions scope="projects.create" starters={starters} starter={preset} setStarter={changeStarter}
              artProfile={artProfile} setArtProfile={setArtProfile}/>}
            {modal!=="level" && <label className="field">Camera framing
              <select value={frameHeight} onChange={e=>setFrameHeight(Number(e.target.value))}>
                <option value={0}>Starter framing</option><option value={360}>640 × 360 world pixels</option>
                <option value={720}>1280 × 720 world pixels</option><option value={1080}>1920 × 1080 world pixels</option>
              </select></label>}
            <label className="field">
              {modal === "level" ? "Room" : "Project"} name
              <input autoFocus required value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            {modal==="empty" ? <>
              <label className="field">Player movement
                <select aria-label="Player movement" required value={emptyMovement} onChange={event=>setEmptyMovement(event.currentTarget.value as typeof emptyMovement)}>
                  <option value="" disabled>Choose how the player moves</option>
                  <option value="platformer">Side-view platformer · Run and jump</option>
                  <option value="topdown">Top-down · Walk in every direction</option>
                </select>
              </label>
              <ProfileField value={artProfile} change={setArtProfile}/>
              <p className="quiet">Start with one empty room. Studio creates a project folder inside the location you choose.</p>
            </> : modal === "new" ? (
              <>
                <label className="field">Start with
                  <select aria-label="Start with" value={starterMode}
                    onChange={e => setStarterMode(e.currentTarget.value as StarterMode)}>
                    <option value="example">{starterDefinition?.tutorial ? "Finished game" : exampleName ? "Playable example · " + exampleName : "Playable example"}</option>
                    <option value="blank">{starterDefinition?.tutorial ? "Build kit" : "Blank project"}</option>
                  </select>
                </label>
                {starterMode === "blank" && <p className="quiet">{starterDefinition?.tutorial
                  ? "Start with painted assets, an editable scene, and the build tutorial." : starterDefinition?.format === "continuous"
                  ? "Start with one editable district." : ruleOptions?.length
                    ? "Start with one arena and basic match presets." : "Start with one editable room and the starter’s controls."}</p>}
                {!!ruleOptions?.length && <label className="field">Fighter rules
                  <select aria-label="Fighter rules" value={fighterRules} onChange={e => changeFighterRules(e.currentTarget.value as FighterRules)}>
                    {ruleOptions.map(option => <option key={option.id} value={option.id}>{option.label} · {option.description}</option>)}
                  </select>
                </label>}
                <p className="quiet">Choose where to save your project. Studio creates a new folder with this name.</p>
              </>
            ) : (
              <div className="two-col">
                <Num
                  label="Width (px)"
                  min={128}
                  max={8192}
                  value={newSize[0]}
                  change={(v) => setNewSize([Math.round(v), newSize[1]])}
                />
                <Num
                  label="Height (px)"
                  min={96}
                  max={8192}
                  value={newSize[1]}
                  change={(v) => setNewSize([newSize[0], Math.round(v)])}
                />
              </div>
            )}
            <footer>
              <button type="button" onClick={() => setModal(null)}>
                Cancel
              </button>
              <button className="primary" disabled={!name.trim() || !!busy}>
                {modal === "level" ? "Create room" : "Choose folder"}
              </button>
            </footer>
          </form>
        </div>
      )}
      {switchRequest && (
        <div className="modal-back">
          <section className="modal" role="dialog" aria-label="Leave current generation">
            <h2>Leave current draft?</h2>
            <p>
              Switching cancels active generation and discards this proposal. Completed art revisions stay in
              their project.
            </p>
            <footer>
              <button onClick={() => setSwitchRequest(null)}>Keep editing</button>
              <button disabled={!!busy} onClick={() => action("Switching projects", discardAndContinue)}>
                Discard and continue
              </button>
            </footer>
          </section>
        </div>
      )}
    </main>
  );
}
void initializeAppearance().catch(error => console.warn("Could not load Studio appearance.", error)).then(() => {
  initializeViewport();
  createRoot(document.getElementById("root")!).render(<ProfileRecovery><AppearanceProvider><ControllerSettingsProvider><App /></ControllerSettingsProvider></AppearanceProvider></ProfileRecovery>);
});
