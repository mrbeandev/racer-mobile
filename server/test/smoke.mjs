// Smoke test: two players join, host starts, inputs flow, snapshots arrive, phone controller pairs.
import WebSocket from "ws";

const URL = process.argv[2] ?? "ws://localhost:8787/ws";
const results = [];
const ok = (name, cond) => {
  results.push(`${cond ? "PASS" : "FAIL"} ${name}`);
  if (!cond) process.exitCode = 1;
};

function conn(name) {
  const ws = new WebSocket(URL);
  const state = { name, msgs: [], joined: null };
  ws.on("message", (d) => {
    let m = JSON.parse(String(d));
  if (m.t === "s") m = { t: "snapshot", bytes: String(d).length, cars: m.c.map((c) => ({ id: c[0], speed: c[4] })) }; // packed snapshot
    state.msgs.push(m);
    if (m.t === "joined") state.joined = m;
  });
  return new Promise((res) => ws.on("open", () => res({ ws, state })));
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const a = await conn("alice");
const b = await conn("bob");

a.ws.send(JSON.stringify({ t: "join", name: "Alice" }));
await sleep(300);
ok("alice joined", !!a.state.joined);
const code = a.state.joined?.roomCode;
ok("room code issued", typeof code === "string" && code.length === 5);

b.ws.send(JSON.stringify({ t: "join", name: "Bob", roomCode: code }));
await sleep(300);
ok("bob joined same room", b.state.joined?.roomCode === code);

// alice asks for a pairing code
a.ws.send(JSON.stringify({ t: "pair" }));
await sleep(200);
const pairMsg = a.state.msgs.find((m) => m.t === "pairCode");
ok("pair code issued", !!pairMsg?.code);

// phone controller pairs with that code
const phone = await conn("phone");
phone.ws.send(JSON.stringify({ t: "ctl_join", code: pairMsg.code }));
await sleep(200);
ok("phone paired", phone.state.msgs.some((m) => m.t === "ctl_ok"));

// bad code rejected
const bad = await conn("bad");
bad.ws.send(JSON.stringify({ t: "ctl_join", code: "ZZZZ" }));
await sleep(200);
ok("bad code rejected", bad.state.msgs.some((m) => m.t === "error"));

// a room takes six people, not seven
const extra = [];
for (let i = 3; i <= 7; i++) { const c = await conn("p" + i); c.ws.send(JSON.stringify({ t: "join", name: "P" + i, roomCode: code })); await sleep(120); extra.push(c); }
ok("players 3-6 join", extra.slice(0, 4).every((c) => c.state.joined?.roomCode === code));
ok("player 7 is told the room is full", !extra[4].state.joined && extra[4].state.msgs.some((m) => m.t === "error" && /full/.test(m.message)));

// a seat can only be taken back with its secret, never with the public player id
const thief = await conn("thief"); const seats = a.state.msgs.filter((m) => m.t === "lobby").at(-1).players;
thief.ws.send(JSON.stringify({ t: "join", name: "X", roomCode: code, playerId: a.state.joined.playerId, token: a.state.joined.playerId })); await sleep(300);
ok("player ids don't open someone's seat", !thief.state.joined && a.ws.readyState === 1 && seats.every((p) => !("token" in p)) && a.state.joined.token?.length === 32); thief.ws.close();

// everybody picks a car and presses Ready; the last one starts the race
b.ws.send(JSON.stringify({ t: "car", car: 5 }));
const six = [a, b, ...extra.slice(0, 4)];
for (const c of six.slice(0, 5)) c.ws.send(JSON.stringify({ t: "ready", on: true }));
await sleep(700);
const lobby = a.state.msgs.filter((m) => m.t === "lobby").at(-1);
ok("waiting room shows cars and who is ready", lobby.players.filter((p) => p.ready).length === 5 && lobby.players.find((p) => p.name === "Bob").car === 5);
ok("race waits for the last player", !a.state.msgs.some((m) => m.t === "countdown"));
six[5].ws.send(JSON.stringify({ t: "ready", on: true }));
await sleep(4200); // countdown 3.5s + margin

// phone input is relayed to alice's page, which drives the car with step inputs
let seq = 0;
for (let i = 0; i < 30; i++) {
  phone.ws.send(JSON.stringify({ t: "ctl_input", n: i + 1, steer: -1, analog: false, throttle: 1, brake: 0, handbrake: false, nitro: false, reset: false }));
  a.ws.send(JSON.stringify({ t: "input", seq: ++seq, steer: 0, throttle: 1, brake: 0, handbrake: false, nitro: false }));
  await sleep(33);
}
const relayed = a.state.msgs.filter((m) => m.t === "ctl_input").at(-1);
ok("phone steer + gas relayed to the game page", relayed?.steer === -1 && relayed?.throttle === 1);

await sleep(500);
const snapsA = a.state.msgs.filter((m) => m.t === "snapshot");
ok("snapshots received", snapsA.length >= 3);
const last = snapsA[snapsA.length - 1];
const aliceCar = last?.cars?.find((c) => c.id === a.state.joined.playerId);
ok("alice car moving", aliceCar && aliceCar.speed > 1);
ok("snapshot has all six cars", last?.cars?.length === 6);

console.log(results.join("\n"));
console.log(`bandwidth check: last snapshot ${last.bytes} bytes`);
a.ws.close();
b.ws.close();
phone.ws.close();
bad.ws.close();
process.exit(process.exitCode ?? 0);