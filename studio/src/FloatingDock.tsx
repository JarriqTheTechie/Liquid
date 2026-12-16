import {createContext, useContext, useLayoutEffect, useRef, useState, useSyncExternalStore} from "react";
import type {PointerEvent as ReactPointerEvent, ReactNode} from "react";
import {createPortal} from "react-dom";
import {invoke} from "./data";
import "./floating-dock.css";

export type DockId = "tree" | "assets" | "inspector" | "animation-preview" | "animation" | "hud" | "shaders" | "rendering" | "game-scenes" | "gameplay" | "playtest" | "art" | "build" | "settings" | "screens";
export type DockShortcut = "save" | "undo" | "redo";
type ShortcutHandler = (action: DockShortcut, id: DockId) => void;
export const DockShortcutContext = createContext<ShortcutHandler | undefined>(undefined);

type Detached = {popup: Window; redock: (preserve?: boolean) => void};
const detached = new Map<DockId, Detached>();
const changes = new Set<() => void>();
const subscribe = (cb: () => void) => {changes.add(cb); return () => {changes.delete(cb);};};
let removeNativeListener: (() => void) | undefined;
function changed() {
  if (detached.size && !removeNativeListener) {
    removeNativeListener = window.studio?.onDockEvent?.(({id}) => detached.get(id as DockId)?.redock());
  } else if (!detached.size) {
    removeNativeListener?.();
    removeNativeListener = undefined;
  }
  for (const notify of changes) notify();
}
let resetVersion = 0;
export function useDockDetached(id: DockId) {
  return useSyncExternalStore(subscribe, () => detached.has(id));
}
export function focusFloatingDock(id: DockId) {
  if (!detached.has(id)) return false;
  void invoke("focusDock", {id});
  return true;
}
export function dockFloating(id: DockId) {detached.get(id)?.redock();}
export function getPersistedFloatingDocks() {
  return window.studio ? invoke<DockId[]>("getDockLayout") : Promise.resolve([]);
}
export async function resetDockLayout() {
  resetVersion++;
  for (const dock of [...detached.values()]) dock.redock();
  if (window.studio) await invoke("resetDockLayout");
}

// Clipboard listeners need the focused native document, while sharing the same editor clipboard.
export function listenToDockWindows(attach: (win: Window) => () => void) {
  const listeners = new Map<Window, () => void>();
  function update() {
    const windows = new Set([window as Window, ...[...detached.values()].map(dock => dock.popup)]);
    for (const [win, remove] of listeners) if (!windows.has(win)) {remove(); listeners.delete(win);}
    for (const win of windows) if (!listeners.has(win)) listeners.set(win, attach(win));
  }
  update();
  const unsubscribe = subscribe(update);
  return () => {unsubscribe(); for (const remove of listeners.values()) remove();};
}
function setupDocument(popup: Window, home: HTMLElement, title: string) {
  const doc = popup.document;
  doc.title = title + " · Liquid";
  const styles = Array.from(document.querySelectorAll<HTMLLinkElement | HTMLStyleElement>('link[rel="stylesheet"],style'));
  for (const node of styles) {
    const copy = node.cloneNode(true) as HTMLLinkElement | HTMLStyleElement;
    if (node instanceof HTMLLinkElement) (copy as HTMLLinkElement).href = node.href;
    doc.head.append(copy);
  }
  const shell = doc.createElement("main");
  const app = home.closest<HTMLElement>(".app");
  function appearance() {
    doc.documentElement.dataset.theme = document.documentElement.dataset.theme ?? "";
    shell.className = (app?.className ?? "app studio-redesign") + " studio-floating-window";
    shell.dataset.artProfile = app?.dataset.artProfile ?? "";
  }
  appearance();
  const observer = new MutationObserver(appearance);
  observer.observe(document.documentElement, {attributes:true, attributeFilter:["data-theme"]});
  if (app) observer.observe(app, {attributes:true, attributeFilter:["class", "data-art-profile"]});
  doc.body.append(shell);
  return {shell, cleanup: () => observer.disconnect()};
}

