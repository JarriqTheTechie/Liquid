# Liquid

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="studio/public/brand/liquid-on-dark.webp">
  <img src="studio/public/brand/liquid-on-light.webp" alt="Liquid" width="210">
</picture>

Liquid includes a Windows game editor in `studio/` and a 2D and 3D engine in `engine/`. Python runs the game loop and calls native libraries through `ctypes`. The editable Nassau game in `proj/` owns its rules, scenes and assets and uses the same engine as exported games.

Open the [Windows launcher](dist/Liquid-Windows-x64/Launch.cmd) or extract the [portable ZIP](dist/Liquid-Windows-x64.zip) and run `Launch.cmd`.

Use the [engine checklist](engine/CHECKLIST.md) to track progress. Standalone samples verify the public API as the engine grows. The engine workshop exercises 3D transforms, fixed-step updates, scene switching, native collision queries, lighting, audio and screen-space text.

## Start a project

**Engine design goal.** Keep new code type-safe and the public API approachable for beginners and flexible for experienced developers. Use named parameters, sensible defaults, and runnable examples. Build shortcuts on the same typed meshes, transforms, and cameras that projects can compose directly. Check each addition with strict mypy and exercise its public entry point.

After the [one-time runtime setup](#run-the-window-demo), a project's entire `main.py` for a basic window can be two lines.

```python
import engine
engine.run()
```

This opens a resizable 960 × 540 window, draws each frame, and returns when the window closes. To name it, pass `title="My Game"`. For a sibling folder named `my_game/`, launch from the repository root with `py -3.12 -m my_game.main`.

From an environment with the development wheel installed, `python -m engine new my_game` creates this two-line script and a `project.toml`. Run `python my_game/main.py` to open the window. Rerunning the creation command preserves your edits.

Keep this two-line startup working as the engine grows. Give new features defaults, make game-specific configuration optional, and keep SDL, GPU setup, the event loop, and resource cleanup inside the engine.

The engine provides rendering, transforms, collision queries, input, and asset loading. Runnable samples import those capabilities from `engine/`. Keep each sample's gameplay rules, scene format, artwork, and input bindings together under `engine/example/`. For example, the room decides how close a player must be to open a door and where its signs go. The engine rotates the attached meshes and checks the collider. Future game-specific code belongs in `proj/`.

### Build a 2D game

**Bellhop on the Breeze** is a two-level platformer built on the 2D runtime. Collect eight chimes on the rooftops, then climb the clocktower's one-way platforms for six more. Flags mark respawn points. The campaign order, movement settings, tilemaps, animation clips and gameplay placements are editable project data. [Platformer source](engine/example/bellhop/main.py)

```powershell
.\.venv\Scripts\python.exe -m engine.example.bellhop.main
```

Move with the arrows or A/D and jump with Space. Tap for a short hop or hold for a higher arc. Land on the clockwork beetle to bounce. R restarts the delivery and Escape closes the game. On a controller, use the left stick or D-pad, the south face button to jump, and Start to restart.

**Parcel Depot** is a top-down collection game with two linked rooms. Move with WASD, the arrow keys, the D-pad or the left stick. Overlap a marked door and press E or the west face button to enter. Collected parcels stay collected on return trips. Run `python -m engine.example.depot.main` from the repository root. [Top-down starter](engine/example/depot/main.py)

**The Last Crossing** is the Side-view Adventure starter. Walk a rainy ferry platform, visit the waiting room, and decide who will see the terminal's last departure. Move with A/D, the arrow keys, or the left stick. Jump outdoors with Space or the south face button. Interact with E or the west face button. Use Up and Down to select a dialogue choice and Enter or the south face button to advance. Run `python -m engine.example.sideview.main` from the repository root, or create a **Side-view Adventure** project in Studio. [Side-view starter](engine/example/sideview/main.py)

Open **Scene** and use **Scene settings** in the Inspector to set the room camera, place lights and interactions, and tune rain, wind, and scenery motion. Under **Gameplay**, use **Conversations** to edit and preview a branch, and **Sequences** to order camera, actor, audio, lighting, and weather cues. Select dialogue lines or choice labels and choose **Draft selected text** to review a revision from the local signed-in Codex client. In **Playtest → Run**, use a story preset to start at a specific arrival with chosen flags and inventory.

Challenge Ivo on the ferry platform to try **Last Watch Spar**, a short fight with two levels of catwalks. Press J to strike, K to throw, L to use a special, hold Shift to guard, and press Q to evade. On a controller, use the west, north, and east face buttons for the attacks, the left shoulder to guard, and the right shoulder to evade. Winning reveals the crew log and changes Ivo's dialogue. Defeat returns you to the platform for a rematch.

Open **Gameplay → Combat** to author a fighter's moves, animation clips, hitboxes, and attack timings. Under **Encounters**, choose an arena room, an AI rival, arrivals for both fighters, and the story flags to set on victory or defeat. Use **Playtest fight** to try the encounter directly. Add a **Start fight** cue in **Sequences** to run it in the adventure, and use the **Battle won** or **Battle lost** events in Rules to author the aftermath. The engine's [2D combat API](engine/combat2d.py) also supports Python projects directly.

### Edit and export a 2D game in Liquid

Extract the Windows x64 Studio ZIP and open **Launch.cmd**. On first launch, choose **Create a platformer** to start with a playable Bellhop game. Choose a game style, art style and camera framing, name the project, and select its parent folder. Use **Open project** for an existing game or select one of your recent games or examples. **New** opens the starter catalog and **Create from idea**. Room-based games open on the room canvas and continuous-world games open on the world map. Reopening a game restores your editing location. The project sidebar provides **Room** or **World**, **Art**, **Animation**, **Gameplay**, and **Playtest**. The top bar keeps **Play**, **Find command** and **Ask Studio** within reach.

Under **New**, choose a blank project or a playable example for your starter. A blank project opens with one playable room, arena, or district. Use **Start with** in the creation dialog to change your choice before selecting a folder.

**Signal Yard** is the Platform Fighter example. Use **Gameplay → Combat** to edit fighters, launch and combo links, encounters, and match presets. From **Playtest**, run a solo match against the AI, a local 1v1 match, or training with a standing, guarding, or jumping dummy. Local 1v1 supports keyboard plus a gamepad or two gamepads. The game shows controls and pauses if a claimed gamepad disconnects.

Select **Grounded** in **Fighter rules** to start on a flat stage. The **Kiln Duel** example adds dashes, crouching, high and low defense, throws, and round wins. Tess uses a full set of drawn combat clips. Bram uses prototype poses. Under **Gameplay → Combat**, use the move timeline to place the artwork, contact boxes, and impact effects on simulation ticks. In training, pause to advance one tick at a time and inspect active frames.

The six starter types show keyboard or gamepad glyphs for the active input. Xbox-style layouts use colored A, B, X, and Y rings and white symbols for the other controls. Local versus shows controls for each assigned player. In an engine game, create `ControlPrompt` entries from your game's bindings and pass them to `PromptRow.show()` to reuse the built-in artwork in playtests and exports. [Shared prompt API](engine/control_prompts.py) · [Kiln Duel art studies](studio/design/grounded-fighter)

Open **Controllers** in Studio to see connected devices, test buttons and sticks, choose a prompt layout and assign local players. These Studio engine settings apply when you next choose **Play game**. Windows exports include the shared SVG art and use automatic controller detection. Python games can supply engine defaults through `Controls(controller_settings=...)`. [Engine controller settings](engine/controller_settings.py)

**The Harbor Trial** is the Side-view Action Adventure example. Speak to Ivo on the pier, win a practice bout, and report to Mara in the signal house. The encounter result feeds the story and opens the door through a Rule. **Beacon Route**, the Continuous Top-down Adventure example, demonstrates a contact, a destination across connected districts, and a return objective.

Choose **Appearance** in the project browser or the editor’s **Project** menu. **System** follows Windows, and **Light** and **Dark** stay selected across projects and restarts.

Each project row shows its cover or its initials. Click the row or press Enter to open it. To give a game a custom cover, save a PNG named `cover.png` beside its `game.json`. Studio accepts covers up to 32 MiB and 40 megapixels.

Select an item on the canvas or in **Hierarchy** to edit it in the **Inspector**. Use **Files** to select artwork, open its source, or place it in the scene. Select a tile layer to paint it, or use **Add** to place an object or world prefab. Open an actor’s animation from the inspector and use **Back** to return to its selection and camera position. Use **Project sidebar** and **Toggle inspector** to make room for the canvas. Detached panels share edits and history with the main window.

Advanced controls sit beside the task that uses them. Studio remembers expanded sections for that kind of project on your computer. **Find** or **Ctrl+K** opens a field directly. For example, search for **Release duration** to open a holding in Liquid, or **Artwork format** to open an asset’s output settings.

Under **Playtest → Run**, use **Run checks** to check your current edits. Open a reported failure to inspect its source when available. For room-based games you can choose the current room, another room, or the whole game as the Play target. Open the menu beside the project name to export a Windows game with its runtime and `Launch.cmd`. Editing, play and export work offline.

Studio uses the standard Windows title bar and borders. Drag the title bar to move Studio, drag an edge to resize it, or use the caption buttons to minimize, maximize, restore, and close the window. **Back** shows the destination and restores the previous room, selection or tool. Alt+Left and the mouse Back button follow the same history. Escape closes the active dialog.

For an AI-assisted start, choose **New → Create from idea**, select a starter and art profile, and describe the game. For example, ask for a moonbase courier game with an airlock, a sample vault and a return trip. Review both room layouts, revise the draft or create the project. The game runs immediately with starter art. Open **Art → Batch Art Queue** to generate requested PNGs, review drafts and adopt the ones you want to ship. Generation uses the local signed-in Codex installation.

Inside an existing project, **Ask Studio** includes the current selection when you request a room, tiles, objects, doors, movement presets or animation clips. Preview the proposed edits before applying them. A linked edit to several rooms takes one Undo. If a room changes while a proposal is pending, Studio asks you to review the updated draft.

Open **Gameplay → Rules** in a room-based project and choose **New rule**. Choose the event that starts your rule or use a template, then edit **When**, **If** and **Then**. The **Event catalog** supports search by event, everyday wording or system. An entry shows who publishes it, when it fires, the event fields and an example that should leave the rule idle. Availability follows the starter, persistence mode and game providers. For example, Bellhop produces jump events, and a game with a combat provider can publish damage events.

In **Templates**, choose **Collectible gate**, bind the three distinct pickups in the starting room, select its outgoing door and write the locked-door hint. The resulting event sheet, initial door state and test scenario are editable. In **Playtest → Scenarios**, run the example, then try collecting the same pickup three times. A rule uses qualified object IDs such as `dispatch/parcel-1`, so a pickup in the other room can share its local ID. **Playtest → Live Trace → Rules** lets you stop at a rule, inspect its conditions and actions, and step the native simulation. **Draft rule** can propose rules and scenarios from the same catalog. Review the proposed changes and their test outcomes before applying them.

The **Moonbase Courier Rules** project contains a three-sample vault and a maintenance switch that briefly disables a vent. **Bellhop Rules** uses the same gate template for the tower door. In either project, open **Rules** to inspect the logic or run the standalone game's `Launch.cmd` to play. Editable projects keep scenarios, image references and revision history under `.studio/`. Windows games include the runtime rule sheet and its referenced game assets.

**Lumenwake** is the ink-and-watercolor showcase. Collect lumen seeds in the Tide Intake, learn Air Bloom in the Hanging Arboretum, and restore the Lens Crown. Open **Lumenwake** under **Example projects** in the Windows release, or use **Open project** if you moved its folder. Select the keeper in **Clips** to scrub its eight-pose walk. In the Lens Crown, open **Rigs** to inspect the moving iris blades. **Bellhop** demonstrates the same tools with pixel art. Play Lumenwake from the checkout with `python -m engine.example.lumenwake.main`. [Game and controls](engine/example/lumenwake/README.md)

**Lumenwake: Orbital Deco** plays the same three-room campaign with editable SVG scenery, tiles and articulated characters. Open it from **Example projects** in the same Studio, or play its standalone Windows build with `dist/Lumenwake-Orbital-Deco-Windows-x64/Launch.cmd`. It has its own save slot. In **Art → Adjust**, open `art/keeper-hood.svg` to change its paths, fills or transforms. In **Animation → Clips & Poses → Rigs**, select the keeper and scrub its walk or Air Bloom animation. [Vector edition and controls](engine/example/lumenwake_orbital/README.md)

For a custom game, declare typed events and actions in `rules.json`, construct `RuleRuntime(sheet, rooms, starter=...)`, and call `runtime.emit(event_id, room=room_id, source=object_id, data=fields)` after the gameplay change commits. Register declared custom actions with `runtime.register_action(hook_id, handler)`. Optional genre events require a producer in the game and its capability in the sheet. A scenario using a custom action supplies a test double. New projects use session state by default. Choose checkpoint persistence to save the rule state with the game, including collected IDs, timers and once-per-run rules. Studio playtests use isolated save slots. The two shipped starters show how to connect this to the game loop. [Rule evaluator](engine/rules.py) · [Starter integration](engine/rule_play.py)

Open **Animation → Controller** in either Lumenwake edition and select the courier. Both editions bind the same controller design to their own artwork. In **Transitions**, choose `land-walking` and toggle **Wait for clip to finish**. With this turned off, a moving keeper resumes walking on the next grounded tick. **Preview** lets you try input values, **Playtest → Live Trace → Animation** shows the transition taken in a running game, and **AI draft** proposes edits for review. Save the change and use **Apply to another project…** to apply it to the other edition’s editable project. Each project keeps its own controller for offline play and export.

For a custom actor, attach a controller JSON asset to its sprite or rig. After updating movement on each fixed tick, call `actor.animation_controller.step(inputs, events)` with the signals declared in that asset. Numeric and boolean inputs retain their latest values. Event pulses last for one tick. The first matching transition selects the clip, and the scene advances its playback. [Controller runtime](engine/animation2d.py) · [Seedkeeper controller](engine/example/lumenwake/controllers/seedkeeper.json)

Choose **Pixel Art**, **Hand Painted** or **Vector** in project settings. The profile supplies the project's default sampling and artwork workflow. Individual sprite and tile layers can mix PNG and SVG assets. The native renderer tessellates SVG paths for the current zoom, and each tile has an artwork source rectangle and a size in world units. **Clips** accepts sprite sheets and ordered frames with adjustable durations, pivots and onion skinning. **Rigs** animates layered cutouts with parented bones and a pose timeline. Save with Ctrl+S.

In **Project Settings → Movement**, open **Manage presets** to duplicate **Bellhop**. Change the jump speed, choose **Use preset**, and play the room to try it. **Fine movement settings** includes braking, short-hop release speed, and the timing windows for early and late jump presses. Under **Manage presets**, export a preset as JSON and import it into another project to reuse the same controls. The clocktower's left-hand lift is a one-way moving platform. Choose **Lift** in **Room → Add** to place another and edit its travel and speed.

In Python, construct `PlatformerController2D(world, collider, settings=PlatformerSettings2D(jump=420))` and call `step(seconds, horizontal=axis, jump_pressed=pressed, jump_held=held)` once per fixed tick. Its result reports travel, velocity, floor, wall, ceiling and the supporting collider. For custom movement, pass your own velocity to `CharacterController2D.move(velocity, seconds)`. Register a translating platform with `world.track_platform(collider)`, then advance its transform before stepping the rider. This also lets a rising platform catch an airborne character between ticks. [Bellhop's controller and lift](engine/example/bellhop/game.py)

In **Art → Create & Revise**, choose **New artwork** and give it a name, or choose **Edit existing**. Describe the change and attach any reference images. Generate a PNG or editable SVG draft with your signed-in local Codex installation. You can continue editing while generation runs and use **Review draft** to return when it finishes. Review the preview and choose whether to use the draft in the game. Use **Adjust** to crop a sprite or edit SVG layers, **Styles & References** for the project's art direction, and **History** to compare or restore revisions. Studio keeps drafts and pinned style references under `.studio/` outside the exported game.

The Art viewer fits each image when you open it. Drag to pan and use **−** or **+** to zoom. Click the zoom percentage for **100%**, **Center** to keep your zoom and recenter, or **Frame** to fit the whole image again. Each revision comparison pane has its own controls.

Use **Add reference images…** in Art or Art requests to attach PNG, JPEG or WebP files from your computer. You can also select existing project artwork. Review the thumbnails and remove individual images before generating or revising a draft. Art shows the current stage and elapsed time. When the image provider supplies a numeric percentage, Studio displays it. Batch requests also show how many items have finished.

For top-down movement, tune speed, acceleration and braking in **Project Settings → Movement**. In Python, create `TopDownController2D(world, collider, settings=TopDownSettings2D(speed=140))` and pass a two-axis `Vec2` to `step(seconds, direction=axis)` on each fixed tick. Diagonals respect the speed limit and partial stick deflection produces slower movement. To connect rooms in either starter, place an arrival in the destination and set a door's destination room and arrival in the object inspector.

The portable Studio uses the system Microsoft Edge WebView2 Runtime and bundles its Python engine. To build it from source, use Windows x64 with Rust and Cargo, the MSVC C++ build tools and Windows SDK, Node.js 22.12 or later, and the repository's Python environment with the native engine libraries. The first package downloads the pinned embeddable Python runtime. Subsequent builds reuse its verified archive.

```powershell
cd studio
npm ci
..\.venv\Scripts\python.exe package_studio.py
```

The build stages a portable folder and ZIP under `studio/.pack/`. Use `--output <new-folder>` to choose the candidate folder. From `studio/`, run `node verify_tauri.cjs --folder "<candidate-folder>"` to exercise editing, restart, playtesting and offline export. After the packaged acceptance checks pass, `python package_studio.py --promote "<candidate-folder>"` publishes the folder and ZIP together under `dist/` and retains the previous build under `.pack/`. To exercise image generation with your signed-in account, run `node verify_art.cjs --real --exe "<path-to-Liquid.exe>"`. This submits an original image request and a revision, then checks adoption and restoration in a temporary project.

Run `node verify_depot.cjs` to exercise the top-down workflow with the provider offline. Add `--real` to create a two-room game and preview, apply and undo an in-project request through the packaged editor using your signed-in account.

Run `node verify_rules.cjs` to bind and test a gate and step a live native breakpoint. Add `--real` to generate rules and scenarios and explain a trace with your signed-in account. From the repository root, run `python studio/package_rule_examples.py --output <new-folder>` to rebuild both editable projects and their Windows exports from the original Moonbase project and the current Bellhop starter.

Launch the scrolling depot from the repository root.

```powershell
.\.venv\Scripts\python.exe -m engine.example.scrolling_room.main
```

Use the arrows to walk around the crates. Follow the aisle to the right and click the striped door to enter the next room. The camera follows the player while the instructions stay pinned to the window. The workshop is also an exportable project. [Workshop code](engine/example/scrolling_room/main.py) · [Authored room](engine/example/scrolling_room/room.json)

For a new project, put `player.png` in its assets directory. This example pans the camera, moves the player with the arrow keys, and stops movement at an invisible wall.

```python
import engine
from engine.input import Controls, Key

controls = Controls()
world = engine.CollisionWorld2D()
scene = engine.Scene(collision2d=world)
pose = engine.Transform2D(position=engine.Vec2(80, 80))
player = scene.add(engine.Sprite("player.png", transform=pose), name="player")
body = scene.add_collider(player, engine.Circle2D(radius=10))
wall = scene.add(engine.Transform2D(position=engine.Vec2(400, 80)), name="wall")
scene.add_collider(wall, engine.Box2D(width=16, height=160))

def update(seconds: float) -> None:
    direction = int(controls.held(Key.RIGHT)) - int(controls.held(Key.LEFT))
    world.move_and_slide(body, engine.Vec2(direction * 160 * seconds, 0))
    scene.camera2d.position = engine.Vec2(max(0, pose.position.x - 160), 0)

engine.run(scene=scene, controls=controls, on_update=update)
```

- Coordinates use logical pixels. Positive X points right, positive Y points down, and positive rotation is clockwise. The camera position is the world point at the top left. At zoom 1, a sprite defaults to the source image or atlas region's dimensions.
- Change `sprite.region` to select an atlas frame, `sprite.pivot` to set its normalized origin, and `sprite.layer` to control draw order. Higher layers draw later. Equal layers follow insertion order. HUD elements draw over the world.
- For picking, pass a logical window pointer to `scene.camera2d.screen_to_world(pointer, scene.viewport)`, then call `world.point(point)`. Each matching collider carries its owning entity. Raycasts and sweeps also return contact distance and normal.
- Box and circle colliders share the placement transform, including its parents. Boxes support rotation. Circles require uniform world scale. Set `sensor=True` for triggers and use layer and mask bitsets to filter contacts. Read `world.events` in an update for transitions from the previous completed tick. Attaching a collision world enables fixed-step simulation.
- Save file-backed sprites, shared transforms, the camera and colliders with `save_scene()`. Format 14 adds tile layers and named sprite clips to the existing `world2d` section. The scene validator and Windows exporter discover their textures. Edit a tile with `TileLayer.set_cell()` to update its collision and the affected render chunk.

### Give a project its own update and assets

Put `crate.glb` and `crate.png` in an `assets/` directory beside your script. This project displays a rotating crate.

```python
from pathlib import Path

import engine
from engine.geometry import Position, Transform

pose = Transform(position=Position(z=4))
crate = engine.Model("crate.glb", texture="crate.png", transform=pose)

def update(seconds: float) -> None:
    pose.rotation_y_degrees += 45 * seconds

engine.run(objects=[crate], on_update=update, asset_dir=Path(__file__).with_name("assets"))
```

By default, `update` receives elapsed seconds once per drawable frame, after input polling and before rendering. To read input in the callback, create a `Keyboard` or `Controls` and pass it as `controls=` to `run()`. Updates also work in an empty window. After a pause, elapsed time includes the gap since the last update.

Call `engine.request_quit()` from an update to close the window from Python. The engine finishes the current frame, skips any remaining fixed steps, releases the window and its resources, and returns to the caller. You can then call `engine.run()` again in the same process. Closing the window through the operating system also returns control to the caller.

`objects` accepts file-backed `engine.Model` instances and in-memory `SceneObject` instances in draw order. Model and texture filenames are relative to `asset_dir`, which defaults to `assets` under the working directory. Anchoring it to `__file__` as above makes a project independent of its launch directory. Each run loads a shared file once, and each instance can have its own transform. Pass `camera=` to supply a project camera.

Run `py -3.12 -m engine.example.cargo` from the checkout after building the native collision library. Move the crate into either bumper with the left and right arrows or a controller's left stick. To launch from another directory, make the checkout available on `PYTHONPATH` so Python can import the engine. The [cargo project](engine/example/cargo/__main__.py) includes its own model and texture and can also run as a separate script.

## Engine workshop

After installing SDL and rebuilding the C library, launch the workshop from the repository root.

```powershell
.\.venv\Scripts\python.exe -m engine.native.build
.\.venv\Scripts\python.exe -m engine.example.workshop
```

The arrows tilt and turn the camera. Press **E** to select the mesh under the cursor and hear a tone. **Space** sweeps a block toward a thin barrier. **R** switches scenes in the same window. The colored meshes share geometry. One receives directional lighting and the other uses an unlit material. [Workshop source](engine/example/workshop.py)

For a scene you can edit during play, start with a mesh and a label.

```python
import engine
from engine.geometry import MeshData, Position, Scale, Transform
from engine.scene import SceneObject

pose = Transform(position=Position(z=4), scale=Scale(x=1.5))
block = SceneObject(mesh=MeshData.cube(), position=Position(), transform=pose,
                    material=engine.Material(lit=True))
scene = engine.Scene([block, engine.Text("Workshop", inset_x=12, inset_y=12)])

def update(seconds: float) -> None:
    pose.rotation_y_degrees += 30 * seconds

engine.run(scene=scene, on_update=update, fixed_step=engine.FixedStep(hz=64))
```

- **Transforms.** Set `pitch_degrees`, `rotation_y_degrees` (yaw) and `roll_degrees` on a camera or transform. Positive pitch looks up. Points are scaled, rolled, pitched, turned about Y, then translated. A mesh's parent transform applies after its local placement. Pass a camera as the parent to keep an attachment in camera space.
- **Simulation.** With `FixedStep`, each call receives exactly `1 / hz` seconds. The default allows eight catch-up steps. A press or accumulated mouse delta waits for a simulation step and is consumed after that step. Held keys and sticks are available to all steps. Omitting `fixed_step` gives one update per drawable frame.
- **Scene lifetime.** Call `scene.add(obj)`, `scene.remove(obj)`, or `scene.replace(objects)` in the update. To keep two editable scenes, pass `engine.SceneManager(first_scene)` as `scene=` and call `manager.switch_to(second_scene)`. The renderer commits the active contents before drawing and releases GPU resources after their last active user.
- **Queries.** Use `world.raycast(Ray(origin=camera.position, direction=camera.forward()))` to select the nearest wall or collider. Use `world.sweep(bounds, at=start, displacement=movement)` for continuous box movement. A hit reports distance in meters, a world-space surface normal and the ray or moving box center at contact. Starting inside gives distance zero. A clear path returns `None`. Import `Ray` from `engine.raycast`.
- **Lighting.** Use `engine.Material(lit=True)` on a mesh or file-backed model and pass `light=engine.DirectionalLight(...)` to set the direction toward the light and its ambient floor. Meshes without authored normals derive them from triangle winding. The default material is unlit.
- **Sound and text.** Pass `audio=engine.Audio()` and keep the instance to call `audio.play("sound.wav")` or `audio.stop()` during an update. Filenames resolve under `asset_dir`. Each named channel plays one sound at a time. Text supports one line of printable ASCII, an anchor, pixel insets, integer scale and color. It draws over the scene in drawable pixels. [SDL bitmap text](https://wiki.libsdl.org/SDL3/SDL_RenderDebugText) and [SDL playback devices](https://wiki.libsdl.org/SDL3/SDL_OpenAudioDevice)

### Screen graphics, input, and audio

Use the same anchored overlay for game readouts and generated maps. Regions are measured in **source texture pixels** from the top left. Layout sizes and offsets use drawable pixels, or design pixels when a reference height is set. Change the live layout inside an update callback. The overlay follows the viewport when the camera moves or its field of view changes.

```python
reticle = engine.Image("hud.png", region=engine.AtlasRegion(0, 0, 32, 32),
                       layout=engine.ScreenLayout(anchor=engine.Anchor.CENTER,
                                                  width=16, reference_height=540))
health = engine.FilledRect(layout=engine.ScreenLayout(width=100, height=8,
                           anchor=engine.Anchor.BOTTOM_LEFT, inset_x=16, inset_y=16))
scene = engine.Scene([reticle, health])
health.layout.width = 72
```

Images also accept in-memory RGBA textures. `ScreenLayout.fit` sets the maximum fractions of viewport width and height while preserving the image's aspect ratio. Forest's 256 × 176 field map uses `fit=(0.62, 0.85 * 176 / 256)` to keep its width within 62% of the viewport width and 85% of its height. Use `ScreenMesh` for custom textured lettering or radar symbols. Both FPS games use atlas overlays, and GTA Clone uses custom screen meshes for its radar. [FPS2 HUD](engine/example/fps2/hud.py) and [Forest map](engine/example/forest/field_map.py)

Read `controls.mouse_delta_x` and `controls.mouse_delta_y` for relative motion while captured. Positive Y means downward mouse movement. Capture or replay both using `InputFrame`. The deltas accumulate until a simulation tick consumes them.

Pass an `Audio` instance to `engine.run(audio=...)`. From an update, use `audio.play("woods.wav", loop=True, channel="ambience")` for a continuous bed and `audio.play("recorder.wav", channel="cue")` for an independent one-shot. Stop just the ambience with `audio.stop(channel="ambience")`. Unnamed plays share the default channel. Clips are decoded once per resolved file per session, and playback continues while simulation is paused. [Forest audio use](engine/example/forest/game.py)

The engine opens the default playback device during startup. Named channels and spatial voices share that device across scene changes and periods of silence. The engine closes it when the run ends. If the audio driver or device is unavailable at startup, the game continues silently and reports a warning.

### Static geometry, visibility, and shadows

`MeshBuilder` combines static triangles that share a material and texture. Append a `MeshData` with `add_mesh` or supply four corners to `add_quad`. To map a mesh's unit UVs to part of an atlas, pass its pixel `region` and full `texture_size=(width, height)`. `build()` returns chunks suitable for indexed drawing. Choose batch boundaries by material, motion, and area so individual sections can still be culled.

```python
from engine.geometry import MeshData, Position, Transform
from engine.scene import SceneObject

builder = engine.MeshBuilder()
for x in range(8):
    builder.add_mesh(MeshData.cube(), transform=Transform(position=Position(x=x, z=6)))
wall = [SceneObject(mesh=chunk, position=Position(), material=engine.Material(lit=True))
        for chunk in builder.build()]
sun = engine.DirectionalLight(shadows=engine.ShadowSettings(
    center=Position(x=3, z=6), width=24, height=24, depth=48))
engine.run(objects=wall, light=sun)
```

The renderer culls world placements against the active camera. Enable a shadow map on the directional light to render shadows. Its width, height, depth and center select the illuminated region in meters. Materials can set `casts_shadow=False` or `receives_shadow=False`. Nondefault flags on file-backed models use scene format 6. Prefab format 3 accepts the same flags in the prefab definition. Older scene and prefab files keep their existing defaults. [FPS2 static geometry](engine/example/fps2/level.py) and [GTA Clone renderer](engine/example/gtaclone/port_renderer.py)

For measured frame times, draw counts, and matching screenshots on Direct3D 12 and Vulkan, see the [Forest and Port Calder profiling results](profiling/README.md#forest-and-port-calder-in-engine-0100).

## Scene lifecycle and simulation

Run `py -3.12 -m engine.example.scene_lifecycle` from the checkout to rotate a textured crate. **Space** pauses or resumes, **Right Arrow** advances one tick while paused, and **E** changes scenes in the same window.

Pass `scene=engine.Scene(objects, on_enter=..., on_update=..., on_exit=...)` to attach behavior to a scene. To switch, pass a `SceneManager` to `run()` and call `manager.switch_to(next_scene)` from a callback.

1. The initial scene enters after window setup. Input is polled before each drawable frame's optional `on_frame(seconds)`.
2. Each simulation tick calls the run-level `on_update(seconds)` first. If the same scene is still selected and the run is active, its own update follows.
3. A change of scene exits the outgoing scene and enters the selected scene before drawing. A switch during a tick discards the remaining catch-up time for that frame. Shutdown calls the active scene's exit hook, including when an update raises.

Pass `simulation=engine.Simulation()` for fixed ticks at the default 64 Hz, or also pass `fixed_step=engine.FixedStep(hz=60)` to select a rate. Handle pause controls in `on_frame`, which continues during a pause. Call `simulation.pause()`, `simulation.step()` or `simulation.resume()` on the game thread. Each step request advances one tick on a paused frame. Resuming starts with a fresh accumulator.

A test can supply input snapshots and advance a scene directly. The tick number starts at zero. The headless runner uses the same callback order and finishes synchronously.

```python
import engine
from engine.input import Key, Keyboard

keys = Keyboard()
distances: list[float] = []

def walk(seconds: float) -> None:
    if keys.held(Key.W):
        distances.append(2 * seconds)

def input_for_tick(tick: int) -> engine.InputFrame:
    return engine.InputFrame(held=frozenset({Key.W}) if tick < 2 else frozenset())

engine.run_headless(scene=engine.Scene(on_update=walk), ticks=3, controls=keys, inputs=input_for_tick)
assert sum(distances) == 4 / 64
```

### Placements, collision layers and cameras

- `entity = scene.add(model)` gives that placement an identity. Use `scene.get(entity)` and `scene.remove(entity)` while other identical placements stay in the scene. `scene.entities` follows draw order. Removing a placement or calling `scene.replace(...)` expires its handle. An expired or foreign handle raises `KeyError`.
- `member = world.register(collider, layer=2)` adds a `Wall` or moving `BoxCollider` immediately. Pass `layers=2` to `raycast`, `sweep` or `would_collide`, and use `world.remove(member)` to unregister. Layer bits can be game-defined `IntFlag` members. The initial walls and colliders use bit 1. Queries include all layers by default.
- `engine.Camera(projection=engine.Perspective(vertical_fov_degrees=60, near=0.1, far=500))` sets a vertical field of view. Assign `camera.projection = engine.Orthographic(view_height=8)` to show eight vertical world units at every depth. Both projections adapt to the drawable's aspect ratio.

### Live assets and scene files

Create an `engine.AssetDirectory` and pass it to `run(asset_dir=assets)`. Call `assets.preload("crate.glb", "crate.png")` before switching scenes to decode and retain the group for the lifetime of that directory. After editing a file, call `assets.reload("crate.png")` on the game thread. Models that reference the name share the replacement on the next draw. A decode or upload failure raises at the call site and the previous asset stays usable.

```python
from pathlib import Path
import engine

root = Path(__file__).resolve().parent
assets = engine.AssetDirectory(root / "assets")
level_path = root / "level.json"
level = engine.SceneFile(scene=engine.Scene([engine.Model("crate.glb")]), assets=assets)
engine.save_scene(level_path, level)
loaded = engine.load_scene(level_path)
engine.run(scene=loaded)
```

Scene formats **1** through **4** use UTF-8 JSON. Saving replaces the destination after encoding succeeds. Loading validates the version, referenced assets and collider registrations before returning a `SceneFile`. Its `collision` field holds the reconstructed world.

| Field | Contents |
| --- | --- |
| `version`, `asset_root` | Integer format version and asset directory relative to the scene file. Each model and texture path is relative to that directory. |
| `camera` | Position, scale, yaw/pitch/roll in degrees, visibility and a perspective or orthographic projection with clipping distances. |
| `transforms` | Shared parent poses. Reference 0 identifies the camera. Entries in this array are numbered from 1. A null parent uses world coordinates. |
| `models` | GLB path, optional PNG path, local placement, RGB tint, lighting flag and parent reference, in draw order. Format 4 also accepts a placement name or a named prefab reference. |
| `colliders` | Local center, full width/height/depth, layer mask and parent. A null parent creates a static wall. A transform reference creates a movable box collider. In format 3 an optional `trigger` name marks a nonblocking volume. |
| `markers` | Format 3 names positions and orientations using shared transform references. |

Runtime callbacks and entity handles are created by the project each run. Version 1 accepts file-backed models as scene drawables. Saving a procedural mesh or a text label raises a descriptive error.

## Movement, collision inspection and animation

Run `py -3.12 -m engine.example.motion_workshop`. The gold box starts at the end of a diagonal move into a thin wall. The yellow line shows the requested displacement, green traces the reachable path, and pink marks the surface contact and its normal. Cyan outlines follow the live collision shapes.

| Control | Action |
| --- | --- |
| WASD or left stick | Move the box. Analog deflection controls speed. |
| Tab | Switch movement to arrow keys and the right stick, or back to the original bindings. |
| E / R | Toggle collision drawing / replay the diagonal move. Gamepad South also replays it. |
| Space / V | Pause or resume the platform clip / reverse playback. |
| C | Attach the camera to the platform's rotating mount or detach it, preserving its current view. |

### Move a box along a wall

```python
from engine.collision import Bounds, CollisionWorld, Wall
from engine.geometry import Position

wall = Wall(center=Position(x=2), bounds=Bounds(width=0.1, height=2, depth=12))
world = CollisionWorld([wall])
size = Bounds(width=0.6, height=0.6, depth=0.6)
move = world.move_and_slide(size, at=Position(), displacement=Position(x=4, z=2))
player_position = move.position
```

Displacement is in world meters for this tick. The result includes the reachable center, the path of that center and ordered sweep contacts. Use `layers=` to select obstacles. `max_slides=` bounds consecutive sweeps and returns the last safe position when exhausted. Starting inside a solid produces a zero-distance contact and stops movement.

To inspect a query, create `debug = engine.CollisionDebug(world)` and pass `debug=debug` to `engine.run()`. Call `debug.motion(move)`, `debug.ray(ray, length=distance, hit=hit)` or `debug.sweep(size, at=start, displacement=delta, hit=hit)` to record traces. The overlay samples collider poses each draw. Set `debug.enabled` to toggle it and call `debug.clear()` when replacing the recorded traces.

### Walk and jump on colliders

Run `py -3.12 -m engine.example.motion_workshop --character` to drop onto a moving platform with its top two meters above the floor. Use WASD or the left stick to walk. Press Space or gamepad South to jump under the red beam. The green ramp leads back up. E shows collision outlines and R restarts the course.

```python
import engine
from engine.collision import Bounds, CollisionWorld, Wall
from engine.geometry import Position

platform = Wall(center=Position(y=1.75), bounds=Bounds(width=6, height=0.5, depth=4))
world = CollisionWorld([platform])
character = engine.CharacterController(world, position=Position(y=3.5), jump_speed=5)

def update(seconds: float) -> None:
    character.step(seconds, planar_velocity=Position(x=2))

engine.run_headless(scene=engine.Scene(on_update=update), ticks=32)
assert character.grounded and character.support is platform
```

`position` is the center of the upright character box. `step()` returns its new world position, which can be assigned to a mesh transform. Pass a world-space XZ velocity in meters per second and `jump=True` on the tick the button is pressed. The project chooses the speed and bindings. `gravity` is a positive downward acceleration. `vertical_velocity` is positive while rising. A ceiling hit ends the ascent.

`ground_normal` and `support` identify the current walkable surface and are `None` in the air. The default maximum walkable angle is 45 degrees from horizontal. Set `max_slope_degrees` to change it and `ground_snap_distance` to control how far a grounded character follows a small step down. Descending the same ramp keeps contact even when one tick spans a larger drop. Pass `layers=` to select which colliders the character can stand on.

Update moving platforms before stepping their passengers. The controller follows the supporting transform's translation and rotation, sweeps that motion against other obstacles and releases support on takeoff or walk-off. Spawn the box clear of solid geometry. Stepping at a fixed rate makes the result reproducible. Run `py -3.12 -m tests.verify_character` to compare every tick of the workshop course headlessly and on both Windows GPU drivers.

### Cross a checkpoint and switch levels

Run `py -3.12 -m engine.example.motion_workshop --levels`. Press Space or gamepad South to dash right through the green checkpoint. Walk off the edge with WASD or the left stick. You respawn on the upper ledge, where the orange gate opens the second level. The two editable level files and their assets live in [engine/example/levels](engine/example/levels).

A file supplies the camera, asset directory, placements and collision world for the whole level. This opens the level from a project.

```python
import engine
engine.run(scene=engine.load_scene("levels/arrival.json"))
```

To switch levels during play, pass a `SceneManager` to the runner. Call `manager.switch_to(engine.load_scene(path, required_markers=("player_start",)))` from the game thread. The destination becomes current once its models and GPU resources are ready. A missing marker, invalid file or failed upload raises an exception at the call site. The game can catch it and keep using the previous level. Read `manager.level` for the current file and `manager.collision` for its world.

```python
level = engine.load_scene("levels/arrival.json", required_markers=("upper_landing",))

def reached_checkpoint(event: engine.TriggerEvent) -> None:
    print("Crossed", event.trigger.name, "at", event.position)

level.collision.trigger("checkpoint").on_enter = reached_checkpoint
spawn = level.marker("upper_landing")
```

Markers are named transforms with position and orientation. For a parented marker, `spawn.to_world(Position())` gives its world position. Scene format 3 stores markers, shared transform references, trigger names and layer masks. Games attach callbacks after loading. The loader also reads formats 1 and 2.

Use `world.add_trigger("checkpoint", box, layer=2, on_enter=..., on_exit=...)` to register a nonblocking volume in code. A character's `trigger_layers` selects the sensors it observes independently of its solid collision `layers`. Each character tracks its own occupancy. Each positive-duration step samples the volumes at their current poses and dispatches events in travel order along the character's resolved path. A thin box can produce both events in one step. Remaining inside produces no additional events.

For a snapshot query, `world.overlap_all(size, at=center, layers=mask)` returns every matching registration in insertion order. Pass `include_triggers=False` to query solid boxes alone. Face contact counts as clear. Run `py -3.12 -m tests.verify_levels` to replay the course headlessly and on Direct3D 12 and Vulkan, including a failed level load and a successful retry.

### Named placements and reusable prefabs

Give a placement a name with `handle = scene.add(model, name="floor")`. Later, `scene.entity("floor")` returns that same `Entity`, and `scene.get(handle)` returns the model. Names are unique within a scene. Removing a placement frees its name. After loading a saved level, look up the name again to get its new handle.

The checkpoint workshop uses one gate definition for the green checkpoint and orange exit. The mesh and paint texture are shared. Each gate has its own transform, tint and trigger callbacks. The `marker` flag exposes the gate's origin and orientation under its placement name. The box center is relative to that origin. [Workshop gate definition](engine/example/levels/arrival/gate.prefab.json)

```python
import engine
from engine.geometry import Position

level = engine.SceneFile(scene=engine.Scene(), assets=engine.AssetDirectory("engine/example/levels/arrival"))
checkpoint = level.place_prefab("gate.prefab.json", name="checkpoint")
exit_gate = level.place_prefab("gate.prefab.json", name="exit_gate")
exit_gate.transform.position = Position(x=8)
engine.save_scene("course.json", level)

course = engine.load_scene("course.json")
gate = course.instance("exit_gate")
assert gate.entity is course.scene.entity("exit_gate")
```

Prefab format 1 takes a GLB `model` path and optional `texture`, `lit`, `marker` and `trigger` fields. The prefab path is relative to the level's asset directory. Model and texture paths are relative to the prefab file inside that directory. A trigger supplies `bounds` and optionally a local `center` and a `layer` mask. Bind game behavior with `course.collision.trigger("exit_gate").on_enter = callback`.

Scene format 4 saves the definition reference and the instance transform and tint. Editing the prefab affects its placements the next time the level loads. Removing an instance with `course.scene.remove(gate.entity)` also removes its trigger and marker.

Validate levels from the repository root or an installed engine environment. The command loads the same assets and resolves the same references as the runtime, without opening a window.

```powershell
python -m engine.validate_scene engine/example/levels/arrival.json --require-entity exit_gate --require-marker player_start
```

Pass multiple scene paths to check them in one invocation. Repeat either requirement flag to check more names. A failed check prints the scene path and diagnostic to standard error and returns a nonzero exit status. For a missing prefab texture, the message includes the placement, prefab filename and missing texture path.

### Attach solid colliders to model parts

The gate prefab declares a box on the GLB node named `Bar`. Place the prefab twice and each bar gets a solid collider that follows its own animation. Both the bounds and the optional center use the part’s local coordinates. In this model the bar mesh is a unit cube, and the GLB node scales it to its final dimensions. [Gate prefab](engine/example/levels/gates/barrier.prefab.json)

```json
{
  "version": 2,
  "model": "barrier.glb",
  "colliders": {
    "bar": {
      "part": "Bar",
      "bounds": {"width": 1, "height": 1, "depth": 1}
    }
  }
}
```

Use the collider name to look it up on a placement, for example `level.part_collider("left_gate", "bar")`. In Python, `attach_box` also works on an ordinary named model. Give the box a name when attaching several boxes to one part. The default name is the part name, the default center is the local origin and the default collision layer is 1.

```python
import engine
from engine.collision import Bounds
from engine.geometry import Position

level = engine.load_scene("engine/example/levels/gates.json")
latch = level.attach_box("left_gate", "Bar", name="latch",
                         bounds=Bounds(width=0.12, height=0.3, depth=0.2),
                         center=Position(x=0.45), layer=4)
engine.save_scene("my_gates.json", level)
```

Scene format 5 preserves runtime boxes, their owning parts and the registration order. Prefab boxes continue to come from the definition. Removing an individual box with `level.collision.remove(latch)` persists on the next save. Removing the placement releases all its boxes immediately.

Reloading a GLB binds each box to its part by name and preserves its registration handle. If a part is missing or ambiguous, or a GPU upload fails, the previous model, playback and colliders remain usable. Run `python -m tests.verify_models` to replay the mid-swing reversal and remove the right gate while checking both lanes.

### Import and move a multi-part model

Run `python -m engine.example.model_workshop` from the repository root. Point at either bar with the mouse and click to operate it. The arrow keys and left stick pan the camera. Aim the center reticle with the gamepad and press South to operate a gate. Press Tab or gamepad West for the pick inspector, and V or gamepad North to put a wall in front of the gates. Both gates use the same GLB, including its painted posts, foot plates and striped bar.

A model with several parts still takes one Python placement. This displays the workshop asset in front of the default camera.

```python
import engine
from engine.geometry import Position

gate = engine.Model("barrier.glb", position=Position(z=5))
engine.run(objects=[gate], asset_dir="engine/example/levels/gates")
```

A named placement also gives you a `ModelInstance`. Its `part_names` lists authored node names and `part(name)` returns a live local `Transform`. Rotating the hinge moves its child bar. Each placement owns its own poses, including placements made from the same prefab.

```python
level = engine.load_scene("engine/example/levels/gates.json")
hinge = level.model("left_gate").part("Hinge")
hinge.roll_degrees = 72
engine.run(scene=level)
```

For a scene built in Python, keep the handle from `scene.add(model)` and call `scene.model(handle, assets)`. Give each part you want to look up a unique name in the GLB. Scene files store model placements and asset references. Local part edits are runtime state. Reloading geometry or paint preserves live poses and playback when the hierarchy, rest transforms and clips match. After a successful reload that changes any of those, look up live parts again. Boxes declared in a prefab or created with `attach_box` rebind automatically.

The importer reads the selected glTF scene, including transform-only parents, quaternion rotations, affine matrices and repeated mesh references. It converts vertices, normals, winding and node transforms into engine coordinates. Node scales must be finite and nonzero. Each triangle primitive supports up to 65,536 vertices. The engine supports rigid node animation and skinned meshes with up to four joint influences per vertex. [Khronos glTF 2.0 specification](https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html)

An opaque material can supply a base-color factor and an embedded PNG on `TEXCOORD_0`. Vertex colors and the placement tint multiply the base color. PNG alpha is ignored for opaque glTF materials. The renderer uses the texture's wrap modes and nearest or linear filters at its base resolution. `Model(texture="paint.png")` overrides the base-color image across the placement. The shared decoder reads embedded PNGs directly from GLB memory. [SDL PNG stream API](https://wiki.libsdl.org/SDL3/SDL_LoadPNG_IO)

### Play an animation from a GLB

```python
import engine

level = engine.load_scene("engine/example/levels/gates.json")
level.model("left_gate").play("Open")
engine.run(scene=level)
```

The model supplies the keyframes. The scene advances the active clip once per simulation tick, before game update callbacks. The same timing applies to headless runs, paused single steps and both graphics backends. A box collider attached to the bar reads the same transform as the renderer.

Use `gate.clip_names` to see the available clips. For finer control, keep the typed player returned by `play`.

```python
gate = level.model("left_gate")
player = gate.play("Open", loop=True)
player.pause()
player.seek(player.duration / 2)
player.reverse()  # Start moving backwards from the midpoint.
```

Each placement has one player. Calling `gate.play(name)` restarts the selected clip from zero. Calling `player.play()` resumes a paused clip or restarts one that reached its endpoint. Selecting another clip restores the previous clip’s animated properties to their authored rest values. Manual edits to other properties survive. Two placements using the same GLB can play, pause and reverse independently.

Export translation, rotation and scale tracks using `STEP` or `LINEAR`. Each track holds its first or last value outside its own key range. Linear rotation uses shortest-path quaternion interpolation and accepts both float and normalized integer keys. An unnamed clip appears as `animation[0]` for the first animation, `animation[1]` for the second, and so on. Use unique names for clips that game code selects. [glTF animation channels and samplers](https://registry.khronos.org/glTF/specs/2.0/glTF-2.0.html#animations)

Require an authored clip at load time with `load_scene(path, required_clips=[("left_gate", "Open")])`. The command-line validator accepts the same requirement. The workshop replay reverses the gate mid-swing and checks native ray hits in both lanes on every tick.

```powershell
python -m engine.validate_scene engine/example/levels/gates.json --require-part left_gate Hinge --require-clip left_gate Open
python -m tests.verify_models
```

### Pick an object and follow target focus

Call `level.pick_center(max_distance=12)` to find the first solid collider along the camera’s center ray. A `PickHit` gives you the registration, distance in meters, world position and surface normal. For an attached part collider it also gives you the owning `Entity`, GLB part and collider name. A plain wall can block the ray and has empty ownership fields. Clear space returns `None`.

```python
import engine
from engine.input import Controls

level = engine.load_scene("engine/example/levels/gates.json")
controls = Controls()
focus = level.track_focus(controls, max_distance=12)

def entered(hit: engine.PickHit) -> None:
    if hit.entity is not None:
        print(hit.entity.name, hit.part)

focus.on_enter = entered
engine.run(scene=level)
```

The active level samples automatic focus after animation and before gameplay updates. `focus.hit` includes the nearest obstruction. `focus.current` is the owned model part available for interaction. Moving along the same collider updates the hit point. Enter and leave callbacks fire when the target changes. Removing its registration clears the hit immediately, and a model reload that retains the registration preserves focus. For a session that switches levels, share one `Controls` across the levels and pass it to `run`.

Use `level.pick_at(PointerPosition(x=320, y=180))` for a logical window point, or `level.pick(ray, max_distance=4, layers=2)` for a custom world-space ray. The screen origin is the top left. Perspective rays originate at the camera and orthographic rays start at the corresponding point on the camera plane. The runner supplies the window and drawable sizes before gameplay. For standalone queries or headless tests, set `level.viewport` or pass a `Viewport` in the input frame. For another independent target, create a `FocusTracker()` and call `tracker.update(level.pick(ray))`.

`InputFrame.capture(controls)` records pointer position, viewport, active device and press edges, including a click released in the same tick. Pass recorded frames to `run_headless` through `inputs`. Use `actions.binding_label(action)` for the current binding text. Use `debug.inspect(focus)` on a `CollisionDebug` overlay to highlight the hit box and display its ownership and distance.

Run `python -m tests.verify_picking` to compare the gate interaction headlessly and on Direct3D 12 and Vulkan. The windowed runs resize during playback. The checks follow the moving bar, rebind the mouse action, insert and remove a wall, and remove the selected gate.

### Attach transforms and animate them

`mount.reparent(platform)` and `camera.reparent(mount)` form a hierarchy. Positions, rotations and scales are local. `matrix()` and `to_world()` include all ancestors. `camera.reparent(None, keep_world=True)` detaches the camera at its current world pose, even under rotated, nonuniform scale. Ancestor visibility applies to rendering. Hierarchies and retained shear require at least scene format 2. Markers and triggers require at least format 3. Named placements and reusable prefabs require format 4. Saved part collider attachments use format 5. Flat scenes with unnamed models and ordinary colliders still write format 1.

```python
import engine
from engine.geometry import Position, Transform

platform = Transform()
clip = engine.TransformClip([
    engine.TransformKey(seconds=0),
    engine.TransformKey(seconds=2, position=Position(y=3), rotation_y_degrees=90),
    engine.TransformKey(seconds=4),
])
player = engine.AnimationPlayer(clip, platform, loop=True)
player.play()
scene = engine.Scene(on_update=player.update)
```

Attach a mesh or collider to `platform` to see it move. Keys interpolate local position, Euler angles in degrees and scale linearly. Authored angles may span full turns. `pause()` holds the current pose, `play()` resumes, `reverse()` changes direction and starts playback, and `seek(seconds)` samples a specific time. Feed the player the simulation's elapsed seconds in either runner.

### Bind movement once

```python
from enum import Enum, auto
from engine.input import ActionMap, AxisBinding, Key, StickSource

class Action(Enum):
    MOVE = auto()

actions = ActionMap(axes={Action.MOVE: AxisBinding()})
movement = actions.axis(Action.MOVE)
arrows = AxisBinding(left=Key.LEFT, right=Key.RIGHT, down=Key.DOWN, up=Key.UP, stick=StickSource.RIGHT)
actions.rebind_axis(Action.MOVE, arrows)
```

Pass `controls=actions.controls` to the runner and read `axis()` each tick. The returned `Stick` has named `x` and `y` values. Digital diagonals have unit length. A nonzero digital direction takes precedence over the stick. Analog input retains its deflection after the device dead zone. Use `actions.rebind(action, binding)` to change button actions during play.

## Liquid in Studio

The Nassau game ships as an editable project and a standalone Windows game. [Editable project](dist/Liquid-Studio-Project/) · [Game launcher](dist/Liquid-Game-Windows-x64/Launch.cmd)

Open the editable game folder in Liquid. Select districts, placements, routes, and prefabs in the **Scene Tree**. Choose **Screens** in that tree to edit HUD and menu layouts. Under **Gameplay**, use **Story** for missions, contacts and endings, or **Economy** for holdings, purchases and vehicles. A mission inspector has tabs for **Overview**, **Requirements** and **Outcomes**. **Playtest → Scenarios** checks campaign behavior and **Playtest → Live Trace** shows events from inspected play.

The runtime stores spendable cash, pending releases, remaining holdings and the reserved escape fund separately. A safehouse checkpoint records the active release, its due time and the campaign state together. Open a holding at the bank, watch its countdown during travel, and visit a safehouse to move cash into the escape fund.

The Art workspace uses the project's reference gallery when generating new artwork. The supplied Nassau project pins Astra Ultra for creative generation and keeps editable SVG drawings. The standalone Windows export includes the runtime assets. The editable project also carries reference images and generation records under `.studio/asset-generation`.

## Install the Windows x64 wheel

The current checkout builds 0.26.0.dev0 with pixel-art, hand-painted and vector rendering profiles, frame animation, hierarchical cutout rigs and data-authored animation controllers. The wheel verifier compares the installed files to the checkout that built them and renders an installed SVG scene.

Build from the repository root after the SDL3 setup below. The build compiles the native collision and vector libraries and bundles them with SDL3, licenses, shaders and Python type information. The installed runtime requires 64-bit Python 3.12 or newer.

When upgrading an environment that has the earlier `liquidation-engine` wheel, uninstall that distribution before installing `liquid-engine`. Both releases provide the same Python import, `engine`.

```powershell
py -3.12 -m pip wheel . --no-deps -w dist
py -3.12 -m pip install .\dist\liquid_engine-0.26.0.dev0-py3-none-win_amd64.whl
```

The wheel acceptance check creates a fresh environment in a temporary directory, opens and closes the two-line window, renders three cube frames, checks native collision and trigger callbacks, round-trips a scene marker, validates named prefabs and required clips, plays an authored animation on one of two textured model instances, and checks that removing the other instance clears its lane. It also exercises two-axis input replay, HUD drawing, mesh batching, shadows, and simultaneous looped and one-shot audio from the installed package.

```powershell
py -3.12 tests/verify_wheel.py dist/liquid_engine-0.26.0.dev0-py3-none-win_amd64.whl
```

Collision ABI version 3 checks the native box, vector, oriented box, hit and triangle layouts. The loader checks the DLL before binding query functions. To rebuild a local checkout after an ABI change, run `python -m engine.native.build`.

For a Linux source checkout, use Python 3.12+, a C compiler and a discoverable SDL 3.4 shared library. Run `python -m engine.native.build` and `python -m tests.verify_platform --driver vulkan` with a working display. Ubuntu 24.04 under WSL2 passed the window, SDL keyboard event and textured model/collision replay using SDL 3.4.20 and Mesa llvmpipe (software Vulkan). The same smoke accepts `direct3d12` and `metal` for their target hosts.

## Type checks for engine development

From the repository root, set up the development checker and run it against the engine and examples.

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install mypy==2.4.1
.\.venv\Scripts\python.exe -m mypy
```

Use typed parameters and return values for new engine functions. The renderer's `Scene` protocol defines its draw and depth-target methods. Add new SDL functions to both the Python interface and the native binding table, using the specific handle type for each resource. After installing the SDL runtime and building the collision library, run `py -3.12 -m unittest discover -s tests`. The tests cover SDL bindings, scene rendering contracts, native collision, and room movement.

## Run the window demo

The demo uses 64-bit Python 3.12 and the native SDL3 library. Python runs the event loop and calls SDL3 through standard-library `ctypes`. SDL provides windows, events, and the GPU interface. The engine owns frame construction and will own scenes, simulation, and assets.

On Windows x64, install the pinned SDL runtime once from the project root in PowerShell.

```powershell
$archive = Join-Path $env:TEMP 'SDL3-3.4.20-win32-x64.zip'
Invoke-WebRequest -UseBasicParsing -Uri 'https://github.com/libsdl-org/SDL/releases/download/release-3.4.20/SDL3-3.4.20-win32-x64.zip' -OutFile $archive
if ((Get-FileHash $archive -Algorithm SHA256).Hash -ne '368bed8b24e44ad9ea372990814f2343fcfb9e468abb7f8f4a3bc146c7304752') { throw 'Unexpected SDL archive checksum' }
Expand-Archive -LiteralPath $archive -DestinationPath engine/.native -Force
```

Runnable examples live in `engine/example/`. Launch the window demo from the project root.

```powershell
py -3.12 -m engine.example.demo
```

For a playable 1080p FPS, build the native collision library and run `py -3.12 -m engine.example.fps2`. The [Velvet Voltage guide](engine/example/fps2/README.md) includes controls, fullscreen launch, and artwork.

For a third-person anime sword duel, run `py -3.12 -m engine.example.stormbell`. Carry a lost bell clapper across a mountain shrine, learn optional sword forms and face the guardian above the clouds. [Stormbell controls, screenshots and art workshop](engine/example/stormbell/README.md)

Resize the teal window or minimize and restore it. Use the title-bar close button to exit.

The demo prints the active GPU driver at startup. Linux and macOS are future test targets. The loader looks for a system SDL3 shared library on those platforms.

## Build the C library and walk through the room

From the project root, build the collision library with Python 3.12 and an x64 C compiler. In an x64 MSVC developer prompt, run `py -3.12 -m engine.native.build`. For a portable compiler in the Windows project virtual environment, use the following commands.

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install ziglang==0.14.1
.\.venv\Scripts\python.exe -m engine.native.build
```

The build writes `engine/.native/lp_collision_v3.dll`. Rebuild after editing the C code. With the SDL runtime installed, launch the room and run the tests from the repository root.

```powershell
py -3.12 -m engine.example.room
py -3.12 -m unittest discover -s tests
```

| Action | Keyboard and mouse | Controller |
| --- | --- | --- |
| Walk or strafe relative to the camera | WASD or arrow keys | Left stick |
| Turn horizontally | Left-click inside the window, then move the mouse | Right stick |
| Open or close the nearest door within reach | E | West face button (Xbox X or PlayStation Square) |
| Reset position, heading, and doors | Space | South face button (Xbox A or PlayStation Cross) |
| Release the cursor | Escape or switch windows | |

Turn toward a side wall, hold forward to reach it, then add a sideways direction to slide along it. Returning to the window requires a fresh click to capture the mouse. After a focus change, return the sticks to center before moving again. The room accepts SDL-mapped gamepads at startup or during play. Shared controls follow the pad you use, and adding an idle pad leaves the current player in control.

The [room example](engine/example/room.py) defines a typed `ROOM_BINDINGS` table. For example, bind `Action.RESET` to `(Key.R, GamepadButton.SOUTH)` to use R and the controller's south button. Pass the same `Controls` to `ActionMap` and `show_scene()`. Read `actions.held()` for movement, `actions.pressed()` for a one-time action, and `controls.left_stick`, `controls.right_stick`, or the captured mouse deltas `controls.mouse_delta_x` and `controls.mouse_delta_y` for analog input. Mouse motion accumulates per frame. Stick values use a radial dead zone and preserve partial deflection for slower movement.

```python
if not world.would_collide(player_bounds, at=next_position):
    player.position = next_position
```

`Bounds` describes the full width, height, and depth in meters. `CollisionWorld` stores static walls and reads each moving collider's current transform when testing a proposed position. The C library checks for positive-volume overlap. Touching faces, edges, and corners are allowed. Each frame the room reads input, handles interactions, walks the player in fixed steps of 1/64 second, updates the camera, and draws the scene. It checks X and Z separately to allow sliding. The [collision header](engine/native/collision.h) describes the argument layout, buffer ownership, and result codes.

## Edit the collision room

Open [room.json](engine/example/room.json), change `north_wall.position.z` from `4` to `6`, and relaunch. The gold-and-coral wall moves two meters forward. Walking straight ahead now stops the player at Z = 5.25 meters. Change `player_start` to move both the initial position and the reset point.

Each named group has a center position in meters. Omitted axes default to zero. `columns` counts one-meter cubes along X and `rows` counts them along Z. Both counts default to one. Set `colors` to one palette name for a uniform color or two for alternating colors. Each palette entry uses named red, green, and blue intensities from 0 to 1. Set `solid` to true to build collision boxes at the same positions as the visible cubes.

To try a separate file, run `py -3.12 -m engine.example.room --scene "path/to/my-room.json"`. From Python, `engine.example.room_scene.load_room(path)` returns an editable `RoomScene`. Call `scene.build()` to create a fresh layout. Pass `layout.objects` to `show_scene()` and use `layout.collision_world()` for movement.

### Place and operate a door

In the example room, hold **D** from spawn until you reach the coral door on your right. Press **E** once and keep walking into the side room. From inside, press **E** again to close it. Interaction reaches 1.25 meters from the player's center to the panel. The door snaps between poses and stays put if its destination overlaps the player.

### Swap the door model

Place your GLB file in `engine/example/assets/models/` and change the `model` entry on `side_door` in [room.json](engine/example/room.json).

```json
"model": "models/side_door.glb"
```

Export one joined, static triangle mesh with transforms applied. Place the origin at the middle of the hinge edge and extend the panel along local +X, with +Y up. The example panel is one meter wide, one meter high, and 0.125 meters thick. Its levers project beyond the panel on both faces. The model uses its authored dimensions and the door's `size` defines the collision box. Omitting `model` builds a panel from `size`.

The room's low-level mesh API reads one static triangle mesh at the model origin. It accepts indexed or unindexed triangles, float positions, RGB/RGBA vertex colors and opaque base-color factors. Use the high-level model API for hierarchies and embedded material images. [Multi-part model workshop](#import-and-move-a-multi-part-model)

Model paths start in `assets/` beside the scene file. Projects with another layout can pass `load_room(scene_path, asset_dir="art")` or launch the example with `--asset-dir art`. Doors that reference the same model share its mesh while keeping their own hinges. To use a GLB directly in Python, `engine.assets.load_glb(path)` returns a typed `MeshData` for a `SceneObject` or `DoorPlacement`.

### Put a PNG sign on a door

The example displays **STORAGE** on both sides of the door. To change the lettering, put a PNG in `engine/example/assets/textures/` and change this entry on `side_door` in [room.json](engine/example/room.json).

```json
"sign": "textures/storage.png"
```

Both faces share the image and follow the hinge. The door fits the sign to the panel while preserving its proportions. Omit the field for a plain door. A missing or unreadable sign produces an error with the room field and image path before the window opens.

For a freestanding image, use a textured panel directly from Python.

```python
from engine.assets import load_png
from engine.geometry import MeshData, Position
from engine.scene import SceneObject, show_scene

sign = SceneObject(mesh=MeshData.panel(width=1, height=0.25), position=Position(z=2),
                   texture=load_png("engine/example/assets/textures/storage.png"))
show_scene([sign])
```

On custom meshes, `Vertex.u` increases to the right and `Vertex.v` increases downward, starting at the top left of the PNG. GLB imports preserve the first texture-coordinate set (`TEXCOORD_0`) for use with an external image. The shader multiplies the sampled RGB by the mesh color and object tint. Alpha below 50% cuts a hole in the surface. Other pixels are opaque. Project PNGs are decoded by SDL 3.4. [SDL_LoadPNG](https://wiki.libsdl.org/SDL3/SDL_LoadPNG)

### Operate a door from Python

Open an authored door from Python with its name from the room file.

```python
from engine.example.room_scene import load_room

layout = load_room("engine/example/room.json").build()
layout.doors["side_door"].open()
```

To place your own door before building a room, use a world-space hinge at the middle of its vertical edge.

```python
from engine.example.door import DoorPlacement
from engine.example.room_scene import load_room
from engine.geometry import Position

scene = load_room("engine/example/room.json")
scene.doors["office"] = DoorPlacement(hinge=Position(x=-2, z=1))
layout = scene.build()
```

The default panel extends one meter along local +X. In JSON or Python, `closed_yaw_degrees` turns the whole placement around Y and `swing_degrees` controls how far it opens from there. Give a Python `DoorPlacement` your own `MeshData` through `mesh` and a separate `Bounds` through `collider_bounds`. Both origins default to half the door width along local +X. Use `mesh_center` and `collider_center` to offset them independently from the hinge. For art modeled around the hinge, set `mesh_center=Position()`.

During play, change `door.transform.position` to move the hinge or `door.transform.rotation_y_degrees` to set a partial opening. The mesh and collider follow on the next draw or collision query.

## Draw a triangle and two cubes

Run the geometry examples from the project root.

```powershell
py -3.12 -m engine.example.geometry_demo triangle
py -3.12 -m engine.example.geometry_demo cubes
py -3.12 -m engine.example.geometry_demo mixed --pan
```

In [the example](engine/example/geometry_demo.py), `MeshData.cube(side_length=1.0)` makes a cube one meter wide. A `MeshInstance` places a copy of that shape in the scene. Try changing the far cube's `rotation_y_degrees` from `-30` to `0` to turn its front face toward the camera, or increase its `position.z` to move it farther away.

The mixed scene places a cube beside the same triangle used in the first demo. Pass a list of `SceneObject` values to `show_scene()` in draw order. Objects that reference the same `MeshData` share GPU buffers. The renderer uploads meshes when the window opens and reads each object's optional parent transform every frame. Omit `camera` for the default view, or supply a `Camera` and change its position or Y rotation in an optional `on_update(seconds_since_last_frame)` callback. Run `mixed` for a stationary view or `mixed --pan` to see the camera move.

Resize the window from landscape to portrait. The triangle stays centered and the orange cube's front face stays square. In the cube demo, the engine draws one indexed mesh twice. Run `py -3.12 -m engine.example.geometry_demo cubes --reverse` to submit the blue cube first. The orange cube still covers it where they overlap.

The demos use meters and a left-handed world. X points right, Y points up, and the camera sits at the origin looking along positive Z. The camera uses a 48° vertical field of view and clipping planes at 0.1 and 100 meters. The vertex shader multiplies a column vector by a column-major projection × view × model matrix. After the perspective divide, depth ranges from zero at the near plane to one at the far plane. Each frame uses the acquired image's pixel dimensions for the aspect ratio and depth attachment.

The engine ships compiled DXIL and SPIR-V shaders for Direct3D 12 and Vulkan. Both backends passed the resize and depth checks on Windows. Metal shader source is included for future testing on macOS. To rebuild the compiled shaders after editing `engine/shaders/mesh.hlsl`, put Microsoft's `dxc` on your path and run `py -3.12 engine/shaders/build.py`. The bundled shaders were built with DXC v1.9.2609. [DirectX Shader Compiler release](https://github.com/microsoft/DirectXShaderCompiler/releases/tag/v1.9.2609)

## Static triangle surfaces

Register an indexed mesh with `world.register_mesh(mesh, transform=pose, layer=1)`. Rays and swept character boxes use the same two-sided triangles. Registration snapshots the world transform. Remove the returned handle to unload the surface.

Use `level.attach_mesh_collider("bridge", "Deck", source_part="DeckProxy")` for a named model. The proxy supplies vertices in the deck's local coordinates. Scene format 7 and prefab format 4 store the part references. Run `python -m engine.example.mesh_collision_workshop` for the ramp example.

## Spatial audio

Pass `audio=audio` to `run`, then start a WAV with `voice = audio.play_at("motor.wav", vehicle, loop=True)` in the scene's enter callback. Supply a world position or a live transform. The active camera listens by default. Set `audio.listener` to use another transform. Set `voice.volume` from zero to one or call `voice.stop()`. Named model parts can own a sound with `level.attach_voice("lift", "Motor", audio, "motor.wav", loop=True)`.

## Stream world regions

Create a `RegionStreamer(level, regions, enter_distance=10, leave_distance=20)`. Call `streamer.update(player.position)` on each simulation tick and `streamer.close()` as the scene exits. A region has a stable name, a center, bounds and a source. Its source is either a JSON path under the asset root or a background function that returns `RegionData`. Use `on_load` and `on_unload` to restore and save game state by region and placement name. Inspect `streamer.errors` and call `retry(name)` after correcting a failed load. See `engine/example/region_workshop.py` for both source types.

## Masked materials and local lights

GLB materials using `alphaMode: MASK` apply their cutoff to texture, vertex and base-color alpha in the visible and shadow passes. Python meshes can use `Material(alpha_cutoff=0.6)`. Add a `PointLight` or `SpotLight` to `level.lights`. Transform a spotlight to aim its positive Z axis. Range is in meters and cone angles are in degrees. The renderer selects up to eight lights per draw by estimated contribution at the draw bounds, breaking ties in scene order. Scene format 8 preserves the lights and their shared transforms.

## Skeletal animation

Place a skinned GLB with `Model`, then call `level.model("pilot").play("Idle", loop=True)`. Transition with `level.model("pilot").crossfade("Walk", seconds=0.2, loop=True)`. Each placement owns its poses and playback clock. Meshes, weights and clips are shared. The renderer supports four influences per vertex and up to 64 joints per skin. It applies the same palette to visible surfaces and directional shadows. Character movement still comes from your controller. Run `python -m engine.example.skeletal_workshop` to compare two placements.

## Walk to a destination

Run the gate and ramp workshop from the repository root.

```powershell
py -3.12 -m engine.example.navigation_workshop
```

Place named scene markers at floor height along corridors and at turns. Connect pairs that your character can walk between. Scene format 9 saves the links, their costs and whether they are open. You can also author links in Python with `level.navigation.connect("Lobby", "Exit")`. [Workshop level](engine/example/levels/navigation.json)

Give an existing character controller an agent, request a destination, then advance the agent once per simulation tick. Its `step` calls the controller and handles gravity, ramps, collision and triggers.

```python
agent = engine.NavigationAgent(controller, level.navigation, speed=3.5)
agent.move_to("Exit")

def update(seconds: float) -> None:
    agent.step(seconds)
    actor_transform.position = controller.feet_position

level.scene.on_update = update
```

You can also pass a world-space foot position to `move_to`. The agent enters and leaves the graph at the nearest connected markers by 3D distance. Author clear approaches from the spawn and to the destination. For stacked floors or nearby dead ends, passing a marker name selects the exact destination.

Use `set_enabled("Lobby", "Exit", False)` on the graph when a gate closes. Agents reconsider their route on the next tick. `set_cost("Lobby", "Exit", 2.0)` makes that link cost twice its length in meters in either direction. Inspect `level.navigation.find_path("Lobby", "Exit")` for the least-cost route or `agent.remaining_points` for the positions still to visit.

`NavigationStatus.UNREACHABLE` means the graph has no route. Reopening a link lets the agent resume. `NavigationStatus.BLOCKED` means the controller could not make progress along the route for the configured timeout. After clearing the obstruction, retry with `move_to`. The game controls the gates, animations and response to either status. [Workshop code](engine/example/navigation_workshop.py)

### Bake navigation from level collision

Run `python -m engine.example.click_to_move`. Click the opposite landing, press Space to close the gate during the walk, and watch the character take the ramp. Tab displays the sampled walkable surface. Clicking the isolated platform gives `UNREACHABLE`. [Workshop and controls](engine/example/click_to_move.py)

In the development build, `python -m engine.example.click_to_move --inspect --save edited-course.json` opens the same course for editing. Select a crate, drag a local-axis handle, or enter a precise transform value. S saves the working scene, L reloads and rebakes it, and I previews the route. [Inspector workshop](engine/example/inspector_workshop.py)

Use the same dimensions, slope limit and step height for the bake and the controller. In this example, `level` is a loaded scene and `spawn` is a world-space floor position.

```python
from engine.collision import Bounds
from engine.geometry import Position

walker = engine.NavigationProfile(name="walker", bounds=Bounds(width=0.5, height=1.4, depth=0.5),
                                  max_step_height=0.2)
mesh = level.bake_navigation(walker)
body = engine.CharacterController(level.collision, position=spawn + Position(y=walker.bounds.height / 2),
                                  bounds=walker.bounds, max_step_height=walker.max_step_height,
                                  max_slope_degrees=walker.max_slope_degrees)
agent = engine.NavigationAgent(body, mesh)
agent.move_to("Exit")
```

Call `agent.step(seconds)` once per simulation tick. The bake samples static collision at a configurable `cell_size` in meters. Choose a finer spacing for narrow passages. Bake the static collision layers, then use `mesh.add_link(...)` and `mesh.set_link_enabled(...)` for crossings that open and close. Rebake after editing the static geometry.

To check an authored route before opening a window, pass the profile name, width, height, depth, slope limit in degrees and step height in meters.

```powershell
python -m engine.validate_scene engine/example/levels/click_to_move.json --profile walker 0.5 1.4 0.5 45 0.2 --require-route walker Start Exit
```

## Physics, animation, input and rendering workshops

Run these modules from the checkout with `python -m engine.example.<module>`. The examples own the input bindings, artwork and game rules.

| Module | What to try |
| --- | --- |
| [physics_workshop](engine/example/physics_workshop.py) | Walk onto the moving platform or push a crate. Use `--rail-camera` to follow the spline with a camera. `PhysicsWorld.add_box` creates a world-aligned, rotation-locked body with mass, friction, restitution and center-of-mass impulses. `FixedStep(interpolate=True)` smooths displayed transforms between ticks. |
| [footstep_workshop](engine/example/footstep_workshop.py) | Walk from wood onto metal with A/D. Each clip event plays the sound for the supporting surface. E mutes the Effects bus while Music continues. Projects select their clips with `Locomotion` and can set `audio.bus("Effects").volume` for both current and future sounds. |
| [pause_workshop](engine/example/pause_workshop.py) | Pause, rebind Jump, change the volume, and restart with the same `--data-dir`. Use `--record route.json` to record the checkpoint course, then `--replay route.json` to reproduce the checkpoint tick and final position headlessly. |
| [distance_workshop](engine/example/distance_workshop.py) | Watch the path and trees as the camera moves. Use `Material(sampling="mipmap")` for receding textures, `sampling="sharp"` for pixel art, and `Material(blend=True, opacity=0.5)` for a translucent surface. `MeshLOD` and `ModelLOD` select details by projected size. The renderer instances compatible repeated placements automatically. |

File-backed LOD currently accepts a single unskinned base primitive. The renderer sorts translucent placements by their centers, so intersecting transparent surfaces may need to be split into separate meshes. [Distance-rendering measurements](profiling/README.md#materials-and-distance-rendering)

## Report assets and export a Windows game

In the generated `project.toml`, list the level JSON paths in `scenes` and additional files your own code opens in `files`. Paths are relative to the project directory. The report follows model, prefab, texture and LOD references and counts shared files once.

```powershell
python -m engine assets my_game
python -m engine export my_game build/my_game
& .\build\my_game\Launch.cmd
```

Use a new output directory for each export. The folder contains the game, the engine, SDL3, the collision DLL, shaders and a private Windows x64 Python runtime. The exporter fetches the pinned CPython embeddable archive and verifies its SHA-256. For offline builds supply the same archive with `--runtime-zip`. [Export acceptance procedure](tests/verify_project_export.py)
