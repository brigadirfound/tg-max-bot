import assert from "node:assert/strict";
import { test } from "node:test";
import { createAdFilter } from "../src/filter.js";
import { MaxApiError } from "../src/max.js";
import { relayPost } from "../src/relay.js";
import { FileTooBigError } from "../src/telegram.js";

const silent = { info() {}, warn() {}, error() {} };

function fakeMax({ failFirstSendWith } = {}) {
  const uploads = [];
  const sent = [];
  return {
    uploads,
    sent,
    async upload(kind, buffer, fileName) {
      uploads.push({ kind, fileName, size: buffer.length });
      return { token: `tok-${uploads.length}` };
    },
    async sendMessage(chatId, message) {
      sent.push({ chatId, ...message });
      if (failFirstSendWith && sent.length === 1) throw failFirstSendWith;
      return { message: { body: { mid: `mid-${sent.length}` } } };
    },
  };
}

function deps(overrides = {}) {
  return {
    config: { maxChannelId: "777", footer: "", mediaFallbackText: "Полная версия поста — в Telegram: {url}" },
    adFilter: createAdFilter({ adMarkers: ["erid"] }),
    download: async () => Buffer.from("file"),
    max: fakeMax(),
    sleep: async () => {},
    log: silent,
    ...overrides,
  };
}

const basePost = (fields) => ({
  messageId: 42,
  lastMessageId: 42,
  chatId: -100,
  chatUsername: "kanal",
  text: "",
  entities: [],
  extraText: "",
  media: [],
  buttons: [],
  unsupported: [],
  linkPreviewDisabled: false,
  ...fields,
});

test("фото с подписью уходит одним сообщением с HTML", async () => {
  const d = deps();
  const post = basePost({
    text: "Новый кейс",
    entities: [{ type: "bold", offset: 0, length: 5 }],
    media: [{ kind: "image", fileId: "p", fileName: "photo.jpg", mimeType: "image/jpeg" }],
  });

  const result = await relayPost(post, d);

  assert.equal(result.status, "sent");
  assert.deepEqual(d.max.uploads, [{ kind: "image", fileName: "photo.jpg", size: 4 }]);
  assert.deepEqual(d.max.sent, [
    {
      chatId: "777",
      text: "<b>Новый</b> кейс",
      attachments: [{ type: "image", payload: { token: "tok-1" } }],
      disableLinkPreview: false,
    },
  ]);
});

test("рекламный пост пропускается и ничего не загружает", async () => {
  const d = deps();
  const post = basePost({ text: "Реклама. erid: abc", media: [{ kind: "image", fileId: "p", fileName: "a.jpg" }] });
  const result = await relayPost(post, d);
  assert.equal(result.status, "skipped");
  assert.match(result.reason, /реклама/);
  assert.equal(d.max.uploads.length, 0);
  assert.equal(d.max.sent.length, 0);
});

test("слишком большое видео: текст уходит со ссылкой на пост в Telegram", async () => {
  const d = deps({
    download: async () => {
      throw new FileTooBigError("файл v.mp4 больше 20 МБ");
    },
  });
  const post = basePost({ text: "Смотрите видео", media: [{ kind: "video", fileId: "v", fileName: "v.mp4" }] });

  const result = await relayPost(post, d);

  assert.equal(result.status, "sent");
  assert.equal(result.failed.length, 1);
  assert.equal(d.max.sent[0].text, "Смотрите видео\n\nПолная версия поста — в Telegram: https://t.me/kanal/42");
  assert.deepEqual(d.max.sent[0].attachments, []);
});

test("кнопки-ссылки и подпись в конце поста", async () => {
  const d = deps();
  d.config.footer = "Подписывайтесь на MAX";
  const post = basePost({ text: "Запись открыта", buttons: [[{ text: "Записаться", url: "https://site.ru" }]] });

  await relayPost(post, d);

  assert.equal(d.max.sent[0].text, "Запись открыта\n\nПодписывайтесь на MAX");
  assert.deepEqual(d.max.sent[0].attachments, [
    { type: "inline_keyboard", payload: { buttons: [[{ type: "link", text: "Записаться", url: "https://site.ru" }]] } },
  ]);
});

test("если MAX отверг разметку или кнопки, пост уходит простым текстом", async () => {
  const d = deps({ max: fakeMax({ failFirstSendWith: new MaxApiError(400, { code: "proto.payload" }) }) });
  const post = basePost({
    text: "a < b",
    entities: [{ type: "bold", offset: 0, length: 1 }],
    buttons: [[{ text: "Сайт", url: "https://site.ru" }]],
  });

  const result = await relayPost(post, d);

  assert.equal(result.status, "sent");
  assert.equal(d.max.sent.length, 2);
  assert.equal(d.max.sent[1].text, "a < b");
  assert.equal(d.max.sent[1].format, null);
  assert.deepEqual(d.max.sent[1].attachments, []);
});

test("опрос без текста пропускается с понятной причиной", async () => {
  const result = await relayPost(basePost({ unsupported: ["poll"] }), deps());
  assert.equal(result.status, "skipped");
  assert.match(result.reason, /poll/);
});
