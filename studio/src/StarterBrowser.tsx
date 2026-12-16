import { useId, useRef, useState, type CSSProperties } from "react";
import { Icon } from "./Icon";
import { ProfileField } from "./ArtProfile";
import { TaskDisclosure } from "./TaskDisclosure";
import type { ArtProfile, Starter } from "./data";

const bellhop = new URL("./assets/starter.png", import.meta.url).href;
const depot = new URL("./assets/depot.png", import.meta.url).href;
const sideview = new URL("./assets/covers/sideview.webp", import.meta.url).href;
const exampleCovers = {
  bellhop,
  depot,
  sideview,
  liquid: new URL("./assets/covers/liquid.webp", import.meta.url).href,
  lumenwake: new URL("./assets/covers/lumenwake.webp", import.meta.url).href,
  "lumenwake-orbital-deco": new URL("./assets/covers/lumenwake-orbital-deco.webp", import.meta.url).href,
};
const covers: Record<string, string> = exampleCovers;

export type StarterMode = "blank" | "example";

export type BrowserProject = { name: string; path: string; coverURL?: string; example?: keyof typeof exampleCovers; profile?: string };

function ProjectCover({ title, identity, custom, example }: {
  title: string; identity: string; custom?: string; example?: string;
}) {
  const [failed, setFailed] = useState<readonly string[]>([]);
  const url = custom && !failed.includes(custom) ? custom : example && !failed.includes(example) ? example : undefined;
  if (url) return <div className="project-cover" data-cover-kind={url === custom ? "custom" : "example"}>
    <img key={url} src={url} alt="" draggable={false}
      onError={() => setFailed(previous => previous.includes(url) ? previous : [...previous, url])}/>
  </div>;

  const words = title.trim().split(/\s+/).filter(Boolean);
  const initials = (words.length > 1 ? [...words[0]][0] + [...words[words.length - 1]][0] : [...(words[0] ?? "")].slice(0, 2).join("")).toUpperCase();
  let hue = 0;
  for (const letter of identity) hue = (hue * 31 + letter.codePointAt(0)!) % 360;
  return <div className="project-cover title-cover" data-cover-kind="title" aria-hidden="true"
    style={{"--cover-hue": hue} as CSSProperties}><span>{initials || "·"}</span></div>;
}

function shortFolder(path: string) {
  if (path.length <= 46) return path;
  const parts = path.split(/[\\/]/).filter(Boolean);
  const separator = path.includes("\\") ? "\\" : "/";
  return parts.length > 2 ? "…" + separator + parts.slice(-2).join(separator) : path;
}

