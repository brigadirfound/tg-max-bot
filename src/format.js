// Telegram отдаёт разметку отдельно от текста (entities со смещениями в UTF-16),
// а MAX принимает HTML. Здесь переводим одно в другое и режем длинные тексты.

export const MAX_TEXT_LIMIT = 4000;

const SIMPLE_TAGS = {
  bold: "b",
  italic: "i",
  underline: "u",
  strikethrough: "s",
  code: "code",
  pre: "pre",
};

export function escapeHtml(text) {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escapeAttr(text) {
  return escapeHtml(text).replace(/"/g, "&quot;");
}

function withScheme(url) {
  return /^[a-z][a-z0-9+.-]*:/i.test(url) ? url : `https://${url}`;
}

/** Теги для сущности или null, если в MAX такой разметки нет (спойлер, хештег и т. п.). */
function tagsFor(entity, text) {
  const simple = SIMPLE_TAGS[entity.type];
  if (simple) return [`<${simple}>`, `</${simple}>`];

  const raw = text.slice(entity.offset, entity.offset + entity.length);
  let href = null;
  if (entity.type === "text_link") href = entity.url;
  if (entity.type === "url") href = withScheme(raw);
  // Ник из Telegram в MAX ничего не значит, поэтому ведём на профиль в t.me.
  if (entity.type === "mention") href = `https://t.me/${raw.slice(1)}`;
  return href ? [`<a href="${escapeAttr(href)}">`, "</a>"] : null;
}

/** HTML для куска текста [start, end). Сущности обрезаются по границам куска. */
export function renderHtml(text, entities = [], start = 0, end = text.length) {
  const spans = [];
  for (const entity of entities) {
    const tags = tagsFor(entity, text);
    if (!tags) continue;
    const from = Math.max(entity.offset, start);
    const to = Math.min(entity.offset + entity.length, end);
    if (from < to) spans.push({ from, to, open: tags[0], close: tags[1], order: spans.length });
  }
  // Внешние сущности раньше внутренних, чтобы теги вкладывались правильно.
  spans.sort((a, b) => a.from - b.from || b.to - a.to || a.order - b.order);

  const cuts = [...new Set([start, end, ...spans.flatMap((s) => [s.from, s.to])])].sort((a, b) => a - b);
  let html = "";
  let open = [];
  for (let i = 0; i < cuts.length - 1; i++) {
    const [a, b] = [cuts[i], cuts[i + 1]];
    const active = spans.filter((s) => s.from <= a && s.to >= b);
    let common = 0;
    while (common < open.length && open[common] === active[common]) common++;
    for (let j = open.length - 1; j >= common; j--) html += open[j].close;
    for (let j = common; j < active.length; j++) html += active[j].open;
    open = active;
    html += escapeHtml(text.slice(a, b));
  }
  for (let j = open.length - 1; j >= 0; j--) html += open[j].close;
  return html;
}

/** Где резать: лучше по абзацу, потом по строке, предложению или пробелу. */
function cutPoint(text, start, fit) {
  const minEnd = start + Math.floor((fit - start) / 2);
  const seps = [
    ["\n\n", 0],
    ["\n", 0],
    [". ", 1],
    [" ", 0],
  ];
  for (const [sep, keep] of seps) {
    const i = text.lastIndexOf(sep, fit - sep.length);
    if (i >= minEnd) return { end: i + keep, next: i + sep.length };
  }
  // Не разрываем суррогатную пару, иначе эмодзи развалится.
  const code = text.charCodeAt(fit - 1);
  const end = code >= 0xd800 && code <= 0xdbff ? fit - 1 : fit;
  return { end, next: end };
}

/** Делит текст на куски HTML, каждый не длиннее limit. */
export function splitHtml(text, entities = [], limit = MAX_TEXT_LIMIT) {
  const chunks = [];
  let start = 0;
  while (start < text.length) {
    while (start < text.length && /\s/.test(text[start])) start++;
    if (start >= text.length) break;

    const rest = renderHtml(text, entities, start, text.length);
    if (rest.length <= limit) {
      chunks.push(rest);
      break;
    }
    // Самый длинный префикс, который после перевода в HTML влезает в лимит.
    let lo = start + 1;
    let hi = text.length;
    let fit = start + 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (renderHtml(text, entities, start, mid).length <= limit) {
        fit = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    const { end, next } = cutPoint(text, start, fit);
    chunks.push(renderHtml(text, entities, start, end));
    start = next;
  }
  return chunks;
}

/** Текст поста с дополнительными строками в конце. Смещения сущностей при этом не сдвигаются. */
export function composeText(text, extraLines = [], footer = "") {
  return [text, ...extraLines, footer].filter(Boolean).join("\n\n");
}

/** Обычный текст из HTML: запасной вариант, если MAX не примет разметку. */
export function stripHtml(html) {
  return html
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&");
}
