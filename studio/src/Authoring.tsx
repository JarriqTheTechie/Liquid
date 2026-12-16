import { useEffect, useRef, useState } from "react";
import {TaskDisclosure} from "./TaskDisclosure";
import type {ArtProfile} from "./data";
import {
  errorText,
  invoke,
  type ArtState,
  type Config,
  type Level,
  type Project,
  type Proposal,
  type ProposalKind,
  type ProposalProgress,
  type Starter,
} from "./data";
import { Icon } from "./Icon";
import { ProposalReview } from "./ProposalReview";
import { StarterOptions } from "./StarterBrowser";
import { GenerationProgress } from "./ArtGeneration";

const scopes: Record<ProposalKind, string> = {
  idea: "Game idea",
  room: "Room layout",
  tiles: "Tile region",
  objects: "Gameplay objects",
  doors: "Room links",
  movement: "Movement preset",
  clips: "Animation clips",
  rules: "Gameplay rules and scenarios",
};
const promptHints: Record<ProposalKind, string> = {
  idea: "A lantern workshop with two connected rooms and lost parcels to collect…",
  room: "Build a short route around a central landmark…",
  tiles: "Paint a path across the selected area…",
  objects: "Place three pickups along the route…",
  doors: "Connect this room to the next with a return door…",
  movement: "Give the player a slower start and quicker braking…",
  clips: "Make the walk cycle feel brisker…",
  rules: "Unlock the vault after the third distinct pickup and add scenarios for two and three pickups.",
};
type Props = {
  visible: boolean;
  initial: ProposalKind;
  selection: string;
  starters: Starter[];
  project: Project | null;
  level?: Level;
  config?: Config;
  close: () => void;
  pending: (p: boolean) => void;
  activity: (p: boolean) => void;
  artBusy: boolean;
  beforeRequest: () => Promise<void>;
  accept: (p: Proposal, hash?: string, acknowledgeExpectations?: boolean) => Promise<Proposal | void>;
  notify: (s: string) => void;
};
export function Authoring(p: Props) {
  const [scope, setScope] = useState(p.initial),
    [starter, setStarter] = useState<Starter["id"]>("bellhop");
  const [artProfile,setArtProfile]=useState<ArtProfile>("pixel-art");
  const [prompt, setPrompt] = useState(""),
    [selection, setSelection] = useState(p.selection),
    [proposal, setProposal] = useState<Proposal | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  useEffect(() => setAcknowledged(false), [proposal?.id, proposal?.baseHash]);
  const [reviewHash, setReviewHash] = useState(""),
    [stale, setStale] = useState(false),
    [busy, setBusy] = useState<"" | "generate" | "apply">(""),
    [err, setErr] = useState("");
  const [models, setModels] = useState<ArtState["models"]>([]),
    [model, setModel] = useState(""),
    [effort, setEffort] = useState(""),
    [issue, setIssue] = useState("");
  const [region, setRegion] = useState(["0", "0", "8", "8"]),
    [useRegion, setUseRegion] = useState(false);
  const layers =
    p.level?.world2d.entities
      .filter((n) => n.kind === "tile_layer")
      .map((n) => n.name)
      .filter((s): s is string => !!s) ?? [];
  const [tileLayer, setTileLayer] = useState(layers.includes(p.selection) ? p.selection : (layers[0] ?? ""));
  const [revision, setRevision] = useState(false),
    [revisionPrompt, setRevisionPrompt] = useState("");
  const request = useRef<{id: string; sent: boolean; cancelled: boolean} | null>(null);
  const [progress, setProgress] = useState<(ProposalProgress & {startedAt: number}) | null>(null);
  const lock = useRef(false),
    mounted = useRef(true),
    focus = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    mounted.current = true;
    let active = true;
    const unsubscribe = window.studio?.onProposalProgress?.(next => {
      if (!request.current || request.current.id !== next.requestId || request.current.cancelled) return;
      setProgress(previous => {
        if (request.current?.cancelled || request.current?.id !== next.requestId ||
            !previous || previous.requestId !== next.requestId ||
            (next.attempt !== undefined && next.attempt < (previous.attempt ?? 1))) return previous;
        const attempt = next.attempt ?? previous.attempt;
        const sameAttempt = attempt === (previous.attempt ?? 1);
        return {...next, startedAt: previous.startedAt, attempt,
          receivedChars: next.receivedChars ?? (sameAttempt ? previous.receivedChars : undefined),
          operationCount: next.operationCount ?? (sameAttempt ? previous.operationCount : undefined)};
      });
    });
    invoke<{ models: ArtState["models"]; defaults: { model: string; effort: string }; issue?: string }>(
      "authorModels",
    )
      .then((r) => {
        if (!active) return;
        setModels(r.models);
        const m = r.models.find((x) => x.id === r.defaults.model) ?? r.models[0];
        setModel(m?.id ?? "");
        setEffort(m?.efforts.includes(r.defaults.effort) ? r.defaults.effort : (m?.defaultEffort ?? ""));
        setIssue(r.issue ?? "");
      })
      .catch((e) => active && setIssue(errorText(e)));
    return () => {
      unsubscribe?.();
      active = false;
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (p.visible && !proposal) focus.current?.focus();
  }, [p.visible]);
  async function generate(revise = false) {
    const instruction = (revise ? revisionPrompt : prompt).trim();
    if (lock.current || !instruction) return;
    if (p.artBusy) {
      setErr("An artwork request is running. Finish or cancel it before generating a proposal.");
      return;
    }
    lock.current = true;
    const currentRequest = {id: crypto.randomUUID(), sent: false, cancelled: false};
    request.current = currentRequest;
    setProgress({requestId: currentRequest.id, startedAt: Date.now(), stage: "preparing", label: "Preparing proposal", attempt: 1});
    setBusy("generate");
    setErr("");
    p.pending(true);
    p.activity(true);
    try {
      await p.beforeRequest();
      if (currentRequest.cancelled || !mounted.current) throw Error("Generation cancelled.");
      const rect =
        scope === "tiles" && useRegion
          ? "; tile rectangle x=" +
            region[0] +
            ", y=" +
            region[1] +
            ", width=" +
            region[2] +
            ", height=" +
            region[3]
          : "";
      currentRequest.sent = true;
      const result = await invoke<Proposal>("generateProposal", {
        requestId: currentRequest.id,
        kind: scope,
        prompt: instruction,
        starter: p.project?.config.starter ?? starter,
        artProfile: scope === "idea" ? (proposal?.config.artProfile ?? artProfile) : undefined,
        level: p.project ? p.level?.id : undefined,
        selection: (selection + rect).trim(),
        region:
          scope === "tiles" && useRegion
            ? {
                layer: tileLayer,
                column: Number(region[0]),
                row: Number(region[1]),
                columns: Number(region[2]),
                rows: Number(region[3]),
              }
            : undefined,
        model: model || undefined,
        effort: effort || undefined,
        previousId: revise ? proposal?.id : undefined,
      });
      if (!mounted.current) return;
      if (currentRequest.cancelled) throw Error("Generation cancelled.");
      setProposal(result);
      setStale(false);
      setReviewHash("");
      setRevision(false);
      setRevisionPrompt("");
      p.notify("Proposal ready to review.");
    } catch (e) {
      if (mounted.current) {
        setErr(errorText(e));
        if (!proposal) p.pending(false);
      }
    } finally {
      request.current = null;
      lock.current = false;
      p.activity(false);
      if (mounted.current) {
        setProgress(null);
        setBusy("");
      }
    }
  }
  async function cancel() {
    const current = request.current;
    if (!current || current.cancelled) return;
    current.cancelled = true;
    setProgress(previous => previous && {...previous, stage: "cancelling", label: "Cancelling generation"});
    if (!current.sent) return;
    try {
      await invoke("cancelProposal", {requestId: current.id});
    } catch (e) {
      if (request.current !== current || !mounted.current) return;
      current.cancelled = false;
      setProgress(previous => previous && {...previous, stage: "waiting", label: "Waiting for proposal"});
      setErr(errorText(e));
    }
  }
  async function accept() {
    if (!proposal || lock.current) return;
    lock.current = true;
    setBusy("apply");
    setErr("");
    try {
      if (proposal.expectationChanges?.length && !acknowledged)
        throw Error("Review and acknowledge changes to existing scenario expectations.");
      const update = await p.accept(proposal, reviewHash || undefined, acknowledged);
      if (update && mounted.current) {
        setProposal(update);
        setStale(true);
        setReviewHash(update.baseHash);
      }
    } catch (e) {
      if (mounted.current) setErr(errorText(e));
    } finally {
      lock.current = false;
      if (mounted.current) setBusy("");
    }
  }
  if (!p.visible) return null;
  const idea = scope === "idea",
    current = models.find((m) => m.id === model);
  const progressDetail = progress && [
    (progress.attempt ?? 1) > 1 && "Attempt " + progress.attempt,
    !!progress.operationCount && progress.operationCount.toLocaleString() + (progress.operationCount === 1 ? " edit received" : " edits received"),
    !!progress.receivedChars && progress.receivedChars.toLocaleString() + " characters received",
  ].filter(Boolean).join(" · ");
  return (
    <div className={"modal-back author-back"+(idea?"":" context-author")}>
      <section
        role="dialog"
        aria-modal={idea}
        aria-label={idea ? "Create from idea" : "Ask Studio"}
        className="modal author-modal"
      >
        <div className="author-heading">
          <span className="idea-glyph">
            <Icon name="sparks" size={20} />
          </span>
          <div>
            <small>{revision ? "Revise proposal" : proposal ? "Review proposal" : "AI authoring"}</small>
            <h2>{idea ? "Create from idea" : scopes[scope]}</h2>
          </div>
          <button
            aria-label="Close authoring"
            className="iconbtn"
            disabled={busy === "apply"}
            onClick={p.close}
          >
            <Icon name="close" />
          </button>
        </div>
        {!revision && stale && (
          <p role="alert" className="warning">
            The project changed after generation. Review this updated comparison before applying.
          </p>
        )}
        {!revision && proposal && (
          <ProposalReview
            key={proposal.id + proposal.baseHash}
            proposal={proposal}
            project={p.project}
            level={p.level}
            config={p.config}
          />
        )}
        {!revision && stale && !!proposal?.conflicts?.length && (
          <div className="warning" role="alert">
            <b>Changed since generation</b>
            <ul>
              {proposal.conflicts.map((item, i) => (
                <li key={i}>{item}</li>
              ))}
            </ul>
          </div>
        )}
        {!revision && !!proposal?.expectationChanges?.length && (
          <div className="warning">
            <b>Existing scenario expectations will change</b>
            <ul>
              {proposal.expectationChanges.map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ul>
            <label className="check">
              <input
                type="checkbox"
                checked={acknowledged}
                onChange={(e) => setAcknowledged(e.target.checked)}
              />
              I reviewed the changed expectations
            </label>
          </div>
        )}
        {!proposal && (
          <>
            {!idea && <TaskDisclosure scope="classic.authoring" name="Target and scope" summary={selection || scopes[scope]}>
              <label className="field">
                Edit scope
                <select
                  aria-label="Edit scope"
                  value={scope}
                  onChange={(e) => {
                    setScope(e.target.value as ProposalKind);
                    setSelection("");
                  }}
                >
                  {Object.entries(scopes)
                    .filter(([k]) => k !== "idea")
                    .map(([k, v]) => (
                      <option value={k} key={k}>
                        {v}
                      </option>
                    ))}
                </select>
              </label>
              <label className="field">
                Selection
                <input
                  value={selection}
                  placeholder={p.level?.name ?? "Current room"}
                  onChange={(e) => setSelection(e.target.value)}
                />
              </label>
            </TaskDisclosure>}
            {scope === "tiles" && (
              <>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={useRegion}
                    onChange={(e) => setUseRegion(e.target.checked)}
                  />
                  Limit to a tile rectangle
                </label>
                {useRegion && (
                  <>
                    <label className="field">
                      Target layer
                      <select
                        aria-label="Target layer"
                        value={tileLayer}
                        onChange={(e) => setTileLayer(e.target.value)}
                      >
                        {layers.map((n) => (
                          <option key={n}>{n}</option>
                        ))}
                      </select>
                    </label>
                    <div className="region-fields">
                      {["X", "Y", "Width", "Height"].map((k, i) => (
                        <label className="field" key={k}>
                          {k} (tiles)
                          <input
                            type="number"
                            step={1}
                            min={i < 2 ? 0 : 1}
                            value={region[i]}
                            onChange={(e) => setRegion(region.map((v, n) => (n === i ? e.target.value : v)))}
                          />
                        </label>
                      ))}
                    </div>
                  </>
                )}
              </>
            )}
            <label className="field">
              {idea ? "Game idea" : "Instructions"}
              <textarea
                ref={focus}
                aria-label={idea ? "Game idea" : "Instructions"}
                rows={4}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder={promptHints[scope]}
              />
            </label>
            {idea && <StarterOptions scope="projects.idea" starters={p.starters.filter(item=>item.idea)} starter={starter} setStarter={setStarter}
              artProfile={artProfile} setArtProfile={setArtProfile} />}
          </>
        )}
        {revision && (
          <label className="field">
            Revision instructions
            <textarea
              value={revisionPrompt}
              onChange={(e) => setRevisionPrompt(e.target.value)}
              rows={3}
              autoFocus
            />
          </label>
        )}
        {(!proposal || revision) && (
          <TaskDisclosure scope={idea?"home.idea":"classic.authoring"} name="Generation settings" className="author-options">
            <div className="two-col">
              <label className="field">
                Model
                <select
                  value={model}
                  onChange={(e) => {
                    setModel(e.target.value);
                    setEffort(models.find((m) => m.id === e.target.value)?.defaultEffort ?? "");
                  }}
                >
                  {!models.length && <option value="">Project default</option>}
                  {models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                Reasoning effort
                <select value={effort} onChange={(e) => setEffort(e.target.value)}>
                  {!current && <option value="">Default</option>}
                  {current?.efforts.map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </select>
              </label>
            </div>
          </TaskDisclosure>
        )}
        {(!proposal || revision) && issue && <p className="quiet" role="status">{issue}</p>}
        {err && (
          <p role="alert" className="warning">
            {err}
          </p>
        )}
        {busy === "generate" && progress && <GenerationProgress name="Proposal generation progress" label={progress.label}
          startedAt={progress.startedAt} detail={progressDetail || undefined}/>}
        <footer>
          {busy === "generate" ? (
            <>
              <button disabled={progress?.stage === "cancelling"} onClick={cancel}>
                Cancel generation
              </button>
              <button onClick={p.close}>Continue editing</button>
            </>
          ) : revision ? (
            <>
              <button onClick={() => setRevision(false)}>Back to review</button>
              <button className="primary" disabled={!revisionPrompt.trim()} onClick={() => generate(true)}>
                Generate revision
              </button>
            </>
          ) : proposal ? (
            <>
              <button
                disabled={!!busy}
                onClick={() => {
                  setProposal(null);
                  p.pending(false);
                  setRevision(false);
                  setErr("");
                  setStale(false);
                }}
              >
                Discard proposal
              </button>
              <button disabled={!!busy} onClick={() => setRevision(true)}>
                Revise draft
              </button>
              <button
                className="primary"
                disabled={!!busy || (!!proposal.expectationChanges?.length && !acknowledged)}
                onClick={accept}
              >
                {busy === "apply"
                  ? "Applying…"
                  : idea
                    ? "Create project"
                    : stale
                      ? "Apply reviewed changes"
                      : "Apply proposal"}
              </button>
            </>
          ) : (
            <>
              <button onClick={p.close}>Close</button>
              <button
                disabled={
                  !prompt.trim() ||
                  (scope === "tiles" &&
                    useRegion &&
                    region.some((n, i) => !n || !Number.isInteger(Number(n)) || Number(n) < (i < 2 ? 0 : 1)))
                }
                className="primary"
                onClick={() => generate()}
              >
                Generate proposal
              </button>
            </>
          )}
        </footer>
      </section>
    </div>
  );
}
