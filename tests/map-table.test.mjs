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
      classList: { toggle() {}, remove() {} }, setAttribute() {},
      insertAdjacentHTML(_position, content) { this.innerHTML += content; },
      click() { this.clicked = true; },
      focus() { this.focused = true; },
      scrollIntoView() { this.scrolled = true; },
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
    document: { addEventListener() {}, getElementById: element, querySelector: element, querySelectorAll: () => [] },
    update() {}, esc: String, formatNum: String, formatArchiveSource: String,
  });
  for (const file of ['utils', 'map', 'filters', 'table-model', 'table', 'map-table']) vm.runInContext(fs.readFileSync(`js/${file}.js`, 'utf8'), context);
  vm.runInContext('initFiltersState(); mapTableOpen = true;', context);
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

test('map table replaces pending batches and highlights a row appended after selection', () => {
  const { run, element, flushFrames } = setup();
  run(`
    allData = Array.from({length: 140}, (_, index) => ({id: index + 1, num: String(index + 1)}));
    renderMapTable(allData);
  `);
  const body = element('mapTableBody');
  assert.equal((body.innerHTML.match(/data-id=/g) || []).length, 64);
  run('renderMapTable(allData.slice(65)); selectMapTableRow(140);');
  flushFrames();
  assert.equal((body.innerHTML.match(/data-id=/g) || []).length, 75);
  assert.doesNotMatch(body.innerHTML, /data-id="1"/);
  assert.match(body.innerHTML, /data-id="140" aria-selected="true"/);
});

test('map table uses the exact search and sidebar selection, including zero results', () => {
  const { run, element } = setup();
  run("searchQuery = 'петров'; state.settlement.add('Уктус'); renderMapTable(getFiltered());");
  assert.match(element('mapTableBody').innerHTML, /data-id="1"/);
  assert.doesNotMatch(element('mapTableBody').innerHTML, /data-id="2"/);
  run("searchQuery = 'несуществующий'; renderMapTable(getFiltered());");
  assert.match(element('mapTableBody').innerHTML, /Усадьбы не найдены/);
});

test('map table highlights group selections in later batches', () => {
  const { run, element, flushFrames } = setup();
  run(`
    allData = Array.from({length: 70}, (_, index) => ({id: index + 1, num: String(index + 1)}));
    renderMapTable(allData);
    mapGroupSelection.add(65).add(70);
  `);
  flushFrames();
  const html = element('mapTableBody').innerHTML;
  assert.match(html, /data-id="65" aria-selected="true"/);
  assert.match(html, /data-id="70" aria-selected="true"/);
  assert.match(html, /data-id="67" aria-selected="false"/);
});

test('opening selected estates transfers exactly those rows to the analysis table', () => {
  const { run, element } = setup();
  run(`
    setTableAIScope([2], 'Ответ помощника', 'Старый вопрос', [2], 'max');
    tableState.city = 'Екатеринбург';
    tableState.query = 'Павел';
    tableState.filters.set('area_sazh', {values: null, min: '200', max: ''});
    mapGroupSelection.add(1).add(3);
    openMapGroupInTable();
  `);
  assert.equal(element('.nav-item[data-page="data"]').clicked, true);
  assert.equal(element('estateTableTitle').focused, true);
  assert.equal(element('estateTableSection').scrolled, true);
  assert.equal(element('tableScopeSource').textContent, 'Выборка с карты');
  assert.deepEqual(Array.from(run('tableRows.map(record => record.id)')), [1, 3]);
  assert.match(element('tableSelectionStats').innerHTML, /<b>400<\/b>/);
  assert.equal(run('tableState.focus.size'), 0);

  run('mapGroupSelection.clear(); tableState.query = "Иванов"; filterTable();');
  assert.deepEqual(Array.from(run('tableRows.map(record => record.id)')), [3]);
  run('clearTableScope();');
  assert.deepEqual(Array.from(run('tableRows.map(record => record.id)')), [1, 2, 3]);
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

test('map table shares data columns and formatting without adding its own filters', () => {
  const { run, element } = setup();
  run("allData[0].sex = 'Мужчины'; allData[0].familyStatus = 'Женат'; allData[0].notes = 'Сведения из реестра'; renderMapTable(allData);");
  assert.match(element('mapTableHead').innerHTML, />Пол</);
  assert.match(element('mapTableBody').innerHTML, /Мужчины/);
  assert.doesNotMatch(element('mapTableHead').innerHTML, /data-filter-column/);
  run('tableState.visible = new Set(EstateTable.columns.map(c => c.key)); renderMapTable(allData);');
  assert.equal((element('mapTableHead').innerHTML.match(/scope="col"/g) || []).length, 25);
  assert.match(element('mapTableBody').innerHTML, /Женат/);
  assert.match(element('mapTableBody').innerHTML, /Сведения из реестра/);
  assert.match(element('mapTableColumnChoices').innerHTML, /Скан источника/);
});
