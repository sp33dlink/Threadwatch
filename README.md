# <img src="docs/logo.svg" alt="" height="34" align="top"> Threadwatch [![Latest release](https://img.shields.io/github/v/release/sp33dlink/Threadwatch?label=release&color=2f6fed)](https://github.com/sp33dlink/Threadwatch/releases/latest)

**See what your Matter devices are really doing.** Which battery dies next, which Thread link is weak, which sensor dropped offline three times last night. Threadwatch is a local dashboard that answers this and records it over time, without a cloud and without moving your devices out of the app they are set up in.

**[Try the live demo →](https://sp33dlink.github.io/Threadwatch/)** It runs entirely in your browser with simulated devices.

![Dashboard in dark mode](docs/screenshots/dashboard-dark.png)

Smart-home apps tell you whether a light is on. Threadwatch joins your devices as an **additional Matter controller** (Matter calls this *multi-admin*), so everything keeps working in your existing app, and watches them from a computer on your home network. Everything it records stays on that computer.

## Features

- **Battery life you can plan with.** Percentage inside the battery icon, an estimate of the time left from the measured drain, and an automatic record of each battery change with the old battery's lifetime.
- **Thread link quality.** Role and link quality per device, every neighbour with its signal strength in five steps from *Excellent* to *Very weak*, and whether a sleepy device is asleep or awake right now. Wi-Fi devices show their signal too.
- **Thread network map.** Routers, end devices, border routers and every link between them, colored by quality, with the weak links listed.
- **History.** Record any value (temperature, power, position, battery, …) with one click. Only changes are stored, so a year of data stays small. Charts mark the periods a device was offline.
- **Outage tracking.** When a device went offline, for how long, and how often it dropped in the last week.
- **Focused filters.** *Offline*, *Battery warnings* (low, running out within a month, or draining much faster than the previous battery; shortest time left first) and *Weak connection* (worst first) show just what matters for each problem.
- **Automations.** When a device value changes, a button is pressed or at a set time, check conditions and control devices and groups, with waits and "wait until". Values can be computed with formulas and variables, for example a motion light whose brightness follows the room's brightness. They run in the helper, also while no page is open, and show what each run did.
- **Control.** Lights, plugs, blinds, thermostats and locks, plus groups. A color wheel with white tones and color presets, which can give every light in a group its own color. Switches only flip once the device has confirmed the command, with a timeout you can set globally or per device.
- **Your layout.** Rooms, groups, names, icons and device types, sorted by drag and drop. All of it is stored by Threadwatch only, nothing is written to the devices.
- **On your phone.** Optional access from other devices on your home network, protected by a password.
- **Small.** One HTML file and one Node.js script, using only Node's built-in modules and its built-in SQLite. No build step.

| | |
|---|---|
| ![Device panel with a temperature chart that marks offline periods](docs/screenshots/device-history.png) | ![Thread network map](docs/screenshots/thread-network.png) |
| History with offline periods | Thread network map |
| ![Pinned Thread tooltip with link quality per neighbour](docs/screenshots/thread-tooltip.png) | ![Dashboard on a phone](docs/screenshots/phone-light.png) |
| Link quality per neighbour | On a phone |

## How it works

```
 browser / phone ──► Threadwatch helper (:5581) ──► Matter server (:5580, local only) ──► your devices
                     settings, history,           controller identity,                  (Thread via your
                     offline log (SQLite)         subscriptions                          border router, or Wi-Fi)
```

- The **Matter server** is the [Open Home Foundation Matter Server](https://github.com/matter-js/matterjs-server) (built on [matter.js](https://github.com/matter-js/matter.js)). It holds the controller identity and keeps a live subscription to every device. Threadwatch can start it for you, or use one you already run.
- The **helper** (`matter-viewer-server.mjs`) serves the page, passes its WebSocket through to the Matter server, records history, outages and battery levels in `viewer-data.sqlite`, and runs the automations.
- The **page** ([`web/`](web)) is the whole user interface: plain HTML, CSS and JavaScript modules, no framework. Releases bundle it into one minified `matter-viewer.html`.

## Requirements

- **Node.js 22.13 or newer**, or Docker on Linux.
- A computer on the **same network as your devices** (for Thread devices: the same network as your Thread border router, with IPv6 enabled).
- Devices set up in a **Matter ecosystem that supports sharing with other apps** (multi-admin).

> **Tested with:** Google Home as the ecosystem, with Thread and Wi-Fi devices. Apple Home, Amazon Alexa, SmartThings and Home Assistant all support sharing devices with another Matter controller and should work, but haven't been tested yet. Reports are welcome.

## Getting started

### Try it first: demo mode

The quickest way is the [live demo](https://sp33dlink.github.io/Threadwatch/) in your browser. To run the demo on your own computer (no devices needed, nothing real is touched):

```bash
git clone https://github.com/sp33dlink/Threadwatch.git
cd Threadwatch
node matter-viewer-server.mjs --demo
```

Open http://localhost:5581. You get 13 simulated devices with a week of history, an offline device, a weak Thread link and a battery running low. A **Demo** chip in the header reminds you. Everything you change goes to a throwaway database that is deleted when you stop the server.

### Option 1: with its own Matter server (Node.js)

```bash
git clone https://github.com/sp33dlink/Threadwatch.git
cd Threadwatch
node matter-viewer-server.mjs --matter
```

Open http://localhost:5581. The first start downloads the Matter server through `npx`. Its controller identity is stored in `./data`.

Instead of cloning, you can download `threadwatch-<version>.tar.gz` from the [releases](https://github.com/sp33dlink/Threadwatch/releases): the same program, minified, started the same way.

### Option 2: with a Matter server you already run

Threadwatch works with any Matter server that speaks the python-matter-server WebSocket API, for example a standalone Open Home Foundation Matter Server or the one of Home Assistant. Start Threadwatch without `--matter`, open **Settings → General** and choose the Matter server:

- **Integrated:** Threadwatch's own (the same as `--matter`).
- **Home Assistant:** enter Home Assistant's address, e.g. `homeassistant.local`. Threadwatch connects to port 5580 there. With Home Assistant OS, the Matter integration runs the **Matter Server** add-on, which keeps this port closed: open the add-on, go to **Configuration → Network** and enter `5580`. Without add-ons (Home Assistant Container or Core) you run the Matter server yourself; it also uses port 5580 unless you changed it.
- **Manual:** any address, such as `ws://192.168.1.20:5580/ws`.

**Connect** checks that a Matter server answers before switching. The choice is saved and wins over the start options; `--matter` and `--matter-ws ws://…` only set the first choice.

You then see the devices that server already controls (with Home Assistant: every Matter device in Home Assistant, without pairing codes), and **Add devices** pairs new ones with that server.

The Matter server's WebSocket has no password: anyone who can reach port 5580 can control your devices. Only open it on a home network you trust.

Rooms, names and history belong to a server's device numbers, and every server numbers its devices itself. Before switching to another Matter server, open **Settings → Data**: **Export** saves all of it in one file, **Delete** starts clean (the list of rooms and general settings stay), and **Import** brings a file back when you switch back.

### Option 3: Docker (Linux)

No Node.js and no download of the source needed: every release is published as a ready-made image, [`ghcr.io/sp33dlink/threadwatch`](https://github.com/sp33dlink/Threadwatch/pkgs/container/threadwatch), for 64-bit PCs and ARM boards such as the Raspberry Pi. Matter relies on mDNS and IPv6 link-local addresses, so the container uses the host's network, which works on Linux hosts. On macOS and Windows, use Node.js instead.

Try it first with the demo devices:

```bash
docker run --rm --network host ghcr.io/sp33dlink/threadwatch --demo
```

To run it for real, pick one of two paths. Both allow access from phones on your home network (`--lan`). The image starts with `--matter --lan` by default; options you add after the image name replace that default.

#### With Threadwatch's own Matter server

This is the default. The image already contains a Matter server (it works offline), and `--matter` starts it. Start the container once with Docker:

```bash
docker run -d --name threadwatch --network host --restart unless-stopped -v threadwatch-data:/data ghcr.io/sp33dlink/threadwatch
```

Or use Docker Compose with the [`compose.yaml`](compose.yaml) from this repository:

```bash
mkdir threadwatch && cd threadwatch && curl -fsSLO https://raw.githubusercontent.com/sp33dlink/Threadwatch/main/compose.yaml
```

```bash
docker compose up -d
```

Then read the password for other devices from the log (it is shown only on the first start) and open `http://<this computer>:5581`:

```bash
docker logs threadwatch
```

On the first start the page opens **Settings → General** with **Integrated** already chosen under **Matter server**; close Settings to keep it.

#### With a Matter server you already run (e.g. Home Assistant)

Start the container with just `--lan`, so it does not start its own Matter server:

```bash
docker run -d --name threadwatch --network host --restart unless-stopped -v threadwatch-data:/data ghcr.io/sp33dlink/threadwatch --lan
```

With Docker Compose, download [`compose.yaml`](compose.yaml) as above, change the `command:` line to `command: ["--lan"]` and start it:

```bash
docker compose up -d
```

Read the password for other devices from the log (it is shown only on the first start) and open `http://<this computer>:5581`:

```bash
docker logs threadwatch
```

On the first start the page opens **Settings → General**. Under **Matter server** choose:

- **Home Assistant:** enter Home Assistant's address, e.g. `homeassistant.local`. Threadwatch connects to port 5580 there. On Home Assistant OS the *Matter Server* add-on keeps that port closed until you enter `5580` under its *Configuration → Network*.
- **Manual:** enter any address such as `ws://192.168.1.20:5580/ws`. The container uses the host's network, so a Matter server on the same computer is `ws://127.0.0.1:5580/ws`.

To preset the address instead, start the container with `--matter-ws ws://<address>:5580/ws --lan`. It only sets the first choice.

The choice is saved in the database and wins over the start options. If you later switch to **Integrated**, Threadwatch starts its own Matter server, even if the container was started without `--matter`. Switching away from it stops that server again.

#### Good to know

- **Your data:** the database and, for the integrated Matter server, the controller identity (`/data/matter`) live in the `threadwatch-data` volume. Back it up; see [Your data](#your-data).
- **Updating:** `docker compose pull && docker compose up -d`, or `docker pull ghcr.io/sp33dlink/threadwatch` and recreate the container. The volume keeps your data.
- **Coming from MatterEye** (the old name): your data is in the old volume, `mattereye-data` (with Compose: `mattereye_mattereye-data`). Keep using it, e.g. `-v mattereye-data:/data`, or copy it into the new one. A new, empty volume means a new controller, and every device has to be shared again.
- **A fixed version:** use a release tag such as `ghcr.io/sp33dlink/threadwatch:0.1.0` instead of `latest`.
- **Building it yourself:** in a clone of this repository, `docker build -t threadwatch .`

### Adding devices

1. In the app your device is set up in, open the device's settings and share it with another Matter app. The option is called something like *Linked Matter apps & services*, *Turn on pairing mode* or *Connected services*. The app shows a pairing code.
2. In Threadwatch click **Add devices** and paste the code. You can paste several codes, one per line. Codes expire after a few minutes.

The device stays in its original app. To remove Threadwatch from a device later, remove it from that device's list of linked apps in the original app.

## Phone and tablet access

```bash
node matter-viewer-server.mjs --matter --lan
```

With `--lan` the helper also listens on your home network. Other devices open `http://<hostname>.local:5581` (the address is printed at startup) and log in with a password. The password is generated on the first `--lan` start and printed **once**. Only a hash of it is stored. `--reset-password` creates a new one and logs out every device. The computer running Threadwatch never needs the password.

Use this on your home network only. The connection is plain HTTP; never forward the port to the internet. See [SECURITY.md](SECURITY.md).

## Options

| Flag | Environment | Default | |
|---|---|---|---|
| `--port N` | `PORT` | `5581` | Port of the dashboard. |
| `--matter` | | off | Also start the Matter server (`npx matter-server`, listening on 127.0.0.1:5580 only). Only until another Matter server is chosen in Settings → General. |
| `--matter-ws URL` | `MATTER_WS` | `ws://localhost:5580/ws` | Matter server to use, until another one is chosen in Settings → General. |
| `--demo` | | off | Simulated devices and a throwaway database (or `--db FILE`, filled with demo data if it doesn't exist). |
| `--iface NAME` | `IFACE` | see below | Network interface the Matter server uses (with `--matter`). |
| `--storage DIR` | `MATTER_STORAGE` | `./data` | Where the Matter server keeps the controller identity (with `--matter`). |
| `--db FILE` | `VIEWER_DB` | `./viewer-data.sqlite` | Threadwatch's database. |
| `--keep-days N` | | `365` | Default history length (also adjustable in Settings). |
| `--lan` | | off | Also listen on the home network, with password login. |
| `--reset-password` | | | With `--lan`: create a new password and log out all devices. |
| `--offline-grace S` | | `180` | Seconds after (re)connecting before still-unreachable devices count as offline. A freshly started Matter server needs a while to reach every device. |

**`--iface`**: by default Threadwatch passes the interface that carries the default route, i.e. the one your home network is on. It reads this from `/proc/net/route` on Linux and from `route get default` on macOS and BSD. On Windows, or if detection fails, the Matter server chooses itself. Set it when the computer has several networks (Ethernet and Wi-Fi, a VPN, container bridges) and your devices are on a different one than the default route. List the interfaces with `ip -br addr` (Linux), `ifconfig` (macOS) or `ipconfig` (Windows).

## Your data

| Path | What | |
|---|---|---|
| `data/` | The Matter controller identity (fabric keys). | **Back it up, never delete it.** Without it Threadwatch can no longer reach your devices and every device has to be shared again. |
| `viewer-data.sqlite` | Rooms, groups, names, history, outage log, battery data. | A backup copy is written automatically before each database upgrade. |

Threadwatch itself contacts the internet only to check GitHub for a new release once a day; the request contains nothing about your home, and Settings → Updates turns it off. A new release shows in the footer with a link to its release notes. The Matter server downloads device certificates and firmware update information from the Connectivity Standards Alliance's public ledger.

To record around the clock, Threadwatch has to keep running. Run it on an always-on machine, use Docker's restart policy, or keep the computer from sleeping.

## Development

Threadwatch runs straight from the source: the helper serves the page's modules from [`web/`](web) as they are, so a change shows after a reload. Demo mode (`npm run demo`) lets you work without touching real devices. The simulated devices live in [`demo/`](demo).

The page is split into modules by topic in [`web/js/`](web/js) (`battery.js`, `color.js`, `graph.js`, …), started by `main.js`. The helper is one file, [`matter-viewer-server.mjs`](matter-viewer-server.mjs), with no npm dependencies.

```bash
npm install     # esbuild, for the release build only
npm test        # unit tests, then the smoke test
npm run build   # release build in dist/
```

- **Unit tests** ([`test/unit/`](test/unit)) check the page's logic (64-bit JSON, color conversion, battery warnings, …) with `node --test`.
- **The smoke test** ([`test/smoke.mjs`](test/smoke.mjs)) starts the helper in demo mode on a test port, checks the API and the access rules, and loads the page in headless Chrome (found automatically, or set `CHROME=/path/to/chrome`). `THREADWATCH_DIR=dist` runs it against the release build.
- **The release build** ([`scripts/build.mjs`](scripts/build.mjs)) bundles the page into one `matter-viewer.html` and minifies it, the helper and the demo, without comments. CI runs all checks against it too; every release tag attaches it to the GitHub release and builds the Docker image from it.

To try a change next to a running Threadwatch, use another port: `node matter-viewer-server.mjs --demo --port 5591`.

The [live demo](https://sp33dlink.github.io/Threadwatch/) is built by [`demo/build-site.mjs`](demo/build-site.mjs): it records what the helper answers in demo mode and adds a small in-browser stand-in for the helper's API ([`demo/web/backend.js`](demo/web/backend.js)). Every release tag (`v*`) redeploys it to GitHub Pages, and so does running the *Demo site* workflow by hand. To check it before a release, `npm run demo:web` builds it and serves it at http://localhost:5592/threadwatch/, the same way GitHub Pages does. `npm run screenshots` regenerates the images in this README from the simulated devices. Conventions and architecture notes are in [CLAUDE.md](CLAUDE.md).

## License

[MIT](LICENSE)

Matter is a trademark of the Connectivity Standards Alliance; Thread is a trademark of the Thread Group. Threadwatch is an independent project and is not affiliated with or endorsed by the Connectivity Standards Alliance, the Thread Group, the Open Home Foundation or any ecosystem vendor.
