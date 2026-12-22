import { test } from "node:test";
import assert from "node:assert";
import { stepSteer } from "../../client/src/input.js";

test("stepSteer: ease-in keeps early ramp small", () => {
  let s = 0;
  for (let i = 0; i < 3; i++) s = stepSteer(s, 1, 0.05 / 3);
  assert.ok(s < 0.15, `expected < 0.15 after 0.05s, got ${s}`);
});

test("stepSteer: holding reaches full lock", () => {
  let s = 0;
  // STEER_RAMP_UP=6 with the 0.35+0.65|s| ease: full lock ~0.27s
  for (let i = 0; i < 37; i++) s = stepSteer(s, 1, 1 / 60); // ~0.62s total
  assert.ok(s >= 1 - 1e-9, `expected 1 after ~0.62s hold, got ${s}`);
});

test("stepSteer: releasing returns to zero quickly", () => {
  let s = 1;
  for (let i = 0; i < 15; i++) s = stepSteer(s, 0, 1 / 60); // 0.25s total
  assert.ok(s <= 1e-9, `expected 0 after 0.25s release, got ${s}`);
});

test("stepSteer: counter-steer crosses zero fast", () => {
  let s = 1;
  let crossed = false;
  for (let i = 0; i < 12; i++) {
    // 0.2s total at 1/60 steps
    s = stepSteer(s, -1, 1 / 60);
    if (s <= 0) {
      crossed = true;
      break;
    }
  }
  assert.ok(crossed, `expected to cross 0 within 0.2s, got ${s}`);
});
