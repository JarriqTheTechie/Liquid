import { useEffect, useId, useRef, useState } from "react";
import type { PointerEvent } from "react";
import { type Level, type Project, type Rig, uid } from "./data";
import {
  type Combat, type CombatEncounter, type CombatFighter, type CombatMatch, type CombatMove,
  type ComboInput, type MatchMode, type MoveKind, type TrainingDummy, type CombatMoveOrigin,
  emptyCombat, COMBAT_TICKS_PER_SECOND, phaseTicks,
} from "./combatData";
import { CombatBox, CombatTimeline, combatTime } from "./CombatTimeline";
import {StoryWeapons} from "./StoryWeapons";
import { Num } from "./Num";
import { ChoiceField, FlagField, type FlagChoices } from "./StoryChoices";
import { revealAfterNavigation, TaskDisclosure } from "./TaskDisclosure";
import { PurposeTabs } from "./WorkflowShell";
import {WorkspaceInspector} from "./WorkspaceInspector";
import type { Story } from "./storyData";
import type { RuleDocument } from "./ruleData";
import {RemoveStoryRecord, ruleUses, sequenceUses} from "./StoryRemoval";

type CombatEdit = (edit: (draft: Combat) => void) => void;
type NumberKey<T> = {[Key in keyof T]-?: NonNullable<T[Key]> extends number ? Key : never}[keyof T];
type NumberField<T> = {key:NumberKey<T>;label:string;initial:number;min?:number;max?:number;step?:number;positive?:boolean;help?:string};
const stats: NumberField<CombatFighter>[] = [
  {key:"health",label:"Maximum health",initial:100,positive:true},
  {key:"energy",label:"Maximum energy",initial:100,min:0},
  {key:"energyRegen",label:"Energy restored per second",initial:12,min:0,step:.5},
  {key:"guardScale",label:"Guard damage multiplier",initial:.2,min:0,max:1,step:.05,help:"At 0, blocking absorbs all health damage."},
  {key:"evadeTime",label:"Evade window (s)",initial:.15,min:0,step:.01},
  {key:"evadeCooldown",label:"Evade cooldown (s)",initial:.62,min:0,step:.05},
  {key:"juggleLimit",label:"Air follow-up limit",initial:3,min:0,help:"Limits follow-up hits after a launch."},
];
const timing: NumberField<CombatMove>[] = [
  {key:"startup",label:"Wind-up (s)",initial:.11,min:0,step:.01},
  {key:"active",label:"Active time (s)",initial:.09,positive:true,step:.01},
  {key:"recovery",label:"Recovery (s)",initial:.23,min:0,step:.01},
  {key:"stun",label:"Hit stun (s)",initial:.19,min:0,step:.01},
];
const impact: NumberField<CombatMove>[] = [
  {key:"damage",label:"Damage",initial:12,min:0},
  {key:"energy",label:"Energy cost",initial:0,min:0},
  {key:"knockback",label:"Knockback speed (px/s)",initial:155,min:0,step:5},
  {key:"launchY",label:"Launch speed upward (px/s)",initial:0,min:0,step:5},
];
const hitbox: NumberField<CombatMove>[] = [
  {key:"reach",label:"Hitbox width (px)",initial:48,positive:true},
  {key:"height",label:"Hitbox height (px)",initial:32,positive:true},
  {key:"offset",label:"Forward offset (px)",initial:7},
  {key:"offsetY",label:"Vertical offset (px)",initial:0,help:"Negative values move the hitbox upward."},
];
const projectile: NumberField<CombatMove>[] = [
  {key:"height",label:"Projectile diameter (px)",initial:32,positive:true},
  {key:"offset",label:"Spawn offset forward (px)",initial:7},
  {key:"offsetY",label:"Spawn offset vertically (px)",initial:0},
  {key:"speed",label:"Projectile speed (px/s)",initial:425,positive:true,step:5},
  {key:"lifetime",label:"Despawn after (s)",initial:.9,positive:true,step:.05},
];
const moveLabel = (move:CombatMove, id:string) => move.name?.trim() || id;
const combatId = (name:string, existing:string[], fallback:string) =>
  uid(name.toLowerCase().trim().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"")||fallback,existing);

function NumericFields<T>({record,fields,change}:{
  record:T; fields:NumberField<T>[]; change:(key:NumberKey<T>,value:number)=>void;
}) {
  return <div className="story-fields">{fields.map(({key,initial,...field})=>
    <Num key={String(key)} {...field} value={Number(record[key]??initial)} change={value=>change(key,value)}/>)}</div>;
}

function MovePreview({move,disabled,change}:{move:CombatMove;disabled:boolean;change:(apply:(draft:CombatMove)=>void)=>void}) {
  const range = move.reach??48, height = move.height??32;
  const x = move.offset??7, y = move.offsetY??0;
  const left = Math.min(-26,x-height), top = Math.min(-34,y-height);
  const right = Math.max(42,x+range+height+10), bottom = Math.max(34,y+height);
  const windup = move.startup??.11, active = move.active??.09, recovery = move.recovery??.23;
  const phases = [["Wind-up",windup],["Active",active],["Recovery",recovery]] as const;
  const width = right-left, viewHeight = bottom-top;
  return <div className="combat-move-preview">
    <svg role="img" aria-label={move.kind==="projectile"?"Projectile spawn relative to a right-facing fighter":"Melee hitbox relative to a right-facing fighter"}
      viewBox={`${left} ${top} ${width} ${viewHeight}`}>
      <path className="combat-guide" d={`M${left} 0H${right}M0 ${top}V${bottom}`}/>
      <rect className="combat-fighter-outline" x={-9} y={-24} width={18} height={48} rx={3}/>
      {move.kind!=="projectile" ?
        <CombatBox label="Hitbox" box={{x,y:y-height/2,width:range,height}} disabled={disabled}
          change={box=>change(draft=>{Object.assign(draft,{offset:box.x,offsetY:box.y+box.height/2,reach:box.width,height:box.height});})}/> :
        <circle className="combat-hitbox" cx={x} cy={y} r={height/2}/>}
    </svg>
    <div className="combat-timing" aria-label="Attack phases">{phases.map(([label,duration],index)=>
      <div key={label} data-phase={index} style={{flexGrow:Math.max(.05,duration)}}>
        <span>{label}</span><strong>{combatTime(Math.ceil(duration*COMBAT_TICKS_PER_SECOND),duration)}</strong>
      </div>)}</div>
  </div>;
}

