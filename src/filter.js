// Реклама в Telegram по закону маркируется токеном erid, поэтому ищем его в тексте,
// ссылках и кнопках поста. Дополнительные стоп-слова задаются в настройках.

const WORD_CHAR = "[\\p{L}\\p{N}_]";

function markerRegex(marker) {
  const escaped = marker.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // \b в JS не понимает кириллицу, поэтому границы слова задаём явно.
  return new RegExp(`(?<!${WORD_CHAR})${escaped}(?!${WORD_CHAR})`, "iu");
}

function collectText(post) {
  const parts = [post.text, post.extraText];
  for (const entity of post.entities ?? []) if (entity.url) parts.push(entity.url);
  for (const row of post.buttons ?? []) for (const button of row) parts.push(button.text, button.url);
  return parts.filter(Boolean).join("\n");
}

/** Возвращает функцию: причина пропуска поста или null, если пост обычный. */
export function createAdFilter({ adMarkers = ["erid"], skipWords = [] } = {}) {
  const markers = adMarkers.map((marker) => ({ marker, re: markerRegex(marker) }));
  const words = skipWords.map((word) => word.toLocaleLowerCase("ru"));

  return function adReason(post) {
    const haystack = collectText(post);
    for (const { marker, re } of markers) {
      if (re.test(haystack)) return `маркер «${marker}»`;
    }
    const lower = haystack.toLocaleLowerCase("ru");
    for (const word of words) {
      if (lower.includes(word)) return `стоп-слово «${word}»`;
    }
    return null;
  };
}
