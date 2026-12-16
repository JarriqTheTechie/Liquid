import { useEffect, useId, useRef, useState } from "react";
import type { PointerEvent } from "react";
import { clone, errorText, invoke, uid } from "./data";
import { CheckField } from "./StoryRoom";
import { ChoiceField, FlagField, flagName, type FlagChoices } from "./StoryChoices";
import { revealAfterNavigation } from "./TaskDisclosure";
import {WorkspaceInspector} from "./WorkspaceInspector";
import {interactionUses, RemoveStoryRecord, sequenceUses} from "./StoryRemoval";
import { newConversation, textAt, type Conversation, type Story, type StoryDraft, type StoryNode, type TextField } from "./storyData";

const blankLine = ():StoryNode => ({speaker:"Narrator",text:"A new line."});
const fieldKey = (field:TextField) => JSON.stringify([field.node,field.choice]);
function nearbyLines(conversation:Conversation, fields:TextField[]) {
  const selectedNodes = new Set(fields.map(field=>field.node));
  const adjacent = new Set<string>();
  for (const [id,node] of Object.entries(conversation.nodes)) {
    const next=[node.next,...(node.choices??[]).map(choice=>choice.next)].filter((link):link is string=>typeof link==="string");
    if (selectedNodes.has(id)) next.forEach(link=>adjacent.add(link));
    if (next.some(link=>selectedNodes.has(link))) adjacent.add(id);
  }
  return [...adjacent].filter(id=>!selectedNodes.has(id)&&conversation.nodes[id]).slice(0,8)
    .map(id=>({speaker:conversation.nodes[id].speaker,text:conversation.nodes[id].text}));
}

function lineLabel(node: StoryNode) {
  const text = node.text.trim().replace(/\s+/g, " ");
  return [node.speaker.trim(), text.length > 54 ? text.slice(0, 53) + "…" : text].filter(Boolean).join(" · ");
}

function NextNode({label,value,nodes,change}:{label:string;value:string|null|undefined;nodes:Conversation["nodes"];change:(value:string|null)=>void}) {
  return <ChoiceField label={label} value={value??""} options={Object.keys(nodes)} nameOf={id=>lineLabel(nodes[id])} change={next=>change(next||null)} empty="End conversation"/>;
}

function BranchPreview({conversation, flagChoices}:{conversation:Conversation; flagChoices:FlagChoices}) {
  const [at,setAt] = useState<string|null|undefined>();
  const [flags,setFlags] = useState<Record<string,boolean>>({});
  const node = at === null ? undefined : conversation.nodes[at??conversation.start];
  const choices = node?.choices?.filter(choice=>!choice.flag || (flags[choice.flag]??false)===(choice.value??true)) ?? [];
  const usedFlags = [...new Set(Object.values(conversation.nodes).flatMap(node=>node.choices?.flatMap(choice=>choice.flag?[choice.flag]:[])??[]))];
  return <section className="story-card" aria-label="Branch preview">
    <div className="story-action-row"><h3>Branch preview</h3><button onClick={()=>setAt(undefined)}>Restart preview</button></div>
    {usedFlags.length>0 && <div className="story-action-row">{usedFlags.map(flag=><CheckField key={flag} label={flagName(flagChoices,flag)} value={flags[flag]??false}
      change={value=>setFlags(old=>({...old,[flag]:value}))}/>)}</div>}
    {node ? <>
      <div className="story-dialogue"><strong>{node.speaker}</strong><p>{node.text}</p></div>
      <div className="story-action-row">{choices.length>0 ? choices.map(choice=><button key={choice.id}
        onClick={()=>setAt(choice.next??null)}>{choice.text}</button>) : <button onClick={()=>setAt(node.next??null)}>{node.next?"Continue":"Finish"}</button>}</div>
    </> : <p className="quiet">Conversation ended.</p>}
  </section>;
}

