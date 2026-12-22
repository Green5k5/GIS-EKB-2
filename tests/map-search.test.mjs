import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createContext, runInContext } from "node:vm";

const context = createContext({ window: {} });
for (const file of ["utils", "map"]) {
  runInContext(readFileSync(new URL("../js/" + file + ".js", import.meta.url), "utf8"), context);
}
const item = { num: 23, surname: "Петров", name: "Пётр", street: "Короткая односторонняя улица" };

test("map search matches fragments in any order and checks every word", () => {
  for (const query of ["сторон", "одностор корот", "ул.КОРОТКАЯ, односторонняя №23", "петр петров"]) {
    assert.ok(context.matchesSearch(item, query), query);
  }
  assert.equal(context.matchesSearch(item, "короткая береговая"), false);
  assert.equal(context.matchesSearch(item, "ул. Короткая Петров"), false);
  assert.equal(context.matchesSearch(item, "Короткая улица 2"), false);
});

test("estate popup includes an escaped street and handles missing names", () => {
  assert.match(context.estatePopupHtml({ street: "А & Б" }), /Улица \/ часть города<\/span><span>А &amp; Б/);
  assert.match(context.estatePopupHtml({}), /Улица \/ часть города<\/span><span>Не указана/);
});

test("estate popup uses the archival plan of the settlement", () => {
  for (const [settlementId, year, file] of [["ekb", 1810, 1122], ["uktus", 1810, 1133], ["ni", 1809, 7603]]) {
    const popup = context.estatePopupHtml({ settlementId });
    assert.ok(popup.includes(year + " г."));
    assert.ok(popup.includes("Д. " + file + "."));
  }
});
