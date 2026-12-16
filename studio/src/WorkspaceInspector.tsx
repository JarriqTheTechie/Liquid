import {createContext,useContext,type ReactNode} from "react";
import {createPortal} from "react-dom";

export const InspectorOutlet=createContext<{scope:string;host:HTMLElement|null}>({scope:"",host:null});

/** Keep the same editing controls available inline when the inspector is collapsed. */
export function WorkspaceInspector({scope,children}:{scope:string;children:ReactNode}) {
  const target=useContext(InspectorOutlet);
  return target.host&&target.scope===scope?createPortal(children,target.host):children;
}
