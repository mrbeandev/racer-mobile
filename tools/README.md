# Browser tests and asset scripts

They drive a real Chrome (`/opt/google/chrome/chrome`) against a running server on port 8788. Pictures go to `cap/`.

```bash
npm run build && PORT=8788 npm start   # in the repository root
cd tools && npm install && mkdir -p cap
node racetest.mjs
```

| Script | Checks |
|---|---|
| `racetest.mjs` | Full races, pause, refresh, reset, race again |
| `badnet.mjs` | Two players over a slow, unstable connection |
| `offlinetest.mjs` | Leaving and refreshing in the middle of an online race |
| `lobbytest.mjs` | Lobby, QR scan and waiting room with six players (needs ffmpeg) |
| `padtest.mjs` | Phone controller |
| `apptest.mjs` | Install page, offline start, updates, results screen |
| `settingstest.mjs`, `kbtest.mjs`, `mappick.mjs`, `bouncetest.mjs` | Settings, controls, map picker, road contact |
| `mapshots.mjs thumbs`, `icons.mjs` | Regenerate map pictures and app icons |
