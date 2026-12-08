import assert from "node:assert/strict";
import { test } from "node:test";
import { composeText, renderHtml, splitHtml, stripHtml } from "../src/format.js";

test("экранирует HTML в обычном тексте", () => {
  assert.equal(renderHtml("a < b & c > d"), "a &lt; b &amp; c &gt; d");
});

test("жирный, курсив и ссылка с амперсандом", () => {
  const text = "Привет, мир! Сайт";
  const entities = [
    { type: "bold", offset: 0, length: 6 },
    { type: "italic", offset: 8, length: 3 },
    { type: "text_link", offset: 13, length: 4, url: "https://example.com/?a=1&b=2" },
  ];
  assert.equal(
    renderHtml(text, entities),
    '<b>Привет</b>, <i>мир</i>! <a href="https://example.com/?a=1&amp;b=2">Сайт</a>',
  );
});

test("вложенные и пересекающиеся сущности дают корректный HTML", () => {
  const text = "abcdefghij";
  const nested = [
    { type: "bold", offset: 0, length: 10 },
    { type: "italic", offset: 2, length: 3 },
  ];
  assert.equal(renderHtml(text, nested), "<b>ab<i>cde</i>fghij</b>");
  const overlap = [
    { type: "bold", offset: 0, length: 6 },
    { type: "italic", offset: 3, length: 7 },
  ];
  assert.equal(renderHtml(text, overlap), "<b>abc<i>def</i></b><i>ghij</i>");
});

test("смещения в UTF-16: эмодзи не сдвигают разметку", () => {
  assert.equal(renderHtml("🔥 Акция", [{ type: "bold", offset: 3, length: 5 }]), "🔥 <b>Акция</b>");
});

test("упоминание ведёт на t.me, голая ссылка становится ссылкой", () => {
  const text = "Пишите @brigadirfound или brigadirfound.ru";
  const entities = [
    { type: "mention", offset: 7, length: 14 },
    { type: "url", offset: 26, length: 16 },
  ];
  assert.equal(
    renderHtml(text, entities),
    'Пишите <a href="https://t.me/brigadirfound">@brigadirfound</a> или <a href="https://brigadirfound.ru">brigadirfound.ru</a>',
  );
});

test("хештег и спойлер остаются обычным текстом", () => {
  const entities = [
    { type: "hashtag", offset: 0, length: 4 },
    { type: "spoiler", offset: 5, length: 5 },
  ];
  assert.equal(renderHtml("#тег тайна", entities), "#тег тайна");
});

test("короткий текст не режется", () => {
  assert.deepEqual(splitHtml("Короткий пост", []), ["Короткий пост"]);
});

test("длинный текст режется по абзацам, теги в каждом куске закрыты", () => {
  const paragraph = "Абзац с текстом. ".repeat(30).trim();
  const text = Array.from({ length: 12 }, () => paragraph).join("\n\n");
  const entities = [{ type: "bold", offset: 0, length: text.length }];
  const chunks = splitHtml(text, entities, 4000);

  assert.equal(chunks.length, 2);
  for (const chunk of chunks) {
    assert.ok(chunk.length <= 4000, `кусок длиной ${chunk.length}`);
    assert.ok(chunk.startsWith("<b>") && chunk.endsWith("</b>"));
  }
  assert.equal(chunks.map((c) => c.replace(/<\/?b>/g, "")).join("\n\n"), text);
});

test("текст без пробелов режется по лимиту и не рвёт эмодзи", () => {
  const text = "😀".repeat(3000);
  const chunks = splitHtml(text, [], 4000);
  for (const chunk of chunks) {
    assert.ok(chunk.length <= 4000);
    assert.doesNotMatch(chunk, /[\uD800-\uDBFF]$/);
  }
  assert.equal(chunks.join(""), text);
});

test("подпись добавляется в конец через пустую строку", () => {
  assert.equal(composeText("Пост", [], "Подписывайтесь"), "Пост\n\nПодписывайтесь");
  assert.equal(composeText("", ["Ссылка"], ""), "Ссылка");
});

test("stripHtml убирает теги и возвращает символы", () => {
  assert.equal(stripHtml('<b>a &lt; b</b> <a href="x">&amp;</a>'), "a < b &");
});
