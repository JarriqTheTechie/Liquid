import type { RuleDocument, Scenario, ScenarioResult } from "./ruleData";
import type { RoomMechanics } from "./mechanics";
import type { GameUiDocument, StarterFontOption, UiFontPreset } from "./gameUiData";
export type XY = { x: number; y: number };
// Editor names stay independent of identifiers used by rules and game scripts.
export interface SceneName { displayName?: string }
export type Region = XY & { width: number; height: number };
export interface ArtVertex extends XY {u:number;v:number;weights?:Record<string,number>}
export interface PolygonArt {vertices:ArtVertex[];triangles:[number,number,number][]}
export type ArtProfile = "pixel-art" | "hand-painted" | "vector";
export type Sampling = "inherit" | "nearest" | "linear";
export type StudioAppearance = { mode: "system" | "light" | "dark"; resolved: "light" | "dark" };
export function smooth(profile?: ArtProfile, sampling?: Sampling) {
  return sampling === "linear" || ((!sampling || sampling === "inherit") && (profile === "hand-painted" || profile === "vector"));
}
export interface Pose {
  position?: XY;
  rotation_degrees?: number;
  scale?: XY;
}
export interface RigBone extends Pose {
  id: string;
  parent?: string;
}
export interface RigPart {
  material?:string;normal_map?:string;
  polygon?:PolygonArt;
  id: string;
  bone: string;
  texture: string;
  size: XY;
  pivot: XY;
  layer: number;
  region?: Region;
}
export interface RigKey extends Pose {
  time: number;
}
export interface RigClip {
  duration: number;
  loop: boolean;
  tracks: Record<string, RigKey[]>;
}
export interface Rig {
  version: 1;
  bones: RigBone[];
  parts: RigPart[];
  clips: Record<string, RigClip>;
}
export function resourceChanges<T>(before: Record<string, T> = {}, after: Record<string, T> = {}) {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((name) => JSON.stringify(before[name]) !== JSON.stringify(after[name]))
    .map((name) => ({ name, before: before[name] ?? null, after: after[name] ?? null }));
}
export const rigChanges=resourceChanges<Rig>;
export type Tile = { id?:number; region:Region; collision:"empty"|"solid"|"top"; collision_polygon?:[number,number][]; terrain?:string; connections?:number };
export type TileSet = {version?:1;texture:string;tile_width:number;tile_height:number;tiles:Tile[];
  atlas_margin?:[number,number];atlas_spacing?:[number,number];stamps?:Record<string,number[][]>};
export function tilePalette(tiles:Tile[]) {return new Map(tiles.map((tile,index)=>[tile.id??index+1,tile]));}
export function resolveRoomTileSets(documents:Record<string,Level>,sets?:Record<string,TileSet>){
  if(!sets)return documents;
  return Object.fromEntries(Object.entries(documents).map(([id,doc])=>{
    let updated=false;
    const entities=doc.world2d.entities.map(node=>{
      const tileset=node.tileset_source&&sets[node.tileset_source];
      if(!tileset||tileset===node.tileset)return node;
      updated=true;return {...node,tileset};
    });
    return [id,updated?{...doc,world2d:{...doc.world2d,entities}}:doc];
  }));
}
export type ClipFrame = {region:Region; seconds:number; marker?:string; texture?:string; pivot?:XY};
export type Clip = { loop: boolean; frames: ClipFrame[] };
export interface Node2D extends SceneName {
  polygon?:PolygonArt;
  canvas_layer?:string;
  parallax?:number;
  normal_map?:string;
  motion?: {mode:"top-down"|"platformer";input:"player"|"follow"|"idle";speed:number;target:string;cell:number};
  scene_asset?: string;
  overrides?:Record<string,{visible?:boolean;layer?:number;opacity?:number;texture?:string;material?:string|null}>;
  material?: string;
  animation_controller?: string;
  sampling?: Sampling;
  rig?: string;
  kind: string;
  name?: string;
  transform: number;
  scene_index?: number;
  layer?: number;
  visible?: boolean;
  texture?: string;
  region?: Region;
  size?: XY;
  pivot?: XY;
  opacity?: number;
  flip_x?: boolean;
  flip_y?: boolean;
  tileset?: TileSet;
  tileset_source?: string;
  rows?: number[][];
  collision_layer?: number;
  collision_mask?: number;
  clips?: Record<string, Clip>;
  initial_clip?: string;
}
export type Obj = XY & SceneName & {
  id: string;
  kind: string;
  width?: number;
  height?: number;
  range?: number;
  speed?: number;
  travelX?: number;
  travelY?: number;
  targetLevel?: string;
  targetArrival?: string;
};
export type MovementField =
  | "speed"
  | "jump"
  | "gravity"
  | "acceleration"
  | "airAcceleration"
  | "braking"
  | "releaseSpeed"
  | "maxFallSpeed"
  | "jumpBuffer"
  | "coyoteTime";
