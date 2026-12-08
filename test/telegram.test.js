import assert from "node:assert/strict";
import { test } from "node:test";
import { extractPost, mergeAlbum, postUrl } from "../src/telegram.js";

const chat = { id: -1001234567890, title: "Канал", username: "kanal", type: "channel" };

test("фото: берётся самый большой размер, подпись и её разметка", () => {
  const post = extractPost({
    message_id: 10,
    chat,
    photo: [
      { file_id: "small", file_size: 1000 },
      { file_id: "big", file_size: 90000 },
    ],
    caption: "Новый кейс",
    caption_entities: [{ type: "bold", offset: 0, length: 5 }],
  });
  assert.equal(post.text, "Новый кейс");
  assert.deepEqual(post.entities, [{ type: "bold", offset: 0, length: 5 }]);
  assert.equal(post.media.length, 1);
  assert.equal(post.media[0].fileId, "big");
  assert.equal(post.media[0].kind, "image");
});

test("гифка не дублируется как документ", () => {
  const post = extractPost({
    message_id: 11,
    chat,
    animation: { file_id: "anim", file_name: "a.mp4", mime_type: "video/mp4" },
    document: { file_id: "anim", file_name: "a.mp4", mime_type: "video/mp4" },
  });
  assert.deepEqual(
    post.media.map((m) => m.kind),
    ["video"],
  );
});

test("переносятся только кнопки-ссылки", () => {
  const post = extractPost({
    message_id: 12,
    chat,
    text: "Пост",
    reply_markup: {
      inline_keyboard: [
        [
          { text: "Сайт", url: "https://brigadirfound.ru" },
          { text: "Лайк", callback_data: "like" },
        ],
        [{ text: "Опрос", callback_data: "poll" }],
      ],
    },
  });
  assert.deepEqual(post.buttons, [[{ text: "Сайт", url: "https://brigadirfound.ru" }]]);
});

test("опрос помечается как неподдерживаемый", () => {
  const post = extractPost({ message_id: 13, chat, poll: { question: "?" } });
  assert.deepEqual(post.unsupported, ["poll"]);
  assert.equal(post.media.length, 0);
});

test("закреп поста — служебное сообщение", () => {
  const post = extractPost({ message_id: 15, chat, pinned_message: { message_id: 14, chat } });
  assert.equal(post.isService, true);
  assert.equal(extractPost({ message_id: 16, chat, text: "Пост" }).isService, false);
});

test("отключённое превью ссылки сохраняется", () => {
  const post = extractPost({ message_id: 14, chat, text: "https://x.ru", link_preview_options: { is_disabled: true } });
  assert.equal(post.linkPreviewDisabled, true);
});

test("альбом: части по порядку, подпись с той части, где она есть", () => {
  const parts = [
    { message_id: 22, chat, media_group_id: "g", video: { file_id: "v" } },
    { message_id: 21, chat, media_group_id: "g", photo: [{ file_id: "p" }], caption: "Подпись" },
    { message_id: 23, chat, media_group_id: "g", photo: [{ file_id: "p2" }], caption: "Вторая" },
  ].map(extractPost);
  const album = mergeAlbum(parts);
  assert.equal(album.messageId, 21);
  assert.equal(album.lastMessageId, 23);
  assert.equal(album.text, "Подпись");
  assert.equal(album.extraText, "Вторая");
  assert.deepEqual(
    album.media.map((m) => m.fileId),
    ["p", "v", "p2"],
  );
});

test("ссылка на пост есть только у публичного канала", () => {
  assert.equal(postUrl({ chatUsername: "kanal", messageId: 5 }), "https://t.me/kanal/5");
  assert.equal(postUrl({ chatUsername: undefined, messageId: 5 }), null);
});
