import assert from "node:assert/strict";
import { test } from "node:test";
import { createPipeline } from "../src/pipeline.js";
import { mergeAlbum } from "../src/telegram.js";

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const part = (id, group, text = "") => ({
  messageId: id,
  lastMessageId: id,
  mediaGroupId: group,
  text,
  entities: [],
  extraText: "",
  media: [{ kind: "image", fileId: `f${id}` }],
  unsupported: [],
});

function setup(handleDelay = 0) {
  const handled = [];
  const pipeline = createPipeline({
    albumWaitMs: 30,
    merge: mergeAlbum,
    handle: async (post) => {
      await wait(handleDelay);
      handled.push(post);
    },
    onError: (err) => {
      throw err;
    },
  });
  return { handled, pipeline };
}

test("альбом склеивается и не обгоняет следующий пост", async () => {
  const { handled, pipeline } = setup();
  pipeline.dispatch(part(1, "g1", "Подпись"));
  pipeline.dispatch(part(2, "g1"));
  pipeline.dispatch(part(3, undefined, "Обычный пост"));
  await wait(60);
  await pipeline.drain();
  assert.deepEqual(
    handled.map((p) => [p.messageId, p.media.length]),
    [
      [1, 2],
      [3, 1],
    ],
  );
});

test("посты обрабатываются строго по одному и по порядку", async () => {
  const { handled, pipeline } = setup(10);
  for (const id of [1, 2, 3]) pipeline.dispatch(part(id, undefined));
  await pipeline.drain();
  assert.deepEqual(
    handled.map((p) => p.messageId),
    [1, 2, 3],
  );
});

test("при остановке недособранный альбом всё равно уходит", async () => {
  const { handled, pipeline } = setup();
  pipeline.dispatch(part(5, "g2"));
  await pipeline.drain();
  assert.equal(handled.length, 1);
});

test("ошибка одного поста не останавливает очередь", async () => {
  const errors = [];
  const handled = [];
  const pipeline = createPipeline({
    albumWaitMs: 30,
    merge: mergeAlbum,
    handle: async (post) => {
      if (post.messageId === 1) throw new Error("сбой");
      handled.push(post.messageId);
    },
    onError: (err) => errors.push(err.message),
  });
  pipeline.dispatch(part(1, undefined));
  pipeline.dispatch(part(2, undefined));
  await pipeline.drain();
  assert.deepEqual(errors, ["сбой"]);
  assert.deepEqual(handled, [2]);
});