type Draft = StoryDraft & {base:string; fields:TextField[]};
function TextDraft({conversation,selected,update,activity}:{
  conversation:Conversation; selected:TextField[]; update:(apply:(previous:Conversation)=>Conversation)=>void;
  activity:(running:boolean)=>void;
}) {
  const [prompt,setPrompt] = useState("");
  const [draft,setDraft] = useState<Draft|null>(null);
  const [accepted,setAccepted] = useState<boolean[]>([]);
  const [running,setRunning] = useState(false);
  const [issue,setIssue] = useState("");
  const current = useRef(conversation);
  current.current=conversation;
  const stale = draft!==null && JSON.stringify(conversation)!==draft.base;
  async function request(revise:boolean) {
    const fields = revise && draft ? draft.fields : selected;
    const prior = revise ? draft?.text : undefined;
    const base = JSON.stringify(conversation);
    setRunning(true); activity(true); setIssue("");
    try {
      const result = await invoke<StoryDraft>("draftStoryText",{prompt,prior,context:nearbyLines(conversation,fields),fields:fields.map(field=>({
        kind:field.choice?"choice":"line",speaker:conversation.nodes[field.node]?.speaker??"",text:textAt(conversation,field),
      }))});
      setDraft({...result,fields,base});
      setAccepted(fields.map(()=>true));
    } catch(error) {setIssue(errorText(error));}
    finally {setRunning(false);activity(false);}
  }
  async function apply() {
    if (!draft || stale || !accepted.some(Boolean)) return;
    setIssue("");
    try {
      await invoke("checkStoryDraft",{revision:draft.revision});
      if(JSON.stringify(current.current)!==draft.base) throw Error("The conversation changed. Create a new text draft.");
      update(previous=>{
        if (JSON.stringify(previous)!==draft.base) throw Error("The conversation changed. Create a new text draft.");
        const result=clone(previous);
        draft.fields.forEach((field,index)=>{
          if(!accepted[index]) return;
          const node=result.nodes[field.node];
          if(field.choice) node.choices!.find(choice=>choice.id===field.choice)!.text=draft.text[index];
          else node.text=draft.text[index];
        });
        return result;
      });
      setDraft(null);
    } catch(error) {setIssue(errorText(error));}
  }
  return <section className="story-card" aria-label="Draft selected dialogue text">
    <h3>Draft selected text</h3>
    <p className="quiet">Select dialogue lines or choice labels, then describe the wording you want.</p>
    <label className="field">Revision brief<textarea value={prompt} maxLength={3000} onChange={event=>setPrompt(event.target.value)}/></label>
    {issue && <p role="alert">{issue}</p>}
    {stale && <p role="status">This conversation changed. Create a new draft to review the latest text.</p>}
    {draft && <div className="story-draft" aria-label="Text draft review">{draft.fields.map((field,index)=><div className="story-card" key={fieldKey(field)}>
      <CheckField label={`Apply ${field.node}${field.choice?` / ${field.choice}`:""}`} value={accepted[index]??false}
        change={value=>setAccepted(rows=>rows.map((old,i)=>i===index?value:old))}/>
      <p><small>Current</small><br/>{textAt(JSON.parse(draft.base) as Conversation,field)}</p>
      <label className="field">Proposed text<textarea maxLength={field.choice?100:640} value={draft.text[index]} disabled={stale||running}
        onChange={event=>{const value=event.target.value;setDraft({...draft,text:draft.text.map((text,i)=>i===index?value:text)});}}/></label>
    </div>)}</div>}
    <div className="story-action-row">
      <button disabled={running||!prompt.trim()||!selected.length||selected.length>32} onClick={()=>void request(false)}>{running?"Drafting…":`Draft selected text (${selected.length})`}</button>
      {running && <button onClick={()=>void invoke("cancelProposal")}>Cancel draft</button>}
      {draft && <>
        <button disabled={running||stale||!prompt.trim()} onClick={()=>void request(true)}>Revise draft</button>
        <button className="primary" disabled={running||stale||!accepted.some(Boolean)||draft.text.some((text,i)=>accepted[i]&&!text.trim())}
          onClick={()=>void apply()}>Apply selected text</button>
        <button disabled={running} onClick={()=>setDraft(null)}>Discard draft</button>
      </>}
    </div>
  </section>;
}

type Point = { x: number; y: number };
type Positions = Record<string, Point>;
const NODE_W = 204;
const NODE_H = 92;

