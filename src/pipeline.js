// Очередь постов. Посты уходят в MAX строго по порядку, а части альбома
// сначала собираются вместе и только потом отправляются одним сообщением.

/** Выполняет задачи по одной. Ошибка задачи не останавливает очередь. */
export function createSerialQueue({ onError }) {
  let tail = Promise.resolve();
  return {
    push(job) {
      tail = tail.then(job).catch(onError);
      return tail;
    },
    idle: () => tail,
  };
}

/** Копит части альбома, пока они приходят, и через waitMs тишины отдаёт склеенный пост. */
export function createAlbumCollector({ waitMs, merge }) {
  const groups = new Map();

  function flush(id) {
    const group = groups.get(id);
    if (!group) return;
    clearTimeout(group.timer);
    groups.delete(id);
    group.resolve(merge(group.posts));
  }

  return {
    /** Для первой части альбома возвращает промис со склеенным постом, для остальных — null. */
    add(post) {
      const id = post.mediaGroupId;
      let group = groups.get(id);
      const isFirst = !group;
      if (isFirst) {
        let resolve;
        const promise = new Promise((r) => (resolve = r));
        group = { posts: [], timer: null, resolve, promise };
        groups.set(id, group);
      }
      group.posts.push(post);
      clearTimeout(group.timer);
      group.timer = setTimeout(() => flush(id), waitMs);
      return isFirst ? group.promise : null;
    },
    flushAll() {
      for (const id of [...groups.keys()]) flush(id);
    },
  };
}

/**
 * Принимает посты по мере прихода и передаёт их в handle по порядку.
 * Альбом занимает место в очереди по первой части, поэтому следующий пост его не обгонит.
 */
export function createPipeline({ albumWaitMs, merge, handle, onError }) {
  const queue = createSerialQueue({ onError });
  const albums = createAlbumCollector({ waitMs: albumWaitMs, merge });
  return {
    dispatch(post) {
      if (!post.mediaGroupId) {
        queue.push(() => handle(post));
        return;
      }
      const whole = albums.add(post);
      if (whole) queue.push(async () => handle(await whole));
    },
    /** Досылает недособранные альбомы и ждёт, пока очередь опустеет. */
    async drain() {
      albums.flushAll();
      await queue.idle();
    },
  };
}
