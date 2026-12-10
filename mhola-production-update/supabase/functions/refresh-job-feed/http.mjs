// Small HTTP helpers for Deno (Supabase Edge Functions). No dependencies.

const DEFAULT_UA = "JobFeedCrawler/1.0 (+https://your-site.example/about)";

export class HttpError extends Error {
  constructor(status, url, body) {
    super(`HTTP ${status} for ${url}`);
    this.name = "HttpError";
    this.status = status;
    this.url = url;
    this.body = body;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const backoff = (attempt) => 500 * 2 ** (attempt - 1) + Math.random() * 250;

/**
 * GET a URL and parse JSON. Retries network errors, 429 and 5xx with backoff
 * (honours Retry-After up to 30s). Throws HttpError on other non-2xx codes.
 */
export async function fetchJson(
  url,
  { headers = {}, timeoutMs = 15000, retries = 2, userAgent = DEFAULT_UA } = {},
) {
  let attempt = 0;
  while (true) {
    let res;
    try {
      res = await fetch(String(url), {
        headers: { Accept: "application/json", "User-Agent": userAgent, ...headers },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      if (attempt < retries) {
        attempt++;
        await sleep(backoff(attempt));
        continue;
      }
      throw err;
    }

    if (res.ok) return await res.json();

    const retryable = res.status === 429 || res.status >= 500;
    if (retryable && attempt < retries) {
      const retryAfter = Number(res.headers.get("retry-after"));
      await res.body?.cancel();
      attempt++;
      await sleep(
        Number.isFinite(retryAfter) && retryAfter > 0
          ? Math.min(retryAfter * 1000, 30000)
          : backoff(attempt),
      );
      continue;
    }

    const body = await res.text().catch(() => "");
    throw new HttpError(res.status, String(url), body.slice(0, 300));
  }
}

/**
 * Run fn over items with at most `limit` in flight. Never throws:
 * returns [{ ok, value } | { ok: false, error, item }] in input order.
 */
export async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      try {
        results[i] = { ok: true, value: await fn(items[i], i) };
      } catch (error) {
        results[i] = { ok: false, error, item: items[i] };
      }
    }
  }
  const n = Math.max(1, Math.min(limit, items.length));
  await Promise.all(Array.from({ length: n }, worker));
  return results;
}

