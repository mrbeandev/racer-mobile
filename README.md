# Poly Racing

A low-poly racing game for the browser: solo, against bots, or online with up to 6 players. Your phone can be the controller.

**Play it: [racer.mrbean.dev](https://racer.mrbean.dev)**

| | | |
|---|---|---|
| ![Palm Coast](client/public/maps/palm-coast.webp) | ![Frostbite Pass](client/public/maps/frostbite.webp) | ![Neon Nights](client/public/maps/neon-nights.webp) |
| ![Red Mesa Run](client/public/maps/red-mesa.webp) | ![Ember Crater](client/public/maps/ember-crater.webp) | ![Blossom Valley](client/public/maps/blossom-valley.webp) |

## Features

- 10 tracks with hills, bridges and jump ramps
- Online rooms with a code, a QR code and a ready check
- Keyboard, on-screen buttons, or a phone as controller (buttons or tilt)
- Installs as an app on phones and tablets, and updates itself
- Scenery, sound and music are generated in code

## Run it

Needs Node.js 22 or newer.

```bash
npm ci
npm run build
npm start        # http://localhost:8787
```

While developing, run `npm run dev:server` and `npm run dev:client` in two terminals and open the address Vite prints.

```bash
npm run typecheck
npm test
```

Browser tests are in [`tools/`](tools/README.md).

## How it works

| Folder | What it does |
|---|---|
| `shared/` | Physics, collisions, tracks, bots and the race itself. Runs on both sides. |
| `server/` | Node.js and WebSocket: rooms, online races, phone pairing. Also serves the built client. |
| `client/` | Three.js rendering, HUD, menus, sound and the phone controller page. |

- **Solo and Vs AI** races run entirely in the page.
- **Online** cars are predicted locally and confirmed by the server. Players also connect to each other directly over WebRTC when their networks allow it, which makes contact between cars feel immediate. The server path keeps working without it.

## Hosting your own

It is one Node process. Put it behind an HTTPS reverse proxy that passes WebSocket upgrades on `/ws`. HTTPS is required for tilt steering, camera scanning and installing the app. `PORT` changes the port (default 8787).

Good to know before you run a public server:

- Clients send performance reports (frame rate, device type) to the server. They are stored with the IP address in `logs/telemetry.jsonl`.
- Direct connections let players in the same room see each other's IP address. They use public STUN servers from Cloudflare and Google.

## Contributing

Issues and pull requests are welcome. Please run `npm run typecheck` and `npm test` first.

## Licence

The code is under the [MIT licence](LICENSE). The car models are **not**: see [CREDITS.md](CREDITS.md).
