# Engine checklist

Build a reusable Python 2D and 3D engine in `engine/`, backed by SDL3 and our C library through ctypes. Keep `import engine` followed by `engine.run()` as the startup check. Expose optional, typed Python APIs, verify them with strict mypy and keep workshops in `engine/example/`. The game owns its rules and assets in `proj/`.

## 2D engine

- [x] Parented 2D transforms, cameras and pointer conversion share world coordinates with sprites and colliders.
- [x] Layered sprites support atlas frames, culling and instanced drawing on Direct3D 12 and Vulkan. Run `python -m tests.verify_sprites` for pixel and draw-count checks.
- [x] Box and circle queries, kinematic movement and sensor transitions run through the shared fixed-step loop. Format 13 persists authored placements and the Windows exporter discovers their textures.
- [x] Format 14 adds orthogonal tile layers, one-way platforms and fixed-tick sprite clips. Run `python -m tests.verify_tiles` for chunk culling and GPU buffer reuse on Direct3D 12 and Vulkan.
- [x] Liquid creates, edits, validates, playtests and exports the [two-level Bellhop campaign](example/bellhop/game.json).
- [x] Reusable 2D character controllers report contacts and ride moving platforms. Studio can edit, share and activate platformer movement presets.
- [x] The [top-down starter](example/depot/main.py) supports analog movement and linked rooms. Both starters validate destination arrivals and retain progress across room visits.
- [x] Studio can generate and preview project ideas, room layouts, tile and object edits, doors, movement presets, animation clips and artwork. Accepted edits use native project files.
- [x] The [scrolling-room workshop](example/scrolling_room/main.py) runs from a checkout, an installed wheel, or a Windows export.
- [x] The starter games and Studio scenarios use the same fixed-tick rule evaluator. The catalog describes starter events and optional genre providers, and the native debugger can pause before individual rules.
- [x] Moonbase Courier and Bellhop bind the same collectible gate template to different pickups and doors. The editable copies include scenarios and the Windows exports include the referenced sound cues.

## Rollout progress

The 0.17.0 Windows wheel ships the navigation course. The 0.18.0.dev0 development build integrates all six groups. The two open items track a clean Windows export launch and the remaining platform coverage.

### 1. Walkable levels and scene editing

The first four items shipped in 0.17.0. Direct3D 12 and Vulkan matched 340 click-to-move ticks and 610 waypoint ticks. In 0.18.0.dev0, the inspector replay selects and edits one crate, checks undo and redo, saves and reloads, then rebakes and reaches the exit around the blocked doorway. Run `python -m tests.verify_click_to_move`, `python -m tests.verify_navigation` and `python -m tests.verify_inspector`.

- [x] **Stair stepping.** Give the character controller a typed `max_step_height` that the navigation bake can also use. Verify the controller climbs a curb and a staircase with risers at the limit, and stops at a ledge above it.
- [x] **Navigation meshes.** Bake walkable surfaces from static level collision using the character’s width, height, slope limit and step height. Keep `agent.move_to(...)` for named and world-space destinations. Expose the planned route and support named links that can close during play. First verify that an agent reaches a point across a wall through a doorway with no intermediate waypoints. Verify it takes a ramp when the stairs exceed its step limit.
- [x] **Route validation.** Let authors require a route between two named markers for a given character profile in the headless scene validator. Draw walkable surfaces and disconnected areas in the debug view. Verify that a narrow doorway passes for a small character and fails for a wider one, with the profile and both marker names in the diagnostic.
- [x] **Click-to-move workshop.** Put the course in `engine/example/`. Click across the wall to send the character through the doorway, close the gate mid-walk to force a detour up the ramp, then click a disconnected platform and verify `UNREACHABLE`. Replay the course headlessly, on Direct3D 12 and on Vulkan.
- [x] **Scene inspector and transform tools.** Select a placement in the viewport, inspect its collider and edit its local transform by dragging or entering exact values. Move one of two crates from the same prefab one meter along its local X axis. Undo, redo, save and reload. Verify that the selected crate and its collider moved together and that the other crate kept its original pose.
- [x] **Scene editing in the navigation workshop.** Extend the click-to-move workshop in `engine/example/`. Verify the character initially takes the doorway, move a crate into the opening with the inspector, save the scene and rebake navigation. Reload and click the same destination. Verify that the collider blocks the doorway and the character reaches the destination by the detour.

