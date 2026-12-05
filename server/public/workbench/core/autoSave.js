/**
 * 工作台草稿自动保存核心（领域无关）。
 *
 * 只负责“什么时候保存、怎么不并发、失败了怎么退避”，不关心草稿长什么样。
 * 采购 / 退货各自提供 snapshot() 和 save(snapshot, { keepalive })。
 *
 * 约束：
 *   · 同一时间最多一个 save 在飞；在飞期间的改动合并成“再存一次”；
 *   · 停止输入 debounceMs 后保存；连续操作最多 maxWaitMs 必存一次；
 *   · 快照 hash 与上次成功保存相同 ⇒ 跳过（手动保存 force=true 除外）；
 *   · pagehide / visibilitychange(hidden) 用 keepalive 补一次；
 *   · 页面不等待保存；状态通过 onStatus 给 UI。
 */

const defaultSetTimeout = (fn, ms) => setTimeout(fn, ms);
const defaultClearTimeout = (id) => clearTimeout(id);

/** 稳定序列化：对象 key 排序，保证同一份草稿 hash 稳定。 */
export const stableStringify = (value) => {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map((item) => stableStringify(item)).join(',') + ']';
  const keys = Object.keys(value).sort();
  return '{' + keys.map((key) => JSON.stringify(key) + ':' + stableStringify(value[key])).join(',') + '}';
};

/** FNV-1a 32 位；快照一般 < 50KB，够用且不依赖 crypto.subtle。 */
export const hashSnapshot = (value) => {
  const text = stableStringify(value);
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
};

export const createAutoSave = ({
  snapshot,
  save,
  onStatus = () => {},
  debounceMs = 1000,
  maxWaitMs = 5000,
  retryBaseMs = 2000,
  retryMaxMs = 30000,
  now = () => Date.now(),
  setTimeoutFn = defaultSetTimeout,
  clearTimeoutFn = defaultClearTimeout,
  listen = true,
} = {}) => {
  if (typeof snapshot !== 'function') throw new Error('createAutoSave 需要 snapshot()');
  if (typeof save !== 'function') throw new Error('createAutoSave 需要 save()');

  let timer = null;
  let dirty = false;
  let firstDirtyAt = 0;
  let inFlight = null;
  let lastHash = '';
  let lastSavedAt = '';
  let retryDelay = retryBaseMs;
  let disposed = false;
  let lastResult = null;
  const idleWaiters = [];

  const emit = (status, detail = {}) => {
    try { onStatus(status, { ...detail, savedAt: lastSavedAt, dirty }); } catch { /* 状态回调不影响保存 */ }
  };
  const clearTimer = () => {
    if (timer !== null) { clearTimeoutFn(timer); timer = null; }
  };
  const resolveIdle = () => {
    if (inFlight || timer !== null || dirty) return;
    while (idleWaiters.length) idleWaiters.shift()();
  };

  const scheduleRetry = () => {
    if (disposed) return;
    clearTimer();
    timer = setTimeoutFn(() => { timer = null; void run({ retryOnError: true }); }, retryDelay);
    retryDelay = Math.min(retryDelay * 2, retryMaxMs);
  };

  const run = async ({ keepalive = false, force = false, retryOnError = true, manual = false } = {}) => {
    if (disposed) return { ok: false, disposed: true };
    if (inFlight) { dirty = true; return inFlight; }
    if (!dirty && !force) { resolveIdle(); return { ok: true, skipped: true }; }
    const snap = snapshot();
    const hash = hashSnapshot(snap);
    if (!force && hash === lastHash) {
      dirty = false; firstDirtyAt = 0;
      lastResult = { ok: true, skipped: true, savedAt: lastSavedAt };
      emit('saved', { skipped: true, hash });
      resolveIdle();
      return lastResult;
    }

    clearTimer();
    dirty = false;
    emit('saving', { hash });
    inFlight = (async () => {
      try {
        const result = await save(snap, { keepalive, manual });
        lastHash = hash;
        lastSavedAt = String(result?.savedAt || new Date(now()).toISOString());
        retryDelay = retryBaseMs;
        return { ok: true, savedAt: lastSavedAt, hash };
      } catch (error) {
        return { ok: false, error, hash };
      }
    })();
    const result = await inFlight;
    inFlight = null;
    lastResult = result;

    if (result.ok) {
      firstDirtyAt = 0;
      emit('saved', { hash: result.hash });
      if (dirty) schedule(0);
      else resolveIdle();
      return result;
    }

    emit('error', { error: result.error });
    if (retryOnError && !disposed) {
      dirty = true;
      scheduleRetry();
    } else {
      dirty = false;
      firstDirtyAt = 0;
      resolveIdle();
    }
    return result;
  };

  const schedule = (delay = debounceMs) => {
    if (disposed) return;
    dirty = true;
    if (!firstDirtyAt) firstDirtyAt = now();
    if (inFlight) return;
    const elapsed = now() - firstDirtyAt;
    const wait = Math.max(0, Math.min(Number(delay) || 0, maxWaitMs - elapsed));
    clearTimer();
    timer = setTimeoutFn(() => { timer = null; void run({ retryOnError: true }); }, wait);
    emit('pending');
  };

  const flush = async ({ keepalive = false, force = false, retryOnError = false, manual = false } = {}) => {
    clearTimer();
    if (inFlight) {
      const inflightResult = await inFlight;
      // 在飞请求已经把当前内容保存成功 ⇒ 手动 flush 不再重复发一次。
      if (inflightResult.ok && !dirty) return inflightResult;
    }
    return run({ keepalive, force, retryOnError, manual });
  };

  const whenIdle = () => new Promise((resolve) => {
    if (!inFlight && timer === null && !dirty) { resolve(); return; }
    idleWaiters.push(resolve);
  });

  const cancel = () => {
    clearTimer();
    dirty = false;
    firstDirtyAt = 0;
  };

  const reset = () => {
    cancel();
    lastHash = '';
    lastSavedAt = '';
    retryDelay = retryBaseMs;
    lastResult = null;
    emit('idle');
    resolveIdle();
  };

  const onPageHide = () => {
    if (disposed) return;
    void flush({ keepalive: true, force: true, retryOnError: false }).catch(() => undefined);
  };
  const onVisibilityChange = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') onPageHide();
  };

  if (listen && typeof window !== 'undefined') {
    window.addEventListener('pagehide', onPageHide);
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisibilityChange);
  }

  const dispose = () => {
    disposed = true;
    cancel();
    if (listen && typeof window !== 'undefined') {
      window.removeEventListener('pagehide', onPageHide);
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisibilityChange);
    }
    resolveIdle();
  };

  return {
    schedule, flush, whenIdle, cancel, reset, dispose, run,
    getStatus: () => ({ lastHash, lastSavedAt, dirty, inFlight: Boolean(inFlight) }),
    lastResult: () => lastResult,
  };
};
