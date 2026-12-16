import {useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode} from "react";
import {createPortal, flushSync} from "react-dom";
import {Icon, Mark, Wordmark} from "./Icon";
import {useAppearance} from "./Appearance";
import {useControllerSettings} from "./ControllerSettings";
import {taskCommands} from "./TaskDisclosure";
import type {MapName} from "./editorDestinations";
import "./workflows.css";

const workflows = ["Build", "Art", "Animation", "Gameplay", "Playtest"] as const;
export type Workflow = typeof workflows[number];
const purposes: Record<Workflow, string> = {
  Build: "Lay out rooms and place objects",
  Gameplay: "Define rules and game behavior",
  Art: "Create, import, and adjust artwork",
  Animation: "Animate characters and objects",
  Playtest: "Play your game and check for issues",
};
type Action = {id: string; label: string; run: () => void; disabled?: boolean};
type DrawerAction = Action & {icon?: string; description?: string; active?: boolean};
export type StudioCommand = Action & {group: string; keywords?: string};
export type WorkflowCommand = StudioCommand;

/** Use the arrows to switch between purposes without tabbing through every label. */
export function PurposeTabs<T extends string>({label, items, value, onChange, getLabel, panelId, children}: {
  label: string; items: readonly T[]; value: T; onChange: (value:T) => void;
  getLabel?: (value:T) => string; panelId?: string; children?: ReactNode;
}) {
  const id = useId();
  const panel = panelId ?? (children != null ? id+"-panel" : undefined);
  function key(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let next: number;
    switch (event.key) {
      case "ArrowRight": next = (index+1)%items.length; break;
      case "ArrowLeft": next = (index+items.length-1)%items.length; break;
      case "Home": next = 0; break;
      case "End": next = items.length-1; break;
      default: return;
    }
    event.preventDefault();
    document.getElementById(id+"-"+next)?.focus();
    onChange(items[next]);
  }
  return <>
    <div className="wf-purpose-tabs" role="tablist" aria-label={label}>
      {items.map((item,index)=><button key={item} type="button" id={id+"-"+index} role="tab"
        aria-selected={item===value} tabIndex={item===value?0:-1} aria-controls={panel}
        onKeyDown={event=>key(event,index)} onClick={()=>onChange(item)}>{getLabel?.(item) ?? item}</button>)}
    </div>
    {children != null && <div role="tabpanel" className="wf-purpose-panel" id={panel}
      aria-labelledby={id+"-"+items.indexOf(value)}>{children}</div>}
  </>;
}

function menuKeys(event: KeyboardEvent<HTMLDivElement>) {
  const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"));
  if (!buttons.length) return;
  const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
  let next: number;
  switch (event.key) {
    case "ArrowDown": next = (i+1)%buttons.length; break;
    case "ArrowUp": next = (i+buttons.length-1)%buttons.length; break;
    case "Home": next = 0; break;
    case "End": next = buttons.length-1; break;
    default: return;
  }
  event.preventDefault();
  buttons[next].focus();
}

function ActionDrawer({id, title, project, side, items, dismiss, choose}: {
  id: string; title: string; project?: string; side: "left" | "right"; items: DrawerAction[];
  dismiss: () => void; choose: (action: Action) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    (element.querySelector<HTMLElement>('[aria-current="page"]:not(:disabled)') ??
      element.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)'))?.focus({preventScroll:true});
    return () => element.close();
  }, []);
  return createPortal(<dialog ref={dialog} id={id} aria-label={title} data-side={side} data-studio-overlay="menu"
    className="wf-action-drawer" onCancel={event=>{event.preventDefault();dismiss();}}
    onClick={event=>{
      if(event.target!==event.currentTarget) return;
      const {left,right,top,bottom}=event.currentTarget.getBoundingClientRect();
      if(event.clientX<left||event.clientX>right||event.clientY<top||event.clientY>bottom) dismiss();
    }}>
    <div className="wf-drawer-frame">
      <div className="wf-drawer-heading">
        <div><h2>{title}</h2>{project && <p>{project}</p>}</div>
        <button type="button" title="Close" aria-label={"Close "+title.toLowerCase()} onClick={dismiss}><Icon name="close" size={15}/></button>
      </div>
      <div className="wf-drawer-actions" role="menu" aria-label={title} onKeyDown={menuKeys}>
        {items.map(item=><button type="button" role="menuitem" key={item.id} disabled={item.disabled}
          aria-label={item.label} aria-description={item.description} aria-current={item.active?"page":undefined}
          onClick={()=>choose(item)}>
          <span className="wf-action-glyph"><Icon name={item.icon??"settings"} size={16}/></span>
          <span className="wf-action-label">{item.label}{item.description && <small>{item.description}</small>}</span>
          {item.active && <Icon name="check" size={14}/>}
        </button>)}
      </div>
    </div>
  </dialog>,document.body);
}