### 2. Physics, platform motion and cameras

The platform workshop reproduced the same 45 physics ticks at 30 and 120 render FPS on both Windows drivers. It checks support surfaces, camera clearance, intermediate display poses and immediate snapping on teleport. Dynamic crates use rotation-locked, world-aligned boxes. Run `python -m tests.verify_platform_physics`.

- [x] **Surface materials for collision.** Assign a typed surface identifier to a collider and expose it on ray hits and character ground contacts. Walk from a wooden floor onto a moving metal platform and verify both queries identify the surface beneath the character.
- [x] **Dynamic rigid bodies.** Expose mass, friction, restitution and impulses through a typed Python API. Push a crate into a second crate and let both settle on the floor. Compare their final poses at 30 and 120 render FPS using the same fixed simulation rate.
- [x] **Spline paths.** Build a reusable curve from four named points and expose travel speed in meters per second. Move a platform along the curve, then reuse it for a camera. Verify that both advance the expected distance along the path each tick, including through bends.
- [x] **Collision-aware third-person camera.** Expose a typed follow target and preferred camera distance. Pull the camera in when geometry obstructs the view and ease it back to that distance when the view clears. Verify the camera stays clear of walls and ceilings while the character backs into a corner and walks beneath a low ceiling.
- [x] **Render interpolation.** Interpolate displayed transforms between fixed simulation ticks. Run a moving platform at 30 simulation ticks per second and render at 120 FPS. Verify intermediate visual poses, identical physics results with interpolation on and off, and an immediate visual snap on teleport.

### 3. Character animation and audio

The footstep tests cover speed relative to moving supports, loop-boundary events, the first footfall on metal and live changes to Effects volume while Music keeps playing. Run `python -m unittest tests.test_footsteps`.

- [x] **Movement-driven animation.** Let projects map their own idle, walk and run clips to character speed relative to the supporting surface. Verify the clips transition as the character accelerates, settle to idle when a wall stops movement, and stay idle while a platform carries a stationary character.
- [x] **Animation events.** Let projects mark named moments in a clip and receive events as playback crosses them. Advance a looping walk clip across two footfalls in one update, including a loop boundary, and verify both fire once in playback order.
- [x] **Audio mixing buses.** Route playback through project-defined groups with independent volume and mute controls. Lower Effects while two positional sounds are playing, then start a third. Verify all three use the new level while Music stays steady.
- [x] **Footstep workshop.** In `engine/example/`, use one walk clip on wood and metal. At each footfall event, have the example choose a sound from the supporting surface and play it through Effects. Verify that the sound changes on the first footfall after crossing onto metal and that muting Effects leaves Music audible.

### 4. Input, menus and persistence

The pause workshop exercises input ownership, focus, replay, checkpoint migration and restored bindings and audio settings. The overlay readback checks that changing 9 HP to 100 HP preserves the right inset after resize. Run `python -m unittest tests.test_pause_workshop` and `python -m tests.verify_overlays`.

- [x] **Input contexts.** Let projects switch between typed gameplay and menu bindings and control which context receives a press. Bind Confirm and Jump to the same gamepad button. Verify that pressing and holding Confirm to resume keeps the character grounded until the player releases the button and presses it again.
- [x] **Portable input replays.** Record a controller session to a file and replay it headlessly in a fresh process. Verify that the character crosses the checkpoint on the same simulation tick and reaches the same final position.
- [x] **Font-backed labels.** Expose a typed label with mutable text, an optional project font atlas and glyph spacing, alignment and wrapping. Replace one FPS example’s numeric sprite display with a label using its existing artwork. Verify that changing `9 HP` to `100 HP` keeps the label aligned to the right inset before and after resizing the window.
- [x] **Buttons and focus navigation.** Support pointer, keyboard and gamepad activation with project-defined styling and focus order. Open a menu with a gamepad, skip a disabled button, switch to the mouse and verify the selected action fires exactly once.
- [x] **Versioned save slots.** Store project-owned progress in named slots and let the project migrate an older save schema. Save at a checkpoint and restore it after a schema change. Interrupt the next write and verify that the last completed save still loads.
- [x] **Persistent player settings.** Save and restore typed input bindings and audio preferences across launches. Rebind an action and change the volume, restart the project and verify that playback uses the saved volume and the action prompt shows the new binding.
- [x] **Pause-and-settings workshop.** Build a runnable menu in `engine/example/` with game-owned pages, wording and art. Pause during movement, adjust a setting with the gamepad, resume with the mouse and verify that gameplay input resumes on the intended frame.

