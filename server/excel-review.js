import * as XLSX from "xlsx";
import { fieldName, parseArea } from "./ingest-core.js";

const clean = (v) =>
  String(v ?? "")
    .trim()
    .replace(/\s+/g, " ");
const key = (v) => clean(v).toLowerCase().replace(/ё/g, "е");
const town = (v) =>
  ({ "уктусский завод": "уктус", "нижне-исетский завод": "нижне-исетск" })[
    key(v)
  ] || key(v);
const aliases = new Map(
  Object.entries({
    поселение: "settlement",
    "населенный пункт": "settlement",
    settlement: "settlement",
    "улица / часть города": "street",
    "усадебные постройки, назначение участка": "buildingType",
    "сословно-профессиональная принадлежность": "soslovie",
    "площадь участка (кв. саж.)": "area_sazh",
    "цифровой образ источника": "scanUrl",
    notes: "notes",
    должность: "position",
    класс: "extra:Ранг согласно табели",
    "дворянское достоинство": "extra:Дворянство",
    "отношение к службе": "extra:Статус мужчины",
    "площадь участка (кв. арш.)": "extra:Аршин",
    "площадь участка (кв. четв.)": "extra:Четверть",
  }),
);
const simple = (v) =>
  key(v).replace(/ \((?:если указано|действующий \/ отставной)\)$/, "");
for (const name of [
  "Ранг согласно табели",
  "Дворянство",
  "Статус мужчины",
  "Аршин",
  "Четверть",
  "Фамилия супруга",
  "Имя супруга",
  "Отчество супруга",
  "Сведения о награждениях",
  "Род институции",
  "Название институции",
])
  aliases.set(key(name), "extra:" + name);
function column(label) {
  const name = aliases.get(simple(label)) || fieldName(label);
  return typeof name === "string" ? name : null;
}
export function sheets(buffer) {
  const book = XLSX.read(buffer, { type: "array" });
  return book.SheetNames.map((name) => {
    const rows = XLSX.utils.sheet_to_json(book.Sheets[name], {
      header: 1,
      range: 0,
      blankrows: true,
    });
    const header = rows.findIndex((row) =>
      row.some((v) => column(v) === "num"),
    );
    if (header < 0) return null;
    const columns = Array.from(rows[header], (v) => ({
      label: clean(v),
      field: column(v),
    }));
    return { name, columns, first: header + 2, rows: rows.slice(header + 1) };
  }).filter(Boolean);
}
export function compare(sheet, snapshot, fallback) {
  const { columns, rows, first } = sheet;
  const fields = columns.map((c) => c.field);
  const number = fields.indexOf("num"),
    place = fields.indexOf("settlement");
  const duplicate = fields.find((f, i) => f && fields.indexOf(f) !== i);
  if (duplicate)
    throw Error(
      "Несколько столбцов для одного поля. Проверьте заголовки таблицы.",
    );
  const towns = new Map();
  for (const s of snapshot.settlements)
    for (const n of [s.name, s.id]) {
      const k = town(n);
      towns.set(k, towns.has(k) && towns.get(k)?.id !== s.id ? null : s);
    }
  const known = new Map(),
    counts = new Map();
  const identity = (s, n) =>
    JSON.stringify([s.id, key(n).replace(/^(\d+)[.,]0+$/, "$1")]);
  for (const record of snapshot.records) {
    const id = identity({ id: record.settlementId }, record.num);
    known.set(id, known.has(id) ? null : record);
  }
  const source = [];
  rows.forEach((row, i) => {
    const num = clean(row[number]);
    if (!num && !row.some((v) => clean(v) && v !== false)) return;
    const name = place < 0 ? fallback : row[place],
      s = towns.get(town(name));
    const id = s && num ? identity(s, num) : null;
    if (id) counts.set(id, (counts.get(id) || 0) + 1);
    source.push({
      row,
      settlementId: s?.id,
      num,
      id,
      line: first + i,
      city: s?.name || clean(name),
    });
  });
  const changes = [],
    issues = [],
    same = [];
  const blanks = [];
  const additions = [],
    scope = new Set();
  let matched = 0;
  for (const { row, num, id, line, city, settlementId } of source) {
    let record = known.get(id);
    const info = {
      num,
      city,
      line,
      owner: record
        ? [record.surname, record.name, record.patronymic]
            .filter(Boolean)
            .join(" ")
        : "",
    };
    const reason = !num
      ? "Нет номера"
      : !id
        ? "Неизвестное поселение"
        : counts.get(id) > 1
          ? "Повтор в Excel"
          : record === null
            ? "Повтор в базе"
            : "";
    if (reason) {
      issues.push({ ...info, label: reason });
      continue;
    }
    scope.add(settlementId);
    const fresh = !record;
    if (fresh) record = { num, settlementId };
    else matched++;
    const start = changes.length,
      errors = issues.length;
    columns.forEach(({ field, label }, j) => {
      if (!field || field === "num" || field === "settlement") return;
      let value = clean(row[j]),
        old = record[field],
        group = null,
        prop = field;
      if (field === "area_sazh" && value) {
        value = parseArea(value);
        if (!Number.isFinite(value) || value < 0) {
          issues.push({
            ...info,
            label: "Проверьте площадь",
            value: clean(row[j]),
          });
          return;
        }
      }
      if (field.startsWith("extra:") || field === "sourceKey") {
        group = field === "sourceKey" ? "sourceData" : "extra";
        const title = group === "extra" ? field.slice(6) : label;
        const find = (obj) =>
          Object.keys(obj || {}).find(
            (k) =>
              simple(k) === simple(title) ||
              (group === "extra" && column(k) === field),
          );
        prop = find(record[group]) || title;
        old =
          record[group]?.[prop] ?? record.sourceData?.[find(record.sourceData)];
        value = row[j];
        if (field === "extra:Дворянство") {
          if (["да", "true"].includes(key(value))) value = true;
          if (["нет", "false"].includes(key(value))) value = false;
        }
      }
      if (!clean(value)) {
        if (!fresh && clean(old))
          blanks.push({ id: record.id, line, city, num, label, old });
        return;
      }
      if (clean(old) === clean(value)) return;
      if (
        field === "area_sazh" &&
        old != null &&
        old !== "" &&
        Math.abs(Number(old) - value) < 1e-10
      )
        return;
      changes.push({
        ...info,
        id: record.id,
        group,
        prop,
        label,
        old,
        value,
        ...(field === "area_sazh" && clean(row[j]).includes("(")
          ? { sourceValue: row[j] }
          : {}),
        manual: !!record.localEdit,
        selected: !record.localEdit,
      });
    });
    if (fresh) {
      for (const { group, prop, value, sourceValue, label } of changes.splice(
        start,
      )) {
        if (sourceValue != null)
          (record.sourceData ??= {})[label] = sourceValue;
        if (group) (record[group] ??= {})[prop] = value;
        else record[prop] = value;
      }
      if (issues.length === errors) additions.push(record);
    } else if (changes.length === start && issues.length === errors)
      same.push({ ...info, label: "Без изменений" });
  }
  return {
    changes,
    issues,
    same,
    matched,
    additions,
    blanks,
    removals: snapshot.records
      .filter(
        (r) =>
          scope.has(r.settlementId) &&
          !counts.has(identity({ id: r.settlementId }, r.num)),
      )
      .map((r) => r.id),
    ignored: columns.filter((c) => c.label && !c.field).map((c) => c.label),
  };
}
