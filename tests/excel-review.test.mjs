import test from "node:test";
import assert from "node:assert/strict";
import * as XLSX from "xlsx";
import { sheets, compare } from "../server/excel-review.js";
import { patches } from "../server/admin/editor-excel.js";

function workbook(rows) {
  const b = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(b, XLSX.utils.aoa_to_sheet(rows), "Сводный");
  return sheets(XLSX.write(b, { type: "buffer", bookType: "xlsx" }))[0];
}
const snapshot = {
  settlements: [
    { id: "ekb", name: "Екатеринбург" },
    { id: "ni", name: "Нижне-Исетск" },
  ],
  records: [
    { id: 1, settlementId: "ekb", num: "1", name: "Анна", localEdit: true },
    {
      id: 2,
      settlementId: "ni",
      num: "1.0",
      name: "Иван",
      extra: { Аршин: 2 },
      sourceData: { Источник: "Архив" },
    },
  ],
};
test("summary sheet matches settlement and decimal estate numbers, keeps blanks and manual edits", () => {
  const sheet = workbook([
    ["Заголовок"],
    [
      "Поселение",
      "№ усадьбы",
      "Имя",
      "Класс",
      "Улица / часть города",
      "Порядковый номер строки в таблице",
    ],
    ["Екатеринбург", 1, "Ирина"],
    ["Нижне-Исетский завод", 1, null, 9, "Новая", 22],
  ]);
  const result = compare(sheet, snapshot);
  assert.equal(result.matched, 2);
  assert.equal(result.changes[0].line, 3);
  assert.equal(result.changes[0].selected, false);
  result.changes.find((r) => r.prop === "street").selected = false;
  assert.deepEqual(patches(result.changes, snapshot.records), [
    {
      id: 2,
      changes: {
        extra: { Аршин: 2, "Ранг согласно табели": 9 },
        sourceData: {
          Источник: "Архив",
          "Порядковый номер строки в таблице": 22,
        },
      },
    },
  ]);
  assert.deepEqual(snapshot.records[1].extra, { Аршин: 2 });
});
test("duplicate keys, unknown settlement and missing records cannot be applied", () => {
  const sheet = workbook([
    ["Поселение", "№ усадьбы", "Имя"],
    ["Екатеринбург", 1, "А"],
    ["Екатеринбург", "1.0", "Б"],
    ["", 1, "В"],
    ["Екатеринбург", 9, "Г"],
  ]);
  const result = compare(sheet, snapshot, "ekb");
  assert.equal(result.issues.length, 4);
  assert.equal(result.changes.length, 0);
});
test("invalid area is excluded, fields are idempotent and false is preserved", () => {
  const sheet = workbook([
    ["№ усадьбы", "Площадь участка (кв. саж.)", "Дворянское достоинство"],
    [1, "166,(6)", false],
  ]);
  const result = compare(sheet, snapshot, "ni");
  assert.equal(result.issues.length, 1);
  const [edit] = patches(result.changes, snapshot.records);
  assert.equal(edit.changes.extra.Дворянство, false);
  assert.equal(
    compare(
      sheet,
      { ...snapshot, records: [{ ...snapshot.records[1], ...edit.changes }] },
      "ni",
    ).changes.length,
    0,
  );
});
