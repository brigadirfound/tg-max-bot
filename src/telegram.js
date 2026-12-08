// Всё, что связано с Telegram: разбор поста, склейка альбомов и скачивание файлов.

import fs from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import { HttpsProxyAgent } from "https-proxy-agent";
import { SocksProxyAgent } from "socks-proxy-agent";

// Облачный Bot API отдаёт ботам файлы не больше 20 МБ.
export const CLOUD_FILE_LIMIT = 20 * 1024 * 1024;

const UNSUPPORTED = ["sticker", "poll", "location", "venue", "contact", "dice", "game", "story", "paid_media", "invoice"];
// Служебные события канала тоже приходят как посты: закреп, смена названия или аватарки.
const SERVICE = ["pinned_message", "new_chat_title", "new_chat_photo", "delete_chat_photo", "message_auto_delete_timer_changed"];

export class FileTooBigError extends Error {}

/** Прокси для запросов к Telegram: из России api.telegram.org напрямую не открывается. */
export function createProxyAgent(proxyUrl) {
  if (!proxyUrl) return undefined;
  return /^socks/i.test(proxyUrl) ? new SocksProxyAgent(proxyUrl) : new HttpsProxyAgent(proxyUrl);
}

/** Пост из Telegram в нашем формате: текст с разметкой, вложения и кнопки-ссылки. */
export function extractPost(msg) {
  const id = msg.message_id;
  const media = [];
  const add = (kind, file, fallbackName) =>
    media.push({
      kind,
      fileId: file.file_id,
      fileSize: file.file_size,
      fileName: file.file_name || fallbackName,
      mimeType: file.mime_type,
    });

  if (msg.photo?.length) add("image", msg.photo.at(-1), `photo_${id}.jpg`);
  if (msg.video) add("video", msg.video, `video_${id}.mp4`);
  if (msg.animation) add("video", msg.animation, `animation_${id}.mp4`);
  if (msg.video_note) add("video", msg.video_note, `video_note_${id}.mp4`);
  if (msg.audio) add("audio", msg.audio, `audio_${id}.mp3`);
  if (msg.voice) add("audio", msg.voice, `voice_${id}.ogg`);
  // У гифок Telegram дублирует файл в поле document.
  if (msg.document && !msg.animation) add("file", msg.document, `file_${id}`);

  const buttons = (msg.reply_markup?.inline_keyboard ?? [])
    .map((row) => row.filter((b) => b.url).map((b) => ({ text: b.text, url: b.url })))
    .filter((row) => row.length);

  return {
    messageId: id,
    lastMessageId: id,
    chatId: msg.chat.id,
    chatTitle: msg.chat.title,
    chatUsername: msg.chat.username,
    mediaGroupId: msg.media_group_id,
    text: msg.text ?? msg.caption ?? "",
    entities: msg.entities ?? msg.caption_entities ?? [],
    extraText: "",
    media,
    buttons,
    unsupported: UNSUPPORTED.filter((key) => msg[key]),
    isService: SERVICE.some((key) => msg[key]),
    linkPreviewDisabled: Boolean(msg.link_preview_options?.is_disabled),
  };
}

/** Альбом приходит отдельными сообщениями с общим media_group_id: собираем их в один пост. */
export function mergeAlbum(posts) {
  const sorted = [...posts].sort((a, b) => a.messageId - b.messageId);
  const main = sorted.find((p) => p.text) ?? sorted[0];
  return {
    ...sorted[0],
    text: main.text,
    entities: main.entities,
    // Подписи остальных частей в MAX не идут, но по ним тоже ищем рекламу.
    extraText: sorted
      .filter((p) => p !== main && p.text)
      .map((p) => p.text)
      .join("\n"),
    media: sorted.flatMap((p) => p.media),
    unsupported: [...new Set(sorted.flatMap((p) => p.unsupported))],
    lastMessageId: sorted.at(-1).messageId,
  };
}

/** Ссылка на пост в Telegram, если у канала есть публичный адрес. */
export function postUrl(post) {
  return post.chatUsername ? `https://t.me/${post.chatUsername}/${post.messageId}` : null;
}

function httpGetBuffer(url, { agent, timeoutMs }) {
  return new Promise((resolve, reject) => {
    const lib = url.startsWith("https:") ? https : http;
    const req = lib.get(url, { agent, timeout: timeoutMs }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error(`Telegram ответил ${res.statusCode} при скачивании файла`));
        return;
      }
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => resolve(Buffer.concat(chunks)));
      res.on("error", reject);
    });
    req.on("timeout", () => req.destroy(new Error("Не дождался файла из Telegram")));
    req.on("error", reject);
  });
}

/**
 * Скачивает вложение. С облачным Bot API работает до 20 МБ; со своим сервером
 * Bot API в режиме --local file_path — это путь на диске, и ограничения нет.
 */
export function createFileDownloader({ api, token, apiRoot, agent, timeoutMs = 120_000 }) {
  const isCloud = /^https:\/\/api\.telegram\.org$/i.test(apiRoot);

  return async function download(media) {
    if (isCloud && media.fileSize > CLOUD_FILE_LIMIT) {
      throw new FileTooBigError(`файл ${media.fileName} больше 20 МБ`);
    }
    let file;
    try {
      file = await api.getFile(media.fileId);
    } catch (err) {
      if (/file is too big/i.test(err.description ?? err.message)) {
        throw new FileTooBigError(`файл ${media.fileName} больше 20 МБ`);
      }
      throw err;
    }
    if (path.isAbsolute(file.file_path)) return fs.readFile(file.file_path);
    return httpGetBuffer(`${apiRoot}/file/bot${token}/${file.file_path}`, { agent, timeoutMs });
  };
}
