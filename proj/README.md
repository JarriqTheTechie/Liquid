# Liquid

Adrian Vale leaves his shift at First Tide Private Bank with $1,950 in cash and $4.53 million tied up in seven holdings. Their releases take time. Local contacts can secure a berth out of Nassau while the bank investigates and the client sends people after him.

## First shift

Enter First Tide at the gold marker in Parliament Ward. Choose **Release Marlowe income notes**, then accept **The closing bell**. The first $15,000 clears after three minutes of game time. The compact parked by the bank is yours.

Meet contacts, collect payments and use a bank or safehouse to move money into your departure fund. Complete **Blue Post** and reserve the $14,000 fare to unlock a departure. Additional releases fund better equipment and can change the ending. The map marks your position in mint and the current objective in gold.

## Controls

| Action | Keyboard | Controller |
| --- | --- | --- |
| Walk, drive or steer a boat | WASD or arrows | Left stick or D-pad |
| Sprint | Ctrl | Left shoulder |
| Dodge | Space | A / South |
| Strike | X | B / East |
| Interact, manage vehicle or open inventory | E | X / West |
| Choose and confirm | Up / Down, Enter | D-pad, A / South |
| Cycle nearby locations while outside | Left / Right | D-pad left / right |
| Close a menu or return to the street | Esc or Backspace | B / East |
| City map, mission journal and portfolio | Tab | Back / View |
| Pause in the city | Esc | Start / Menu |

Save under the safehouse menu. The game resumes that checkpoint when launched. The map, conversations, shops and portfolio leave the city clock running. The pause screen stops time. Ending screens let you retry a checkpoint or start again.

## Studio project

Open this directory in Liquid. The native game reads the same campaign document as Studio's district map, routes, prefab overrides, mission and encounter data, rules, screens, and balancing controls. Bank, shop and safehouse illustrations are selected by the venue prefab's `interiorArt` field. Visual assets, character rigs and animation graphs remain independent project files.

The Windows export runs through `Launch.cmd`. For a reproducible opening control sequence, run `Launch.cmd --replay replays/opening.json` from the export. The recording enters the bank, releases the first holding, accepts the first mission, drives the starter compact and opens the journal. Add `--capture opening.png` to capture that actual game state at 1920 × 1080. Diagnostic runs use disposable save slots.
