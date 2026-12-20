import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createContext, runInContext } from 'node:vm';
import { gunzipSync } from 'node:zlib';

const seed = JSON.parse(gunzipSync(readFileSync('server/php/seed.json.gz')));
const ctx = createContext({ window: {}, map: { closePopup() {}, hideTooltip() {} } });
for (const file of ['kartograf/map', 'kartograf/layers', 'layers', 'street-selection']) {
  runInContext(readFileSync('js/' + file + '.js', 'utf8'), ctx);
}
ctx.Kartograf = ctx.window.Kartograf;
ctx.allData = seed.records.map(row => ({ ...row, settlement: seed.settlements.find(s => s.id === row.settlementId).name }));
const source = { streets: [], rivers: [], fortress: [] };
for (const f of seed.historicalFeatures) {
  if (f.visible) source[f.type].push({ name: f.name, lines: f.geometry.coordinates });
}
const makeLayer = data => ctx.window.createHistoricalLayer(data, ctx.selectHistoricStreet);
const street = (layer, name) => layer.features.find(f => f.streetName === name);
const point = (feature, index) => {
  const line = feature.lines[0];
  return ctx.Kartograf.unproject(line.at(index * 2), line.at(index * 2 + 1));
};

test('the PHP and JS plans share the same cuts and keep the original snapshots intact', () => {
  for (const data of [source, ctx.vectorLayersData]) {
    const before = JSON.stringify(data);
    const layer = makeLayer(data);
    assert.equal(layer.features.filter(f => f.kind === 'street').length, 54);
    for (const [name, lat] of [['Мокрая', 56.8388541], ['Вознесенская', 56.8390122]]) {
      const north = street(layer, name);
      const south = street(layer, 'Лосевская / ' + name + ' улица');
      assert.notEqual(north.id, south.id);
      assert.deepEqual(point(north, -1), point(south, 0));
      assert.ok(Math.abs(point(south, 0).lat - lat) < 1e-7);
    }
    assert.ok(Math.abs(point(street(layer, 'Соборна'), 0).lat - 56.8388136) < 1e-7);
    assert.ok(Math.abs(point(street(layer, 'Волчий порядок / Волчья улица'), 0).lat - 56.8368834) < 1e-7);
    assert.equal(street(layer, 'Волчья'), undefined);
    assert.equal(street(layer, 'Наземская'), undefined);
    const joined = street(layer, 'Верхняя Наземка');
    assert.equal(joined.lines.length, 1);
    assert.ok(point(joined, 0).lat > 56.847 && point(joined, -1).lat < 56.836);
    assert.equal(JSON.stringify(data), before);
  }
});

test('reference points on the revised streets select the correct line and registry entries', () => {
  const layer = makeLayer(source);
  for (const [label, lat, lng, expected] of [
    ['Лосевская / Мокрая улица', 56.83718, 60.61027, 54],
    ['Лосевская / Вознесенская улица', 56.83720, 60.61213, 54],
    ['ул. Соборна', 56.83700, 60.60894, 15],
    ['Волчий порядок / Волчья улица', 56.83500, 60.59171, 74],
    ['Магистратская улица', 56.836668, 60.596367, 13],
    ['Улица у Сенного рынка', 56.834002, 60.598643, 3],
    ['Рогалева улица', 56.837078, 60.607767, 4],
    ['Верхняя Наземка', 56.83938, 60.61376, 24]
  ]) {
    const { x: cx, y: cy } = ctx.Kartograf.project(lat, lng);
    const hit = layer.hitTest(200, 200, 3, { cx, cy, W: 400, H: 400, zoom: 18, ws: 256 * 2 ** 18 });
    assert.equal(hit?.label, label);
    let selection;
    ctx.applyDatabaseMapFilter = (ids, description, question, options) => { selection = { ids, description, options }; };
    assert.equal(ctx.selectHistoricStreet(hit), true);
    assert.equal(selection.options.streetId, hit.id);
    if (label !== 'ул. Соборна') assert.equal(selection.description, label);
    assert.equal(new Set(selection.ids).size, expected, label);
  }
});

test('a later registry with separate Losevskaya entries takes priority over the shared name', () => {
  const street = 'Лосевская / Мокрая улица';
  const { direct } = ctx.resolveHistoricStreet(street, [
    { id: 1, settlement: 'Екатеринбург', street: 'Лосевская улица' },
    { id: 2, settlement: 'Екатеринбург', street },
    { id: 3, settlement: 'Уктус', street }
  ]);
  assert.deepEqual(Array.from(direct.ids), [2]);
});

test('empty plans and manually drawn streets are preserved', () => {
  const data = { streets: [], rivers: [], fortress: [] };
  assert.equal(makeLayer(data).features.length, 0);
  data.streets.push({ name: 'Мокрая', lines: [[[56.841, 60.61], [56.837, 60.612]]] });
  assert.equal(makeLayer(data).features.length, 1);
});

test('both street names show the joint label and keep the original registry selection', () => {
  const label = 'Швецова / Соколова улица';
  for (const name of ['Соколова', 'Швецова', 'Швецова улица']) {
    const layer = makeLayer({ rivers: [], fortress: [], streets: [{ name, lines: [[[56.823, 60.621], [56.820, 60.622]]] }] });
    const feature = street(layer, name);
    assert.equal(feature.label, label);
    assert.equal(feature.registryStreet, 'Швецова улица');
    let selection;
    ctx.applyDatabaseMapFilter = (ids, description) => { selection = { ids, description }; };
    ctx.selectHistoricStreet(feature);
    assert.equal(selection.description, label);
    assert.ok(selection.ids.length > 0);
  }
});

test('Melkovka ends on the pond bank without snapping to the submerged Iset bed', () => {
  const river = makeLayer(source).features.find(f => f.name === 'Мельковка');
  const mouth = point(river, -1);
  assert.ok(Math.abs(mouth.lat - 56.8444183) < 1e-6);
  assert.ok(Math.abs(mouth.lng - 60.6036439) < 1e-6);
  assert.equal(river.joinTo, null);
});
