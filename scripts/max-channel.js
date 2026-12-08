// Узнаёт id канала MAX: npm run max:channel, затем добавить бота админом в канал.
// Списка чатов в API MAX больше нет (GET /chats отключили в июне 2026),
// поэтому ловим событие bot_added.

import { createMaxClient } from "../src/max.js";

const token = process.env.MAX_BOT_TOKEN?.trim();
if (!token) {
  console.error("Впишите MAX_BOT_TOKEN в .env");
  process.exit(1);
}

const max = createMaxClient({ token, baseUrl: process.env.MAX_API_URL?.trim() || undefined });
const deadline = Date.now() + 10 * 60_000;
let marker;

console.log("Добавьте бота администратором в канал MAX. Жду до 10 минут...");
while (Date.now() < deadline) {
  let res;
  try {
    res = await max.getUpdates({ types: ["bot_added"], marker, timeout: 30 });
  } catch (err) {
    console.error(`MAX ответил ошибкой: ${err.message}`);
    process.exit(1);
  }
  marker = res.marker ?? marker;
  for (const update of res.updates ?? []) {
    if (update.update_type !== "bot_added") continue;
    if (!update.is_channel) {
      console.log(`Бота добавили в чат ${update.chat_id}, а нужен канал. Жду дальше...`);
      continue;
    }
    const chat = await max.getChat(update.chat_id).catch(() => null);
    console.log(`Канал «${chat?.title ?? "без названия"}»: chat_id ${update.chat_id}`);
    console.log(`\nВпишите в .env строку: MAX_CHANNEL_ID=${update.chat_id}`);
    process.exit(0);
  }
}
console.log("Не дождался. Проверьте, что бот добавлен в канал администратором, и запустите снова.");
process.exit(1);
