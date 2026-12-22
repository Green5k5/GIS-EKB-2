import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { comparisonRows, compareVersions, shiftBounds } from "../server/admin/editor-tools.js";

test("draft comparison identifies changed values, archived estates, moved plots and plans", () => {
  const snapshot = {
    settlements: [{ id: "ekb", name: "Екатеринбург" }],
    records: [
      { id: 1, num: "1", settlementId: "ekb", plotId: 5, extra: { Класс: 2 } },
      { id: 2, num: "2", settlementId: "ekb" },
    ],
    plots: [{ id: 5, geometry: { coordinates: [[1, 2]] } }],
    overlays: [{ id: 7, name: "План", visible: true, opacity: 0.8 }],
  };
  const draft = structuredClone(snapshot);
  draft.records[0].extra.Класс = 3;
  draft.records.splice(1, 1);
  draft.overlays[0].visible = false;
  draft.plots[0].geometry.coordinates[0][1] = 3;
  const diffs = compareVersions(snapshot, draft, new Map());
  assert.equal(diffs.length, 3);
  const review = comparisonRows(snapshot,draft,diffs);
  assert.equal(review.records.length,2);
  assert.equal(review.records[1].action,"archive");
  assert.equal(review.plans[0].pair[1].visible,false);
  assert.equal(review.plots.length,1);
  assert.deepEqual(review.plots[0].pair.map(row=>row.geometry.coordinates[0][1]),[2,3]);
  assert.deepEqual(diffs.find((d) => d.kind === "plans").details, [
    ["Показ на сайте", "Да", "Нет"],
  ]);
  assert.equal(diffs.find((d) => d.id === 2).type, "Убрано");
  assert.equal(diffs.find((d) => d.id === 1).details.length, 2);
  assert.deepEqual(
    compareVersions(snapshot, structuredClone(snapshot), new Map()),
    [],
  );
});

test("plan translation is reversible and preserves size in map pixels", () => {
  const window = {};
  runInNewContext(
    readFileSync(new URL("../js/kartograf/map.js", import.meta.url), "utf8"),
    { window },
  );
  globalThis.Kartograf = window.Kartograf;
  try {
    const bounds = [
        [56.81, 60.57],
        [56.85, 60.61],
      ],
      size = 2 ** 20;
    const shifted = shiftBounds(bounds, 15, -26, size);
    const back = shiftBounds(shifted, -15, 26, size);
    for (let i = 0; i < 2; i++) {
      const a = Kartograf.project(...bounds[i]),
        b = Kartograf.project(...shifted[i]);
      assert.ok(Math.abs((b.x - a.x) * size - 15) < 1e-6);
      assert.ok(Math.abs((b.y - a.y) * size + 26) < 1e-6);
      assert.ok(Math.abs(back[i][0] - bounds[i][0]) < 1e-9);
      assert.ok(Math.abs(back[i][1] - bounds[i][1]) < 1e-9);
    }
  } finally {
    delete globalThis.Kartograf;
  }
});