function ComboPreview({fighter,grounded}:{fighter:CombatFighter;grounded:boolean}) {
  type Input=ComboInput|"special";
  const [inputs,setInputs]=useState<Input[]>([]);
  const [airborne,setAirborne]=useState(false);
  type Step={move:string; comboIndex?:number};
  function linkedMove(current:Step|undefined,input:Input):Step|undefined {
    const {moves,combo}=fighter;
    if(!current) {
      const move=input==="special"?fighter.special:input==="heavy"?(airborne?fighter.airHeavy||fighter.heavy:fighter.heavy):airborne?fighter.air:undefined;
      if(move&&moves[move]) return {move};
      if(input==="light"&&moves[combo[0]]) return {move:combo[0],comboIndex:0};
      return undefined;
    }
    const currentMove=moves[current.move];
    const link=(grounded?currentMove?.cancels?.[input]:undefined)??(input==="special"?undefined:currentMove?.links?.[input]);
    if(link&&moves[link]) return {move:link};
    if(input!=="light"||current.comboIndex===undefined) return undefined;
    const comboIndex=current.comboIndex+1;
    return moves[combo[comboIndex]]?{move:combo[comboIndex],comboIndex}:undefined;
  }
  const chain:Step[]=[];
  for(const input of inputs) {
    const next=linkedMove(chain.at(-1),input);
    if(!next) break;
    chain.push(next);
  }
  const accepting=inputs.length===chain.length && chain.length<12;
  return <section className="story-card" aria-label="Combo preview">
    <h3>Combo preview</h3>
    <label className="field">Opening stance<select aria-label="Opening stance" value={airborne?"airborne":"grounded"} onChange={event=>{
      setAirborne(event.target.value==="airborne");setInputs([]);
    }}><option value="grounded">Grounded</option><option value="airborne">Airborne</option></select></label>
    <div className="story-action-row">
      <button disabled={!accepting||!linkedMove(chain.at(-1),"light")} onClick={()=>setInputs(old=>[...old,"light"])}>Preview light</button>
      <button disabled={!accepting||!linkedMove(chain.at(-1),"heavy")} onClick={()=>setInputs(old=>[...old,"heavy"])}>Preview heavy</button>
      {grounded&&<button disabled={!accepting||!linkedMove(chain.at(-1),"special")} onClick={()=>setInputs(old=>[...old,"special"])}>Preview special</button>}
      <button disabled={!inputs.length} onClick={()=>setInputs([])}>Reset combo preview</button>
    </div>
    {chain.length>0&&<ol className="combat-combo-chain" aria-live="polite">
      {chain.map(({move:key},index)=>{
        const move=fighter.moves[key];
        const seconds=move.timeline ? move.timeline.reduce((ticks,row)=>ticks+row.ticks,0)/COMBAT_TICKS_PER_SECOND
          : (move.startup??.11)+(move.active??.09)+(move.recovery??.23);
        return <li key={index}><strong>{moveLabel(move,key)}</strong>
          <small>{seconds.toFixed(2)} s · {move.damage??12} damage{(move.launchY??0)>0?" · Launch":""}</small></li>;
      })}
    </ol>}
  </section>;
}

function GroundedMove({move,allMoves,change}:{
  move:CombatMove; allMoves:Record<string,CombatMove>; change:(apply:(draft:CombatMove)=>void)=>void;
}) {
  const timingFor=(phase:"startup"|"active"|"recovery",otherwise:number)=>
    move.timeline?phaseTicks(move.timeline,phase)/COMBAT_TICKS_PER_SECOND:move[phase]??otherwise;
  const confirmed=timingFor("startup",.11)+timingFor("active",.09);
  const duration=confirmed+timingFor("recovery",.23);
  const cancelWindow=move.cancelStart!==undefined||move.cancelEnd!==undefined;
  return <TaskDisclosure scope="combat.move" name="Grounded combat">
    <div className="story-fields">
      {move.kind!=="throw"&&<ChoiceField label="Guard level" value={move.guardLevel??"mid"} options={["mid","low","high"]}
        change={value=>change(draft=>{draft.guardLevel=value as CombatMove["guardLevel"];})}/>}
      <Num label="Block stun (s)" value={move.blockStun??.12} min={0} step={.01}
        change={blockStun=>change(draft=>{draft.blockStun=blockStun;})}/>
      <Num label="Meter cost" value={move.meterCost??0} min={0} step={1}
        change={meterCost=>change(draft=>{draft.meterCost=meterCost;})}/>
      <Num label="Meter gained on hit" value={move.meterGain??10} min={0} step={1}
        change={meterGain=>change(draft=>{draft.meterGain=meterGain;})}/>
    </div>
    <label className="story-checkbox"><input type="checkbox" checked={!!move.carryMomentum}
      onChange={event=>change(draft=>{draft.carryMomentum=event.target.checked;})}/>Carry dash momentum</label>
    <div className="story-fields">
      {(["light","heavy","special"] as const).map(input=><ChoiceField key={input}
        label={`Cancel into ${input}`} value={move.cancels?.[input]??""} empty="None" options={Object.keys(allMoves)} nameOf={key=>allMoves[key]?.name}
        change={value=>change(draft=>{
          if(value)(draft.cancels??={})[input]=value;
          else if(draft.cancels)delete draft.cancels[input];
        })}/>)}
    </div>
    <label className="story-checkbox"><input type="checkbox" checked={cancelWindow}
      onChange={event=>change(draft=>{
        if(event.target.checked){draft.cancelStart=confirmed;draft.cancelEnd=duration;}
        else{delete draft.cancelStart;delete draft.cancelEnd;}
      })}/>Set cancel window</label>
    {cancelWindow&&<div className="story-fields">
      <Num label="Cancel start (s)" value={move.cancelStart??confirmed} min={0} max={Math.min(duration,move.cancelEnd??duration)} step={.01}
        change={cancelStart=>change(draft=>{draft.cancelStart=cancelStart;})}/>
      <Num label="Cancel end (s)" value={move.cancelEnd??duration} min={move.cancelStart??confirmed} max={duration} step={.01}
        change={cancelEnd=>change(draft=>{draft.cancelEnd=cancelEnd;})}/>
    </div>}
    <p className="quiet">Cancels become available after a hit or block.</p>
  </TaskDisclosure>;
}

type GraphPoint = { x: number; y: number };
type GraphPositions = Record<string, GraphPoint>;
const MOVE_W = 186;
const MOVE_H = 86;

function loadCombatPositions(key: string): GraphPositions {
  try {
    const entries = Object.entries(JSON.parse(localStorage.getItem(key) ?? "{}") as GraphPositions);
    return Object.fromEntries(entries.filter(([, p]) => p && Number.isFinite(p.x) && Number.isFinite(p.y) && p.x >= 0 && p.y >= 0));
  } catch {
    return {};
  }
}

