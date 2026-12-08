// Перенос одного поста: проверка на рекламу, загрузка вложений и отправка в MAX.

import { composeText, MAX_TEXT_LIMIT, splitHtml, stripHtml } from "./format.js";
import { MaxApiError } from "./max.js";
import { postUrl } from "./telegram.js";

const MAX_ATTACHMENTS = 10;
// MAX принимает не больше двух сообщений в секунду в один канал.
const SEND_GAP_MS = 600;

function chunk(items, size) {
  const out = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

function keyboard(buttons) {
  return {
    type: "inline_keyboard",
    payload: { buttons: buttons.map((row) => row.map((b) => ({ type: "link", text: b.text, url: b.url }))) },
  };
}

/** Отправляет сообщение, а если MAX отверг разметку или кнопки, пробует ещё раз без них. */
async function sendWithFallback(max, chatId, message, log) {
  try {
    return await max.sendMessage(chatId, message);
  } catch (err) {
    if (!(err instanceof MaxApiError) || err.status !== 400) throw err;
    log.warn(`MAX отклонил сообщение (${err.message}), отправляю без разметки и кнопок`);
    return max.sendMessage(chatId, {
      ...message,
      text: message.text ? stripHtml(message.text) : null,
      format: null,
      attachments: message.attachments.filter((a) => a.type !== "inline_keyboard"),
    });
  }
}

/**
 * @returns {Promise<{status: "sent" | "skipped" | "failed", reason?: string, failed: object[], maxMessageIds?: string[]}>}
 */
export async function relayPost(post, { config, adFilter, download, max, sleep, log }) {
  if (post.isService) return { status: "skipped", reason: "служебное сообщение канала", failed: [] };

  const adReason = adFilter(post);
  if (adReason) return { status: "skipped", reason: `реклама, ${adReason}`, failed: [] };

  if (!post.text && !post.media.length) {
    const reason = post.unsupported.length ? `в MAX не переносится: ${post.unsupported.join(", ")}` : "пустой пост";
    return { status: "skipped", reason, failed: [] };
  }

  const attachments = [];
  const failed = [];
  for (const media of post.media) {
    try {
      const buffer = await download(media);
      attachments.push({ type: media.kind, payload: await max.upload(media.kind, buffer, media.fileName, media.mimeType) });
    } catch (err) {
      failed.push({ media, error: err.message });
      log.warn(`Пост ${post.messageId}: не удалось перенести ${media.kind} (${err.message})`);
    }
  }

  const url = postUrl(post);
  const extra = failed.length && url && config.mediaFallbackText ? [config.mediaFallbackText.replace("{url}", url)] : [];
  const text = composeText(post.text, extra, config.footer);
  if (!text && !attachments.length) {
    return { status: "failed", reason: "не удалось перенести ни одного вложения", failed };
  }

  const texts = text ? splitHtml(text, post.entities, MAX_TEXT_LIMIT) : [];
  const groups = chunk(attachments, MAX_ATTACHMENTS);
  const messages = [];
  for (let i = 0; i < Math.max(texts.length, groups.length, 1); i++) {
    messages.push({ text: texts[i] ?? null, attachments: groups[i] ?? [], disableLinkPreview: post.linkPreviewDisabled });
  }
  // Кнопки ставим под последним сообщением, как они стоят под постом в Telegram.
  if (post.buttons.length) messages.at(-1).attachments.push(keyboard(post.buttons));

  const maxMessageIds = [];
  for (const [i, message] of messages.entries()) {
    if (i > 0) await sleep(SEND_GAP_MS);
    const res = await sendWithFallback(max, config.maxChannelId, message, log);
    maxMessageIds.push(res?.message?.body?.mid);
  }
  return { status: "sent", failed, maxMessageIds };
}
