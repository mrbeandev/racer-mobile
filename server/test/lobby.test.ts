import { test } from "node:test";
import assert from "node:assert/strict";
import { Room, type ServerMsg } from "@racer/shared";
import { roomCodeIn } from "../../client/src/roomLink.js";

function make() {
  const room = new Room("ABCDE", "sunset-ridge", "multi");
  const got: ServerMsg[] = [];
  room.broadcast = (m) => void got.push(m);
  return { room, lobby: () => got.filter((m) => m.t === "lobby").at(-1) as Extract<ServerMsg, { t: "lobby" }> };
}

test("waiting room: starts only when at least two people are all ready", () => {
  const { room, lobby } = make();
  room.addPlayer("a", "A", null);
  room.setReady("a", true);
  assert.equal(room.phase, "lobby", "nobody races alone online");
  room.addPlayer("b", "B", null);
  room.addPlayer("c", "C", null);
  room.setReady("b", true);
  assert.equal(room.phase, "lobby");
  room.setReady("b", false);
  room.setReady("c", true);
  assert.equal(room.phase, "lobby", "taking Ready back counts");
  assert.deepEqual(lobby().players.map((p) => p.ready), [true, false, true]);
  room.setReady("b", true);
  assert.equal(room.phase as string, "countdown");
});

test("waiting room: the last unready player leaving starts the race, host moves on", () => {
  const { room, lobby } = make();
  for (const id of ["a", "b", "c"]) room.addPlayer(id, id, null);
  room.setReady("b", true);
  room.setReady("c", true);
  room.removePlayer("a");
  assert.equal(lobby().hostId, "b");
  assert.equal(room.phase, "countdown");
});

test("waiting room: cars can change until the race starts; after it everybody is unready again", () => {
  const { room, lobby } = make();
  room.addPlayer("a", "A", null);
  room.addPlayer("b", "B", null);
  room.setCar("b", 3);
  assert.equal(lobby().players[1].car, 3);
  room.setCar("b", 999);
  assert.equal(lobby().players[1].car, 0, "unknown car falls back");
  room.setReady("a", true);
  room.setReady("b", true);
  room.setCar("b", 4);
  assert.equal(room.players.get("b")!.livery, 0);
  room.backToLobby();
  assert.equal(room.phase, "countdown", "only after the results");
  room.phase = "finished";
  room.backToLobby();
  assert.equal(room.phase as string, "lobby");
  assert.deepEqual(lobby().players.map((p) => p.ready), [false, false]);
});

test("scanned QR: invite links and codes only", () => {
  assert.equal(roomCodeIn("https://racer.mrbean.dev/room/9v5p4"), "9V5P4");
  assert.equal(roomCodeIn("http://192.168.1.5:8788/room/ABCDE?fps=1"), "ABCDE");
  assert.equal(roomCodeIn(" abcde "), "ABCDE");
  for (const t of ["https://racer.mrbean.dev/controller.html?code=ABCD", "https://example.com", "hello world", ""]) assert.equal(roomCodeIn(t), null);
});

test("waiting room: only the host changes the map, and everybody must be ready again", () => {
  const { room, lobby } = make();
  for (const id of ["a", "b", "c"]) room.addPlayer(id, id, null);
  room.setReady("b", true);
  room.setTrack("b", "palm-coast");
  assert.equal(room.trackId, "sunset-ridge", "guests can't");
  for (const bad of ["nope", "proc-99999", undefined, 5]) room.setTrack("a", bad);
  assert.equal(room.trackId, "sunset-ridge", "unknown maps are ignored");
  room.setTrack("a", "sunset-ridge");
  assert.equal(room.players.get("b")!.ready, true, "same map: nothing happens");
  room.setTrack("a", "palm-coast");
  assert.equal(lobby().trackId, "palm-coast");
  assert.equal(room.track.def.id, "palm-coast");
  assert.deepEqual(lobby().players.map((p) => p.ready), [false, false, false]);
  for (const id of ["a", "b", "c"]) room.setReady(id, true);
  assert.equal(room.phase, "countdown");
  room.setTrack("a", "frostbite");
  assert.equal(room.trackId, "palm-coast", "not once the race is starting");
});
