import {object,optional,records,sectionTitle,str,type AdventureTab,type Location,type RecordData} from "./adventureData";
import type {Workflow} from "./WorkflowShell";

export const gameplayGroups:Record<string,string[]>={
  Story:["missions","stages","contacts","endings"],
  Economy:["holdings","items","vehicles"],
  Encounters:["encounters"],
  Rules:["rules"],
  Settings:["settings","presentation","projectInputs"],
};
export const animationSections = {
  "Clips & Poses":["Poses & clips"], Controller:["Transitions","States & inputs"], Preview:["Preview"],
};
export const playtestSections=["Run","Scenarios","Live Trace","Issues"];
export function adventureWorkflow(tab:AdventureTab):Workflow{
  return tab==="World"||tab==="Screens"?"Build":tab==="Campaign"?"Gameplay":tab==="Playtests"?"Playtest":tab;
}
export function workspaceLabel(tab:AdventureTab){
  const workflow=adventureWorkflow(tab);
  return workflow==="Build"?"World":workflow;
}
export function gameplayCollections(data:RecordData):Record<string,string[]> {
  const groups=Object.fromEntries(Object.entries(gameplayGroups).map(([purpose,keys])=>[purpose,keys.filter(k=>k in data || k==="projectInputs" || k==="presentation")]));
  const known=new Set(["prefabs","routes","instances","districts","screens",...Object.values(gameplayGroups).flat()]);
  const extra=Object.keys(data).filter(k=>!known.has(k)&&(object(data[k])||Array.isArray(data[k])&&data[k].every(object)));
  groups.Settings.push(...extra);
  return groups;
}
export function workflowPurpose(tab:AdventureTab,section:string):string{
  if(tab==="World"||tab==="Screens")return tab;
  if(tab==="Campaign")return Object.entries(gameplayGroups).find(([,keys])=>keys.includes(section))?.[0]||"Settings";
  if(tab==="Animation")return Object.entries(animationSections).find(([,keys])=>keys.includes(section))?.[0]||"Clips & Poses";
  return section;
}
export function initialDestination(data:RecordData,tab:AdventureTab,section:string):Location{
  return {tab,section,id:str(records(data,section)[0]?.id)};
}

type Groups=Record<string,string[]>;
const groups:Record<string,Groups>={
  districts:{Area:["name","x","y","width","height","color"],Streets:["streets"]},
  instances:{Placement:["name","prefab","x","y"],Overrides:["overrides"]},
  prefabs:{Overview:["name","kind","width","height","layer","angle"],Appearance:["art","sourceRegion","interior","interiorArt","interiorActor"],
    Interaction:["solid","waterOverpass","items","vehicle","contact","openHour","closeHour","closeAtInvestigation","price","owned"]},
  routes:{Movement:["name","kind","speed","vehicle","art","count"],Path:["points"],Schedule:["openHour","closeHour"]},
  missions:{Overview:["name","kind","objective","source","target","description"],Requirements:["stage","requires","relationship","minRelationship","requiresChoice","requiresHolding"],
    Outcomes:["reward","advanceStage","boss","acceptText","completeText"]},
  contacts:{Character:["name","role","instance"],Dialogue:["dialogue","choices"],Schedule:["schedule"]},
  stages:{Story:["name","description"]},
  endings:{Epilogue:["name","text","variations"],Conditions:["trigger","minWealth","maxWealth","minStage","minSettled","requiresChoice","priority"]},
  holdings:{Release:["name","value","seconds","stage"]},
  items:{Purchase:["name","kind","price","power"]},
  vehicles:{Vehicle:["name","price","capacity","water","art","width","height"],Driving:["speed","acceleration","handling","durability"]},
  encounters:{Encounter:["name","kind","art","duration","damage","target"],Conditions:["districts","minStage","minBounty","count","bountyCost"]},
  rules:{Rule:["name","event","message","enabled"],"Firing policy and scope":["once","source"]},
  settings:{Starting:["startCash","startX","startY","openingText","openingHour","daySeconds","saveId"],
    Threats:["encounterInterval","investigationPerMinute","bountyPerMinute","interactionRadius"],Escape:["escapeMission","escapeFare","comfortable","millionaire"]},
  presentation:{Camera:["cameraHeight","startingCamera"],Characters:["rig","controller","pursuer","outfitArt"],Interface:["font"],Audio:["music","audio"]},
  screens:{Layout:["name","kind","layout","x","y","width","height","visible"],Appearance:["accent","background"],Bindings:["fields"]},
};
export function propertyGroups(section:string,row:RecordData):Groups{
  const schema=groups[section]||{}, known=new Set(Object.values(schema).flat());
  const available=new Set([...Object.keys(row),...(optional[section]||[])]);
  if(section==="instances"&&"prefab" in row)available.add("overrides");
  const result:Groups={};
  for(const [name,fields] of Object.entries(schema)){
    const relevant=fields.filter(f=>available.has(f));
    if(relevant.length)result[name]=relevant;
  }
  const rest=[...available].filter(k=>k!=="id"&&!known.has(k));
  if(rest.length)result[Object.keys(schema).length?"More properties":"Properties"]=rest;
  return result;
}
export function fieldPurpose(section:string,row:RecordData,key:string):string {
  return Object.entries(propertyGroups(section,row)).find(([,fields])=>fields.includes(key))?.[0]||"Properties";
}
export function locationLabel(location:Location){
  const area=workflowPurpose(location.tab,location.section);
  return [workspaceLabel(location.tab),area,
    location.tab==="World"||location.tab==="Campaign"?sectionTitle(location.section):"",location.fieldGroup].filter(Boolean).join(" / ");
}