function search(commands: StudioCommand[], query: string) {
  const phrase = query.toLowerCase().trim();
  const words = phrase.split(/\s+/);
  if (!phrase) return commands;
  return commands.map(command => {
    const label = command.label.toLowerCase();
    const terms = [label, command.keywords, command.group].join(" ").toLowerCase();
    const score = !words.every(word=>terms.includes(word)) ? 0
      : label === phrase ? 5 : label.startsWith(phrase) ? 4 : label.includes(phrase) ? 3
      : words.every(word=>label.includes(word)) ? 2 : 1;
    return {command, score};
  }).filter(item=>item.score>0).sort((a,b)=>b.score-a.score).map(item=>item.command);
}

function CommandFinder({commands, currentLabel, dismiss, choose}: {
  commands: StudioCommand[]; currentLabel: string; dismiss: () => void; choose: (action:Action) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const available = commands.filter(item=>!item.disabled);
  const results = query.trim() ? search(available, query) : [
    ...available.filter(c=>c.group==="Workflows" && c.label!==currentLabel),
    ...available.filter(c=>c.group==="Project" || c.id==="shell-play"),
  ];
  const active = Math.min(index, results.length-1);
  const id = useId();
  useLayoutEffect(()=>{
    const element = dialog.current!;
    element.showModal();
    input.current?.focus();
    return ()=>element.close();
  },[]);
  useEffect(()=>{document.getElementById(id+"-"+active)?.scrollIntoView({block:"nearest"});},[active,id,query]);
  return createPortal(<dialog ref={dialog} data-studio-overlay="finder" aria-label="Command finder" className="wf-finder"
    onCancel={e=>{e.preventDefault();dismiss();}}
    onClick={e=>{if(e.target===dialog.current) {
      const bounds=e.currentTarget.getBoundingClientRect();
      if(e.clientX < bounds.left || e.clientX > bounds.right || e.clientY < bounds.top || e.clientY > bounds.bottom) dismiss();
    }}}>
    <div className="wf-search-input"><Icon name="search" size={19}/>
      <input ref={input} type="text" role="combobox" aria-label="Find a command" placeholder="Find a tool, field, or action…"
        aria-controls={id} aria-autocomplete="list" aria-expanded="true"
        aria-activedescendant={active>=0?id+"-"+active:undefined} value={query}
        onChange={e=>{setQuery(e.target.value);setIndex(0);}}
        onKeyDown={e=>{
          if (!results.length) return;
          if(e.key==="ArrowDown" || e.key==="ArrowUp") {
            e.preventDefault();
            setIndex((active + (e.key==="ArrowDown"?1:-1) + results.length)%results.length);
          } else if(e.key==="Enter" && !e.nativeEvent.isComposing) {
            e.preventDefault();choose(results[active]);
          }
        }}/>
      <button aria-label="Close command finder" onClick={dismiss}><Icon name="close"/></button>
    </div>
    <div id={id} role="listbox" aria-label="Matching commands" className="wf-results">
      {results.map((c,i)=><div role="option" id={id+"-"+i} key={c.id} aria-selected={i===active}
        onMouseDown={e=>e.preventDefault()} onClick={()=>choose(c)}>
        <span>{c.label}</span><small>{c.group==="Workflows" ? purposes[c.id.slice(9) as Workflow] : c.group}</small>
      </div>)}
    </div>
    {!results.length && <p role="status">No matching commands</p>}
  </dialog>,document.body);
}

interface HeaderProps {
  workflow: Workflow; projectName: string; onWorkflow: (name:Workflow)=>void; onProjects: ()=>void;
  back: {label: string; run: ()=>void}; onSave: ()=>void; dirty: boolean; playing: boolean; onPlay: ()=>void;
  playTarget?: string; playDescription?: string; firstPlayLabel?: string;
  locked?: boolean; navigationLocked?: boolean; saveDisabled?: boolean; playDisabled?: boolean; projectsDisabled?: boolean;
  projectActions: Action[]; commands: StudioCommand[];
  mapName: MapName; onSettings: () => void; surface: string;
  sidebarOpen:boolean; toggleSidebar:()=>void; inspectorOpen:boolean; toggleInspector:()=>void;
  ask:()=>void;
}

export type WorkspaceLink = {label:string; icon:string; active:boolean; run:()=>void};
export function WorkspaceNavigation({links, disabled, afterChoose}:{
  links:WorkspaceLink[]; disabled:boolean; afterChoose?:()=>void;
}) {
  return <nav className="studio-workspace-list" aria-label="Studio workspaces">
    {links.map(item=><button key={item.label} type="button" disabled={disabled}
      aria-current={item.active?"page":undefined}
      onClick={()=>{item.run();afterChoose?.();}}><Icon name={item.icon} size={16}/>{item.label}</button>)}
  </nav>;
}
export function WorkflowShell(props: HeaderProps) {
  const appearance = useAppearance();
  const controllers = useControllerSettings();
  const {workflow, onWorkflow, projectName, back, projectActions, commands, playing, dirty} = props;
  const playLabel = props.firstPlayLabel ?? "Play " + (props.playTarget ?? "game").toLowerCase();
  const [open, setOpen] = useState<"project"|"finder"|null>(null);
  const [localCommands, setLocalCommands] = useState<StudioCommand[]>([]);
  const header = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLElement|null>(null);
  const listId = useId();
  function close() {
    flushSync(()=>setOpen(null));
    if(trigger.current?.isConnected) trigger.current.focus({preventScroll:true});
  }
  const workspaceName = (name:Workflow) => name==="Build" ? props.mapName : name;
  function toggle(kind: NonNullable<typeof open>, button: HTMLElement | null) {
    if (open===kind) { close(); return; }
    if (kind==="finder" && header.current?.parentElement) {
      const settings=Array.from(document.querySelectorAll<HTMLElement>('[data-studio-overlay="settings"]'))
        .find(panel=>panel.getClientRects().length>0);
      setLocalCommands(taskCommands(settings??header.current.parentElement,settings?"Project Settings":workspaceName(workflow)));
    }
    trigger.current=button;
    setOpen(kind);
  }
  function choose(action: Action) {
    if (action.disabled) return;
    close();
    action.run();
  }
  const disabledNav=props.navigationLocked ?? !!props.locked;
  useEffect(()=>{
    function key(e: globalThis.KeyboardEvent) {
      if(e.repeat || e.isComposing) return;
      if(open && (e.key==="Escape" || (e.altKey && e.key==="ArrowLeft") || e.key==="BrowserBack")) {
        e.preventDefault();e.stopImmediatePropagation();close();return;
      }
      if((e.ctrlKey||e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase()==="k") {
        if(props.locked || Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"],dialog[open]'))
          .some(el=>el.getClientRects().length && !el.matches('.wf-finder,.wf-action-drawer,[data-studio-overlay="settings"]'))) return;
        e.preventDefault();e.stopImmediatePropagation();
        if(open==="finder") close();
        else toggle("finder",open ? trigger.current : document.activeElement as HTMLElement|null);
      }
    }
    function dismiss() { if(open) close(); }
    window.addEventListener("keydown",key,true);
    window.addEventListener("studio-dismiss-overlay",dismiss);
    return ()=>{
      window.removeEventListener("keydown",key,true);
      window.removeEventListener("studio-dismiss-overlay",dismiss);
    };
  },[open,props.locked,workflow]);
  const currentLabel = workspaceName(workflow);
  const workflowActions = workflows.map(w=>({id:"workflow-"+w,label:workspaceName(w),group:"Workflows",keywords:purposes[w]+" "+(w==="Build"?"build scene":w==="Art"?"assets":"tools"),run:()=>onWorkflow(w),disabled:disabledNav}));
  const projects = {id:"shell-projects",label:"Project browser",run:props.onProjects,disabled:props.projectsDisabled??props.locked};
  const actions = [projects,...projectActions,
    {id:"studio-controllers",label:"Gamepads & Input",keywords:"controllers settings gamepad detect test xbox playstation nintendo glyphs player assignment",run:controllers},
    {id:"studio-appearance",label:"Appearance",keywords:"settings preferences light dark mode theme system colors",run:appearance}];
  const findCommands: StudioCommand[] = [
    ...workflowActions,{id:"project-settings",label:"Project Settings",group:"Project",run:props.onSettings,disabled:disabledNav},...commands,...localCommands.filter(local=>!commands.some(c=>
      !c.disabled && c.label===local.label && c.group.startsWith(currentLabel))),...actions.map(a=>({...a,group:"Project"})),
    {id:"shell-save",label:"Save project",group:"Project",run:props.onSave,disabled:props.saveDisabled??props.locked},
    {id:"shell-play",label:playing?"Stop playtest":playLabel,group:"Playtest",
      keywords:props.playDescription,run:props.onPlay,disabled:props.playDisabled??props.locked},
  ];
  const projectIcons: Record<string,string>={"shell-projects":"folder","build-tutorial":"rules","import-artwork":"upload","art-requests":"asset",validate:"check",export:"export",
    "export-game":"export","export-editable":"folder",undo:"undo",redo:"redo",reload:"rotate",
    "studio-controllers":"controls","studio-appearance":"paintbox"};
  return <header ref={header} className="appbar workflow-shell">
    <button className="wf-home" aria-label="Project browser" title="Project browser" onClick={props.onProjects}
      disabled={projects.disabled}><Mark/><Wordmark/></button>
    {back.label && <button className="wf-icon wf-back" aria-label={"Back to "+back.label}
      title={"Back to "+back.label+" (Alt+Left)"} onClick={back.run}><Icon name="left" size={15}/></button>}
    <button className="wf-project-name" aria-label="Project" aria-haspopup="dialog" aria-expanded={open==="project"} disabled={props.locked}
      aria-controls={open==="project"?listId:undefined} title={projectName+" · Project actions"}
      onClick={e=>toggle("project",e.currentTarget)}><span>{projectName}</span><Icon name="chev" size={12}/></button>
    <button className="wf-icon" aria-label="Project sidebar" title="Project sidebar" aria-expanded={props.sidebarOpen}
      disabled={disabledNav} onClick={props.toggleSidebar}><Icon name="layers" size={16}/></button>
    <span className="wf-separator" aria-hidden="true"/>
    <strong className="wf-surface-name">{props.surface}</strong>
    <button className="wf-icon wf-tools" aria-label="Project Settings" title="Project Settings"
      disabled={disabledNav} onClick={props.onSettings}>
      <Icon name="settings" size={16}/>
    </button>
    <span className="grow wf-spacer"/>
    <button type="button" className="wf-ask" disabled={props.locked} onClick={props.ask}><Icon name="sparks" size={15}/> Ask Studio</button>
    <button className="wf-icon wf-find" aria-label="Find command" title="Find a command (Ctrl+K)" aria-haspopup="dialog" disabled={props.locked}
      onClick={e=>toggle("finder",e.currentTarget)}><Icon name="search" size={16}/></button>
    <button className="wf-icon wf-save" aria-label="Save project" aria-description={dirty?"Unsaved changes":undefined}
      title={dirty?"Save changes (Ctrl+S)":"Save project (Ctrl+S)"} disabled={props.saveDisabled??props.locked}
      onClick={props.onSave}><Icon name="save" size={15}/>{dirty && <i aria-hidden="true"/>}</button>
    <button className="wf-icon" aria-label="Toggle inspector" title="Inspector" aria-expanded={props.inspectorOpen}
      disabled={disabledNav} onClick={props.toggleInspector}><Icon name="select" size={15}/></button>
    <button className="wf-play" aria-label={playing?"Stop":"Play"} disabled={props.playDisabled??props.locked}
      aria-description={playing?"Stop the running playtest":props.playDescription}
      title={playing?"Stop playtest":[playLabel, props.playDescription].filter(Boolean).join(" · ")}
      onClick={props.onPlay}><Icon name={playing?"stop":"play"} size={14}/>{playing?"Stop":"Play"}
      {!playing && props.playTarget && <span className="wf-play-target" title={props.playDescription}>
        {props.playDescription ?? props.playTarget}</span>}</button>
    {open==="project" && <ActionDrawer id={listId} title="Project actions" project={projectName} side="left"
      items={actions.map(item=>({...item,icon:projectIcons[item.id]}))} choose={choose} dismiss={()=>close()}/>}
    {open==="finder" && <CommandFinder commands={findCommands} currentLabel={currentLabel} choose={choose} dismiss={()=>close()}/>}
  </header>;
}
