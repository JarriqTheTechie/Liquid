const {tab, workflow} = require("./verify_navigation.cjs");
// Exercise Rules authoring through the packaged Studio with a disposable project and profile.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { parseArgs } = require("node:util");
const {launchDesktop, developmentExecutable} = require('./verification/desktop.cjs');

async function main() {
  const { values } = parseArgs({ options: { exe: { type: "string" }, "sheet-only": { type: "boolean" } } });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "studio-rules-editor-"));
  const env = { ...process.env, STUDIO_CODEX: path.join(dir, "offline.exe") };

  const args = ["--user-data-dir=" + path.join(dir, "profile")];
  const app = await launchDesktop({
    executablePath: values.exe ? path.resolve(values.exe) : developmentExecutable(),
    env,
    args,
    timeout: 45000,
  });
  let window;
  try {
    await app.configure(async ({files, window}, dir) => {
      await window.resize(1440, 900);
      files.open = async () => ({ canceled: false, filePaths: [dir] });
    }, dir);
    const page = (window = await app.firstWindow());
    const errors = [];
    page.on("pageerror", (e) => {
      errors.push(e.message);
      console.error("Renderer error", e.message);
    });
    page.setDefaultTimeout(20000);
    const button = (name) => page.getByRole("button", { name, exact: true });
    const field = (name) => page.getByLabel(name, { exact: true });
    const save = async () => {
      await button("Save project").click();
      await page
        .locator(".rules-workspace:visible .save-state")
        .filter({ hasText: /^Saved$/ })
        .waitFor();
    };
    await tab(page, "New").click();
    await button("Create from Depot").click();
    await field("Project name").fill("Depot Rules");
    await button("Choose folder").click();
    await field("Room canvas").waitFor();
    await workflow(page, "Gameplay");
    await button("New rule").click();
    assert(await button("Start from a template").isVisible());
    await field("Find events").fill("pickup.collected");
    await button("Create rule from event").click();
    await field("Rule name").fill("Courier arrival message");

    const flow = page.getByRole("region", { name: "Rule flow", exact: true });
    const stage = clause => flow.locator(`[data-event-row="${clause}"]`);
    const condition = path => flow.locator(`[data-clause="${path}"]`);
    const addCondition = path => condition(path).getByRole("button", { name: "Add condition", exact: true }).last().click();
    const x = async locator => (await locator.boundingBox()).x;
    assert.equal(await x(stage("then")), await x(stage("if")), "An unconditional Then should align with If.");
    await button("Edit conditions").click();
    await addCondition("if");
    await condition("if.conditions.0").getByLabel("Check", { exact: true }).selectOption("any");
    const itemCondition = condition("if.conditions.0.conditions.0");
    await itemCondition.getByLabel("Check", { exact: true }).selectOption("inventory");
    await itemCondition.getByLabel("Inventory item", { exact: true }).fill("keys");
    await itemCondition.getByLabel("Quantity", { exact: true }).fill("3");
    await addCondition("if");
    const [groupX, nestedX, siblingX] = await Promise.all(
      ["if.conditions.0", "if.conditions.0.conditions.0", "if.conditions.1"].map(path => x(condition(path))),
    );
    assert(nestedX > groupX, "Conditions within a group should be further indented.");
    assert.equal(siblingX, groupX, "Conditions after a nested group should dedent to the sibling level.");

    await button("Edit actions").click();
    await button("Add then action").click();
    const thenFields = flow.locator('[data-clause="then.0"]');
    await thenFields.getByLabel("Do", { exact: true }).selectOption("inventory.add");
    assert.equal(await thenFields.getByLabel("Quantity").inputValue(), "1");
    await thenFields.getByLabel("Do", { exact: true }).selectOption("message.show");
    assert.equal(await x(thenFields.getByLabel("Do", { exact: true })),
      await x(thenFields.getByLabel("Message", { exact: true })), "Action fields should align in the same column.");
    await field("Message").fill("Your parcel is ready");
    await button("Undo rule edit").click();
    assert.equal(await field("Message").inputValue(), "Message");
    await button("Redo rule edit").click();
    assert.equal(await field("Message").inputValue(), "Your parcel is ready");
    await page.keyboard.press("Control+k");
    await field("Find a command").fill("Firing policy");
    await field("Find a command").press("Enter");
    await field("Firing policy").waitFor();
    assert(await field("Firing policy").evaluate(el=>document.activeElement===el));
    await field("Firing policy").selectOption("visit");
    await page.keyboard.press("Control+k");
    await field("Find a command").fill("Alternate actions");
    await field("Find a command").press("Enter");
    await button("Add else action").waitFor();
    assert.equal(await stage("else").getAttribute("aria-expanded"), "true", "Finder should expand the Else branch.");
    await button("Add else action").click();
    await flow.locator('[data-clause="else"]').getByLabel("Message").fill("Come back later");
    await button("Edit alternate actions").click();
    const [whenRow, ifRow, thenRow, elseRow] = await Promise.all(
      ["when", "if", "then", "else"].map(clause => stage(clause).boundingBox()),
    );
    assert(whenRow.y < ifRow.y && ifRow.y < thenRow.y && thenRow.y < elseRow.y, "The rows should follow execution order.");
    assert(whenRow.x < ifRow.x, "The trigger should be one level above the rule branches.");
    assert(thenRow.x > ifRow.x, "A conditional Then should indent under If.");
    assert.equal(elseRow.x, ifRow.x, "Else should dedent and align with If.");
    const summaries = await flow.innerText();
    assert.match(summaries, /Your parcel is ready/);
    assert.match(summaries, /Come back later/);
    if (values["sheet-only"]) {
      await page.keyboard.press("Control+k");
      await field("Find a command").fill("Rule scope");
      await field("Find a command").press("Enter");
      await field("Rule scope").selectOption("dispatch");
      const settings = page.locator('details[open][data-task-section="Rule settings"] > summary');
      if (await settings.isVisible()) await settings.click();
    }
    await save();
    const readRules = () => JSON.parse(fs.readFileSync(path.join(dir, "Depot Rules", "rules.json"), "utf8"));
    const authoredRule = readRules().rules.find(rule => rule.name === "Courier arrival message");
    assert(authoredRule, "The rule and its branches should be saved to disk.");
    assert.equal(authoredRule.if.conditions[0].op, "any");
    assert.deepEqual(authoredRule.if.conditions[0].conditions[0], {
      op:"gte",left:{kind:"inventory",key:"keys"},right:{kind:"literal",value:3},
    });
    assert.deepEqual(authoredRule.if.conditions[1], {
      op:"gte",left:{kind:"collected"},right:{kind:"literal",value:1},
    });
    assert.equal(authoredRule.then[0].value, "Your parcel is ready");
    assert.equal(authoredRule.else[0].value, "Come back later");
    if (values["sheet-only"]) {
      const screenshot = process.env.STUDIO_RULE_SHEET_SCREENSHOT;
      if (screenshot) await page.screenshot({ path: screenshot });
      const duplicate = button("Duplicate");
      if (!await duplicate.isVisible()) await page.locator('summary[aria-label="Rule settings"]').click();
      await duplicate.click();
      const otherName = "Parcel pickup reminder";
      await field("Rule name").fill(otherName);
      await save();
      const beforeEdit = readRules().rules;
      const otherRule = beforeEdit.find(rule => rule.name === otherName);
      assert(otherRule && otherRule.id !== authoredRule.id, "The catalog fixture should have two rules for the same event.");
      await tab(page, "Event catalog").click();
      await field("Find events").fill("pickup.collected");
      const existing = page.getByRole("region", { name: "Existing rules", exact: true });
      await existing.getByRole("button", { name: "Edit " + authoredRule.name, exact: true }).click();
      assert.equal(await tab(page, "Event sheet").getAttribute("aria-selected"), "true");
      assert.equal(await field("Rule name").inputValue(), authoredRule.name);
      await button("Edit actions").click();
      const actionValue = thenFields.getByLabel("Message", { exact: true });
      assert.equal(await actionValue.inputValue(), authoredRule.then[0].value);
      const updatedMessage = "Your updated parcel is ready";
      await actionValue.fill(updatedMessage);
      await save();
      const afterEdit = readRules().rules;
      assert.deepEqual(afterEdit.map(rule => rule.id), beforeEdit.map(rule => rule.id),
        "Editing the selected event should preserve all rule IDs and avoid duplication.");
      assert.equal(afterEdit.find(rule => rule.id === authoredRule.id).then[0].value, updatedMessage);
      assert.deepEqual(afterEdit.find(rule => rule.id === otherRule.id), otherRule);
      await workflow(page, "Scene");
      const inspector = page.getByRole("complementary", { name: "Room inspector" });
      const events = inspector.locator('details[data-task-section="Events"]');
      if (await events.getAttribute("open") === null) await events.locator("summary").first().click();
      await field("Scene event").selectOption(authoredRule.id);
      const outline = inspector.getByRole("group", { name: "Event outline", exact: true });
      assert.match(await outline.locator('[data-branch="then"]').innerText(), /Your updated parcel is ready/);
      assert.match(await outline.locator('[data-branch="else"]').innerText(), /Come back later/);
      assert(await x(outline.locator('[data-branch="then"]')) > await x(outline.locator('[data-branch="else"]')),
        "The Inspector should also dedent Else relative to Then.");
      await field("Scene event").selectOption(otherRule.id);
      await button("Edit event").click();
      assert.equal(await field("Rule name").inputValue(), otherName);
      assert.deepEqual(errors, []);
      console.log("Verified event sheet branches and editing an existing rule from the catalog and Scene Inspector.");
      return;
    }
    await tab(page, "Event catalog").click();
    await field("Include unavailable events").check();
    await field("Find events").fill("combat");
    assert((await page.locator(".rule-list button").count()) > 0);
    assert(await button("Create rule from event").isDisabled());
    await tab(page, "Templates").click();
    const templates = page.locator(".rule-list button");
    await templates.first().waitFor();
    await templates.filter({ hasText: "Multi-room objective" }).click();
    await field("Starting room").selectOption("dispatch");
    await field("Destination room").selectOption("sorting");
    await button("Insert template").click();
    await field("Rule name").waitFor();
    await workflow(page, "Playtest");
    await tab(page, "Scenarios").click();
    await button("Run all scenarios").click();
    await page.locator(".rule-results summary.rule-pass").first().waitFor();
    assert.equal(await page.locator(".rule-results summary.rule-fail").count(), 0);
    await save();
    await workflow(page,"Gameplay");
    await tab(page, "Event sheet").click();
    if (!await button("Map and references").isVisible()) {
      await page.locator('summary[aria-label="Rule settings"]').click();
    }
    await button("Map and references").click();
    await field("Referenced object").selectOption("dispatch/to-sorting");
    await button("Open in level").click();
    const sceneInspector = page.getByRole("complementary", { name: "Room inspector" });
    await sceneInspector.getByText("Door destination", { exact: true }).waitFor();
    await workflow(page, "Gameplay");
    await tab(page, "State").click();
    await button("New variable").click();
    await field("Variable name").fill("Courier points");
    await save();
    await tab(page, "Event sheet").click();
    if(await button("Return to rule").isVisible()) await button("Return to rule").click();
    const ruleName = field("Rule name");
    await ruleName.fill("Unsaved rule navigation");
    await workflow(page, "Art");
    await tab(page, "Styles & References").click();
    await page.keyboard.press("Alt+ArrowLeft");
    await tab(page,"Library").and(page.locator('[aria-selected=true]')).waitFor();
    await page.evaluate(() => history.back());
    assert.equal(await ruleName.inputValue(), "Unsaved rule navigation");
    await button("Ask Studio").click();
    await field("Instructions").fill("Keep this draft through back navigation");
    await page.keyboard.press("Escape");
    assert.equal(await ruleName.inputValue(), "Unsaved rule navigation");
    await button("Ask Studio").click();
    assert.equal(await field("Instructions").inputValue(), "Keep this draft through back navigation");
    await button("Close authoring").click();
    await page.getByRole("navigation",{name:"Studio workspaces"}).getByRole("button",{name:"Room",exact:true}).click();
    assert.equal(await sceneInspector.getByLabel("Selected object").inputValue(), "to-sorting");
    await page.keyboard.press("Control+k");
    await page.getByRole("combobox",{name:"Find a command"}).fill("Walk speed");
    await page.keyboard.press("Enter");
    const speed = field("Walk speed (px/s)");
    await speed.waitFor();
    assert(await speed.evaluate(el=>document.activeElement===el));
    await button("Back to Room").click();
    assert.equal(await field("Selected object").inputValue(), "to-sorting");
    if(!await field("x").isVisible()) await sceneInspector.locator('summary[aria-label="Placement"]').click();
    const coordinate = await field("x").inputValue();
    await field("x").fill(String(Number(coordinate) + 1));
    await page.getByTitle("Project browser").click();
    await button("Back to Room").click();
    assert.equal(await field("Selected object").inputValue(), "to-sorting");
    assert.equal(await field("x").inputValue(), String(Number(coordinate) + 1));
    await workflow(page, "Gameplay");
    await tab(page,"Rules","Gameplay purposes").click();
    await ruleName.waitFor();
    await save();
    const book = readRules();
    const levelFile = JSON.parse(
      fs.readFileSync(path.join(dir, "Depot Rules", "levels", "dispatch.json"), "utf8"),
    );
    assert.equal(levelFile.objects.find((o) => o.id === "to-sorting").x, Number(coordinate) + 1);
    assert(book.rules.some((r) => r.then?.some((a) => a.value === "Your parcel is ready")));
    const authored=book.rules.find(r=>r.then?.some(a=>a.value==="Your parcel is ready"));
    assert.equal(authored.policy,"visit");
    assert.equal(authored.else[0].value,"Come back later");
    assert(book.rules.some((r) => r.name === "Unsaved rule navigation"));
    assert.equal(
      JSON.parse(fs.readFileSync(path.join(dir, "Depot Rules", "game.json"), "utf8")).rules,
      "rules.json",
    );
    assert(book.variables.some((v) => v.name === "Courier points"));
    assert.deepEqual(errors, []);
    console.log(
      "Passed desktop rule authoring, local history, catalog filtering, template binding, scenarios, map navigation, variable editing, save, Back control, browser navigation, Alt+Left and modal Escape with drafts.",
    );
  } catch (e) {
    if (window && !window.isClosed()) console.error((await window.locator("body").innerText()).slice(-3200));
    throw e;
  } finally {
    await app.close();
    fs.rmSync(dir, { force: true, recursive: true, maxRetries: 3 });
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
