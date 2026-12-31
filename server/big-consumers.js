// Big-consumer "running now" report (2026-10-22, user request): a short
// AI-written line at the end of the simple view's first section saying
// which big appliances are currently running (washing machine, dryer,
// dishwasher, cooking — configurable via BIG_CONSUMERS).
//
// The AI is called ONLY on state transitions (start / end), never on a
// poll cycle — the report is cached and served until the next transition.
//
// Appliance cycles start-pause-restart (a washer idles at ~5 W between
// phases for many minutes), so "ended" requires the draw to stay below
// END_W for endGraceMs(pattern) — 20 minutes normally, 45 for dishwashers.

import { fetchJson } from "./welcome-sources.js";
import {
  getAllPlugNames,
  getPlugSamplesForSn,
  getPlugColorIdx,
  getLastPlugSampleAtOrBefore,
} from "./db.js";
import { plugGroupForName } from "./plug-groups.js";

const START_W = 100; // draw that means "this appliance is working"
const END_W = 30; // below this the appliance is paused/idle
const END_GRACE_MS = 20 * 60 * 1000; // pause tolerance before "ended"
const MIN_AI_GAP_MS = 60 * 1000; // transition bursts collapse into one call

const DEFAULT_PATTERNS = ["waschmaschine", "trockner", "spüler", "spueler", "cooking", "dishwasher", "washer", "dryer"];
const DISHWASHER_PATTERNS = new Set(["spüler", "spueler", "dishwasher"]);

export function endGraceMs(pattern) {
  return DISHWASHER_PATTERNS.has(pattern) ? 45 * 60 * 1000 : END_GRACE_MS;
}

export function bigConsumerPatterns(env = process.env) {
  const raw = env.BIG_CONSUMERS;
  if (raw == null || raw.trim() === "") return DEFAULT_PATTERNS;
  return raw.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
}

export class BigConsumerTracker {
  constructor({ patterns, onTransition = () => {} }) {
    this.patterns = patterns;
    this.onTransition = onTransition;
    this.groups = new Map(); // pattern -> { active, startedAt, belowSince, watts, name }
  }

  // plugs: [{ name, watts }] — the merged consumer list (aggregates like
  // "cooking" already collapsed). nowMs is injectable for dry-runs.
  sample(nowMs, plugs) {
    const sums = new Map(); // pattern -> { watts, name }
    for (const p of plugs) {
      const name = (p.name ?? "").toLowerCase();
      const pattern = this.patterns.find((pt) => name.includes(pt));
      if (!pattern || p.watts == null) continue;
      const g = sums.get(pattern) ?? { watts: 0, name: p.name };
      g.watts += p.watts;
      sums.set(pattern, g);
    }
    for (const pattern of this.patterns) {
      const reading = sums.get(pattern);
      if (!reading) continue; // consumer not present at all — keep state
      let st = this.groups.get(pattern);
      if (!st) {
        st = { active: false, startedAt: null, belowSince: null, watts: 0, name: reading.name };
        this.groups.set(pattern, st);
      }
      st.watts = reading.watts;
      st.name = reading.name;
      if (reading.watts >= START_W) {
        st.belowSince = null;
        if (!st.active) {
          st.active = true;
          st.startedAt = nowMs;
          this.onTransition("start", pattern);
        }
      } else if (reading.watts < END_W && st.active) {
        // Pause-tolerant end: only below END_W CONTINUOUSLY for the grace
        // period closes the session (washer between phases, cooker lid
        // open, dishwasher waiting on water temperature).
        st.belowSince ??= nowMs;
        if (nowMs - st.belowSince >= endGraceMs(pattern)) {
          st.active = false;
          this.onTransition("end", pattern);
        }
      } else {
        st.belowSince = null; // hysteresis band: neither starting nor pausing
      }
    }
  }