function loadDialoguePositions(key: string): Positions {
  try {
    const entries = Object.entries(JSON.parse(localStorage.getItem(key) ?? "{}") as Positions);
    return Object.fromEntries(entries.filter(([, p]) => p && Number.isFinite(p.x) && Number.isFinite(p.y) && p.x >= 0 && p.y >= 0));
  } catch {
    return {};
  }
}

function autoDialogueLayout(conversation: Conversation): Positions {
  const ids = Object.keys(conversation.nodes);
  const depth = new Map<string, number>();
  const queue: string[] = [];
  if (conversation.start && conversation.nodes[conversation.start]) {
    depth.set(conversation.start, 0);
    queue.push(conversation.start);
  }
  while (queue.length) {
    const current = queue.shift()!;
    const d = depth.get(current) ?? 0;
    const node = conversation.nodes[current];
    const outs = [
      ...(node?.choices?.map(c => c.next) ?? []),
      node?.next,
    ].filter((next): next is string => typeof next === "string" && !!conversation.nodes[next]);
    for (const next of outs) {
      if (!depth.has(next)) {
        depth.set(next, d + 1);
        queue.push(next);
      }
    }
  }
  const maxDepth = Math.max(0, ...depth.values());
  for (const id of ids) {
    if (!depth.has(id)) depth.set(id, maxDepth + (depth.size ? 1 : 0));
  }
  const columns = new Map<number, string[]>();
  for (const id of ids) {
    const col = depth.get(id) ?? 0;
    const list = columns.get(col) ?? [];
    list.push(id);
    columns.set(col, list);
  }
  const out: Positions = {};
  for (const [col, list] of columns.entries()) {
    list.forEach((id, row) => {
      out[id] = { x: 24 + col * (NODE_W + 72), y: 24 + row * (NODE_H + 34) };
    });
  }
  return out;
}

function dialogueWire(a: Point, b: Point, lane: number): { d: string; lx: number; ly: number } {
  if (a.x === b.x && a.y === b.y) {
    const cx = a.x + NODE_W / 2;
    const top = Math.max(8, a.y - 38 - lane * 14);
    return {
      d: `M ${cx - 24} ${a.y} C ${cx - 56} ${top}, ${cx + 56} ${top}, ${cx + 24} ${a.y}`,
      lx: cx,
      ly: top + 10,
    };
  }
  const forward = b.x >= a.x + NODE_W - 12;
  const sx = forward ? a.x + NODE_W : a.x + NODE_W / 2;
  const sy = forward ? a.y + NODE_H / 2 + lane * 12 : a.y + NODE_H;
  const tx = forward ? b.x - 4 : b.x + NODE_W / 2;
  const ty = forward ? b.y + NODE_H / 2 : b.y - 4;
  if (forward) {
    const dx = Math.max(44, (tx - sx) * 0.5);
    const c1x = sx + dx;
    const c2x = tx - dx;
    return {
      d: `M ${sx} ${sy} C ${c1x} ${sy}, ${c2x} ${ty}, ${tx} ${ty}`,
      lx: (sx + tx) / 2,
      ly: (sy + ty) / 2 - 6 + lane * 12,
    };
  }
  const drop = Math.max(42, Math.abs(ty - sy) * 0.35 + 26 + lane * 16);
  const c1y = sy + drop;
  const c2y = ty - drop;
  return {
    d: `M ${sx} ${sy} C ${sx} ${c1y}, ${tx} ${c2y}, ${tx} ${ty}`,
    lx: (sx + tx) / 2,
    ly: (sy + ty) / 2 + lane * 12,
  };
}