### 5. Materials and distance rendering

On the distance workshop route, both Windows drivers went from 44-46 draws per frame to 5 and from 2,608-2,752 triangles to 900-1,044. A separate check drew 500 crates in one call and verified that editing one preserved the other 499. Frame timings depend on the scene and backend. [Measurements and reproduction commands](../profiling/README.md#materials-and-distance-rendering)

- [x] **Renderer performance.** Compare renderer changes against the [existing frame-time baselines](../profiling/README.md) using the same scene and render backend.
- [x] **Texture mipmaps.** Generate and sample smaller texture levels for distant surfaces through the shared renderer. Keep sharp sampling selectable for pixel art. Move the camera along a checkerboard floor and measure distant frame-to-frame shimmer with and without mipmaps. Verify that a nearby sign stays sharp.
- [x] **Transparent 3D materials.** Support alpha-blended materials in Python and on imported GLB models. View two separated tinted panes in front of an opaque wall from either side of the panes. Verify that both panes contribute color in depth order wherever visible and that the wall occludes objects behind it.
- [x] **Mesh levels of detail (LOD).** Let projects supply alternate meshes and select the appropriate one by projected size. Verify that distant trees use fewer triangles and that small camera movements near a threshold keep the selected mesh stable.
- [x] **GPU instancing.** Draw copies of a shared mesh and material together with independent transforms and tints. Draw 500 visible copies of a single-material crate in one main-pass draw, then move and recolor one crate and verify the other 499 retain their poses and colors.
- [x] **Distance-rendering workshop.** Put a textured path and a row of trees in `engine/example/`. Replay the same camera movement on Direct3D 12 and Vulkan to measure distant texture shimmer and the number of triangles drawn as the trees change detail.

### 6. Project creation and Windows export

The installed engine generates the starter project, reports transitive asset dependencies and exports a self-contained Windows folder. On the development PC the export launched with an empty PATH, rendered its textured model and exercised the packaged collision DLL under Direct3D 12 and Vulkan. A launch on a separate Windows installation without Python is pending. Run `python -m tests.verify_project_export <wheel> <new-work-directory>` to repeat the host check. In the exported folder, `Launch.cmd --verify` runs the texture and collision probe.

- [x] **Project creation command.** From a fresh engine install, run `python -m engine new my_game` and launch the generated two-line `main.py`. Edit the script, rerun the creation command and verify that it preserves the developer’s edits.
- [x] **Asset dependency reports.** List the assets a level needs, the placements and prefabs that reference them, and their total packaged size. Inspect two prefabs that share a texture. Report both reference paths, count the texture’s bytes once and name the affected placements if the file is missing.
- [ ] **Standalone game export.** Export a Windows project to a folder and launch it on a clean machine without a Python installation. Draw a textured model and exercise collision to verify that the export includes the game assets, shaders, SDL library and native collision library.

### Platform validation as hardware becomes available

The native window, SDL keyboard event and textured model/collision replay passed on Windows with Direct3D 12 and Vulkan, and on Ubuntu 24.04 under WSL2 using X11 and Mesa llvmpipe software Vulkan. Linux hardware acceleration and macOS/Metal remain unverified. Run `python -m tests.verify_platform --driver vulkan` on Linux or `python -m tests.verify_platform --driver metal` on macOS.

- [ ] **Platform smoke tests.** As hardware becomes available, build the C library and run the existing window, input and textured-scene smoke tests on Linux/Vulkan and macOS/Metal.

## Completed milestones through 0.16.0

### 1. Open a window from Python

- [x] Select Windows x64, Python 3.12, SDL3, and the SDL GPU API. Use MSVC when the project's C library is added. See the [setup and launch commands](../README.md#run-the-window-demo).
- [x] Create a resizable window and GPU device. Process events in Python, clear the swapchain image to teal, present each frame, and release resources on exit.
- [x] Expose the window through `import engine` and `engine.run()`. Use the same public entry point in the demo.
- [x] **Verify** Launch, resize, minimize, restore, sample the displayed color, close, and relaunch on Windows. Both Direct3D 12 and Vulkan passed. An invalid video driver produced an error naming the failed SDL operation.

### 2. Draw a 3D scene

- [x] Document units, axes, handedness, matrix layout, transform order, and projection in the [geometry demo guide](../README.md#draw-a-triangle-and-two-cubes).
- [x] Draw a triangle and reuse one indexed cube mesh at two positions with a perspective camera, resizing, and depth testing.
- [x] Bundle DXIL and SPIR-V for the tested Windows backends. Include Metal source for future macOS validation. Preserve shader and pipeline diagnostics and release resources before destroying the GPU device.
- [x] **Verify** On Direct3D 12 and Vulkan, capture the centered triangle and the square front face at two window shapes. Compare cube images in both submission orders and confirm identical pixels and correct foreground color at the overlap.

### 3. Call our C library through ctypes

- [x] Check a proposed player bounding box against static wall boxes. Allow face, edge, and corner contact.
- [x] Document layout, count, calling convention, ownership, and results in the [C header](native/collision.h).
- [x] Build the Windows x64 DLL and load it relative to the package. The typed wrapper owns the contiguous wall array and derives its count from its length.
- [x] **Verify** Test empty, separated, touching, and overlapping inputs against the compiled library. Verify the missing-library path and build instructions at room startup.

### 4. Make the room interactive

- [x] Store scene objects and their transforms. Run input, simulation, and rendering in a documented order. Use a fixed simulation step and limit catch-up after a pause.
- [x] Map keyboard input to typed actions, distinguish presses from held actions, and clear input when the window loses focus.
- [x] Bind mouse and gamepad buttons to typed actions. Support click-to-capture two-axis mouse-look, Escape release, camera-relative movement, analog sticks, and gamepad hot-plug.
- [x] Add a player and a camera to the room. Use the native collision query through the Python wrapper when applying movement.
- [x] **Verify** Replay the wall approach and slide at 30 and 120 FPS. Both Windows drivers produced identical endpoints across caps, with no wall overlap. Switching windows cleared the held keys, and a fresh press moved the player after returning. [Live replay results](../profiling/README.md#live-movement-and-focus-replay)

### 5. Load a room from game-owned assets

- [x] Load the playable room from editable JSON with named cube groups, colors, player spawn, and shared render/collision positions. Diagnose invalid fields before opening a window.
- [x] Place a named hinged door, support custom mesh and box collider offsets, and share a live hinge transform between rendering and native collision. Verify crossing in both directions with keyboard and virtual gamepad on Direct3D 12 and Vulkan.
- [x] Load a static GLB mesh by name from the room file. Verify the imported door handle renders at the latch in both poses and the player can cross in both directions.
- [x] Resolve model references against the room's asset directory, support a project override, and report the room field and file path for a missing or malformed model.
- [x] Load a PNG referenced by the room and display it on both faces of the hinged door. Compare rendered lettering with the source image on Direct3D 12 and Vulkan.
- [x] Release decoded surfaces, staging buffers, sampled textures, and samplers on scene exit and after a failed upload.
- [x] **Verify** Launch the room from a different working directory. Repeated loads, a missing PNG, and an interrupted texture upload returned the tracked native handle counts to baseline on both Windows backends.

### 6. Prove the engine can host a game

- [x] Extend `engine.run()` with objects, an optional game update, controls, camera, and project asset directory. Verify the two-line startup and an update-only window.
- [x] Launch the standalone cargo sample from an unrelated working directory on Direct3D 12 and Vulkan. Render its own textured model and move it into native collision bumpers using keyboard and virtual gamepad input.
- [x] Follow the documented setup and native build in a clean source copy (the workspace had no Git metadata). All 41 tests and strict type checking passed. Record the textured room at 960 × 540 on Direct3D 12 and Vulkan. [Hardware, frame times and reproduction commands](../profiling/README.md#textured-room-on-windows)
- [x] **Verify scene cleanup.** Ran the standalone cargo scene four times per driver in one Python process on Direct3D 12 and Vulkan. Tested an SDL quit event, an update calling `engine.request_quit()`, and relaunch after an update raised an exception. Each run released all tracked native handles and shut down its SDL subsystems.

### 7. Build out the reusable engine

- [x] **3D transforms and cameras.** Meshes, colliders, camera orientation and parent-relative attachments share pitch, yaw, roll and scale. On Direct3D 12 and Vulkan, doubling a panel's X scale increased its rendered width from 106 to 212 pixels. A camera attachment kept the same screen bounds at pitches of 0, +40 and -40 degrees. Tests also cover looking straight up and down.
- [x] **Fixed-step simulation.** The public loop accepts a fixed rate and catch-up limit. Presses and mouse deltas survive frames with zero steps and are consumed on the first step. Held input remains available each step. The room's 30/120 FPS wall and focus replay produced identical endpoints on both drivers.
- [x] **Scene changes during play.** Add or remove objects through `Scene` and switch live scenes with `SceneManager`. Tests track shared mesh and texture ownership through removal, last release and re-entry.
- [x] **Collision queries and movement.** Native ray and swept-box queries return the nearest collider, distance, normal and contact position. The workshop selected a mesh at 3.50 m and stopped a 20 m sweep after 2.63 m at a 4 cm barrier.
- [x] **Lighting and materials.** The shader accepts generated or imported vertex normals and transforms them for nonuniform scale. On both drivers, a rotated panel's green channel measured 153 with directional lighting and 255 with its unlit material.
- [x] **Audio and screen-space UI.** The workshop plays its own WAV and draws anchored text. Both drivers released every opened playback stream. GPU readback showed the same bottom-right glyph pixels relative to the corner at 960 by 540 and 700 by 460. [Run the workshop](../README.md#engine-workshop)

### 8. Next ten core engine milestones

Keep `import engine` followed by `engine.run()` as the startup compatibility check. Expose new capabilities through optional, typed Python APIs, check them with strict mypy, and keep runnable demonstrations in `engine/example/`.

- [x] **1. Scene lifecycle.** Scenes accept `on_enter`, `on_update` and `on_exit`. A → B → A took three ticks and one window on both Direct3D 12 and Vulkan. Each entry received exactly one exit.
- [x] **2. Simulation pause, resume and single-step.** `Simulation` controls fixed ticks while `on_frame` continues to accept input. The pause test draws eight frames, advances one requested tick and resumes without consuming 600 seconds of paused time.
- [x] **3. Headless scene execution.** `run_headless` takes a tick count and optional input snapshots. The same three-tick replay produced identical press edges, positions and callback order headlessly and on both Windows GPU drivers.
- [x] **4. Stable scene entity handles.** `Scene.add` returns an `Entity` for each placement. Tests remove one of two identical placements and reject expired and foreign handles.
- [x] **5. Dynamic collision membership and filtering.** Register static or moving colliders with layer bits and remove them by registration. Tests check filtered overlap, nearest ray and sweep hits before and after removal.
- [x] **6. Camera projection settings.** Perspective supports vertical field of view and clipping distances. Orthographic supports view height and clipping distances. After a resize to 700 × 460, equal cubes measured 149 and 70 pixels wide in perspective and 92 pixels each in orthographic view on both drivers.
- [x] **7. Asset preloading and reload.** Preloaded groups survive scene changes. Reloading one PNG updated two live model instances on both drivers. Pixel readback matched the last good image after decode and GPU transfer failures. The failure test also counts releases of temporary GPU resources.
- [x] **8. Versioned scene files.** Format 1 round-trips model references, shared transforms, camera projection and layered colliders from another working directory. An unsupported version fails before a scene switch. [File format](../README.md#live-assets-and-scene-files)
- [x] **9. Python/C binary compatibility.** The loader checks the ABI version and native sizes and field offsets for all four exchanged structures. A compiled ABI 0 DLL failed with the rebuild command before any query ran.
- [x] **10. Installable engine package.** Built the Windows x64 wheel with the typed API, shaders, SDL3 and collision DLL. Fresh environments outside the checkout opened the two-line window, drew three indexed cube frames and passed a native overlap query on Direct3D 12 and Vulkan. [Build and verify the wheel](../README.md#install-the-windows-x64-wheel)

### 9. Movement, debugging and animation

- [x] **Move and slide.** Swept movement returns a reachable position, contacts and traveled path. Tests slide a box along an oblique wall, stop it in a corner and sweep 500 meters against a wall 2 centimeters thick.
- [x] **Collision debug drawing.** Toggle live box outlines, rays, swept paths, contact markers and normals. GPU readback on Direct3D 12 and Vulkan matched the native box after translation and rotation. Disabling the overlay left a uniform background in the debug-only scene.
- [x] **Transform hierarchies.** Parent a camera to a rotating mount on a moving platform, and detach while preserving world pose. Hierarchies round-trip through format 2. The native ABI 2 queries use transformed edge directions and face normals for skewed boxes.
- [x] **Typed axes and runtime rebinding.** Read WASD and analog movement through one action. A live SDL virtual gamepad produced partial deflections of +0.390 and -0.085 across a change from left to right stick.
- [x] **Transform animation clips.** Play, pause, reverse, loop and seek local transform keys. A 40-tick input replay matched the platform and camera matrices on every tick headlessly and on both GPU drivers. Run `python -m tests.verify_motion` to repeat the comparison. [Motion workshop](../README.md#movement-collision-inspection-and-animation)

### 10. Kinematic character controller

- [x] **Grounding, gravity and jumping.** An upright box reports its world position, vertical velocity, walkable ground normal and supporting collider. Projects supply horizontal velocity and jump input each tick.
- [x] **Slopes and ledges.** The configurable slope limit includes the boundary angle. The controller stays grounded going both ways on a 30-degree ramp and slides down a 55-degree face with a 45-degree limit.
- [x] **Moving platforms.** A passenger follows translation and rotation through parent transforms, stays upright on a tilted platform and stops against other walls. Jumping, stepping off or removing the supporting collider releases it.
- [x] **Workshop acceptance.** The character drops onto a platform two meters above the floor, jumps into a low beam, lands on the moving platform and walks off onto the lower floor. All 160 recorded position, velocity, ground-normal and support states matched headlessly, on Direct3D 12 and on Vulkan. [Run the character course](../README.md#walk-and-jump-on-colliders)

### 11. Triggers, checkpoints and complete levels

- [x] **All-hit box queries.** Return typed registration handles in insertion order with layer filtering, optional trigger inclusion and live transformed boxes.
- [x] **Nonblocking trigger volumes.** Track each character independently along its resolved path. Tests cross a thin volume twice in one jump, stand inside for 60 ticks, slide past a wall and filter player-only triggers.
- [x] **Named scene markers.** Format 3 saves oriented markers and triggers with shared transform references. A level can require named spawns and report a missing marker before activation.
- [x] **Complete level switches.** Switch scene, camera, assets and collision together. Exercise a missing destination and a failed GPU upload, then retry using the same manager and window.
- [x] **Workshop acceptance.** Dash across a 4 cm checkpoint in one tick, respawn on the upper platform and exit to a second level with a different camera and texture under the same asset filename. The 212-tick replay checks the transition draw on Direct3D 12 and Vulkan. [Run the checkpoint course](../README.md#cross-a-checkpoint-and-switch-levels)

### 12. Named placements, prefabs and scene validation

- [x] **Named scene objects.** Assign an optional scene-local name, recover its typed `Entity` handle and round-trip names in scene format 4.
- [x] **Reusable prefabs.** Place a file-backed model, optional box trigger and marker together. Move, tint or remove a single instance while sharing the mesh and texture with other instances.
- [x] **Headless validator.** Check scene files, nested prefab asset references and required names. Return a failing exit status with the file, placement and missing reference.
- [x] **Workshop acceptance.** The checkpoint and exit use one gate definition. Tests move one gate, save and reload both, then cross each and verify that only its callback fires. [Author and validate a prefab level](../README.md#named-placements-and-reusable-prefabs)

### 13. Multi-part static models

- [x] **GLB hierarchy and typed part lookup.** Import the selected scene and its authored local transforms. Move a named part on one placement while sharing the mesh buffers across placements.
- [x] **Materials per primitive.** Render opaque base colors and embedded PNGs. Share decoded images and GPU textures across instances and apply each texture's base-level filter and wrap modes.
- [x] **Model validation.** Diagnose invalid child, material and texture references with the scene placement, GLB and node. Check game-required parts from the command line.
- [x] **Two-gate acceptance.** Open and close one striped bar while both frames and the other bar stay still. Direct3D 12 and Vulkan matched 128 headless poses. [Run the workshop](../README.md#import-and-move-a-multi-part-model)

### 14. Authored model animation

- [x] Import named GLB translation, rotation and scale tracks with independent key times, STEP sampling and LINEAR interpolation. Convert quaternion keys to engine coordinates and interpolate along the shortest arc.
- [x] Play clips per placement with typed pause, seek, reverse and loop controls. The active scene advances each player on simulation ticks.
- [x] Validate required clips in Python and with `--require-clip PLACEMENT CLIP`. Report malformed channels and samplers with the scene, placement and GLB.
- [x] Reverse the left gate midway, fully raise it and lower it again. Verify native collisions on both bars and replay all 128 poses headlessly, on Direct3D 12 and on Vulkan. [Play an authored GLB clip](../README.md#play-an-animation-from-a-glb)

### 15. Solid colliders on model parts

- [x] Author named boxes in prefab format 2 or call `level.attach_box` on a named placement. Define bounds, center and collision layer in local coordinates.
- [x] Keep each placement’s registrations independent. Scene format 5 saves runtime attachments and removed prefab boxes, and removing a placement clears its colliders immediately.
- [x] Resolve live bindings by GLB part name on reload. Test missing and ambiguous parts, a failed GPU upload and a successful retry across levels sharing an asset directory.
- [x] Replay the gate reversal, open and close the lane, then remove the right gate on tick 120. Check native ray hits on the removal tick and compare all 128 headless, Direct3D 12 and Vulkan poses. [Author model part colliders](../README.md#attach-solid-colliders-to-model-parts)

### 16. Camera picking, target focus and interaction prompts

- [x] Pick by center reticle, logical window point or world-space ray. Preserve registration identity and model ownership through layer filters and ordinary wall occlusion.
- [x] Record pointer, viewport, active device and quick clicks for headless input replay. Build perspective and orthographic rays with the drawable aspect and parented camera transform.
- [x] Track focus automatically or drive an independent tracker in Python. Emit enter and leave events on target changes and clear removed targets. Resolve action labels from the current bindings and input device.
- [x] Operate either gate with the mouse or gamepad. Highlight the nearest pick and show its name and distance in the debug overlay. Verify the moving bar, live rebind, obstruction, removal and resize on both Windows GPU backends. [Use picking and focus](../README.md#pick-an-object-and-follow-target-focus)

### 17. Rendering, input and audio in 0.10.0

- [x] Batch static mesh geometry and cull draws against the camera frustum.
- [x] Render directional shadow maps and anchor overlays to the viewport.
- [x] Capture relative mouse motion on both axes and loop independent named audio channels.

### 18. Engine releases and acceptance workshops

- [x] 0.11.0 adds static triangle-mesh collision and named GLB collision geometry. [Ramp workshop](example/mesh_collision_workshop.py)
- [x] 0.12.0 adds positional audio, named-part emitters and independent voice controls. [Sound workshop](example/spatial_workshop.py)
- [x] 0.13.0 prepares authored and procedural regions in the background and stages GPU uploads on the render thread. [Region workshop](example/region_workshop.py)
- [x] 0.14.0 adds masked materials, point lights and spotlights. [Lighting workshop](example/lighting_workshop.py)
- [x] 0.15.0 renders skinned models and blends clips per placement. [Skeletal workshop](example/skeletal_workshop.py)

### 19. Character navigation in 0.16.0

- [x] Connect floor markers in Python or scene format 9. Find a least-cost route with A* and edit bidirectional traversal costs or gate availability at runtime.
- [x] Send a typed navigation agent to a marker or world position. Follow the route with the character controller and report arrival, disconnection or physical obstruction.
- [x] Draw the remaining route, close the shortcut while the walker is using it, cross the ramp and reach the exit. Close both routes on the return trip and check that the walker stops. [Navigation workshop](example/navigation_workshop.py)
- [x] Replay 610 simulation ticks headlessly, on Direct3D 12 and on Vulkan. Both drivers matched the character positions, routes and statuses. Pixel readbacks confirmed the detour line was visible. Reproduce with `python -m tests.verify_navigation`.