function autoCombatLayout(fighter: CombatFighter): GraphPositions {
  const keys = Object.keys(fighter.moves);
  const placed = new Set<string>();
  const out: GraphPositions = {};
  let col = 0;
  for (const id of fighter.combo) {
    if (fighter.moves[id] && !placed.has(id)) {
      out[id] = { x: 24 + col * (MOVE_W + 64), y: 24 };
      placed.add(id);
      col++;
    }
  }
  const rest = keys.filter(k => !placed.has(k));
  const rowCols = Math.max(3, Math.max(col, Math.ceil(Math.sqrt(rest.length))));
  rest.forEach((id, i) => {
    const r = (col > 0 ? 1 : 0) + Math.floor(i / rowCols);
    const c = i % rowCols;
    out[id] = { x: 24 + c * (MOVE_W + 64), y: 24 + r * (MOVE_H + 38) };
  });
  return out;
}

function combatWire(a: GraphPoint, b: GraphPoint, lane: number): { d: string; lx: number; ly: number } {
  if (a.x === b.x && a.y === b.y) {
    const cx = a.x + MOVE_W / 2;
    const top = Math.max(8, a.y - 34 - lane * 14);
    return {
      d: `M ${cx - 20} ${a.y} C ${cx - 52} ${top}, ${cx + 52} ${top}, ${cx + 20} ${a.y}`,
      lx: cx,
      ly: top + 10,
    };
  }
  const forward = b.x >= a.x + MOVE_W - 10;
  const sx = forward ? a.x + MOVE_W : a.x + MOVE_W / 2;
  const sy = forward ? a.y + MOVE_H / 2 + lane * 12 : a.y + MOVE_H;
  const tx = forward ? b.x - 4 : b.x + MOVE_W / 2;
  const ty = forward ? b.y + MOVE_H / 2 : b.y - 4;
  if (forward) {
    const dx = Math.max(38, (tx - sx) * 0.5);
    return {
      d: `M ${sx} ${sy} C ${sx + dx} ${sy}, ${tx - dx} ${ty}, ${tx} ${ty}`,
      lx: (sx + tx) / 2,
      ly: (sy + ty) / 2 - 6 + lane * 12,
    };
  }
  const drop = Math.max(36, Math.abs(ty - sy) * 0.35 + 22 + lane * 14);
  return {
    d: `M ${sx} ${sy} C ${sx} ${sy + drop}, ${tx} ${ty - drop}, ${tx} ${ty}`,
    lx: (sx + tx) / 2,
    ly: (sy + ty) / 2 + lane * 12,
  };
}

