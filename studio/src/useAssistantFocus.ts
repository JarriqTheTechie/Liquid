import {useEffect,useLayoutEffect,useRef} from "react";

export function useAssistantFocus(open:boolean) {
  const lastEditorControl=useRef<HTMLElement|null>(null);
  const previousOpen=useRef(false);
  useEffect(()=>{
    function remember(event:FocusEvent) {
      if(event.target instanceof HTMLElement && !event.target.closest(".author-back,.adv-draft"))
        lastEditorControl.current=event.target;
    }
    document.addEventListener("focusin",remember);
    return ()=>document.removeEventListener("focusin",remember);
  },[]);
  useLayoutEffect(()=>{
    if(previousOpen.current&&!open){
      const control=lastEditorControl.current;
      if(control?.isConnected && control.getClientRects().length)control.focus({preventScroll:true});
      else document.querySelector<HTMLElement>(".wf-ask,.editor-viewport")?.focus({preventScroll:true});
    }
    previousOpen.current=open;
  },[open]);
}
