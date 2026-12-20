import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";

let time = 1000;
const context = createContext({
  window: {}, performance: { now: () => time },
  KartografRender: { PALETTES: { light: {} } },
  document: { addEventListener() {}, createElement: () => ({ getContext: () => ({
    measureText: () => ({ width: 40 }), scale() {}, strokeText() {}, fillText() {}
  }) }) }
});
for (const file of ["kartograf/map", "kartograf/basemap", "kartograf/layers", "filters"]) {
  runInContext(readFileSync(new URL("../js/" + file + ".js", import.meta.url), "utf8"), context);
}
const K = context.window.Kartograf;

test("wheel zoom starts smoothly after idle and keeps the cursor anchored", () => {
  const map = Object.assign(Object.create(K.Map.prototype), {
    _lastFrame: 1, zoom: 13, minZoomOpt: 10, maxZoom: 19, W: 800, H: 600,
    cx: 0.6, cy: 0.4, _pointers: new Map(), _local: () => ({ x: 120, y: 200 }),
    _draw() {}, requestRender() {}, hideTooltip() {}, fire() {}
  });
  const anchor = map.screenToWorld(120, 200);
  map._onWheel({ deltaY: -100, preventDefault() {} });
  map._frame();
  assert.ok(map.zoom > 13 && map.zoom < 13.1);
  for (let i = 0; i < 50 && map._wheel; i++) {
    time += 16;
    map._frame();
  }
  assert.equal(map.zoom, 13.36);
  const end = map.screenToWorld(120, 200);
  assert.ok(Math.hypot(anchor.x - end.x, anchor.y - end.y) < 1e-12);
});

test("only visible labels allocate bitmaps and layout respects panel insets", () => {
  const obstacles = [];
  const base = Object.assign(Object.create(K.Basemap.prototype), {
    ready: true, minData: 10, maxData: 14, theme: "light", map: { requestRender() {} },
    labels: new Map(), sprites: new Map(), labelSeen: new Map(),
    hasData: () => false, _obstacles: () => obstacles,
    pointLabels: ["A", "B"].map((t, r) => ({ t, id: t, r, k: "park", wx: .5, wy: .5 }))
  });
  const view = { W: 800, H: 600, cx: .5, cy: .5, zoom: 12, ws: 2 ** 20, dpr: 1 };
  const draws = [];
  const ctx = { drawImage() { draws.push(this.globalAlpha); } };
  for (let i = 0; i < 3; i++) {
    base.drawLabels(ctx, view);
    time += 110;
  }
  assert.deepEqual(draws, [0, .5, 1]);
  assert.equal([...base.sprites.values()].filter(s => s.canvas).length, 1);
  base.drawLabels(ctx, { ...view, insets: { left: 500, bottom: 0 } });
  assert.equal(draws.length, 3);
});

test("cross counts ignore only the current dimension", () => {
  context.FILTERS = ["a","b","c"].map(key => ({ key }));
  runInContext("state = { a: new Set([1]), b: new Set([2]), c: new Set() }", context);
  const counts = context.getCrossCounts([{a:1,b:2,c:3},{a:1,b:4,c:5},{a:6,b:2,c:7},{a:8,b:9,c:10}]);
  assert.deepEqual(JSON.parse(JSON.stringify(counts)), {a:{1:1,6:1},b:{2:1,4:1},c:{3:1}});
});

