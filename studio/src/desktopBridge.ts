import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import commands from "./desktopCommands.json";

type DesktopCommand = keyof typeof commands;
function callNative(command: DesktopCommand, payload: unknown) {
  return invoke("studio_command", {command,payload});
}

function subscription<T>(name: string, callback: (value: T) => void) {
  let closed = false;
  let remove: UnlistenFn | undefined;
  void listen<T>(name, event => { if (!closed) callback(event.payload); }).then(unlisten => {
    if (closed) unlisten();
    else remove = unlisten;
  }).catch(error => console.warn("Desktop event subscription failed", name, error));
  return () => { closed = true; remove?.(); };
}

if (isTauri()) {
  window.studio = {
    nativeHost: "tauri",
    invoke: (command, payload = {}) => {
      if (!Object.hasOwn(commands,command)) return Promise.reject(Error("Unknown Studio command: "+command));
      return callNative(command as DesktopCommand,payload);
    },
    onStatus: cb => subscription("studio-status", cb),
    onAppearance: cb => subscription("studio-appearance", cb),
    onProjectArtworkChanged: cb => subscription("studio-project-artwork-changed", cb),
    onDockEvent: cb => subscription("studio-dock-event", cb),
    onArtProgress: cb => subscription("studio-art-progress", cb),
    onProposalProgress: cb => subscription("studio-proposal-progress", cb),
  };
}