export type MovementPreset = Record<MovementField, number>;
export type RoomCollider = SceneName & {
  entity: number;
  transform: number;
  shape: {kind:"box";width:number;height:number} | {kind:"circle";radius:number} |
    {kind:"capsule";radius:number;height:number} | {kind:"convex"|"polygon";points:XY[]};
  sensor?: boolean;
  layer?: number;
  mask?: number;
  one_way?: boolean;
  role?: "character";
  body?: {mass?:number;gravity?:XY;velocity?:XY;restitution?:number;friction?:number};
};
export interface Level {
  version: number;
  id: string;
  name: string;
  width: number;
  height: number;
  asset_root?: string;
  world2d: {
    navigation?:import("./NavigationRegions").NavigationData;
    timeline?:import("./PropertyTimeline").PropertyTimelineData;
    rendering?:import("./rendering2d").RenderEnvironment;
    camera?: { position?: XY; zoom?: number } & import("./rendering2d").CameraEffectsDocument;
    transforms: { position?: XY; rotation_degrees?: number; scale?: XY; parent?: number }[];
    entities: Node2D[];
    colliders?: RoomCollider[];
  };
  objects: Obj[];
  mechanics?: RoomMechanics;
}
export interface Config {
  mechanicBindings?: Record<string, import("./MechanicBindings").MechanicBindingOverride>;
  assetGeneration?: { model:string;effort:string;quality?:string };
  artProfile?: ArtProfile;
  rules?: string;
  starter?: RuntimeStarter;
  movementFamily?: "topdown" | "platformer";
  workspace?:"2d";
  tutorialStarter?: HollowmereStarter;
  fighterRules?: FighterRules;
  title: string;
  startLevel: string;
  levels: { id: string; path: string }[];
  settings: Record<string, number>;
  movementPreset: string;
  movementPresets: Record<string, MovementPreset>;
  art?: Record<string, string>;
}
export interface Project {
  sceneAssets?:Record<string,import("./sceneBranches").SceneAsset>;
  tileSets?: Record<string,TileSet>;
  story?: import("./storyData").Story;
  storyPresets?: import("./storyData").StoryPreset[];
  storySounds?: string[];
  gameUi?: GameUiDocument;
  uiFonts?: UiFontPreset[];
  uiStarterFonts?: StarterFontOption[];
  adventure?: import("./adventureData").AdventureSnapshot;
  legacyPlayerAssets?: {rig?:string;controller?:string};
  controllers?: import("./animation").Controllers;
  rigs?: Record<string, Rig>;
  rules?: RuleDocument;
  scenarios?: Scenario[];
  ruleRevision?: string;
  definition?: Starter;
  path: string;
  name: string;
  levels: string[];
  activeLevel: string;
  document: Level;
  config: Config;
  assets: string[];
  assetURLs: Record<string, string>;
  compatibilityNotice?: string;
  documents?: Record<string, Level>;
  artRequests?: ArtRequest[];
}
export type FighterRules = "platform" | "grounded";
type RuntimeStarter = "empty-2d" | "bellhop" | "depot" | "sideview" | "platformfighter" | "sideview-action" | "adventure";
export type HollowmereStarter = "hollowmere-lantern-post" | "hollowmere-underbriar" | "hollowmere-ashwake" |
  "hollowmere-crooked-ferry" | "hollowmere-ledger";
