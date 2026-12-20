let mapTableOpen = false;
let mapTableSelectedId = null;
let mapTableFrame;
const mapRowHeight = 38;
const mapRowBuffer = 8;
let mapTableView;
const mapColumnWidths = new Map();
const mapWidthsKey = 'ekb.map.columnWidths.v1';
function restoreMapWidths() {
  try {
    const saved = JSON.parse(window.localStorage.getItem(mapWidthsKey) || '{}');
    for (const { key } of EstateTable.columns) {
      const size = saved[key];
      if (Number.isInteger(size) && size >= (key === 'num' ? 48 : 72) &&
          size <= (key === 'num' ? 140 : 800)) mapColumnWidths.set(key, size);
    }
  } catch { /* Storage may be disabled or contain an invalid old value. */ }
}
function saveMapWidths() {
  try {
    window.localStorage.setItem(mapWidthsKey, JSON.stringify(Object.fromEntries(mapColumnWidths)));
  } catch { /* Keep in-memory widths when storage is unavailable. */ }
}
const defaultMapWidths = {
  num: 92, settlement: 150, owner: 220, street: 210, soslovie: 200,
  sex: 84, area_sazh: 120, source: 210, servicePlace: 210, registrationPlace: 210
};

function mapTableHeader(column, compact = false) {
  const { key, label } = column;
  const width = !compact ? null : key === 'num' ? 52 : mapColumnWidths.get(key) ?? defaultMapWidths[key] ?? 160;
  const direction = tableState.sort?.key === key ? tableState.sort.direction : null;
  return `<th scope="col" data-column="${key}"${compact ? ` style="width:${width}px"` : ""} title="${esc(label)}" aria-label="${esc(label)}" aria-sort="${direction ? direction === 'asc' ? 'ascending' : 'descending' : 'none'}"><div class="map-heading"><button type="button" class="map-cell-text" data-sort-column="${key}">${key === 'num' ? '№' : esc(label)}${direction ? direction === 'asc' ? ' ↑' : ' ↓' : ''}</button>${compact ? '' : attributeFilterButton(column)}</div>${!compact || key === 'num' ? '' : `<span
    class="column-grip" role="separator" aria-orientation="vertical" tabindex="0"
    aria-label="Ширина атрибута «${esc(label)}»" title="Потяните для изменения ширины. Двойной щелчок — сброс"
    aria-valuemin="${key === 'num' ? 84 : 72}" aria-valuemax="${key === 'num' ? 140 : 800}" aria-valuenow="${width}"></span>`}</th>`;
}

