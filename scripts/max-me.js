// Проверяет токен MAX: npm run max:me

import { createMaxClient } from "../src/max.js";

const token = process.env.MAX_BOT_TOKEN?.trim();
if (!token) {
  console.error("Впишите MAX_BOT_TOKEN в .env");
  process.exit(1);
}

const max = createMaxClient({ token, baseUrl: process.env.MAX_API_URL?.trim() || undefined });
try {
  const me = await max.getMe();
  console.log(`Токен рабочий: бот «${me.name}» (@${me.username}), id ${me.user_id}`);
} catch (err) {
  console.error(`MAX не принял токен: ${err.message}`);
  process.exit(1);
}
