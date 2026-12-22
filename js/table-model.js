// Shared, DOM-independent rules for the estate analysis table.
const EstateTable = (() => {
  // Keep the number pinned first on screen. CSV follows the Сводный worksheet order.
  const columns = [
    ['num', '№ усадьбы', true],
    ['settlement', 'Поселение', true],
    ['sourceRowNumber', 'Порядковый номер строки в таблице'],
    ['street', 'Улица / часть города', true],
    ['buildingType', 'Усадебные постройки, назначение участка', true],
    ['surname', 'Фамилия', true],
    ['name', 'Имя', true],
    ['patronymic', 'Отчество', true],
    ['sex', 'Пол', true],
    ['soslovie', 'Сословно-профессиональная принадлежность', true],
    ['familyStatus', 'Семейное положение (для женщин)'],
    ['spouseSurname', 'Фамилия супруга (если указано)'],
    ['spouseName', 'Имя супруга (если указано)'],
    ['spousePatronymic', 'Отчество супруга (если указано)'],
    ['nobility', 'Дворянское достоинство'],
    ['serviceType', 'Принадлежность к службе (для мужчин)'],
    ['rank', 'Чин', true],
    ['rankClass', 'Класс', true],
    ['position', 'Должность / род занятий'],
    ['serviceStatus', 'Отношение к службе'],
    ['servicePlace', 'Место службы'],
    ['registrationPlace', 'Место приписки'],
    ['awards', 'Сведения о награждениях'],
    ['institutionName', 'Название институции'],
    ['area_sazh', 'Площадь участка (кв. саж.)', true, true],
    ['arshin', 'Площадь участка (кв. арш.)'],
    ['quarter', 'Площадь участка (кв. четв.)'],
    ['source', 'Источник', true],
    ['notes', 'Примечание'],
    ['scanUrl', 'Цифровой образ источника'],
    ['owner', 'Владелец · ФИО'], ['institutionType', 'Род институции'],
    ['lat', 'Широта', false, true], ['lng', 'Долгота', false, true], ['id', 'ID записи', false, true],
  ].map(([key, label, visible = false, numeric = false]) => ({ key, label, visible, numeric }));
  const collator = new Intl.Collator('ru', { sensitivity: 'base', numeric: true });
  const normalize = value => String(value ?? '').toLowerCase().replace(/ё/g, 'е').trim();
  const legacy = {
    "spouseSurname": "Фамилия супруга",
    "spouseName": "Имя супруга",
    "spousePatronymic": "Отчество супруга",
    "nobility": "Дворянство",
    "rankClass": "Ранг согласно табели",
    "serviceStatus": "Статус мужчины",
    "awards": "Сведения о награждениях",
    "institutionName": "Название институции",
    "arshin": "Аршин",
    "quarter": "Четверть",
    "institutionType": "Род институции"
};
  const labels = new Map(columns.map(c=>[c.key,c.label]));
  const aliases = new Map();
  const simple = text => normalize(text).replace(/\s+/g,' ').replace(/ \((?:если указано|действующий \/ отставной)\)$/, '');
  for (const [k, old] of Object.entries(legacy)) {
    aliases.set(simple(old),labels.get(k));
    aliases.set(simple(labels.get(k)),labels.get(k));
  }
  const headerLabel = name => aliases.get(simple(name)) ?? name;
  const headerKey = name => simple(headerLabel(name));
  function nestedValue(record, key) {
    const label = labels.get(key);
    if (key === 'sourceRowNumber') return record.sourceData?.[label] ?? record.sourceKey ?? '';
    for (const obj of [record.extra,record.sourceData]) {
      if (!obj || typeof obj !== 'object') continue;
      const direct = obj[legacy[key]] ?? obj[label];
      if (direct != null) return direct;
      const alias = Object.keys(obj).find(name=>headerKey(name) === headerKey(label));
      if (alias !== undefined) return obj[alias];
    }
    return '';
  }
  function value(record, key) {
    if (key === 'num') return String(record.num ?? '').replace(/^(\d+)[.,]0+$/, '$1');
    if (Object.hasOwn(legacy,key) || key === 'sourceRowNumber') {
      const v = record[key] ?? nestedValue(record,key);
      if (key === 'nobility' && (v === 'true' || v === 'false')) return v === 'true' ? 'Да' : 'Нет';
      return typeof v === 'boolean' ? (v ? 'Да' : 'Нет') : v;
    }
    if (key === 'owner') return [record.surname, record.name, record.patronymic].filter(Boolean).join(' ');
    return record[key] ?? '';
  }
  function number(value) {
    if (value === null || value === undefined || String(value).trim() === '') return null;
    const n = Number(String(value).replace(',', '.'));
    return Number.isFinite(n) ? n : null;
  }
  function active(filter) {
    return Boolean(filter && (filter.values !== null || filter.text || filter.min !== '' || filter.max !== ''));
  }
  function matches(record, key, filter) {
    const v = value(record, key);
    if (filter.values !== null && !filter.values.has(String(v))) return false;
    if (filter.text && !normalize(v).includes(normalize(filter.text))) return false;
    if (filter.min !== '' || filter.max !== '') {
      const n = number(v);
      if (n === null) return false;
      if (filter.min !== '' && n < number(filter.min)) return false;
      if (filter.max !== '' && n > number(filter.max)) return false;
    }
    return true;
  }
  function select(records, state, ignoreKey = null) {
    const query = normalize(state.query);
    const selectionColumns = state.columns ?? columns;
    const rows = records.filter(record => {
      if (state.scope !== null && !state.scope.has(Number(record.id))) return false;
      if (state.city && record.settlement !== state.city) return false;
      for (const [key, filter] of state.filters) if (key !== ignoreKey && !matches(record, key, filter)) return false;
      return !query || selectionColumns.some(c => normalize(value(record, c.key)).includes(query));
    });
    if (state.sort) {
      const { key, direction } = state.sort;
      const column = selectionColumns.find(c => c.key === key);
      rows.sort((a, b) => {
        const av = value(a, key), bv = value(b, key);
        const an = column.numeric ? number(av) : av, bn = column.numeric ? number(bv) : bv;
        const am = an === null || av === '', bm = bn === null || bv === '';
        if (am !== bm) return am ? 1 : -1;
        const order = column.numeric ? (an ?? 0) - (bn ?? 0) : collator.compare(String(av), String(bv));
        return order * (direction === 'desc' ? -1 : 1) || Number(a.id) - Number(b.id);
      });
    }
    return rows;
  }
  function facets(records, state, key) {
    const counts = new Map();
    for (const record of select(records, state, key)) {
      const v = String(value(record, key));
      counts.set(v, (counts.get(v) || 0) + 1);
    }
    for (const v of state.filters.get(key)?.values || []) if (!counts.has(v)) counts.set(v, 0);
    return [...counts].sort(([a], [b]) => collator.compare(a, b));
  }
  function statistics(rows) {
    const areas = rows.map(r => number(r.area_sazh)).filter(n => n !== null && n > 0);
    const sum = areas.reduce((a, b) => a + b, 0);
    return { count: rows.length, sum, mean: areas.length ? sum / areas.length : null,
      included: areas.length, missing: rows.length - areas.length };
  }
  function csv(rows) {
    const ordered = [columns[1],columns[0],...columns.slice(2)];
    const cell = v => {
      let text = typeof v === 'number' ? String(v).replace('.', ',') : String(v ?? '');
      // Keep spreadsheet applications from treating imported text as formulas.
      if (typeof v !== 'number' && /^\s*[=+\-@]/.test(text)) text = "'" + text;
      return '"' + text.replace(/"/g, '""') + '"';
    };
    return '\uFEFF' + [ordered.map(c => cell(c.label)).join(';'),
      ...rows.map(r => ordered.map(c => cell(value(r, c.key))).join(';'))].join('\r\n');
  }
  return { columns, legacy, labels, headerLabel, headerKey, nestedValue, normalize, value, number, active, select, facets, statistics, csv };
})();
