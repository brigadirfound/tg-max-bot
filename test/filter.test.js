import assert from "node:assert/strict";
import { test } from "node:test";
import { createAdFilter } from "../src/filter.js";

const filter = createAdFilter({ adMarkers: ["erid"], skipWords: [] });
const post = (fields) => ({ text: "", extraText: "", entities: [], buttons: [], ...fields });

test("erid в тексте — реклама", () => {
  assert.match(filter(post({ text: "Реклама. ООО «Ромашка», ИНН 1234567890. erid: 2VtzqvXYZ" })), /erid/);
});

test("регистр не важен", () => {
  assert.ok(filter(post({ text: "ERID: LjN8KabcD" })));
});

test("erid в скрытой ссылке", () => {
  const entities = [{ type: "text_link", offset: 0, length: 6, url: "https://ya.cc/abc?erid=LjN8K" }];
  assert.ok(filter(post({ text: "Купить", entities })));
});

test("erid в кнопке", () => {
  assert.ok(filter(post({ text: "Новый курс", buttons: [[{ text: "Перейти", url: "https://example.com/?erid=XYZ" }]] })));
});

test("erid в подписи другой части альбома", () => {
  assert.ok(filter(post({ text: "Красивые фото", extraText: "erid: 2Vtzq" })));
});

test("обычный пост со словом «реклама» не трогаем", () => {
  assert.equal(filter(post({ text: "Запустил рекламу в Директе, делюсь цифрами" })), null);
});

test("erid внутри другого слова — не маркер", () => {
  assert.equal(filter(post({ text: "Periderm и ferider" })), null);
});

test("стоп-слова из настроек, в том числе на кириллице", () => {
  const custom = createAdFilter({ adMarkers: ["erid"], skipWords: ["#реклама"] });
  assert.match(custom(post({ text: "Новинка #Реклама" })), /стоп-слово/);
  assert.equal(custom(post({ text: "Новинка" })), null);
});