export function ProjectLibrary({ recent, showcases, starter, create, open }: {
  recent: BrowserProject[] | null;
  showcases: BrowserProject[];
  starter?: Starter;
  create: () => void;
  open: (path: string) => void;
}) {
  const [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const recentLabel = useId(), examplesLabel = useId();
  if (!recent) return <p className="project-library-status" role="status">Loading projects…</p>;
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const visible = (project: BrowserProject) => {
    const text = `${project.name} ${project.path} ${project.profile ?? ""}`.toLowerCase();
    return words.every(word => text.includes(word));
  };
  const recentPaths = new Set(recent.map(project => project.path.replaceAll("\\", "/").toLowerCase()));
  const examples = showcases.filter(project => !recentPaths.has(project.path.replaceAll("\\", "/").toLowerCase()));
  const filteredRecent = recent.filter(visible), filteredExamples = examples.filter(visible);

  function projectRow(project: BrowserProject) {
    return <button key={project.path} className="project-row" title={project.path} aria-label={project.name}
      aria-description={project.path} onClick={() => open(project.path)}>
      <ProjectCover title={project.name} identity={project.path} custom={project.coverURL}
        example={project.example ? exampleCovers[project.example] : undefined} />
      <span className="project-row-name"><strong>{project.name}</strong><small>{shortFolder(project.path)}</small></span>
      {project.profile && <small className="project-row-profile">{project.profile}</small>}
      <Icon name="arrow" size={15} />
    </button>;
  }

  return <div className="project-library">
    {!recent.length && !words.length && <section className="first-project" aria-label="Start a project">
      <ProjectCover title={starter?.label ?? "Platformer"} identity="bellhop" example={covers[starter?.coverKey ?? "bellhop"]} />
      <button className="first-project-action" onClick={create}>
        <span><strong>Create a platformer</strong><small>{starter?.exampleName ?? "Bellhop on the Breeze"}</small></span>
        <Icon name="arrow" size={16} />
      </button>
    </section>}
    {!!(recent.length || examples.length) && <div className="project-search" role="search">
      <Icon name="search" size={15} />
      <input ref={search} type="search" aria-label="Find a project" placeholder="Find a project" value={query} onChange={event => setQuery(event.target.value)} />
      {query && <button className="project-search-clear" type="button" aria-label="Clear project search" onClick={() => { setQuery(""); search.current?.focus(); }}>
        <Icon name="close" size={13} />
      </button>}
    </div>}
    {!!filteredRecent.length && <section aria-labelledby={recentLabel}>
      <h2 className="library-list-title" id={recentLabel}>Recent projects</h2>
      <div className="project-list">{filteredRecent.map(projectRow)}</div>
    </section>}
    {!!filteredExamples.length && <section aria-labelledby={examplesLabel}>
      <h2 className="library-list-title" id={examplesLabel}>Example projects</h2>
      <div className="project-list">{filteredExamples.map(projectRow)}</div>
    </section>}
    {!!words.length && !filteredRecent.length && !filteredExamples.length && <p className="project-library-status" role="status">No matching projects.</p>}
  </div>;
}

export function StarterOptions({ scope, starters, starter, setStarter, artProfile, setArtProfile }: {
  scope: string; starters: Starter[]; starter: Starter["id"]; setStarter: (id: Starter["id"]) => void;
  artProfile: ArtProfile; setArtProfile: (profile: ArtProfile) => void;
}) {
  const label = starters.find(option => option.id === starter)?.label ?? starter;
  const controls=<>
    <label className="field">Game style
      <select aria-label="Starter" value={starter} onChange={e => setStarter(e.target.value as Starter["id"])}>
        {starters.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
      </select>
    </label>
    <ProfileField value={artProfile} change={setArtProfile} />
  </>;
  return scope==="projects.create"?controls:<TaskDisclosure scope={scope} name="Starter and art style" summary={label + " · " + artProfile.replaceAll("-", " ")} className="project-options">{controls}</TaskDisclosure>;
}

export function StarterBrowser({
  starters,
  choose,
  empty,
  idea,
}: {
  starters: Starter[];
  choose: (id: Starter["id"], mode: StarterMode) => void;
  empty: () => void;
  idea: () => void;
}) {
  const tile = (card: Starter) => <button key={card.id} className="starter-tile" aria-label={card.createLabel}
    onClick={() => choose(card.id, card.tutorial || !card.modes.includes("example") ? "blank" : "example")}>
    <ProjectCover title={card.label} identity={card.id} custom={card.coverURL}
      example={card.coverKey ? covers[card.coverKey] : undefined} />
    <span className="starter-caption">
      <strong>{card.label}</strong>
      <small>{card.tutorial ? card.category + " · " + card.description : card.description}</small>
    </span>
    <Icon name="arrow" size={15} />
  </button>;
  const tutorialStarters = starters.filter(card => card.tutorial);
  return (
    <div className="starter-shelf">
        <button className="browser-idea" aria-label="Create empty 2D project" onClick={empty}>
          <Icon name="plus" size={16}/><strong>Empty 2D project</strong><Icon name="arrow" size={15}/></button>
      {starters.filter(card => !card.tutorial).map(tile)}
      {tutorialStarters.length > 0 && <h2 className="hollowmere-shelf-title">Hollowmere tutorials</h2>}
      {tutorialStarters.map(tile)}
      {starters.some(starter=>starter.idea) && <button className="browser-idea" aria-label="Create from idea" onClick={idea}>
        <Icon name="sparks" size={16} /><strong>Create from idea</strong><Icon name="arrow" size={15} />
      </button>}
    </div>
  );
}
