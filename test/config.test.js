import assert from "node:assert/strict";
import { test } from "node:test";
import { ConfigError, loadConfig } from "../src/config.js";

const full = { TG_BOT_TOKEN: "1:a", MAX_BOT_TOKEN: "m", MAX_CHANNEL_ID: "-70" };

test("без токена Telegram — понятная ошибка", () => {
  assert.throws(() => loadConfig({}), (err) => err instanceof ConfigError && /TG_BOT_TOKEN/.test(err.message));
});

test("в режиме проверки токены MAX не нужны", () => {
  const config = loadConfig({ TG_BOT_TOKEN: "1:a" }, ["--dry-run"]);
  assert.equal(config.dryRun, true);
  assert.equal(config.maxChannelId, "");
});

test("канал можно указать ником, ссылкой или id", () => {
  for (const [input, expected] of [
    ["kanal", "@kanal"],
    ["@kanal", "@kanal"],
    ["https://t.me/kanal", "@kanal"],
    ["-1001234567890", "-1001234567890"],
  ]) {
    assert.equal(loadConfig({ ...full, TG_CHANNEL_ID: input }).tgChannelId, expected);
  }
});

test("значения по умолчанию и перенос строки в подписи", () => {
  const config = loadConfig({ ...full, FOOTER: "Строка 1\\nСтрока 2", SKIP_WORDS: "#реклама, #партнёр" });
  assert.deepEqual(config.adMarkers, ["erid"]);
  assert.deepEqual(config.skipWords, ["#реклама", "#партнёр"]);
  assert.equal(config.footer, "Строка 1\nСтрока 2");
  assert.equal(config.albumWaitMs, 2500);
  assert.equal(config.maxApiUrl, "https://platform-api.max.ru");
});