function CombatComboGraph({
  fighterId,
  fighter,
  selectedMove,
  grounded,
  onSelectMove,
}: {
  fighterId: string;
  fighter: CombatFighter;
  selectedMove: string;
  grounded: boolean;
  onSelectMove: (id: string) => void;
}) {
  const key = "studio:combat-layout:" + fighterId;
  const arrowId = useId().replace(/[^a-z0-9_-]/gi, "");
  const [saved, setSaved] = useState<GraphPositions>(() => loadCombatPositions(key));
  const drag = useRef<{ id: string; start: GraphPoint; origin: GraphPoint; pos: GraphPoint; moved: boolean } | null>(null);
  const skipClick = useRef(false);
  const moveIds = Object.keys(fighter.moves);
  const defaults = autoCombatLayout(fighter);
  const positions: GraphPositions = Object.fromEntries(
    moveIds.map(id => [id, Object.hasOwn(saved, id) ? saved[id] : defaults[id] ?? { x: 24, y: 24 }]),
  );

  function rolesFor(id: string): string[] {
    const roles: string[] = [];
    fighter.combo.forEach((m, i) => { if (m === id) roles.push(`Combo ${i + 1}`); });
    if (fighter.heavy === id) roles.push("Heavy");
    if (fighter.air === id) roles.push("Air");
    if (fighter.airHeavy === id) roles.push("Air Hvy");
    if (fighter.projectile === id) roles.push("Ranged");
    if (fighter.special === id) roles.push("Special");
    if (grounded && fighter.low === id) roles.push("Low");
    if (grounded && fighter.throw === id) roles.push("Throw");
    return roles;
  }

  type Edge = { id: string; from: string; to: string; label: string; dashed: boolean; active: boolean; related: boolean };
  const rawEdges: Edge[] = [];
  for (let i = 0; i < fighter.combo.length - 1; i++) {
    const from = fighter.combo[i];
    const to = fighter.combo[i + 1];
    if (fighter.moves[from] && fighter.moves[to]) {
      rawEdges.push({
        id: `combo:${i}:${from}:${to}`,
        from,
        to,
        label: "Combo",
        dashed: false,
        active: from === selectedMove,
        related: from === selectedMove || to === selectedMove,
      });
    }
  }
  for (const [from, move] of Object.entries(fighter.moves)) {
    for (const [input, to] of Object.entries(move.links ?? {})) {
      if (to && fighter.moves[to]) {
        rawEdges.push({
          id: `link:${from}:${input}:${to}`,
          from,
          to,
          label: input === "light" ? "Light link" : "Heavy link",
          dashed: false,
          active: from === selectedMove,
          related: from === selectedMove || to === selectedMove,
        });
      }
    }
    if (grounded) {
      for (const [input, to] of Object.entries(move.cancels ?? {})) {
        if (to && fighter.moves[to]) {
          rawEdges.push({
            id: `cancel:${from}:${input}:${to}`,
            from,
            to,
            label: `Cancel: ${input}`,
            dashed: true,
            active: from === selectedMove,
            related: from === selectedMove || to === selectedMove,
          });
        }
      }
    }
  }

  const pairCounts = new Map<string, number>();
  const edges = rawEdges.map(edge => {
    const pair = `${edge.from}->${edge.to}`;
    const idx = pairCounts.get(pair) ?? 0;
    pairCounts.set(pair, idx + 1);
    return { ...edge, ...combatWire(positions[edge.from], positions[edge.to], idx) };
  });

  function store(next: GraphPositions) {
    setSaved(next);
    try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* ignore */ }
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

  if (!moveIds.length) return null;
  const maxX = Math.max(540, ...moveIds.map(id => (positions[id]?.x ?? 0) + MOVE_W + 40));
  const maxY = Math.max(150, ...moveIds.map(id => (positions[id]?.y ?? 0) + MOVE_H + 34));

  return (
    <div className="gp-graph-wrap" style={{ maxWidth: 1120 }} role="region" aria-label="Combo flow graph">
      <div className="gp-graph-bar">
        <div className="gp-graph-title">
          <strong>Combo &amp; link graph</strong>
          <span>{moveIds.length} {moveIds.length === 1 ? "move" : "moves"} · {edges.length} {edges.length === 1 ? "route" : "routes"}</span>
        </div>
        <div className="gp-graph-legend">
          <span><i className="gp-legend-swatch" />Combo / link</span>
          {grounded && <span><i className="gp-legend-swatch dashed" />Cancel</span>}
          <span><i className="gp-legend-swatch accent" />Selected move</span>
        </div>
        <div className="gp-graph-actions">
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
                const pillW = Math.min(116, Math.max(46, edge.label.length * 6.2 + 12));
                return (
                  <g key={edge.id}>
                    <path
                      className={"gp-wire" + (edge.dashed ? " dashed" : "") + (edge.active ? " active" : edge.related ? " related" : "")}
                      d={edge.d}
                      markerEnd={`url(#${arrowId}-${edge.active ? "a" : "n"})`}
                    />
                    <g transform={`translate(${edge.lx}, ${edge.ly})`}>
                      <rect className={"gp-wire-pill" + (edge.active ? " active" : "")} x={-pillW / 2} y={-9} width={pillW} height={17} rx={4} />
                      <text className="gp-wire-label" y={3}>{edge.label}</text>
                    </g>
                  </g>
                );
              })}
          </svg>
          {moveIds.map(id => {
            const move = fighter.moves[id];
            const pos = positions[id];
            const roles = rolesFor(id);
            const isSelected = selectedMove === id;
            const isOpener = fighter.combo[0] === id;
            const startup = move.timeline ? phaseTicks(move.timeline, "startup") / COMBAT_TICKS_PER_SECOND : (move.startup ?? 0.11);
            const active = move.timeline ? phaseTicks(move.timeline, "active") / COMBAT_TICKS_PER_SECOND : (move.active ?? 0.09);
            const recovery = move.timeline ? phaseTicks(move.timeline, "recovery") / COMBAT_TICKS_PER_SECOND : (move.recovery ?? 0.23);
            return (
              <button
                key={id}
                type="button"
                className={"gp-node" + (isOpener ? " start" : "") + (isSelected ? " selected" : "")}
                style={{ left: pos.x, top: pos.y, width: MOVE_W, minHeight: MOVE_H }}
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
                  if (!skipClick.current) onSelectMove(id);
                  skipClick.current = false;
                }}
              >
                <div className="gp-node-head">
                  <span className="gp-node-eyebrow">{move.kind ?? "melee"}</span>
                  <span className="gp-chip accent">{move.damage ?? 12} dmg</span>
                </div>
                <div className="gp-node-title">{moveLabel(move, id)}</div>
                <div className="gp-move-phases" aria-hidden="true">
                  <span data-p="startup" style={{ flexGrow: Math.max(0.04, startup) }} />
                  <span data-p="active" style={{ flexGrow: Math.max(0.04, active) }} />
                  <span data-p="recovery" style={{ flexGrow: Math.max(0.04, recovery) }} />
                </div>
                <div className="gp-node-chips">
                  {roles.slice(0, 2).map(role => <span key={role} className="gp-chip">{role}</span>)}
                  {!roles.length && <span className="gp-chip">Unbound</span>}
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

type EditMoveArt = (room: string, index: number, clip: string, origin: CombatMoveOrigin, pose?: number) => void;
type TrainMove = (origin: CombatMoveOrigin) => void;

function Fighters({combat,documents,activeRoom,rigs,project,edit,disabled,grounded,editArt,trainMove,importSound,openEncounter,fighterRequest,active}:{
  active:boolean;
  combat:Combat; documents:Record<string,Level>; activeRoom:string; rigs:Record<string,Rig>; project:Project;
  edit:CombatEdit; disabled:boolean; grounded:boolean; editArt?:EditMoveArt; trainMove?:TrainMove;
  importSound?:()=>Promise<string | undefined>;
  openEncounter:(id:string)=>void;
  fighterRequest?: EncounterRequest;
}) {
  const [selected,setSelected] = useState("");
  const [selectedMove,setSelectedMove] = useState("");
  useEffect(()=>{if(fighterRequest){setSelected(fighterRequest.id);setSelectedMove("");}},[fighterRequest]);
  const [selectedArena,setSelectedArena] = useState("");
  const [name,setName] = useState("");
  const keys=Object.keys(combat.fighters);
  const id=keys.includes(selected)?selected:keys[0]??"";
  const fighter=combat.fighters[id];
  const moves=Object.keys(fighter?.moves??{});
  const melee=moves.filter(key=>(fighter.moves[key].kind??"melee")==="melee");
  const ranged=moves.filter(key=>fighter.moves[key].kind==="projectile");
  const throws=moves.filter(key=>fighter.moves[key].kind==="throw");
  const moveId=moves.includes(selectedMove)?selectedMove:moves[0]??"";
  const move=fighter?.moves[moveId];
  const encounterArena=Object.values(combat.encounters).find(row=>row.player===id||row.rival===id)?.room;
  const arena=documents[selectedArena]??documents[encounterArena??activeRoom]??Object.values(documents)[0];
  const entities=arena?.world2d.entities??[];
  const actors=entities.filter(item=>!!item.name&&(item.kind==="sprite"||item.kind==="rig")).map(item=>item.name!);
  const artIndex=entities.findIndex(item=>item.name===(fighter?.entity??"player")&&(item.kind==="sprite"||item.kind==="rig"));
  const artwork=entities[artIndex];
  const clips=Object.keys(artwork?.rig?rigs[artwork.rig]?.clips??{}:artwork?.clips??{});
  const linked=Object.entries(combat.encounters).filter(([, encounter])=>encounter.player===id||encounter.rival===id)
    .map(([key, encounter])=>({label:"Encounter "+(encounter.name||key),open:()=>openEncounter(key)}));
  const moveSlots = [
    ["heavy","Heavy attack"], ["air","Air attack"], ["airHeavy","Air heavy attack"],
    ["projectile","Projectile attack"], ["special","Special attack"],
    ["low","Crouching light attack"], ["throw","Close throw"],
  ] as const;
  function focusMoveField(label: string) {
    revealAfterNavigation(() => document.querySelector<HTMLElement>(
      '.story-workspace:not([hidden]) [aria-label="' + CSS.escape(label) + '"]',
    ));
  }
  const moveUses = move && fighter ? [
    ...fighter.combo.flatMap((key,index) => key===moveId ? [{
      label: "Combo step " + (index+1), open:()=>focusMoveField("Combo step " + (index+1)),
    }] : []),
    ...moveSlots.flatMap(([slot,label]) => fighter[slot]===moveId ? [{label,open:()=>focusMoveField(label)}] : []),
    ...Object.entries(fighter.moves).flatMap(([key,candidate]) => key!==moveId &&
      [...Object.values(candidate.links??{}), ...Object.values(candidate.cancels??{})].includes(moveId) ? [{
      label:"Move link · "+moveLabel(candidate,key),open:()=>{setSelectedMove(key);focusMoveField("Move");},
    }] : []),
  ] : [];
  const trainingEncounters = trainMove ? Object.entries(combat.encounters).filter(([, encounter]) =>
    (encounter.player === id || encounter.rival === id) && combat.fighters[encounter.player] &&
    combat.fighters[encounter.rival] && documents[encounter.room]?.objects.some(object =>
      object.kind === "arrival" && object.id === encounter.rivalSpawn)) : [];
  const encounter = (trainingEncounters.find(([, row]) => row.room === arena?.id) ?? trainingEncounters[0])?.[0];
  const trainingMatches = Object.entries(combat.matches ?? {}).filter(([, match]) => match.encounter === encounter);
  const match = (trainingMatches.find(([, row]) => row.mode === "training") ?? trainingMatches[0])?.[0];
  const moveOrigin: CombatMoveOrigin | undefined = move && {
    label: fighter.name + " · " + moveLabel(move, moveId),
    training: encounter ? {fighter: id, move: moveId, encounter} : undefined,
    match,
  };
  const openMoveClip = editArt && moveOrigin && arena && artIndex >= 0 && move?.clip && clips.includes(move.clip)
    ? (pose?: number) => editArt(arena.id, artIndex, move.clip!, moveOrigin, pose)
    : undefined;
  const editFighter=(apply:(draft:CombatFighter)=>void)=>edit(draft=>apply(draft.fighters[id]));
  const editMove=(apply:(draft:CombatMove)=>void)=>editFighter(draft=>apply(draft.moves[moveId]));
  function add() {
    const display=name.trim()||"Fighter";
    const key=combatId(display,keys,"fighter");
    const entity=keys.length ? actors.find(value=>value!=="player") : "player";
    edit(draft=>{draft.fighters[key]={name:display,entity,moves:{strike:{name:"Strike",kind:"melee",damage:12}},combo:["strike"]};});
    setSelected(key);
    setSelectedMove("strike");
    setName("");
  }
  function addMove(kind:MoveKind) {
    const display=kind==="projectile"?"Projectile":kind==="throw"?"Throw":"Strike";
    const key=combatId(display,moves,kind);
    editFighter(draft=>{draft.moves[key]={name:display,kind,damage:12};});
    setSelectedMove(key);
  }
  function removeMove() {
    if (moveUses.length) return;
    editFighter(draft=>{delete draft.moves[moveId];});
    setSelectedMove("");
  }
  return <>
    <div className="story-action-row">
      <ChoiceField label="Fighter" value={id} options={keys} nameOf={key=>combat.fighters[key].name} change={value=>{setSelected(value);setSelectedMove("");}} empty={keys.length?undefined:"No fighters yet"}/>
      <label className="field">New fighter name<input value={name} maxLength={64} onChange={event=>setName(event.target.value)}/></label>
      <button onClick={add}>Add fighter</button>
      {fighter&&<RemoveStoryRecord label="Remove fighter" uses={linked} disabled={disabled}
        remove={()=>edit(draft=>{delete draft.fighters[id];})}/>}
    </div>
    {fighter&&<CombatComboGraph key={id} fighterId={id} fighter={fighter} selectedMove={moveId} grounded={grounded} onSelectMove={setSelectedMove}/>}
    {fighter&&<div className="story-columns combat-columns">
      <div className="story-stack">
        <WorkspaceInspector scope={active?"combat":""}><section className="story-card">
          <h3>Fighter profile</h3>
          <label className="field">Fighter name<input value={fighter.name} maxLength={64}
            onChange={event=>editFighter(draft=>{draft.name=event.target.value;})}/></label>
          <label className="field">Fighter preview arena<select aria-label="Fighter preview arena" value={arena?.id??""}
            onChange={event=>setSelectedArena(event.target.value)}>
            {Object.values(documents).map(room=><option key={room.id} value={room.id}>{room.name}</option>)}
          </select></label>
          <ChoiceField label="Fighter artwork" value={fighter.entity??""} options={actors} nameOf={key=>entities.find(e=>e.name===key)?.displayName} empty="Use player sprite"
            change={value=>editFighter(draft=>{draft.entity=value||undefined;})}/>
          <NumericFields record={fighter} fields={stats.map(field=>field.key==="evadeCooldown"?{...field,min:fighter.evadeTime??.15}:field)}
            change={(key,value)=>editFighter(draft=>{
              if(key==="juggleLimit"&&!Number.isSafeInteger(value)) return;
              draft[key]=value;
              if(key==="evadeTime"&&(draft.evadeCooldown??.62)<value) draft.evadeCooldown=value;
            })}/>
          {grounded&&<div className="story-fields">
            <Num label="Maximum meter" value={fighter.meter??100} positive change={meter=>editFighter(draft=>{
              draft.meter=meter;if((draft.startingMeter??0)>meter)draft.startingMeter=meter;
            })}/>
            <Num label="Starting meter" value={fighter.startingMeter??0} min={0} max={fighter.meter??100}
              change={startingMeter=>editFighter(draft=>{draft.startingMeter=startingMeter;})}/>
          </div>}
        </section></WorkspaceInspector>
        <section className="story-card">
          <h3>Move bindings</h3>
          <div className="story-stack">
            {fighter.combo.map((key,index)=><div className="story-action-row" key={index}>
              <ChoiceField label={`Combo step ${index+1}`} value={key} options={melee} nameOf={key=>fighter.moves[key]?.name}
                change={value=>editFighter(draft=>{draft.combo[index]=value;})}/>
              <button aria-label={`Remove combo step ${index+1}`}
                onClick={()=>editFighter(draft=>{draft.combo.splice(index,1);})}>Remove</button>
            </div>)}
          </div>
          <button disabled={!melee.length} onClick={()=>editFighter(draft=>{draft.combo.push(melee[0]);})}>Add combo step</button>
          {([
            ["heavy","Heavy attack",melee],["air","Air attack",melee],["airHeavy","Air heavy attack",melee],["projectile","Projectile attack",ranged],
            ["special","Special attack",moves],
          ] as const).map(([slot,label,options])=><ChoiceField key={slot} label={label} value={fighter[slot]??""}
            options={options} nameOf={key=>fighter.moves[key]?.name} empty="None" change={value=>editFighter(draft=>{draft[slot]=value||undefined;})}/>)}
          {grounded&&<>
            <ChoiceField label="Crouching light attack" value={fighter.low??""} options={melee} nameOf={key=>fighter.moves[key]?.name} empty="Standard light attack"
              change={value=>editFighter(draft=>{draft.low=value||undefined;})}/>
            <ChoiceField label="Close throw" value={fighter.throw??""} options={throws} nameOf={key=>fighter.moves[key]?.name} empty="None"
              change={value=>editFighter(draft=>{draft.throw=value||undefined;})}/>
          </>}
        </section>
        <ComboPreview key={id} fighter={fighter} grounded={grounded}/>
      </div>
      <section className="story-card">
        <h3>Moves</h3>
        <div className="story-action-row">
          <label className="field">Move<select aria-label="Move" value={moveId} onChange={event=>setSelectedMove(event.target.value)}>
            {moves.map(key=><option key={key} value={key}>{moveLabel(fighter.moves[key],key)}</option>)}
          </select></label>
          <button onClick={()=>addMove("melee")}>Add melee move</button>
          <button onClick={()=>addMove("projectile")}>Add projectile</button>
          {grounded&&<button onClick={()=>addMove("throw")}>Add throw</button>}
        </div>
        {move&&<>
          <div className="story-fields">
            <label className="field">Move name<input value={move.name??""} maxLength={64}
              onChange={event=>editMove(draft=>{draft.name=event.target.value||undefined;})}/></label>
            <ChoiceField label="Animation clip" value={move.clip??""} options={clips}
              empty={move.timeline?undefined:"Fallback pose"} change={value=>editMove(draft=>{draft.clip=value||undefined;})}/>
          </div>
          <div className="story-action-row">
            {!move.timeline&&openMoveClip&&<button disabled={disabled} onClick={()=>openMoveClip()}>Open animation clip</button>}
            {trainMove&&moveOrigin&&<button disabled={disabled||!moveOrigin.training}
              title={moveOrigin.training ? "Train " + moveOrigin.label : "Add this fighter to an encounter to train the move."}
              onClick={()=>trainMove(moveOrigin)}>Train this move</button>}
          </div>
          {!move.timeline&&<MovePreview move={move} change={editMove} disabled={disabled}/>}
          <CombatTimeline key={id+"/"+moveId+"/"+(arena?.id??"")} move={move} arena={arena} node={artwork}
            assetURLs={project.assetURLs} profile={project.config.artProfile} sounds={project.storySounds??[]}
            disabled={disabled} change={editMove} importSound={importSound}
            editArt={openMoveClip}/>
          <TaskDisclosure scope="combat.move" name="Timing and impact" defaultOpen>
            <NumericFields record={move} fields={move.timeline?timing.filter(field=>field.key==="stun"):timing}
              change={(key,value)=>editMove(draft=>{draft[key]=value;})}/>
            <NumericFields record={move} fields={impact} change={(key,value)=>editMove(draft=>{draft[key]=value;})}/>
          </TaskDisclosure>
          {(move.kind==="projectile"||!move.timeline)&&<TaskDisclosure scope="combat.move" name={move.kind==="projectile"?"Projectile motion":"Hitbox"} defaultOpen>
            <NumericFields record={move} fields={move.kind==="projectile"?projectile:hitbox}
              change={(key,value)=>editMove(draft=>{draft[key]=value;})}/>
          </TaskDisclosure>}
          {grounded&&<GroundedMove move={move} allMoves={fighter.moves} change={editMove}/>}
          {(move.kind??"melee")==="melee"&&<TaskDisclosure scope="combat.move" name="Attack links" defaultOpen>
            {(["light","heavy"] as const).map(input=><ChoiceField key={input}
              label={input==="light"?"Light follow-up":"Heavy follow-up"} value={move.links?.[input]??""}
              options={melee} nameOf={key=>fighter.moves[key]?.name} empty="None" change={value=>editMove(draft=>{
                if(value) (draft.links??={})[input]=value;
                else if(draft.links) delete draft.links[input];
              })}/>)}
          </TaskDisclosure>}
          <RemoveStoryRecord label="Remove move" uses={moveUses} disabled={disabled} remove={removeMove}/>
        </>}
      </section>
    </div>}
  </>;
}

function ArenaLayout({room,encounter}:{room:Level; encounter:CombatEncounter}) {
  const bounds=room.objects.filter(({kind,width,height})=>["solid","oneway","lift"].includes(kind)&&width&&height);
  const start=room.objects.find(obj=>encounter.playerSpawn?obj.kind==="arrival"&&obj.id===encounter.playerSpawn:obj.kind==="spawn");
  const rival=room.objects.find(obj=>obj.kind==="arrival"&&obj.id===encounter.rivalSpawn);
  const markers=[{point:start,label:"Player",side:"player"},{point:rival,label:"Rival",side:"rival"}];
  const size=Math.min(room.width,room.height);
  return <svg className="combat-arena" role="img" aria-label={`${room.name} platforms and fighter starts`}
    viewBox={`0 0 ${room.width} ${room.height}`}>
    {bounds.map(({id,x,y,width,height,kind})=><rect className="combat-platform" data-kind={kind} key={id}
      x={x} y={y} width={width} height={height}/>)}
    {markers.map(({point,label,side})=>point&&<g className="combat-marker" data-side={side} key={side}>
      <circle cx={point.x} cy={point.y} r={Math.max(3,size*.015)}/>
      <text x={point.x} y={point.y-size*.027} fontSize={Math.max(10,size*.042)} textAnchor="middle">{label}</text>
    </g>)}
  </svg>;
}

type EncounterRequest = { id: string; nonce: number };
function Encounters({story,combat,documents,activeRoom,flags,edit,openRoom,disabled,play,toMatches,grounded,encounterRequest,rules,openRule,openSequence}:{
  story:Story; combat:Combat; documents:Record<string,Level>; activeRoom:string; flags:FlagChoices;
  edit:CombatEdit; openRoom:(id:string)=>void; disabled:boolean; play?: (id:string)=>void; toMatches?:(id?:string)=>void;
  grounded:boolean; encounterRequest?: EncounterRequest;
  rules?: RuleDocument; openRule?:(id:string)=>void; openSequence?:(id:string)=>void;
}) {
  const [selected,setSelected] = useState("");
  useEffect(() => { if (encounterRequest) setSelected(encounterRequest.id); }, [encounterRequest]);
  const [name,setName] = useState("");
  const keys=Object.keys(combat.encounters);
  const fighters=Object.keys(combat.fighters);
  const id=keys.includes(selected)?selected:keys[0]??"";
  const encounter=combat.encounters[id];
  const room=documents[encounter?.room];
  const arrivals=room?.objects.filter(object=>object.kind==="arrival").map(object=>object.id)??[];
  const linked=[
    ...sequenceUses(story,"battle",id,{openSequence}),
    ...ruleUses(rules, rule=>rule.when.event.startsWith("battle.")&&rule.when.filters?.id===id, openRule),
    ...Object.entries(combat.matches??{}).filter(([, match])=>match.encounter===id)
      .map(([key, match])=>({label:"Match "+(match.name||key),open:toMatches&&(()=>toMatches(key))})),
    ...(toMatches&&keys.length===1?[{label:"A fighter project needs at least one encounter."}]:[]),
  ];
  const update=(patch:Partial<CombatEncounter>)=>edit(draft=>Object.assign(draft.encounters[id],patch));
  function add() {
    const id=combatId(name,keys,"encounter");
    const room=activeRoom in documents?activeRoom:Object.keys(documents)[0];
    const arrival=documents[room]?.objects.find(object=>object.kind==="arrival");
    edit(draft=>{draft.encounters[id]={name:name.trim()||undefined,room,player:fighters[0],rival:fighters[1],rivalSpawn:arrival?.id??"",
      ...(grounded?{style:"grounded"}:{})};});
    setSelected(id);
    setName("");
  }
  return <>
    <div className="story-action-row">
      <ChoiceField label="Encounter" value={id} options={keys} nameOf={key=>combat.encounters[key].name} change={setSelected} empty={keys.length?undefined:"No encounters yet"}/>
      <label className="field">New encounter name<input value={name} maxLength={64} onChange={event=>setName(event.target.value)}/></label>
      <button onClick={add} disabled={fighters.length<2||!Object.keys(documents).length}>Add encounter</button>
      {encounter&&<RemoveStoryRecord label="Remove encounter" uses={linked} disabled={disabled}
        remove={()=>edit(draft=>{delete draft.encounters[id];})}/>}
    </div>
    {fighters.length<2&&!encounter&&<p className="quiet">Add two fighters before setting up an encounter.</p>}
    {encounter&&<div className="gp-versus-card" role="region" aria-label="Encounter matchup">
      <div className="gp-versus-side">
        <span className="gp-versus-eyebrow">Player fighter</span>
        <span className="gp-versus-name">{combat.fighters[encounter.player]?.name || encounter.player || "Unassigned"}</span>
        <span className="gp-versus-meta">
          {combat.fighters[encounter.player] ? `${combat.fighters[encounter.player].health ?? 100} HP · ${Object.keys(combat.fighters[encounter.player].moves).length} moves` : "Choose a fighter"}
        </span>
      </div>
      <div className="gp-versus-badge">
        <strong>VS</strong>
        <small>{room?.name || "No arena"}</small>
      </div>
      <div className="gp-versus-side rival">
        <span className="gp-versus-eyebrow">AI rival</span>
        <span className="gp-versus-name">{combat.fighters[encounter.rival]?.name || encounter.rival || "Unassigned"}</span>
        <span className="gp-versus-meta">
          {combat.fighters[encounter.rival] ? `${combat.fighters[encounter.rival].health ?? 100} HP · ${Object.keys(combat.fighters[encounter.rival].moves).length} moves` : "Choose a rival"}
        </span>
      </div>
      <div className="gp-versus-actions">
        {play&&<button className="primary" disabled={disabled||!room||!arrivals.includes(encounter.rivalSpawn)
          ||!fighters.includes(encounter.player)||!fighters.includes(encounter.rival)}
          onClick={()=>play(id)}>Playtest fight</button>}
        {toMatches&&<button onClick={()=>toMatches()}>Open match presets</button>}
      </div>
    </div>}
    {encounter&&<div className="story-columns combat-columns">
      <section className="story-card">
        <h3>Arena room</h3>
        <label className="field">Encounter name<input value={encounter.name??""} maxLength={64}
          onChange={event=>update({name:event.target.value||undefined})}/></label>
        <ChoiceField label="Arena room" value={encounter.room} options={Object.keys(documents)} nameOf={key=>documents[key].name}
          change={value=>update({room:value,playerSpawn:undefined,rivalSpawn:""})}/>
        {toMatches&&<ChoiceField label="Arena rules" value={encounter.style??"platform"} options={["platform","grounded"]}
          change={value=>update({style:value as CombatEncounter["style"]})}/>}
        {room&&<ArenaLayout room={room} encounter={encounter}/>}
        <button disabled={!room} onClick={()=>openRoom(encounter.room)}>Edit arena room</button>
        {!arrivals.length&&<p className="quiet">Place an arrival in the arena room for the rival's start.</p>}
      </section>
      <section className="story-card">
        <h3>Fighters and outcome</h3>
        <div className="story-fields">
          <ChoiceField label="Player fighter" value={encounter.player} options={fighters.filter(key=>key!==encounter.rival)} nameOf={key=>combat.fighters[key].name}
            change={value=>update({player:value})}/>
          <ChoiceField label="AI rival" value={encounter.rival} options={fighters.filter(key=>key!==encounter.player)} nameOf={key=>combat.fighters[key].name}
            change={value=>update({rival:value})}/>
          <ChoiceField label="Player start" value={encounter.playerSpawn??""} options={arrivals.filter(key=>key!==encounter.rivalSpawn)} nameOf={key=>room?.objects.find(o=>o.id===key)?.displayName}
            empty="Room spawn" change={value=>update({playerSpawn:value||undefined})}/>
          <ChoiceField label="Rival start" value={encounter.rivalSpawn} options={arrivals.filter(key=>key!==encounter.playerSpawn)} nameOf={key=>room?.objects.find(o=>o.id===key)?.displayName}
            empty="Choose an arrival" change={value=>update({rivalSpawn:value})}/>
          <FlagField key={id+"/win"} label="Set flag on win" value={encounter.winFlag??""} flags={flags}
            empty="None" change={value=>update({winFlag:value||undefined})}/>
          <FlagField key={id+"/loss"} label="Set flag on loss" value={encounter.lossFlag??""} flags={flags}
            empty="None" change={value=>update({lossFlag:value||undefined})}/>
        </div>
        {play&&<p className="quiet">Choose this encounter in a sequence's Start fight cue to run it during the story.</p>}
      </section>
    </div>}
  </>;
}

const modes:Record<MatchMode,string>={solo:"Versus AI",local:"Local versus",training:"Training"};
const dummies:Record<TrainingDummy,string>={stand:"Stand",guard:"Guard","crouch-guard":"Crouch guard",jump:"Jump"};

function Matches({combat,documents,edit,disabled,play,request}:{
  combat:Combat; documents:Record<string,Level>; edit:CombatEdit; disabled:boolean;
  play:(id:string,mode?:MatchMode)=>void;
  request?: EncounterRequest;
}) {
  const [selected,setSelected]=useState("");
  useEffect(()=>{if(request)setSelected(request.id);},[request]);
  const [newName,setNewName]=useState("");
  const matches=combat.matches??{};
  const ids=Object.keys(matches);
  const id=ids.includes(selected)?selected:ids[0]??"";
  const match=matches[id];
  const matchName=match?.name?.trim()||id;
  const encounters=Object.keys(combat.encounters);
  const encounter=combat.encounters[match?.encounter??""];
  const room=documents[encounter?.room??""];
  const player=combat.fighters[encounter?.player??""];
  const rival=combat.fighters[encounter?.rival??""];
  const ready=!!player&&!!rival&&!!room&&room.objects.some(object=>object.id===encounter.rivalSpawn&&object.kind==="arrival");
  const update=(patch:Partial<CombatMatch>)=>edit(draft=>Object.assign(draft.matches![id],patch));
  function add() {
    const name=newName.trim()||"Timed match";
    const id=combatId(name,ids,"match");
    const grounded=combat.encounters[encounters[0]].style==="grounded";
    edit(draft=>{(draft.matches??={})[id]={name,encounter:encounters[0],seconds:grounded?75:99,mode:"solo",
      ...(grounded?{roundsToWin:2}:{})};});
    setSelected(id);
    setNewName("");
  }
  return <>
    <div className="story-action-row">
      <label className="field">Match preset<select aria-label="Match preset" value={id} onChange={event=>setSelected(event.target.value)}>
        {!ids.length&&<option value="">No match presets</option>}
        {ids.map(key=><option key={key} value={key}>{matches[key].name?.trim()||key}</option>)}
      </select></label>
      <label className="field">New match name<input value={newName} maxLength={64} onChange={event=>setNewName(event.target.value)}/></label>
      <button disabled={!encounters.length} onClick={add}>Add match preset</button>
      {match&&<button onClick={()=>edit(draft=>{delete draft.matches![id];})}>Remove match preset</button>}
    </div>
    {!encounters.length&&<p className="quiet">Set up an encounter to give the match its arena and fighters.</p>}
    {match&&<div className="story-columns combat-columns">
      <section className="story-card">
        <h3>Match rules</h3>
        <label className="field">Match name<input value={match.name??""} maxLength={64} onChange={event=>update({name:event.target.value||undefined})}/></label>
        <ChoiceField label="Match encounter" value={match.encounter} options={encounters} nameOf={key=>combat.encounters[key].name} change={encounter=>update({encounter})}/>
        <Num label="Match time limit (s)" value={match.seconds??0} min={0} change={seconds=>update({seconds})} help="Use 0 for unlimited time."/>
        <Num label="Rounds to win" value={match.roundsToWin??1} min={1} max={5}
          change={roundsToWin=>{if(Number.isInteger(roundsToWin))update({roundsToWin});}}/>
        <label className="field">Match mode<select aria-label="Match mode" value={match.mode??"solo"} onChange={event=>update({mode:event.target.value as MatchMode})}>
          {Object.entries(modes).map(([value,label])=><option key={value} value={value}>{label}</option>)}
        </select></label>
        <label className="field">Training dummy<select aria-label="Training dummy" value={match.dummy??"stand"} onChange={event=>update({dummy:event.target.value as TrainingDummy})}>
          {Object.entries(dummies).filter(([value])=>value!=="crouch-guard"||encounter?.style==="grounded"||match.dummy===value)
            .map(([value,label])=><option key={value} value={value}>{label}</option>)}
        </select></label>
      </section>
      <section className="story-card">
        <h3>Match lineup</h3>
        {player&&rival&&<p><b>{player.name}</b> versus <b>{rival.name}</b>{room?" · "+room.name:""}</p>}
        {room&&<ArenaLayout room={room} encounter={encounter}/>}
        <div className="story-action-row">
          <button className="primary" disabled={disabled||!ready} onClick={()=>play(id)}>Play {matchName}</button>
          <button disabled={disabled||!ready} onClick={()=>play(id,"training")}>Train with {matchName}</button>
        </div>
      </section>
    </div>}
  </>;
}

export function StoryCombat({story,documents,activeRoom,flags,rigs,project,change,openRoom,disabled,play,playMatch,editArt,trainMove,importSound,encounterRequest,fighterRequest,rules,openRule,openSequence}:{
  story:Story; documents:Record<string,Level>; activeRoom:string; flags:FlagChoices; rigs:Record<string,Rig>;
  project:Project; change:(edit:(draft:Story)=>void)=>void; openRoom:(id:string)=>void; disabled:boolean; play?: (id:string)=>void;
  playMatch?: (id:string,mode?:MatchMode)=>void; editArt?:EditMoveArt; trainMove?:TrainMove;
  importSound?:()=>Promise<string | undefined>;
  encounterRequest?: EncounterRequest; fighterRequest?: EncounterRequest;
  rules?:RuleDocument; openRule?:(id:string)=>void; openSequence?:(id:string)=>void;
}) {
  type Section="Fighters"|"Encounters"|"Matches"|"Weapons";
  const [section,setSection]=useState<Section>("Fighters");
  const [selectedEncounter,setSelectedEncounter]=useState<EncounterRequest>();
  const [selectedMatch,setSelectedMatch]=useState<EncounterRequest>();
  useEffect(() => {
    if (encounterRequest) {setSection("Encounters");setSelectedEncounter(encounterRequest);}
  }, [encounterRequest]);
  useEffect(()=>{if(fighterRequest)setSection("Fighters");},[fighterRequest]);
  const sections:Section[]=["Fighters","Encounters"];
  if(project.config.starter==="sideview-action")sections.push("Weapons");
  if(playMatch)sections.push("Matches");
  const combat=story.combat??emptyCombat();
  const grounded=project.config.fighterRules==="grounded"||Object.values(combat.encounters).some(row=>row.style==="grounded");
  const edit:CombatEdit=apply=>change(draft=>apply(draft.combat??=emptyCombat()));
  return <>
    <h2>Combat</h2>
    <PurposeTabs label="Combat editors" items={sections} value={section} onChange={setSection}/>
    <div className="combat-editor" hidden={section!=="Fighters"}>
      <Fighters active={section==="Fighters"} combat={combat} documents={documents} activeRoom={activeRoom} rigs={rigs} project={project}
        edit={edit} disabled={disabled} grounded={grounded} editArt={editArt} trainMove={trainMove} importSound={importSound}
        openEncounter={id=>{setSection("Encounters");setSelectedEncounter({id,nonce:Date.now()});}} fighterRequest={fighterRequest}/>
    </div>
    <div className="combat-editor" hidden={section!=="Encounters"}>
      <Encounters story={story} combat={combat} documents={documents} activeRoom={activeRoom} flags={flags} edit={edit}
        openRoom={openRoom} play={play} toMatches={playMatch?id=>{
          setSection("Matches");if(id)setSelectedMatch({id,nonce:Date.now()});
        }:undefined} disabled={disabled}
        grounded={project.config.fighterRules==="grounded"} encounterRequest={selectedEncounter} rules={rules} openRule={openRule}
        openSequence={openSequence}/>
    </div>
    {section==="Weapons"&&<div className="combat-editor"><StoryWeapons {...{story,change,disabled,rules,openRule}}/></div>}
    {playMatch&&<div className="combat-editor" hidden={section!=="Matches"}>
      <Matches combat={combat} documents={documents} edit={edit} disabled={disabled} play={playMatch} request={selectedMatch}/>
    </div>}
  </>;
}