async function awaitDockDocument(popup: Window) {
  const until = performance.now() + 12000;
  while (!popup.closed && performance.now() < until) {
    // WebView2 returns an initial WindowProxy before attaching the native WebView.
    try { if (popup.document.body?.hasAttribute("data-studio-dock")) return; } catch { /* Navigation in flight. */ }
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  throw Error("The detached panel could not connect to the editor.");
}

type Props = {
  id: DockId; title: string; children: ReactNode; active?: boolean; className?: string;
  headerTitle?: ReactNode; actions?: ReactNode;
  onDetachedChange?: (detached: boolean) => void; onShortcut?: ShortcutHandler;
};
export function FloatingDock({id, title, children, active=true, className="", headerTitle, actions, onDetachedChange, onShortcut}: Props) {
  const contextShortcut = useContext(DockShortcutContext);
  const latest = useRef({onShortcut: onShortcut ?? contextShortcut, onDetachedChange, title});
  latest.current = {onShortcut: onShortcut ?? contextShortcut, onDetachedChange, title};
  const home = useRef<HTMLDivElement>(null);
  const [host] = useState(() => document.createElement("section"));
  host.className = "floating-dock-content";
  host.dataset.floatingDock = id;
  const floating = useDockDetached(id);
  const [error, setError] = useState("");
  const open = useRef<(atPointer?: boolean) => void>(() => {});
  useLayoutEffect(() => {
    const inline = home.current!;
    inline.append(host);
    let disposed = false, opening = false;
    let popup: Window | null = null, cleanup: (() => void) | undefined;
    function redock(preserve=false) {
      if (!popup) return;
      cleanup?.();
      // Return the live controls to their owner before closing the native window.
      inline.append(host);
      popup = null;
      detached.delete(id); changed();
      latest.current.onDetachedChange?.(false);
      void invoke("closeDock", {id, preserve}).catch(() => {});
    }
    async function pop(atPointer=false) {
      if (disposed || opening || focusFloatingDock(id) || !window.studio) return;
      opening = true;
      const version = resetVersion;
      try {
        const name = await invoke<string | null>("prepareDock", {id, atPointer});
        if (disposed || version !== resetVersion || !name) return;
        const native = window.studio.nativeHost === "tauri";
        popup = window.open(native ? new URL("./dock.html#" + name, location.href).href : "about:blank", name);
        if (!popup) throw Error("Studio could not open this panel.");
        if (native) {
          await awaitDockDocument(popup);
          if (disposed || version !== resetVersion || !popup) {redock(); return;}
        }
        const {shell, cleanup:stopAppearance} = setupDocument(popup, inline, latest.current.title);
        function shortcut(event: KeyboardEvent) {
          if (event.defaultPrevented || event.altKey || !(event.ctrlKey || event.metaKey)) return;
          const key = event.key.toLowerCase();
          const action = key === "s" ? "save" : key === "y" || (key === "z" && event.shiftKey) ? "redo" : key === "z" ? "undo" : null;
          if (!action || !latest.current.onShortcut) return;
          const target = event.target as HTMLElement | null;
          if (action !== "save" && (target?.isContentEditable || target?.closest?.("input,textarea,[role=textbox]"))) return;
          event.preventDefault();
          if (action === "save" && (target?.matches?.("[data-commit-on-save]") || (id==="animation" && target?.matches?.("input")))) target.blur();
          latest.current.onShortcut(action, id);
        }
        const child = popup;
        child.addEventListener("keydown", shortcut);
        cleanup = () => {stopAppearance(); child.removeEventListener("keydown", shortcut);};
        shell.append(host);
        detached.set(id, {popup, redock}); changed();
        latest.current.onDetachedChange?.(true);
        setError("");
        await invoke("showDock", {id});
      } catch (cause) {
        redock();
        if (!disposed) setError(cause instanceof Error ? cause.message : String(cause));
      } finally {opening = false;}
    }
    open.current = pop;
    const version = resetVersion;
    if (window.studio) void invoke<{open:boolean}>("getDockState", {id}).then(state => {
      if (!disposed && version === resetVersion && state.open) void pop();
    }).catch(() => {});
    return () => {
      disposed = true;
      redock(true);
    };
  }, [id, host]);
  const drag = useRef<{x:number;y:number} | null>(null);
  function startDrag(event: ReactPointerEvent<HTMLElement>) {
    if (floating || event.button !== 0 || (event.target as Element).closest("button,input,select,a,textarea")) return;
    drag.current = {x:event.clientX, y:event.clientY};
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function moveDrag(event: ReactPointerEvent<HTMLElement>) {
    if (!drag.current || !event.buttons) return;
    const {clientX:x, clientY:y} = event;
    const source = event.currentTarget.ownerDocument.defaultView ?? window;
    if (x >= 0 && y >= 0 && x < source.innerWidth && y < source.innerHeight) return;
    if (Math.hypot(x - drag.current.x, y - drag.current.y) < 12) return;
    drag.current = null;
    event.currentTarget.releasePointerCapture(event.pointerId);
    open.current(true);
  }
  return <>
    <div ref={home} className={("floating-dock "+className).trim()} data-dock-home={id} hidden={!active || floating}/>
    {createPortal(<>
      <div className="floating-dock-header" onPointerDown={startDrag} onPointerMove={moveDrag}
        onLostPointerCapture={() => {drag.current=null;}} onPointerUp={() => {drag.current=null;}}>
        <div className="floating-dock-heading">{floating && <img className="brandmark" src="./brand/liquid.png" alt=""/>}{headerTitle ?? title}</div>
        <div className="floating-dock-actions">{actions}
          {window.studio && <button type="button" className="floating-dock-toggle" aria-label={(floating?"Dock back ":"Pop out ")+title}
            title={floating?"Dock back in Studio":"Pop out into a window"} onClick={() => floating ? dockFloating(id) : open.current()}>
            <svg width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
              {floating ? <path d="M3 4h14v12H3zM8 4v12M11 8l-2 2 2 2m-2-2h6"/> : <path d="M10 3h7v7m0-7-8 8M7 5H3v12h12v-4"/>}
            </svg>
          </button>}
        </div>
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="floating-dock-body">{children}</div>
    </>, host)}
  </>;
}
