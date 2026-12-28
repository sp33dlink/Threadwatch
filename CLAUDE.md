# Threadwatch: local Matter viewer

A local-only web dashboard for Matter (mostly Matter-over-Thread) devices. It runs next to the
Open Home Foundation **Matter(.js) Server**. Nothing goes to the cloud; the only outside request is the daily update check (GitHub's latest release, off in Settings → Updates).

The devices stay in the ecosystem they were set up in; Threadwatch joins as an additional Matter controller
("multi-admin"). A device is added with a pairing code that the ecosystem app shows when the device is shared
with another Matter app. So far only tested with Google Home as the ecosystem.

## Files

| File | What it is |
|---|---|
| `web/` | The whole UI: `index.html`, `style.css` and vanilla JS ES modules in `web/js/` (one per topic, started by `main.js`). No build step in development: the helper serves the folder as is. It talks to the Matter server over WebSocket and to the helper over `api/*`. |
| `scripts/build.mjs` | `npm run build`: release build in `dist/` (not committed) with esbuild: the page bundled into one `matter-viewer.html`, the helper bundled with `automations.mjs` and `web/js/autocore.js` into one `matter-viewer-server.mjs`, all minified without comments, and `demo/` minified. The helper serves `matter-viewer.html` when it finds one next to itself, else `web/`. Used by the Docker image, the release archive and the Pages demo. |
| `matter-viewer-server.mjs` | The helper ("companion server"). It uses Node built-ins only (`node:sqlite`, global `WebSocket`, `node:http`) and has no npm dependencies. |
| `automations.mjs` | The automation engine, run by the helper (see Automations below). |
| `web/js/autocore.js` | Pure automation logic shared by the page and the helper: formulas, device values and actions, validation. No DOM, no imports. |
| `demo/matter-demo.mjs` | Simulated Matter server with the demo devices (from `demo/devices.js`). Started by `--demo`. |
| `demo/seed.mjs` | Fills a demo database with rooms, history, offline periods and battery changes. |
| `demo/build-site.mjs`, `demo/web/backend.js` | Browser-only demo for GitHub Pages (`site/`, not committed): the page plus `devices.js` as the WebSocket and `backend.js` answering `api/*` from data recorded from `--demo` at build time (timestamps moved to the present on load). |
| `test/harness.mjs`, `test/cdp.mjs` | Start the helper in demo mode on a test port; drive headless Chrome over the DevTools protocol (no npm packages). |
| `test/unit/` | Unit tests (`node --test`) for the page's pure logic. `dom.mjs` is a do-nothing DOM so any `web/js` module can be imported in Node. |
| `test/smoke.mjs` | API, access rules and page check. `THREADWATCH_DIR=dist` runs it against the release build. `npm test` runs the unit tests, then this. Both run in CI, also against `dist/`. |
| `test/screenshots.mjs` | `npm run screenshots`: README images in `docs/screenshots/`. |
| `Dockerfile`, `compose.yaml` | Container image (Linux, host networking). Data in `/data`. |
| `data/` | **Matter controller identity (fabric keys). Never commit, never delete.** |
| `viewer-data.sqlite` | The helper's database: settings, history, offline log, battery summaries. Never commit. |

## Running

```bash
node matter-viewer-server.mjs --matter --lan   # starts matter-server too; viewer at http://localhost:5581
```

- Requires Node 22.13+.
- **Matter server source** (Settings → General, `/api/matter`, kv `matter-source`): `integrated` (the helper spawns matter-server, below), `ha` (Home Assistant: `ws://<host>:5580/ws`, a port may be given with the host) or `manual` (any `ws://` address). A PUT first checks that a Matter server answers (`probeMatter`), then `applySource` stops/starts the integrated server, drops the old connection, the page's proxied sockets and the node list. The saved choice wins over `--matter`/`--matter-ws`, which only set the first one. Not in demo mode.
- **Data** (Settings → Data): `/api/data/export` (one JSON file: config, samples, events, battery_changes), `/api/data/import` (replaces them; the Matter server choice and the LAN password stay) and `/api/data/delete` (device data: tables plus `DEVICE_KEYS` of the config; rooms list and general settings stay). Before a switch, the Matter server option shows a notice linking there, but only when data exists (`/api/matter` → `hasData`, `hasDeviceData()`).
- **First run** (`/api/status` → `firstRun`): no Matter server saved in Settings, no devices in the server in use and no data. The page then opens Settings → General with a welcome. Closing Settings (or a switch) saves the current choice (`POST /api/matter/confirm`), so it opens only once. Never in demo mode.
- `--matter` spawns `npx matter-server --storage-path <--storage, default ./data> --primary-interface <iface> --listen-address 127.0.0.1`.
  - `<iface>` is `--iface`, else the interface with the default route (`defaultIface()`: `/proc/net/route` on Linux, `route -n get default` on macOS/BSD). If none is found, the flag is left out.
- The real Matter server listens on `ws://localhost:5580/ws`.
- Access:
  - Without `--lan` the helper binds to 127.0.0.1 only.
  - With `--lan` it binds to all interfaces. Other devices open `http://<hostname>.local:5581` and log in with a password, which is generated on the first `--lan` start, printed once and stored only as a scrypt hash in `kv` (`lan-auth`). `--reset-password` makes a new one and logs out all devices.
  - Requests from this computer (loopback) need no password.
  - Every request must be addressed to one of the computer's own names (guard against DNS rebinding). Non-GET requests and WebSockets need `Origin` = `Host`.
  - The page reaches the Matter server only through the helper's `/ws` proxy. The Matter server itself stays on 127.0.0.1.

## Testing without touching real devices: demo mode

`--demo` starts `demo/matter-demo.mjs` on a free port and uses a throwaway database in the temp folder, filled by `demo/seed.mjs` and deleted on exit (`VIEWER_DB` is ignored; `--db FILE` keeps one and fills it only if new). It can't be combined with `--matter` or `--matter-ws`. `/api/status` reports `demo: true` and the page shows a **Demo** chip in the header.

`npm test` runs the unit tests and the smoke test (helper in demo mode on 5691). To click around next to the real helper, use another port. This never uses the real `viewer-data.sqlite` or port 5580.

```bash
node matter-viewer-server.mjs --demo --port 5591
# open http://localhost:5591
```

The demo server reads these environment variables (they pass through the helper):
- Command handling: `DEMO_DELAY_MS=1500` (every answer arrives late) and/or `DEMO_SILENT=9` (node 9 never answers commands, pings or writes).
- A freshly started Matter server: `DEMO_RECONNECT_MS=3000` (all nodes come back after 3 s) and optionally `DEMO_STAY_OFFLINE=7` (node 7 stays down). Pass `--offline-grace 8` to the helper to see the grace period end quickly.

**Browser-only demo** (https://sp33dlink.github.io/Threadwatch/): `node demo/build-site.mjs` builds it into `site/`; `npm run demo:web` (`demo/preview-site.mjs`) builds and serves it at http://localhost:5592/Threadwatch/ to check it before a release; `.github/workflows/demo.yml` deploys it on every `v*` tag or by hand. There `/api/status` reports `demo: "web"` (the Demo dialog and Settings adapt). If the page starts using a new `api/*` route or response field, add it to `demo/web/backend.js` too. The periodic demo updates live in `demo/devices.js` so both demos behave the same.

When opened through the helper, the page uses the helper's Matter server (`/api/status` → `matterWs`).
A page on 5591 therefore always talks to the demo devices.

## Architecture notes and rules

- **Matter data model:** a node has endpoints; each endpoint has clusters; each cluster has attributes, commands and events.
  - Attribute keys are `"endpoint/cluster/attribute"` in decimal, e.g. `"1/6/0"` is OnOff.
  - Struct fields are keyed by field id as a string (`"0"`), and code also accepts the field name.
- **WebSocket API** (python-matter-server compatible):
  - Messages are `{message_id, command, args}`.
  - Commands used: `start_listening`, `device_command`, `write_attribute`, `read_attribute`, `commission_with_code` (with `network_only: true`), `interview_node`, `ping_node`.
  - Events used: `node_added`, `node_updated`, `node_removed`, `attribute_updated` (data `[node_id, path, value]`), `node_event`, `thread_diagnostics_updated`.
  - JSON may contain 64-bit integers. Both files have a bigint-safe `parseJSON`; keep using it.
- **Settings** (rooms, groups, names, hidden endpoints, dashboard order, hidden card values, recorded values, history length):
  - Stored by the helper in the `kv` table as one JSON (`config`). The page's `SHARED_KEYS` lists what is synced.
  - Without the helper (page opened as a file), they fall back to localStorage.
- **History stores changes only.** A new row is written only when a value differs from the last stored one; nothing is repeated periodically. The chart draws step lines (each value holds until the next change).
- **Time slots:** `/api/history` returns one point per time slot: `[first ts, value after the slot's last change, low, high]`. It also returns `offline` intervals from the events log.
- **Offline periods** are drawn as a red tinted area plus a red dotted line.
  - A freshly started Matter server lists every node as unavailable until it reconnects. So after (re)connecting, the helper logs "offline" only for nodes still unavailable after `--offline-grace` (default 180 s), dated back to the connect time.
  - `availability()` skips a state that is already the last one logged.
- **Battery:**
  - Every device's `*/47/12` (BatPercentRemaining, in half-percent units) is recorded automatically and never pruned.
  - A jump of ≥ 10 % that holds for 24 h counts as a battery change. The old battery's drain rate and lifetime go into `battery_changes`, and its raw rows are deleted.
  - A new battery uses the previous battery's rate until it has ≥ 7 days and a ≥ 2 % drop of its own.
- **Retention:** a rolling window of `config.keepDays` (default 365) covering samples and events. Battery rows are excluded.
- **Automations** (Automations tab, `web/js/automations.js`; run by the helper in `automations.mjs`, so they work with no page open):
  - Stored in the `automations` table (one JSON per row, migration 3), not in the config, because the page PUTs the config whole. Runs are logged in `automation_runs` (last 30 per automation, also pruned by `keepDays`). Export/import include them (`automations` in the export; an export without the field keeps the current ones); deleting device data deletes them, as they name devices by number.
  - An automation: `triggers` (any fires: `value` = a device value starts to match, optionally `for` a while, or `op: "change"`; `button` = a Switch-cluster press from `node_event`; `time`), `conditions` (`match` all/any: value, time of day, formula), `vars` (device value or formula, worked out in order when it starts), `steps` (device action on a device endpoint `"node/ep"` or a group `"g:<id>"`, wait, wait until, set a variable, continue only if) and `mode` (`restart`: a new trigger stops a waiting run and starts over; `single`).
  - Triggers fire on a change only: `prime()` notes what matches now (start, save, reconnect) without firing. `online` stays unknown until the device has been seen online (a freshly started Matter server lists everything as offline). Conditions are checked before a running sequence is stopped, so a trigger whose conditions fail never cuts a run short.
  - `autocore.js` is the single source for formulas (a safe Pratt parser, no `eval`; `compile`, `evaluate`, `FUNCS`, `BUILTINS`), device values in readable units (`nodeProps`, `propValue`: °C, %, lx, K …), actions and their Matter commands (`nodeActions`, `actionOps`), button presses (`nodeButtons`, `pressOf`) and `normalize()`, which both the editor (before saving) and the helper (`PUT /api/automations/:id`) run. Add a new value or action there, not in the page or the helper.
  - The helper sends its own commands to the Matter server with `call()` (message ids `a-<n>`), with the same per-device timeout as the page's actions.
  - API: `GET /api/automations` (with each one's `state`: running, last run, last skip), `PUT|DELETE /api/automations/:id`, `POST …/:id/run` (Run now: skips the conditions), `POST …/:id/stop`, `GET …/:id/runs`.
  - The view rebuilds only on purpose (`AU.dirty` / `rerender()`); device updates refresh only the `data-live` elements (live values, formula previews), so typing is never interrupted. `main.dataset.view` tells `render()` what is showing.
  - The browser-only demo stores automations in memory and doesn't run them. The simulated Matter server sends device changes to every connection (`_broadcast`), like a real one, so the page sees what the helper's automations do.
- **Web interface link** (link chip on the card after the connection chip, `webuiChipHtml`; row in the panel's Network box; `web/js/webui.js`): the helper tries `http://<address>/` for the addresses in the device's `0/51/0` (IPv4 first, then IPv6; link-local, Thread mesh-local from `0/53/5` and RLOC/ALOC skipped), all at once, 2.5 s each; any answer below 500 counts. It checks every device a few seconds after connecting, when one is added or comes back, then hourly, trusting a result for 6 h (none: 1 h), and keeps them in kv `webui` (cleared on a server switch, data delete or import). `GET /api/webui` → `{node: url}` for the cards (the page reloads it every 5 min); `GET /api/webui/:node` → `{url}` checks again when the panel opens (after 5 min). In demo mode the Shelly plug (node 14, IPv4 127.0.0.1) answers on the simulated Matter server's port with `demo/device-page.html`; the browser-only demo links to a copy (`device.html`).
- **Database migrations:**
  - Append a new step to `MIGRATIONS` in `matter-viewer-server.mjs`. Never edit or reorder old steps.
  - The database tracks its version in `PRAGMA user_version`.
  - The helper backs up `viewer-data.backup-v<N>.sqlite` before migrating.
  - The helper refuses to start against a newer database.
  - Settings-format changes go in `CONFIG_MIGRATIONS` (`config.schema`).
- **UI conventions:**
  - Modules: each `web/js` file imports what it uses and exports what others use. An imported binding can't be assigned, so shared `let` state changes through a setter in its own module (`setBackend`, `setDragging`, `resetGraphLayout`) or lives on `S`. Code that runs at module load must not use another module's `const` (import cycles); put it in a function or in `main.js`. Tests reach the page only through the DOM and `api/*`, never through page globals (there are none).
  - Render by rebuilding HTML strings and handling events by delegation (`data-act`).
  - Actions (commands, writes, identify) wait at most `cmdTimeoutS(k)` seconds: per device (device panel → Settings, `prefs.nodeTimeout`), else global (Settings → Actions, `prefs.cmdTimeout`), default 5. Ping is a diagnostic with its own `PING_TIMEOUT_S`.
  - State changes are never optimistic: a switch flips only after the device confirmed; `busy()` shows the spinner meanwhile.
  - Chip tooltips: hover shows them; a click on the tooltip or the chip pins it (× in its corner). Pinned tooltips, dialogs and the device/group panel each push a history entry (`layerOpened`/`layerClosed`), so Back closes the top one.
  - Never use `prompt()`, `confirm()` or `alert()`: some embedded browsers don't support them. Use `askText()` or a modal.
  - Clicking the device name in its panel opens `openDevice()`: name (`aliases`), type (`nodeType`, the "Group by Type" section) and icon (`nodeIcon`), stored only in the viewer's settings. The panel's Settings box holds room, group and the action timeout.
  - Don't re-render during a slider drag, a drag-and-drop or while a select has focus (there are guards).
  - The dark and light themes use CSS variables. Charts are hand-built SVG, single series, with no legend.
  - The footer (sticky at the bottom) shows the versions in the middle (logo and name, then its version from `/api/status` → `version`, matter-server and matter.js split from the server's `sdk_version` by `serverVersions`) and the node count on the right. The version comes from `scripts/version.mjs` (`buildVersion`): the released commit (tag `v<package.json version>`, no local changes) shows that version, anything else `<next patch>-PRE-<n>`, where n = commits since the release + 4 per day since it (one per 6 h; +1 for local changes). The release build bakes it into the helper; Docker builds have no `.git`, so pass it as `--build-arg THREADWATCH_VERSION=…`. A pre-release comes before its release in the update check (`isNewer`).
  - Update check: the helper asks GitHub for the latest release at start and once a day (`checkUpdate`, not in demo mode, off with `config.updateCheck === false`); `/api/status` → `update: {version, url}` shows as a link to the releases list right after Threadwatch's version in the footer; without an update, logo, name and version link to the repository. The page refreshes the status hourly. `UPDATE_URL` points it elsewhere (the smoke test uses a local stand-in).
  - When the Matter server can't be reached, the header says only "Not connected" (the error is its tooltip and is shown on the connection screen).
  - Status colors are only `--ok`, `--warn` and `--bad`. Link quality (Wi-Fi signal, Thread links) uses five steps: those three plus `--okwarn` and `--warnbad` in between (`SIG_VAR`, `THREAD_SCALE`, `WIFI_SCALE`).
  - Blinds hide their (useless) On/Off cluster.
  - Any filter other than All lists devices flat (no rooms, no groups). "Battery warnings" and "Weak connection" sort worst first and show focused cards built from the same `batteryBodyHtml` / `linkBodyHtml` as the chip tooltips.
  - Battery warnings (`batteryWarnings`): runtime under 30 days (orange, red under 10: `runtimeClass`) and a new battery draining ≥ 1.5× faster than the previous one (`drainCompare`). They show next to the battery in its chip, colored in the tooltip and the panel, and put the device in the "Battery warnings" filter (`hasBatteryWarning`, which also includes a low level).
  - Offline cards: everything grey and faded alike (switch included), only the Offline chip keeps its color; a group whose members are all offline gets a disabled switch.
  - Lights don't show "State" on cards; the switch shows it. The divider and chips sit at the bottom of the card (`.meta{margin-top:auto}`).
  - Color: a color is `{h, s}` or `{ct}` (mireds). `lightColor()` reads it by ColorMode and ignores impossible values (some lights report a 0–65279 range or 65279 while showing a color: `validMireds`). `applyColor()` sends white as a temperature and colors as hue/sat (or xy), switching the light on first. The panel shows a color circle that opens the picker (`openColorPicker`: wheel, white tones, presets in `prefs.colorPresets`: `{all}` or a per-light `{group, map}` snapshot). The color temperature slider is in kelvin (warm left) and is dimmed without a value while the light shows a color.
  - UI texts stay ecosystem-neutral (no vendor names in pairing instructions). The exception is the Home Assistant option for the Matter server.
  - Settings (`renderSettings`): categories on the left (a row on top on phones), `S.settingsTab`. Most settings apply at once. Matter server (`connectBlock`): Integrated shows nothing while in use (the logo shows the connection) and a Switch button otherwise; Home Assistant and Manual show Connect only once the address differs from the server in use. Text typed into the address fields survives re-renders (`keepDrafts`).
  - Theme: `prefs.theme` (system, light, dark; this browser only) sets `data-theme` on `<html>`; the dark colors apply for `data-theme=dark` or for a dark device unless `data-theme=light`.

## Git workflow

- `main` always works. Every change goes on its own branch (`feature/…`, `fix/…`).
- Run `npm test` and check the change in demo mode (see above). Then merge into `main` with `git merge --no-ff` and delete the branch.
- After merging, restart the helper (`Ctrl+C`, then run the command again) and reload the page.
- If the UI changed visibly, run `npm run screenshots` and commit the new images.
- Commit messages: short imperative subject; body lists what changed for the user.
