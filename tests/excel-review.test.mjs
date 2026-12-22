import test from "node:test";
import assert from "node:assert/strict";
import * as XLSX from "xlsx";
import { sheets, compare } from "../server/excel-review.js";
import { patches, planExcel } from "../server/admin/editor-excel.js";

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
  assert.deepEqual(result.blanks.map(b=>[b.id,b.old]),[[2,"Иван"]]);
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
test("duplicates and unknown towns are excluded, missing records can be added", () => {
  const sheet = workbook([
    ["Поселение", "№ усадьбы", "Имя"],
    ["Екатеринбург", 1, "А"],
    ["Екатеринбург", "1.0", "Б"],
    ["", 1, "В"],
    ["Екатеринбург", 9, "Г"],
  ]);
  const result = compare(sheet, snapshot, "ekb");
  assert.equal(result.issues.length, 3);
  assert.deepEqual(result.additions,[{num:"9",settlementId:"ekb",name:"Г"}]);
  assert.equal(result.changes.length, 0);
});
test("invalid area is excluded, fields are idempotent and false is preserved", () => {
  const sheet = workbook([
    ["№ усадьбы", "Площадь участка (кв. саж.)", "Дворянское достоинство"],
    [1, "166,(x)", false],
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

test("mixed import reads the summary once and scopes numbers to each settlement", async () => {
  const { readWorkbook } = await import("../server/ingest-core.js");
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([
    ["№ усадьбы", "Фамилия"], [1, "Черновик"],
  ]), "Екатеринбург");
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([
    ["Поселение", "№ усадьбы", "Улица / часть города", "Класс"],
    ["Екатеринбург", 1, "Первая", 5],
    ["Уктусский завод", 1, "Вторая", 6],
  ]), "Сводный");
  const result = readWorkbook(XLSX.write(book, { type: "buffer", bookType: "xlsx" }));
  assert.deepEqual(result.records.map(r => [r.settlementId, r.num, r.street, r.extra["Ранг согласно табели"]]),
    [["ekb", "1", "Первая", 5], ["uktus", "1", "Вторая", 6]]);
  assert.equal(result.warnings.length, 0);
});

test("single Excel preview scopes archives to the sheet and separates additions from overwrites", () => {
  const data = structuredClone(snapshot);
  data.records.push({id:3,num:"2",settlementId:"ekb"});
  const result = compare(workbook([
    ["Поселение","№ усадьбы","Имя","Класс"],
    ["Екатеринбург",1,"Ирина",7],
    ["Екатеринбург",3,"Иван",9],
  ]),data);
  const added = planExcel(result,data.records,"add");
  assert.equal(added[0].action,"create");
  assert.equal(added[0].changes.name,"Иван");
  assert.deepEqual(added[1],{id:1,changes:{extra:{"Ранг согласно табели":7}}});
  assert.deepEqual(planExcel(result,data.records,"delete"),[{action:"archive",id:3}]);
  const all = planExcel(result,data.records,"replace");
  assert.equal(all.length,3);
  assert.equal(all[1].changes.name,"Ирина");
  assert.equal(all[2].id,3);
});

test("repeating area keeps source notation and imported fields recognize Excel and legacy labels",async()=>{
  const header = "Площадь участка (кв. саж.)";
  const rows = [["№ усадьбы",header,"Дворянское достоинство","Класс"],[1,"166,(6)",false,9]];
  const sheet = workbook(rows);
  const record = {...snapshot.records[1],extra:{"Класс":9},sourceData:{"Дворянское достоинство":false,"Источник":"Архив"}};
  const data = {...snapshot,records:[record]};
  const result = compare(sheet,data,"ni");
  assert.equal(result.issues.length,0);
  assert.equal(result.changes.length,1);
  const [{changes}] = planExcel(result,data.records,"add");
  assert.equal(changes.area_sazh,500/3);
  assert.deepEqual(changes.sourceData,{...record.sourceData,[header]:"166,(6)"});
  assert.equal(compare(sheet,{...data,records:[{...record,...changes}]},"ni").changes.length,0);
  const {parseArea}=await import("../server/ingest-core.js");
  assert.ok(Math.abs(parseArea("1,2(34)") - 1.2343434343434343)<1e-12);
});
