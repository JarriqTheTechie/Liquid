const prefix="studio.editing-location.v1:";

export function readLocation<T>(project:string):T|undefined {
  try {
    const entry=JSON.parse(localStorage.getItem(prefix+project)??"null");
    return entry?.version===1?entry.view:undefined;
  } catch { return undefined; }
}

export function rememberLocation(project:string,view:unknown) {
  try { localStorage.setItem(prefix+project,JSON.stringify({version:1,view})); }
  catch { /* A full profile still supports editing and saving the project. */ }
}
