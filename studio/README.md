# Studio workspace conventions

Open or create a game in Projects. Room projects open on the canvas and continuous worlds open on the map. Reopening a project restores the editing location. Use the Windows title bar to move, snap, minimize, maximize, or close Studio.

Choose **Projects > New > Empty 2D project** to start with one empty scene. Name the project, choose an art profile, and select the parent folder. To add a controllable actor, import your artwork, place it in the scene, and set **Inspector > Movement controller** to **Top-down** or **Platformer** with **Driven by** set to **Player**.

The project sidebar has **Hierarchy** and **Files** tabs. The Inspector on the right follows the selection. Open **Animation** for a full-height workbench. Choose **Clips & Poses** to edit an actor, **Controller** to connect states and order transitions, or **Simulate** to test playback and inputs. Use **Back** to return to the actor and its camera position. Open **Split view** to keep a second surface visible.

Use the pop-out arrow in a panel header to open a movable Windows window, or drag the header outside Studio. You can move Animation or just its preview onto a second monitor and continue working on the scene, HUD or shaders in the main window. Click **Dock back** or close the floating window to return the panel. Studio remembers its last position. Choose **Project > Reset layout** to bring all panels back. At smaller window sizes, use **Project sidebar** and **Toggle inspector** to open the side drawers.

| Task | Where to start |
| --- | --- |
| Set the game's opening camera | Pan and zoom to frame your shot in **World**, **Side-view Adventure**, **Side-view Action**, or **Empty 2D**. Click **Set starting view** on the canvas toolbar and save. In adventure games, the camera returns to normal when the player moves. **Reset starting view** restores the default. |
| Design an on-screen display | Open **HUD (Game Interface)** in the sidebar. **Add element** places artwork, text, or a supported live counter. Drag it on the preview and use the Inspector fields to set its size and screen anchor. In a room with player health, **Customize player health** edits the existing readout. **Preview camera in viewport** shows the layout over the game. |
| Move, rename, or copy scene objects | **Room**. Pick the item in the tree or on the canvas. Press **F2** to give it a name, such as **Bike Rack**. Rules and scripts keep using its original ID. To copy the selection, press **Ctrl+C**, then **Ctrl+V** for each copy. **Ctrl+D** duplicates it immediately. |
| Lay out a continuous map, edit districts, or place an instance | **World**. Choose a district, route, prefab, or instance in the Scene Tree and edit it in the Inspector. |
| Bring in art, place it, or revise its source | Open **Art → Library** to import or preview artwork, slice a sprite sheet, or place it in a scene. **Files** also supports dragging artwork onto the canvas and opening its shared source. |
| Change a sprite, import drawn frames, or edit a rig | **Animation**. Select an actor and clip, or choose **Edit animation** from the Scene Inspector. Click a numbered frame to preview it. Clip FPS adjusts the playback speed while preserving relative frame timings. Import individual PNG frames in filename order, or enter the cell width and height to import a sprite sheet in row order. |
| Change behavior | **Gameplay**. Use Mechanics for reusable behavior, Rules for triggers and actions, and **Project Settings** for project values. |
| Fade a building when the player walks behind it | In **Room** or **World**, select the building’s trigger shape and open **Inspector → Events**. Add **Player enters trigger → Fade to opacity** at 70% over 0.2 seconds with **Draw above player while faded** checked. Add **Player exits trigger → Fade to opacity** at 100% over 0.2 seconds. Use **Delete event** to remove a selected event and **Undo** to restore it. |
| Run and check a game | **Playtest**. Check the run target before pressing Play. Use Scenarios, Live Trace, and Issues to investigate behavior. |
| Combine game types | **Multi-Game Links**. Add a continuous world, side-view room, or arena. Pick the starting scene and connect destinations with travel portals. **Edit scene** opens the selected scene in the same viewport. |
| Reuse an enemy or prop | In the Scene Tree, select the parent and **Save branch as reusable scene**. Place the saved scene from **Files**. **Edit source** updates its placements. **Instance overrides** changes one placement. Use **Multi-Game Links → Shared scene sources** to use the branch in other parts of a mixed game. |
| Apply or remove a camera effect | Open **Effects & Shaders** from the sidebar. Under **Room effects**, choose **Add effect** to assign a saved material, or **Remove** beside an applied effect. Choose **Save project** to keep the room changes. |
| Create or edit a shader | Select a material in **Material library**, or choose **New material**. Adjust its parameters or choose a preset. Open **Shader source** to edit HLSL. Use **Preview shader** and **Compile & save** to finish. |
| Check the rendered result | In **Effects & Shaders** or **Lighting & Particles**, choose **Preview camera in viewport**. Use **Compare with editor** to see the difference or **Return to editing** to resume working on the scene. |

Use **Player** for the controlled actor and **Spawn** for its starting location. Asset files can be shared by several instances. Edit the selected instance for placement changes. Edit its source in **Art** to update the shared artwork.

Use a short verb for actions. Advanced controls belong next to the relevant task in named, collapsible sections. Keep the active selection when linking from a rule, asset, animation, or playtest issue. Keep navigation history independent of editing Undo.

Use **Ask Studio** with a selected object, asset, or issue. Related actions also appear in the command finder. A draft keeps its target and opens in the existing review flow. Save and apply remain explicit actions.

These conventions draw from Godot’s [2D workspace](https://docs.godotengine.org/en/stable/tutorials/2d/introduction_to_2d.html), [project organization](https://docs.godotengine.org/en/stable/tutorials/best_practices/project_organization.html), [scene organization](https://docs.godotengine.org/en/stable/tutorials/best_practices/scene_organization.html), [sprite animation](https://docs.godotengine.org/en/stable/tutorials/2d/2d_sprite_animation.html), and [debugging tools](https://docs.godotengine.org/en/stable/tutorials/scripting/debug/overview_of_debugging_tools.html).
