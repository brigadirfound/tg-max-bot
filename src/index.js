// Точка входа: слушает посты в Telegram-канале и переносит их в канал MAX.

import { Bot } from "grammy";
import { ConfigError, loadConfig } from "./config.js";
import { createAdFilter } from "./filter.js";
import { log } from "./log.js";
import { createDryRunMax, createMaxClient } from "./max.js";
import { createPipeline } from "./pipeline.js";
import { relayPost } from "./relay.js";
import { createState } from "./state.js";
import { createFileDownloader, createProxyAgent, extractPost, mergeAlbum, postUrl } from "./telegram.js";

let config;
try {
  config = loadConfig(process.env, process.argv.slice(2));
} catch (err) {
  if (!(err instanceof ConfigError)) throw err;
  log.error(err.message);
  process.exit(1);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const agent = createProxyAgent(config.tgProxy);
const client = { apiRoot: config.tgApiRoot };
if (agent) client.baseFetchConfig = { agent, compress: true };

const bot = new Bot(config.tgToken, { client });
const state = createState(config.stateFile);
const adFilter = createAdFilter(config);
const download = createFileDownloader({ api: bot.api, token: config.tgToken, apiRoot: config.tgApiRoot, agent });
const max = config.dryRun ? createDryRunMax(log) : createMaxClient({ token: config.maxToken, baseUrl: config.maxApiUrl });

/** Сообщение разработчику в Telegram, если что-то пошло не так. */
async function alert(text) {
  if (!config.alertChatId) return;
  try {
    await bot.api.sendMessage(config.alertChatId, text);
  } catch (err) {
    log.warn(`Не удалось отправить уведомление: ${err.message}`);
  }
}

async function handle(post) {
  const label = postUrl(post) ?? `пост ${post.messageId}`;
  if (post.messageId <= state.lastId(post.chatId)) {
    log.info(`${label} уже обработан, пропускаю`);
    return;
  }
  try {
    const result = await relayPost(post, { config, adFilter, download, max, sleep, log });
    if (result.status === "sent") {
      log.info(`${label} перенесён в MAX`);
    } else if (result.status === "skipped") {
      log.info(`${label} пропущен: ${result.reason}`);
    } else {
      log.error(`${label} не перенесён: ${result.reason}`);
    }
    if (result.status === "failed" || result.failed.length) {
      const details = result.failed.map((f) => `${f.media.kind}: ${f.error}`).join("\n");
      await alert(`Пост ${label}: не все вложения дошли до MAX.\n${details}`);
    }
  } catch (err) {
    log.error(`${label} не перенесён:`, err);
    await alert(`Не удалось перенести ${label} в MAX: ${err.message}`);
  } finally {
    state.markDone(post.chatId, post.lastMessageId);
  }
}

const pipeline = createPipeline({
  albumWaitMs: config.albumWaitMs,
  merge: mergeAlbum,
  handle,
  onError: (err) => log.error("Сбой в очереди:", err),
});

function isSourceChannel(chat) {
  const wanted = config.tgChannelId.toLowerCase();
  return wanted === String(chat.id) || (chat.username && wanted === `@${chat.username}`.toLowerCase());
}

bot.on("channel_post", (ctx) => {
  const msg = ctx.channelPost;
  if (!isSourceChannel(msg.chat)) {
    const hint = config.tgChannelId ? "это не тот канал" : "впишите его id в TG_CHANNEL_ID";
    log.info(`Пост из канала «${msg.chat.title}» (id ${msg.chat.id}) не переношу: ${hint}`);
    return;
  }
  pipeline.dispatch(extractPost(msg));
});

// Помогает заполнить ALERT_CHAT_ID: в ответ на /start бот присылает id чата.
bot.chatType("private").command("start", (ctx) => ctx.reply(`Ваш id для ALERT_CHAT_ID: ${ctx.chat.id}`));

bot.catch((err) => log.error("Ошибка при обработке обновления:", err.error ?? err));

let stopping = false;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  log.info("Останавливаюсь: дожидаюсь, пока уйдут посты из очереди");
  await bot.stop();
  await pipeline.drain();
  process.exit(0);
}

async function main() {
  if (config.dryRun) {
    log.info("Режим проверки: посты разбираются и скачиваются, но в MAX ничего не отправляется");
  } else {
    const me = await max.getMe();
    log.info(`MAX: бот «${me.name}», публикую в канал ${config.maxChannelId}`);
  }
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
  await bot.start({
    allowed_updates: ["channel_post", "message"],
    // При самом первом запуске старые посты не переносим, только новые.
    drop_pending_updates: state.isFirstRun,
    onStart: (me) => log.info(`Telegram: бот @${me.username} запущен, жду новые посты`),
  });
}

main().catch((err) => {
  log.error("Бот не запустился:", err.message ?? err);
  process.exit(1);
});
