import type { SceneName, XY } from "./data";
import type { Combat } from "./combatData";

export type RGB = [number, number, number];
export type Frame = XY & { width: number; height: number };
export type Camera = {mode: "fixed" | "follow"; x?:number; y?:number; width?:number; height?:number; zoom?:number; viewHeight?:number};
export type Shot = SceneName & Frame & {id:string; priority?:number; duration?:number; camera:Camera};
export type Lighting = {ambient?:{color?:RGB; intensity?:number}; lights?:Light[]};
export type Light = SceneName & XY & {id:string; radius:number; color?:RGB; intensity?:number; enabled?:boolean};
export type Weather = {density?:number; speed?:number; slant?:number; opacity?:number; wind?:number};
export type Scenery = {entity:string; parallaxX?:number; parallaxY?:number; sway?:number; swaySpeed?:number; pivotX?:number; pivotY?:number};
export type Condition = {flag?:string; value?:boolean};
export type Interaction = SceneName & XY & Condition & {id:string; label?:string; radius?:number; target?:string; conversation?:string; sequence?:string};
export type RoomPath = "near" | "far";
export type Crossing = SceneName & {id:string; label?:string; near:XY; far:XY; radius?:number; seconds?:number};
export type Depth = {nearLayer?:number; farLayer?:number; crossings:Crossing[]; objects?:Record<string,RoomPath>; tiles?:Record<string,RoomPath>; interactions?:Record<string,RoomPath>};
export type Target = SceneName & Frame & {id:string; health:number; path?:RoomPath; entity?:string};
export type AmmoPickup = SceneName & XY & {id:string; amount:number; radius?:number; path?:RoomPath; entity?:string};
export type RoomShooting = {targets?:Target[]; pickups?:AmmoPickup[]};
export type Weapon = {name?:string; damage:number; range:number; magazine:number; reserve:number; reloadSeconds:number; fireInterval?:number};
export type Shooter = {weapons:Record<string,Weapon>; startingWeapon?:string};
export type StoryRoom = {jump?:boolean; startingCamera?:XY & {height:number}; camera?:Camera & {shots?:Shot[]}; lighting?:Lighting; weather?:Weather; scenery?:Scenery[]; interactions?:Interaction[]; depth?:Depth; shooting?:RoomShooting};
export type Choice = Condition & {id:string; text:string; next?:string|null};
export type StoryNode = {speaker:string; text:string; next?:string|null; choices?:Choice[]};
export type Conversation = {start:string; nodes:Record<string,StoryNode>};
export const newConversation = (speaker="Narrator"):Conversation => ({start:"start",nodes:{start:{speaker,text:"A new line."}}});
export type CueKind = "dialogue" | "battle" | "wait" | "camera" | "light" | "weather" | "gust" | "shake" | "fade" | "move" | "animation" | "sound";
export type Cue = {kind:CueKind; target?:string; x?:number; y?:number; clip?:string; value?:number; seconds?:number};
export type Story = {version:1; rooms:Record<string,StoryRoom>; conversations:Record<string,Conversation>; sequences:Record<string,Cue[]>; combat?:Combat; shooter?:Shooter};
export type StoryPreset = {id:string; name:string; room:string; arrival?:string; flags:Record<string,boolean>; inventory:Record<string,number>};
export type StoryChanges = {before:Story; after:Story; beforePresets:StoryPreset[]; presets:StoryPreset[]};
export type TextField = {node:string; choice?:string};
export type StoryDraft = {revision:string; text:string[]};

export function textAt(conversation:Conversation, field:TextField) {
  const node = conversation.nodes[field.node];
  return field.choice ? node?.choices?.find(choice => choice.id === field.choice)?.text : node?.text;
}
