// Номер последнего обработанного поста по каждому каналу. Нужен, чтобы после
// перезапуска не отправить пост в MAX второй раз.

import fs from "node:fs";
import path from "node:path";

export function createState(file) {
  const isFirstRun = !fs.existsSync(file);
  const data = isFirstRun ? {} : JSON.parse(fs.readFileSync(file, "utf8"));

  function save() {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
    fs.renameSync(tmp, file);
  }

  // Файл создаём сразу: следующие запуски уже не будут считаться первыми.
  if (isFirstRun) save();

  return {
    isFirstRun,
    lastId: (chatId) => data[chatId] ?? 0,
    markDone(chatId, messageId) {
      if (messageId <= (data[chatId] ?? 0)) return;
      data[chatId] = messageId;
      save();
    },
  };
}
