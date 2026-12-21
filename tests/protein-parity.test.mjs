// The homepage tool and /protein-calculator/ must give the same protein numbers.
// Both call MOG_MODEL.protein() in /glp1-model.js; this test checks that function
// against the formula for 20 weights, and that neither page script keeps g/kg
// constants of its own. Run: node --test tests/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const root = new URL("../", import.meta.url);
const read = (p) => readFileSync(new URL(p, root), "utf8");

function loadModel() {
  const ctx = { window: {} };
  vm.runInNewContext(read("glp1-model.js"), ctx);
  return ctx.window.MOG_MODEL;
}

const WEIGHTS_LB = [90, 110, 125, 140, 154, 165, 180, 195, 210, 225, 240, 260, 280, 300, 330, 360, 400, 450, 520, 880];

test("protein() matches 1.2 to 1.6 g/kg, four meals, for 20 weights", () => {
  const M = loadModel();
  assert.equal(M.PROTEIN.LOW, 1.2);
  assert.equal(M.PROTEIN.HIGH, 1.6);
  for (const lb of WEIGHTS_LB) {
    const kg = lb * 0.453592;
    const P = M.protein(kg);
    const low = Math.round(kg * 1.2), high = Math.round(kg * 1.6);
    assert.deepEqual(
      { ...P },
      { low, high, mealLow: Math.round(low / 4), mealHigh: Math.round(high / 4),
        studyLow: Math.round(kg * 1.6), studyHigh: Math.round(kg * 2.2) },
      `${lb} lb`
    );
  }
});

test("70 kg gives 84 to 112 g, the figure the copy uses", () => {
  const P = loadModel().protein(70);
  assert.equal(P.low, 84);
  assert.equal(P.high, 112);
});

test("both page scripts use the shared function, with no g/kg constants of their own", () => {
  for (const f of ["home-tool.js", "protein-calculator/calc.js"]) {
    const src = read(f);
    assert.match(src, /M\.protein\(/, `${f} calls M.protein()`);
    assert.doesNotMatch(src, /\b(P_LOW|P_HIGH|STUDY_LOW|STUDY_HIGH)\s*=/, `${f} defines no protein constants`);
  }
});