export interface Starter {
  screenBindings?: string[];
  id: RuntimeStarter | HollowmereStarter;
  label: string;
  category: string;
  description: string;
  createLabel: string;
  exampleName: string;
  defaultName: string;
  defaultProfile: ArtProfile;
  coverKey?: string;
  coverURL?: string;
  tutorial?: boolean;
  runtimeStarter?: RuntimeStarter;
  format: "rooms" | "continuous";
  modes: ("blank" | "example")[];
  idea: boolean;
  story: boolean;
  matches: boolean;
  fighterRules?: {id: FighterRules; label: string; defaultName: string; defaultProfile: ArtProfile;
    description: string; exampleName: string}[];
  player: string;
  clips: string[];
  kinds: string[];
  artRoles: string[];
  movementFamily: "platformer" | "topdown";
}
export type ProposalKind = "idea" | "room" | "tiles" | "objects" | "doors" | "movement" | "clips" | "rules";
export interface ArtRequest {
  grid?: string;
  target: string;
  prompt: string;
  kind: string;
  width: number;
  height: number;
  transparent: boolean;
}
export interface Proposal {
  sceneryArtwork?: Record<string, string>;
  conflicts?: string[];
  assetURLs?: Record<string, string>;
  base?: { documents: Record<string, Level>; config: Config; rules?: RuleDocument; scenarios?: Scenario[] };
  rules?: RuleDocument;
  scenarios?: Scenario[];
  ruleResults?: ScenarioResult[];
  expectationChanges?: string[];
  id: string;
  kind: ProposalKind;
  summary: string;
  changes: string[];
  baseHash: string;
  config: Config;
  documents: Record<string, Level>;
  artRequests: ArtRequest[];
  model: string;
  effort: string;
}
export interface Style {
  id: string;
  name: string;
  direction: string;
  palette: string;
  scale: string;
  outline: string;
  shading: string;
  references: string[];
}
export type ArtPlacement =
  | { kind: "sprite" | "background"; room: string }
  | { kind: "replace-sprite"; room: string; entity: string; source: string };
