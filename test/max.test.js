import assert from "node:assert/strict";
import { test } from "node:test";
import { createMaxClient, MaxApiError } from "../src/max.js";

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** fetch по сценарию: каждый вызов забирает следующий ответ и запоминает запрос. */
function scriptedFetch(responses) {
  const calls = [];
  const fetchFn = async (url, init) => {
    calls.push({ url: new URL(url), init });
    const next = responses.shift();
    if (!next) throw new Error(`лишний запрос ${url}`);
    return typeof next === "function" ? next() : next;
  };
  return { calls, fetchFn };
}

function client(responses) {
  const { calls, fetchFn } = scriptedFetch(responses);
  const sleeps = [];
  const max = createMaxClient({
    token: "secret",
    baseUrl: "https://platform-api.max.ru",
    fetchFn,
    sleep: async (ms) => sleeps.push(ms),
  });
  return { max, calls, sleeps };
}

test("фото: payload берётся из ответа загрузки, токен в заголовке только у API", async () => {
  const photos = { abc: { token: "photo-token" } };
  const { max, calls } = client([json(200, { url: "https://upload.example/img" }), json(200, { photos })]);

  const payload = await max.upload("image", Buffer.from("jpeg"), "photo.jpg", "image/jpeg");

  assert.deepEqual(payload, { photos });
  assert.equal(calls[0].url.pathname, "/uploads");
  assert.equal(calls[0].url.searchParams.get("type"), "image");
  assert.equal(calls[0].init.headers.Authorization, "secret");
  assert.equal(calls[1].url.href, "https://upload.example/img");
  assert.equal(calls[1].init.headers, undefined);
  assert.ok(calls[1].init.body.get("data"));
});

test("видео: MAX отвечает <retval>, вложение — токен из POST /uploads", async () => {
  const { max } = client([
    json(200, { url: "https://upload.example/vid", token: "video-token" }),
    new Response("<retval>1</retval>", { status: 200 }),
  ]);
  assert.deepEqual(await max.upload("video", Buffer.from("mp4"), "v.mp4", "video/mp4"), { token: "video-token" });
});

test("отправка: chat_id, формат HTML, повтор при attachment.not.ready", async () => {
  const { max, calls, sleeps } = client([
    json(400, { code: "attachment.not.ready", message: "Key: errors.process.attachment.video.not.processed" }),
    json(200, { message: { body: { mid: "mid-1" } } }),
  ]);

  const res = await max.sendMessage(-5, {
    text: "<b>Пост</b>",
    attachments: [{ type: "video", payload: { token: "t" } }],
    disableLinkPreview: true,
  });

  assert.equal(res.message.body.mid, "mid-1");
  assert.equal(calls.length, 2);
  assert.deepEqual(sleeps, [1000]);
  const { url, init } = calls[1];
  assert.equal(url.pathname, "/messages");
  assert.equal(url.searchParams.get("chat_id"), "-5");
  assert.equal(url.searchParams.get("disable_link_preview"), "true");
  assert.deepEqual(JSON.parse(init.body), {
    text: "<b>Пост</b>",
    format: "html",
    attachments: [{ type: "video", payload: { token: "t" } }],
  });
});

test("ошибка 400 без attachment.not.ready не повторяется", async () => {
  const { max, calls } = client([json(400, { code: "proto.payload", message: "bad" })]);
  await assert.rejects(max.sendMessage(1, { text: "x" }), (err) => err instanceof MaxApiError && err.status === 400);
  assert.equal(calls.length, 1);
});

test("сетевой сбой повторяется, но не бесконечно", async () => {
  const fail = () => {
    throw new TypeError("fetch failed");
  };
  const { max, calls, sleeps } = client([fail, fail, fail]);
  await assert.rejects(max.sendMessage(1, { text: "x" }), /fetch failed/);
  assert.equal(calls.length, 3);
  assert.deepEqual(sleeps, [1000, 2000]);
});

test("без текста формат не передаётся", async () => {
  const { max, calls } = client([json(200, { message: { body: { mid: "m" } } })]);
  await max.sendMessage(1, { text: null, attachments: [{ type: "image", payload: { token: "p" } }] });
  assert.deepEqual(JSON.parse(calls[0].init.body), { text: null, attachments: [{ type: "image", payload: { token: "p" } }] });
});
