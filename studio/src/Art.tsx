import { useEffect, useRef, useState } from "react";
import {
  invoke,
  errorText,
  importProjectArtwork,
  importedArtworkMessage,
  transform,
  type ArtState,
  type ArtRequest,
  type ArtPlacement,
  type Style,
  type Version,
  type Project,
  type Region,
} from "./data";
import { Icon } from "./Icon";
import { ArtImageViewport } from "./ArtImageViewport";
import {ArtworkLibrary,type SheetClip} from "./ArtworkLibrary";
import {WorkspaceInspector} from "./WorkspaceInspector";
import { ArtBatch } from "./ArtBatch";
import { AssetGenerationProgress, AssetReferences, mergeReferences } from "./ArtGeneration";
import { Num } from "./Inspectors";
import { VectorLayers } from "./VectorLayers";
import { PurposeTabs } from "./WorkflowShell";
import { TaskDisclosure, revealAfterNavigation } from "./TaskDisclosure";
import "./art-workflow.css";

export const artPurposeLabels = {
  library: "Library",
  generate: "Create & Revise",
  queue: "Batch Art Queue",
  crop: "Adjust",
  styles: "Styles & References",
  history: "History",
} as const;
export type ArtPurpose = keyof typeof artPurposeLabels;
export type ArtworkUse = {
  kind: string; label: string; file?: string; room?: string; entity?: number; collection?: string; id?: string; field?:string;
};
type ArtworkDeletion = {kind:"asset"; file:string}|{kind:"revision";id:string};
type ArtworkDeletionReview = {label:string; revision:string; uses:ArtworkUse[]};
type ArtworkDeletionResult = {review:ArtworkDeletionReview; project?:Project; undoId?:string};
export function artFieldCommands(openCreate:()=>void) {
  const fields=[
    ["Generate artwork","AI create revise image PNG SVG",".art-form textarea"],
    ["Add reference images","Reference photos inspiration request","[data-art-action='add-reference']"],
    ["Artwork format","Output file PNG SVG vector size","[aria-label='Artwork format']"],
    ["Generation settings","AI image provider model reasoning effort quality","[data-task-section='Generation settings'] summary"],
  ];
  return fields.map(([label,keywords,selector])=>({id:"art-field-"+label,label,keywords,group:"Art · Create & Revise",run:()=>{
      openCreate();revealAfterNavigation(()=>document.querySelector<HTMLElement>(":is(.art-workflows,.context-inspector-target) "+selector));
  }}));
}
const artPurposes: ArtPurpose[] = ["library","generate", "crop", "history", "styles", "queue"];
const generatedSource = "generated-source";

function dimensions(size: { width: number; height: number }) {
  return size.width + " × " + size.height;
}

function cameraFootprint(project: Project, target: string) {
  const level = project.document;
  if (!level?.world2d) return;
  const room = project.story?.rooms[level.id];
  const scene = level.world2d;
  if (!room && !scene.camera?.zoom) return;
  const matches = scene.entities.filter(node => node.kind === "sprite" && node.texture === target && node.size &&
    !node.region && !node.clips && node.visible !== false);
  if (matches.length !== 1) return;
  const node = matches[0], placement = node.size!;
  const frame = room?.camera;
  const width = frame?.width ?? level.width - (frame?.x ?? 0);
  const height = frame?.height ?? level.height - (frame?.y ?? 0);
  const viewHeight = frame?.mode === "fixed" ? height : Math.min(height, frame?.viewHeight ?? 360);
  const zoom = room ? Math.max(1920 / width, 1080 / viewHeight) * (frame?.zoom ?? 1) : scene.camera!.zoom!;
  const { a, b, c, d } = transform(level, node.transform);
  const projectedWidth = Math.round((Math.abs(a * placement.x) + Math.abs(c * placement.y)) * zoom);
  const projectedHeight = Math.round((Math.abs(b * placement.x) + Math.abs(d * placement.y)) * zoom);
  if (Number.isFinite(projectedWidth) && Number.isFinite(projectedHeight) && projectedWidth > 0 && projectedHeight > 0)
    return { width: projectedWidth, height: projectedHeight };
}

function newArtworkPath(name: string, extension: string, occupied: string[]) {
  const stem = name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 64) || "untitled-artwork";
  const used = new Set(occupied.map(path => path.toLowerCase()));
  let suffix = 1;
  let result = "art/" + stem + extension;
  while (used.has(result.toLowerCase())) result = "art/" + stem + "-" + (++suffix) + extension;
  return result;
}