export interface Version {
  placement?: ArtPlacement;
  directionReferences?: {id:string;name:string;file:string}[];
  quality?: string;
  requestReferences?: { id: string; name: string; file: string; width: number; height: number }[];
  id: string;
  target: string;
  url: string;
  prompt: string;
  created: string;
  model: string;
  effort: string;
  styleId: string;
  parentId?: string;
  styleSnapshot?: Style;
  generationMethod?: "image" | "svg";
  sourceURL?: string;
  sourceWidth?: number;
  sourceHeight?: number;
  width: number;
  height: number;
  alpha: boolean;
  transparent?: boolean;
}
export interface ArtState {
  styleReferenceURLs?: Record<string,string>;
  directionReferences?: ArtReference[];
  requestReferences?: ArtReference[];
  styles: Style[];
  library?: Style[];
  versions: Version[];
  models: { id: string; name: string; efforts: string[]; defaultEffort: string }[];
  issue?: string | null;
  defaults: { model: string; effort: string; styleId: string };
  active: Record<string, string>;
}
export interface ArtReference {
  id: string;
  name: string;
  file: string;
  url: string;
  width: number;
  height: number;
}
export interface ArtProgress {
  serial: number;
  projectPath: string;
  target: string;
  startedAt: number;
  elapsedMs: number;
  status: "running" | "ready" | "cancelled" | "failed";
  stage: string;
  label: string;
  provider?: {name: string; model?: string; effort?: string};
  percent?: number;
}
export interface ProposalProgress {
  requestId: string;
  stage: string;
  label: string;
  attempt?: number;
  receivedChars?: number;
  operationCount?: number;
}
declare global {
  interface Window {
    studio: {
      nativeHost?: "tauri";
      onDockEvent?: (cb: (event: {id: string; kind: "redock" | "closed"}) => void) => () => void;
      onAppearance?: (cb: (state: StudioAppearance) => void) => () => void;
      invoke: (command: string, payload?: unknown) => Promise<unknown>;
      onStatus?: (cb: (message: string) => void) => () => void;
      onArtProgress?: (cb: (progress: ArtProgress) => void) => () => void;
      onProposalProgress?: (cb: (progress: ProposalProgress) => void) => () => void;
      onProjectArtworkChanged?: (cb: (event: {projectPath: string}) => void) => () => void;
    };
  }
}
export async function invoke<T>(command: string, payload?: unknown): Promise<T> {
  if (!window.studio) throw Error("Open Liquid in its desktop window to access your projects.");
  return (await window.studio.invoke(command, payload)) as T;
}
export function importProjectArtwork(level?: string) {
  return invoke<(Project & { imported: string[] }) | null>("importAsset", { level });
}
export function importedArtworkMessage(files: string[]) {
  return files.length === 1 ? "Imported " + files[0] + "." : "Imported " + files.length + " artwork files.";
}
export const clone = <T>(value: T): T => structuredClone(value);
export type Edit = (action: (level: Level) => void) => void;
export type Tool = "select" | "paint" | "erase" | "fill" | "rectangle" | "place" | "pan";
export function objectKinds(config: Config) {
  return config.starter === "depot"
    ? [
        "spawn",
        "pickup",
        "solid",
        "door",
        "arrival",
        "zone",
        "switch",
        "plate",
        "hazard",
        "checkpoint",
        "goal",
      ]
    : [
        "spawn",
        "chime",
        "checkpoint",
        "goal",
        "beetle",
        "solid",
        "oneway",
        "lift",
        "hazard",
        "door",
        "arrival",
        "zone",
        "switch",
        "plate",
      ];
}
export function uid(label: string, existing: string[]) {
  let k = 1;
  while (existing.includes(label + "-" + k)) k++;
  return label + "-" + k;
}
export function createObject(kind: string, x: number, y: number, existing: Obj[]): Obj {
  const base = {
    id: uid(
      kind,
      existing.map((o) => o.id),
    ),
    kind,
    x,
    y,
  };
  if (["solid", "oneway", "hazard", "zone", "switch", "plate"].includes(kind))
    return { ...base, width: 32, height: ["solid", "zone", "switch"].includes(kind) ? 32 : 12 };
  if (kind === "lift") return { ...base, width: 64, height: 12, travelX: 0, travelY: -64, speed: 40 };
  if (kind === "door") return { ...base, width: 24, height: 32, targetLevel: "", targetArrival: "" };
  return kind === "beetle" ? { ...base, range: 72, speed: 34 } : base;
}
export function transform(level: Level, index: number): DOMMatrix {
  const chain: number[] = [],
    seen = new Set<number>();
  while (Number.isInteger(index) && level.world2d.transforms[index] && !seen.has(index)) {
    seen.add(index);
    chain.unshift(index);
    index = level.world2d.transforms[index].parent as number;
  }
  const matrix = new DOMMatrix();
  for (const i of chain) {
    const t = level.world2d.transforms[i];
    matrix.translateSelf(t.position?.x ?? 0, t.position?.y ?? 0);
    matrix.rotateSelf(t.rotation_degrees ?? 0);
    matrix.scaleSelf(t.scale?.x ?? 1, t.scale?.y ?? 1);
  }
  return matrix;
}
export function recoveryKey(path: string, id: string) {
  return "liquidation-studio:recovery:" + path + ":" + id;
}
export function newLayer(
  level: Level,
  name: string,
  texture: string,
  w: number,
  h: number,
  atlasWidth: number,
  atlasHeight: number,
  sourceWidth = w,
  sourceHeight = h,
  margin:[number,number]=[0,0],
  spacing:[number,number]=[0,0],
): Node2D {
  const tiles: Tile[] = [];
  if (![w, h, sourceWidth, sourceHeight].every((n) => Number.isInteger(n) && n >= 1))
    throw Error("Tile dimensions must be positive whole numbers.");
  if(![...margin,...spacing].every(n=>Number.isInteger(n)&&n>=0))throw Error("Atlas margins and gaps must be whole pixels.");
  for (let y = margin[1]; y + sourceHeight <= atlasHeight; y += sourceHeight+spacing[1])
    for (let x = margin[0]; x + sourceWidth <= atlasWidth; x += sourceWidth+spacing[0])
      tiles.push({ id:tiles.length+1,region: { x, y, width: sourceWidth, height: sourceHeight }, collision: "empty" });
  if (!tiles.length) throw Error("The tile dimensions exceed the image size.");
  return layerFromTileSet(level,name,{texture,tile_width:w,tile_height:h,tiles,atlas_margin:margin,atlas_spacing:spacing});
}
export function layerFromTileSet(level:Level,name:string,set:TileSet,source?:string):Node2D {
  const {tile_width:w,tile_height:h}=set;
  const transform = level.world2d.transforms.push({}) - 1;
  return {
    kind: "tile_layer",
    name,
    transform,
    layer: 0,
    tileset: structuredClone(set), ...(source?{tileset_source:source}:{}),
    collision_layer: 2,
    collision_mask: 1,
    rows: Array.from({ length: Math.ceil(level.height / h) }, () =>
      Array<number>(Math.ceil(level.width / w)).fill(0),
    ),
  };
}
export async function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(Error("Could not load image."));
    img.src = url;
  });
}
export function errorText(err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  return message.replace(/^(?:Error: )?Error invoking remote method 'studio': (?:Error: )?/, "");
}
