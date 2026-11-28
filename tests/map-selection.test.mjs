import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createContext, runInContext } from "node:vm";

const context = createContext({ window: {} });
for (const file of ["map.js", "layers.js"]) {
  runInContext(readFileSync(new URL("../js/kartograf/" + file, import.meta.url), "utf8"), context);
}
const { FeatureLayer, unproject } = context.window.Kartograf;
const coordinate = ([x, y]) => {
  const { lat, lng } = unproject(x, y);
  return [lat, lng];
};
const outline = (left, top, right, bottom) => [
  [left, top], [right, top], [right, bottom], [left, bottom], [left, top],
].map(coordinate);

test("rectangle selection uses polygon edges, holes, separate parts and point positions", () => {
  const layer = new FeatureLayer().setFeatures([
    { id: "courtyard", rings: [outline(.3, .3, .7, .7), outline(.4, .4, .6, .6)] },
    { id: "separate", rings: [outline(.1, .1, .2, .2), outline(.8, .8, .9, .9)] },
    { id: "triangle", rings: [[[.1, .8], [.2, .6], [.25, .8], [.1, .8]].map(coordinate)] },
    { id: "pin", center: coordinate([.5, .5]) },
  ]);
  const selected = bounds => Array.from(layer.featuresInBox(bounds), feature => feature.id);

  assert.deepEqual(selected([.45, .45, .55, .55]), ["pin"]);
  assert.deepEqual(selected([.35, .35, .38, .38]), ["courtyard"]);
  assert.deepEqual(selected([.28, .45, .32, .55]), ["courtyard"]);
  assert.deepEqual(selected([.45, .38, .55, .42]), ["courtyard"]);
  assert.deepEqual(selected([.05, .05, .25, .25]), ["separate"]);
  assert.deepEqual(selected([.76, .85, .85, .87]), ["separate"]);
  assert.deepEqual(selected([.11, .61, .13, .65]), []);
  assert.deepEqual(selected([.05, .72, .29, .76]), ["triangle"]);
});

test("feature layer still exposes the selected ID for single selection", () => {
  const layer = new FeatureLayer();
  layer.setSelected(7);
  assert.equal(layer.selectedId, 7);
  layer.setSelectedIds([7, 8]);
  assert.equal(layer.selectedId, null);
  layer.setSelected(8);
  assert.equal(layer.selectedId, 8);
  layer.setSelected(null);
  assert.equal(layer.selectedId, null);
});