const fresh: Style = {
  id: "",
  name: "",
  direction: "",
  palette: "",
  scale: "",
  outline: "",
  shading: "",
  references: [],
};
export function Art({
  project,
  asset,
  onAsset,
  onSnapshot,
  notice,
  busy,
  ownBusy,
  onBusy,
  intent,
  tab: controlledTab,
  onTab,
  onDraftReady,
  onDraftUsed,
  onPlaceDraft,
  onPlaceAsset,
  animateSheet,
  sheetActor,
  placementLabel,
  beforeDelete,
  onDeletion,
  openArtworkUse,
  deletionHistory,
  active = true,
  stopBatch,
  onQueueRequests,
}: {
  project: Project;
  asset: string;
  onAsset: (s: string) => void;
  onSnapshot: (p: Project) => void;
  notice: (s: string) => void;
  busy: boolean;
  ownBusy: boolean;
  onBusy: (value: boolean) => void;
  tab?: ArtPurpose;
  onTab?: (tab: ArtPurpose, file?: string) => void;
  onDraftReady?: (target: string, id: string) => void;
  onDraftUsed?: (id: string) => void;
  onPlaceDraft?: (draft: Version, placement: ArtPlacement, snapshot?: Project) => Promise<void>;
  onPlaceAsset?: (file: string) => void;
  animateSheet?: (file:string,clip:SheetClip)=>void;
  sheetActor?: (file:string)=>string|undefined;
  placementLabel?: "Place in scene" | "Place in world";
  beforeDelete?: () => Promise<void>;
  onDeletion?: (project:Project, undoId:string) => void;
  openArtworkUse?: (use:ArtworkUse) => void;
  deletionHistory?: {canUndo:boolean;canRedo:boolean;step:(back:boolean)=>void};
  active?: boolean;
  stopBatch?: React.RefObject<(() => void) | null>;
  onQueueRequests?: (requests: ArtRequest[]) => void;
  intent?: {
    target: string;
    kind: string;
    nonce: number;
    width?: number;
    height?: number;
    revision?: string;
    grid?: string;
    placement?: ArtPlacement;
  };
}) {
  const [store, setStore] = useState<ArtState | null>(null),
    [error, setError] = useState(""),
    [target, setTarget] = useState(
      asset || (project.config.artProfile === "vector" ? "art/generated.svg" : "art/generated.png"),
    ),
    [prompt, setPrompt] = useState(""),
    [model, setModel] = useState(""),
    [effort, setEffort] = useState(""),
    [styleId, setStyleId] = useState(""),
    [version, setVersion] = useState(""),
    [compare, setCompare] = useState(false),
    [against, setComparisonId] = useState("");
  const [localTab, setLocalTab] = useState<ArtPurpose>("library"),
    [style, setStyle] = useState<Style>(structuredClone(fresh)),
    [ref, setLibraryId] = useState(""),
    [refs, setReferences] = useState<string[]>([]),
    [requestReferenceIds, setRequestReferenceIds] = useState<string[]>([]),
    [recentImports, setRecentImports] = useState<string[]>([]),
    [size, setSize] = useState(() => {
      const side = project.config.artProfile === "pixel-art" || !project.config.artProfile ? 32 : 256;
      return { width: side, height: side };
    }),
    [alpha, setAlpha] = useState(true),
    [kind, setKind] = useState("sprite");
  const [cropSelection,setCropSelection]=useState<{source:string;rect:Region}>();
  const [resizeOutput, setResizeOutput] = useState(false);
  const [assetDimensions, setAssetDimensions] = useState<{ width: number; height: number; url: string }>();
  const [cropTarget, setCropTarget] = useState("");
  const [grid, setGrid] = useState("");
  const [vectorPreview, setVectorPreview] = useState("");
  const [removingDirection, setRemovingDirection] = useState("");
  const [editingDirection, setEditingDirection] = useState(false);
  const [adjustVisited, setAdjustVisited] = useState(false);
  const [newName, setNewName] = useState("");
  const [importing, setImporting] = useState(false);
  const [usingDraft,setUsingDraft] = useState(false);
  const [deleteReview, setDeleteReview] = useState<{request:ArtworkDeletion; review:ArtworkDeletionReview}>();
  const [deleting, setDeleting] = useState(false);
  const [artHistory, setArtHistory] = useState<{undo:string[];redo:string[]}>({undo:[],redo:[]});
  const required = project.config.assetGeneration;
  const vector = /\.svg$/i.test(target);
  const pixel = !vector && (project.config.artProfile === "pixel-art" || !project.config.artProfile);
  const formatLabel = vector ? "Editable SVG" : pixel ? "Pixel art PNG" : "Illustrated PNG";
  const currentTarget = useRef(target);
  const localStopBatch = useRef<(() => void) | null>(null);
  currentTarget.current = target;
  const tab = controlledTab ?? localTab,
    setTab = onTab ?? setLocalTab;
  useEffect(() => {
    if (tab === "crop") setAdjustVisited(true);
  }, [tab]);
  async function load(initial = false) {
    try {
      const catalog = await invoke<ArtState>("artCatalog");
      setStore((prev) => ({ ...catalog, models: prev?.models ?? [], issue: prev?.issue }));
      setError("");
      if (initial) {
        const chosen = catalog.styles.find((p) => p.id === catalog.defaults.styleId) ?? catalog.styles[0];
        setStyleId(chosen?.id ?? "");
        setStyle(structuredClone(chosen ?? fresh));
        const s = await invoke<ArtState>("artState");
        setStore((prev) => ({ ...(prev ?? catalog), models: s.models, issue: s.issue }));
        const m = required
          ? s.models.find((m) => m.id === required.model && m.efforts.includes(required.effort))
          : (s.models.find((m) => m.id === s.defaults.model) ?? s.models[0]);
        setModel(m?.id ?? "");
        setEffort(
          required?.effort ??
            (m?.efforts.includes(s.defaults.effort) ? s.defaults.effort : (m?.defaultEffort ?? "")),
        );
        if (required && !m)
          setError(
            "This project requires " +
              required.model +
              " with " +
              required.effort +
              " reasoning. Check the signed-in model list.",
          );
      }
    } catch (e) {
      setError(errorText(e));
    }
  }
  useEffect(() => { void load(); }, [project.assetURLs]);
  useEffect(() => {
    load(true);
  }, [project.path]);
  useEffect(() => {
    const next = asset || (project.config.artProfile === "vector" ? "art/generated.svg" : "art/generated.png");
    if (currentTarget.current === next) return;
    setTarget(next);
    setVersion("");
    setComparisonId("");
    setCompare(false);
    setResizeOutput(false);
  }, [asset]);
  useEffect(() => {
    if (!intent) return;
    setTab(intent.revision ? "history" : "generate");
    setTarget(intent.target);
    setKind(intent.kind);
    setGrid(intent.grid ?? "");
    setVersion(intent.revision ?? "");
    setCompare(false);
    setResizeOutput(false);
    if (!intent.revision) setPrompt("");
    if (intent.width && intent.height) setSize({ width: intent.width, height: intent.height });
    if (intent.revision) void load();
  }, [intent]);
  const list = (store?.versions ?? []).filter((v) => v.target === target),
    selected = list.find((v) => v.id === version),
    source = selected?.url ?? project.assetURLs[target],
    comparisonId = against === generatedSource && !selected?.sourceURL ? "" : against,
    other = (comparisonId === generatedSource ? selected?.sourceURL : list.find((v) => v.id === comparisonId)?.url) ??
      project.assetURLs[target];
  const restoring =
    !!selected &&
    (selected.prompt === "Original project artwork" ||
      list.findIndex((v) => v.id === store?.active[target]) > list.indexOf(selected));
  const currentModel = store?.models.find((m) => m.id === model);
  const targetURL = project.assetURLs[target];
  const draftDimensions = selected ?? (assetDimensions?.url === targetURL ? assetDimensions : undefined);
  const fullImage={x:0,y:0,width:draftDimensions?.width??0,height:draftDimensions?.height??0};
  const crop=source && source===cropSelection?.source ? cropSelection.rect : fullImage;
  function setCrop(rect:Region) {
    if(source)setCropSelection({source,rect});
  }
  const sourceDimensions = selected?.sourceWidth && selected?.sourceHeight
    ? { width: selected.sourceWidth, height: selected.sourceHeight } : undefined;
  const footprint = cameraFootprint(project, target);
  useEffect(() => {
    const initialized = selected || (intent?.width && intent.height &&
      (intent.target === target || (!targetURL && intent.placement?.kind === "background")));
    if (!targetURL) {
      if (initialized) return;
      const side = !project.config.artProfile || project.config.artProfile === "pixel-art" ? 32 : 256;
      setSize({ width: side, height: side });
      return;
    }
    const image = new Image();
    image.onload = () => {
      const measured = { width: image.naturalWidth, height: image.naturalHeight };
      setAssetDimensions({ ...measured, url: targetURL });
      if (!initialized) setSize(measured);
    };
    image.src = targetURL;
    return () => {
      image.onload = null;
    };
  }, [target, targetURL, selected?.id, project.config.artProfile]);
  useEffect(() => {
    if (selected) {
      setRequestReferenceIds((selected.requestReferences ?? []).map((r) => r.id));
      setSize({ width: selected.width, height: selected.height });
      if (selected.styleId) setStyleId(selected.styleId);
    }
  }, [selected?.id]);
  async function action(run: () => Promise<void>) {
    try {
      setError("");
      await run();
    } catch (e) {
      setError(errorText(e));
    }
  }
  async function reviewArtwork(request:ArtworkDeletion) {
    if (busy || deleting) return;
    setDeleting(true);
    try {
      await action(async () => {
        await beforeDelete?.();
        const {review} = await invoke<ArtworkDeletionResult>("inspectArtworkDeletion", {...request,level:project.activeLevel});
        setDeleteReview({request,review});
      });
    } finally {setDeleting(false);}
  }
  async function deleteArtwork() {
    if (!deleteReview || busy || deleting || deleteReview.review.uses.length) return;
    const {request,review} = deleteReview;
    setDeleting(true);
    try {
      await action(async () => {
        let next;
        try {
          next = await invoke<ArtworkDeletionResult>("deleteArtwork", {...request,level:project.activeLevel,revision:review.revision});
        } catch (e) {
          try {
            const refreshed = await invoke<ArtworkDeletionResult>("inspectArtworkDeletion", {...request,level:project.activeLevel});
            setDeleteReview({request,review:refreshed.review});
          } catch {setDeleteReview(undefined);}
          throw e;
        }
        if (!next.project || !next.undoId) {
          setDeleteReview({request,review:next.review});
          notice("Artwork changed. Review its current uses and confirm again.");
          return;
        }
        if (onDeletion) onDeletion(next.project,next.undoId);
        else {
          onSnapshot(next.project);
          setArtHistory(previous=>({undo:[...previous.undo,next.undoId!],redo:[]}));
        }
        setDeleteReview(undefined);
        setVersion("");
        await load();
        notice("Deleted " + review.label + ".");
      });
    } finally {setDeleting(false);}
  }
  async function stepArtwork(back:boolean) {
    const from = back ? "undo" : "redo", to = back ? "redo" : "undo";
    const id = artHistory[from].at(-1);
    if (!id || busy || deleting) return;
    setDeleting(true);
    try {
      await action(async () => {
        await beforeDelete?.();
        const result = await invoke<{project:Project;undoId:string}>("undoProposal",{id,level:project.activeLevel});
        onSnapshot(result.project);
        setArtHistory(previous=>({...previous,[from]:previous[from].slice(0,-1),[to]:[...previous[to],result.undoId]}));
        await load();
        notice(back?"Artwork restored.":"Artwork deleted again.");
      });
    } finally {setDeleting(false);}
  }
  function showArtworkUse(use:ArtworkUse) {
    setDeleteReview(undefined);
    if (use.kind === "revision" && use.file) {
      pickTarget(use.file);
      setVersion(use.id ?? "");
      changePurpose("history");
    } else if (use.kind === "style") changePurpose("styles");
    else openArtworkUse?.(use);
  }
  async function editDirection(file?: string) {
    if (editingDirection || busy) return;
    const selected = store?.directionReferences?.find((row) => row.file === file);
    setEditingDirection(true);
    try {
      await action(async () => {
        const refs = await invoke<NonNullable<ArtState["directionReferences"]>>(
          selected ? "removeArtDirection" : "addArtDirection",
          selected ? { file: selected.file, id: selected.id } : {},
        );
        setStore((s) => s && { ...s, directionReferences: refs });
        setRemovingDirection("");
      });
    } finally {
      setEditingDirection(false);
    }
  }
  async function generate() {
    if (busy) return;
    onAsset(target);
    onBusy(true);
    try {
      const result = await invoke<Version>("generateArt", {
        projectPath: project.path,
        target,
        artProfile: project.config.artProfile ?? "pixel-art",
        prompt,
        styleId,
        model,
        effort,
        kind,
        placement,
        ...(vector || pixel || resizeOutput || placement?.kind === "background" ||
          (intent?.target === target && intent.width && intent.height) ? size : {}),
        resizeOutput: !vector && !pixel && resizeOutput,
        transparent: alpha,
        grid: ["sprite sheet", "tileset"].includes(kind) ? grid : undefined,
        references: refs,
        requestReferenceIds,
        ...(selected ? { versionId: selected.id } : project.assetURLs[target] ? { baseAsset: target } :
          placement?.kind === "replace-sprite" ? { baseAsset: placement.source } : {}),
      });
      if (currentTarget.current === target) {
        setTarget(result.target);
        setVersion(result.id);
      }
      await load();
      onDraftReady?.(result.target, result.id);
      notice("Art revision ready for " + result.target + ".");
    } catch (e) {
      setError(errorText(e));
      notice(errorText(e));
    } finally {
      onBusy(false);
    }
  }
  function selectStyle(s: Style) {
    setStyleId(s.id);
    setStyle(structuredClone(s));
  }
  const targets = [
    ...new Set([...project.assets, ...(store?.versions ?? []).map((row) => row.target)]),
  ].sort();
  const boardCount = store?.directionReferences?.length ?? 0;
  const presetRefs = [...new Set(style.references)].map((file) => ({
    file,
    url: project.assetURLs[file] ?? store?.styleReferenceURLs?.[file],
  }));
  function changePurpose(next: ArtPurpose) {
    if (next === "crop" && vector) setVersion("");
    setTab(next);
  }
  function pickTarget(file: string, nextTab?: ArtPurpose) {
    const next = file || (project.config.artProfile === "vector" ? "art/generated.svg" : "art/generated.png");
    setTarget(next);
    setVersion("");
    setComparisonId("");
    setCompare(false);
    setResizeOutput(false);
    onAsset(file);
    if (nextTab) setTab(nextTab, file);
  }
  const newArtwork = !targets.includes(target);
  const placement = selected ? selected.placement :
    newArtwork || intent?.target === target ? intent?.placement : undefined;
  const destination = placement && onPlaceDraft
    ? project.documents?.[placement.room]?.name ?? (placement.room === project.document?.id ? project.document.name : placement.room)
    : undefined;
  function nameArtwork(name: string) {
    setNewName(name);
    pickTarget(newArtworkPath(name, vector ? ".svg" : ".png", targets));
  }
  async function importArtwork() {
    if (importing || busy) return;
    setImporting(true);
    setError("");
    try {
      const next = await importProjectArtwork(project.activeLevel);
      if (!next) return;
      onSnapshot(next);
      setRecentImports(next.imported);
      if (next.imported[0]) pickTarget(next.imported[0]);
      notice(importedArtworkMessage(next.imported));
    } catch (e) {
      const message = errorText(e);
      setError(message);
      if (tab === "queue") notice(message);
    } finally { setImporting(false); }
  }
  async function useDraft(place = false) {
    if (!selected || busy || usingDraft) return;
    setUsingDraft(true);
    try {
      await action(async () => {
        let snap: Project | undefined;
        if (store?.active[target] !== selected.id) {
          snap = await invoke<Project>(restoring ? "restoreArt" : "adoptArt", { versionId: selected.id, target });
          if (snap) onSnapshot(snap);
          await load();
          onDraftUsed?.(selected.id);
          notice("Project artwork updated.");
        }
        if (place && selected.placement) await onPlaceDraft?.(selected, selected.placement, snap);
      });
    } finally {setUsingDraft(false);}
  }
  return (
    <div className="art-work art-workflows">
      <PurposeTabs
        label="Art purposes"
        items={artPurposes}
        value={tab}
        getLabel={(key) => artPurposeLabels[key]}
        onChange={changePurpose}
      >
        <ArtBatch project={project}
          visible={active && tab === "queue"} stopBatch={stopBatch ?? localStopBatch}
          busy={busy} onBusy={onBusy}
          importing={importing} onImport={importArtwork}
          asset={target} onAsset={pickTarget} recentImports={recentImports}
          onPlaceAsset={onPlaceAsset} placementLabel={placementLabel}
          onEditAsset={file=>pickTarget(file, "generate")}
          onRequests={onQueueRequests} onDraft={onDraftReady}
          review={(file, id) => {
            pickTarget(file, "history");
            setVersion(id);
            void load();
          }} notify={notice}/>
        {tab==="library" && <ArtworkLibrary project={project} selected={target}
          size={assetDimensions?.url===targetURL?assetDimensions:undefined} choose={pickTarget} importFiles={importArtwork}
          place={onPlaceAsset?()=>onPlaceAsset(target):undefined} adjust={()=>changePurpose("crop")}
          animate={animateSheet?clip=>animateSheet(target,clip):undefined} actor={sheetActor?.(target)} busy={busy||importing}/>}
        {tab !== "queue" && tab!=="library" && <div className="art-layout">
          <WorkspaceInspector scope="art"><aside className="art-form" aria-label="Art controls">
            {!store && !error && <p className="quiet">Loading art tools…</p>}
            {tab === "generate" && <div className="art-entry">
              <div className="inline" role="group" aria-label="Artwork source">
                <button type="button" aria-pressed={newArtwork} onClick={()=>{if(!newArtwork)nameArtwork("");}}>New artwork</button>
                <button type="button" aria-pressed={!newArtwork} disabled={!targets.length}
                  onClick={()=>{if(newArtwork)pickTarget(targets[0]);}}>Edit existing</button>
              </div>
              <button type="button" className="art-link" disabled={importing || busy} onClick={importArtwork}>Import artwork…</button>
            </div>}
            {tab === "generate" && newArtwork && <label className="field">Artwork name
              <input aria-label="Artwork name" value={newName} placeholder={target.split("/").pop()?.replace(/\.(png|svg)$/i,"")}
                onChange={e=>nameArtwork(e.target.value)}/>
            </label>}
            {tab !== "styles" && (tab !== "generate" || !newArtwork) && (
              <label className="field">
                Project artwork
                <select
                  aria-label="Project artwork"
                  value={targets.includes(target) ? target : ""}
                  onChange={(e) => pickTarget(e.target.value)}
                >
                  {!targets.includes(target) && <option value="">New artwork</option>}
                  {targets.map((file) => (
                    <option key={file} value={file}>
                      {file}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {tab === "generate" && (
              <>
                <label className="field">
                  Art direction
                  <textarea
                    value={prompt}
                    aria-label="Art direction"
                    onChange={(e) => setPrompt(e.target.value)}
                    rows={4}
                    placeholder="Describe the asset or the change to this revision…"
                  />
                </label>
                {destination && <p className="quiet">{
                  placement?.kind === "replace-sprite" ? "Replacement for " + placement.entity + " in " + destination :
                    "Place in " + destination
                }</p>}
                <div className="art-submit">
                  <button className="primary wide" disabled={!prompt.trim() || !model || !styleId || !target || busy}
                    onClick={generate}><Icon name="sparks" />
                    {ownBusy?"Generating…":selected||project.assetURLs[target]?"Revise image":"Generate image"}</button>
                  {(store?.issue || required && error && !model) && <div className="art-provider-status">
                    <small role="status">{required ? required.model+" · "+required.effort+" unavailable" : "Image generation unavailable"}</small>
                    <button className="art-link" onClick={()=>load(true)}>Refresh models</button>
                  </div>}
                </div>
                <label className="field">
                  Style preset
                  <select
                    value={styleId}
                    onChange={(e) => {
                      const s = store?.styles.find((p) => p.id === e.target.value);
                      if (s) selectStyle(s);
                    }}
                  >
                    {store?.styles.map((s) => (
                      <option value={s.id} key={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </label>
                <AssetReferences
                  label="Request references" project={project} imported={store?.requestReferences ?? []}
                  chosen={requestReferenceIds} choose={setRequestReferenceIds} projectFiles={refs} chooseFiles={setReferences}
                  disabled={busy || !store} onImport={records=>setStore(s=>s && {
                    ...s, requestReferences:mergeReferences(s.requestReferences ?? [],records),
                  })}
                />
                {required && (
                  <button className="art-link" onClick={() => changePurpose("styles")}>
                    Project art direction · {boardCount} references
                  </button>
                )}
                <TaskDisclosure scope="art.output" name="Output settings"
                  summary={formatLabel + " · " + (vector || pixel || resizeOutput ? dimensions(size) : "Original size")}>
                  <label className="field">
                    Artwork format
                    <select
                      aria-label="Artwork format"
                      value={vector ? "svg" : "png"}
                      onChange={(e) => {
                        const name =
                          (target || "art/new-sprite").replace(/\.(png|svg)$/i, "") + "." + e.target.value;
                        if (project.assets.includes(target))
                          setReferences((items) => [...new Set([...items, target])]);
                        setVersion("");
                        setComparisonId("");
                        setResizeOutput(false);
                        setTarget(name);
                      }}
                    >
                      <option value="png">{project.config.artProfile && project.config.artProfile !== "pixel-art" ? "Illustrated PNG" : "Pixel art PNG"}</option>
                      <option value="svg">Editable SVG</option>
                    </select>
                  </label>
                  <label className="field">
                    {vector || project.config.artProfile === "vector" ? "Target artwork" : "Target PNG"}
                    <input
                      value={target}
                      onChange={(e) => {
                        setTarget(e.target.value);
                        setVersion("");
                      }}
                      placeholder={
                        project.config.artProfile === "vector" ? "art/new-sprite.svg" : "art/new-sprite.png"
                      }
                    />
                  </label>
                  <label className="field">
                    Asset kind
                    <select value={kind} onChange={(e) => setKind(e.target.value)}>
                      {[
                        "sprite",
                        "prop",
                        "rig part",
                        "sprite sheet",
                        "tileset",
                        "background",
                        "interface",
                      ].map((k) => (
                        <option key={k}>{k}</option>
                      ))}
                    </select>
                  </label>
                  {["sprite sheet", "tileset"].includes(kind) && (
                    <label className="field">
                      Atlas layout
                      <input
                        value={grid}
                        onChange={(e) => setGrid(e.target.value)}
                        placeholder="16 × 16 px cells, four columns"
                      />
                    </label>
                  )}
                  {!vector && !pixel && <label className="check">
                    <input type="checkbox" checked={resizeOutput} onChange={(e) => setResizeOutput(e.target.checked)} />
                    Resize output
                  </label>}
                  {!vector && !pixel && !resizeOutput && <small className="quiet">Keep the generated image at its original size.</small>}
                  {(vector || pixel || resizeOutput) && <div className="two-col">
                    <Num
                      label={vector ? "ViewBox width" : "Width (px)"}
                      value={size.width}
                      min={1}
                      change={(v) => setSize({ ...size, width: v })}
                    />
                    <Num
                      label={vector ? "ViewBox height" : "Height (px)"}
                      value={size.height}
                      min={1}
                      change={(v) => setSize({ ...size, height: v })}
                    />
                  </div>}
                  <label className="check">
                    <input type="checkbox" checked={alpha} onChange={(e) => setAlpha(e.target.checked)} />
                    Transparent background
                  </label>
                </TaskDisclosure>
                <TaskDisclosure scope="art.generation" name="Generation settings" summary={required ? required.model+" · "+required.effort : undefined}>
                  {store?.issue && <p className="warning" role="status">{store.issue}</p>}
                  <label className="field">
                    Model
                    <select
                      aria-label="Model"
                      value={required?.model ?? model}
                      disabled={!!required}
                      onChange={(e) => {
                        setModel(e.target.value);
                        setEffort(store?.models.find((m) => m.id === e.target.value)?.defaultEffort ?? "");
                      }}
                    >
                      {required ? (
                        <option value={required.model}>{required.model}</option>
                      ) : (
                        store?.models.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name}
                          </option>
                        ))
                      )}
                    </select>
                  </label>
                  <label className="field">
                    Reasoning effort
                    <select
                      aria-label="Reasoning effort"
                      disabled={!!required}
                      value={required?.effort ?? effort}
                      onChange={(e) => setEffort(e.target.value)}
                    >
                      {required ? (
                        <option value={required.effort}>{required.effort}</option>
                      ) : (
                        currentModel?.efforts.map((e) => <option key={e}>{e}</option>)
                      )}
                    </select>
                  </label>
                  {required?.quality && <p className="quiet">{required.quality.toUpperCase()}</p>}
                  <button
                    className="wide"
                    onClick={() =>
                      action(async () => {
                        await invoke("saveArtDefaults", { model, effort, styleId });
                        await load();
                        notice("Project art defaults saved.");
                      })
                    }
                  >
                    Save as project defaults
                  </button>
                </TaskDisclosure>
              </>
            )}
            {tab === "styles" && (
              <>
                <div className="section-head">
                  Project presets{" "}
                  <button title="New preset" onClick={() => setStyle(structuredClone(fresh))}>
                    <Icon name="plus" size={14} />
                  </button>
                </div>
                <div className="clip-list">
                  {store?.styles.map((s) => (
                    <button
                      className={style.id === s.id ? "on" : ""}
                      key={s.id}
                      onClick={() => selectStyle(s)}
                    >
                      {s.name}
                    </button>
                  ))}
                </div>
                <TaskDisclosure scope="art.styles" name="Personal style library">
                  <div className="inline">
                    <select
                      aria-label="Personal style library"
                      value={ref}
                      onChange={(e) => setLibraryId(e.target.value)}
                    >
                      <option value="">Choose a preset…</option>
                      {store?.library?.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                    <button
                      disabled={!ref}
                      onClick={() =>
                        action(async () => {
                          const s = await invoke<Style>("useStyle", { id: ref });
                          await load();
                          selectStyle(s);
                          notice("Style pinned to this project.");
                        })
                      }
                    >
                      Pin
                    </button>
                  </div>
                </TaskDisclosure>
                <details className="art-disclosure" open={!style.id || undefined} key={style.id}>
                  <summary>Edit preset</summary>
                  {(["name", "direction", "palette", "scale", "outline", "shading"] as const).map((k) => (
                    <label className="field" key={k}>
                      {k === "shading" ? "Lighting & shading" : k}
                      {k === "direction" ? (
                        <textarea
                          rows={3}
                          value={style[k]}
                          onChange={(e) => setStyle({ ...style, [k]: e.target.value })}
                        />
                      ) : (
                        <input
                          value={style[k]}
                          onChange={(e) => setStyle({ ...style, [k]: e.target.value })}
                        />
                      )}
                    </label>
                  ))}
                  <details>
                    <summary>Style reference images ({style.references.length})</summary>
                    <div className="ref-list">
                      {[...new Set([...style.references, ...project.assets])].map((a) => (
                        <label className="check" key={a}>
                          <input
                            type="checkbox"
                            checked={style.references.includes(a)}
                            onChange={(e) =>
                              setStyle({
                                ...style,
                                references: e.target.checked
                                  ? [...style.references, a]
                                  : style.references.filter((x) => x !== a),
                              })
                            }
                          />
                          {a}
                        </label>
                      ))}
                    </div>
                  </details>
                  <button
                    className="primary wide"
                    disabled={!style.name.trim()}
                    onClick={() =>
                      action(async () => {
                        const s = await invoke<Style>("saveStyle", { style });
                        await load();
                        selectStyle(s);
                        notice("Preset saved to your library and pinned here.");
                      })
                    }
                  >
                    Save preset
                  </button>
                </details>
              </>
            )}
            {adjustVisited && vector && (
              <div hidden={tab !== "crop"}>
                {targetURL ? (
                  <VectorLayers
                    key={project.path + target}
                    project={project}
                    target={target}
                    preview={setVectorPreview}
                    refresh={(p) => {
                      onSnapshot(p);
                      void load();
                      notice("Vector artwork updated.");
                    }}
                  />
                ) : (
                  <p className="quiet">Import an SVG or adopt a vector draft to edit its layers.</p>
                )}
              </div>
            )}
            {tab === "crop" && !vector && (
              <>
                <div className="section-head">Crop rectangle</div>
                <p className="quiet">Drag across the image to crop. Move the box or drag a corner to adjust it. Shift-drag to pan.</p>
                <div className="two-col">
                  {(["x", "y", "width", "height"] as const).map((k) => (
                    <Num
                      key={k}
                      label={k}
                      min={k === "x" || k === "y" ? 0 : 1}
                      max={{x:fullImage.width-1,y:fullImage.height-1,width:fullImage.width-crop.x,height:fullImage.height-crop.y}[k]}
                      value={crop[k]}
                      change={v=>{
                        const next={...crop,[k]:Math.round(v)};
                        setCrop({...next,width:Math.min(next.width,fullImage.width-next.x),
                          height:Math.min(next.height,fullImage.height-next.y)});
                      }}
                    />
                  ))}
                </div>
                <label className="field">
                  Crop destination
                  <input
                    placeholder={target}
                    value={cropTarget}
                    onChange={(e) => setCropTarget(e.target.value)}
                  />
                </label>
                <button
                  disabled={!source || !crop.width || !crop.height}
                  className="primary wide"
                  onClick={() =>
                    action(async () => {
                      const v = await invoke<Version>("cropArt", {
                        asset: target,
                        versionId: selected?.id,
                        rect: crop,
                        target: cropTarget.trim() || target,
                      });
                      setTarget(v.target);
                      onAsset(v.target);
                      setVersion(v.id);
                      setCropTarget("");
                      await load();
                      setTab("history", v.target);
                      notice("Crop saved as a new revision.");
                    })
                  }
                >
                  Create cropped revision
                </button>
              </>
            )}
            {tab === "history" && (
              <>
                <h3>
                  Revisions <span className="art-count">{list.length}</span>
                </h3>
                {!list.length && (
                  <p className="quiet">Revisions appear here when you generate or crop artwork.</p>
                )}
                <div className="revision-grid">
                  {[...list].reverse().map((v) => (
                    <button
                      aria-pressed={v.id === version}
                      className={v.id === version ? "selected" : ""}
                      key={v.id}
                      onClick={() => setVersion(v.id)}
                    >
                      <div className="checker">
                        <img src={v.url} alt="" />
                      </div>
                      <span>
                        Rev. {list.indexOf(v) + 1}
                        {store?.active[target] === v.id ? " · Active" : ""}
                      </span>
                    </button>
                  ))}
                </div>
                {selected && (
                  <div className="revision-info">
                    <div>
                      <TaskDisclosure scope="art.history" name="Generation record">
                        <p>{selected.prompt}</p>
                        {selected.generationMethod && <small>
                          {selected.generationMethod === "image" ? "Image generation" : "SVG authoring"}
                        </small>}
                        {!!selected.directionReferences?.length && (
                          <details>
                            <summary>
                              Project art direction · {selected.directionReferences.length} references
                            </summary>
                            <p>{selected.quality}</p>
                            <ul>
                              {selected.directionReferences.map((r, i) => (
                                <li key={i}>{r.name}</li>
                              ))}
                            </ul>
                          </details>
                        )}
                        {!!selected.requestReferences?.length && (
                          <small>
                            Reference images · {selected.requestReferences.map((r) => r.name).join(", ")}
                          </small>
                        )}
                        <small>
                          {[
                            selected.styleSnapshot?.name,
                            selected.model,
                            selected.effort,
                            new Date(selected.created).toLocaleString(),
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </small>
                        {selected.styleSnapshot && (
                          <details>
                            <summary>Generation style</summary>
                            <p>
                              {[
                                selected.styleSnapshot.direction,
                                selected.styleSnapshot.palette,
                                selected.styleSnapshot.scale,
                                selected.styleSnapshot.outline,
                                selected.styleSnapshot.shading,
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                            </p>
                          </details>
                        )}
                      </TaskDisclosure>
                    </div>
                  </div>
                )}
              </>
            )}
            {error && (
              <p className="warning" role="alert">
                {error}
              </p>
            )}
          </aside></WorkspaceInspector>
          <section
            className="art-stage"
            aria-label={tab === "styles" ? "Style references" : "Artwork preview"}
          >
            <div className="art-activity">
              <AssetGenerationProgress projectPath={project.path} />
              {ownBusy && (
                <button
                  onClick={() =>
                    action(async () => {
                      await invoke("cancelArt");
                    })
                  }
                >
                  Cancel generation
                </button>
              )}
            </div>
            {tab === "styles" ? (
              <>
                {required && (
                  <fieldset className="asset-refs adv-direction" disabled={busy || editingDirection}>
                    <legend>Project art direction</legend>
                    <span className="quiet">Every generation uses these references.</span>
                    <ul>
                      {store?.directionReferences?.map((row) => (
                        <li key={row.file}>
                          <a
                            href={row.url}
                            onClick={(e) => {
                              e.preventDefault();
                              setRemovingDirection(row.file === removingDirection ? "" : row.file);
                            }}
                            aria-label={"View " + row.name}
                          >
                            <img src={row.url} alt={row.name} />
                          </a>
                          <span title={row.name}>{row.name}</span>
                          <button
                            type="button"
                            onClick={() =>
                              setRemovingDirection(row.file === removingDirection ? "" : row.file)
                            }
                            aria-label={"Manage " + row.name}
                          >
                            …
                          </button>
                        </li>
                      ))}
                    </ul>
                    {store?.directionReferences
                      ?.filter((row) => row.file === removingDirection)
                      .map((row) => (
                        <div key={row.file} className="adv-direction-preview">
                          <img src={row.url} alt={row.name} />
                          <small>
                            {row.width} × {row.height}
                          </small>
                          <button type="button" onClick={() => void editDirection(row.file)}>
                            Remove from project direction
                          </button>
                          <button type="button" onClick={() => setRemovingDirection("")}>
                            Close preview
                          </button>
                        </div>
                      ))}
                    <button type="button" onClick={() => void editDirection()}>
                      {editingDirection ? "Updating…" : "Add project references…"}
                    </button>
                  </fieldset>
                )}
                <h3>
                  Preset references <span className="art-count">{presetRefs.length}</span>
                </h3>
                {presetRefs.length ? (
                  <ul className="art-style-refs">
                    {presetRefs.map(({ file, url }) => (
                      <li key={file}>
                        {url && <img src={url} alt="" />}
                        <span>{file.split("/").pop()}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="quiet">Choose reference images in Edit preset to guide this style.</p>
                )}
              </>
            ) : (
              <>
                <div className="section-head">
                  {target.split("/").pop() || "New artwork"}
                  <div className="inline">
                    {tab === "history" && project.assets.includes(target) &&
                      <button disabled={busy || deleting} onClick={()=>void reviewArtwork({kind:"asset",file:target})}>Delete artwork</button>}
                    {tab === "history" && selected &&
                      <button disabled={busy || deleting} onClick={()=>void reviewArtwork({kind:"revision",id:selected.id})}>Delete revision</button>}
                    {tab === "history" && (deletionHistory?.canUndo || deletionHistory?.canRedo || artHistory.undo.length > 0 || artHistory.redo.length > 0) && <>
                      <button disabled={busy || deleting || !(deletionHistory?.canUndo ?? artHistory.undo.length)}
                        onClick={()=>deletionHistory ? deletionHistory.step(true) : void stepArtwork(true)}>Undo</button>
                      <button disabled={busy || deleting || !(deletionHistory?.canRedo ?? artHistory.redo.length)}
                        onClick={()=>deletionHistory ? deletionHistory.step(false) : void stepArtwork(false)}>Redo</button>
                    </>}
                    {selected && tab === "generate" &&
                      <button onClick={()=>changePurpose("history")}>Revision history</button>}
                    {selected && (tab === "generate" || tab === "history") &&
                      <button className="primary" disabled={busy || usingDraft || store?.active[target]===selected.id} onClick={() => void useDraft()}>
                        {store?.active[target]===selected.id?"Active revision":restoring?"Restore revision":"Use in game"}
                      </button>}
                    {selected?.placement && destination && (tab === "generate" || tab === "history") &&
                      <button disabled={busy || usingDraft} onClick={() => void useDraft(true)}>
                        {selected.placement.kind === "background" ? "Set background" :
                          selected.placement.kind === "replace-sprite" ? "Replace " + selected.placement.entity : "Place sprite"} in {destination}
                      </button>}
                    {onPlaceAsset && placementLabel && targetURL && (tab === "generate" || tab === "history") &&
                      (!selected || store?.active[target] === selected.id) &&
                      <button disabled={busy || usingDraft} onClick={() => onPlaceAsset(target)}>{placementLabel}</button>}
                    {tab === "history" && (
                      <button
                        disabled={!source || !list.length}
                        aria-pressed={compare}
                        className={compare ? "on" : ""}
                        onClick={() => {
                          if (!compare && !against && selected?.sourceURL) setComparisonId(generatedSource);
                          setCompare(!compare);
                        }}
                      >
                        Compare
                      </button>
                    )}
                  </div>
                </div>
                {(draftDimensions || sourceDimensions || footprint) && <div className="art-image-sizes" aria-label="Artwork dimensions">
                  {sourceDimensions && <span>Source <strong>{dimensions(sourceDimensions)} {vector ? "units" : "px"}</strong></span>}
                  {draftDimensions && <span>{selected && store?.active[target] !== selected.id ? "Draft" : "Project asset"}
                    <strong>{dimensions(draftDimensions)} {vector ? "units" : "px"}</strong>
                  </span>}
                  {footprint && <span title={`Whole placement in ${project.document.name} before camera clipping`}>
                    Base camera at 1080p <strong>≈ {dimensions(footprint)} px</strong>
                  </span>}
                </div>}
                <div className={"art-canvases" + (tab === "history" && compare ? " split" : "")}>
                  {tab === "history" && compare && (
                    <figure>
                      <figcaption>
                        <select
                          aria-label="Comparison revision"
                          value={comparisonId}
                          onChange={(e) => setComparisonId(e.target.value)}
                        >
                          <option value="">Project image</option>
                          {selected?.sourceURL && <option value={generatedSource}>
                            Generated source{sourceDimensions ? ` · ${dimensions(sourceDimensions)}` : ""}
                          </option>}
                          {list.map((v, i) => (
                            <option key={v.id} value={v.id}>
                              Revision {i + 1}
                            </option>
                          ))}
                        </select>
                      </figcaption>
                      <ArtImageViewport key={JSON.stringify([project.path, target, comparisonId, other])} alt="Comparison artwork" src={other}>
                        <span className="art-empty">No image available for comparison</span>
                      </ArtImageViewport>
                    </figure>
                  )}
                  <figure>
                    <figcaption>
                      {selected ? "Revision " + (list.indexOf(selected) + 1) : "Project image"}
                      {selected && (
                        <small style={{ marginLeft: "auto" }}>
                          {vector
                            ? "Editable SVG"
                            : selected.transparent === undefined
                              ? selected.alpha
                                ? "Alpha channel"
                                : "Opaque PNG"
                              : selected.transparent
                                ? "Transparent PNG"
                                : "Opaque PNG"}
                        </small>
                      )}
                    </figcaption>
                    <ArtImageViewport key={JSON.stringify([project.path, target, selected?.id])} alt={target}
                      crop={tab==="crop" && !vector && fullImage.width>0 && fullImage.height>0 ? {rect:crop,change:setCrop} : undefined}
                      src={source && vector && tab === "crop" && vectorPreview ? vectorPreview : source}>
                      <span className="art-empty">
                        <Icon name="paintbox" size={36} />
                        Choose artwork or generate a revision
                      </span>
                    </ArtImageViewport>
                  </figure>
                </div>
              </>
            )}
          </section>
        </div>}
      </PurposeTabs>
      {deleteReview && <div className="modal-back" data-studio-overlay="artwork-deletion" onKeyDown={event=>{
        if(event.key==="Escape"&&!deleting){event.preventDefault();setDeleteReview(undefined);}
      }}>
        <section className="modal" role="dialog" aria-modal="true" aria-label="Delete artwork">
          <h2>Delete {deleteReview.review.label}?</h2>
          {deleteReview.review.uses.length > 0 ? <>
            <h3>Used by</h3>
            <ul>{deleteReview.review.uses.map((use,index)=><li key={index}>
              {(use.kind === "revision" || use.kind === "style" ||
                  (openArtworkUse && use.kind !== "manifest" && use.kind !== "art-request"))
                ? <button onClick={()=>showArtworkUse(use)}>{use.label}</button> : use.label}
            </li>)}</ul>
          </> : <p>You can restore it with Undo.</p>}
          {error && <p role="alert">{error}</p>}
          <footer>
            <button autoFocus disabled={deleting} onClick={()=>setDeleteReview(undefined)}>Cancel</button>
            <button className="primary" disabled={deleting || deleteReview.review.uses.length > 0}
              onClick={()=>void deleteArtwork()}>Delete</button>
          </footer>
        </section>
      </div>}
    </div>
  );
}
