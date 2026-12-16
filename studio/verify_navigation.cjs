// Shared desktop navigation for the full-width and compact Studio window.
const tab = (page, name, group) => (group ? page.getByRole("tablist", {name:group, exact:true}) : page)
  .getByRole("tab", {name, exact:true});

async function showSidebar(page) {
  const toggle=page.getByRole("button",{name:"Project sidebar",exact:true});
  await toggle.waitFor();
  if (await toggle.getAttribute("aria-expanded")==="false") await toggle.click();
}
async function workflow(page, name) {
  const nav = page.getByRole("navigation", {name:"Studio workspaces"});
  await showSidebar(page);
  await nav.getByRole("button", {name:["Build","Scene"].includes(name) ? "Room" : name, exact:true}).click();
  if (name === "Build") await page.getByRole("group", {name:"Room editing",exact:true})
    .getByRole("button", {name:"Rooms",exact:true}).click();
}
async function sidebarTab(page,name) {
  const tabs=page.getByRole("tablist", {name:"Project contents",exact:true});
  await showSidebar(page);
  await tabs.getByRole("tab", {name,exact:true}).click();
}
async function projectAction(page, name) {
  await page.getByRole("button", {name:"Project",exact:true}).click();
  await page.getByRole("menuitem", {name,exact:true}).click();
}
async function settings(page, purpose) {
  await page.getByRole("button", {name:"Project Settings",exact:true}).click();
  await tab(page,purpose,"Settings categories").click();
}
async function animationAsset(page, actor) {
  await workflow(page,"Animation");
  await tab(page,"Clips & Poses","Animation purposes").click();
  const picker=page.getByRole("combobox",{name:"Actor",exact:true});
  await picker.selectOption(typeof actor==="number" ? String(actor) : {label:actor});
}
async function dragBy(page,handle,dx,dy) {
  await handle.scrollIntoViewIfNeeded();
  const box=await handle.boundingBox(),x=box.x+box.width/2,y=box.y+box.height/2;
  await page.mouse.move(x,y);await page.mouse.down();
  await page.mouse.move(x+dx,y+dy,{steps:4});await page.mouse.up();
}
module.exports = {tab, workflow, projectAction, settings, animationAsset, dragBy, sidebarTab};
