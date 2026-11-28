let mapTableOpen = false;
let mapTableSelectedId = null;
let mapTableFrame;
const mapTableBatchSize = 64;

function mapTableColumns() {
  return EstateTable.columns.filter(column => tableState.visible.has(column.key));
}
function isMapTableRowSelected(id) {
  return mapGroupSelection.has(Number(id)) ||
    (mapTableSelectedId !== null && Number(id) === Number(mapTableSelectedId));
}
function mapTableRowHtml(record, columns = mapTableColumns()) {
  const selected = isMapTableRowSelected(record.id);
  return `<tr tabindex="0" data-id="${esc(record.id)}" aria-selected="${selected}"${selected ? ' class="is-selected"' : ''}>${columns.map(column =>
    `<td data-column="${column.key}">${tableCell(record, column)}</td>`).join('')}</tr>`;
}
function renderMapTable(filtered) {
  if (!mapTableOpen) return;
  const columns = mapTableColumns();
  document.getElementById('mapTableHead').innerHTML = '<tr>' + columns.map(column =>
    `<th scope="col" data-column="${column.key}" title="${esc(column.label)}" aria-label="${esc(column.label)}">${column.key === 'num' ? '№' : esc(column.label)}</th>`).join('') + '</tr>';
  document.getElementById('mapTableColumnChoices').innerHTML = EstateTable.columns.map(column =>
    `<label><input type="checkbox" data-map-column="${column.key}" ${tableState.visible.has(column.key) ? 'checked' : ''} ${column.key === 'num' ? 'disabled' : ''}>${esc(column.label)}</label>`).join('');
  document.getElementById('mapTableColumnsSummary').textContent = `Столбцы · ${columns.length}`;
  if (mapTableFrame != null) cancelAnimationFrame(mapTableFrame);
  mapTableFrame = undefined;
  const body = document.getElementById('mapTableBody');
  const batch = (start, end) => filtered.slice(start, end).map(record => mapTableRowHtml(record, columns)).join('');
  let rendered = Math.min(filtered.length, mapTableBatchSize);
  body.innerHTML = batch(0, rendered) ||
    `<tr><td colspan="${columns.length}" class="map-table-empty">Усадьбы не найдены. Измените поиск или фильтры.</td></tr>`;
  function appendRows() {
    mapTableFrame = undefined;
    const end = Math.min(rendered + mapTableBatchSize, filtered.length);
    body.insertAdjacentHTML('beforeend', batch(rendered, end));
    rendered = end;
    if (rendered < filtered.length) mapTableFrame = requestAnimationFrame(appendRows);
  }
  if (rendered < filtered.length) mapTableFrame = requestAnimationFrame(appendRows);
  document.getElementById('mapTableCount').textContent =
    `Показано: ${filtered.length.toLocaleString('ru-RU')} из ${allData.length.toLocaleString('ru-RU')}`;
}

function setMapTable(open) {
  if (mapTableOpen === open) return;
  mapTableOpen = open;
  document.getElementById("mapTablePanel").hidden = !open;
  document.getElementById("mapTableOpen").hidden = open;
  document.getElementById("page-map").classList.toggle("has-map-table", open);
  document.getElementById("mapTableOpen").setAttribute("aria-expanded", String(open));
  if (open) renderMapTable(getFiltered());
  else if (mapTableFrame != null) {
    cancelAnimationFrame(mapTableFrame);
    mapTableFrame = undefined;
  }
  if (window.map) window.map.invalidateSize();
}

function showMapTableRow(row) {
  if (!row) return;
  clearMapGroupSelection();
  focusOnItem(Number(row.dataset.id));
  selectMapTableRow(Number(row.dataset.id));
}

function initMapTable() {
  document.getElementById("mapTableOpen").addEventListener("click", () => setMapTable(true));
  document.getElementById("mapTableClose").addEventListener("click", () => setMapTable(false));
  const body = document.getElementById("mapTableBody");
  document.getElementById('mapTableColumnChoices').addEventListener('change', event => {
    const key = event.target.dataset.mapColumn;
    if (key) setTableColumnVisibility(key, event.target.checked);
  });
  body.addEventListener('click', event => {
    const scan = event.target.closest('[data-scan-id]');
    if (scan) { openEstateScan(Number(scan.dataset.scanId)); return; }
    showMapTableRow(event.target.closest('tr[data-id]'));
  });
  body.addEventListener("keydown", e => {
    if (e.key === "Enter" && !e.target.closest("button")) showMapTableRow(e.target.closest("tr[data-id]"));
  });
}

function selectMapTableRow(id) {
  mapTableSelectedId = id;
  refreshMapTableSelection();
}

function refreshMapTableSelection() {
  document.querySelectorAll('#mapTableBody tr[data-id]').forEach(row => {
    const selected = isMapTableRowSelected(row.dataset.id);
    row.classList.toggle('is-selected', selected);
    row.setAttribute('aria-selected', String(selected));
  });
}
function openMapSelection(ids, description, question = '') {
  if (!applyDatabaseMapFilter(ids, description, question)) return false;
  document.querySelector('.nav-item[data-page="map"]').click();
  setMapTable(true);
  requestAnimationFrame(() => requestAnimationFrame(() => {
    window.map.invalidateSize(); fitToEstates(16, true);
  }));
  return true;
}