function DialogueGraph({
  conversationId,
  conversation,
  focused,
  onSelect,
  onAddNode,
}: {
  conversationId: string;
  conversation: Conversation;
  focused: string;
  onSelect: (id: string) => void;
  onAddNode: () => void;
}) {
  const key = "studio:dialogue-layout:" + conversationId;
  const arrowId = useId().replace(/[^a-z0-9_-]/gi, "");
  const [saved, setSaved] = useState<Positions>(() => loadDialoguePositions(key));
  const drag = useRef<{ id: string; start: Point; origin: Point; pos: Point; moved: boolean } | null>(null);
  const skipClick = useRef(false);
  const ids = Object.keys(conversation.nodes);
  const defaults = autoDialogueLayout(conversation);
  const positions: Positions = Object.fromEntries(
    ids.map(id => [id, Object.hasOwn(saved, id) ? saved[id] : defaults[id] ?? { x: 24, y: 24 }]),
  );

  type Edge = { id: string; from: string; to: string; label?: string; dashed: boolean; active: boolean; related: boolean };
  const rawEdges: Edge[] = [];
  for (const [from, node] of Object.entries(conversation.nodes)) {
    const hasChoices = (node.choices?.length ?? 0) > 0;
    if (node.next && conversation.nodes[node.next]) {
      rawEdges.push({
        id: `${from}:next:${node.next}`,
        from,
        to: node.next,
        label: hasChoices ? "Fallback" : undefined,
        dashed: hasChoices,
        active: from === focused,
        related: from === focused || node.next === focused,
      });
    }
    (node.choices ?? []).forEach((choice, idx) => {
      if (choice.next && conversation.nodes[choice.next]) {
        const short = choice.text.trim();
        const tag = short.length > 18 ? short.slice(0, 17) + "…" : short;
        rawEdges.push({
          id: `${from}:choice:${choice.id}:${idx}`,
          from,
          to: choice.next,
          label: choice.flag ? `${tag} [${choice.flag}]` : tag,
          dashed: !!choice.flag,
          active: from === focused,
          related: from === focused || choice.next === focused,
        });
      }
    });
  }

  const pairCounts = new Map<string, number>();
  const edges = rawEdges.map(edge => {
    const pair = `${edge.from}->${edge.to}`;
    const idx = pairCounts.get(pair) ?? 0;
    pairCounts.set(pair, idx + 1);
    const geom = dialogueWire(positions[edge.from], positions[edge.to], idx);
    return { ...edge, ...geom };
  });

  function store(next: Positions) {
    setSaved(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch { /* ignore storage quota */ }
  }

  function onPointerMove(e: PointerEvent<HTMLButtonElement>) {
    const d = drag.current;
    if (!d || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const dx = e.clientX - d.start.x;
    const dy = e.clientY - d.start.y;
    if (!d.moved && Math.hypot(dx, dy) < 4) return;
    d.moved = true;
    d.pos = { x: Math.max(8, Math.round(d.origin.x + dx)), y: Math.max(8, Math.round(d.origin.y + dy)) };
    setSaved(old => ({ ...old, [d.id]: d.pos }));
  }

  function onPointerDrop() {
    const d = drag.current;
    if (d?.moved) {
      store({ ...saved, [d.id]: d.pos });
      skipClick.current = true;
    }
    drag.current = null;
  }

  const maxX = Math.max(520, ...ids.map(id => (positions[id]?.x ?? 0) + NODE_W + 40));
  const maxY = Math.max(190, ...ids.map(id => (positions[id]?.y ?? 0) + NODE_H + 36));

  return (
    <div className="gp-graph-wrap" role="region" aria-label="Dialogue flow graph">
      <div className="gp-graph-bar">
        <div className="gp-graph-title">
          <strong>Dialogue flow</strong>
          <span>{ids.length} {ids.length === 1 ? "node" : "nodes"} · {edges.length} {edges.length === 1 ? "link" : "links"}</span>
        </div>
        <div className="gp-graph-legend">
          <span><i className="gp-legend-swatch" />Next / choice</span>
          <span><i className="gp-legend-swatch dashed" />Flag-gated</span>
          <span><i className="gp-legend-swatch accent" />Selected path</span>
        </div>
        <div className="gp-graph-actions">
          <button type="button" onClick={onAddNode}>+ Add node</button>
          {Object.keys(saved).length > 0 && (
            <button type="button" onClick={() => { store({}); try { localStorage.removeItem(key); } catch { /* ignore */ } }}>
              Reset layout
            </button>
          )}
        </div>
      </div>
      <div className="gp-graph-canvas">
        <div className="gp-graph-plane" style={{ width: maxX, height: maxY }}>
          <svg className="gp-graph-wires" width={maxX} height={maxY} aria-hidden="true">
            <defs>
              <marker id={`${arrowId}-n`} markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto">
                <path d="M0 0 L7 3.5 L0 7 Z" fill="var(--outline)" />
              </marker>
              <marker id={`${arrowId}-a`} markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto">
                <path d="M0 0 L7 3.5 L0 7 Z" fill="var(--teal)" />
              </marker>
            </defs>
            {edges
              .slice()
              .sort((a, b) => Number(a.active) - Number(b.active))
              .map(edge => {
                const pillW = edge.label ? Math.min(148, Math.max(44, edge.label.length * 6.2 + 14)) : 0;
                return (
                  <g key={edge.id}>
                    <path
                      className={"gp-wire" + (edge.dashed ? " dashed" : "") + (edge.active ? " active" : edge.related ? " related" : "")}
                      d={edge.d}
                      markerEnd={`url(#${arrowId}-${edge.active ? "a" : "n"})`}
                    />
                    {edge.label && (
                      <g transform={`translate(${edge.lx}, ${edge.ly})`}>
                        <rect
                          className={"gp-wire-pill" + (edge.active ? " active" : "")}
                          x={-pillW / 2}
                          y={-9}
                          width={pillW}
                          height={17}
                          rx={4}
                        />
                        <text className="gp-wire-label" y={3}>
                          {edge.label.length > 22 ? edge.label.slice(0, 21) + "…" : edge.label}
                        </text>
                      </g>
                    )}
                  </g>
                );
              })}
          </svg>
          {ids.map(id => {
            const node = conversation.nodes[id];
            const pos = positions[id];
            const isStart = conversation.start === id;
            const isSelected = focused === id;
            const choiceCount = node.choices?.length ?? 0;
            const flags = (node.choices ?? []).filter(c => c.flag).map(c => c.flag!);
            const isEnd = !node.next && !(node.choices ?? []).some(c => c.next);
            return (
              <button
                key={id}
                type="button"
                className={"gp-node" + (isStart ? " start" : "") + (isSelected ? " selected" : "")}
                style={{ left: pos.x, top: pos.y, width: NODE_W, minHeight: NODE_H }}
                aria-pressed={isSelected}
                onPointerDown={e => {
                  skipClick.current = false;
                  if (e.button !== 0) return;
                  drag.current = { id, start: { x: e.clientX, y: e.clientY }, origin: pos, pos, moved: false };
                  e.currentTarget.setPointerCapture(e.pointerId);
                }}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerDrop}
                onPointerCancel={onPointerDrop}
                onClick={() => {
                  if (!skipClick.current) onSelect(id);
                  skipClick.current = false;
                }}
              >
                <div className="gp-node-head">
                  <span className="gp-node-eyebrow">{node.speaker.trim() || id}</span>
                  {isStart && <span className="gp-chip accent">Start</span>}
                </div>
                <div className="gp-node-body">{node.text.trim() || "Empty dialogue line"}</div>
                <div className="gp-node-chips">
                  {choiceCount > 0 && <span className="gp-chip">{choiceCount} {choiceCount === 1 ? "choice" : "choices"}</span>}
                  {flags.slice(0, 1).map(f => <span key={f} className="gp-chip flag">{f}</span>)}
                  {isEnd && <span className="gp-chip">End</span>}
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function ConversationEditor({conversationId,conversation,update,flags,activity,onSelection}:{
  conversationId:string; conversation:Conversation; update:(apply:(previous:Conversation)=>Conversation)=>void; flags:FlagChoices; activity:(running:boolean)=>void;
  onSelection:(selection:string)=>void;
}) {
  const [selection,setSelection] = useState<TextField[]>([]);
  const [focusedNode,setFocusedNode] = useState(conversation.start);
  const ids=Object.keys(conversation.nodes);
  const activeNode = ids.includes(focusedNode) ? focusedNode : conversation.start;
  const properties=useRef<HTMLDivElement>(null);
  useEffect(()=>onSelection(conversationId+" / "+activeNode),[conversationId,activeNode,onSelection]);
  function edit(action:(draft:Conversation)=>void) {update(previous=>{const next=clone(previous);action(next);return next;});}
  function focusNodeCard(id: string) {
    setFocusedNode(id);
  }
  function addDialogueNode() {
    const newId = uid("line", ids);
    edit(draft => { draft.nodes[newId] = blankLine(); });
    setFocusedNode(newId);
  }
  function addReplyForChoice(fromId: string, choiceIndex: number) {
    const newId = uid("reply", ids);
    edit(draft => {
      draft.nodes[newId] = { speaker: draft.nodes[fromId]?.speaker || "Narrator", text: "A reply line." };
      const choice = draft.nodes[fromId]?.choices?.[choiceIndex];
      if (choice) choice.next = newId;
    });
    setFocusedNode(newId);
  }
  function select(field:TextField,value:boolean) {
    setSelection(previous=>value?[...previous,field]:previous.filter(other=>fieldKey(other)!==fieldKey(field)));
  }
  function draftCheck(field:TextField) {
    return <CheckField label={field.choice?"Select choice label for AI draft":"Select line for AI draft"}
      value={selection.some(other=>fieldKey(other)===fieldKey(field))} change={value=>select(field,value)}/>;
  }
  function nodeUses(id:string) {
    const focus = (selector: string) => revealAfterNavigation(() => properties.current?.querySelector<HTMLElement>(selector));
    return [
      ...(conversation.start===id ? [{label:"Starting node",open:()=>focus('[aria-label="Starting node"]')}] : []),
      ...Object.entries(conversation.nodes).flatMap(([from,node]) => {
        if (from===id) return [];
        const section = 'section[aria-label="' + CSS.escape(from) + '"] ';
        return [
          ...(node.next===id ? [{label:"Next node from "+from,open:()=>{setFocusedNode(from);focus(section + '[aria-label="Next node"], ' +
            section + '[aria-label="If no choices are available"]');}}] : []),
          ...(node.choices??[]).flatMap((choice,index)=>choice.next===id ? [{
            label:"Choice · "+from+" / "+choice.text,
            open:()=>{setFocusedNode(from);revealAfterNavigation(()=>properties.current?.querySelectorAll<HTMLElement>(
              section + '[aria-label="Choice destination"]',
            )[index]);},
          }] : []),
        ];
      }),
    ];
  }
  return <>
    <DialogueGraph
      conversationId={conversationId}
      conversation={conversation}
      focused={activeNode}
      onSelect={focusNodeCard}
      onAddNode={addDialogueNode}
    />
    <div className="story-columns">
      <WorkspaceInspector scope="conversations"><div ref={properties} className="story-stack">
        <div className="story-action-row">
          <ChoiceField label="Starting node" value={conversation.start} options={ids} nameOf={id=>lineLabel(conversation.nodes[id])} change={start=>edit(draft=>{draft.start=start;})}/>
          <button onClick={addDialogueNode}>Add dialogue node</button>
        </div>
        {Object.entries(conversation.nodes).filter(([id])=>id===activeNode).map(([id,node])=><section
          className={"story-card" + (activeNode === id ? " gp-focused-card" : "")}
          aria-label={id}
          key={id}
          onFocus={() => setFocusedNode(id)}
        >
          <div className="story-action-row"><h3>{lineLabel(node) || id}</h3><RemoveStoryRecord label="Remove node" uses={nodeUses(id)}
            disabled={ids.length===1} remove={()=>edit(draft=>{delete draft.nodes[id];})}/></div>
          <label className="field">Speaker<input value={node.speaker} maxLength={60} onChange={event=>edit(draft=>{draft.nodes[id].speaker=event.target.value;})}/></label>
          <label className="field">Dialogue line<textarea value={node.text} maxLength={640} onChange={event=>edit(draft=>{draft.nodes[id].text=event.target.value;})}/></label>
          {draftCheck({node:id})}
          <NextNode label={node.choices?.length?"If no choices are available":"Next node"} value={node.next} nodes={conversation.nodes} change={next=>edit(draft=>{draft.nodes[id].next=next;})}/>
          {node.choices?.map((choice,index)=><div className="story-card story-choice" key={choice.id}>
            <label className="field">Choice label<input maxLength={100} value={choice.text} onChange={event=>edit(draft=>{draft.nodes[id].choices![index].text=event.target.value;})}/></label>
            {draftCheck({node:id,choice:choice.id})}
            <NextNode label="Choice destination" value={choice.next} nodes={conversation.nodes} change={next=>edit(draft=>{draft.nodes[id].choices![index].next=next;})}/>
            <FlagField label="Choice required flag" value={choice.flag??""} flags={flags} empty="None" change={flag=>edit(draft=>{
              const line=draft.nodes[id],option=line.choices![index];
              if(flag) {option.flag=flag;line.next??=null;}
              else {delete option.flag;delete option.value;}
            })}/>
            {choice.flag&&<CheckField label="Flag must be set" value={choice.value??true} change={value=>edit(draft=>{draft.nodes[id].choices![index].value=value;})}/>}
            <div className="story-action-row">
              {!choice.next && <button type="button" onClick={()=>addReplyForChoice(id,index)}>+ Add reply node</button>}
              <button onClick={()=>edit(draft=>{draft.nodes[id].choices!.splice(index,1);})}>Remove choice</button>
            </div>
          </div>)}
          <button disabled={(node.choices?.length??0)>=4} onClick={()=>edit(draft=>{
            const choices=draft.nodes[id].choices??=[];
            choices.push({id:uid("choice",Object.values(draft.nodes).flatMap(other=>other.choices?.map(option=>option.id)??[])),text:"Continue",next:null});
          })}>Add choice</button>
        </section>)}
      </div></WorkspaceInspector>
      <div className="story-stack">
        <BranchPreview conversation={conversation} flagChoices={flags}/>
        <TextDraft conversation={conversation} selected={selection.filter(field=>textAt(conversation,field)!==undefined)} update={update} activity={activity}/>
      </div>
    </div>
  </>;
}

export function StoryConversations({story,change,flags,activity,openSequence,openInteraction,conversationRequest,onSelection}:{
  story:Story;change:(edit:(draft:Story)=>void)=>void;flags:FlagChoices;activity:(running:boolean)=>void;
  onSelection:(selection:string)=>void;
  openSequence?:(id:string)=>void;openInteraction?:(room:string,id:string)=>void;
  conversationRequest?:{id:string;nonce:number};
}) {
  const [selected,setSelected] = useState("");
  useEffect(()=>{if(conversationRequest)setSelected(conversationRequest.id);},[conversationRequest]);
  const [name,setName] = useState("");
  const ids=Object.keys(story.conversations);
  const id=ids.includes(selected)?selected:ids[0]??"";
  const conversation=story.conversations[id];
  const used=[...interactionUses(story,"conversation",id,openInteraction),...sequenceUses(story,"dialogue",id,{openSequence})];
  function add() {
    const preferred=name.toLowerCase().trim().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"");
    const newId=preferred&&!ids.includes(preferred)?preferred:uid(preferred||"conversation",ids);
    change(draft=>{draft.conversations[newId]=newConversation();});
    setSelected(newId);setName("");
  }
  return <>
    <h2>Conversations</h2>
    <div className="story-action-row">
      <ChoiceField label="Conversation" value={id} options={ids} change={setSelected} empty={ids.length?undefined:"No conversations"}/>
      <label className="field">New conversation name<input value={name} onChange={event=>setName(event.target.value)}/></label>
      <button onClick={add}>Add conversation</button>
      {conversation&&<RemoveStoryRecord label="Remove conversation" uses={used}
        remove={()=>change(draft=>{delete draft.conversations[id];})}/>}
    </div>
    {conversation&&<ConversationEditor key={id} conversationId={id} conversation={conversation} flags={flags} activity={activity} onSelection={onSelection} update={apply=>change(draft=>{
      if(!Object.hasOwn(draft.conversations,id)) throw Error("This conversation was removed.");
      draft.conversations[id]=apply(draft.conversations[id]);
    })}/>}
  </>;
}
