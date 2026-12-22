import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

function setup() {
  const elements = new Map();
  const frames = new Map();
  let frameId = 0;
  const element = id => {
    if (!elements.has(id)) elements.set(id, {
      hidden: false, value: '', innerHTML: '', textContent: '',
      classList: { toggle() {}, remove() {}, contains() { return false; } }, setAttribute() {},
      insertAdjacentHTML(_position, content) { this.innerHTML += content; },
      addEventListener(type, listener) { this[type] = listener; },
      focus() { this.focused = true; },
      scrollIntoView() { this.revealed = true; },
    });
    return elements.get(id);
  };
  const context = vm.createContext({
    Intl, Set, Map, console,
    allData: [
      { id: 1, num: '969', surname: 'Пётров', name: 'Иван', settlement: 'Уктус', street: 'Береговая', area_sazh: 100 },
      { id: 2, num: '12', surname: 'Петров', name: 'Павел', settlement: 'Екатеринбург', area_sazh: 200 },
      { id: 3, num: '13', surname: 'Иванов', settlement: 'Уктус', area_sazh: 300 },
    ],
    FILTERS: [{ key: 'settlement' }], publicSite: undefined, window: {},
    requestAnimationFrame(callback) { frames.set(++frameId, callback); return frameId; },
    cancelAnimationFrame(id) { frames.delete(id); },
    document: {
      addEventListener() {}, getElementById: element, querySelectorAll: () => [],
      querySelector(selector) {
        const row = selector.match(/^#mapTableBody tr\[data-id="(\d+)"\]$/);
        if (row && !element('mapTableBody').innerHTML.includes(`data-id="${row[1]}"`)) return null;
        return element(selector);
      },
    },
    update() {}, esc: String, formatNum: String, formatArchiveSource: String,
  });
  for (const file of ['utils', 'map', 'filters', 'table-model', 'table', 'map-table']) vm.runInContext(fs.readFileSync(`js/${file}.js`, 'utf8'), context);
  vm.runInContext(`
    initFiltersState();
    mapTableOpen = true;
    estateLayer = {
      selectedId: null, selectedIds: [],
      byId: new Map(allData.map(record => [record.id, record])),
      setSelectedIds(ids) {
        this.selectedIds = [...ids];
        this.selectedId = ids.size === 1 ? this.selectedIds[0] : null;
      },
      setSelected(id) { this.setSelectedIds(new Set(id === null ? [] : [id])); }
    };
    function closeSelected(keepMapGroup = false) {
      selectMapTableRow(null);
      if (!keepMapGroup || !mapGroupSelection.size) setMapEstateSelection(null);
    }
  `, context);
  return { context, element, run: code => vm.runInContext(code, context),
    flushFrames() {
      while (frames.size) {
        const [id, callback] = frames.entries().next().value;
        frames.delete(id);
        callback();
      }
    },
  };
}

test('map table mounts a bounded window and reveals an offscreen selection after filtering', () => {
  const { run, element, flushFrames } = setup();
  run(`
    allData = Array.from({length: 140}, (_, index) => ({id: index + 1, num: String(index + 1)}));
    renderMapTable(allData);
  `);
  const body = element('mapTableBody');
  assert.ok((body.innerHTML.match(/data-id=/g) || []).length < 40);
  assert.doesNotMatch(body.innerHTML, /data-id="140"/);
  run('renderMapTable(allData.slice(65)); selectMapTableRow(140);');
  flushFrames();
  assert.ok((body.innerHTML.match(/data-id=/g) || []).length < 40);
  assert.ok(element('mapTableViewport').scrollTop > 0);
  assert.doesNotMatch(body.innerHTML, /data-id="1"/);
  assert.match(body.innerHTML, /data-id="140" aria-selected="true"/);
  assert.equal(element('#mapTableBody tr[data-id="140"]').revealed, true);
});

test('map table uses the exact search and sidebar selection, including zero results', () => {
  const { run, element } = setup();
  run("searchQuery = 'петров'; state.settlement.add('Уктус'); renderMapTable(getFiltered());");
  assert.match(element('mapTableBody').innerHTML, /data-id="1"/);
  assert.doesNotMatch(element('mapTableBody').innerHTML, /data-id="2"/);
  run("searchQuery = 'несуществующий'; renderMapTable(getFiltered());");
  assert.match(element('mapTableBody').innerHTML, /Усадьбы не найдены/);
});

test('map table highlights group selections when scrolling to later rows', () => {
  const { run, element, flushFrames } = setup();
  run(`
    initMapTable();
    allData = Array.from({length: 70}, (_, index) => ({id: index + 1, num: String(index + 1)}));
    renderMapTable(allData);
    mapGroupSelection.add(65).add(70);
    document.getElementById('mapTableViewport').scrollTop = 60 * mapRowHeight;
    document.getElementById('mapTableViewport').scroll();
  `);
  flushFrames();
  const html = element('mapTableBody').innerHTML;
  assert.match(html, /data-id="65" aria-selected="true"/);
  assert.match(html, /data-id="70" aria-selected="true"/);
  assert.match(html, /data-id="67" aria-selected="false"/);
});

test('marking estates keeps the full list until the shared selection filter is applied', () => {
  const { run, element } = setup();
  run(`
    initMapTable();
    update = () => renderMapTable(getFiltered());
    mapTableOpen = false;
    selectMapEstates([allData[0], allData[2]]);
  `);
  assert.equal(element('mapTablePanel').hidden, false);
  assert.equal(element('mapTableTitle').focused, undefined);
  assert.equal(element('mapTableSelectionTools').hidden, false);
  assert.equal(element('mapTableTitle').textContent, 'Выбрано участков: 2');
  assert.equal(element('mapTableSelectionStats').textContent, 'Средняя площадь: 200 саж²');
  assert.match(element('mapTableBody').innerHTML, /data-id="1"/);
  assert.match(element('mapTableBody').innerHTML, /data-id="3"/);
  assert.match(element('mapTableBody').innerHTML, /data-id="2" aria-selected="false"/);
  element('mapTableOnly').click();
  assert.doesNotMatch(element('mapTableBody').innerHTML, /data-id="2"/);
  assert.equal(run('tableState.scope'), null);

  run('showMapTableRow({dataset: {id: "1"}}, true);');
  assert.doesNotMatch(element('mapTableBody').innerHTML, /data-id="1"/);
  assert.deepEqual(Array.from(run('estateLayer.selectedIds')), [3]);
  element('mapTableShowAll').click();
  assert.equal(element('mapTableSelectionTools').hidden, true);
  assert.equal((element('mapTableBody').innerHTML.match(/data-id=/g) || []).length, 3);
  assert.equal(run('mapGroupSelection.size'), 0);
  assert.deepEqual(Array.from(run('estateLayer.selectedIds')), []);
  assert.equal(element('mapTableTitle').focused, true);
  run('showMapTableRow({dataset: {id: "2"}}, true);');
  assert.equal(run('isMapTableRowSelected(2)'), true);
  assert.equal(run('getFiltered().length'), 3);
  assert.deepEqual(Array.from(run('estateLayer.selectedIds')), [2]);
});

test('transferred IDs reset stale map filters and remain the base of further searches', () => {
  const { run } = setup();
  run("searchQuery = 'Иванов'; state.settlement.add('Уктус'); applyDatabaseMapFilter([1, 2], 'Из данных', 'Запрос');");
  assert.deepEqual(Array.from(run('getFiltered().map(r => r.id)')), [1, 2]);
  run("searchQuery = 'Павел';");
  assert.deepEqual(Array.from(run('getFiltered().map(r => r.id)')), [2]);
  run('clearDatabaseMapFilter();');
  assert.deepEqual(Array.from(run('getFiltered().map(r => r.id)')), [2]);
});

test('map search supports estate numbers, streets, mixed owner tokens and е/ё', () => {
  const { run } = setup();
  for (const query of ['969', 'береговая', 'Иван петров', 'Уктус Пётров']) {
    assert.equal(run(`matchesSearch(allData[0], ${JSON.stringify(query)})`), true);
  }
});

test('map table uses the same attribute filters and sort order as the data table', () => {
  const { run, element } = setup();
  run("allData[0].sex = 'Мужчины'; allData[0].familyStatus = 'Женат'; allData[0].notes = 'Сведения из реестра'; renderMapTable(allData);");
  assert.match(element('mapTableHead').innerHTML, />Пол</);
  assert.match(element('mapTableBody').innerHTML, /Мужчины/);
  assert.doesNotMatch(element('mapTableHead').innerHTML, /data-filter-column/);
  assert.doesNotMatch(element('mapTableBody').innerHTML, /data-estate-check/);
  run("tableState.sort = {key:'num',direction:'asc'}; tableState.filters.set('settlement', {values:new Set(['Уктус']),min:'',max:''});");
  assert.deepEqual(Array.from(run('getFiltered().map(r => r.id)')), [3, 1]);
  run('tableState.filters.clear(); tableState.sort = null;');
  run('tableState.visible = new Set(EstateTable.columns.map(c => c.key)); renderMapTable(allData);');
  assert.equal((element('mapTableHead').innerHTML.match(/scope="col"/g) || []).length, 35);
  assert.match(element('mapTableBody').innerHTML, /Женат/);
  assert.match(element('mapTableBody').innerHTML, /Сведения из реестра/);
  assert.match(element('mapTableColumnChoices').innerHTML, /Цифровой образ источника/);
});
