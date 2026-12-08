// Клиент MAX Bot API. Повторяет поведение официальной библиотеки @maxhub/max-bot-api:
// токен в заголовке Authorization, загрузка файлов через POST /uploads и повтор
// отправки, пока MAX обрабатывает видео (ошибка attachment.not.ready).

const RETRY_STATUSES = new Set([429, 500, 502, 503, 504]);
const NOT_READY_ATTEMPTS = 10;
const TRANSIENT_ATTEMPTS = 3;

export class MaxApiError extends Error {
  constructor(status, body) {
    super(`MAX API ${status}: ${body?.message ?? body?.code ?? "без описания"}`);
    this.status = status;
    this.code = body?.code;
    this.body = body;
  }
}

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function safeJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** Сетевые сбои, перегрузка и лимиты: такие запросы стоит повторить. */
function isTransient(err) {
  return !(err instanceof MaxApiError) || RETRY_STATUSES.has(err.status);
}

const backoff = (attempt) => Math.min(1000 * 2 ** (attempt - 1), 30_000);

export function createMaxClient({
  token,
  baseUrl = "https://platform-api.max.ru",
  fetchFn = globalThis.fetch,
  sleep = defaultSleep,
  timeoutMs = 60_000,
  uploadTimeoutMs = 600_000,
}) {
  async function request(method, path, { query = {}, body, signal } = {}) {
    const url = new URL(path, baseUrl);
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== null && value !== false) url.searchParams.set(key, String(value));
    }
    const init = { method, headers: { Authorization: token }, signal: signal ?? AbortSignal.timeout(timeoutMs) };
    if (body !== undefined) {
      init.body = JSON.stringify(body);
      init.headers["Content-Type"] = "application/json";
    }
    const res = await fetchFn(url, init);
    const text = await res.text();
    const data = safeJson(text) ?? { message: text.slice(0, 200) || `HTTP ${res.status}` };
    if (!res.ok) throw new MaxApiError(res.status, data);
    return data;
  }

  async function withRetry(fn) {
    for (let attempt = 1; ; attempt++) {
      try {
        return await fn();
      } catch (err) {
        if (attempt >= TRANSIENT_ATTEMPTS || !isTransient(err)) throw err;
        await sleep(backoff(attempt));
      }
    }
  }

  return {
    getMe: () => request("GET", "/me"),

    getChat: (chatId) => request("GET", `/chats/${chatId}`),

    getUpdates: ({ types, marker, timeout = 30 } = {}) =>
      request("GET", "/updates", {
        query: { types: types?.join(","), marker, timeout },
        signal: AbortSignal.timeout((timeout + 30) * 1000),
      }),

    /** Загружает файл и возвращает payload для вложения нужного типа. */
    upload(kind, buffer, fileName, mimeType) {
      return withRetry(async () => {
        const { url, token: uploadToken } = await request("POST", "/uploads", { query: { type: kind } });
        const form = new FormData();
        form.append("data", new Blob([buffer], { type: mimeType || "application/octet-stream" }), fileName);
        const res = await fetchFn(url, { method: "POST", body: form, signal: AbortSignal.timeout(uploadTimeoutMs) });
        const raw = await res.text();
        if (!res.ok) throw new MaxApiError(res.status, safeJson(raw) ?? { message: raw.slice(0, 200) });
        // Фото и файлы возвращают payload в ответе, а видео и аудио отвечают
        // <retval>1</retval>, и тогда вложение — это токен из POST /uploads.
        const json = safeJson(raw);
        if (json && (json.token || json.photos)) return json;
        if (uploadToken) return { token: uploadToken };
        throw new MaxApiError(res.status, { message: `неожиданный ответ загрузки: ${raw.slice(0, 200)}` });
      });
    },

    async sendMessage(chatId, { text, attachments = [], disableLinkPreview = false, format = "html" }) {
      const body = {
        text: text || null,
        format: text && format ? format : undefined,
        attachments: attachments.length ? attachments : undefined,
      };
      for (let attempt = 1; ; attempt++) {
        try {
          return await request("POST", "/messages", {
            query: { chat_id: chatId, disable_link_preview: disableLinkPreview },
            body,
          });
        } catch (err) {
          const notReady = err instanceof MaxApiError && err.code === "attachment.not.ready";
          const limit = notReady ? NOT_READY_ATTEMPTS : TRANSIENT_ATTEMPTS;
          if (attempt >= limit || !(notReady || isTransient(err))) throw err;
          await sleep(backoff(attempt));
        }
      }
    },
  };
}

/** Заглушка для режима проверки: ничего не отправляет, только пишет в лог. */
export function createDryRunMax(log) {
  let counter = 0;
  return {
    getMe: async () => ({ name: "режим проверки" }),
    async upload(kind, buffer, fileName) {
      log.info(`[проверка] загрузил бы в MAX: ${kind} ${fileName}, ${Math.round(buffer.length / 1024)} КБ`);
      return { token: `dry-${++counter}` };
    },
    async sendMessage(chatId, message) {
      log.info(`[проверка] отправил бы в MAX:\n${JSON.stringify(message, null, 2)}`);
      return { message: { body: { mid: `dry-${++counter}` } } };
    },
  };
}
