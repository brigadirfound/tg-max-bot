// Настройки из переменных окружения. Описание каждой — в .env.example.

export class ConfigError extends Error {}

/** Канал можно указать как -100..., @kanal, kanal или ссылкой https://t.me/kanal. */
function normalizeChannel(value) {
  const v = value.replace(/^https?:\/\/t\.me\//i, "").replace(/\/+$/, "");
  if (!v || /^-?\d+$/.test(v) || v.startsWith("@")) return v;
  return `@${v}`;
}

export function loadConfig(env, argv = []) {
  const dryRun = argv.includes("--dry-run") || env.DRY_RUN === "1";
  const get = (name) => env[name]?.trim() ?? "";
  const required = (name) => {
    const value = get(name);
    if (!value) throw new ConfigError(`Не задана переменная ${name}, см. .env.example`);
    return value;
  };
  const list = (name, fallback) =>
    (env[name] ?? fallback)
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  // В .env перенос строки можно записать как \n.
  const multiline = (value) => value.replace(/\\n/g, "\n").trim();
  const int = (name, fallback) => {
    const value = get(name);
    if (!value) return fallback;
    const n = Number(value);
    if (!Number.isInteger(n) || n < 0) throw new ConfigError(`${name} должно быть целым числом`);
    return n;
  };

  return {
    dryRun,
    tgToken: required("TG_BOT_TOKEN"),
    tgChannelId: normalizeChannel(get("TG_CHANNEL_ID")),
    tgApiRoot: (get("TG_API_ROOT") || "https://api.telegram.org").replace(/\/+$/, ""),
    tgProxy: get("TG_PROXY"),
    maxToken: dryRun ? get("MAX_BOT_TOKEN") : required("MAX_BOT_TOKEN"),
    maxChannelId: dryRun ? get("MAX_CHANNEL_ID") : required("MAX_CHANNEL_ID"),
    maxApiUrl: get("MAX_API_URL") || "https://platform-api.max.ru",
    adMarkers: list("AD_MARKERS", "erid"),
    skipWords: list("SKIP_WORDS", ""),
    footer: multiline(get("FOOTER")),
    mediaFallbackText: multiline(env.MEDIA_FALLBACK_TEXT ?? "Полная версия поста — в Telegram: {url}"),
    albumWaitMs: int("ALBUM_WAIT_MS", 2500),
    alertChatId: get("ALERT_CHAT_ID"),
    stateFile: get("STATE_FILE") || "data/state.json",
  };
}