function initMapColumnResize(head) {
  function resize(grip, width) {
    const cell = grip.parentElement;
    const size = Math.round(Math.max(Number(grip.getAttribute('aria-valuemin')),
      Math.min(Number(grip.getAttribute('aria-valuemax')), width)));
    mapColumnWidths.set(cell.dataset.column, size);
    cell.style.width = size + 'px';
    grip.setAttribute('aria-valuenow', size);
  }
  head.addEventListener('pointerdown', event => {
    const grip = event.target.closest('.column-grip');
    if (!grip || event.button !== 0 || !event.isPrimary) return;
    const start = event.clientX;
    const width = grip.parentElement.offsetWidth;
    grip.setPointerCapture(event.pointerId);
    let frame;
    let pending;
    grip.onpointermove = move => {
      if (move.pointerId !== event.pointerId) return;
      pending = width + move.clientX - start;
      if (frame == null) frame = requestAnimationFrame(() => {
        frame = null;
        resize(grip, pending);
      });
    };
    grip.onlostpointercapture = () => {
      grip.onpointermove = null;
      if (frame != null) {
        cancelAnimationFrame(frame);
        resize(grip, pending);
      }
      saveMapWidths();
    };
  });
  head.addEventListener('keydown', event => {
    const grip = event.target.closest('.column-grip');
    if (!grip || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    resize(grip, grip.parentElement.offsetWidth + (event.key === 'ArrowRight' ? 12 : -12));
    saveMapWidths();
  });
  head.addEventListener('dblclick', event => {
    const grip = event.target.closest('.column-grip');
    if (grip) {
      resize(grip, defaultMapWidths[grip.parentElement.dataset.column] ?? 160);
      saveMapWidths();
    }
  });
}

function mapTableColumns() {
  return EstateTable.columns.filter(column => tableState.visible.has(column.key));
}
function mapTableInset() {
  if (!mapTableOpen || isMobileViewport()) return 0;
  return document.querySelector('#map .kg-inset-probe')?.offsetWidth || 0;
}
function isMapTableRowSelected(id) {
  return mapGroupSelection.has(Number(id)) ||
    (mapTableSelectedId !== null && Number(id) === Number(mapTableSelectedId));
}
function mapTableRowHtml(record, columns, index) {
  const selected = isMapTableRowSelected(record.id);
  return `<tr tabindex="0" aria-rowindex="${index + 2}" data-id="${esc(record.id)}" aria-selected="${selected}"${selected ? ' class="is-selected"' : ''}>${estateCells(record, columns, true)}</tr>`;
}

function estateCells(record, columns, compact = false) {
  return columns.map(column => {
    const value = tableCell(record, column);
    const title = column.key === 'scanUrl' ? '' : ` title="${value}"`;
    const star = tableState.focus.has(Number(record.id)) ? '<span class="table-focus-mark">★</span>' : '';
    return `<td data-column="${column.key}"${title}><span class="map-cell-text">${!compact && column.key === 'num' ? estateCheck(record) + star : ''}${value}</span></td>`;
  }).join('');
}
function estateCheck(record) {
  const id = Number(record.id);
  return `<input type="checkbox" class="estate-check" data-estate-check="${id}" aria-label="Выбрать усадьбу №${esc(formatNum(record.num))}" ${mapGroupSelection.has(id) ? 'checked' : ''}>`;
}

function toggleEstateCheck(event) {
  const check = event.target.closest('[data-estate-check]');
  if (!check) return;
  const id = Number(check.dataset.estateCheck);
  if (check.checked) mapGroupSelection.add(id);
  else mapGroupSelection.delete(id);
  if (mapTableSelectedId !== null) closeSelected(true);
  syncMapGroupSelection();
  refreshMapTableGroupSelection();
}

function bindSelectionControls(onlyId, clearId) {
  document.getElementById(onlyId).addEventListener('click', () => {
    tableState.onlyMarked = !tableState.onlyMarked && mapGroupSelection.size > 0;
    update();
    if (document.getElementById('page-map').classList.contains('active')) zoomToSelection();
  });
  document.getElementById(clearId).addEventListener('click', () => {
    closeSelected();
    if (clearId === 'mapTableShowAll') document.getElementById('mapTableTitle').focus({ preventScroll: true });
  });
}

function refreshSelectionControls() {
  const size = mapGroupSelection.size;
  for (const id of ['mapTableSelectionTools', 'dataSelection']) document.getElementById(id).hidden = !size;
  for (const id of ['mapTableOnly', 'dataOnly']) {
    const button = document.getElementById(id);
    button.textContent = tableState.onlyMarked ? 'Показать все' : `Только выбранные · ${size}`;
    button.setAttribute('aria-pressed', String(tableState.onlyMarked));
  }
  document.querySelectorAll('[data-estate-check]').forEach(check => {
    check.checked = mapGroupSelection.has(Number(check.dataset.estateCheck));
  });
  if (!mapTableOpen || !mapTableView) return;
  const rows = size ? mapTableView.rows.filter(r => mapGroupSelection.has(Number(r.id))) : mapTableView.rows;
  document.getElementById('mapTableTitle').textContent = `Выбрано участков: ${tableFormat(rows.length)}`;
  const stats = EstateTable.statistics(rows);
  document.getElementById('mapTableSelectionStats').textContent = stats.included
    ? `Средняя площадь: ${tableFormat(stats.mean)} саж²` : 'Средняя площадь: —';
}

// Keep the full scrollbar range, but only mount rows around the viewport.
function paintMapRows() {
  if (!mapTableOpen || !mapTableView) return;
  const { rows, columns, viewport, body } = mapTableView;
  const first = Math.floor(viewport.scrollTop / mapRowHeight) || 0;
  const count = Math.ceil((viewport.clientHeight || 380) / mapRowHeight);
  const block = Math.floor(first / mapRowBuffer) * mapRowBuffer;
  const start = Math.max(0, Math.min(block - mapRowBuffer, rows.length - count - mapRowBuffer));
  const end = Math.min(rows.length, block + count + 2 * mapRowBuffer);
  if (mapTableView.start === start && mapTableView.end === end) return;
  Object.assign(mapTableView, { start, end });
  const spacer = n => n ? `<tr class="row-spacer" aria-hidden="true"><td colspan="${columns.length}" style="height:${n * mapRowHeight}px"></td></tr>` : '';
  const focused = document.activeElement?.closest?.('#mapTableBody tr[data-id]')?.dataset.id;
  body.innerHTML = rows.length ? spacer(start) +
    rows.slice(start, end).map((row, i) => mapTableRowHtml(row, columns, start + i)).join('') +
    spacer(rows.length - end) :
    `<tr><td colspan="${columns.length}" class="map-table-empty">Усадьбы не найдены. Измените поиск или фильтры.</td></tr>`;
  if (focused) (body.querySelector(`tr[data-id="${Number(focused)}"]`) || viewport).focus({ preventScroll: true });
}

function scheduleMapRows() {
  if (!mapTableOpen || mapTableFrame != null) return;
  mapTableFrame = requestAnimationFrame(() => {
    mapTableFrame = undefined;
    paintMapRows();
  });
}

function renderMapTable(filtered) {
  if (!mapTableOpen) return;
  const rows = filtered;
  const columns = mapTableColumns();
  document.getElementById('mapTableHead').innerHTML = '<tr>' + columns.map(column => mapTableHeader(column, true)).join('') + '</tr>';
  document.getElementById('mapTableColumnChoices').innerHTML = EstateTable.columns.map(column =>
    `<label><input type="checkbox" data-map-column="${column.key}" ${tableState.visible.has(column.key) ? 'checked' : ''} ${column.key === 'num' ? 'disabled' : ''}>${esc(column.label)}</label>`).join('');
  document.getElementById('mapTableColumnsSummary').textContent = `Атрибуты · ${columns.length}`;
  if (mapTableFrame != null) cancelAnimationFrame(mapTableFrame);
  mapTableFrame = undefined;
  const body = document.getElementById('mapTableBody');
  const viewport = document.getElementById('mapTableViewport');
  if (rows.length !== mapTableView?.rows.length || rows[0] !== mapTableView?.rows[0]) {
    viewport.scrollTop = 0;
    softenResults(viewport);
  }
  mapTableView = { rows, columns, viewport, body };
  body.parentElement?.setAttribute('aria-rowcount', rows.length + 1);
  paintMapRows();
  revealMapTableRow();
  refreshSelectionControls();
}

function setMapTable(open) {
  if (mapTableOpen === open) return;
  mapTableOpen = open;
  document.getElementById("mapTablePanel").hidden = !open;
  document.getElementById("mapTableOpen").hidden = open;
  document.getElementById("page-map").classList.toggle("has-map-table", open);
  if (typeof layoutMapPanels === 'function') layoutMapPanels();
  document.getElementById("mapTableOpen").setAttribute("aria-expanded", String(open));
  if (open) renderMapTable(getFiltered());
  else if (mapTableFrame != null) {
    cancelAnimationFrame(mapTableFrame);
    mapTableFrame = undefined;
  }
  if (window.map) window.map.invalidateSize();
}

function showMapTableRow(row, extendSelection) {
  if (!row) return;
  const id = Number(row.dataset.id);
  if (extendSelection) {
    const feature = estateLayer?.byId?.get(id);
    if (!feature) return;
    const hadFocus = document.activeElement === row;
    selectMapEstates([feature], true);
    if (hadFocus) {
      const next = document.querySelector(`#mapTableBody tr[data-id="${id}"]`) || document.getElementById('mapTableTitle');
      next.focus({ preventScroll: true });
    }
    return;
  }
  focusOnItem(id, mapGroupSelection.size > 0);
  if (mapTableSelectedId !== id) selectMapTableRow(id);
}

function refreshMapTableGroupSelection(openForSelection = false) {
  if (tableState.onlyMarked) {
    if (!mapGroupSelection.size) tableState.onlyMarked = false;
    update();
  } else {
    refreshMapTableSelection();
    refreshSelectionControls();
  }
  if (!mapTableOpen && openForSelection && mapGroupSelection.size) setMapTable(true);
}

function revealMapTableRow() {
  if (!mapTableOpen || !mapTableView || mapTableSelectedId === null) return null;
  const { rows, viewport, start, end } = mapTableView;
  const index = rows.findIndex(record => Number(record.id) === Number(mapTableSelectedId));
  if (index < 0) return null;
  if (index < start || index >= end) {
    viewport.scrollTop = Math.max(0, index * mapRowHeight - (viewport.clientHeight || 380) / 2);
    paintMapRows();
  }
  const row = document.querySelector(`#mapTableBody tr[data-id="${mapTableSelectedId}"]`);
  if (!row) return null;
  row.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  return mapTableSelectedId;
}

function bindRowStroke(body, viewport) {
  let suppressClick = false;
  body.addEventListener('pointerdown', event => {
    const row = event.target.closest('tr[data-id]');
    if (!row || event.button !== 0 || !event.isPrimary || !(event.ctrlKey || event.metaKey) ||
        event.target.closest('button')) return;
    event.preventDefault();
    suppressClick = true;
    const rows = mapTableView.rows;
    const pointer = event.pointerId;
    const adding = !mapGroupSelection.has(Number(row.dataset.id));
    let last = Number(row.getAttribute('aria-rowindex')) - 2;
    let y = event.clientY, frame;
    viewport.setPointerCapture(pointer);
    if (mapTableSelectedId !== null) closeSelected(true);
    function mark(index) {
      for (let i = Math.min(last, index); i <= Math.max(last, index); i++) {
        const id = Number(rows[i].id);
        if (adding) mapGroupSelection.add(id);
        else mapGroupSelection.delete(id);
      }
      last = index;
      syncMapGroupSelection();
      refreshMapTableSelection();
      // Keep the toolbar height fixed until release so rows stay under the pointer.
    }
    function move() {
      frame = null;
      if (mapTableView.rows !== rows) return;
      const box = viewport.getBoundingClientRect();
      const top = box.top + document.getElementById('mapTableHead').offsetHeight;
      const bottom = box.top + viewport.clientHeight;
      const before = viewport.scrollTop;
      if (y < top + 12 || y > bottom - 12) viewport.scrollTop += y < top + 12 ? -12 : 12;
      const offset = viewport.scrollTop + Math.max(0, Math.min(y, bottom - 1) - top);
      const index = Math.min(rows.length - 1, Math.floor(offset / mapRowHeight));
      if (index !== last) mark(index);
      if (before !== viewport.scrollTop) frame = requestAnimationFrame(move);
    }
    mark(last);
    viewport.onpointermove = e => {
      if (e.pointerId !== pointer) return;
      y = e.clientY;
      if (frame == null) frame = requestAnimationFrame(move);
    };
    viewport.onlostpointercapture = () => {
      viewport.onpointermove = viewport.onlostpointercapture = null;
      if (frame != null) {
        cancelAnimationFrame(frame);
        move();
        cancelAnimationFrame(frame);
      }
      refreshMapTableGroupSelection();
      setTimeout(() => { suppressClick = false; }, 0);
    };
  });
  body.addEventListener('click', event => {
    if (suppressClick) event.preventDefault();
  });
}

function initMapTable() {
  restoreMapWidths();
  const viewport = document.getElementById('mapTableViewport');
  viewport.style?.setProperty('--row-height', mapRowHeight + 'px');
  viewport.addEventListener('scroll', scheduleMapRows, { passive: true });
  if (window.ResizeObserver) new ResizeObserver(scheduleMapRows).observe(viewport);
  initMapColumnResize(document.getElementById('mapTableHead'));
  document.getElementById("mapTableOpen").addEventListener("click", () => setMapTable(true));
  document.getElementById("mapTableClose").addEventListener("click", () => setMapTable(false));
  bindSelectionControls('mapTableOnly', 'mapTableShowAll');
  document.getElementById('mapTableHead').addEventListener('click', event => {
    const button = event.target.closest('button');
    if (button?.dataset.sortColumn) sortEstateTable(button.dataset.sortColumn);
    if (button?.dataset.filterColumn) openTableFilter(button.dataset.filterColumn, button);
  });
  document.getElementById('mapTableExport').addEventListener('click', () =>
    exportEstateRows(getFiltered().filter(row => mapGroupSelection.has(Number(row.id)))));
  const body = document.getElementById("mapTableBody");
  bindRowStroke(body, viewport);
  document.getElementById('mapTableColumnChoices').addEventListener('change', event => {
    const key = event.target.dataset.mapColumn;
    if (key) setTableColumnVisibility(key, event.target.checked);
  });
  body.addEventListener('click', event => {
    if (event.defaultPrevented) return;
    const scan = event.target.closest('[data-scan-id]');
    if (scan) { openEstateScan(Number(scan.dataset.scanId)); return; }
    showMapTableRow(event.target.closest('tr[data-id]'), event.ctrlKey || event.metaKey);
  });
  body.addEventListener("keydown", e => {
    if (e.key === "Enter" && !e.target.closest("button,input")) {
      showMapTableRow(e.target.closest("tr[data-id]"), e.ctrlKey || e.metaKey);
    }
  });
}

function selectMapTableRow(id) {
  mapTableSelectedId = id;
  refreshMapTableSelection();
  revealMapTableRow();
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