  activeList(nowMs = Date.now()) {
    const out = [];
    for (const st of this.groups.values()) {
      if (!st.active) continue;
      out.push({
        name: st.name,
        watts: Math.round(st.watts),
        sinceMin: Math.max(0, Math.round((nowMs - st.startedAt) / 60000)),
      });
    }
    return out.sort((a, b) => b.watts - a.watts);
  }
}

// Turns tracker transitions into a cached one-sentence report. AI calls
// happen only here, only on transitions, and never more often than
// MIN_AI_GAP_MS (a start/end burst regenerates once, after the gap).
export class BigConsumerReporter {
  constructor({ ai }) {
    this.ai = ai ?? { apiKey: "", baseUrl: "", model: "", language: "en" };
    this.report = null; // { text, active, generatedAt, ai }
    this.lastAiAt = 0;
    this.pendingTimer = null;
  }

  templateText(active) {
    // Names only — the live watt chips right next to the sentence carry
    // the numbers (2026-10-22, user request: the sentence must not repeat
    // them, and a cached sentence's numbers go stale anyway).
    return `Running now: ${active.map((c) => c.name).join(", ")}`;
  }

  async callAi(active) {
    const lang = this.ai.language ?? "en";
    const list = active
      .map((c) => `${c.name}: ${c.watts} W, running for ${c.sinceMin} min`)
      .join("; ");
    const body = {
      model: this.ai.model,
      // Same body conventions as welcome-ai.js (verified against the
      // configured endpoint): reasoning models 400 on max_tokens and on an
      // explicit temperature — reasoning_effort is the accepted knob.
      reasoning_effort: "low",
      messages: [
        {
          role: "system",
          content:
            `You annotate a home-energy dashboard. Write ONE short sentence (max 15 words) ` +
            `saying WHICH big appliances are running right now — factual, friendly, no greeting, ` +
            `no emoji, no advice. NEVER include numbers, watts, percentages or durations — the ` +
            `live values are displayed separately right next to your sentence. ` +
            `Reply in language code "${lang}".`,
        },
        { role: "user", content: `Currently running: ${list}` },
      ],
    };
    const j = await fetchJson(`${this.ai.baseUrl}/chat/completions`, {
      timeoutMs: 20000,
      method: "POST",
      headers: { Authorization: `Bearer ${this.ai.apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const text = j?.choices?.[0]?.message?.content?.trim();
    if (!text) throw new Error("empty AI response");
    return text;
  }

  // kind: "start" | "end". Ends with nothing left running clear the report
  // WITHOUT an AI call (there is nothing to announce).
  async onTransition(kind, active) {
    if (!active.length) {
      this.report = null;
      return;
    }
    const wait = this.lastAiAt + MIN_AI_GAP_MS - Date.now();
    if (wait > 0) {
      // Collapse a transition burst into one regeneration after the gap.
      if (!this.pendingTimer) {
        this.pendingTimer = setTimeout(() => {
          this.pendingTimer = null;
          this.regenerate(active).catch(() => {});
        }, wait);
        this.pendingTimer.unref();
      }
      return;
    }
    await this.regenerate(active);
  }

  async regenerate(active) {
    this.lastAiAt = Date.now();
    let text;
    let ai = true;
    try {
      if (!this.ai.apiKey) throw new Error("AI_API_KEY not set");
      text = await this.callAi(active);
    } catch (err) {
      console.warn(`[big-consumers] AI report failed (${err.message}) — template fallback`);
      text = this.templateText(active);
      ai = false;
    }
    this.report = { text, active, generatedAt: Date.now(), ai };
  }
}

// --- Usage-session history (2026-10-23, user request — advanced-view
// "Devices" tab): replays plug_samples through the SAME pause-tolerant
// state machine as the live tracker (start ≥ START_W, end only after
// END_W held for endGraceMs(pattern)) and returns per session: start/end, avg
// power, peak power and consumed energy (trapezoid over the raw samples,
// 15-min gap clamp like plugDayKwhFromSamples). Patterns group member
// plugs exactly like the live tracker ("cooking" = cooking + cooking2).
// Replaying [from - 7d, to] raw rows on EVERY request materialized ~1M row
// objects per call and blocked the Node event
// loop for ~1.8 s on production (2026-12-31, measured: /api/flow jumped from
// 1.3 ms to 2.2 s during one call). Instead each pattern keeps an incremental
// replay tracker fed only new samples since the previous call; closed
// sessions keep their unclipped totals (identical to window-clipped totals for
// any session starting >= from and ending <= to), and the at-most-one session
// per pattern that straddles `from` has its in-window Wh/peak integrated on
// demand from only that session's rows.

const INITIAL_WARMUP_MS = 6 * 3600 * 1000;
const sessionTrackers = new Map(); // key -> tracker

// Fetches half-open 15-min slices with .all() rather than interleaved
// iterators — node:sqlite invalidates open iterators when other queries run
// on the same connection. Slices keep per-chunk arrays small (~300 rows/SN).
function mergeSnRows(snArr, fromMs, toMs, onRow) {
  const SLICE_MS = 15 * 60 * 1000;
  if (fromMs > toMs) return;
  for (let sFrom = fromMs; sFrom <= toMs; sFrom += SLICE_MS) {
    const sTo = Math.min(toMs, sFrom + SLICE_MS - 1);
    const lists = snArr.map((sn) => getPlugSamplesForSn(sn, sFrom, sTo));
    if (lists.length === 1) {
      const sn = snArr[0];
      for (const r of lists[0]) onRow(r.ts, r.watts, sn);
    } else {
      const idx = lists.map(() => 0);
      for (;;) {
        let best = -1;
        for (let i = 0; i < lists.length; i++) {
          if (idx[i] >= lists[i].length) continue;
          if (best < 0 || lists[i][idx[i]].ts < lists[best][idx[best]].ts) best = i;
        }
        if (best < 0) break;
        const r = lists[best][idx[best]++];
        onRow(r.ts, r.watts, snArr[best]);
      }
    }
  }
}

function groupMeta(names) {
  const displayName = (sn) => {
    const n = names.get(sn) ?? sn;
    return plugGroupForName(n)?.name ?? n;
  };
  const repSn = (sn) => plugGroupForName(names.get(sn) ?? "")?.sn ?? sn;
  return { displayName, repSn };
}

function createSm() {
  return { lastW: new Map(), cur: null, closed: [] };
}

function pushSample(sm, pattern, ts, sn, watts, clipFrom, toMs, meta) {
  if (watts == null) return;
  sm.lastW.set(sn, watts);
  let sumW = 0;
  for (const v of sm.lastW.values()) sumW += v;
  if (!sm.cur) {
    if (sumW >= START_W) {
      sm.cur = {
        device: meta.displayName(sn),
        repSn: meta.repSn(sn),
        startTs: ts,
        belowSince: null,
        peakW: 0,
        wh: 0,
        prevTs: ts,
        prevW: sumW,
      };
    }
    return;
  }
  const integrationFrom = Math.max(sm.cur.prevTs, clipFrom);
  const integrationTo = Math.min(ts, toMs);
  const dtH = integrationFrom < integrationTo ? Math.min(integrationTo - integrationFrom, 15 * 60 * 1000) / 3600000 : 0;
  sm.cur.wh += ((sm.cur.prevW + sumW) / 2) * dtH;
  sm.cur.prevTs = ts;
  sm.cur.prevW = sumW;
  if (ts >= clipFrom) sm.cur.peakW = Math.max(sm.cur.peakW, sumW);
  if (sumW >= START_W) {
    sm.cur.belowSince = null;
  } else if (sumW < END_W) {
    sm.cur.belowSince ??= ts;
    if (ts - sm.cur.belowSince >= endGraceMs(pattern)) {
      sm.closed.push({
        device: sm.cur.device,
        repSn: sm.cur.repSn,
        startTs: sm.cur.startTs,
        endTs: ts,
        wh: sm.cur.wh,
        peakW: sm.cur.peakW,
      });
      sm.cur = null;
    }
  }
}

function makeTracker(pattern, snArr, names, anchorMs, toMs) {
  const meta = groupMeta(names);
  const sm = createSm();
  const state = { pattern, snArr, sm, meta, lastEventTs: anchorMs - 1, anchorMs, fedToMs: toMs };
  mergeSnRows(state.snArr, anchorMs, toMs, (ts, watts, sn) => {
    if (ts > state.lastEventTs) state.lastEventTs = ts;
    pushSample(sm, pattern, ts, sn, watts, -Infinity, toMs, meta);
  });
  return state;
}

function advanceTracker(state, toMs) {
  if (toMs <= state.fedToMs) return;
  const { pattern, snArr, sm, meta } = state;
  mergeSnRows(state.snArr, state.lastEventTs + 1, toMs, (ts, watts, sn) => {
    if (ts > state.lastEventTs) state.lastEventTs = ts;
    pushSample(sm, pattern, ts, sn, watts, -Infinity, toMs, meta);
  });
  state.fedToMs = toMs;
  if (sm.closed.length > 300) {
    const cutoff = toMs - 10 * 86400000;
    sm.closed = sm.closed.filter((c) => c.endTs >= cutoff);
  }
}

// Window-clipped Wh and peakW for the (at most one) session per pattern that
// started before fromMs: seeds carry-forward watts from each SN's last sample
// <= fromMs, then integrates only samples in (fromMs, endMs]. Close times are
// already known from the tracker, so no session state transitions run here.
function integrateWindowWhPeak(snArr, fromMs, endMs) {
  const lastW = new Map();
  for (const sn of snArr) {
    const r = getLastPlugSampleAtOrBefore(sn, fromMs);
    if (r) lastW.set(sn, r.watts);
  }
  let prevTs = fromMs;
  let prevW = 0;
  for (const v of lastW.values()) prevW += v;
  let wh = 0;
  let peakW = 0;
  mergeSnRows(snArr, fromMs, endMs, (ts, watts, sn) => {
    if (watts == null) return;
    lastW.set(sn, watts);
    let sumW = 0;
    for (const v of lastW.values()) sumW += v;
    const integrationFrom = Math.max(prevTs, fromMs);
    const integrationTo = Math.min(ts, endMs);
    const dtH = integrationFrom < integrationTo ? Math.min(integrationTo - integrationFrom, 15 * 60 * 1000) / 3600000 : 0;
    wh += ((prevW + sumW) / 2) * dtH;
    prevTs = ts;
    prevW = sumW;
    if (ts >= fromMs) peakW = Math.max(peakW, sumW);
  });
  return { wh, peakW };
}

function patternMap(names, patterns) {
  const byPattern = new Map();
  for (const [sn, name] of names) {
    const pattern = patterns.find((pt) => (name ?? "").toLowerCase().includes(pt));
    if (!pattern) continue;
    if (!byPattern.has(pattern)) byPattern.set(pattern, new Set());
    byPattern.get(pattern).add(sn);
  }
  return byPattern;
}

export function extractSessions(fromMs, toMs, patterns = bigConsumerPatterns()) {
  const names = getAllPlugNames(); // Map sn -> display name
  const byPattern = patternMap(names, patterns);
  const sessions = [];
  const colorIdx = getPlugColorIdx();
  const effectiveTo = Math.min(toMs, Date.now());

  for (const [pattern, snsSet] of byPattern) {
    const snArr = [...snsSet];
    const key = `${pattern}|${snArr.join(",")}`;
    let state = sessionTrackers.get(key);

    // Historical window reaching behind this tracker's replay horizon: run a
    // one-off bounded replay (6 h warm-up) without touching tracker state.
    if ((state && (effectiveTo < state.fedToMs || fromMs < state.anchorMs)) || effectiveTo <= fromMs) {
      const meta = groupMeta(names);
      const sm = createSm();
      const anchorMs = Math.max(0, fromMs - INITIAL_WARMUP_MS);
      mergeSnRows(snArr, anchorMs, effectiveTo, (ts, watts, sn) => pushSample(sm, pattern, ts, sn, watts, fromMs, effectiveTo, meta));
      const flush = (endTs, c, ongoing) => {
        if (endTs <= fromMs || c.startTs >= effectiveTo) return;
        const activeFrom = Math.max(c.startTs, fromMs);
        const activeTo = Math.min(endTs, effectiveTo);
        const durH = (activeTo - activeFrom) / 3600000;
        sessions.push({
          device: c.device,
          colorIdx: colorIdx.get(meta.repSn(c.repSn)) ?? colorIdx.get(c.repSn) ?? null,
          start: c.startTs,
          end: endTs,
          avgW: durH > 0.001 ? Math.round(c.wh / durH) : Math.round(c.peakW),
          peakW: Math.round(c.peakW),
          kwh: Math.round(c.wh / 10) / 100,
          ongoing,
        });
      };
      for (const c of sm.closed) flush(c.endTs, c, false);
      if (sm.cur) flush(sm.cur.prevTs, sm.cur, sm.cur.belowSince == null);
      continue;
    }

    if (!state) {
      const anchorMs = Math.max(0, fromMs - INITIAL_WARMUP_MS);
      state = makeTracker(pattern, snArr, names, anchorMs, effectiveTo);
      sessionTrackers.set(key, state);
    } else {
      advanceTracker(state, effectiveTo);
    }

    const candidates = [];
    for (const c of state.sm.closed) {
      if (c.endTs > fromMs && c.startTs < effectiveTo) candidates.push({ ...c, ongoing: false });
    }
    const cur = state.sm.cur;
    if (cur && cur.prevTs > fromMs && cur.startTs < effectiveTo) {
      candidates.push({
        device: cur.device,
        repSn: cur.repSn,
        startTs: cur.startTs,
        endTs: cur.prevTs,
        wh: cur.wh,
        peakW: cur.peakW,
        ongoing: cur.belowSince == null,
      });
    }

    for (const c of candidates) {
      let wh = c.wh;
      let peakW = c.peakW;
      if (c.startTs < fromMs) ({ wh, peakW } = integrateWindowWhPeak(snArr, fromMs, c.endTs));
      const activeFrom = Math.max(c.startTs, fromMs);
      const activeTo = Math.min(c.endTs, effectiveTo);
      const durH = (activeTo - activeFrom) / 3600000;
      sessions.push({
        device: c.device,
        colorIdx: colorIdx.get(state.meta.repSn(c.repSn)) ?? colorIdx.get(c.repSn) ?? null,
        start: c.startTs,
        end: c.endTs,
        avgW: durH > 0.001 ? Math.round(wh / durH) : Math.round(peakW),
        peakW: Math.round(peakW),
        kwh: Math.round(wh / 10) / 100,
        ongoing: c.ongoing,
      });
    }
  }
  return sessions.sort((a, b) => a.start - b.start);
}

// Warm the per-pattern trackers shortly after boot so the first user request
// doesn't pay the one-time anchor replay. Yields to the event loop between
// patterns.
export async function prewarmSessions() {
  const now = Date.now();
  const names = getAllPlugNames();
  const byPattern = patternMap(names, bigConsumerPatterns());
  for (const [pattern, snsSet] of byPattern) {
    const snArr = [...snsSet];
    const key = `${pattern}|${snArr.join(",")}`;
    if (!sessionTrackers.has(key)) {
      const anchorMs = Math.max(0, now - 7 * 86400000 - INITIAL_WARMUP_MS);
      sessionTrackers.set(key, makeTracker(pattern, snArr, names, anchorMs, now));
    }
    await new Promise((resolve) => setImmediate(resolve));
  }
}
