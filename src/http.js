// Minimal HTTP helper: JSON fetch with timeout and exponential backoff on
// 429 / 5xx. Zero dependencies (uses the global fetch in Node >= 18).

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function fetchJson(url, { headers = {}, method = 'GET', body = undefined, timeoutMs = 20000, maxAttempts = 3 } = {}) {
  let lastError = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        method,
        headers: { 'content-type': 'application/json', ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (res.status === 429 || (res.status >= 500 && res.status <= 599)) {
        const retryAfter = Number(res.headers.get('retry-after'));
        const wait = Number.isFinite(retryAfter) && retryAfter > 0
          ? retryAfter * 1000
          : Math.min(1000 * 2 ** attempt, 15000);
        lastError = new Error(`HTTP ${res.status} for ${url}`);
        if (attempt < maxAttempts) { await sleep(wait); continue; }
        throw lastError;
      }
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`HTTP ${res.status} for ${url}: ${text.slice(0, 200)}`);
      }
      return await res.json();
    } catch (err) {
      clearTimeout(timer);
      lastError = err;
      if (attempt < maxAttempts && (err.name === 'AbortError' || /HTTP 429|HTTP 5/.test(err.message))) {
        await sleep(Math.min(1000 * 2 ** attempt, 15000));
        continue;
      }
      throw err;
    }
  }
  throw lastError;
}

// Simple sequential rate limiter: ensures at least `intervalMs` between the
// *starts* of consecutive calls made through it.
export function makeRateLimiter(intervalMs) {
  let lastStart = 0;
  let chain = Promise.resolve();
  return function schedule(fn) {
    const run = chain.then(async () => {
      const wait = Math.max(0, intervalMs - (Date.now() - lastStart));
      if (wait > 0) await sleep(wait);
      lastStart = Date.now();
      return fn();
    });
    // Keep the chain alive even when a call rejects.
    chain = run.catch(() => {});
    return run;
  };
}
