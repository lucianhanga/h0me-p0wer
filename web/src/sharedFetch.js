// Shares one in-flight JSON fetch per URL across components. Cold-mounting
// ConsumersSection's probe alongside its four period cards used to fire
// duplicate /api/stats/consumers requests before either wrote cache. Each
// caller still updates its own state from the resolved value.
const inflight = new Map();

export function fetchJsonShared(url) {
  let p = inflight.get(url);
  if (!p) {
    p = fetch(url)
      .then((r) => r.json())
      .finally(() => inflight.delete(url));
    inflight.set(url, p);
  }
  return p;
}
