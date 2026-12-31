# h0me-p0wer — chronological agent decision log

This file is the append-only decision log that used to live at the bottom
of AGENTS.md (split out 2026-10-03 when AGENTS.md exceeded the recommended
32 KB instruction-file size). Newest entries are appended at the BOTTOM.
Keep entries as they are — they record the reasoning behind non-obvious
choices, with incident dates. AGENTS.md stays the lean current-state +
hard-won-facts file; append new session entries HERE, not there.

## Cost estimation (epic #33, done 2026-09-10)

- `TARIFF_EUR_PER_KWH` in `.env` (default 0.30); `/api/stats/overview` →
  `costs`: today/week/month/year € (import kWh × tariff) +
  `batterySavingsToday` (discharged kWh × tariff).
- Dashboard totals tiles show `≈ €X`; battery tile shows `saved ≈ €X`.
- Caveat: battery savings assume discharge replaces grid import at the same
  price — fine once PV exists; overstated if the battery was grid-charged.

## Energy distribution model + display (2026-09-13)

- **Validated against the Anker app's own numbers**: `scen_info` →
  `statistics` = today's PV kWh/CO₂/€ (the app's Produced row);
  `grid_info.grid_to_home_power` == our meter import; the app's Home Load =
  `grid_to_home + to_home_load` == our `home = grid + outputW` — exact match.
- **Dashboard (`byPeriod`)**: `battKwh` is CELLS-only (`discharged − pvToHome`
  — the inverter output includes PV pass-through; counting both double-counts
  PV). `pvKwh` = PV-to-house (gated `pvW − chargeW`). Balance now holds to
  the cent: `home = grid + batt + pv` for every period.
- **`pv_daily` rollup** (db.js): per finished day `{produced, to_home,
  to_batt}` trapezoid over `battery_snapshots` (48 h retention), recomputed
  hourly for the last 2 days — makes week/month/year PV possible despite the
  cloud having no PV channel. (Anker's solarbank week/month/year
  energy_analysis only has discharge power series + static to-date totals;
  period PV production is NOT available from the cloud.)
- **Graph tab: THREE synced graphs (2026-09-15)** sharing one data manager
  (span buttons, live ticks, zoom/pan on any chart moves all three — no
  range sliders): **Home Power Usage** (sources stacked: Grid, PV-to-home,
  Battery out, Battery in sink below, Home line + Grid-range envelope),
  **Power Production** (PV production + its split PV→battery / PV→home),
  **Battery** (Discharging / Charging). Smaller `.chart-box-sm` boxes
  (220 px desktop, 140 px phone, third-viewport landscape). Derived row
  values per the validated model (`pvHomeOf/pvBattOf/battCellsOf/homeOf` in
  `GraphTab.jsx`).

- **Flow model (validated against live PV data + Anker docs, 2026-09-13)** —
  the Solarbank has ONE DC bus: panels + cells in, inverter out
  (**AC output capped at 800 W** — Germany's balcony feed-in limit; seen as
  outW = 799–801 W flat while pvW varies). Measured exact invariants:
  - `pvW = chargeW + pvThrough` (PV splits exactly; charge-only rows show
    pvW == chargeW, split rows pvW == chargeW + outW)
  - `outW == to_home_w` = inverter AC out = pvThrough + cellDischarge
  - **PV→home** = `outW > 0 ? pvW − chargeW : 0` (zero while charging!)
  - **PV→battery** = `min(pvW, chargeW)` · **cells→home** = `outW − (pvW − chargeW)`
  - **home = grid + outW** — NEVER `grid + outW + pvW`: PV is INSIDE the
    inverter output; adding it double-counts (the pre-PV-era approximation
    `pvToHome = pvW − chargeW` ungated invented a PV→home flow while charging).
- `GET /api/flow` — computed flows per above. Each group carries its own
  source timestamp (`grid.ts` ISO string, battery's ms epoch) — shown under
  each active edge's watt label in the diagram.
- Live page: SVG `FlowDiagram` (PV/Grid/Home/Battery nodes, animated dashed
  edges in flow direction, 5 s refresh). **Arcs (2026-09-14, per the Anker
  app's flow view): PV→Battery (`toBattery`), PV→Home (`toHome`), Battery→Home
  (`cells` = outW − pvToHome), Home→Battery (`gridCharge`, grid-sourced
  charge, rare), Grid↔Home.** The Home↔Battery pair is ONE arc showing the
  dominant direction (both can read > 0 briefly while PV splits at the DC
  bus — overlapping opposite arcs looked wrong). Battery node shows
  `soc% ⚡ chargeW` loading / `soc% ⏏ cellsW` unloading. Grid edges carry a
  "· cloud" note when not meter-sourced.
- **Modbus-down**: `/api/flow` prefers the LIVE `scen_info` grid channel
  (`grid_info.grid_to_home_power`, synced every **3 s on demand** while the
  meter is down and a frontend watches — user-requested, above the
  ~10-12/min guideline, failures just log) → `source: "cloud-live"`, then the
  20-min trend (`source: "cloud"`). Home Load then comes from
  `home_load_power` directly. **The same call's grid values are persisted to
  `cloud_grid_snapshots` (every ~10 s) and merged into `/api/timeseries`**
  (source 1c, signed import − PV feed-in) — graphs stay continuous at ~10 s
  resolution with the meter down (user request 2026-09-15).
- Chart: `pv` series (informational, NOT stacked — stacking it would
  double-count); `battOut` (unsigned inverter output) in `/api/timeseries`
  so Home = `grid + max(battOut, 0)` — exact even for simultaneous
  charge+discharge. `batt` stays signed (output − charge) for the stack.
- `/api/stats/overview` → `flows`: today's kWh per flow (trapezoid over
  snapshots/battery_snapshots; pvToHomeKwh uses the gated split above,
  homeKwh = import + discharge).
- Battery sync: **REST `scen_info` every 5 s while a frontend is watching**
  (WS client connected or /api/live|flow polled < 15 s ago; 12 calls/min =
  the documented ceiling, hence on-demand only), **10 s floor when idle**.
  MQTT push (~3-5 s) layers on top as the fast channel (same one the Anker
  app uses for its live view — it does NOT poll REST for that).
- **Modbus-down fallback (2026-09-13)**: when the meter's TCP server refuses
  connections (seen: hung after an app session — Anker app keeps working via
  cloud, local 502 dies; fix in the field: re-enable Modbus TCP or power-cycle
  the meter), `/api/flow` and `/api/live` fall back to the newest CLOSED
  20-min cloud interval (`getCloudGridLive`, flagged `source: "cloud"` with
  the interval-end timestamp), and today's day-trend syncs every 2 min
  instead of 15. Grid card shows "· cloud".

## Per-string PV kWh + consistent updated stamp (2026-09-15)

- The cloud exposes per-string PV **power** only (`solar_power_1/2`,
  persisted as `pv1_w/pv2_w` in battery_snapshots) — no per-string kWh.
  `getPvStringKwhForDay(dateStr)` (db.js) integrates it (trapezoid, gaps
  > 30 min skipped); `/api/flow` returns `pv.pv1KwhToday/pv2KwhToday`
  (30 s memo — the route is polled every 5 s per client) and live
  `battery.pv1W/pv2W`. Live → Details PV1/PV2 tiles show both.
  (Aside: scen_info `statistics` type-1 "kWh" does NOT match the locally
  integrated day total — its window is unclear; trust the integration.)
- **`UpdatedStamp` (`web/src/components/UpdatedStamp.jsx`)** is the single
  "updated HH:MM:SS · sources" line, rendered as the FIRST element of every
  tab (Live/Graph/Dashboard/Welcome) so it always sits right under the nav.
  Don't add per-page timestamp lines elsewhere — extend the stamp's suffix.
- Power Plan UI: collapsible (`.details-toggle`, collapsed by default,
  "active" badge in the header). The disable/restore button was removed
  from the UI on purpose — `POST /api/power-plan/disable` (restores the
  saved Anker schedule) remains API-only.

## Battery tab (2026-09-15)

- 6th tab between Live and Graph (`web/src/battery/BatteryTab.jsx`): animated
  pure-CSS SOC gauge (fill = SOC, green > 50 / orange 20–50 / red < 20,
  shimmer sweep while charging/discharging, cascading chevrons) with the
  configured discharge-lower / charge-upper limits as tick markers ON the
  gauge, plus two spartan parameter cards. Polls every 10 s.
- `GET /api/battery/params` (`server/battery-params.js`, wired in index.js
  next to the other register*Route calls) aggregates:
  - **live**: latestBattery / getLatestBattery() DB fallback (soc, outputW,
    chargeW, pvW, pv1/2W, grid channels, gridToBatteryW, storedKwh).
  - **config**: SUPERSEDED 2026-09-16 — see "Strategy engine + battery
    temperature + real charge limits" below. `get_power_cutoff` is now tried
    first (the endpoint that actually works for this device), then
    `param_type "18"`, then `"27"`; `limitsSource` in the response tells you
    which one won (`power_cutoff`/`account`/`schedule`/`default`).
  - **features**: raw scen_info `feature_switch` (0w_feed = zero-export,
    soc_enable, multi_pv, heating, …) + charging_status/err_code/heating_power
    — `getBatteryInfo()` in anker-cloud.js maps them (featureSwitch,
    chargingStatus, errCode, heatingPower); the DB fallback lacks them
    (battery_snapshots has no columns for them) → nulls, UI shows "—".
  - **constants**: A17C3 datasheet values (1.6 kWh LFP, 800 W max AC,
    1200 W max PV) hardcoded in battery-params.js.
- Live scen_info shape verified on the real account (2026-09-15):
  `charging_status` is a STRING ("0"), `err_code` a number, `heating_power`
  a string W, `feature_switch` a bool map.

## Power-plan controller (2026-09-15)
- `server/power-plan.js` (`PowerPlanController`) drives the Solarbank 2
  output preset itself instead of the static Anker-app schedule. Goal:
  kill the charge/discharge jojo around a fixed preset and maximize PV
  into the house — never export.
- **Write path (spike-verified)**:
  `POST power_service/v1/site/get_site_device_param` /
  `set_site_device_param` with `param_type: "6"` (SB2 schedule), `cmd: 17`
  on write; `param_data` is a JSON **string**. Direct per-device output
  control (MQTT/10004-class endpoints) is blocked for third-party — the
  weekly-schedule preset is the only working control surface, and it is
  enough because the device follows it within ~1 min.
- **Preset semantics (verified live)**: preset = target AC output to home.
  PV ≤ preset → all PV to home, cells top up the difference; PV > preset →
  preset to home, surplus charges the battery. Example: preset 600, PV 600
  → out 600, charge 0, grid covers the rest.
- **Algorithm**: SUPERSEDED 2026-09-16 by the strategy engine below — this
  exact formula is now `house_priority` + `pv_zero` trigger (the default,
  applied automatically on upgrade). PV=0 → `min(800, houseDemand)`; PV>0 →
  `min(PV, houseDemand)` (also covers battery-full — same formula, no
  separate branch needed); clamp to [0, max_load], floor to step (10 W).
  Inputs from `scen_info` (`pvW`, `homeLoadW`, `soc`) on the 10 s battery
  sync.
  **Fixed 2026-09-15 (PV-rounding waste)**: the original PV>0 branch was
  `min(floor(PV/100)*100, houseDemand)` — flooring PV to the nearest 100 W
  rounded the preset BELOW actual PV even when PV < houseDemand, so up to
  99 W of legitimate under-demand PV got misrouted to charge the battery for
  zero cycling benefit (target was already ≤ PV either way, so cells never
  engaged in this branch regardless of the floor). `min(PV, houseDemand)`
  sends 100% of PV to the house whenever PV ≤ demand, and still routes only
  the true excess (PV > demand) to the battery.
- **SOC limits now shared with the Battery tab (2026-09-15)**: the discharge
  floor (`reserve`, blocks any output request once `soc <= reserve`) and
  charge ceiling (`chargeCeilingPct`, informational only — see below) come
  from `battery-params.js`'s `getBatteryLimits()` (same 6 h-cached
  `param_type "27"` config + schedule/hardcoded fallback the Battery tab
  reads) instead of `power-plan.js` reading `reserved_soc` off the schedule
  payload itself. That field is typically absent on this account, so the old
  code's `?? 0` default silently disabled the reserve guard — the battery
  could be discharged with no floor at all. `battery-params.js` exports
  `resolveBatteryConfig()` (the shared cache-check-fetch-fallback, also used
  by `GET /api/battery/params`) and `getBatteryLimits()` (just the two
  percentages). `PowerPlanController` now takes `getLiveBattery` in its
  constructor (needed by `resolveBatteryConfig` → `ensureSiteId`) —
  `new PowerPlanController(anker, () => latestBattery ?? getLatestBattery())`
  in `index.js`. The charge ceiling does NOT change the PV>0 formula (target
  is always ≤ PV there, so it never asks for more charging than PV already
  supplies; pushing target above houseDemand to "use up" a full battery
  would risk exporting) — it's surfaced in `lastDecision.chargeCeilingPct` /
  `.atChargeCeiling` for visibility/debugging, not used to branch.
- **Write discipline**: only on ≥ 50 W change, ≥ 30 s between writes,
  asymmetric hysteresis (2026-09-15): step DOWN promptly (a preset above
  current PV is served from the CELLS — the jojo this kills), step UP only
  after the higher target holds 3 min continuously (cloud wobble around a
  100 W boundary otherwise makes the preset chase PV while the device lags
  ~1 min behind; verified by simulation: a 644↔590 W wobble = zero writes).
  Always written as TWO half-day slots (Anker single-slot 0 W export bug);
  `mode_type: 3`, week [0..6], other fields preserved from the last read.
- Enable saves the device's current schedule verbatim
  (`.power-plan-state.json` next to the DB, mode 600, gitignored);
  **disable restores it byte-for-byte** (verified: back to 200 W flat).
  Enabled state survives restarts.
- Routes: `GET/POST /api/power-plan[/enable|/disable]`, plus
  `POST /api/power-plan/strategy` (2026-09-16, see below); UI:
  `web/src/live/PowerPlanCard.jsx` on the Live tab (status, target/preset,
  decision inputs, disable-and-restore button).

## Strategy engine + battery temperature + real charge limits (2026-09-16)

- **Two strategies** (`server/power-plan.js`, `computeTarget()` dispatches
  on `trigger` first, then `strategy`) — simplified TWICE the same day: a
  short-lived 3-strategy/2-trigger design (house/battery/grid-zero-
  besteffort × pv_zero/grid_zero) was replaced by this final 2×2 model after
  the user asked to reduce complexity:
  - `house_priority` (default): `dischargeToTarget()` — the battery
    continuously tops up the house down to `dischargeFloorPct +
    DISCHARGE_TOLERANCE_PCT`, REGARDLESS of PV level, targeting `demandW -
    GRID_TARGET_W` (not the full demand). This absorbed what was briefly a
    separate 3rd strategy ("grid ≈ 100 W best-effort") the same day it was
    decided House priority should just BE that behavior.
  - `battery_priority`: while `soc < chargeCeilingPct && pv > 0`, target=0 —
    PV is deliberately withheld from the house so it charges the battery
    instead, house demand comes from the grid meanwhile (confirmed
    intentional, not a bug). Otherwise `passthroughOnly()` — PV (if any)
    passes straight through to the house, but the battery is **never**
    discharged under this strategy (confirmed: "will not discharge at
    all" — no fallback to `dischargeToTarget()` like the short-lived
    intermediate design had).
- **Discharge trigger — `auto` | `manual`**: `auto` lets the strategy above
  decide (`dischargeToTarget()` for `house_priority`,
  `passthroughOnly()`-after-charging for `battery_priority`). `manual` is a
  **persisted** `manualDischarge` boolean toggle that OVERRIDES the selected
  strategy entirely ("will overwrite whatever the strategy was selected
  before") — `true` → `dischargeToTarget()`, `false` → `passthroughOnly()`,
  regardless of `strategy`. This replaced an even-shorter-lived time-limited
  "discharge now for 15 min" override design the same day — manual is a
  deliberate standing choice now, not a one-off action, so there's no
  `forceDischargeUntil`/expiry logic.
- **`GRID_TARGET_W` / `DISCHARGE_TOLERANCE_PCT` (env vars, default 100 W /
  4 points)**: deployment-time constants, like `TARIFF_EUR_PER_KWH`
  elsewhere in this codebase — explicitly NOT exposed in the Strategy tab UI
  (the user asked to keep the UI to just the two dropdowns + the manual
  toggle). The original ask was "keep grid supply **under** 100 W", not
  literally 0 — targeting exactly 0 was a drift during design that got
  caught and corrected the same day.
- **Persistence**: `.power-plan-state.json` gains `strategy`
  (`"house_priority"` default), `trigger` (`"auto"` default),
  `manualDischarge` (`false` default). Backward-compat remap on load
  (`PowerPlanController` constructor) handles TWO generations of older
  files: pre-strategy-engine files (no `trigger` at all) and the short-lived
  3-strategy/2-trigger files (`strategy: "grid_zero_besteffort"` →
  `"house_priority"`, which now IS that behavior; `trigger: "pv_zero"` or
  `"grid_zero"` → `"auto"`, the closest equivalent since `"manual"` didn't
  exist yet) — both log `"[power-plan] upgraded: ..."` once at startup if
  the controller is already enabled, so the shift is visible, not silent.
- **`POST /api/power-plan/strategy`**: partial update, body
  `{strategy?, trigger?, manualDischarge?}`, validated against the known
  enum values, calls `PowerPlanController.setStrategy()`. Response is the
  same shape as `GET /api/power-plan`'s `getState()` (now including
  `strategy`/`trigger`/`manualDischarge`/`gridTargetW`/
  `dischargeTolerancePct`, the last two read-only/informational) — matches
  the existing enable/disable convention (POST response *is* the new
  state). No new GET route: `web/src/strategy/StrategyTab.jsx` (7th tab,
  `App.jsx`, positioned before Graph) shares the same `GET /api/power-plan`
  poll loop `PowerPlanCard.jsx` already uses. **Battery tab merged in
  (2026-09-16)**: `BatteryTab.jsx` is no longer its own top-level page —
  `StrategyTab.jsx` renders it directly (own poll loop, unchanged); the SOC
  gauge stays visible, the two detail param-cards are now behind a
  `.details-toggle` "Battery information" section, collapsed by default
  (same pattern as `PowerPlanCard.jsx`'s "Power Plan" section). Two
  button-groups (strategy, trigger) plus a third discharge/don't-discharge
  toggle shown only when `trigger === "manual"`, each with a short
  description of current behavior underneath. The write-discipline
  hysteresis (step-down-promptly / step-up-after-3min-hold / min-write-gap)
  is unchanged and applies uniformly — it only ever sees the final numeric
  target, so a strategy switch is naturally subject to the same rules as
  any other target change. The Strategy tab does NOT add an enable/disable
  control — that stays exclusively on `PowerPlanCard.jsx` (Live tab),
  matching the existing "disable button removed from the UI on purpose"
  decision.
- **Real charge/discharge limits — `get_power_cutoff` (2026-09-16)**:
  `param_type "18"`/`"27"` (`get_site_device_param`) are confirmed
  genuinely empty on this account/device (A17C3, bare Solarbank 2, no power
  dock) — NOT a parsing bug (that was already fixed the same day: `readParam()`
  now handles both JSON-string `param_data`, used by schedule types
  4/6/9/12/13, and already-parsed-object `param_data`, used by setting types
  16/18/23/26/27/28/29/30). Confirmed against a matching community report
  (`thomluther/anker-solix-api#304`): "site_device_parm query with station
  parameter does not work for [SB2] yet" — bare SB2 systems must use
  `POST power_service/v1/app/compatible/get_power_cutoff` with
  `{site_id, device_sn}` instead (`device_sn` from `getLiveBattery()?.sn`).
  `battery-params.js`'s `fetchConfig()` now tries this FIRST, then 18/27 as
  unchanged fallbacks for other hardware generations (`applyLimits()`
  reused as-is, same field names). Read-only — writing would additionally
  need `set_power_cutoff` paired with an MQTT `0067`/`sb_soc_limits`
  command per the community findings, out of scope for now.
  **Bug fixed alongside this**: `config.limitsSource` used to be assigned
  unconditionally after the 18/27 attempts, silently overwriting a
  `"power_cutoff"` label the moment 18/27 returned anything — every
  assignment is now `??=` so the first successful source wins, matching how
  the numeric fields already behaved. Values: `"power_cutoff" | "account" |
  "schedule" | "default"`, now shown as a badge in `BatteryTab.jsx`
  (`.badge.ok` for real account data, `.badge.warn` for guessed values) —
  it was computed before but never displayed.
- **Battery temperature — MQTT only, no REST equivalent**: `server/mqtt.js`'s
  `FIELDS_0405` map gains `aa` → `temperatureC` (signed, no scaling factor,
  whole-degree °C) — confirmed via the community `_A17C1_0405` field map
  (same message type this project already decodes for soc/pv/charge/
  discharge). `decodeValue()`'s 1-byte paths (`0x01`/no-tag) return the raw
  byte UNSIGNED, so a two's-complement correction (`raw > 127 ? raw - 256 :
  raw`) is applied by hand for `signed: true` fields, without touching
  `decodeValue()` itself (would change other fields' semantics). **Not yet
  verified against the live device's actual wire type** for this field —
  capture one with `MQTT_DEBUG=1` before trusting sub-zero readings.
  Threaded through: `battery_snapshots.temperature_c` (new guarded
  `ALTER TABLE` column, alongside `pv1_w`/`pv2_w`), `saveBatterySnapshot`/
  `getLatestBattery()`, `/api/battery/params`'s `live.temperatureC`, a new
  `ParamRow` in `BatteryTab.jsx`'s Status card. **`syncBattery()`'s REST
  sync does a full replace of `latestBattery`** and REST has no temperature
  field — changed to carry the last MQTT-sourced value forward
  (`temperatureC: latestBattery?.temperatureC ?? null`) instead of blanking
  it every 10 s; this is the first MQTT-only-enriched field in the app (MQTT
  and REST previously always described the same field set).
- **Live/Strategy tab charge-discharge inconsistency, fixed (2026-09-16)**:
  `outputW` (raw device field) is the TOTAL inverter AC output — PV
  pass-through + cell discharge combined (per the validated flow model
  below) — NOT battery discharge power alone. `/api/flow` already derived
  the correct `cells = max(0, outputW - pvToHome)` for the Live tab's flow
  diagram, but `/api/battery/params` exposed raw `outputW` directly and
  `BatteryTab.jsx`'s gauge compared `chargeW` vs `outputW` — misreading
  pure PV pass-through (chargeW=0, outputW>0) as "discharging", and
  showing the wrong wattage even when actually discharging (the full
  inverter output, not just the cells' share) — disagreeing with the Live
  tab, which correctly showed idle/the smaller cells figure. Fix: extracted
  `deriveBatteryFlow({pvW, chargeW, outputW})` into `battery-params.js`
  (returns `{pvToBattery, pvToHome, cellsW, gridChargeW}`), used by BOTH
  `/api/flow` (index.js, replacing its inline duplicate) and
  `/api/battery/params` (new `live.cellsW` field) — one shared derivation,
  so the two routes can't drift apart again. `BatteryTab.jsx`'s mode is a
  **dominant-direction** comparison, `chargeW > cellsW ? "charging" :
  cellsW > chargeW ? "discharging" : "idle"` (refined same day — a plain
  `chargeW > 0` check let a small charging blip override a real, larger
  discharge; `chargeW`/`cellsW` can both transiently read a small nonzero
  value from sensor timing noise, matching `FlowDiagram`'s own
  "dominant direction only" rule for the battery↔home arc), and the
  discharging wattage label shows `cellsW`, not `outputW`.
- **Step-up hold never actually fired once `house_priority` became
  continuous, fixed (2026-09-16)**: `tick()`'s step-up branch reset the
  3-minute hold timer (`this.pendingUp`) whenever `targetW`'s EXACT value
  changed (`this.pendingUp?.target !== targetW`) — but `targetW` is
  `demandW`-derived (`dischargeToTarget()`), and real house demand
  fluctuates essentially every 10 s tick, so the timer reset almost every
  tick and could never reach `STEP_UP_HOLD_MS`. Confirmed live: a user
  configured `house_priority`, and `lastWrittenPower` stayed at `0` for
  15+ minutes while `lastDecision.reason` kept reporting `"holding up-step
  (Ns/180s)"` with `N` never exceeding ~40 — the preset silently never
  stepped up AT ALL. This was latent since 2026-09-15 (the original
  `min(max, demand)` night branch had the exact same issue) but only
  became visible once a continuous, always-on discharge strategy depended
  on it working. Fix: the hold now tracks "how long has `targetW` stayed
  ABOVE `cur` continuously" (`if (!this.pendingUp) this.pendingUp = {
  since: now }`), not "how long has it been this exact value" — matching
  the hold's actual documented intent (survive a target wobbling ACROSS
  the `cur` boundary, not one merely changing magnitude while staying
  above it). Verified via a standalone simulation: fluctuating targets
  (320/328/315/370/300/340 W) now correctly accumulate held-time across
  ticks instead of resetting to 0 every time.
- **CRITICAL: stale `lastWrittenPower` after a container restart caused the
  controller to stop writing entirely while the device kept discharging,
  fixed (2026-09-16)**: `lastWrittenPower` is persisted state — the
  controller's *belief* about what preset the device currently holds — but
  it was never reconciled against the device's actual schedule on startup.
  Live incident: production was switched to `battery_priority`, the app
  believed `cur === target === 0` (no write needed), but the real device
  schedule still held a stale higher preset from before the restart and
  kept discharging ~645 W into the house the whole time — invisible to the
  controller because it never re-read truth from the device, only trusted
  its own memory. Emergency mitigation: `POST /api/power-plan/disable`
  (unconditionally restores the original pre-takeover schedule) — verified
  discharge dropped from 645 W to 58 W. Root-cause fix: new
  `reconcileWrittenPower(parsed)` method reads the actual preset off a
  freshly-fetched schedule (`parsed.custom_rate_plan[0].ranges[0].power`)
  and overwrites `this.lastWrittenPower` (+ persists) whenever it disagrees
  with what the app remembered — called from `tick()`'s cold-start
  `readSchedule()` block and from `enable()`'s `readSchedule()`, i.e. every
  point where the app (re-)establishes its view of the device's schedule.
- **Step-up hold lowered from 3 min to 90 s (2026-09-16)**: `STEP_UP_HOLD_MS`
  changed from `3 * 60 * 1000` to `90 * 1000` per explicit user choice
  (weighed against keeping 3 min or going shorter still) — still long
  enough to ride out a single cloudy-minute PV dip without chasing every
  wobble, but roughly halves how long the house draws grid import while a
  legitimate, sustained PV/demand increase is held back.
- **Step-up hold countdown UI (2026-09-16)**: `tick()`'s step-up branch now
  also computes `holdProgress: {heldMs, totalMs}` (null once the hold isn't
  active or the delta is below `WRITE_MIN_DELTA_W`) alongside the existing
  `reason` string, added to `lastDecision` so the frontend doesn't have to
  parse `"holding up-step (Ns/90s)"` text. `StrategyTab.jsx` renders it as
  a `.hold-progress` bar (`width` = `heldMs/totalMs`, recomputed against a
  locally-ticking `nowMs` state so the bar fills smoothly every second
  between the 10 s `/api/power-plan` polls, not just once per poll) plus a
  "Ns" countdown label — shown only while a genuine step-up is pending.
- **Mobile audit: "charging 71 W" wrapping mid-phrase, fixed (2026-09-16)**:
  `.batt-status`'s charging/discharging text was a bare, un-wrapped text
  node inside a flex row that also carries the right-aligned
  `.batt-status-sub` ("usable window ≈ N kWh"). On phone widths, once both
  pieces competed for space, the flex-assigned box for the anonymous text
  item could be narrower than its content, and — because no `white-space`
  was set — the browser wrapped the text at the space inside "71 W",
  splitting the number from its unit onto two lines. Audited every tab at
  375/390px width with a headless Playwright pass (local build, API calls
  proxied to the live production backend for real data) looking for both
  true horizontal overflow and mid-phrase wraps; this was the only genuine
  defect found (the ROI BOM's `.roi-bom-name` ellipsis-truncation is
  intentional, not a bug). Fix: wrapped the status phrase in
  `<span className="batt-status-main">` with `white-space: nowrap`, gave
  `.batt-status-sub` the same, and set `.batt-status { flex-wrap: wrap }`
  so if the two truly can't fit together, the sub-label drops to its own
  line instead of breaking the primary phrase — plus a `max-width: 600px`
  font-size step-down on both for extra headroom. Verified with a forced
  4-digit wattage ("discharging 1245 W") to confirm no code path can still
  split the number from its unit.
- **"Today's Production" looked wrong, root cause: a real ~5h telemetry
  gap silently zeroed instead of being flagged (2026-09-16)**: user reported
  today's PV production figure looked too small. Queried
  `battery_snapshots` directly and found a genuine 5h10min gap in local
  telemetry, 09:05–14:15 — right through peak sun — after which collection
  resumed normally (~4,000 rows/day at 30 s cadence otherwise). Root cause
  wasn't bad arithmetic: `dischargedKwh`/`chargedKwh`/`pvKwh`/`pvToHomeKwh`/
  `pvToBattKwh` for "today" were each computed by a trapezoid loop that
  explicitly skips any pair of readings more than 30 min apart — correct
  in principle (never guess across an outage), but the 5h chunk simply
  contributed nothing, with no signal distinguishing "measured, genuinely
  low" from "measured, but missing a chunk." Compounding it: THREE
  independent copies of this exact loop existed (`server/index.js`'s
  overview route, `server/welcome-ai.js`'s `pvKwhForDay`, and
  `server/db.js`'s `getPvStringKwhForDay`), each free to drift; and a
  SEPARATE bug in the opposite direction — the "Today" tile's flip-side bar
  chart is built from `interp()`'s anchor interpolation, which had **no**
  gap-size check at all, so it silently straight-line-guessed across the
  very same 5h gap instead of dropping it, meaning the headline number and
  its own flip-side chart could disagree about the same outage. Fix:
  extracted the one shared `integrateBatteryEnergy(rows, {maxGapMs})`
  (`server/db.js`) — used by all three former call sites — which keeps the
  "skip gaps > 30 min" policy but now also returns `coveredMs`, letting
  callers report what fraction of the window is real; gave `interp()` and
  the grid `profile` builder in `server/index.js` the same 30-min gap guard
  so bars and headline numbers can no longer disagree about a real outage;
  and added `byPeriod.today.dataCoveragePct` to `/api/stats/overview`,
  surfaced on the Dashboard's "Today" tile as an amber `.src-gap-note`
  ("N% of today covered…") whenever coverage drops below 90% — the low
  number now reads as "incomplete data," not a silent, unexplained low
  reading. Verified `integrateBatteryEnergy` against a synthetic gap
  matching the real one's length: the gap segment contributes zero and
  `coveredMs` correctly reports only the non-gap minutes. The container was
  recreated twice during today's unrelated deploys, rotating away the logs
  from the actual 09:05–14:15 window, so the underlying cause of the
  telemetry stall itself couldn't be root-caused from here.
- **Same-day follow-up: the gap doesn't have to just be flagged — Anker's
  own cloud has it, so recover it (2026-09-16)**: user pointed out the
  Anker app shows a correct "today produced" figure for the exact same
  window our local telemetry lost — the account's cloud isn't affected by
  OUR poller being down, since the device reports to Anker independently.
  Confirmed live: `anker.getEnergyAnalysis({..., deviceType:
  "solar_production", type: "day"})` (site-level `power_service/v1/site/
  energy_analysis`) returns a 20-min PV-production trend that has real,
  substantial values (peaking ~500–700 W) throughout the exact 09:05–14:15
  gap — confirmed via `curl .../api/cloud/energy?...&device_type=
  solar_production`. `device_type=solarbank` (already used elsewhere for
  the battery's own net-power day trend) also works for battery
  charge/discharge. Tried several other device_type guesses
  (`solar`/`pv`/`photovoltaic`/`battery`/`charge`/`discharge`/etc.) — all
  rejected with "-1 Failed to request"; only `solar_production` and
  `solarbank` (and `home_usage`, `grid`, already used) are valid. **Caution
  for next time**: probing 8 device_type guesses in a tight loop tripped
  Anker's rate limit (HTTP 429, ~1 min cooldown) — space out exploratory
  cloud-endpoint calls, don't burst them.
  Fix: new `cloud_pv_history` table + `saveCloudPvTrend`/`getCloudPvDayPower`
  (`server/db.js`) — deliberately a SEPARATE table from `cloud_history`,
  not a synthetic device_sn row in it, because `getBatterySn()` picks "the
  one cloud_history device_sn that isn't the meter," which a fake PV SN
  would break. `integrateBatteryEnergy` now accepts optional
  `windowStartMs`/`windowEndMs` and returns `gaps: [{startMs, endMs}]`
  (also catching LEADING gaps — down before the window even started — and
  TRAILING gaps — still down right now — not just gaps between two known
  readings). `syncCloudHistory()` (index.js) syncs `solar_production`
  today+yesterday alongside the existing `solarbank` sync. The overview
  route now backfills `pvKwh`/`dischargedKwh`/`chargedKwh` — standalone
  totals, safe to recover — from the cloud for exactly the gap windows via
  `sumCloudEnergyInGaps`. Deliberately did NOT backfill `pvToHomeKwh`/
  `pvToBattKwh` (the PV home/battery split): the cloud only reports totals,
  not that split, so there's nothing correct to backfill it with — and
  `todayCellsKwh` (= discharge − pvToHome, the "From battery" €-savings
  row) is computed from `battEnergy.dischargedKwh` (LOCAL-ONLY, pre-backfill)
  specifically, not the backfilled `dischargedKwh` — mixing a backfilled
  discharge total with a non-backfilled PV-passthrough figure would have
  inflated that row's savings estimate for any gap window. `dataCoveragePct`
  now reflects post-backfill coverage, so the Dashboard's amber note only
  fires when even the cloud couldn't cover a gap (account/cloud also
  unreachable), not for an ordinary recovered outage. Verified the gap
  detection (leading/internal/trailing) and backfill math against a
  synthetic day matching the real gap's shape and length before shipping.
- **Multi-day battery/PV cloud catch-up (2026-09-16)**: the backfill above
  only ever fetched today+yesterday (`syncCloudHistory`'s existing
  2-day loop) — fine for a restart or a few-hours outage (recovers on the
  next 15-min sync or the next request), but a server down for SEVERAL
  consecutive days would only ever recover the most recent day; older
  missed days would silently stay uncovered forever, since nothing ever
  goes back for them (same class of gap as the main fix, just longer
  timescale). The grid meter already had a proper 30-day catch-up scanner
  (`catchUpCloudHistory`, `getStoredPeriodStarts` to find what's missing);
  added the same pattern for battery+PV (`catchUpBatteryPvHistory`,
  `getStoredPvPeriodStarts`). Runs as its OWN startup gate
  (`battPvSyncStarter`), separate from the meter's `syncStarter` — it needs
  `latestBattery.sn`/`siteId`, which populate on the battery's own
  REST/MQTT sync timeline, not the meter poller's, so gating it on the same
  condition as the grid catch-up would risk running before battery info is
  ready. Throttled identically (6 s between calls, one battery + one PV
  call per missing day) to respect the same rate limit that a burst of
  manual `device_type` probing tripped earlier this session (see the entry
  above) — up to ~62 calls (~6 min) on a first-ever run with zero stored
  history, far fewer on a normal restart since most days are already
  cached.
- **`POWER_PLAN_DISABLE` env var — hard dual-control guard (2026-09-16)**:
  dev (this Mac) and production (192.168.1.10) can both run against the
  same real meter/Anker account/battery at once; only one should ever hold
  the battery schedule (`enabled: true`). "Just don't call `/enable` on
  dev" isn't a real guarantee — a copied state file, a stray curl, a future
  script could still flip it. `POWER_PLAN_DISABLE=true` (set in this repo's
  local `.env`, NOT in production's) forces `PowerPlanController.enabled`
  to `false` at construction regardless of persisted state, and makes
  `enable()` throw outright rather than ever writing to the device — a
  structural guarantee, not a discipline one. Documented in `.env.example`.
- **CRITICAL: `POWER_PLAN_DISABLE` (and `GRID_TARGET_W`/`DISCHARGE_TOLERANCE_PCT`)
  silently never read the real .env value — ES module import hoisting, not a
  dotenv bug (2026-09-16)**: testing `POWER_PLAN_DISABLE=true` locally, the
  dev server booted with the power plan `enabled: true` anyway — caught and
  disabled within its 90 s step-up hold, before any real write happened
  (confirmed on production: `lastWriteAt` unchanged, no drift). Root cause:
  `index.js` called `dotenv.config()` as a plain statement in its own body,
  but ALL of a module's `import` declarations — regardless of where they're
  written lexically — are resolved and their target modules FULLY EVALUATED
  before that module's own body runs. `power-plan.js` (imported by
  `index.js`) reads `process.env.GRID_TARGET_W` /
  `DISCHARGE_TOLERANCE_PCT` / `POWER_PLAN_DISABLE` in `const` statements at
  its OWN top level — which therefore always evaluated BEFORE
  `dotenv.config()` had populated `process.env`, silently locking those
  three to their hardcoded defaults (100 / 4 / false) no matter what `.env`
  said. Never previously observed because `GRID_TARGET_W`/
  `DISCHARGE_TOLERANCE_PCT` had never actually been overridden away from
  their defaults in practice — `POWER_PLAN_DISABLE` was the first case
  where the wrong-fallback behavior was actually exercised. A parallel
  audit (forked agent) confirmed the same pattern in `db.js`'s `DB_PATH`
  (harmless in practice: never .env-overridden either) and found no other
  instances. Fix: moved the `dotenv.config()` call into its own module,
  `server/env.js`, and made `import "./env.js"` the FIRST import in
  `index.js` — sibling imports within one file evaluate in the order
  they're written, so `env.js` (and its `dotenv.config()` call) now
  genuinely finishes before `power-plan.js`/`db.js`/anything else in the
  import graph is evaluated. Verified locally: `POWER_PLAN_DISABLE=true`
  now correctly keeps the plan disabled on boot AND makes
  `POST /api/power-plan/enable` reject outright with a clear error.
- **Dashboard "day" tile flip-side bars: PV missing on past days, not
  hourly, week tile showing the wrong week (2026-09-16)**: three related
  Dashboard bar-chart bugs found while verifying the above. (1)
  `/api/stats/period`'s `dayGrid()` (past-day navigation) hardcoded
  `pv: 0` for every bar — never actually computed, so yesterday/older days
  never showed a PV segment even though the tile's own PV total was
  correct. Cloud data only has PV production PER-BUCKET (not the
  home/battery split), so fixed by shaping the correct daily to-home total
  (`pv_daily` rollup) proportionally across the day using
  `cloud_pv_history`'s production curve as the timing shape — same
  "total is real, split is estimated" tradeoff as the telemetry-gap
  backfill above, same reasoning for why. (2) Past-day bars were raw
  20-minute cloud buckets (~72/day) while "Today" used hourly (24) —
  inconsistent density, chart visibly got denser navigating back a single
  day. New shared `hourlyKwhFromRows()` buckets both the same way. (3)
  "Today"'s bars used to only create a slot for hours that had `profile`
  data, so the x-axis silently grew/shrank through the day instead of
  showing a stable 24-hour day with the unfilled part visibly blank — now
  always 24 slots, `null` (a real gap, not a measured zero) for any hour
  later than the current one, so the chart visibly fills in as the day
  progresses. (4) Unrelated but found alongside: `byPeriod.week` (current
  week) and `/api/stats/period?type=week` (past-week navigation) both
  computed a ROLLING 7-day window ending "today" — comment literally called
  it that — not the actual Monday–Sunday calendar week the tile's "This
  week" label implies (This month/This year are already calendar-aligned).
  New `mondayOf()` helper fixes both call sites; verified locally against
  live data (Wed 2026-09-16 → week correctly spans Mon 09-14–Sun 09-20,
  last week's label `09-07 – 09-13`).

## Battery realtime via MQTT (2026-09-10)

- Same channel as the Anker app: `POST app/devicemanage/get_user_mqtt_info`
  returns endpoint + client certs; `mqtts://<endpoint>:8883` with
  ca/cert/key, clientId `{thing_name}_{5 random digits}`, clean session.
- Topics: subscribe `dt/{app_name}/{pn}/{sn}/`, publish commands to
  `cmd/{app_name}/{pn}/{sn}/req` (pn=A17C3). MQTT payload is a JSON envelope
  (`head` + `payload`); the inner `data` is base64 of the binary message.
- Binary message: `FF 09` + LE length (incl. checksum) + pattern
  (`03 00 0f` send / `03 01 0f` recv) + 2-byte msgtype + optional increment
  byte (absent when byte 9 is a field name a0–a9) + TLV fields (1-byte name,
  1-2-byte LE length incl. type byte, type tag < 0x10: 00 str, 01 ui, 02 sile,
  03 var, 04 bin, 05 sfle) + XOR checksum (xor of all bytes incl. itself = 0).
- Telemetry `0405` only streams after publishing the realtime trigger `0057`
  (fields a1=22, a2=on, a3=timeout LE32, fe=unix ts LE32); re-sent every
  4 min (max timeout 600 s). Field map = community `_A17C1_0405`: soc `ad`,
  discharge `b7`×0.01, charge `b0`×0.01, PV `ab`×0.1.
- `AnkerMqtt.start()` never rejects; reconnect doubles backoff to 5 min and
  re-fetches mqtt info (fresh certs). Failures can never crash the server.
- Stall handling (2026-09-11): a connected-but-silent session is detected by a
  watchdog (`lastDataAt`/`connectedAt` older than 120 s → `client.end(true)` →
  reconnect). Backoff resets only when telemetry ARRIVES, not on connect —
  otherwise a broker that accepts but routes nothing churns every 2 min.
  `syncBattery()` gates REST on `batteryMqtt.isFresh()` (not `.connected`), so
  a stalled MQTT session falls back to 30 s REST automatically. `MQTT_DEBUG=1`
  logs every inbound message/parse failure. Seen 2026-09-11: broker accepted
  connack/suback(QoS 1)/puback but routed ZERO messages for hours (trigger
  format verified identical to community `mqtt.py` publish) — an Anker-side
  condition; REST fallback kept data fresh throughout.

## Battery: Solarbank 2 E1600 Plus (epic #25, done 2026-09-10)

- The battery (A17C3) created a **site** in the account — site-scoped
  endpoints (`get_scen_info`, v1 `energy_analysis`) now work.
- Live: `get_scen_info` → `solarbank_info.solarbank_list[0]`:
  `battery_power` = SOC %, `output_power` = discharge W, `bat_charge_power` =
  charge W, `photovoltaic_power` = PV W. Polled every 5 min into
  `battery_snapshots`; `/api/battery/live` (memory + DB fallback, camelCase).
- History: v1 `site/energy_analysis` with `device_type: "solarbank"` works
  (day: `{power:[{time:"HH:MM", value}]}` — note HH:MM, not HH:MM:SS); the
  **v2 device endpoint rejects solarbank**. Synced into `cloud_history`
  under the battery SN, period_type "day".
- Chart: `batt` series in `/api/timeseries` (signed: discharge +, charge −),
  cloud anchors as fallback where live 5-min snapshots are missing.
- Dashboard/Live tiles: SOC gauge bar + discharge/charge/PV status; today's
  discharged/charged kWh = trapezoid over `battery_snapshots` (gaps > 30 min
  skipped).

## Production / Docker (epic #19, done 2026-09-10)

- `Dockerfile` multi-stage: web build → `node:22-alpine` runtime, prod deps,
  non-root `node` user, `DB_PATH` env (default `/data/data.db`).
- `docker-compose.yml`: port 3001, named volume `h0me-p0wer-data` for SQLite,
  `env_file: .env` (untracked, chmod 600 on the server), `TZ=Europe/Berlin`,
  `restart: unless-stopped`, healthcheck on `/api/live`.
- GitHub Actions: `ci.yml` only (deps, vite build, node --check, offline
  smoke test on :3100) — **no image publish step** (2026-09-17, user
  request: `publish.yml`/GHCR removed entirely from the pipeline, along
  with the previously-published packages under
  `ghcr.io/lucianhanga/h0me-p0wer`). Production builds locally from source
  instead (`docker-compose.yml`'s `build: .`, no `image:` line).
- Secrets never enter git or the image: server-local `.env` only.
- **Meter allows ONE Modbus TCP connection** — no parallel instances. For
  dev+prod coexistence: `MODBUS_TRANSIENT=true` + `POLL_INTERVAL_MS=20000`
  (connect-read-disconnect per cycle instead of a permanent connection).
- Deployment/update flow documented in README "Deploy (Docker, production)"
  — `git pull --ff-only && docker compose up -d --build`.

## FlipTile — generic flippable tile (2026-09-13)

- `web/src/components/FlipTile.jsx`: click/tap/Enter/Space flips the tile 180°
  (CSS 3D, both faces in one grid cell so height comes from the front). The
  BACK face is an empty same-size card for now — per-tile back content is a
  planned iteration.
- Wrapped around: Dashboard source cards, Live `.cards` + `.phase-card`s,
  all Welcome cards. Fronts keep their existing markup/classes.
- Interactive children must `stopPropagation()` on click or they also flip
  (done for the Welcome ↻ refresh button).
- **Drag guard**: FlipTile ignores "clicks" that moved >10px since pointer-down
  — required for swipe tab navigation (below) not to flip tiles mid-swipe.
- **Swipe left/right switches tabs** (`App.jsx`, touchstart/touchend on
  document, 60px threshold, horizontal must dominate vertical 1.5×). Gestures
  starting on `.chart-box, button, a, select, input` are IGNORED so the
  graph's drag-to-pan and buttons keep working. Verified via CDP touch events.

## ROI tab (2026-09-15)

- 5th tab "ROI" (`web/src/roi/RoiTab.jsx`, hash `#roi`): investment payback
  for the balcony-solar setup. `GET /api/roi` (`server/roi.js`,
  `registerRoiRoute`) is **DB-only** — no cloud calls.
- **BOM with snapshotted prices**: `server/roi-bom.json` (committed,
  user-editable) — `{asin, name, desc?, qty, unitPriceEur, estimated?, url,
  priceSnapshotDate}` (`desc` is shown in the PDF only). The ROI math must use the PRICES PAID, never live
  prices, so each row carries its snapshot date; `estimated: true` rows are
  guesses (Amazon blocks price scraping) the user should correct by hand.
  The UI flags them with "~".
- **Savings model (measured/actual)**: per finished day (today excluded),
  `saved = (pv_daily.to_home + cells discharge) × TARIFF_EUR_PER_KWH`.
  Cells discharge = battery cloud day-trend positive integral (20-min power
  × 20/60/1000) — per the dashboard channel audit the trend is ALREADY
  cells-only, so it never overlaps the PV channel (do NOT subtract
  pvToHome here). Display-only: `measuredAvgDailySavingsEur`, `measuredDays`,
  `savingsSoFarEur`, `series` — the ACTUAL comparison, NOT the ROI basis.
- **Baseline ("set in stone", 2026-09-15)**: ALL forward-looking numbers
  (payback, projections, forecast) come from a persisted baseline in
  `server/roi-baseline.js`, kv key `roi_baseline`. Computed ONCE on first
  `/api/roi` call (`getBaseline()` initializes when missing) and recomputed
  ONLY via `POST /api/roi/baseline/refresh` (the tab's ↻ button, confirm()
  first) — never on a schedule, never day-to-day. `computeBaseline()` asks
  the AI (same client/config as welcome: `parseWelcomeConfig` + `fetchJson`,
  json_schema → json_schema → json_object, 60 s) for a CONSERVATIVE
  `{annualPvKwh, selfConsumptionRatio, annualSavingsEur, monthlyDistribution,
  reasoning}` fed with PV config + PVGIS climatology + tariff + measured
  avg daily import + the noisy measured savings (weak signal only).
  Validation: ratio clamped 0.3–0.95, `annualPvKwh` capped at the PVGIS
  yearly figure, distribution normalized to sum exactly 1, and
  `annualSavingsEur` is ALWAYS re-derived (`annualPvKwh × ratio × tariff`)
  so the numbers can't disagree. Fallback when the AI/key/PVGIS is down:
  PVGIS yearly kWh, ratio 0.75, PVGIS monthly shape → `source:
  "pvgis-fallback"` vs `"ai"` (hardcoded Munich climatology if even
  HOME_ADDRESS is missing).
- `installDate` = earliest day with savings data (first `pv_daily` row or
  first battery day-trend), fallback 2026-09-07 (meter link date).
  **Forecast** (`forecastSeries`): cumulative €/day from installDate until
  the invested sum is crossed + ~6 months margin (hard cap 25 y); each day's
  increment = `(annualSavingsEur/365) × monthlyDistribution[month] × 12`
  (month's share vs. an average month → seasonally shaped; a full year sums
  to the annual figure up to the ≤1% day-count wobble). `paybackDate`/
  `daysToPayback` = where the FORECAST crosses invested; `projections[]`
  1/2/3/5/10/15 y = `annualSavingsEur × years`; constant tariff, no
  degradation.
- Amortization chart: measured cumulative (solid green) + a trend-adjusted
  "possible outcome" (dotted green, same color — see the rolling-forecast
  entry below) vs. invested markLine, break-even markPoint where the
  OUTLOOK crosses invested. Legend for both lines. Styles: `.roi-*` at the
  end of styles.css.
- **Rolling forecast / "possible outcome" + Performance Ratio tracking
  (2026-09-16, user request — researched industry practice first, see
  below)**: previously the chart drew TWO fully-separate lines from
  installDate — measured (solid green) and the flat baseline forecast
  (dashed BLUE) — running in parallel for the whole horizon, including the
  already-measured period (redundant overlap) and never reacting to
  whether the system was actually over- or under-performing the baseline.
  Researched best practice first (forked WebSearch agent): confirmed (1)
  PVGIS remains the right source for this scale/region (validated for
  Europe, already applies the standard 14% system-loss default — this
  codebase's existing baseline code already does this correctly); (2) the
  standard PV-monitoring metric for actual-vs-expected output is
  "Performance Ratio" (%), used as-is here as `performanceRatioPct`; (3)
  the standard dashboard convention for actual-transitioning-to-forecast is
  ONE series that changes line style (solid → dashed/dotted) at "now" —
  NOT two differently-colored series, which risks reading a forecast as
  fact; (4) trend-adjusting a forward projection by scaling the baseline's
  remaining increments by the actual/expected ratio observed so far is a
  legitimate, standard technique ("rolling forecast" in FP&A terms) — blend
  the trend into the baseline's seasonal SHAPE, don't replace the shape or
  discard the baseline; (5) explicit pitfalls to avoid: don't over-fit a
  short/noisy window (this codebase already treats short measured windows
  as "weak signal only" for the baseline itself — the new prompt below
  carries the same caution), don't imply false precision, P50/P90
  probabilistic forecasting is commercial-grade overkill at this scale
  (skipped).
  Implementation (`server/roi.js`): new `buildOutlook(installDate,
  baseline, measured, totalInvestedEur)` — walks the SAME baseline seasonal
  shape day-by-day through yesterday to get `baselineSoFarEur` (what the
  fixed baseline alone predicted for the measured period), divides
  `measured.savingsSoFarEur` by it for `performanceRatio`, then continues
  FROM THE LAST MEASURED POINT (not from 0 — this is what makes the chart
  line continuous rather than two overlapping series) using
  `dailyIncrement × performanceRatio` for the rest of the horizon, yielding
  `outlookSeries`/`outlookPaybackDate`/`daysToOutlookPayback`. The FIXED
  baseline object itself is untouched (still "must not drift," per
  roi-baseline.js) — outlook is a separate DERIVED quantity layered on top,
  recomputed fresh on every `/api/roi` call (cheap, pure arithmetic, no AI).
  A new `outlookNote` (ONE-TWO sentence AI interpretation of the tracking
  numbers, same "AI narrates given numbers, never invents them" pattern as
  `welcome-ai.js`/`roi-baseline.js`'s `reasoning`) is cached in kv store
  `roi_outlook_note`, keyed by the measured window's last date — so it's
  naturally recomputed once per day (when "yesterday" advances) rather than
  on every 5-min poll; falls back to a deterministic template sentence
  when AI is unconfigured or fails. Verified live: with only a 3-day
  measured window, the AI correctly self-caveated ("This is an early 3-day
  read... too soon to call a trend") per the prompt's explicit small-sample
  rule — matches the research's stated pitfall to avoid.
  Frontend (`RoiTab.jsx`): the chart's second series was renamed "Possible
  outcome" and changed from blue dashed to the SAME green as "Saved
  (measured)" with `lineStyle.type: "dotted"` — matching the researched
  solid→dotted convention. New "Tracking" tile shows `performanceRatioPct`
  (green ≥100%, red <100%). "Payback" tile's headline figure switched from
  the flat baseline-only date to `outlookPaybackDate`; the original
  baseline-plan date stays visible as a small sub-line, but only when it
  differs from the outlook (avoids showing the same date twice for a
  brand-new system with no measured drift yet).
- **Product images + BOM PDF (2026-09-15)**: cached pictures in
  `server/roi-images/<ASIN>.jpg` (committed, ≤400px JPEG via `sips`) served
  by `GET /api/roi/image/:asin` (immutable cache; 404 = 1×1 GIF so `<img>`
  degrades silently). Amazon robot-walls curl (even `/gp/product`, `/-/en/`,
  .com variants) — **headless Chrome `--dump-dom` passes the check**; the
  landing image is the first `"hiRes":"…m.media-amazon.com/images/I/…"` in
  the DOM. `GET /api/roi/bom.pdf` renders a printable A4 BOM with
  `server/roi-pdf.js`, a hand-rolled NO-DEPENDENCY PDF writer (PDF 1.4,
  WinAnsi Helvetica core fonts, JPEGs embedded natively as DCTDecode
  XObjects, real xref table) — do not add a pdf npm package. The BOM card is
  one compact line per item (28px thumb + ellipsized name + right-aligned
  numbers) with a "Download PDF" button in the card header.

## Home-line chart smoothing, effective discharge floor, outage copy (2026-09-17)

- **"Home Power Usage" chart momentary dip-then-bump when a strategy change
  hits — diagnosed, then smoothed**: user reported a brief anomaly right
  when switching to House Priority — the white "Home" line dipped sharply
  then bumped above baseline before settling, looking like consumption
  itself had changed. Traced with raw `/api/timeseries` data for the exact
  window: `home` is a FRONTEND-derived value, `homeOf(r) = grid +
  max(battOut, 0)` (`web/src/graph/GraphTab.jsx`) — it SUMS two
  independently-polled feeds with different cadences/latency: the local
  grid meter (~5 s, Modbus) and the battery's own reported output, which
  can lag the real physical power flow by up to ~1 min (device + Anker
  cloud relay — same lag `STEP_UP_HOLD_MS` in `power-plan.js` already
  documents and budgets for). When the preset changed and the battery
  started discharging, the grid meter registered the reduced import
  almost immediately while the battery's OWN telemetry for that same
  15–30 s bucket still read close to its pre-change value — summing an
  "already changed" number with a "not yet reported" number produced a
  real but MISLEADING low reading, not an actual consumption drop
  (confirmed: home read ~577 W → 267 W → 780 W → back to ~568 W within
  under 3 minutes, i.e. essentially unchanged start-to-end). Fix: a light
  1-2-1 weighted moving average (`smoothHome()`), applied ONLY to the
  `home` series' rendered values — NOT to raw `grid`/`gridMin`/`gridMax`
  (would blur genuinely fast grid transients, defeating the Grid-range
  envelope's whole purpose) and not to the single-source battery/PV series
  (`pvHome`/`battCells`/etc. — no cross-feed lag to smooth there, only
  `home` sums two feeds). Verified against the actual diagnosed window:
  roughly halves the dip/bump's deviation from baseline at fine (15 s)
  bucket resolution; the effect is stronger still at the coarser buckets
  (~2 min) a 24 h-view chart actually renders at.
- **Effective discharge floor (account floor + safety margin) wasn't shown
  on the battery gauge**: user noticed the battery stops discharging
  around 14%, not the 10% floor shown on the gauge, and asked where the
  extra 4% comes from. Answer: `dischargeToTarget()` (`power-plan.js`)
  pads the account's configured floor by `DISCHARGE_TOLERANCE_PCT` (env
  var, default 4) as a safety margin — that padded value was previously
  only visible in server-side comments/logic, never surfaced in the UI.
  Fix: `StrategyTab.jsx` now passes `dischargeTolerancePct` (from its
  existing `/api/power-plan` poll) down to `<BatteryTab>` as a prop;
  `BatteryTab.jsx` computes `effectiveFloorPct = minPct +
  dischargeTolerancePct` and renders it as a SECOND, amber-colored tick +
  label ("floor 14%") next to the existing purple "min 10%" tick — on its
  own label row (`.batt-tick-label-floor`, offset one line down) since the
  two ticks sit only 4 percentage points apart and would otherwise
  horizontally collide, especially on phone widths (see the earlier
  mobile-text-overflow audit this session).
- **Outage callout rewritten**: dropped the device-model name
  ("Solarbank 2 Plus"), the Power Dock accessory caveat, and the
  "check the Anker app" hedge (user: "don't mention... and ...") — now
  states only WHEN to prefer Battery priority (frequent grid outages) and
  HOW it behaves differently (keeps the battery topped up instead of
  continuously drawing it toward its floor), in `.callout-warn` on the
  Strategy tab.
- **Strategy help modal (2026-09-17, user request)**: a `?` button next to
  the "Distribution strategy" heading opens `StrategyHelp` (inline
  component in `StrategyTab.jsx`), reusing the Ask feature's modal chrome
  (`.ask-backdrop`/`.ask-panel`/`.ask-close` — generic despite the name,
  not duplicated). Covers both strategies (description + a concrete usage
  scenario each) AND the Auto/Manual discharge trigger — deliberately
  included even though only asked about strategies, since "Manual silently
  overrides whichever strategy is selected" was the EXACT thing that
  confused a user earlier this same session; the help text ends with "if
  the battery isn't behaving like your selected strategy, check here
  first" pointing straight at that failure mode.
- **Month tile bars: always emit the full month (2026-09-17, same
  reasoning as the earlier today/week/day-tile padding fix)**:
  `byPeriod.month.bars` used to `.filter((r) => r.label <= todayDs)`,
  dropping future days entirely rather than showing them as empty — so
  the month tile's flip-side chart's x-axis grew day by day through the
  month instead of showing a stable full-month axis with the unfilled
  remainder visibly blank. Now built as `Array.from({length:
  daysInCurMonth}, ...)` — every day 1..last-day-of-month gets a bar;
  days after `todayDs` get `{grid: null, batt: null, pv: null}` (a real
  gap, not a measured zero), days up to and including today use their
  real (possibly 0) values. Only the CURRENT month (`/api/stats/overview`)
  needed this — past months navigated via `/api/stats/period?type=month`
  are always already-complete, so every day in them is real by
  construction; no padding needed there. Verified via the API response
  directly (30 days for September, real values through the 17th, `null`
  from the 18th on) — the rendering itself needed no frontend change since
  `BackBars.jsx` already treats `null` as a gap, the same behavior already
  verified for the Today tile's hourly padding.

## House-demand consistency, one savings calc, Welcome strategy-awareness (2026-09-17)

- **CRITICAL: "house W" swung 600→1000→200→600 across two strategy
  switches — two different formulas for the same quantity, neither
  despiked**: user report. Traced to two separate bugs: (1) `power-plan.js`
  ALWAYS read the battery's own cloud-reported `homeLoadW`
  (`scene.home_load_power`, from `anker-cloud.js`'s `getBatteryInfo()`),
  while `/api/flow` preferred `grid (fast local meter) + battery.outputW`
  whenever the meter was available — two independently-computed formulas
  for the exact same physical quantity, occasionally disagreeing (this is
  also why the Live tab's flow diagram could show a too-low "Home" box —
  screenshot showed Home=Grid=213W with PV entirely charging, i.e. the
  `grid+outputW` path, still susceptible to the second bug below). (2)
  neither was despiked: Anker's own cloud telemetry can report a
  transient, wrong-looking value for a poll or two right after a
  preset/strategy change (the device is mid-transition — same class of lag
  as the Home Power Usage chart artifact earlier this session, but here
  feeding the power-plan CONTROLLER's target computation directly, not
  just a display). Fix: one function, `refreshHomeConsumption()`
  (`index.js`), computed once per 10s tick and used by BOTH `/api/flow`'s
  `home.consumption` and the value passed into `powerPlan.tick()` —
  prefers grid+outputW (fast local meter case), falls back to homeLoadW
  only when grid itself came FROM the battery (cloud-live, where combining
  two battery-derived numbers would double up on the same lag source), and
  despikes the result with a median-of-3 (rejects an isolated bad reading
  without lagging behind a genuine, sustained demand change the way
  averaging would).
- **One canonical savings calculation, production-based, used everywhere
  (2026-09-17, user request)**: user noticed the Dashboard's "saved €"
  (previously `pvToHomeKwh + cellsKwh` × tariff — energy that's ALREADY
  reached the house) understated real value on a day that mostly charged
  the battery for later. Since this system enforces zero export and the
  baseload always exceeds PV output, every produced kWh avoids a grid
  import SOMEWHERE — today or after a battery round-trip — so "produced"
  is the correct basis, not "already consumed." New `server/savings.js`
  exports ONE function, `savedEur(producedKwh, tariffEurPerKwh)`, imported
  by `index.js` (Dashboard's `byPeriod.*`/`/api/stats/period`),
  `roi.js` (`measuredSavings()` — per-day, using `pv_daily.produced`,
  previously `to_home + cells`), `roi-baseline.js` (wraps its own
  ratio-derived kWh — the ratio itself is a deliberate, documented
  exception for a structural reason, not a different formula), and
  `welcome.js` (overrides the AI's own `endOfDay.estimatedSavingsEur`/
  `week.estimateEur` post-call — same "AI narrates, server computes"
  pattern already used for `reasoning` fields elsewhere). Verified live:
  Dashboard's `today.savedEur` and Welcome's `endOfDay.estimatedSavingsEur`
  now produce the IDENTICAL number (0.49) for the same day — previously
  Dashboard would have shown a different, lower figure. Per-row € labels
  on the Dashboard's "PV direct"/"From battery" lines were dropped (they
  no longer sum to the new total) — those rows show kWh only now, matching
  how "To battery" already did.
- **Welcome AI now reflects the active power-plan strategy (2026-09-17,
  user request)**: previously the briefing narrated live numbers with no
  awareness of house_priority vs. battery_priority vs. a Manual override —
  it could describe the battery "topping up the house tonight" even when
  battery_priority means it never will. `buildContext()` now includes a
  `strategy` object with a pre-resolved `effectiveBehavior` string (NOT
  left for the model to work out — Manual silently overriding the selected
  strategy is exactly the logic already duplicated once for
  StrategyHelp's modal; a third independent reimplementation inside a
  prompt would be a third place to get it wrong). Verified live: with the
  power plan disabled, the AI correctly wrote "The power plan is off, so
  any later supply to the house depends on the device's own static
  schedule rather than the app's strategy" in `endOfDay.note`, and applied
  the same awareness to `week.upcoming` unprompted for that specific field
  — the general instruction ("ground statusQuo/endOfDay/week in
  effectiveBehavior") was enough.
- **"Right now" refreshes on its own lazy 30-min cadence (2026-09-17, user
  request, refined mid-request from "add a 30-min background timer" to
  "reuse the same on-demand pattern the rest of the app already uses")**:
  the main briefing only refreshes every 2h (fixed slots) — too slow for a
  card meant to read as "this exact moment," but running the WHOLE
  pipeline (geocode/weather/PVGIS/full schema) more often would be
  wasteful for fields that don't need it. New dedicated, SMALL AI call
  (`callStatusQuoAI`/`STATUS_QUO_SCHEMA`, `welcome-ai.js`) — just live
  battery + strategy numbers in, one sentence out — triggered lazily by
  `GET /api/welcome` finding `today.statusQuoUpdatedAt` more than 30 min
  old (`refreshStatusQuoIfStale`, `welcome.js`), same "never block the
  client, refresh in the background" philosophy as the main refresh, just
  a shorter TTL and a much smaller payload. Only fires when the MAIN
  payload is otherwise fresh (a full refresh already updates statusQuo, so
  triggering both at once would be two concurrent AI calls for the same
  field). `today.statusQuoUpdatedAt` is a real, separate timestamp from
  the tab's overall `generatedAt` — shown on the "Right now" card itself
  ("refreshed HH:MM").
- **Battery gauge: near-full gets its own color (2026-09-17, user
  request)**: `lvlClass` gains a 4th tier, `lvl-full` (blue gradient) for
  soc > 90%, distinct from "just healthy" (`lvl-high`, green, > 50%) — a
  topped-up battery now reads at a glance instead of looking the same as
  "healthy but not full."

## battery_priority charge/hold hysteresis (2026-09-17)

- **User observation: a small, continuous few-watt jojo at the top of
  charge — SOC bouncing 94%↔95% — while `battery_priority` was active in
  production**. Confirmed live against `/api/power-plan`: strategy
  `battery_priority`, `soc: 95`, `chargeCeilingPct: 95`,
  `atChargeCeiling: true`, correctly in passthrough (`targetW: 160` ≈ the
  live `pvW: 166`, rounded down to `step`). The few watts themselves are
  the Solarbank unit's OWN standby/BMS/wifi housekeeping draw — continuous,
  not something this app writes a preset for or can prevent, and normal for
  this hardware class; **that part is intended**. What was NOT intended:
  `computeBatteryPriority()` used a bare `soc < chargeCeilingPct` threshold
  with no hysteresis, so the instant that standby draw nudged SOC down by
  the 1 point the device reports in, the controller snapped straight back
  into `target=0` — withholding ALL PV from the house and pulling 100% of
  demand from the grid — purely to claw back that 1 point, then flipped
  straight back to passthrough the moment SOC touched the ceiling again.
  At a typical few-hundred-watt house load this toggled the "does the
  house get any PV right now" answer every few minutes, for a fluctuation
  that isn't otherwise meaningful. Fix: `computeBatteryPriority()` now
  latches into a hold state (`this.holdingAtCeiling`) the moment
  `soc >= chargeCeilingPct`, and only leaves it (resumes charging) once SOC
  has dropped `CHARGE_RESUME_HYSTERESIS_PCT` (env var, default 3) points
  below the ceiling — deployment-time constant, same category as
  `GRID_TARGET_W`/`DISCHARGE_TOLERANCE_PCT`, not user-adjustable in the UI.
  `holdingAtCeiling` is also surfaced in `lastDecision` for visibility,
  alongside the existing (now slightly narrower-scoped) `atChargeCeiling`
  informational field. Verified with a standalone simulation feeding the
  real production SOC sequence (95, 94, 95, 94, 93, 92, …) through
  `computeBatteryPriority()` directly: target now holds steady at the
  passthrough value (160 W) through the entire 95→93 wobble and only drops
  to 0 (resumes charging) at SOC 92, exactly 3 points below the ceiling as
  designed — the visible on/off toggling is gone. `house_priority` is
  unaffected — it has no charge/hold switch at all; PV surplus beyond its
  served target charges the battery automatically at the device level,
  with no binary threshold in this controller's own logic to add
  hysteresis to.

## battery_priority: hold phase must USE the full battery, not just pass through PV (2026-09-17, same-day correction)

- **User caught this deployed within hours of the hysteresis fix above**:
  "the calculation how much to put in house when the battery is full...
  should put as much as you can but leave still 100w from the grid. I
  observed that the power is limited to a very small amount from the PVs."
  Confirmed live against production: `soc: 95` (at the ceiling,
  `holdingAtCeiling: true`), `pvW: 321`, `demandW: 774`, but
  `targetW: 320` — the hold phase was still calling `passthroughOnly()`,
  which caps the served amount at raw current PV, leaving 454 W (774-320)
  to come from the grid instead of the intended ~`GRID_TARGET_W` (100 W).
  A full battery sitting idle while the house pulls most of its demand
  from grid defeats the entire point of having charged it — this
  contradicts the ORIGINAL design intent (serve as much as possible, only
  ~100 W held back for grid) even though it matched what had been
  separately confirmed earlier in the strategy's design ("the battery is
  NEVER asked to discharge under this strategy") — that earlier
  confirmation is now understood to describe the CHARGING phase only, not
  the hold phase once full.
- Fix: `computeBatteryPriority()`'s hold branch now calls
  `dischargeToTarget()` (the same house_priority formula — serve
  `demandW - GRID_TARGET_W` from PV+battery together) instead of
  `passthroughOnly()`. So battery_priority now reads as: charge hard
  (target=0, PV entirely withheld) until the ceiling, then behave exactly
  like house_priority until SOC has drained `CHARGE_RESUME_HYSTERESIS_PCT`
  points below the ceiling, then charge hard again — that constant now
  doubles as "how far a full battery is allowed to discharge before
  recharging resumes," not just a tiny standby-draw buffer. Verified:
  simulating the exact production reading
  (`soc:95, pvW:321, demandW:774`) through the fixed
  `computeBatteryPriority()` now returns `670` (674 = demand-100, rounded
  down to the 10 W step) instead of the old `320`; re-ran the original
  94↔95 hysteresis sequence too — the resume-charging latch still fires
  correctly at SOC 92, unaffected by this change.

## battery_priority: PV-only at ceiling, don't touch the battery (2026-09-17, second same-day correction)

- **The `dischargeToTarget()` fix directly above was itself wrong** — caught
  within the same conversation, before it had even been deployed to
  production long enough to matter. User's exact words: "the battery is
  full and it stopped loading it — now I want to dump all the produced
  power into the house — also don't touch the battery anymore, it should
  only [use] the power from the PVs — also it should observe that it takes
  about 100w from the grid." `dischargeToTarget()` draws from the battery
  to fill `demandW - GRID_TARGET_W` whenever PV alone falls short — that IS
  "touching the battery," directly contradicting the requirement. The
  correct formula sits between the two prior attempts: use as much PV as
  is useful (never artificially below it — requirement "dump all the
  produced power"), but never above it either (never draws from the
  battery — requirement "don't touch the battery"), capped at
  `demandW - GRID_TARGET_W` so the grid still keeps its ~100 W margin even
  when PV alone could nearly cover full demand (requirement "observe ~100w
  from grid") — same rationale as `GRID_TARGET_W` everywhere else in this
  file (avoid a literal 0 W grid crossing). New method
  `pvOnlyToGridTarget()`: `target = min(pvW, demandW - GRID_TARGET_W, max)`.
  `passthroughOnly()` is now used ONLY by the manual "don't discharge"
  toggle (uncapped by `GRID_TARGET_W` — that toggle's semantics weren't
  part of this change and weren't asked to change).
- Verified against four scenarios before touching the code (plain JS
  simulation of the formula, not yet wired into the class): the exact
  production reading (`pv:321, demand:774`) → `320` (matches what the user
  originally saw and confirms wanting — the SAME number `dischargeToTarget`
  had "corrected" away from, now correctly reverted), PV nearly covering
  demand (`pv:700`) → `670` (grid gets ~104 W), PV exceeding demand
  entirely (`pv:900`) → `670` (same cap; the un-routed 230 W of PV can only
  trickle into the already-full battery or get curtailed by the device —
  flagged to the user as an expected, bounded side effect, not exported,
  not something this preset can prevent outright), low PV (`pv:50`) → `50`
  (grid covers the rest, no cap in effect). Then re-verified all of this
  plus the untouched 94↔95 ceiling-hysteresis latch through the actual
  class methods — all consistent. `house_priority` remains completely
  unaffected by either correction on this day — it has no charge/hold
  switch and always uses `dischargeToTarget()` unconditionally.

## battery_priority: hold-phase hill-climb, gated on real cellsW (2026-09-17, fourth same-day revision)

- **The `pvOnlyToGridTarget()` fix directly above was ALSO wrong** — live
  timeseries (`GET /api/timeseries?range=1h` against production) showed PV
  had been ~799 W (near the 800 W panel cap) minutes earlier, then crashed
  to ~2 W and stayed there for 4+ consecutive minutes once the hold phase
  started capping target at that reading. Root cause: on this hardware,
  reported PV is NOT an independent measurement — the device only draws as
  much PV as it currently needs for output+charging, so it's a
  CONSEQUENCE of the last target this app wrote. Capping target at
  "current PV" creates a self-reinforcing lock: a transient dip writes a
  low target, the device throttles the panels to match it, the next
  reading confirms "PV is low," and there is no way out without ever
  asking the device for more than it currently reports.
- **User's requirement, restated twice, emphatically, with no exception
  accepted**: "the battery has to stay untouched" AND "do anything in
  your power to produce as much as possible... just get about 100w only
  from grid." These are in genuine tension on THIS hardware: discovering
  how much PV is actually available beyond the current reading requires
  asking for more output, and the device may cover any shortfall from
  cells before the next reading reveals it wasn't safe. There is no
  device-level "PV-only, up to X" preset — `custom_rate_plan` is a single
  flat power number; the device decides internally how to source it.
  Explored (and rejected) writing the literal device `max_load` directly,
  reasoning "if it's more than the house needs, the device's own Anker-app
  settings limit it anyway" — kept this app's own `demandW`-based cap
  regardless: the file's zero-export-by-construction invariant is meant as
  a first line of defense that doesn't depend on the device's real-time
  `0w_feed` protection being fast enough on its own (same reasoning
  `STEP_UP_HOLD_MS` documents elsewhere in this file — the device lags by
  about a minute).
- **Fix: a closed-loop hill-climb, gated on `deriveBatteryFlow()`'s real
  `cellsW`** (`battery-params.js` — the one existing, validated signal for
  "is the battery ACTUALLY discharging right now," already shared between
  `/api/flow` and `/api/battery/params` so it can't drift). New
  `PROBE_STEP_W` (default 50 W, matching `WRITE_MIN_DELTA_W` — a smaller
  step would never actually get written) and per-instance `holdProbeW`
  state. Every tick while holding at the ceiling: if `cellsW > 0` (the
  currently-active preset really did pull from cells), drop
  `holdProbeW -= cellsW` — the EXACT amount observed, landing back at the
  true safe level in one correction, not a fixed decrement (a fixed 50 W
  retreat would take ~14 write-cycles / ~7 minutes to unwind a
  670 W→near-0 crash, given `MIN_WRITE_GAP_MS`=30s between writes — far
  too slow for a hard requirement). If `cellsW == 0` (confirmed safe),
  cautiously climb `holdProbeW += PROBE_STEP_W`, capped at
  `demandW - GRID_TARGET_W`. `holdProbeW` resets to 0 every time the
  controller re-enters the hold phase (never assumes yesterday's validated
  level still holds). `cellsW` itself is computed once per tick in
  `tick()` from the live `pvW`/`chargeW`/`outputW` already available on
  `latestBattery`, using the SAME `deriveBatteryFlow()` those other two
  routes use — not reimplemented a third time. Threaded through
  `computeTarget()`'s existing `{...ctx}` spread into
  `computeBatteryPriority()`, and surfaced as `holdProbeW`/`cellsW` in
  `lastDecision` for visibility.
- **Honest limitation, stated explicitly rather than glossed over**: this
  cannot GUARANTEE literal zero battery involvement, ever — only that any
  touch is detected and corrected within one tick (write-discipline steps
  DOWN with no hold delay), never sustained. Recovery from a deep dip back
  up to the full safe ceiling is deliberately slow (tens of minutes in the
  worst case — climbing costs one `PROBE_STEP_W` per validated
  `STEP_UP_HOLD_MS`-held-and-confirmed cycle) — the acknowledged cost of
  the "never touch the battery" guarantee actually holding rather than
  being aspirational.
- Verified via a synthetic closed-loop simulation (not live — no way to
  safely reproduce a hard PV crash against real hardware on demand):
  modeled "the device honors target from PV first, cells cover any
  shortfall" and ran the controller through three phases — ramping 0→670 W
  in exact 50 W steps while PV was abundant (799 W, matching the incident
  before the crash); PV crashing to 2 W, where the very next tick corrects
  target from 670 straight to 0 (one-step correction, not a multi-minute
  trickle); PV recovering to 700 W, where the climb resumes cleanly from
  wherever it left off. Also re-ran the untouched 94↔95 ceiling-hysteresis
  latch sequence through the same updated code — unaffected.

## battery_priority: hill-climb probe was un-paced and self-defeating (2026-09-17, fifth same-day revision, found within the hour)

- **User caught this live, minutes after the fourth revision above
  shipped**: "when we are increasing the PV production looks like that
  also the House consume is displayed as rising. but no extra consumers
  are in the house. this values are actually coming correctly from the
  Smart Meter Gen2 also, however I don't understand why." Three
  screenshots showed PV/output and displayed "Home" rising in lockstep
  (50→550→770 W and 667→905→1084 W over ~4 minutes) while grid dropped by
  LESS than output rose — meaning `Home = grid + outputW` was
  systematically overshooting during the ramp, not just noisy.
- **Diagnosed at user's request via web research** (`thomluther/anker-solix-api`,
  the reference Solarbank reverse-engineering project, and Anker's own
  support docs — see GitHub issue #114 and `ha-anker-solix`'s INFO.md):
  Solarbank 2 only reports fresh telemetry to Anker's cloud every **~5
  MINUTES by default** — worse than the ~1 minute this file had assumed
  everywhere else (`STEP_UP_HOLD_MS`'s original rationale). The project
  maintainer explicitly warns against changing presets faster than every
  2 minutes for exactly this reason: readings in between are frequently
  stale, not a live measurement.
- **This exposed a real, separate bug in the just-shipped hill-climb**,
  not just a display quirk: `computeBatteryPriority()`'s `holdProbeW` was
  advancing on EVERY 10 s tick as long as `cellsW == 0`, completely
  decoupled from whether a write had even reached the device yet. With
  writes gated behind `STEP_UP_HOLD_MS` (90 s), the internal candidate
  could silently climb ~9 steps before the FIRST one was ever tested
  against reality — and even once written, the very next tick's `cellsW`
  reading was almost certainly still stale cloud data from before that
  write could possibly have been reported. "Confirmed safe" was
  frequently not a real confirmation at all — undermining the "never
  touch the battery" guarantee this whole design exists to provide, not
  just producing a cosmetic display artifact. (The fast local grid meter
  reacting to the REAL, already-changed output while the cloud's reported
  `outputW` lagged behind is what produced the visible "Home rising"
  symptom specifically.)
- **Fix, two parts**: (1) `holdProbeW` is now computed relative to
  `lastWrittenPower` (ground truth — what's verifiably active on the
  device right now) for retreats, and held STEADY (not reset every tick)
  between probes, so write-discipline's own hold can actually observe a
  continuously-elevated target and commit it — a first attempt at this
  fix reset `holdProbeW` back to `lastWrittenPower` on every non-probing
  tick, which prevented ANY write from ever completing (caught via a
  full 35-minute closed-loop simulation with realistic write-discipline
  timing, not just calling the function in a loop — see below). (2) new
  `PROBE_MIN_INTERVAL_MS` (default 5 min, env-configurable) gates upward
  steps only — set at Anker's documented worst-case reporting interval,
  so each step has genuinely had time to be reported before the next is
  attempted. Downward correction remains immediate and ungated, unchanged
  from the previous revision.
- **Revised, more honest recovery-time estimate**: verified via a
  realistic closed-loop simulation (synthetic "device honors target from
  PV first" hardware model, PLUS the actual write-discipline state
  machine replicated tick-by-tick, not just `computeBatteryPriority()` in
  isolation — an earlier, simpler simulation missed the "never actually
  writes" bug entirely because it didn't model write-discipline at all).
  With abundant PV, writes now commit roughly every 5-6.5 minutes (one
  `PROBE_STEP_W`=50 W step each), reaching 350 W after 35 simulated
  minutes — recovering to a typical ~670 W ceiling from a full dip would
  take over an HOUR in the worst case, notably slower than the "tens of
  minutes" estimated for the previous (buggy) revision. This is the
  honest cost of `PROBE_MIN_INTERVAL_MS` actually respecting Anker's real
  reporting cadence. A hard PV crash (799 W → 2 W) was still corrected
  within one 10 s tick (`cellsW` detected, target dropped to 0
  immediately, written on the very next write-discipline pass) — the
  safety-critical direction is unaffected by the slower climb.
- Also declined, in this same conversation, to reduce `STEP_UP_HOLD_MS`
  from 90 s to 30 s as separately requested — explained that 30 s sits
  BELOW the (now confirmed even longer than assumed) device/cloud lag,
  which would reintroduce the exact preset-chasing problem that value
  exists to prevent, now doubly so given this incident.

## battery_priority: probe re-tuned for speed, live-verified against production (2026-09-17, sixth same-day revision)

- **Confirmed live, same day, that the fifth revision above is correctly
  deployed and working**: polled production's `/api/power-plan` via a
  background Monitor loop and watched one full probe cycle complete in
  real time — held at `holdProbeW=50` while `PROBE_MIN_INTERVAL_MS`
  (then 5 min) elapsed, then `reason: "holding up-step (Ns/90s)"`
  counting 10→30→40→60→80s, then `"step up (held 90s)"` with
  `lastWrittenPower` actually updating to 100. The `v1.2.4` badge visible
  in the user's browser was a stale cached frontend — the backend was
  already newer. This is the first time this whole day's sequence of
  fixes was verified against REAL production behavior over time, rather
  than via simulation alone.
- **User: "still only putting 100W... ramp up is going very slow" — asked
  to speed it up.** The 5-minute `PROBE_MIN_INTERVAL_MS` chosen in the
  fifth revision was this file's OWN extra-conservative choice — the
  actual research finding was two numbers: Anker's ~5 min DEFAULT
  reporting interval, and the maintainer's separate, explicit
  RECOMMENDATION to not change presets faster than every 2 minutes. 5 min
  was chosen out of caution beyond what was strictly required. Re-read
  the research and lowered `PROBE_MIN_INTERVAL_MS` to exactly 2 minutes
  (the documented floor) — explicitly NOT lower, since going below the
  maintainer's own stated safe minimum is what caused today's earlier
  bug. Declined an ambiguous user request to move two unspecified numbers
  from "60/90" to "30/60" (didn't map onto any real constant combination)
  and asked for clarification via AskUserQuestion rather than guess on a
  safety-relevant parameter.
- Combined with raising `PROBE_STEP_W` 50 W → 150 W (offered 100 W and
  150 W as options via AskUserQuestion given the step-size/speed
  trade-off; user picked 100 W then immediately said "I want it faster,"
  so went straight to 150 W without another round-trip). Bigger steps
  don't increase WORST-CASE EXPOSURE TIME (a real discharge still
  corrects within one ~10-20 s tick, since the correction subtracts the
  exact observed `cellsW`, not a fixed amount) — only worst-case
  MAGNITUDE of a single brief touch, which was disclosed explicitly
  before implementing.
- Verified via the same realistic closed-loop simulation (real
  write-discipline timing, not just calling the function in a loop): full
  ramp from 0 to a 670 W ceiling now takes **~9.5 minutes** (5 steps ×
  ~2 min interval, `STEP_UP_HOLD_MS`'s 90 s comfortably fits inside each
  2-min window) — down from over an hour with the previous (50 W /
  5 min) settings. Re-verified the hard-crash correction is unaffected:
  799 W → 2 W still corrects to target=0 within one 10-20 s tick,
  regardless of step size, because the retreat calculation is always
  exact (`lastWrittenPower - cellsW`), never a fixed decrement.

## Third strategy: `anker_app` — hand control back to the Anker app (2026-09-17, user request)

- **User request**: "add to the strategy also manual where you let the user
  to set up what he want in anker app." A genuinely different escape hatch
  from the existing enabled/disabled toggle on the Live tab: disabling the
  whole power plan restores `originalRaw`, a ONE-TIME snapshot captured
  whenever the controller first took over — it goes stale the moment the
  user edits anything in the Anker app afterward, and drops all of this
  app's own monitoring/decision display along with it. `anker_app` instead
  simply never reads or writes the schedule at all, for as long as it's
  selected, while everything else (live PV/demand/SOC numbers, the
  Strategy tab itself) stays active — so whatever the user configures
  directly in the Anker app (including e.g. Anker's own AI mode) just
  stays in effect, indefinitely, not just until the next tick.
- Named `anker_app`, not `manual` — `trigger` already uses `"manual"` for
  the discharge-toggle override, and reusing the word for a THIRD,
  unrelated concept (a strategy that skips the whole write pipeline) would
  have been confusing on the wire and in the UI.
- **`tick()`** short-circuits immediately after computing live
  `pvW`/`demandW`/`soc`/`cellsW` when `strategy === "anker_app"` — never
  calls `readSchedule()`/`writeSchedule()`, never runs the write-discipline
  state machine at all. `lastDecision` still gets the live numbers (for
  the Strategy tab to display) but no `targetW`/`wrote`/`holdProgress` —
  just `reason: "anker_app — not writing, device follows its own
  Anker-app schedule"`.
- **`setStrategy()`** now invalidates the cached `this.template` whenever
  a strategy CHANGE crosses INTO or OUT OF `anker_app` (either direction)
  — forces the next active-strategy tick to re-read the schedule and run
  `reconcileWrittenPower()` against whatever the device ACTUALLY has,
  rather than trusting a `lastWrittenPower` belief that predates
  potential user edits made via the Anker app while this app wasn't
  writing. Verified directly: constructed a controller, entered
  `anker_app` with a pre-cached template and confirmed zero write calls
  across a tick; switched to `battery_priority` and confirmed the
  template was nulled and the following tick correctly reconciled
  `lastWrittenPower` from a mocked device read (0), not a stale prior
  value.
- **`server/index.js`**: `anker_app` added to the `/api/power-plan/strategy`
  validation enum alongside `house_priority`/`battery_priority`.
- **`web/src/strategy/StrategyTab.jsx`**: third button in the strategy
  picker; when selected, the "Battery discharge trigger" section and the
  grid-outage callout are hidden entirely (neither applies — there's no
  write pipeline for a trigger to affect, and the outage callout compares
  House vs. Battery priority specifically). The decision cards swap to a
  single "Live numbers (not being written)" card showing PV/house/SOC and
  the reason string, instead of the Target-output/Decision-inputs pair
  used by the two active strategies (which reference `targetW`/`wrote`,
  meaningless here). `StrategyHelp` modal extended with a third
  paragraph explaining the distinction from the Live tab's disable
  toggle, plus a note that the discharge-trigger section doesn't apply
  in this mode. Verified visually via Playwright against the dev server
  (`POWER_PLAN_DISABLE=true`, confirmed `enabled:false`) — button group,
  description, help modal all render correctly; the live-numbers card
  itself couldn't be exercised in this specific screenshot since a
  disabled controller never ticks (`lastDecision` stays `null`
  regardless of strategy) — confirmed via a direct `node` simulation
  instead, matching the pattern used for the server-side verification.

## Dashboard source-card: dropped the redundant per-row Grid €-spent (2026-09-17, user request)

- User: "remove from the tiles the spent under the grid because its anyway
  listed in the lower part of the tile." The Grid row in `SourceCard`
  showed an inline `€X spent` (from `SRC_ROWS`'s `eur: "gridEur"` field),
  while the card's bottom summary line (`spent €{gridEur} · saved
  €{savedEur}`) already showed the exact same figure — the row's `eur`
  key was the ONLY thing driving that inline text (PV direct/From battery
  never had one; only the "To battery" row's `stored` label used the same
  conditional slot). Dropped `eur: "gridEur"` from the Grid row and
  simplified the conditional to just `r.stored && <span
  className="src-eur">stored</span>`. Verified visually via Playwright
  against the dev server across all four period tiles (Today/This
  Week/This Month/This Year) — Grid rows now show only the kWh value, the
  bottom summary line is unaffected, "To battery"'s "stored" label
  (Today's tile only) still renders correctly.
- **Immediate follow-up regression, same day**: removing Grid's second
  line left "To battery" as the ONLY row with a secondary label, and
  `.src-value`'s existing `flex-direction: column` (deliberately built so
  kWh/€ stack on two lines — fine when Grid ALSO had two lines) now made
  that one row's "stored" text wrap onto its own line below the kWh
  value, looking inconsistent next to every other now-single-line row.
  Changed `.src-value` to `flex-direction: row` (kWh and "stored" inline,
  same line) — verified visually, "To battery" now matches the single-line
  height of every other row.

## Welcome AI: production.todayKwh was a fabricated projection labeled "measured" (2026-09-18, user request: "review all the AI prompts, make sure they're accurate")

- **User: "this tile is stating that it was produced already 3.7kwh which
  is false!"** Traced against production's real `/api/welcome` payload:
  the briefing was generated at 06:01, an hour before sunrise (06:54).
  `production.reasoning` literally read *"No PV energy has been recorded
  yet today, but the live system has started producing. The estimates
  use the 1 kWp setup, September's 95.4 kWh climatology and the forecast
  radiation of 3.7 today…"* — the model correctly knew the real figure
  was ~0, said so in its own reasoning, and THEN substituted a full-day
  PVGIS projection into `production.todayKwh` anyway, apparently judging
  "0 kWh" unhelpful to report at 6 AM. The frontend (`gt.pvLiveToday ?
  "measured" : "estimated"`) then labeled this fabricated number
  "measured" — a real, user-visible lie, not just an imprecise estimate.
  This directly violated the system prompt's own instruction ("report
  actuals... pvProducedTodayKwh") — a plain instruction wasn't strong
  enough to stop the model from "helpfully" overriding a real zero.
- **Same root cause explains a second, related oddity**: the "How today
  will end" card showed "≈€0 saved today" right next to a note describing
  the battery about to discharge ~3.7 kWh to the house over the rest of
  the day. `endOfDay.estimatedSavingsEur`'s server override (added
  2026-09-17) used `context.pvProducedTodayKwh` — the real MEASURED
  so-far figure, correctly ~0 at 06:01 — but `endOfDay` is semantically a
  FULL-DAY projection card; it needs a projected TOTAL, not a
  before-sunrise snapshot of what's happened yet.
- **Fix, two layers (same "AI narrates, server guarantees the number"
  pattern already used for savings elsewhere in this file), not prompt
  wording alone — a plain instruction had already failed once**:
  1. New `projectedTodayKwh()` helper (`welcome-ai.js`) — the same
     PVGIS-monthly-climatology-scaled-by-forecast-radiation formula
     `buildFallback()` already used inline, now extracted and shared, and
     exposed as `context.pvProjectedTodayKwh` (a genuine full-day
     PROJECTION, distinct from `pvProducedTodayKwh`, the measured
     so-far figure).
  2. `server/welcome.js`'s `refresh()`: `production.todayKwh` is now
     HARD-OVERRIDDEN to `context.pvProducedTodayKwh` whenever
     `context.battery.pvLiveToday` — regardless of what the AI (or the
     offline fallback) proposed; only the accompanying `reasoning` prose
     is left to the model. `endOfDay.estimatedSavingsEur`'s basis changed
     from `pvProducedTodayKwh` to `pvProjectedTodayKwh ??
     pvProducedTodayKwh` — a full-day estimate, not a so-far snapshot.
  3. `SYSTEM_PROMPT` strengthened regardless (defense in depth, not
     instead of the override): explicit "MUST equal pvProducedTodayKwh
     EXACTLY, even if 0 ... NEVER substitute a climatology projection ...
     a real 0 is correct and more honest than an estimate mislabeled as
     measured", plus a new bullet telling the model to base `endOfDay` on
     `pvProjectedTodayKwh`, not `pvProducedTodayKwh` alone.
  4. `buildFallback()` (the fully-offline, AI-down path) refactored to
     call the same shared `projectedTodayKwh()` instead of duplicating
     the formula — one fewer place for the two to drift apart.
- Verified via a standalone reproduction of the exact real incident
  numbers (not a live AI call — the override is pure arithmetic, no need
  to spend real API credits verifying it): simulated the AI having stated
  `todayKwh: 3.7` exactly as observed, ran it through the new override
  logic with `pvProducedTodayKwh: 0, pvProjectedTodayKwh: 3.7` — result:
  `production.todayKwh` corrected to `0` (matching reality, no longer
  mislabeled "measured"), `endOfDay.estimatedSavingsEur` corrected to
  `€1.14` (a meaningful full-day-projected figure) instead of the
  previous, misleading `€0`.
- **Investigated separately, same conversation: "Yesterday" tile "looks
  very poor"** — screenshotted the live tile via Playwright against
  production and checked its numbers by hand (grid 12.99 + battery 1.4 +
  PV 2.36 = 16.75 ✓ matches "used"; spent €3.99 = 12.99 × tariff ✓; saved
  €1.23 = produced 4.01 × tariff ✓, the correct production-based
  formula). Found no visual defect (no wrapping, consistent with sibling
  cards) and no data inconsistency — flagged back to the user rather than
  guessing at an invisible problem; this one is UNRESOLVED, pending
  clarification on what specifically looked wrong.

## Battery charge/discharge ETA, everywhere the battery is shown (2026-09-18, user request)

- User: "all over the place where you have the battery displayed and also
  that is charging or discharging also estimate in how much time will be
  full respectively empty at the current rate. take in account the
  observed limits for charge and discharged (at discharged including the
  extra amount)." Found exactly two live charge/discharge status
  readouts in the app (grepped every `.jsx` for "charging"/"discharging"
  — `GraphTab.jsx`'s hit is just historical chart-series legend labels,
  not a live status, no change needed there): the Live tab's Battery
  FlipTile (`LiveTab.jsx`) and the Battery/Strategy tab's status card
  (`BatteryTab.jsx`, embedded inside `StrategyTab.jsx` — fixing it once
  covers both tabs).
- "Full"/"empty" are NOT 0%/100% — per the request, they're the account's
  configured charge ceiling and the controller's EFFECTIVE discharge
  floor (account floor + `DISCHARGE_TOLERANCE_PCT` safety margin, i.e.
  "the extra amount" — the exact same effective-floor concept
  `BatteryTab.jsx` already visualizes as a second gauge tick, from the
  2026-09-17 "why does it stop at 14%, not 10%" session).
- New shared `web/src/batteryEta.js` (`batteryEtaHours()` +
  `formatEta()`) — used identically by both components so they can never
  compute this differently. `batteryEtaHours()`: charging →
  `(maxPct - soc)/100 * capacityKwh / (chargeW/1000)` hours; discharging
  → `(soc - floorPct)/100 * capacityKwh / (cellsW/1000)` hours; both
  clamped to ≥ 0 (handles the edge case where SOC has already crossed the
  threshold, e.g. mid-transition). `formatEta()`: `< 1 min` / `N min` /
  `Nh` / `NhMm`.
- **`LiveTab.jsx` needed data it didn't have** (`capacityKwh` — a
  hardware constant, `maxPct`/`floorPct` — account config resolved via
  `getBatteryLimits()`, a 6 h-cached call, not something to newly poll on
  every 5 s tick). Rather than add a second fetch cycle to the Live tab,
  extended `/api/flow`'s existing `battery` object (server/index.js) with
  these three fields — the SAME `getBatteryLimits()` the power-plan
  controller and Battery tab already use (never re-derived), plus
  `dischargeTolerancePct` read directly off the live `powerPlan` instance
  (not re-imported as a separate constant). `/api/flow`'s handler is now
  `async`/`await`s this — normally resolves from the 6 h cache instantly,
  so no meaningful latency added to a 5 s-polled endpoint. `CONSTANTS`
  exported from `battery-params.js` (was module-private) so `index.js`
  can reuse `CONSTANTS.capacityKwh` instead of hardcoding `1.6` a second
  time.
- **`BatteryTab.jsx`**: already had every input locally (`constants`,
  `config`, `dischargeTolerancePct` prop, `effectiveFloorPct`) — just
  wired `batteryEtaHours()`/`formatEta()` in, displayed as
  `full in ≈ …`/`empty in ≈ …` right after the existing "charging
  320 W"/"discharging 320 W" text. New CSS class `.batt-status-eta`
  DELIBERATELY separate from the existing `.batt-status-sub` (which has
  `margin-left: auto` for the "usable window" label, already at the far
  right of the same flex row) — reusing that class for the ETA too would
  have put two auto-margined items fighting for the same space instead
  of reading left-to-right as two distinct pieces of info.
- Verified end-to-end against the dev server's real (if momentarily
  right-at-the-floor) battery data — `soc:13%, floor:14%` produced
  `empty in ≈ < 1 min` (correctly clamped, not a negative/broken value)
  on both the Live tab's Battery tile and the Strategy tab's status card,
  at both desktop (900px) and phone (375px) widths, no wrapping. Charging
  and a comfortably-above-floor discharging case verified separately via
  pure-function checks (`soc:60→95%` at 400 W → `1h 24m`; `soc:80→14%` at
  300 W → `3h 31m`) since the live device happened to be right at its
  floor at verification time.

## Welcome AI: endOfDay's savings figure was disconnected from its own card (2026-09-18, second same-week fix)

- User: "How today will end" showed "house ≈ 2.9 kWh" and "≈ €0.17 saved
  today" side by side — "it cannot be only this if you estimate a
  production of 2.9kwh". Root cause: `estimatedSavingsEur` (server
  override, from the 2026-09-17 fix) was based on `pvProjectedTodayKwh` —
  a full-day PRODUCTION projection with NO guaranteed relationship to
  `toHouseKwh` (the AI's own, separately-estimated CONSUMPTION-side
  figure shown right next to it on the same card). The two numbers came
  from disconnected calculations and could disagree by 5x, as observed
  (2.9 kWh × tariff ≈ €0.89, not €0.17).
- **Deliberately NOT "just use production-based accounting here too"**:
  Dashboard/ROI/Yesterday/This-week-so-far are real, HISTORICAL
  MEASUREMENTS where production-based accounting matters — it's what
  keeps today/yesterday/week/month from double-counting or drifting
  against each other (see `savings.js`'s original rationale). `endOfDay`
  is a single, forward-looking GUESS with no sibling historical card it
  needs to reconcile against — once today actually ends, the REAL
  production-based figure shows up elsewhere (Dashboard's Today tile,
  eventually Yesterday). For a card whose only job is to read as
  internally coherent right now, matching the number beside it
  (`toHouseKwh`) matters more than importing a philosophy built for a
  different problem (cross-card historical reconciliation).
- Fix: `estimatedSavingsEur = savedEur(ai.endOfDay?.toHouseKwh,
  config.tariff)` — hard override, same pattern as before, just a
  different (now internally-consistent) basis. Verified against the
  exact reported numbers: `toHouseKwh: 2.9` → `€0.89`, not `€0.17`.
- **Also enriched context per the user's explicit request** ("get the
  information on weekly average, last friday, month daily average, the
  current calendaristic month... and what was produced until now") so
  the AI's OWN `toHouseKwh`/`toBatteryKwh`/`gridExportKwh`/
  `batterySocEstimate` estimates are better grounded, not just internally
  consistent with a number derived after the fact: new
  `consumption.lastSameWeekday` (the most recent PAST occurrence of
  today's weekday — a concrete real data point, e.g. "last Friday pulled
  15.9 kWh" — distinct from the existing `avgImportKwhByWeekday`'s 56-day
  rolling average; verified in isolation that it picks the MOST RECENT
  match and excludes today itself, not just any past same-weekday row)
  and `consumption.monthToDateImportKwh` (a running TOTAL, distinct from
  the existing `monthToDateAvgImportKwh` average). `pvProducedTodayKwh`
  ("produced until now") and `pvProjectedTodayKwh` (today's full-day
  projection) already existed — `SYSTEM_PROMPT`'s endOfDay bullet
  rewritten to explicitly name all of these and rank `lastSameWeekday`
  ahead of the broader averages for estimating what's left of today's
  demand specifically.

## Welcome AI: week/month production now Dashboard's own numbers, via internal loopback (2026-09-18, third same-week fix)

- User: "in the right now tab, you mention week ≈ 11.1 kWh · month ≈
  95.4 kWh, which is not correct... check the values from dashboard...
  make sure you compute them in one place and use them all over from
  that single source of truth." `production.weekKwh`/`monthKwh` were
  ALWAYS an independent AI/PVGIS climatology projection (per the
  2026-09-18 first fix's own prompt text: "ALWAYS forward-looking...
  live or not") — a second, disconnected computation from Dashboard's
  real `byPeriod.week/month.pvProducedKwh`, guaranteed to diverge once
  actual weather deviated from the climatology average (95.4 kWh is
  September's WHOLE-MONTH PVGIS figure; Dashboard's real month-to-date
  total was a completely different number by the 18th).
- **Single source of truth, literally, not just "compute it the same
  way twice"**: rather than re-implement `/api/stats/overview`'s
  production summation a second time in `welcome-ai.js` (that route's
  computation spans ~460 lines with real-vs-cloud merging, bucket
  interpolation, and outage-gap handling accumulated over many prior
  fixes in this file — reimplementing it risks silently drifting from
  Dashboard's actual behavior the next time either one changes),
  `welcome.js`'s `refresh()` now makes an INTERNAL LOOPBACK HTTP call to
  the server's own `/api/stats/overview` (`deps.statsOverviewUrl =
  http://127.0.0.1:${PORT}/api/stats/overview`, set once in
  `index.js`), alongside the existing weather/PVGIS fetches, and threads
  the result into `buildContext()` as `pvProducedWeekToDateKwh`/
  `pvProducedMonthToDateKwh`. Best-effort (`.catch(() => null)`) — a
  transient failure falls back to the AI's own estimate rather than
  blocking the whole briefing.
- `production.weekKwh`/`monthKwh` hard-overridden to these real values
  whenever the PV system is live — same backstop pattern as `todayKwh`
  from the first fix this week, extended to all three fields together.
- **Caught and fixed a related latent bug while here**: `week.estimateEur`
  (the SEPARATE "How this week should end" card, a genuinely
  forward-looking "through Sunday" projection) was based on
  `ai.production?.weekKwh` — already a mismatch even before today
  (`production.weekKwh` and `week.estimateKwh` answer different
  questions and were never guaranteed to agree), and definitely wrong
  now that `production.weekKwh` means "so far" (a much smaller number).
  Changed its basis to `ai.week?.estimateKwh` — the field the AI
  actually already produces for this specific forward projection.
- `SYSTEM_PROMPT` rewritten to explicitly distinguish the two
  ("production.weekKwh (so far, when live) and week.estimateKwh (what's
  left, always forward) answer different questions"). Frontend label
  updated ("week so far ≈ …" / "month so far ≈ …" when live) since the
  field's MEANING changed from a whole-period forecast to a real to-date
  total. Also fixed `buildFallback()`'s `production.reasoning` text,
  caught as a side effect of this investigation — it still said
  "Prorated from PVGIS…" even on the AI-unavailable fallback path where
  `todayKwh`/`weekKwh`/`monthKwh` get overridden to real measured values
  regardless (a small, pre-existing staleness from the FIRST fix this
  week, unnoticed since it only shows when the AI is down).
- Verified end-to-end against the actual dev server runtime (not just
  pure-arithmetic checks, since this is a genuinely new mechanism — an
  internal HTTP call, not just a formula): temporarily ran the dev
  server with `AI_API_KEY` unset (forces the fallback path, so no AI
  spend) and confirmed `POST /api/welcome/refresh`'s
  `production.weekKwh`/`monthKwh` came back EXACTLY matching
  `GET /api/stats/overview`'s real numbers fetched moments earlier
  (15.24 / 15.24) — screenshotted the "Right now" card showing "week so
  far ≈ 15.24 kWh · month so far ≈ 15.24 kWh"; re-ran after the
  `reasoning` text fix below and confirmed the numbers still tracked
  Dashboard exactly (16.64 / 16.64, real production having continued
  accumulating between checks) alongside the corrected text.

## Welcome tab redesign: hero, "How the day started" window, "planned" removed for good (2026-09-19)

- **Root cause finally found for the whole week of Welcome AI bugs**:
  `battery.pvLiveToday` (`pvMaxToday > 0` — "has TODAY produced anything
  yet") was being used as a proxy for "is the PV system installed." The
  PV system has been permanently installed since 2026-09-13, but that
  check evaluates false every single morning before the first ray of
  sun — confirmed live against production: a 06:01 generation (an hour
  before 06:55 sunrise) had the AI write *"the PV system is not yet
  live... these are forward estimates"* and substitute a PVGIS
  projection for `production.todayKwh` — the EXACT bug the first fix
  this week (2026-09-18) tried to close, just recurring through a
  different door (that fix's override was itself gated on this same
  false-negative flag). User: "the system was built! make sure that in
  all your prompts remove the fact that the system in is planning."
- **Fix: removed the day-relative flag entirely, not patched again.**
  `pvMaxToday`/`pvLiveToday` deleted from `buildContext()`.
  `production.todayKwh`/`weekKwh`/`monthKwh` are now UNCONDITIONALLY
  overridden to the real measured values in `welcome.js` (previously
  gated on the now-deleted flag) — the system is always installed, so
  there's no longer a legitimate "not live" branch for these three
  fields to fall into. Swept "PLANNED"/"not yet live" language out of
  `SYSTEM_PROMPT`, `ASK_SYSTEM_PROMPT` (which also still had a STALE,
  WRONG power-flow description — "PV covers the house first, surplus to
  the battery" — contradicting the corrected Solarbank model established
  much earlier this session; fixed alongside), `buildFallback()`'s
  `production.reasoning` and `endOfDay.note`. `groundTruth.pvLiveToday`
  and its frontend conditionals (`WelcomeTab.jsx`) removed — "so far" /
  "measured" is now unconditional, since it's always true.
- **"How the day started" was showing the wrong window** — user: "write
  how much power was consumed from the grid and from the battery until
  sunrise." The existing `gridImportKwhSoFar` field was bounded to
  NOW, not sunrise, despite the card's own name — it kept growing all
  day, and there was no battery figure at all. New shared trapezoid
  helpers in `welcome-ai.js` (`integrateGridImportKwh`,
  `integrateBatteryCellsKwh` — the latter reuses `deriveBatteryFlow`,
  the same canonical PV/cells split `/api/flow` and
  `/api/battery/params` use, not a third reimplementation) power both
  the existing "so far" (until now) and the new "until sunrise" figures
  from one formula each. `startOfDay.gridImportKwhUntilSunrise` /
  `battDischargeKwhUntilSunrise` replace the old single field.
- **Weather tile**: added today's radiation (`groundTruth.radiationSumKwhM2Today`,
  a single existing number surfaced directly — not left to the AI's
  prose, since accuracy here doesn't depend on model compliance).
- **Month tile enriched**: new `SYSTEM_PROMPT` bullet — `month.statement`
  must place the system's own PVGIS figure in the context of the
  region's seasonal solar radiation trend and the upcoming week's actual
  forecast, not just restate the raw climatology number. Verified live:
  *"September's typical 95.4 kWh sits below August's 121.4 kWh but above
  October's 70.1 kWh as Munich's solar season declines. The coming days
  are mixed—Wednesday is strongest at 4.7 kWh/m²..."*
- **Hero redesigned**: user: "should not be a tile, just text and have
  the two buttons: the refresh... [and] the read loud button which will
  read a summary of the whole welcome tab." Dropped the `card` class
  (kept `wx-hero` for spacing only) — the existing `.wx-refresh` button
  style already worked correctly as a plain inline button once removed
  from a `.card`'s corner-anchored `position: absolute` context, so no
  new CSS was needed beyond removing the class. New `SpeakButton`
  (`id="wholeTab"`) replaces the old greeting-only one, reading a
  concatenation of every card's own text (greeting, weather + radiation,
  start-of-day, right-now, end-of-day, yesterday, this-week-so-far,
  upcoming, week-estimate, month) in one pass. `YesterdayCard`/
  `ThisWeekSoFarCard` refactored from self-fetching to receiving data as
  props — their fetches lifted to the parent — so the whole-tab summary
  can include them; each card's own individual behavior/rendering is
  otherwise unchanged.
- Verified end-to-end: fallback path first (AI_API_KEY unset, no spend)
  confirmed the deterministic wiring — `radiationSumKwhM2Today`,
  `startOfDay`'s new fields, unconditional `production` override, no
  `pvLiveToday` in the response. Screenshotted the redesigned hero
  (plain text, two buttons, no tile box) and the enriched weather tile.
  Clicked the new whole-tab speak button via Playwright — no console
  errors. Then ONE real AI-powered refresh (the only paid call across
  this whole fix) to confirm the enriched prompts produce genuinely
  correct output — see the month.statement example above; also confirmed
  `production.todayKwh: 0.04` (tiny, real, shortly after sunrise) with
  reasoning correctly explaining the low number as "the early hour and
  foggy start, not an inactive system" — exactly the target behavior,
  never once describing the system as planned or not yet live.

## Welcome tab UX polish: formatting + subtle entrance/hover (2026-09-19)

- User: "enhance a bit the UX of the tiles. add a bit of formating and
  animations, but keep it spartan! like is now." Explicitly conservative
  by request — reused the existing subtle animation language already on
  this tab (icon-breathe, sun-marker-pulse, live-dot-pulse: all slow,
  quiet, `prefers-reduced-motion`-aware) rather than introducing a new
  visual style.
- **Formatting**: new `fmt1`/`fmtEur`/`fmtPct` helpers in
  `WelcomeTab.jsx`, applied to EVERY numeric display in the tab — server
  numbers already round consistently (`round1`/`r2`), but AI-returned
  numbers (`toHouseKwh`, `estimateKwh`, etc.) are only schema-typed as
  `number`, no fixed precision, so raw values could show "2" next to
  "2.34" on the same tab. `fmtPct` is deliberately SEPARATE from `fmt1`
  (not just kWh formatting reused for percentages) — a first pass
  applied `fmt1` everywhere including `batterySocEstimate`, producing
  "battery ≈ 100.0%", which reads oddly against how SOC is shown
  everywhere else in the app (BatteryTab, StrategyTab: whole numbers,
  no decimal) — caught via screenshot review, not assumed correct.
- **Entrance animation**: new `wx-tile-in` keyframe (fade + 6px rise,
  0.35s ease-out) applied to the hero, weather tile, and each `.wx-grid`
  card, staggered ~0.04s apart via `:nth-child`. Cards mount once per
  session — React updates their content on each 5-min poll without
  recreating the DOM nodes, so this plays once on arrival, not as a
  flicker on every refresh (verified this reasoning by checking the
  component structure, not assumed).
- **Hover**: small `translateY(-2px)` + brighter border on `.wx-grid
  .card`, 0.15s — a tactile hint the corner speak button is there, not a
  scale/shadow effect.
- Added the new `wx-tile-in` animation and `.wx-hero`/`.wx-today` to the
  existing `@media (prefers-reduced-motion: reduce)` exclusion block
  (already covered the icon/pulse animations) rather than starting a
  second one.
- Verified visually via Playwright: full-page screenshot after the
  entrance settles (confirming the percentage fix), and a tight
  element-level screenshot of a hovered tile confirming the border/lift
  render without breaking layout.

## Welcome tab: grid/PV/battery numbers colored to match Dashboard/Graph (2026-09-19)

- User: "all the numbers related to the power generated/used from
  grid/stored write them in the same colors you use for dashboard and
  graph." Reused the EXACT existing palette, not new colors: `#f7a44f`
  (grid — Dashboard's `SRC_ROWS`/`FlowDiagram`), `#5fce80` (PV/production
  — same source), `#c084fc` (battery discharge — Dashboard's "From
  battery" row, `BatteryTab.jsx`'s discharging state, `GraphTab.jsx`'s
  legend). New `.wx-c-grid`/`.wx-c-pv`/`.wx-c-batt` CSS classes, applied
  to the number+unit span only (not the surrounding label word), across
  every tile: "How the day started" (grid/battery until sunrise),
  "Right now" (today/week/month produced), "How today will end" (export
  — grid-colored, since it's grid-bound), Yesterday, This week so far,
  "How this week should end" (estimateKwh — a production figure).
- **Deliberately did NOT color everything that touches energy**: battery
  CHARGE ("to battery") has no override — Dashboard's own `BATT_IN_ROW`
  already renders "To battery" in the same grey as regular muted text
  (`#8b98a5`, `.muted`'s own color), so adding a distinct color there
  would be introducing a DIFFERENT convention from Dashboard, not
  matching it. "house ≈ X kWh" and battery SOC% also left uncolored —
  "house" is a mix of all three sources (no single color is correct) and
  SOC is a STATE, not one of the three flows the user was asking about.
  €-figures (spent/saved) left uncolored too — the request was about
  power/energy numbers specifically.
- Verified visually via Playwright — confirmed all three colors render
  correctly across every tile in one full-page screenshot, matching the
  intended Dashboard/Graph palette exactly.
- **Immediate follow-up, same conversation**: user asked for money too
  ("also use the same color codes for money"). Dashboard's own `.src-money`
  line (spent/saved) turned out to be flat grey, no color — so there was
  no DIRECT precedent to copy for €-figures specifically. Extended the
  same LOGIC instead: "spent €X" is grid cost → `.wx-c-grid` (orange,
  matching the Live tab's `.card-value.import` convention — grid
  import literally costs money); "saved €X" is the app's production-based
  savings figure (`savedEur()`, `server/savings.js`) → `.wx-c-pv` (green,
  since savings are computed FROM production throughout this codebase,
  not from battery discharge). Applied everywhere €spent/€saved appears:
  Yesterday, This week so far, "How today will end", "How this week
  should end". Verified visually — all four spent/saved pairs render
  orange/green consistently.

## battery_priority: discharge tolerance lowered 4→3 points (2026-09-19)

- User: "change the floor from 14% to 13% (I mean the defined SOC + 3%)."
  `DISCHARGE_TOLERANCE_PCT` (`power-plan.js`) default changed from 4 to
  3 — the effective floor `dischargeToTarget()` won't discharge below
  (account `dischargeFloorPct` + this margin) is now 13% on a 10%
  account floor, was 14%. Affects `house_priority` (always) and
  `battery_priority`'s hold-phase (once full, behaves like
  `house_priority` — see the 2026-09-17 entries). No frontend change
  needed: `BatteryTab.jsx`'s `effectiveFloorPct`/gauge marker/tooltip
  are all computed dynamically from the server's `dischargeTolerancePct`
  (`/api/power-plan`), never hardcoded — updated two comments that
  cited "14%" as a worked example to keep them accurate, but the
  actual rendering was already correct by construction. Verified via
  `dischargeToTarget()` directly: `soc:13` → `target:0` (at the new
  floor), `soc:14` → `target:530` (above it) — the exact boundary
  shifted down by 1 point as intended.

## Anker API audit against `docs/ANKER_SOLIX_API_v3.23.0.md` (2026-09-19, user request)

- User added a reverse-engineered Anker SOLIX Cloud API reference (extracted
  from the app's `libapp.so`, app version 3.23.0) and asked to check every
  API call this codebase makes against it, with "special attention" on the
  battery-limit reads. Grepped every Anker endpoint path in `server/*.js`
  and cross-checked each one against the doc. **Conclusion: no code changes
  — every endpoint in active use is either explicitly confirmed current by
  the doc, or empirically proven working and intentionally left alone.**
  - `power_service/v1/site/{get_site_device_param,set_site_device_param,
    get_site_list,get_scen_info,list_user_devices,energy_analysis}` and
    `power_service/v1/app/get_relate_and_bind_devices` — all listed
    *(community-verified)* in the doc, byte-for-byte matching what
    `anker-cloud.js`/`power-plan.js` already call.
  - `power_service/v2/device/energy_analysis` (`anker-cloud.js`
    `getDeviceEnergyAnalysis`, used for the Smart Meter's device-level
    history) matches the doc's §5 v2 surface exactly (marked *(inferred)*
    there, but the name/shape already works against this account).
  - **Battery limits** (`battery-params.js`'s `CUTOFF_EP =
    "power_service/v1/app/compatible/get_power_cutoff"`): the doc doesn't
    give this one its own row, but its §4.5 bucket description for
    `power_service/v1/app/compatible/*` explicitly names "power cutoff" —
    confirming this is a real, documented endpoint family, not a
    community guess. `fetchConfig()`'s priority order (get_power_cutoff
    first, then param_type 18, then 27, then the schedule-6 fallback) is
    unchanged and still correct — the doc doesn't describe a more direct
    path for this hardware than what's already implemented (see the
    2026-09-16 entry's `thomluther/anker-solix-api#304` citation for why
    18/27 are genuinely empty on this bare-SB2 account).
  - **Auth** (`anker-cloud.js`): the doc's community-verified §2.1 login
    describes an MD5-hashed password and an `appName` header; the actual
    code does an ECDH-P256 + AES-256-CBC crypto handshake
    (`createLoginCrypto`) and sends `"app-name"` (hyphenated). Left
    unchanged — this is a newer, more secure login variant that has been
    logging in and refreshing tokens correctly all session; the doc's
    extraction reflects string literals found in the binary, not a
    verified wire capture, and switching a working auth flow on doc text
    alone is exactly the risk the doc's own intro warns against.
  - **MQTT** (`mqtt.js`): provisions via
    `app/devicemanage/get_user_mqtt_info`, which does not appear anywhere
    in this doc at all — the doc's §19 only documents a separate
    `akiot.mqtt.*` provisioning family, most likely for the HES/X1/Power
    Dock product line the doc's own text calls out, not Solarbank 2's
    real-time push. Left unchanged: it's the channel this whole session's
    battery-flow work has depended on and verified live; the doc explicitly
    requires a fresh mitmproxy capture before trusting an unverified
    endpoint swap, and `akiot.mqtt.*` is marked *(inferred)* with no
    payload shapes given.

## Dashboard: ‹ › period nav stays visible on the flipped (bar-chart) side (2026-09-19, user request)

- User: "in the Dashboard tab the navigation buttons should be shown also
  when the tiles are flipped." Previously `SourceCard`'s `‹ title ›` row
  lived inside `FlipTile`'s front face alongside the stats — flipping the
  card to the bar-chart back (`BackBars`) hid the nav row entirely, so
  browsing past periods required flipping back to the front first.
  Restructured so the card chrome (background/border/radius/padding, was
  on `.tile`/inside the flip front) moved to a new outer `.src-card`
  wrapper; the `‹ title ›` row now renders once, outside `FlipTile`,
  always visible; `FlipTile` wraps only the flippable body (`.src-card-body`
  stats vs. `BackBars`). Dropped the nav buttons' `stopPropagation()` —
  no longer needed since they're outside the click-to-flip area.
  `.flip-back`'s own background/border is suppressed under `.src-card`
  (the outer wrapper already draws it) to avoid a doubled border; `.cards`
  (Live tab's unrelated FlipTile usage) is untouched. Verified in a
  browser: flipped "Today" to its bar chart, clicked `‹` on the still-
  flipped card — it advanced to "Yesterday" and redrew the chart without
  flipping back.

## Dashboard: highest/lowest production day tiles (2026-09-19, user request)

- User: "add tiles with top high 3 production days and the top low 3
  production days" — total house usage, grid utilization, solar
  production (the ranking criterion), and "battery utilisation — you
  decide what makes sense."
- New `GET /api/stats/top-days`: ranks FINISHED days (pv_daily rows,
  `rollupPvDaily` populates one per day for yesterday — today is always
  excluded so a partial day can't out-rank a full one) by
  `produced` (total PV, to-home + to-battery — same field "Right now"/"How
  today will end" already use), and drops zero-production days (pre-
  install, before "the system was built") so they don't dominate
  "lowest". Returns `{top: [...3], bottom: [...3]}`, each row
  `{date, pvProducedKwh, gridKwh, battKwh, battInKwh, homeKwh}`.
  Decided "battery utilization" = both directions: `battKwh` (discharged
  — reduced that day's grid need) and `battInKwh` (charged — stored for
  later), since either can be why a day stands out.
- **Bug caught before shipping**: `battInKwh` was first wired to the
  battery's cloud day-trend (same source `/api/stats/period`'s `battKwh`
  and `/api/stats/overview`'s `battKwhForDay` use for discharge) split by
  sign — but a raw `cloud_history` query for a known day
  (`SELECT MIN(power)...` for `2026-09-15`) showed the trend is
  discharge-only: minimum power was `0.0` all day, never negative, on
  this account. `battKwhForDay`'s existing `chgKwh` field has always been
  computed-but-unused for exactly this reason (grepped — nothing reads
  it). Fixed by sourcing `battInKwh` from `pv_daily.to_batt` instead —
  the nightly rollup's own local trapezoid integration (`pvKwhForDay`,
  welcome-ai.js), which does carry real per-day charge amounts (e.g.
  2026-09-16: `1.55` kWh) — confirmed via a direct `sqlite3` query on the
  local dev DB before wiring it in.
  - `web/src/dashboard/Dashboard.jsx`: new `TopDaysCard` (two tiles,
    `.topdays-grid`), reuses the `.src-card` chrome from the flip-nav fix
    above and the `wx-c-grid`/`wx-c-pv`/`wx-c-batt` color classes from the
    Welcome tab color-coding request — same colors, one meaning, across
    every tab. Rank badge + date + production headline, then a muted
    house/grid/battery detail line. `top-days` fetch is best-effort
    (`.catch(() => null)`, non-fatal) alongside the existing
    `/api/stats/overview` call — a failure there doesn't block the rest
    of the dashboard, matching this app's established pattern.
  - Known small-dataset quirk (not a bug): with only ~5-6 finished days
    of history so far, the same day can appear in both tiles (the
    median day is simultaneously in the top-3 and bottom-3 of a small
    pool) — resolves itself as more days accumulate.
  - Follow-up same day: `formatDayLabel` added `year: "numeric"` (user
    request) — dates now read e.g. "Tue, Sep 15, 2026", useful once this
    ranking spans multiple years.

## ROI BOM: "Extended (not yet purchased)" section (2026-09-19, user request)

- User: "add also this to BOM but don't enable it yet. there is already
  the cover for the battery which is on the list but not enabled. make
  the extended list where you put that one and also [the BP5000] ... this
  list display it like you displaye the cover for now" — a new Anker
  Solix BP5000 (5 kWh expansion battery for the Anker SOLIX **4 Pro**
  line, €1.049,00, solago.de) plus the existing battery weather cover
  (previously just `excluded: true` sitting first in the main list)
  should move into their own "extended"/optional section, both flagged
  not-yet-purchased.
- `server/roi-bom.json`: added `"category": "extended"` to the existing
  cover row (`B0H2HZWTX9`) and to a new `BP5000` row (`excluded: true`,
  synthetic asin like the existing `PVMOUNT` non-Amazon entry — the field
  is just a lookup key, not validated as a real ASIN). `desc` flags the
  compatibility caveat plainly: the BP5000 is built for the SOLIX 4 Pro,
  not the E1600 Plus actually installed here — tracked as a possible
  future upgrade path, not a confirmed-compatible add-on.
- `server/roi.js`/`roi-pdf.js`: untouched — `bom.map((r) => ({...r, ...}))`
  already spreads every field through, so `category` flows to both the
  JSON payload and the PDF for free; the PDF keeps listing every row
  flat with "(not counted)" for excluded ones (no section break there —
  out of scope for a hand-rolled PDF layout, not requested).
  `totalInvestedEur`'s existing `excluded`-skips-the-sum logic already
  covered the new row with no change.
- `web/src/roi/RoiTab.jsx`: extracted the existing inline BOM row JSX
  into a shared `BomRow` component (same thumbnail/name/qty×price/line-
  total/"not counted" markup for both sections — the user's ask was to
  "display it like you display the cover for now"). `data.bom` split
  into `mainBom` (`category !== "extended"`) and `extendedBom`
  (`category === "extended"`) client-side; a second `.card` — "Extended
  (not yet purchased)" — renders only when `extendedBom.length > 0`.
  Generalized the row's hover title from the hardcoded "— open on
  Amazon" to "— view product" since this list now has a non-Amazon item.
- Product photo: fetched from solago.de's CDN (PNG despite the `.webp`
  URL extension — Shopify content-negotiates by Accept header), converted
  to a real JPEG and resized to 400×400 (`sips`, matching the existing
  thumbnail dimensions) at `server/roi-images/BP5000.jpg`, committed —
  same "fetched once, committed to git" pattern as every other BOM image.
- Follow-up same day: user asked for the printable PDF (`bom.pdf`) to get
  the same 3-way split as the ROI tab — "first section with what was
  bought and a total sum, the second section with what is planned to be
  bought, their partial sum, a third section with the grand total."
  `server/roi-pdf.js`'s `buildBomPdf()` restructured: `bom` split
  client-side-of-the-function into `mainRows`/`extendedRows` by
  `category`, rendered under "Purchased (bill of materials)" and
  "Planned (not yet purchased)" headers, each closed by a `sumLine()`
  (subtotal), then a final bold "Grand total" = both subtotals summed.
  The per-item `(not counted)` name suffix (added upstream in
  `roi.js`'s route) stays — harmless once redundant with the section
  header, not worth a special-case to strip it back off.
  - Real refactor forced by the split: image XObjects were previously
    keyed by flat `bom` array index (`images[i]`/`imageId(i)`), which
    silently breaks the moment rows render from two separate filtered
    sub-arrays instead of one pass over `bom` — switched to a
    `Map<asin, image>` (`imagesByAsin`) plus a stable per-asin index
    (`imageAsins`/`imgOpId`), so both the content-stream image
    references and the PDF object numbering stay correct regardless of
    which section a row renders in.
  - Verified visually, not just by page/byte count: Chrome's built-in
    PDF viewer wouldn't take synthetic scroll/keyboard input from the
    browser tool on this file (`Content-Disposition: attachment` also
    blocks direct in-tab viewing), so rendered both pages to PNG via a
    throwaway PyMuPDF venv (`pip` refused a global install — PEP 668)
    and read them directly — confirmed real thumbnails on every row
    (including the two extended items), correct subtotals (€904.34 /
    €1,461.99) and grand total (€2,366.33), and a clean page break
    between "Purchased" and "Planned" with no cut-off content.

## Live tab: today mini-charts on tile flip (2026-09-19, user request)

- User: "on the live tab when I flip the tiles show me graphs of the
  values for today ... nothing fancy, no zooming, scrolling, just to
  simply visualize what is on front of the tiles for the day."
- New `web/src/live/TodayMiniChart.jsx`: a deliberately bare ECharts
  line (`animation: false`, no legend/toolbox/dataZoom, muted axes) —
  same minimal spirit as Dashboard's `BackBars`, but a line instead of
  bars since these are continuous power readings, not per-bucket
  totals. Optional `zeroLine` prop (dashed reference line at 0) for the
  two signed metrics.
- No new backend endpoint: reused `/api/stats/overview`'s existing
  `profile` array (30-min buckets, already computed for the Dashboard's
  "Today" tile) — `LiveTab.jsx` now also fetches it, on its own 60 s
  interval (independent of the 5 s live-flow poll; today's shape doesn't
  need that freshness), best-effort like every other secondary fetch in
  this app.
- Per-tile series, deliberately reusing existing fields rather than
  inventing new ones (see the code comment for the reasoning):
  `grid` ← `profile.power` (already signed, matches the Grid tile
  exactly); `battery` ← `profile.batt` (signed net flow, + discharge /
  − charge); `Solar PV` ← `profile.pvHome` (PV-to-house — the same
  field the Dashboard's own PV bars already use, not total production;
  kept one PV definition instead of introducing a second); `House` ←
  reconstructed the same way the Dashboard's hourly bars are (grid
  import + battery discharge + PV-to-house, all clamped ≥ 0).
  `connectNulls: false` so a real gap (e.g. before sunrise, no pvHome
  data) reads as a gap, not a guessed line across it.
  Scoped to just the 4 main `.cards` tiles (House/Grid/Battery/Solar
  PV) — the collapsed "Details" section's per-phase/per-PV-string
  FlipTiles are left with an empty back (no per-phase/per-string history
  exists to graph without new backend work, not requested).
- `.todaymini-chart`/`.todaymini-empty` CSS added — floor height 90px
  (vs. `.back-bars`' 120px), matched to the Live tab's much shorter
  `.card` front faces (3 short lines vs. Dashboard's taller stat cards).
- **Follow-up same day, user: "for the battery show also the loading
  part"** — the shipped battery series (`profile.batt` =
  `output_w − charge_w`) conflated PV pass-through with real charging and
  rarely showed a clear negative (charging) excursion, unlike the front
  tile's clean cells-vs-charge split. Root fix, not a display tweak:
  `/api/stats/overview` (`server/index.js`) gained a fourth anchor map,
  `chargeAnchors` (bucketed `Math.max(0, r.charge_w ?? 0)` from the same
  `getBatteryHistory()` loop that already builds `battAnchors`/
  `cellsAnchors`/`pvAnchors`), interpolated the same gap-aware way, and
  exposed as a new `profile[].chargeW` field. No cloud-day-trend fallback
  exists for it — that series is discharge-only (see the ROI BOM entry's
  sibling finding), local samples only, same limitation `pv_daily.to_batt`
  already has. `LiveTab.jsx`'s `battSeries` changed from `p.batt` to
  `(p.cells ?? 0) - (p.chargeW ?? 0)` — now matches the front tile's own
  cells/charge distinction exactly: positive = discharging, negative =
  charging ("loading"), verified live (screenshot showed clear negative
  dips against the zero-line where charging occurred).
- **Second same-day follow-up, user: "show both load and unload in the
  flipped tile"** (sent in parallel with the architecture review below,
  explicitly asked to be branched/merged before that finished) — the
  single signed purple line only distinguished direction by which side
  of zero a point fell on; color didn't reinforce it. `TodayMiniChart.jsx`
  generalized from a single `data`/`color` pair to a `lines` array (one
  entry per series: `{data, color, name}`) — House/Grid/PV pass one
  line each (unchanged behavior), Battery now passes two:
  `battDischargeSeries` (`Math.max(cells, 0)`, purple `#c084fc`, matches
  the front tile's discharging color) and `battChargeSeries`
  (`-Math.max(chargeW, 0)`, grey `#8b98a5`, matching Dashboard's
  established "To battery"/`BATT_IN_ROW` charge color) — same zero-line
  separation as before, now reinforced by color too. Verified live via
  a zoomed screenshot of the flipped Battery tile: discharging renders
  as a purple area above zero, charging as a grey area below.

## Architecture review + first fix: one shared day-energy module (2026-09-19, user request)

- User: "review the code, look with an architect eyes to it, make sure
  that there is a design with generic controls which are reused and
  particularized for specific cases... go deep and take your time."
  Full write-up published as an artifact (see chat for the link);
  verdict: three backend modules (`welcome.js`/`roi.js`/`battery-params.js`)
  use a real `registerXRoute(app, deps)` DI pattern and `power-plan.js`
  has a genuine strategy dispatcher, but that discipline stopped there —
  most duplication in the codebase is the SAME operation reimplemented
  per call site rather than a missing abstraction never attempted.
  Concretely: "battery kWh for one finished day" existed as four
  separate functions (`battKwhForDay`/`battKwh`/`batteryDayDischargeKwh`
  in index.js, `cellsKwhForDay` in roi.js) — the direct mechanism behind
  the `battInKwh` bug from the ROI BOM/top-days work earlier this
  session (wrong one of four was in scope when a new call site needed
  it). User said "go for it" — first fix implemented same day.
- New `server/energy-day.js`: `dayBattery(battSn, dateStr)` →
  `{dischargedKwh, chargedKwh, hasRows}` (merges all four battery-day
  variants — also fixes a latent bug: `batteryDayDischargeKwh` alone was
  missing the discharge-only filter the other three had, silently
  correct only because this account's cloud series never reports a
  negative value); `dayGridImportKwh(sn, dateStr)`; `dayPv(dateStr)` →
  `{toHome, produced, toBattery}` from the `pv_daily` rollup (merges
  `pvKwhDay`/`pvProducedDay` in index.js's `/api/stats/period` and the
  non-today branches of `/api/stats/overview`'s inline closures — the
  "today" live-trapezoid special case stays where it was, since that's
  genuinely route-specific data, not duplicated logic).
  `index.js` net −43 lines despite gaining an import; `roi.js` −6.
  Deliberately did NOT force `monthKwh`/`monthRows` (bulk month-fetch,
  used by week/month/year rollups) through the new single-day functions
  — different access pattern for a different problem, not the same
  duplication.
- **Verified behavior-preserving, not just "builds"**: captured
  `/api/stats/overview`, `/api/stats/period` (day/week/month/year),
  `/api/stats/top-days`, and `/api/roi` against the local dev DB both
  before (`git stash`) and after the refactor. Every FINISHED-day
  endpoint (period day/week/month/year, top-days, ROI's measured-savings
  series which stops at yesterday) came back **byte-for-byte identical**.
  The only diffs were in `/api/stats/overview`'s "today" figures, fully
  explained by real time passing (~a few minutes) between the two
  captures — not by the refactor.

## ROI BOM: two more "Extended" entries (2026-09-19, user request)

- User pasted a German eBay listing (title, price, Artikelnr./
  Bestellnummer, seller address) for a full Solarbank 4 Pro bundle, then
  — mid-turn, in a separate message — an Amazon-style listing (title,
  brand, price, no link) for mineral wool insulation, both "to the BOM
  second list which was not bought yet."
  - **eBay item**: gave only a bare `Artikelnr.` (127918005920), no URL.
    Per the standing "never guess URLs" rule, did not silently construct
    `ebay.de/itm/<item>` from it — asked the user first; they confirmed
    the exact URL themselves before it was used. `WebFetch` 403'd on it
    (eBay blocks non-browser fetches) — used the already-connected
    Chrome tab instead, which loaded it fine (logged into the user's own
    eBay session; read-only, no action taken), confirming title/price/
    seller match what was pasted and yielding a real product photo via
    `document.querySelector('img[src*="ebayimg"]')`.
  - **Insulation item**: no link at all, and no reliable identifier to
    construct one from (unlike eBay's numeric item-in-URL pattern, an
    Amazon product URL needs an ASIN, not given) — used an Amazon
    search-results URL instead, same precedent as the existing `PVMOUNT`
    entry. The product photo itself arrived as a direct paste in the
    conversation, not a link — found it via its file path over
    `~/.claude/image-cache/<session-id>/`, keyed on the same "[Image #N]"
    number the chat transcript referenced.
  - New entries `SOLIX4E5000` (€2,349.00) and `ROCKWOOL50MM` (€75.00),
    both `category: "extended"`/`excluded: true`, both with real
    downloaded/pasted thumbnails resized to the established 400px
    convention. `SOLIX4E5000`'s description flags that it's a whole-
    system bundle that would supersede, not stack with, the standalone
    `BP5000` entry already in the list.
  - Verified via the running dev server: `/api/roi`'s `totalInvestedEur`
    unchanged (both new rows excluded as intended), both thumbnails
    serve 200, both render correctly in the "Extended" card.

## Architecture roadmap item #2: extracted /api/stats/* into stats.js (2026-09-19, user: "continue now with the plan")

- Second item from the architecture review's roadmap: "extract
  `/api/stats/*` the same way ROI was extracted." Moved `/api/stats/
  overview` (~466 lines), `/api/stats/period` (~171 lines), and
  `/api/stats/top-days` (~31 lines) out of `index.js` into a new
  `server/stats.js`, using the exact `registerXRoute(app, deps)` shape
  `roi.js` already proved — `registerStatsRoute(app, {getMeterSn,
  getBatterySn, getLiveBattery})`, all three deps reusing the identical
  closures already passed to `registerRoiRoute`/`registerBatteryParamsRoute`
  at the index.js call site (same `poller`/`latestBattery` module state,
  just read through a getter instead of closed over directly).
  `index.js`: 1876 → 1171 lines (−705). `mondayOf`/`hourlyKwhFromRows`/
  `pvStoredTotals` moved with their only callers; `localDate` got its own
  local copy in stats.js rather than importing it back from index.js —
  same reason `roi.js` already keeps its own copy: index.js has top-level
  side effects (starts the server, background jobs) that would fire on
  import, so nothing extracted out of it may import back into it.
  Also dropped `getPvDailyDates` from index.js's db.js import list — it
  turned out to already be unused before this refactor even started
  (confirmed via `git show HEAD:server/index.js`), not something this
  change orphaned; fixed since it was directly in the block being edited.
- Mechanical transformation, not a rewrite: extracted the exact route
  bodies via `sed` from the file itself (not retyped), applied exactly
  three substitution patterns (`poller.snapshot?.meter?.sn ??
  getAnyDeviceSn()` → `deps.getMeterSn?.() ?? getAnyDeviceSn()`, the
  equivalent for `getBatterySn`, and `latestBattery ?? getLatestBattery()`
  → `deps.getLiveBattery?.() ?? getLatestBattery()`), then diffed the
  transformed block against the original to confirm those were the ONLY
  changes before ever writing the new file.
- **Verified behavior-preserving** the same way as roadmap item #1: full
  `git stash -u` before/after capture of `/api/stats/overview`,
  `/api/stats/period` (day/week/month/year), `/api/stats/top-days`, and
  `/api/roi` against the local dev DB. Every finished-day figure, ROI's
  full BOM, and ROI's measured-savings series (stops at yesterday) came
  back **byte-for-byte identical**; the only diff anywhere was one new
  hourly bucket in `overview`'s `today.bars` (a real hour boundary
  crossed between the two captures — expected) and an unrelated
  `/api/health` Modbus-connection timing blip. Also reproduced the CI
  smoke test locally against a genuine cold start (`PORT=3200 node
  server/index.js`, not `--watch`) — all three checks passed.

## Architecture roadmap item #3: shared usePolledResource hook (2026-09-19, user: "continue until you are done with all")

- Third item from the architecture review's roadmap: retire the
  independently hand-rolled fetch+useEffect+setInterval+error-state
  block that had been copy-pasted (with drifting small differences)
  across most tab components.
- New `web/src/usePolledResource.js`: `{data, error, loading, refresh,
  setData}` from one call. Two options earned their way in by actually
  being needed at a real call site, not spec'd in the abstract:
  - `envelope: false` — this API has two response shapes (a second,
    not-yet-fixed architecture-review finding): most routes return
    `{ok, data, error}`, but `/api/power-plan` and friends return the
    bare payload. Needed by Strategy/PowerPlanCard.
  - `keepLastGoodOnError` — once real data has loaded, a transient poll
    failure is swallowed instead of surfacing, for tabs whose render
    checks `error` BEFORE `!data` (so an unguarded failure would blank
    an otherwise-fine page over one missed poll). Needed by Welcome,
    which already had this exact behavior hand-written via a
    `hasData` ref — the hook just gives it a name and a second user.
  - `setData` is exposed deliberately: every mutation call site (ROI's
    baseline recompute, Strategy/PowerPlanCard's strategy/enable
    actions, Battery's refresh button) already pushes its own POST
    response straight into state instead of waiting for the next poll
    tick — the hook has to support that or every mutation regresses to
    an extra round-trip.
- **Migrated where it cleanly fit**: `BatteryTab.jsx`, `RoiTab.jsx`,
  `StrategyTab.jsx`, `PowerPlanCard.jsx`, `WelcomeTab.jsx`'s main poll.
  Strategy/PowerPlanCard was the literal duplicate the review called
  out — same endpoint, same 10s interval, two independent hand-rolled
  copies; now one hook, called from both (still two separate network
  requests, same as before — see below).
- **Real latent bug fixed as a side effect, not the point of the
  change**: `RoiTab.jsx`'s old code never called `setError(null)` on a
  successful poll — one failure would permanently wedge the tab behind
  its error screen even after the endpoint recovered. The hook clears
  `error` on every success by construction, so this self-heals now.
- **Deliberately left custom, not forced into the hook**:
  `Dashboard.jsx` (`Promise.all` of a required + a best-effort
  secondary fetch — asymmetric semantics per URL, doesn't map onto a
  single-resource hook without either a multi-URL variant nobody else
  needs or an awkward two-hook composition), `LiveTab.jsx` (three
  independently-cadenced concerns — 5s live+flow, 10s health, 60s
  today-profile — genuinely not "one resource, one interval"),
  `GraphTab.jsx` (parametrized windowed time-series fetching plus a
  live-tail append loop, a fundamentally different shape), and
  `WelcomeTab.jsx`'s secondary yesterday/week-so-far effect (a one-shot
  dual-fetch on mount, not polling at all). Forcing these into the hook
  would have made the code worse, not better — matching "generic
  control, reused and particularized," not "one hook for everything."
- **Not done, noted rather than silently skipped**: the hook dedupes
  *code*, not *network requests* — Strategy and PowerPlanCard still
  each poll `/api/power-plan` independently every 10s (2 requests, not
  1). A shared subscription cache (one timer/fetch per URL, fanned out
  to every subscribed component) would fix that too, but is a
  meaningfully bigger, riskier piece of infrastructure than what the
  roadmap item asked for ("a hook to retire duplicated boilerplate");
  left as a follow-up, not attempted here.
- Verified in a browser (dev server, power-plan controller disabled)
  across all 5 migrated call sites with real live data: Strategy tab
  (+ its embedded BatteryTab gauge), Live tab's Power Plan card
  (expanded, showing live decision state), ROI tab (tiles + chart +
  BOM), Welcome tab (briefing + the untouched secondary cards). Also
  spot-checked Dashboard (untouched) to confirm nothing else regressed.

## Architecture roadmap item #4: standardized the API response envelope (2026-09-19, user: "continue until you are done with all")

- Fourth item: `/api/live` and all four `/api/power-plan*` routes were
  the last holdouts of a three-shape inconsistency across this API
  (most routes: `{ok, data}`/`{ok, error}`; these five: the bare state
  object on success, `{error}` with no `ok` field on failure) —
  frontend code had to already know, per endpoint, which shape to
  expect before it could safely read a response.
- `server/index.js`: `/api/live` now `{ok: true, data: state}`; all
  four power-plan routes now `{ok: true, data: powerPlan.getState()}`
  on success, `{ok: false, error: msg}` on failure — matching
  `cloudRoute()`'s existing wrapper, the pattern this fix generalizes.
  `powerPlan.getState()`'s OTHER (non-HTTP) callers — `welcome.js`'s
  `getPowerPlanState` dep, `index.js`'s own `dischargeTolerancePct`
  read — call the controller method directly, not through the wrapped
  route, so they're unaffected by design.
- Frontend updates, one per real consumer (found by grepping every
  `/api/live`/`/api/power-plan` reference first, not by guessing):
  `LiveTab.jsx` (`if (l) setLive(l)` → `if (l?.ok) setLive(l.data)`),
  `PowerPlanCard.jsx`/`StrategyTab.jsx` (dropped the `envelope: false`
  the previous item's hook needed for exactly this inconsistency —
  no longer needed now that it's fixed — and their `enable`/
  `setStrategy` POST handlers unwrap `.data` before `setState`).
  `/api/power-plan/disable` was fixed too although unused by the
  frontend today (intentionally — see the Live tab comment) — it's
  still a real, documented endpoint, and leaving it on the old shape
  while its three siblings moved would just be a new inconsistency.
- Verified: raw `curl` confirmed both new envelope shapes; browser
  check (dev server, power-plan controller disabled) across Live tab
  (badges, flow diagram, Power Plan card) and Strategy tab; **exercised
  the POST mutation path directly** — clicked "House priority" then
  back to "Anker app" (safe: `enabled:false` means `tick()` never
  writes to the device regardless of strategy) — confirming the
  `setState(s.data)` unwrap works end-to-end, not just the GET path.
  Reproduced the CI smoke test against a genuine cold start; the
  `grep -q '"connected"'` check still passes unchanged since it matches
  on the literal field name regardless of nesting depth.

## Architecture roadmap item #5 (final): centralized the tariff fallback (2026-09-19, user: "continue until you are done with all")

- Fifth and last item: `TARIFF_EUR_PER_KWH` was read independently in
  five places across four files, with two different fallback values —
  `?? 0` in `stats.js`'s two cost-calculation sites, `?? 0.3` in
  `roi.js`, `roi-baseline.js`, and `welcome-sources.js`. If the env var
  were ever unset, Dashboard/period-stats would have silently shown €0
  costs while ROI/Welcome assumed 0.3 €/kWh — a real behavioral
  divergence between tabs that would only surface as "why do these two
  tabs disagree about money," hard to trace back to its cause.
- New `getTariff()` in `server/env.js` (the module that already centralizes
  *loading* the .env file — this extends it to centralize one specific
  *value* too). Fallback is `0.3`, not `0` — checked `.env.example`
  first, which documents `TARIFF_EUR_PER_KWH=0.30`: `0.3` is the
  project's own established convention, already the majority (3 of 5)
  of existing call sites, not a new choice invented for this fix.
  `stats.js`'s `?? 0` was the outlier being corrected, not the other
  way around.
- Updated `stats.js` (both sites), `roi.js`, `roi-baseline.js`
  (simplified `config?.tariff ?? Number(process.env.TARIFF_EUR_PER_KWH
  ?? 0.3)` to `config?.tariff ?? getTariff()` — same value, one less
  duplicated expression).
- **Deliberately left one site alone**: `welcome-sources.js`'s
  `parseWelcomeConfig(env = process.env)` reads `env.TARIFF_EUR_PER_KWH
  ?? 0.3` — already the correct value, so not actually part of the
  inconsistency. Every call site in the codebase calls it with no
  arguments (confirmed via grep), always defaulting to `process.env`,
  but the function is explicitly designed to accept a substitute `env`
  object — swapping that line for a `getTariff()` call (which always
  reads `process.env` directly) would silently break that override
  capability for a site that wasn't actually broken. Consolidating
  everything that reads the SAME way is the goal; collapsing a
  differently-shaped, already-correct pattern into the new helper
  isn't the same fix.
- **Verified via the same stash-based before/after method as the
  earlier items**: `/api/stats/overview`, `/api/stats/period`
  (yesterday), and `/api/roi` captured before and after against the
  local dev DB. Every tariff-dependent figure — `costs`, `byPeriod.week`,
  ROI's `savingsSoFarEur` and full `baseline` object — came back
  identical, because this account's real `.env` already sets
  `TARIFF_EUR_PER_KWH=0.3068`, so the fallback path (the only thing
  this change touches) was never actually exercised by the comparison
  — expected, and the right outcome: a fallback-only fix should be
  invisible until the env var is genuinely unset. Reproduced the CI
  smoke test against a cold start.
- This closes out the architecture review's 5-item roadmap (PRs #160,
  #162, #163, #164, and this one) — see the "Architecture review" entry
  above for the original audit and the artifact it was published as.

## Dashboard channel audit (2026-09-15)

- **Uniform per-day channel split, NO double booking** (verified numerically
  against raw DB + cloud): `pvKwh(day)` = PV direct-to-home; `battKwh(day)` =
  CELLS-only discharge. **The cloud battery day-trend `power` series IS
  cells-only** (09-14: cloud 0.41 ≈ local cells 0.34, NOT the 2.66 inverter
  output) — it never overlaps the PV channel. For today the cloud series
  lags, so today's cells = live trapezoid `discharge − pvToHome` (substituted
  into the week/month/year sums + bars). The solarbank `charge_total` /
  `discharge_total` scalars are CUMULATIVE counters — useless for daily
  history (7.62 "today" vs actual 1.08); the 20-min series + pv_daily are
  the online-account history.
- Today tile has a 4th row **"To battery"** (`battInKwh` = PV→battery,
  `min(pv_w, charge_w)` trapezoid) — informational, **never gets €**: those
  savings are booked when the energy comes back as cells discharge.
- **pv_daily pollution bug (fixed)**: `getBatteryHistory(sinceMs)` ignored
  its end argument, so `pvKwhForDay(X)` integrated X→now and every rollup
  re-write inflated yesterday's row with the following days (proved by exact
  arithmetic: 3.69 = 0.54 + 2.32 + 0.83). Fix: `getBatteryHistory(sinceMs,
  untilMs)` honors the end bound; `rollupPvDaily` recomputes YESTERDAY only
  (day-before would shrink as its early samples hit the 48 h prune). The
  corrupted 09-11/12/13 rows were unrecoverable (raw samples pruned) and
  were DELETED — PV history starts clean at 2026-09-14.
- Tiles UI: equal heights (stretch chain through FlipTile + flex column,
  money footer pinned via `margin-top: auto`), uniform right column (kWh
  over €, `.src-kwh`/`.src-value` column). **`.back-bars` must stay
  `position: absolute; inset: 0`** inside `.flip-back` (relative+overflow
  hidden): ECharts writes its measured pixel height inline, and as normal
  flow content that feeds back into the grid row height and grows without
  bound (seen: 120 px → 4 812 px runaway).
- Past periods (`/api/stats/period`): pvKwh from `pv_daily.to_home`,
  bars carry the pv segment (BackBars already rendered it, data was 0).

## Consumption-by-source tiles (2026-09-12)

- The Dashboard contains ONLY this section (old tiles — totals row, day
  profile, week/month/year kWh bars, battery SOC tile — removed 2026-09-13;
  `DayTile`/`KwhBarsTile`/`MiniChart` deleted, git history has them).
- 4 period cards (Today/Week/Month/Year) × 4 values (house total, from grid,
  from battery, from PV — chart colors, spartan).
- **Flip side**: stacked kWh bars per bucket (`web/src/dashboard/BackBars.jsx`)
  — Today = 30-min buckets from the profile, Week/Month = per day (cloud month
  rows + battery day-trends), Year = per month (battery summed from day-trends,
  ~365 local queries per call). ECharts axis tooltip shows the day's split.
  Data: `byPeriod.*.bars` in `/api/stats/overview`.
- **Time navigation**: ‹ › in each card's title row (`/api/stats/period?
  type=day|week|month|year&offset=N`, offset ≥ 1; offset 0 = overview data).
  Day = that date's cloud day-trend (20-min bars), week = rolling 7-day window
  shifted by whole weeks, month/year = calendar. `hasData`/`hasEarlier` stop
  navigation at the data edge (`getEarliestCloudDay`, meter linked 2026-09-06
  — e.g. August/2025 are unreachable). Buttons `stopPropagation` (no flip).
  From `/api/stats/overview` → `byPeriod`: today from the `flows` trapezoid,
  week/month battery from the battery's cloud day-trends (`disKwh`), year
  battery = day-trend sum (complete — battery is new). Accounting: house =
  grid import + battery discharge + PV **direct-to-home** (PV→battery counts
  later as battery, no double counting).
- **PV is 0 beyond today**: `pv_w` samples live only 48 h and the cloud has
  no PV channel — once panels exist, week/month/year PV needs a daily-rollup
  table (add it when panels arrive, not before).
- Replaced the redundant "Home today"/"PV today" tiles.
- Each source row also shows € (`gridEur` spent, `battEur`/`pvEur` "saved" =
  avoided grid import at the same tariff — same grid-charged-battery caveat
  as `costs.batterySavingsToday`).

## Second page: overview dashboard (epic #8, done 2026-09-09)

## Live-tab shell + version (2026-09-11)

- 4-tab shell in `App.jsx` (Live/Graph/Dashboard/History, hash-routed).
  Live (`web/src/live/LiveTab.jsx`), Graph (`web/src/graph/GraphTab.jsx`) and
  Dashboard (`web/src/dashboard/`, unparked 2026-09-11: totals + cost tiles,
  day profile, week/month/year kWh bars, battery SOC tile) are implemented;
  History is a placeholder, `SiteInfo.jsx` still parked under
  `web/src/parked/` (not bundled).
- App version comes from the ROOT `package.json` via `define: __APP_VERSION__`
  in `web/vite.config.js`, shown discreetly as `.app-version` in the header.
  Bump the root version when the app changes. The Dockerfile's webbuild stage
  must `COPY package.json /app/package.json` for this (it only copies `web/`).
- Details phase/PV cards (`.phase-cards`) render at ALL widths (wrapping row
  on desktop, stacked on phones) — they were `display:none` above 600px after
  the details table was removed, which emptied the section on desktop.
- `nav` wraps (`flex-wrap`) and phone buttons are compact so nothing forces
  horizontal scrolling.

## AI Welcome tab (2026-09-12)

- 5th tab "Welcome" is the DEFAULT route. `GET /api/welcome` (server/welcome.js)
  gathers deterministic facts → ONE OpenAI-compatible AI call
  (`response_format: json_schema`), **at fixed local slots 6:00–22:00 every
  2 h** (9 calls/day, each updated with the day's actuals: localTime +
  pvProducedTodayKwh in the context; stale = older than the most recent slot
  boundary), deterministic fallback (`aiPowered: false`, 15-min self-heal TTL)
  when the AI is down. A background scheduler (45 s after startup, 1-min tick)
  refreshes at the slots — opening the tab never waits for the AI. The prompt
  adapts to the slot: morning = day ahead, afternoon = progress + remaining,
  evening = wrap-up + tomorrow. Manual ↻ refresh stays on demand.
- **`/api/welcome` never blocks the client**: fresh cache → instant; stale
  cache → instant `stale: true` + background refresh (fire-and-forget); only a
  cacheless cold start waits. (The old blocking wait for a flaky AI call was
  the recurring "Preparing your briefing…", 2026-09-15.)
- **AI call hardening** (Kimi Code endpoint latency varies 1 s…>30 s): 60 s
  timeout, retry json_schema → json_schema → json_object before the
  deterministic fallback (json_object alone often answers off-schema).
- **Background-first data model (2026-09-14)**: the server always pulls —
  meter Modbus loop + unconditional 10 s `scen_info` (6 calls/min, inside the
  ~10-12/min guideline; carries live grid values via `grid_info` when Modbus
  is down) + MQTT on top. Clients just read what's in memory/DB; there is NO
  client-presence gating anymore.
- Config (`.env`): `HOME_ADDRESS` (geocoded once via Nominatim, cached in the
  `welcome_store` KV table), `PV_PEAK_KWP`/`PV_ORIENTATION` (16-point cardinal,
  mapped to PVGIS aspect = compass−180)/`PV_TILT_DEG`/`PV_PANEL_TYPE`,
  provider-agnostic `AI_API_KEY`/`AI_BASE_URL`/`AI_MODEL`/`AI_LANGUAGE`
  (Kimi Code subscription endpoint `https://api.kimi.com/coding/v1`, model `k3`
  — a `sk-kimi-` key does NOT work on `api.moonshot.ai`). `TARIFF_EUR_PER_KWH`
  is reused for savings.
- Data: Open-Meteo (sunrise/sunset, sunshine hours, radiation, 7-day) and
  PVGIS `PVcalc` (monthly kWh for the exact setup, cached 24 h) are free and
  keyless. Consumption averages come from `cloud_history` month/year rows;
  start-of-day SOC = first `battery_snapshots` row after sunrise.
- The PV system is PLANNED (2×500 W, SSW, 17° ≈ 1048 kWh/kWp/yr per PVGIS —
  ~6% below optimal): production figures are estimates, not measurements.
- Server owns ground truth (sun times, temps, start-of-day snapshot); the AI
  only interprets. `welcome_store` KV rows are disposable cache.
- The system prompt encodes the **Self-Consumption priority** (from the
  Solarbank manual): PV → house first, surplus → battery, grid last. Consumption
  averages feed it CLEAN data: 0-filled pre-link days (`importKwh <= 0`) and the
  always-partial linking day are excluded — otherwise the AI reasons against a
  bogus ~0 baseline and inverts the house/battery split.
- **Voice Q&A** (🎤 in the header, `web/src/components/AskButton.jsx`): browser
  `SpeechRecognition` STT → `POST /api/ask` → ONE structured AI call corrects
  the transcript AND answers (`{correctedQuestion, answer}` json_schema), fed
  with the welcome context + live grid power (`getLivePower` dep). Answer shows
  in a **modal overlay** (`.ask-backdrop`, tap outside/× to close) and is
  **read aloud immediately** (`SyncedSpeech` autoPlay) with the text **written
  word-by-word at the voice's pace** (only spoken words visible, current one
  highlighted via `onboundary`; full text stays after the reading ends). The
  prompt keeps answers SHORT (2-3 sentences, on-subject) and makes the AI say
  it doesn't know for off-topic/answerless questions (home-energy scope only).
  **Dead-man auto-close**: 3 s after the reading ends the overlay closes;
  every tap on it re-arms the 3 s (no speech support → timer starts at once). Speech control is shared (`speakText`/`stopSpeech` in
  `SpeakButton.jsx`) so the button state tracks auto-started playback.
  Mic-denied and no-key states have friendly errors; STT-less browsers hide
  the button. Plain-HTTP LAN origins get NO mic prompt (secure-context rule —
  `chrome://flags#unsafely-treat-insecure-origin-as-secure` is the workaround).
- **Read-aloud (TTS)**: every Welcome tile has its own 🔊
  (`web/src/components/SpeakButton.jsx`) reading only that tile's content —
  browser `speechSynthesis` (the **Kimi API has no TTS/ASR**, so nothing
  server-side). One utterance at a time across all buttons (starting one
  stops the current), ⏹ while speaking, cancels on unmount, prefers a Google
  en-* voice (Android Chrome), stopPropagation + corner-positioned
  (`.speak-corner`) so tiles don't flip.
- **Open-Meteo `shortwave_radiation_sum` is MJ/m², not kWh/m²** — the context
  divides by 3.6 into kWh/m². That unit trap cost a fix round.
- Cold start with Open-Meteo down → generic error state (no partial render);
  bookend cards show SOC as text, not bars (spec amended).
- **Restructured into Today/Week groups, Production+Savings folded in, tiles
  made more animated (2026-09-16, user request)**: was 9 tiles (hero,
  weather, start-of-day, Production, end-of-day, yesterday, This week,
  month, Estimated savings) with production/savings standing alone. Now 10:
  hero, weather (unchanged, but animated — see below), then Today as 3 cards
  (start / **Right now** / end) and Week as 3 cards (**This week so far** /
  **what's coming** / **week estimate**), yesterday, month. Production
  numbers moved into "Right now" (`production.todayKwh`, was its own card);
  today's savings moved into "How today will end"
  (`endOfDay.estimatedSavingsEur`, NEW field); the `savings` schema object
  is gone entirely. `week.statement` (one generic blob) split into
  `week.upcoming` (forecast-driven, ONLY days still ahead — the prompt is
  explicit that today/past are out of scope here) and `week.estimate` +
  `estimateKwh`/`estimateEur` (a projection through Sunday, not a recap).
  "This week so far" is deliberately NOT part of the AI schema — it's a new
  deterministic component (`ThisWeekSoFarCard`, mirrors `YesterdayCard`)
  reading `/api/stats/overview`'s `byPeriod.week` (now calendar-week
  aligned, see the Dashboard bar-chart fix entry above) — measured
  "so-far" facts don't need an AI guess, and future days in that data are
  already 0 so the total is correctly partial without extra logic.
  `today.statusQuo` is a NEW schema field: the prompt requires present-tense
  language describing THIS EXACT MOMENT (battery.socNow/pvNowW/etc.), not a
  recap or forecast — verified against a real AI call; it correctly said
  "0 W, no solar, no charging" in the evening rather than restating the
  day's totals. Animation (CSS only, `prefers-reduced-motion` respected
  throughout): the sun-rise/set arc now draws the ELAPSED portion
  (sunrise → now) as a warm gradient stroke over the plain track — a live
  read of how much of today's daylight has passed, not just a static
  diagram — plus a pulsing glow behind the current-time marker; the weather
  icon has a slow breathing scale animation; the weather card got a subtle
  warm-tinted gradient background (still within the existing dark palette);
  "Right now" gets a small orange-accented border and a pulsing green
  live-dot next to its heading, visually setting it apart from the
  measured/predicted cards around it.

## Responsive design (epic #13, done 2026-09-10)

- Breakpoints: phone ≤600px, tablet ≤1024px; 44px touch targets on
  `pointer: coarse`; fluid `.app` container.
- Live page: 2-col card grid on phones; `.phase-cards` stacked column.
- Main chart: height is CSS-driven (`.chart-box`: 340px desktop, 240px phone,
  `calc(100dvh - 100px)` on landscape phones ≤500px high) so rotation resizes
  via the chart's ResizeObserver — do NOT set the height inline in JS again.
  Landscape phones also compact the page chrome (non-sticky header, 32px
  buttons, hint hidden): `dvh` already excludes the browser toolbars, so the
  old fixed `170px` subtraction shrank the chart to a ~130px strip (fixed
  2026-09-11 after headless-Chrome measurement: innerHeight ≈ 303 on an
  844×390 screen).
  Legend `type: "scroll"`, `hideOverlap: true` on axis labels; touch
  pinch/drag zoom is native in ECharts inside dataZoom.
- Tiles: period grid uses `minmax(min(320px,100%),1fr)` so it never overflows.
- **CSS comments are `/* */` only** — a `//` comment once silently swallowed
  the `.tiles` rule (tiles rendered full-width stacked).
- **Media-query overrides must come AFTER (or out-specify) the base rule**:
  the phone `.card { min-width: 0 }` sat BEFORE the base
  `.card { min-width: 180px }` in the file and lost the equal-specificity
  tie → cards forced a 465px layout viewport on phones ("Live tab zoomed
  in", fixed 2026-09-13 with `.cards .card`).

## Previous: overview dashboard (epic #8, done 2026-09-09)
- Two pages via state-based nav in `App.jsx` (no router): **Live** (original
  content) and **Dashboard** (`web/src/dashboard/`).
- `GET /api/stats/overview` — single aggregate call for all tiles: today's
  kWh (30-min buckets, local samples + cloud anchors merged like
  `/api/timeseries`), day profile, week (from month rows), month, year
  (cloud_history). Never calls the cloud directly.
- Tiles: totals row (Now/Today/Week/Month/Year kWh) + period tiles
  (`DayTile`, `KwhBarsTile` shared for week/month/year, `MiniChart` shared
  ECharts wrapper).
- **Anker week queries must start on Monday** (calendar week Mon→Sun);
  arbitrary 7-day spans fail with `-1 Failed to request`.
- GitHub Project #18 + epic #8 track this; stories #1–#7 each got one commit.

## Graph tab: y-axis zero floor, round labels, span persistence (2026-09-20, user reports)

- **Disproportionate stacked areas at 1h/6h zoom** — user screenshot showed
  Grid dominating and PV/Battery looking tiny at 1h, but proportionate at
  12h+. Root cause: `yAxis.scale: true` let ECharts pick a tight non-zero
  floor (e.g. ~300 W) at high zoom, clipping the bottom of the first
  stacked layer (Grid) and visually inflating the layers stacked above it.
  Verified the underlying data/derivation math was correct the whole time
  (traced `pvHomeOf`/`homeOf` against real `/api/timeseries` rows — summed
  to the exact Home line, to the decimal) before touching any code, since
  the first hypothesis (a battery-priority ceiling issue) turned out wrong.
  Fix (`web/src/graph/GraphTab.jsx`): dropped `scale: true` entirely —
  ECharts' plain default axis already always includes zero, which is both
  the fix AND gives round "nice number" tick labels for free (the
  scale-mode axis exposed raw data extrema like "2453.41 W" as a label).
  `axisLabel.formatter` also rounds explicitly, and `splitNumber: 3` cuts
  the tick count so the axis reads at a glance instead of 6+ crowded
  labels. The signed Battery chart (discharge +, charge −) still extends
  below zero correctly since nothing forces a fixed range.
- **Span resets to 24h on every tab switch** — `GraphTab` unmounts whenever
  the user leaves the tab (`App.jsx`'s conditional render, not
  `display:none`), so component state alone can't survive a return visit.
  Moved the per-graph selected span (`savedSpanMs`, one slot per graph)
  to module scope — survives remounts for the session, resets only on a
  full page reload. `activeArr`'s initial `useState` and the initial
  `unit.setSpan()` call both read it; `setSpan()` and the `datazoom`
  handler's shortcut-match both write it.
- **`from=NaN` timeseries requests looping every 5s** (console-error report,
  same session) — `visibleWindow()` read the chart's dataZoom
  `startValue`/`endValue` with only an `!= null` check, which let a stray
  zoom/pan gesture on an axis with no data extent yet (right after mount,
  before the first load resolves) hand back `NaN` — and since the live
  tick's `setWindow(Date.now() - width, Date.now())` reuses the previous
  window's width, one `NaN` self-perpetuates forever. Fixed by requiring
  `Number.isFinite` in `visibleWindow()`/`setWindow()`, treating a
  corrupted zoom state as "no window yet" instead of a real `[NaN, x]`
  range.

## PV history beyond 48h: cloud day-trend, not just a daily average (2026-09-20, user reports)

- User: 30d zoom on Power Production only showed data from the last ~2
  days. Confirmed via `/api/timeseries`: PV goes null before the exact
  48h `RETENTION_MS` cutoff (`server/db.js`) for `battery_snapshots` —
  unlike Grid, PV had no fallback at all once local samples age out,
  because the cloud has no PV channel *for the week/month/year rollup*
  endpoints (existing note, still true for those).
- First fix: a `pv_daily`-based flat daily-average post-pass in
  `/api/timeseries` (`produced_kWh × 1000 / 24` for any bucket still null
  after the normal passes) — `pv_daily` is already kept forever (unlike
  `battery_snapshots`) and backs the Dashboard/ROI/top-days.
- **User pushed back with real evidence**: "in the Anker app I can see the
  whole production back to 13.09 and it looks accurate enough" — a fair
  challenge, since a flat line is a coarser answer than what the user
  could already see elsewhere. Went looking for a better source rather
  than defending the flat average, and found one already half-built:
  `cloud_pv_history` (site-level `solar_production` energy_analysis, see
  the 2026-09-16 entry above) is backfilled 30 days by
  `catchUpBatteryPvHistory()` on every startup, and — checked directly
  against the local db — already holds a REAL 20-min production curve
  (2026-09-13 shows a proper day/night shape peaking ~504 W at 14:00, not
  a placeholder). It just wasn't wired into `/api/timeseries`.
  Added it as **Source 2b**, mirroring the exact pattern already proven
  for Grid's/Battery's cloud day-trend anchors in the same route (only
  fills buckets local samples haven't reached, skips still-open 20-min
  intervals, lets the existing anchor-interpolation pass connect the
  points). The `pv_daily` flat-average post-pass stays as a last-resort
  fallback for anything even the cloud history doesn't cover (older than
  `BACKFILL_DAYS` (30), or a day the backfill loop broke off on after a
  rate limit).
- **Retention clarification (user question)**: `BACKFILL_DAYS` is only how
  far the *startup catch-up* looks back to fill gaps — `cloud_history`/
  `cloud_pv_history`/`pv_daily` themselves have NO prune/delete logic at
  all (only `snapshots`/`battery_snapshots`/`cloud_grid_snapshots` get
  pruned, all on the 48h `RETENTION_MS`). Confirmed the live account's
  `cloud_pv_history` already holds 34 days (back to 2026-08-17), more
  than `BACKFILL_DAYS` — it just accumulates one more day at a time via
  `syncCloudHistory`'s ongoing today+yesterday refresh, forever.
- User also proposed a one-time full wipe-and-repopulate of the db from
  the cloud; talked through it instead of doing it — the gap-only catch-up
  already self-heals on every restart without needing one, and a full
  repopulate would both discard higher-fidelity local raw samples in
  favor of the cloud's coarser 20-min average AND risk repeating the
  2026-09-16 rate-limit trip (bursting requests instead of the existing
  6s-spaced, gap-only backfill).

## ROI BOM: real product photos + planned electrical protection (2026-09-20, user requests)

- Replaced the eBay Solarbank 4 E5000 bundle's placeholder photo (a broken
  scrape — an unrelated red logo, not the product) with the real photo,
  added one for the Power Dock entry added the same session, and fixed
  the true root cause of why the swap wasn't visible: `/api/roi/image/
  :asin` served every photo with `Cache-Control: public,
  max-age=31536000, immutable` — correct for a URL that never changes
  content, wrong here since these files DO get replaced in place with no
  content hash to bust the cache. A browser that had already fetched the
  broken image would never even revalidate for a year. Dropped
  `immutable`, cut `max-age` to 1h; `res.sendFile`'s default ETag/
  Last-Modified still makes a routine revalidation a cheap 304.
- Added two more `extended`/planned-list entries (excluded from ROI cost,
  per user confirmation these aren't part of the installed single-phase
  system): ABB S203-C32 3-pole breaker (400V/32A/6kA, €39.90) and ABB
  F204 A-40/0.03-L 4-pole Type A RCD (400V/40A/30mA, €30.39) — three-phase
  protection ahead of a possible future Power Dock/Multisystem upgrade.

## house_priority discharge-floor hysteresis + PV passthrough at the floor (2026-09-21, user-caught before production)

- User walked through `dischargeToTarget()`'s code with me and asked: since
  the floor check was a bare `soc <= effectiveFloor` threshold with no
  hysteresis, could this yoyo the same way the (already-fixed)
  `battery_priority` ceiling once did? Yes — confirmed it's the identical
  failure mode as the 2026-09-17 `CHARGE_RESUME_HYSTERESIS_PCT` incident
  (unit's own standby/BMS draw, or a brief PV dip, ticks SOC back and forth
  across a bare threshold), just never fixed on the discharge-floor side.
  Traced it through rather than assuming; user then proposed the fix
  approach and asked to also decide time-based vs. percentage-based for
  the resume wait — went with percentage (`DISCHARGE_RESUME_HYSTERESIS_PCT`,
  default 3, mirrors `CHARGE_RESUME_HYSTERESIS_PCT` exactly): a timer
  either resumes too early on a cloudy day (SOC barely recovered) or holds
  too long on a sunny one, where percentage directly encodes "meaningfully
  recovered."
- Second, related fix surfaced during the walkthrough: at the floor,
  `dischargeToTarget()` returned a hard `0` — but that `0` is the
  Solarbank's single inverter-output preset, sourced from EITHER PV or
  cells by the device itself, so it was blocking legitimate free PV
  pass-through too (forcing 100% grid draw even when PV alone could
  already cover some or all of demand without ever touching the battery).
  Floor mode now returns `passthroughOnly(args)` instead — capped at
  current PV, so it can never pull from cells, but still uses PV when
  available.
- Implementation (`server/power-plan.js`): `dischargeToTarget()` now takes
  the whole `args` object (needs `pvW` for the passthrough call, which it
  didn't receive before) and latches `this.holdingAtFloor` exactly like
  `computeBatteryPriority()` already latches `this.holdingAtCeiling` — set
  on `soc <= effectiveFloor`, cleared only once `soc >= effectiveFloor +
  DISCHARGE_RESUME_HYSTERESIS_PCT`. Both `holdingAtCeiling` and
  `holdingAtFloor` are transient (not persisted across restarts), same as
  the existing ceiling latch. Surfaced `holdingAtFloor`/
  `dischargeResumeHysteresisPct` in `lastDecision` for parity with the
  ceiling fields, though no UI was built around it (not asked for).
- Verified with a standalone dry run (no live hardware touched — this
  writes real commands to the real battery, so trace-tested the pure
  function instead): fed `dischargeToTarget()` a SOC sequence wobbling
  12→14→12→13 across the old bare boundary (floor 10%, tolerance 3% ->
  effectiveFloor 13%) with pvW=50 — confirmed it stays latched at
  target=50 (passthrough) the whole time instead of flipping to
  target=400 on every uptick, then correctly resumes full discharge only
  once SOC actually reaches 16% (effectiveFloor + 3), and correctly
  re-latches on a real subsequent decline back to 13%.

## Graph tab: robust axis cap for rare spikes (2026-09-21, user report + best-practices research)

- User screenshot: Home Power Usage at 1h zoom, a brief transient spike to
  ~2500 W stretched the y-axis so far that the normal ~200-800 W variation
  got squashed into a thin band near the bottom — "does not look ok,"
  asked to research outlier best practices rather than just guess.
  Searched (see chat) — the applicable technique for a live monitoring
  line/area chart (not a static analytical one, where you'd remove/smooth
  data) is **visual trimming with markers**: cap the axis at a robust
  (not raw-max) bound and flag that a point exceeds it, rather than a log
  scale (breaks the stacked-area metaphor entirely, and doesn't handle
  Battery's signed data) or dual axis (an explicit anti-pattern).
- `robustCap()` (`web/src/graph/GraphTab.jsx`): 98th percentile of the
  window's per-graph "envelope" series (`home` for Home Power Usage, `pv`
  for Power Production, `battCells`/`-battChgNeg` independently for
  Battery's signed sides) × 1.15 headroom, rounded up to the nearest 50 W.
  Self-correcting by construction — a genuine sustained peak (many points
  near it) barely moves the 98th percentile vs. the true max, so ordinary
  windows are untouched (`robustCap` returns `null`, axis stays on
  ECharts' default auto-scale from the earlier zero-floor fix); only a
  narrow 1-2-point transient gets excluded from the percentile and thus
  capped.
  Computed in `applyRows()` (needs the raw row array for the percentile,
  unlike the axis `min`/`max` callbacks used before, which only ever see
  `{min, max}`) and applied via `chart.setOption({yAxis: {max, min}})` —
  must always pass both explicitly (`null` when no outlier) since a
  merge-style `setOption` leaves a previously-set bound in place if the
  key is simply omitted on a later call.
  The clipped-off value isn't lost: a new `clippedArr` state renders
  "· peak 1379 W (off-scale)" next to the existing avg/resolution line
  (both high and low shown for Battery, e.g. "457 W / -691 W") whenever
  capping is active for that graph's current window — the "marker" half
  of the researched technique, so a flat-topped line reads as "there was
  a spike here" instead of looking like a rendering glitch.
- Verified live against the real backend (proxied dev server): 1h view
  reproduced the exact reported scenario (spike to 1379 W, axis capped at
  1100 W, "off-scale" note shown, normal 0-600 W variation clearly
  readable); 24h view showed several clipped spikes with the same
  flat-top-plus-note pattern; Battery's dual-sided cap confirmed correct
  with both a positive and negative outlier clipped simultaneously.

## Battery UI: multi-battery-ready vertical stack + zone labels (2026-09-21, user request)

- User: enhance the Strategy tab's battery UX, "think that it will soon
  come a second one" — display multiple batteries vertically, and check
  battery UI/UX best practices generally. Researched (see chat, two
  searches — general battery dashboards, then home-storage-specific):
  color-zone thresholds and time-remaining ETAs were already implemented
  here (this component was already fairly close to best practice, not a
  rebuild); the one gap was that SOC zones were communicated by gauge-fill
  color ALONE, no text/icon naming the zone.
- Split `BatteryTab.jsx` into `BatteryCard` (presentational, one battery —
  everything the old single-battery component rendered, now with its own
  name/SN header instead of relying on a single shared page-level stamp)
  and `BatteryTab` (fetch + map). `GET /api/battery/params` only returns
  ONE battery's `{live, config, features, constants}` today — no second
  physical battery exists to design a real multi-battery payload around
  yet. Rather than invent one speculatively, `BatteryTab` reads an
  optional `data.batteries` array first and falls back to treating the
  current single-battery response as a one-item list — so adding a real
  second device later is a backend data change only, zero frontend
  changes needed. `forceRefresh()` stays single-endpoint (no per-device
  `sn` param exists server-side) — noted as needing revisiting once a
  second device is real, not solved speculatively now.
- New `.battery-list` (flex column) stacks cards vertically — chosen over
  side-by-side because (1) each card already needs real width for its
  gauge's three threshold labels (min/floor/max) plus the collapsible
  parameter cards below, squeezing two side by side would crowd both on
  anything but a wide desktop, and (2) multi-device dashboard guidance
  favors per-device identity over density here — users check "which
  battery is doing what" one at a time, not comparing two gauges in one
  glance the way you would two KPI numbers.
- New `.batt-gauge-zone` badge: "Full"/"Low" text next to the percentage,
  shown only for the two zones actually worth calling out (near-full,
  low) — matching "status ships with an icon/label, never color alone."
  Colors match the gauge fill's own `lvl-full`/`lvl-low` gradient, so it
  reads as the same signal restated in text, not a new one.
- Verified live against the real backend: card renders its own
  "h-battery · APCN900E26200204" header, gauge/ticks/status/ETA all
  intact, "Battery information" toggle still expands/collapses correctly
  with Configuration and Status unchanged (dropped the now-redundant
  "Device" row from Status, since name/SN moved to the card header).
- **Follow-up same day: "so no beautification? I see no change"** — fair
  hit. The multi-battery-readiness PR above was structural (invisible
  with one battery at a non-extreme SOC); it didn't actually make the
  gauge look better. Went back to the loaded `dataviz` skill's own specs
  rather than eyeball it:
  - **Hero figure, ≥48px** ("the data is the only thing allowed to be
    loud") — the SOC percentage was 1.6rem (25.6px), easy to miss next to
    the surrounding chrome. Now 3rem (48px) desktop / 2.1rem (33.6px)
    phone; grew `.batt-gauge-body` 76px → 92px (60px → 76px phone) to
    give it room without cramping the kWh subtitle.
  - **Meter spec**: "the unfilled track is a lighter step of the SAME
    ramp as the fill... so state reads across the whole bar." The track
    was a flat neutral (`#101418`) regardless of level — now
    `.batt-gauge-body`/`.batt-gauge-cap` both take the `lvl-*` class too,
    tinted to a lighter step of that level's own gradient (e.g. mid/orange
    now tints the WHOLE gauge amber, not just the fill), with a matching
    tinted border. Deliberately did NOT add glow/shadow decoration on top
    — the skill's framing is "quiet, considered... a few fixed specs," so
    the fix is making the data (number, fill-vs-track) louder, not adding
    ornamental effects around it.
  - Verified live: at 40% (`lvl-mid`), the gauge is now unmistakably
    tinted amber end-to-end with a genuinely hero-scaled "40 %", vs. the
    previous flat-dark-track-plus-small-number look; details panel and
    tick labels below unaffected.

## Grid target 100→25 W + lag-deviation metrics on the Dashboard (2026-09-21, user request)

- User: "reduce ... the amount which I get from the grid to 25W" under
  house_priority, and — because the device/cloud lags real demand changes —
  measure how much is ACTUALLY sent to the grid when demand drops (preset
  briefly too high) and how far the grid import deviates above the target
  when demand rises (preset briefly too low), "put it in the dashboards."
- `GRID_TARGET_W` default 100 → 25 (`server/power-plan.js`), now
  `export`ed so the stats side uses the exact same number the controller
  aims for rather than a second env read. Also affects battery_priority's
  hold-phase ceiling (`demandW - GRID_TARGET_W`), same constant by design.
  `.env.example` updated (`GRID_TARGET_W=25`; also fixed the stale
  `DISCHARGE_TOLERANCE_PCT=4` → 3, matching the code since 2026-09-19).
- New `gridTracking` block in `/api/stats/overview`
  (`gridTrackingForWindow()`, `server/stats.js`): the route's existing
  `today.exportKwh` comes from 30-min bucket AVERAGES, which dilute or
  outright cancel the seconds-to-minutes lag spikes this feature is about
  — so these metrics integrate the RAW ~5 s local samples
  (`getSnapshotRows`, signed `grid_total`) with `cloud_grid_snapshots`
  rows as the meter-down fallback, cloud rows filtered to minutes with no
  local sample so the merge never double-counts. Same trapezoid + >30 min
  gap-skip policy as everywhere else. Per window: `exportKwh`/
  `exportPeakW` (trapezoid/peak of `max(0, -gridW)`) and `overTargetKwh`/
  `overTargetPeakW` (same for `max(0, gridW - GRID_TARGET_W)`), plus
  `coveragePct`. Served for today and yesterday (both fit the 48 h raw
  retention).
- Dashboard: new "Grid tracking · target ≤ N W" card
  (`web/src/dashboard/Dashboard.jsx`, `.gridtrack-*` CSS) fed by the
  existing overview poll — Today/Yesterday side by side, "exported" in the
  established PV green and "above target" in grid orange, each
  `X.XX kWh · peak NNN W`; amber `.src-gap-note` when a day's sample
  coverage < 90%. No new endpoint, no new fetch cycle.
- **Same-day follow-up: renamed to "Lag losses" (user couldn't parse the
  original wording)** — the numbers were already the two losses the user
  asked for, but "exported"/"above target" didn't read as losses. Card is
  now titled "Lag losses · target N W from grid" with a one-line caption
  ("energy misplaced while the device catches up after demand changes (~1
  min reaction lag)"); rows renamed "pushed to grid" (demand dropped
  faster than the device reacted) and "extra from grid" (import above the
  target while the device was still ramping up), each with a hover title
  spelling out that exact meaning. Display-only change, same underlying
  `gridTracking` payload.
- **Same-evening removal (user: "this is wrong — get rid of the new tile,
  leave it like this for now")**: the "Lag losses" tile (`GridTrackingCard`/
  `GridTrackPeriod` in `Dashboard.jsx` + the `.gridtrack-*` CSS) was removed
  from the Dashboard entirely — frontend only. The backend `gridTracking`
  block in `/api/stats/overview` (`gridTrackingForWindow`, stats.js) stays
  in the response, currently unused by any UI: it's the verified raw-sample
  measurement (export kWh/peak, over-target kWh/peak, coverage per today/
  yesterday) to build on whenever the lag-losses idea comes back — likely
  needing controller-attribution (only count moments where the plan was
  actively trying to hold the target) rather than the meter-truth approach
  the removed tile used, per the caveat already noted in the entry above.

## Graph outlier cap: dual threshold, not percentile-only (2026-09-22, user report)

- User: "if most of the values are about 100 and there is 1000 then that one
  is an outlier. but if most of values are 0 and there is a 100 or 200 this
  is not an outlier." Verified the bug against live 24h data:
  `robustCap()` (web/src/graph/GraphTab.jsx) capped at `p98 × 1.15`
  REGARDLESS of absolute magnitude, so a near-zero-baseline window (e.g. PV
  overnight / battery at rest) with a brief legit 150 W value produced
  `cap: 0` — the axis flattened to zero and hid real data entirely. Same
  mechanism was also over-capping normal variation on the live window
  (battCells max 499 capped at 400, charge max 691 capped at 550 — deltas
  of ~150-210 W are ordinary swings, not outliers).
- Fix: a spike is an outlier only when it beats the typical range by BOTH
  tests — `rawMax - p98 >= MIN_OUTLIER_DELTA_W` (300 W, deliberately above
  the user's "100 or 200 over 0" case) AND `rawMax >= p98 ×
  MIN_OUTLIER_RATIO` (2, so e.g. a 900 W peak over a 500 W baseline —
  normal house variation — stays uncapped). Cap itself gets a 50 W floor
  for the p98≈0 outlier case. Verified against the live 24h window (home's
  real 2054 W spike still capped at 1150, everything else null) and the
  exact synthetic cases from the original 2026-09-21 incident plus the
  user's two examples; browser-verified on the dev stack that all three
  graphs auto-scale normally with no clipping.

## Battery at 5% — diagnosed, not our bug (2026-09-22, user report)

- User: "I see the battery at 5% — it should not get there." Investigation
  (no code change): the account's discharge lower limit, read live from
  `get_power_cutoff`, is **5%** — it was 10% in September (gauge showed
  "min 10%", effective floor 13-14%). This app has NO write path for that
  setting (`set_power_cutoff` is never called), so the change came from
  the Anker app side. The controller followed its rules exactly: effective
  floor 5+3=8%, last preset write 20:16 (target 0), and the production
  24h timeseries confirms ZERO battery output 21:00→07:00. The final
  8%→5% overnight was the unit's own standby draw (~4.7 W average over
  ~10 h = 3% of 1.6 kWh — the known housekeeping consumption, can't be
  prevented by any preset), bottoming at the device's 5% floor. Community
  reference (thomluther/anker-solix-api api.py `get_power_cutoff`/
  `set_power_cutoff`): top-level `discharge_lower_limit` is the real
  SB2 SOC limit (writable range 5-20), distinct from the legacy
  `power_cutoff_data[]` profiles; `charge_upper_limit` range 80-100.
  Options offered to the user: set the cutoff back to 10% in the Anker
  app (picked up within the 6h cache / on restart), or raise
  `DISCHARGE_TOLERANCE_PCT` as an app-side margin.

## Export watchdog + reverse-direction settling guards (2026-09-22, user request)

- User: "I don't want to push power into the grid — make sure the ramp-down
  happens fast if I start exporting; check the algorithm, how does it work,
  is it efficient?" Answer was NO, and the closed-loop simulation (real
  `PowerPlanController` class, fake `Date.now`, device model with 60 s
  apply lag + 30 s cloud-reporting lag, mirroring production's
  `refreshHomeConsumption` formula incl. the median-of-3 despike) showed
  something worse than "slow": the old loop was **structurally blind to
  export** — `refreshHomeConsumption()` clamps negative grid to 0 and adds
  the cloud-lagged `outputW`, so during export the demand estimate reads
  ~the OLD demand forever and the preset never steps down meaningfully
  (sim: 370 W continuous export after a 600→200 W demand drop, never
  corrected within 6 min — only −30 W per 5-min "refresh" write).
- **Watchdog** (`server/power-plan.js` `tick()`, fed by `index.js` passing
  `getGridLive()`'s signed `gridW` + `gridSource` into tick): when the
  METER reports grid ≤ −`EXPORT_CORRECT_MIN_W` (20 W, env-configurable),
  cut the preset by exactly the exported amount plus `GRID_TARGET_W`
  (landing grid ON the 25 W target, not at 0), written immediately with a
  tightened deadband (20 W instead of 50) and write gap (15 s instead of
  30). Meter-source ONLY: the cloud-live grid channel is
  import-minus-PV-feed-in and can never report battery overshoot as
  negative. `EXPORT_RECORRECT_MS` (60 s ≈ device apply lag) prevents
  double-counting a correction that hasn't propagated yet. Surfaced as
  `exportW`/`exportCorrection` in `lastDecision` (Strategy tab's decision
  reason shows `export correction (-NNN W)`).
- **Two symmetric settling guards the simulation caught** (both real, the
  second one pre-existing): after a step-DOWN write the demand estimate is
  INFLATED by cloud-lagged outputW (watchdog correction nearly got
  reversed by the 90 s step-up hold 10 s before the cloud caught up);
  after a step-UP write it's DEFLATED (a false immediate step-down —
  predates the watchdog). Reverse-direction changes are now suppressed for
  `SETTLE_AFTER_WRITE_MS` (120 s = 60 s apply + 30 s reporting + 2-tick
  despike margin; 90 s was caught one tick short by the sim). Export
  corrections are EXEMPT from the suppression — export always corrects
  immediately.
- Verified by the same simulation: watchdog ON corrects a 370 W export in
  one tick (t=60s), export ends at the theoretical floor (device apply
  lag, t=120s), 6.17 Wh vs 27.94 Wh-and-counting with it off; no
  oscillation in either direction; a later demand rise (200→500) still
  steps up normally after the hold. CI smoke test reproduced locally.

## house_priority = native self-consumption mode (2026-09-22, user request)

- User, after learning Anker's loop is device-local and sub-second: "I want
  the behaviour of our app to match the one of the anker app... House
  Priority should behave exactly like Anker's Self-Consumption Mode — use
  the app's setting directly if there is one, otherwise implement it like
  the app does. Battery priority stays as-is; when the battery is full,
  continue like house priority WITHOUT emptying the battery."
- **There IS a direct setting** (community-verified, thomluther/
  anker-solix-api `SolarbankUsageMode` — "verified by mode switching"): the
  SB2 schedule payload we already write (param_type 6, cmd 17) carries
  `mode_type`: **1 = smartmeter = "AC output based on measured smart meter
  power" = the Anker app's Self-Consumption Mode** (no rate plan needed);
  3 = manual preset (what we wrote before); 5/7/8 = TOU / AI-EMS /
  dynamic-tariff. The account's own originalRaw snapshot shows the same
  payload shape (mode_type next to custom_rate_plan/ai_ems/dynamic_price).
- **Implementation** (`power-plan.js` tick()): house_priority + auto
  trigger now takes a native branch — writes `{...schedule, mode_type: 1}`
  ONCE (re-verified every REFRESH_MS=5 min in case the mode is changed in
  the Anker app), then only monitors. No preset writes, no export watchdog
  (zero export is enforced on-device, sub-second), no GRID_TARGET_W / floor
  margin (the device's own Anker-app SOC cutoffs apply instead). The manual
  discharge trigger is preset-based by nature and bypasses the native
  branch; battery_priority is unchanged (charge at preset 0 → ceiling →
  hold-phase PV-only hill-climb, never touches the cells = "continue like
  house priority without emptying the battery").
- **Transitions**: entering the preset path from native mode forces a fresh
  schedule read + unconditional write (lastWrittenPower null'd — in mode 1
  the custom-rate-plan value is dormant, so reconcileWrittenPower() now
  skips mode_type 1 payloads). After every preset write the template cache
  is updated to the written body — the sim caught that a stale cached
  template made switching BACK to house_priority silently skip the mode-1
  write (device left in mode 3) before this fix.
- **Strategy tab**: House priority copy + help modal rewritten (native
  mode, fastest possible reaction, Anker-app SOC limits apply); the
  decision card shows "Native self-consumption active" with live numbers
  (mirrors the anker_app card) when `lastDecision.nativeMode` is set; the
  manual toggle's description no longer claims "same as House priority"
  (it's the preset path with the grid target); the battery gauge's floor
  margin tick is suppressed in native mode (StrategyTab passes
  dischargeTolerancePct=0 → floor = the device's own cutoff; BatteryTab
  skips the second tick when it equals the min tick).
- **Verified by simulation** (stateful mock device, real controller class):
  mode-1 write happens exactly once on entry, zero writes in steady state,
  battery_priority switch writes mode 3 + preset 0, switching back writes
  mode 1 again; lastWrittenPower never reconciled from a dormant plan. The
  export-watchdog sim was re-pointed at the preset path via the manual
  trigger (house_priority no longer has one) and reproduces yesterday's
  results exactly (6.17 Wh, ends at apply-lag floor, no oscillation).
- Live note: production was running strategy `anker_app` at the time — no
  behavior change until the user picks House priority there again.

## Live tab: WebSocket push instead of 5 s polling (2026-09-22, user request)

- User: "make sure the UI/UX is like in the Anker app when it comes to
  displaying the current status — should be faster." The Anker app's live
  view is MQTT-push at ~3-5 s; our Live tab POLLED /api/live + /api/flow
  every 5 s, adding up to 5 s of pure UI latency on top of every reading.
- The server already had a WS broadcast (`/ws`) — but it sent raw meter
  poller state to ZERO consumers (nothing in web/src ever connected).
  Redefined the message: `{type:"live", meter: getLiveState(), flow:
  await computeFlowPayload()}` — same payloads as /api/live and /api/flow
  (both extracted into shared functions: `getLiveState()` includes the
  modbus-down cloud fallback; `computeFlowPayload()` is the /api/flow
  handler body verbatim, now also calling `refreshHomeConsumption()` so
  pushed Home values are as fresh as the triggering sample). Pushed on:
  every meter snapshot (5 s Modbus; 20 s in dev's MODBUS_TRANSIENT mode),
  every MQTT battery message (~3-5 s), and every 10 s scen_info REST sync
  — battery-triggered pushes throttled to >= 2 s. On connect, a full live
  message is sent immediately.
- `LiveTab.jsx`: WS subscription replaces the 5 s fast poll; initial REST
  fetch for instant paint; 30 s REST safety-net poll while the WS is down;
  reconnect with 2 s→30 s exponential backoff. Dev mode connects DIRECTLY
  to `ws://localhost:3001/ws` (never through the Vite proxy — the EPIPE
  noise rule already documented above finally gets its real consumer).
  Health (10 s) and today's profile (60 s) stay on their own REST polls.
- Verified: node WS client against the dev stack saw pushes at MQTT/REST
  cadence (3.8-10 s gaps) with the correct payload shape and real values;
  headless-Chrome screenshot of the Live tab rendering entirely from
  WS-delivered data (flow diagram, tiles, ETA). In production (5 s meter +
  3-5 s MQTT) updates land every ~2-5 s.

## Meter poll 5 s → 2 s (2026-09-22, user report)

- User after the WS-push deploy: "the UI is still 5 second interval
  updated... I want the same speed like the Anker app." Verified first,
  not assumed: production WAS already pushing `{type:"live"}` over /ws
  (measured gaps 2.7-10 s — meter + MQTT/REST battery triggers), and the
  served bundle DOES contain the WS code (grep `wss` — the asset-hash
  difference vs a local build is just minifier/version noise, NOT a stale
  bundle; initial suspicion disproven). The remaining 5 s cadence was the
  DATA itself: `POLL_INTERVAL_MS` defaulted to 5000 in index.js, so the
  meter values physically couldn't change faster. Anker's own live chain
  is ~1-2 s. Default lowered to 2000 ms (registers update ~1 s; 3 batch
  reads every 2 s is trivial for LAN Modbus TCP; snapshots table doubles
  to ~86k rows/48 h — nothing for SQLite). Env var still overrides; the
  MODBUS_TRANSIENT dev coexistence setup (20000 ms) is unaffected.

## Grid display deadband on the Live tab (2026-09-22, user report)

- User: "in my app it is almost always shown that we push power into the
  grid, and on the Anker app it's the opposite." Investigated with data
  before touching anything: live same-second comparison of our meter vs
  the cloud channels the Anker app displays (grid import 0=0, home
  310-314 vs 305-313 W, PV identical 846 W), today's totals (ours
  2.45 kWh import / 0.02 export vs Anker's own cloud totals 2.44 / 0.00 —
  within 0.4%), and a 24h negative-grid analysis: our meter reads
  negative in 11% of the day, ALL of it daylight hours (24% of sunny
  buckets), median just −9 W, worst −85 W, never at night; Anker's own
  cloud trend shows the same class (−7…−11 W, 4% of 20-min points).
  Conclusion: the small export is REAL physics (the Solarbank's
  zero-export regulation oscillates a few watts around zero when PV ≈
  demand), and the difference is PRESENTATION — Anker's app smooths that
  band to "0 W", we lit a visible export arc for every flicker.
- Fix (DISPLAY-ONLY, `web/src/live/LiveTab.jsx` +
  `FlowDiagram.jsx`): `GRID_DISPLAY_DEADBAND_W = 20` — |grid| ≤ 20 W
  shows as "Grid balanced · 0 W" on the tile and "0 W" with no export arc
  in the flow diagram (FlowDiagram's label logic also gained a real "0 W"
  case so a deadbanded zero never renders "−0 W"). Graphs, stats, the
  flip-side mini chart, and the controller's export watchdog keep the RAW
  signed value — real sustained export (> 20 W) still shows everywhere.
- Verified in a browser on the dev stack: with the meter flickering
  around zero at the time, the tile read "Grid balanced · 0 W" and the
  diagram showed Grid 0 W — the Anker-style presentation.

## Shared useLiveStream hook + Strategy-tab battery gauge goes live (2026-09-22, user request)

- User: "does the backend pull the values live? can we have them fast in
  the UI too?" Verified production first: pushes were already arriving at
  2.05 s (the 2 s meter poll, confirming that deploy) — the Live tab was
  fast; what still polled at 10 s was the OTHER current-status surface,
  the Strategy tab's battery gauge (`/api/battery/params`).
- New `web/src/useLiveStream.js`: shared singleton WS subscription — one
  connection fanned out to N subscribers (LiveTab + BatteryTab never open
  two sockets), lazy connect on first subscriber, disconnect when the
  last unmounts (the server skips building payloads with zero clients),
  2 s→30 s reconnect backoff. LiveTab's inline WS code was replaced by
  the hook (behavior unchanged: initial REST fetch + 30 s safety poll).
- `BatteryTab.jsx`: merges each pushed `flow.battery` into its polled
  `{live, config, features, constants}` state (soc/outputW/chargeW/pvW/
  pv1W/pv2W/cellsW/gridToBatteryW/ts; `storedKwh` recomputed from the
  pushed soc so the kWh subtitle can't disagree with the %). The 10 s
  REST poll stays for the slow-moving config/features/constants. The
  gauge, ETA, and the "updated" stamp now move at push cadence (2-5 s).
- Verified: dev-stack WS client logged pushes with live battery values
  while a headless-Chrome screenshot of the Strategy tab showed the gauge
  mid-charge (30 %, charging 394 W, ETA, fresh stamp) matching the
  pushed payload exactly.

## Stale open tabs self-reload on version change (2026-09-22, user report)

- User after the WS push + 2 s meter poll: "the UI still gets values once
  at 5 seconds." Investigation showed the server was NOT the problem:
  production was pushing at ~2 s (measured gaps 2050/3151/... ms) and
  serving the v1.5.41 bundle with the WS code inside, `max-age=0` on both
  index.html and assets, no service worker, and NO 5 s timer left anywhere
  in the frontend (grepped). Exactly-5-second updates = the OLD bundle's
  poll loop → the user's tab was opened before the deploy; an open tab
  never re-fetches index.html on its own, so it ran the pre-push code
  indefinitely.
- Fix (durable, not "tell the user to hard-refresh"): `APP_VERSION` (root
  package.json, read once at startup) is piggybacked as `v` on every WS
  live push; `useLiveStream.js` compares it against the bundle's baked-in
  `__APP_VERSION__` and reloads the page ONCE on mismatch (sessionStorage
  guard against reload loops — e.g. the brief dev window where a version
  bump hasn't rebuilt dist yet). Every tab benefits, since all live
  surfaces share the hook. Verified: push carries `v` and smoke test
  passes.
- Note for debugging future "UI is stale" reports: check the served
  bundle's embedded version (`curl -s .../assets/index-*.js | grep -o
  "1\\.5\\.[0-9]*"`) against root package.json — they differ exactly when
  the deploy is partial or the tab predates it (the latter now self-heals).

## HOTFIX: v1.5.42 crashed on boot in Docker — production down (2026-09-22)

- User: "nothing is served on 3001." Root cause: the version-stamp change
  read the ROOT package.json at startup (`readFileSync(new
  URL("../package.json", import.meta.url))` in index.js) — but the
  Dockerfile's RUNTIME stage only copies `server/` + `web/dist` (only the
  WEBBUILD stage had the root package.json, for vite). Every local/CI
  smoke test passes because the repo layout always has it; only the
  Docker layout doesn't. Reproduced exactly without Docker: old code in a
  server/+web/dist-only layout crashes `ENOENT .../package.json` on boot.
- Fix, two layers (defense in depth): (1) the read is now try/catch
  guarded with an "unknown" fallback — a cosmetic version string must
  never be able to take the server down; (2) the Dockerfile runtime stage
  now also `COPY package.json /app/package.json` so the real version
  ships (the tab self-reload feature needs the true value).
- **Standing lesson / known gap**: the CI smoke test (and local smoke
  runs) exercise the REPO layout, not the Docker runtime layout — a
  startup crash that only happens in the image layout sails through CI.
  If CI ever gains a `docker build` step, this class is covered; until
  then, any new startup-time file read must be checked against the
  Dockerfile's runtime COPY list.

## Sub-second meter cadence (2026-09-22, user request)

- User: "besides the REST API can you provide a kinda' direct socket
  connection where you can get the values faster, under a second if
  required. Check for the best practices and standards." Research
  conclusion: we're already ON the standard — WebSocket push is the
  canonical real-time dashboard transport (SSE is the one-way equivalent;
  MQTT-over-WS is what Anker itself uses internally); no change needed
  there. The only remaining latency was the meter SAMPLE rate.
- `POLL_INTERVAL_MS` default 2000 → 1000 ms. Tried to measure the AE1X0's
  register freshness directly with a brief transient connection — refused:
  production holds the meter's single Modbus connection persistently (by
  design after the .env fix). So: 1 s is the floor based on typical ~1 s
  register freshness; POLL_INTERVAL_MS=500 remains as an env-var
  experiment, but below ~1 s you mostly re-read the same value. The
  battery side is hard-limited by the device's own MQTT reporting
  (~3-5 s) — no faster channel exists for third parties (the direct
  10004-class control/telemetry path is blocked, per earlier findings).
- Net effect: grid values reach the UI ~1-1.2 s after physical change;
  battery values ~3-5 s (Anker's own cadence). DB cost of 1 s sampling:
  ~173k snapshot rows/48 h ≈ 4 MB — negligible per the same day's DB
  sizing analysis.

## How the Anker app is fast + scen_info 3 s fast path (2026-09-22, user report)

- User: "the Anker app is much faster and has other values; our UI is
  delayed a few seconds and intermediate steps are missing — figure out
  how the Anker app uses the Anker backend." Investigation:
  1. The MQTT realtime trigger (0057) has NO interval field (community
     CMD_REALTIME_TRIGGER: on/off + timeout only) — device telemetry
     (0405) is fixed at ~3-5 s for the battery, ~5 s for the meter's own
     MQTT (AE1X0 map: grid_power_signed etc.). Nobody gets faster data
     over MQTT, including the Anker app.
  2. **Anker's MQTT broker was stalled AGAIN** (the 2026-09-11 pattern):
     production battery readings were arriving only at the 10 s REST
     cadence; a dev instance with MQTT_DEBUG=1 confirmed connack/suback
     fine but ZERO messages routed (watchdog forcing 120 s reconnect
     loops), while the user's Anker app updated happily — so the app's
     live view does NOT depend on that MQTT stream: **it polls
     get_scen_info every few seconds while the screen is open.**
- Fix (index.js): `syncBatteryThrottled()` + a 1 s ticker that syncs every
  ~3 s whenever at least one WS client is connected (a UI is actually
  watching — zero cost when closed), deduped against the unconditional
  10 s baseline loop. ~20 req/min on that endpoint — above the
  ~10-12/min guideline, same on-demand precedent as the modbus-down 3 s
  sync (failures just log), and exactly the traffic pattern the Anker app
  itself generates. This also self-heals the MQTT stall case: when the
  broker routes nothing, the UI still gets 3 s data.
- `/api/health` gained `batteryMqtt: {connected, fresh, lastDataAt}` —
  `fresh=false` with `connected=true` is the stall signature; checkable
  from outside without touching the account.
- Verified live on the dev stack: with a WS client connected, distinct
  battery readings every ~3 s (REST ts advancing 3 s per reading, live
  values changing); health reports batteryMqtt connected-but-not-fresh
  during the stall. Note MQTT may silently resume later (both channels
  write into the same latestBattery — harmless).

## Grid display smoothing (2026-09-22, user report)

- User: "PV, house, battery values are accurate now with under a second —
  the only part that doesn't reflect the Anker app is the grid, not at
  all!" Measured live: the meter was fresh (1 s poll ✓), and its TOTAL
  was fine — but the phase data told the story: the single-phase Solarbank
  inverter feeds L1 (constant ~-100 W export there) while the loads sit on
  L3 (~+60 W import), so the NET total jitters ±20-25 W and flips sign
  every second at near-zero flow. The Anker app shows a SMOOTHED value;
  we showed the raw 1 s jitter — direction and magnitude visibly wrong
  most seconds even though the mean was right. Also cross-checked the
  cloud channel: local register vs scen_info grid disagreed on sign
  constantly in the same ±25 W band.
- Fix: `GRID_DISPLAY_SMOOTH_MS = 5000` rolling mean, applied ONLY on the
  display path — `getLiveState()` (/api/live + WS `meter`) and
  `computeFlowPayload()` (/api/flow + WS `flow`) smooth the meter-sourced
  total + phases; the ring buffer feeds from poller.onSnapshot alongside
  (never instead of) saveSnapshot. RAW 1 s samples stay untouched
  everywhere else: DB snapshots, /api/timeseries, stats/gridTracking, and
  getGridLive() — the power plan's export watchdog keeps the true
  instantaneous value because fast correction needs it. Cloud-sourced
  grid values are already smoothed device-side (untouched). The ±20 W
  deadband still applies on top of the smoothed value.
- Verified with the real observed flicker sequence (raw −23…+19 W):
  smoothed output settles to a stable −3…−6 W — the steady ~−5 W the
  Anker app was showing at the same moment.

## power_cutoff parsing: selected profile is the user's cutoff (2026-09-22, user report)

- User: "I changed the battery's discharge SOC to 10% in the Anker app,
  but our app didn't update." Two compounding causes found:
  1. **Parser bug (root cause, and the REAL explanation for this
     morning's 5% battery)**: `applyLimits()` read the top-level
     `discharge_lower_limit` — a field introduced by a 2026-09 firmware
     update as part of the NEW SOC-limit system (`cmd_type: 1`, sitting at
     its 5% default unless that system is explicitly used). The
     user-visible cutoff the Anker app displays/sets lives in the
     SELECTED `power_cutoff_data` profile's `output_cutoff_data` — 10% on
     this account all along (verified in the raw payload: id 1 selected
     at 10, top-level at 5). The community client's `get_power_cutoff`
     derives `power_cutoff` from the selected profile exactly this way.
     So the account floor never "changed 10→5" as concluded this morning —
     OUR parser broke when the firmware update added the new field. (The
     overnight physics is ambiguous between the two readings — either
     reading ends with standby drain reaching 5% — but the app-visible
     setting was 10% throughout.)
  2. **Staleness**: config cache TTL was 6 h, so even legitimate app-side
     changes took hours to appear. Lowered to 1 h (3 calls/refresh,
     24×/day — trivially inside rate budget); the Battery tab's ↻ button
     (`?refresh=1`) still bypasses the cache for immediate pickup.
- Fix (`battery-params.js`): the power_cutoff branch now sets
  `dischargeLowerLimitPct` from the SELECTED profile first (top-level
  field only fills in when no profile is selected — i.e. never on this
  hardware). Verified against the exact production payload: returns 10
  (was 5), follows a simulated profile-selection change to 5.
- Follow-up for tomorrow: tonight's discharge behavior will show which
  value the DEVICE actually enforces (10% profile vs 5% new-system field)
  — with the corrected floor of 10+3=13% our controller stops at 13%
  either way, which matches the user's intent.

## HOTFIX: preset path never wrote mode 3 when the device was already in self-consumption (2026-09-22 evening, live incident)

- User: "I switched to Battery priority but the change does not happen —
  the Anker app still shows self-consumption." Live data: controller
  believed `lastWrittenPower: 0` with reason "within deadband" while the
  DEVICE discharged **521 W at 7% SOC** — it was still in mode 1
  (self-consumption ignores the custom preset entirely).
- Root cause (self-inflicted by today's reconcileWrittenPower mode-1
  skip): the preset path read the schedule, saw mode_type 1, skipped
  reconcile, and kept the persisted belief `lastWrittenPower: 0` (from a
  much older write). battery_priority's target at 7% SOC/no-PV is also 0
  → cur == target → "within deadband" → NO write ever happened, so mode 3
  never landed. Same stale-belief class as the 2026-09-16 incident, just
  a new door. The `nativeMode` reset only fired when OUR native branch
  had confirmed mode 1 in-session — not after a restart or any other
  path into self-consumption.
- Fix (`power-plan.js` preset path): the schedule is now re-read on cold
  start AND every REFRESH_MS (5 min) — previously the preset path only
  read it when the template was missing, so a device flipped to mode 1
  via the Anker app was invisible forever. Whenever the (re-)read or the
  cached template shows mode_type 1, `lastWrittenPower` is VOIDED (the
  custom plan is dormant; the belief is meaningless) → write discipline
  treats the next target as "initial" and unconditionally writes mode 3 +
  the computed preset, taking the device out of self-consumption.
- Verified by reproducing the exact incident in simulation (persisted
  belief 0 + device in mode 1 + battery_priority): old code would write
  nothing forever; fixed code voids the belief and writes mode 3 preset 0
  on the first tick. Native-transition sim and export-watchdog sim both
  still pass unchanged.

## Four-area code review + same-evening critical fixes (2026-09-22, user request)

- User: "review the code in detail from all points of view — architecture,
  best practices, full stack usage." Dispatched four parallel reviewers
  (backend infra, power-plan controller correctness, frontend, cross-
  cutting). All Critical/High findings were re-verified against the code
  by hand before acting — and one subagent finding was refined during
  verification (the cellsW exemption had to be strategy-scoped, see
  below). Fixed the same evening:
  - **CRITICAL: battery_priority discharged the battery all night** —
    computeBatteryPriority()'s charging-phase fall-through ran the
    hill-climb probe with pvW==0: the just-reset lastProbeUpAt=0 made
    PROBE_MIN_INTERVAL_MS trivially true, so holdProbeW jumped to
    PROBE_STEP_W (150) EVERY TICK, and the hold phase probed from cells
    every 2 min — a pulsed ~150 W drain to the floor under the strategy
    that must never discharge. Only soc<=floor masked it on the incident
    night. Fix: night returns 0 in both phases; the probe is gated on
    pvW>0 (it exists to discover available PV, never to spend cells).
    Sim-verified: night charging/hold → 0; day withhold → 0; day hold
    first probe → 150; cellsW correction → exact retreat.
  - **Probe cellsW correction was delayed up to 120 s by the settling
    guard** (its "corrected in one tick" safety property was broken,
    worse since the 3 s scen_info fast path). Fix: a strategy-scoped
    `probeCorrection` exemption (battery_priority + cellsW>0) —
    deliberately NOT a blanket cellsW exemption, which the export sim
    immediately showed would re-open the deflated-demandW oscillation
    under manual/house_priority (discharge is the intent there).
  - **tick() re-entry**: index.js fires ticks un-awaited every 10 s; one
    tick can hold 3 cloud round-trips. Two overlapping ticks could both
    pass the write-gap check (duplicate preset writes) or write after
    disable() restored the user's schedule. Fix: `this.ticking` guard
    (body renamed tickInner) + `enabled` re-checked right before writing.
  - **Smoothed live state stripped phase current/voltage** — Details
    showed "undefined A · undefined V" (getSmoothedGrid carried power
    only). getLiveState now spreads the original phase objects.
  - **Dashboard error wedge**: a single failed poll stuck the error
    screen forever; success now clears it (the class usePolledResource
    already fixed for RoiTab; Dashboard was the hand-rolled holdout).
  - **Reload latch never re-armed**: the boolean sessionStorage flag
    meant a second deploy in the same tab session never reloaded. Now
    stores the version reloaded for — one reload per distinct version.
- **Review findings backlog (not yet done, in rough priority order)**:
  async route handlers without try/catch (/api/flow, /api/battery/params —
  one rejection crashes Express 4); Anker cloud fetches have no timeout +
  overlapping scen_info calls when one hangs (AbortSignal + in-flight
  guard); startup backfills never retry after a rate-limit break (older
  days stay missing until restart); failed native-mode switch rewrites
  every 30 s forever (needs backoff); disable() persists stale
  lastWrittenPower (saveState before nulling); raw-row window loads at
  1 s cadence (~173k rows per stats/timeseries call — SQL aggregation);
  REST fast path ignores MQTT freshness (~24 calls/min even when MQTT is
  healthy); no auth on any route incl. hardware-writing power-plan POSTs
  (LAN-trust model — needs at least a loud README note); CI doesn't cover
  the Docker runtime layout (the v1.5.42 crash class); TodayMiniChart
  dispose/init storm at 1-3 Hz push cadence (useMemo the series);
  node:sqlite needs engines >= 22.13 in package.json; AGENTS.md/README
  staleness sweep (several numbers now outdated); WAL pragma + batched
  upserts; .dockerignore should exclude server/.power-plan-state.json and
  kimi-debug-session_*; /api/timeseries's {ok, bucketMs, data} is the one
  envelope exception; gridTracking in /api/stats/overview is computed but
  has no consumer since the tile was removed.
- **What the review confirmed is genuinely strong** (keep): modbus.js and
  mqtt.js's loop/watchdog designs; anker-cloud.js's token lifecycle; the
  belief-vs-truth grounding in the controller (every path re-reads and
  reconciles/voids); shared derivations (deriveBatteryFlow, savedEur,
  getTariff, refreshHomeConsumption, getLiveState/computeFlowPayload
  shared REST↔WS); envelope standardization actually landed; Docker
  hygiene (non-root, secrets excluded, no registry); comments that
  explain WHY with incident dates.

## Review backlog items 1-4 (2026-09-22, same-day follow-up to the critical cluster)

- **Async route handlers wrapped**: /api/flow (index.js) and
  /api/battery/params (battery-params.js) were the last two async Express
  4 handlers without try/catch — a rejection there (e.g. a DB error) was
  an unhandled rejection = process crash. Both now return
  {ok:false,error} 500 like cloudRoute().
- **Anker fetch timeouts + in-flight guard**: login() and post() in
  anker-cloud.js had NO timeout (undici default parks hung connections
  for minutes) — AbortSignal.timeout(30 s) on both. And
  syncBatteryThrottled stamped its timestamp before awaiting, so one
  slow/hung scen_info call let the 10 s baseline AND the 1 s fast loop
  stack overlapping calls onto the rate-limited endpoint (amplification
  exactly when Anker is slow) — syncBatteryInFlight guard (syncBattery
  renamed syncBatteryInner, wrapper guards).
- **Backfill re-arm**: all three catch-up loops broke on failure with
  "leave rest for the next round" — but ran once per process, so a
  rate-limit trip left older days missing until the next restart. Both
  loops now re-arm an hourly retry on incomplete backfill (self-
  throttled at 6 s/call, stops once complete).
- **Native-mode switch backoff**: an unconfirmed mode-1 write used to
  re-write every ~30 s forever (≈6 reads + 2 writes/min on a rate-limited
  endpoint). Now exponential backoff 30 s → 15 min cap with attempt
  counting (nativeSwitchAttempts/nextNativeSwitchAt), reason strings
  show retries, lastError after 10 failed attempts. disable() also
  persists state AGAIN after nulling lastWrittenPower (the only
  saveState() used to run before the null — stale belief on disk).
- Verified: syntax checks, all three sims (native transitions, export
  watchdog, mode-1 incident), full build + smoke (live/index/overview/
  flow/battery-params).

## Review backlog — remaining items cleared (2026-09-22, same day)

- **gridTracking removed from /api/stats/overview** (stats.js): the "Lag
  losses" tile it fed was removed 2026-09-21, leaving two raw-sample
  trapezoid integrations per overview call with NO consumer — and the
  1 s meter cadence made that ~173k row loads ×2 per call. Removed
  outright (function + response block + imports); git history has it if
  the idea is ever revisited. This was also the worst of the "raw-row
  window loads" finding — /api/timeseries' JS bucketing stays as-is by
  conscious decision: the chart contract needs per-bucket avg/min/max
  and JS-side bucketing (the node:sqlite REAL-division gotcha forbids
  SQL bucketing), and its calls are debounced/bounded.
- **REST fast path gated on MQTT freshness**: the 3 s scen_info loop
  while a frontend watches now skips when batteryMqtt.isFresh() — it
  exists to cover MQTT's stalls, not to double traffic (~20 req/min for
  zero gain) when MQTT is healthy. 10 s baseline unchanged.
- **TodayMiniChart re-init storm fixed**: LiveTab's five flip-side series
  are now useMemo'd on todayProfile — previously rebuilt every 1-3 Hz
  WS push, so all four charts did full echarts dispose+init per push.
- **WAL + batched upserts** (db.js): PRAGMA journal_mode = WAL for the
  1 s write cadence; saveCloudTrend/saveCloudPvTrend wrap their 72-row
  upsert loops in one transaction each.
- **.dockerignore**: + server/.power-plan-state.json (dev controller
  state was being baked into the image), + server/data.db-wal/-shm,
  + kimi-debug-session_* (the untracked debug archive in the repo root —
  one `git add -A` from being committed).
- **engines**: server/package.json declares node >= 22.13 (node:sqlite
  requirement; docs said "Node 20+").
- **Auth posture**: README deploy section now carries a prominent "No
  authentication — trusted LAN only, never port-forward 3001" warning
  (hardware-writing power-plan POSTs, /api/cloud proxy, AI-credit
  endpoints are all open to the LAN).
- **CI covers the Docker runtime layout**: ci.yml gains a second smoke
  test that boots the server from a server/+web/dist+root-package.json-
  only layout — the exact condition of the v1.5.42 boot crash the
  repo-layout smoke can't see. Verified locally.
- **README de-staled**: House priority is native self-consumption,
  Battery priority's hold phase + 25 W grid target + 3-point tolerance,
  anker_app strategy documented, 90 s step-up hold, export watchdog, 1 s
  Modbus, WS push, 1 h config cache. AGENTS.md "reads the meter every
  1 s" was already updated with the 1 s change.
- Verified: node --check all server files, vite build, all sims, full
  smoke incl. WAL pragma confirmed on the fresh DB and gridTracking
  absent from the overview response.

## Home line = exact raw sum, smoothHome removed (2026-09-22, user report)

- User after the kettle-spike analysis: "the house consumption is not
  consistent with the spikes which represent power drawn from the grid —
  there should be some consistency." Quantified on the exact window:
  smoothHome()'s 1-2-1 moving average (added 2026-09-17 for the
  dip-then-bump cross-feed artifact of the ~1-min-lag battery-telemetry
  era) rendered Home as 1020/1693/1477 W where the real grid draw was
  1378/1892/1877 W, and 396/446/526 for the 510/567/672 W pulses — a
  15-25% under-read of every real spike, while the Grid series next to
  it stayed raw. The artifact smoothHome was built to hide (battery
  telemetry lagging the meter ~1 min) has shrunk to 1-2 buckets since
  the 1 s meter poll + 3 s scen_info fast path — far smaller than the
  real transients it was eating.
- Fix (GraphTab.jsx): smoothHome() deleted; the Home series is the raw
  `grid + max(battOut, 0)` sum — consistent with Grid by construction
  (identical when the battery is idle). robustCap() for the Home chart
  now runs on the raw series too (unchanged mechanics). Verified
  numerically against the production 5 s window (Home ≡ grid row-for-row
  at battOut=0); the dev-server screenshot path was unusable for visual
  verification (nearly-empty dev DB → interpolation artifacts, unrelated).

## Welcome endOfDay savings basis + "house" label (2026-09-22, user report)

- User: the "How today will end" tile is "completely wrong" — it showed
  "house ≈ 0.0 kWh · ≈ €0.00 saved today" next to a note citing 4.28 kWh
  produced. Two separate problems:
  1. `estimatedSavingsEur` was based on `ai.endOfDay.toHouseKwh` (the
     2026-09-18 "internal coherence" choice). Under battery_priority, PV
     goes to the battery and the house runs on grid, so toHouseKwh is
     legitimately 0 → €0.00 — while the canonical production-based rule
     (savings.js, used by Dashboard/ROI/week) says every produced kWh
     avoids a grid import somewhere: 4.28 kWh ≈ €1.31. The card
     contradicted both its own note and the Dashboard's Today tile.
     Fix (welcome.js): basis is now
     `savedEur(pvProjectedTodayKwh ?? pvProducedTodayKwh, tariff)` —
     production-based like everything else. SYSTEM_PROMPT's endOfDay
     bullet updated to match (savings is production-based and meaningful
     even when toHouseKwh is 0).
  2. The "house ≈ X kWh" label: X is PV DIRECT-to-house, not house
     consumption — under battery_priority it reads as "the house used
     nothing" next to the note's "grid import 4.3 kWh". Relabeled to
     "PV to house ≈ X kWh" (tile + both speak texts).
- The 2026-09-18 rationale (endOfDay is a forward guess with no sibling
  to reconcile against) still holds, but battery_priority invalidated
  its hidden assumption that toHouseKwh ≈ production.

## Graph "Grid range" envelope only at ≤30 s buckets (2026-09-22, user report)

- User sent 1h/6h/12h/24h screenshots after the smoothHome removal: the
  brown min/max envelope dominated the coarser spans. Root cause: at 1 s
  sampling a 1.8-min bucket holds ~108 samples, so every 15 s kettle
  pulse inflated the envelope of EVERY bucket it touched to ~2 kW (at
  5 s polling, buckets held few samples and the envelope rarely caught
  the peaks). A server-side p95 variant was tried first and REVERTED —
  a 15 s pulse is ~14% of a 108 s bucket, so p95 still contains it;
  percentile tuning couldn't cleanly separate "kettle" from "sustained".
- Fix (GraphTab.jsx): `envelopeOn` threshold 5 min → 30 s, so the band
  renders only on the 1h (5 s) and 6h (27 s) views where near-real-time
  transients are its whole point; coarser spans collapse it to the mean
  (the existing `rowValue` fallback already returns r.grid for gridMin/
  gridMax when envelopeOn is false — the band just disappears). Home and
  Grid stay raw (the consistency fix from earlier the same evening
  stands — the user's complaint was the envelope, not the raw lines).

## Single-sample spike trimming in timeseries buckets (2026-09-23, user report)

- User: "the spikes are still appearing in the graph for 1h and 6h"
  (overnight screenshot: brown envelope needles to 1000-3000 W every
  ~10-15 min over a calm ~270 W Home line). Measured the actual 1 s
  samples inside a needle bucket: a compressor's inrush current is REAL
  but lasts exactly ONE 1 s sample (2951 W with 257/406 W neighbors;
  another at 1310 W with ~398 W neighbors). Since the 1 s poll, every
  inrush lands in exactly one bucket and sets its min/max — the needles.
- Fix (db.js getSnapshotBuckets): bucket value = trimmed mean (drop the
  single highest and lowest sample once a bucket has ≥ 5 samples) and
  envelope = SECOND-most-extreme sample per bucket — a spike must persist
  ≥ 2 samples to shape the visible band. Verified against a synthetic
  sequence built from the real captured values: the 2951 W needle
  disappears from both mean and envelope at 5 s AND 27 s buckets, while
  a 15 s kettle pulse is preserved exactly (2200 W mean and envelope at
  5 s buckets; correct energy-weighted mean at 27 s). Energy/statistics
  paths don't use this function (they integrate raw rows) — display only.
- Note for future "why doesn't the spike show" questions: 1 s transients
  are now intentionally invisible in the charts (they're ~0.3 Wh of
  energy); the raw samples remain in the DB for anything that needs them.

## "Grid range" envelope series removed from the Home chart (2026-09-23, third spike report)

- User after the single-sample trim (#202): "there are less but still are
  for both 6h and 1h." Measured the next needle (06:05:34-36): the
  compressor inrush spans 2-3 CONSECUTIVE 1 s samples (850 → 1461 → 809
  W) — by design it survives a "drop the single extreme" trim (the second
  extreme, 850 W, still shapes the envelope). After three rounds of
  spike-complaints (Home smoothing inconsistency → envelope dominating
  12h/24h → needles at 1h/6h), the decision: the envelope series is
  REMOVED from the Home Power Usage chart entirely — at 1 s sampling it
  is a noise amplifier, and the Anker app (the presentation the user
  wants to match) shows no sub-minute detail at all. Real sustained
  transients (kettle, appliances) remain clearly visible in the mean
  series itself.
- Removed cleanly: the two gridMin/gridMax series + legend entry,
  rowValue's envelopeOn collapse parameter, and the stats line's
  never-rendered min/max fields. gridMin/gridMax stay in the
  /api/timeseries payload (no server change needed). The trimmed-mean
  fix from #202 stays — it keeps 1-sample needles out of the line itself.
- Verified: build green; dev-stack screenshot shows the chart rendering
  correctly with the 4 remaining series and no errors (dev data itself
  is sparse/garbage — unrelated).

## power_cutoff: the TOP-LEVEL field is the live one after all (2026-09-23, user report)

- User: "the battery SOC [floor] is not correctly read — I changed it in
  the Anker app and our app still shows 10%, not sure from where." Forced
  a fresh read: the payload's top-level `discharge_lower_limit` was **8**
  (the user's change — they set 8%) while the selected profile stayed at
  10. Our v1.5.47 parser preferred the profile → showed 10% forever.
- This also settles the hardware question from the 2026-09-22 morning
  incident: the device physically stopped at exactly 5% overnight — the
  top-level field's value at the time. So on the current firmware: the
  Anker app WRITES the top-level field (new SOC-limit system, cmd_type 1)
  and the device ENFORCES it; the power_cutoff_data profiles are the
  legacy SB1-era surface. Both of yesterday's competing hypotheses now
  have hardware evidence on the same side.
- Fix (battery-params.js): dischargeLowerLimitPct = top-level
  `discharge_lower_limit` FIRST, selected profile's `output_cutoff_data`
  as the legacy fallback (old firmware without the field). Verified
  against today's real payload (→ 8, what the user set) and a
  profile-only legacy payload (→ 10).
- This REVERSES the priority flipped in #193 yesterday — the full
  reasoning trail is in the code comment. The September behavior (floor
  read as 10) was correct-by-accident: the field didn't exist yet, so the
  profile fallback produced the then-correct 10%.

## Decision: no discharge-margin watchdog for native self-consumption (2026-09-23, user question + recommendation accepted)

- User asked: with House priority = native self-consumption, our +3%
  discharge-floor margin (DISCHARGE_TOLERANCE_PCT) isn't observed —
  should the app detect "PV can't cover the house and the battery is
  nearing the floor" and flip the device from Self-Consumption to Custom
  mode to stop discharge? Recommendation given: NO — keep it simple.
  The margin exists to protect OUR preset path (our 10 s cloud-loop is
  the controller there). In native mode the DEVICE enforces its own
  Anker-app-configured cutoff locally, sub-second, with no cloud
  round-trip — strictly better protection than any watchdog we could run,
  and a mode-flipping watchdog would reintroduce the write-lag /
  rate-limit / jojo problems native mode was chosen to escape. The floor
  IS observed in native mode — at the user-set Anker-app value (correctly
  read by our app since v1.5.58), which is the single honest knob for it.
- Where the 3% margin still applies (unchanged): the preset path's
  dischargeToTarget() — i.e. the Manual discharge toggle only.
  battery_priority never discharges by design. The gauge already shows
  the right floor per mode (StrategyTab passes tolerance=0 in native).

## Grid export tracking: DB rollup + graph sink + dashboard row (2026-09-23, user request)

- User: "in House priority (and not only) a zero-send-to-grid policy is
  enforced even when PV overproduces and the battery is full, but
  absolute 0 can't be guaranteed — residual/small amounts still go to the
  grid. Track this in the DB, the graph, and the dashboards — NOT the
  Welcome tab."
- **DB**: new `grid_daily` table (date PK, import_kwh, export_kwh) —
  meter-accurate trapezoid over the raw signed 1 s samples, recomputed
  hourly for YESTERDAY only (same always-inside-retention reasoning as
  rollupPvDaily), kept forever. The cloud's export_energy under-reports
  exactly the small residuals this is about (period_export read 0.00 on a
  day the meter measured 0.02 kWh), so the meter is the source of truth.
  index.js's rollupGridDaily() runs at startup + hourly next to
  rollupPvDaily.
- **API**: today's exportKwh = raw per-second integral of max(0,-grid)
  computed in /api/stats/overview's EXISTING snapshot loop (the 30-min
  profile bucket means dilute the flicker to ~0) — it also replaces the
  profile-based figure in `today.exportKwh`/`flows.gridExportKwh` (import
  stays profile-based — cloud anchors fill meter-down gaps). Past days:
  grid_daily wins, cloud month rows' export_energy fills gaps. Surfaced
  as byPeriod.*.exportKwh and /api/stats/period's exportKwh (day/week/
  month/year navigation included).
- **UI**: Home Power Usage chart gains a red "Grid export" sink series
  below zero (NOT stacked — same pattern as the Battery chart's Charging
  series); every Dashboard period tile gains a red "To grid" row (0.00 is
  the goal; anything above is the honest remainder). Welcome tab
  untouched per the user's explicit exclusion.
- Verified: byPeriod today/week/month/year export figures flow correctly
  (0 / 0.02 / 0.08 / 0.08 on dev data), /api/stats/period carries
  exportKwh, Dashboard tiles render the new row, the graph renders the
  new legend entry without errors; full smoke green.

## Anker-style number tweening on the Live tab (2026-09-23, user request)

- Follow-up to the APK analysis (doc §19): the Anker app's "faster"
  feel is animated interpolation over the same telemetry cadence —
  matched here. New `web/src/useTweenedValue.js`: `useTweenedValue`
  (ease-out cubic over ~800 ms via requestAnimationFrame, shorter than
  the 1-3 s push cadence; snaps instantly for null/non-finite and under
  prefers-reduced-motion) and `useTweenedWatts` (integer-rounded view).
- Applied to: FlowDiagram node labels (PV/Grid/Home/Battery watts) and
  every Edge's watt label (the hook lives inside the Edge component),
  and LiveTab's four main tiles (House/Grid/Battery/PV incl. the PV
  house/battery split sub-label). The battery gauge fill already had a
  CSS `transition: width 1s ease` — untouched.
- The grid node's label now derives from ONE tweened signed value
  (import − export) instead of the raw import/export pair — same display
  (the deadband in LiveTab already zeroes both within ±20 W).
- Gotcha fixed during verification: FlowDiagram.jsx lives at src/ ROOT
  (not src/live/) — the hook import is `./useTweenedValue.js` there.

## Solarbank 4 joined the account — pinned site identity + read-only SB4 monitoring (2026-09-24)

- User: "In the Anker app I added another battery which is not part of the
  h-solar system yet — it's a Solarbank 4." Account probe (read-only
  endpoints, 6 s-spaced) found the account now has TWO sites:
  - `h-power` (f7c11cae-…): **AE103 Solarbank 4 E5000 Pro**
    (SN AK7DN7M0G25700946, "h-solarbank-4", SOC 47%, idle), **AE100 SOLIX
    Power Dock** (APCDKL51F48400072, init_status 0), and a SECOND Smart
    Meter Gen 2 (6UWDNSM0G20602494).
  - `h-solar` (e8991374-…): unchanged house system — A17C3 Solarbank 2
    (APCN900E26200204) + our Modbus meter (6UWDNSM0G15604127).
- **Time bomb found and defused**: `AnkerClient.getBatteryInfo()` and
  `battery-params.js`'s `ensureSiteId()` both fell back to
  `site_list[0]` — which silently became **h-power** the moment the second
  site was created. Production kept working only because its siteId was
  cached in memory from before the change; any restart/deploy would have
  flipped the whole app (SOC, flow diagram, power plan's write target!) to
  the SB4. New `AnkerClient.resolveSiteId()`: `SITE_ID` env pin → the site
  whose `site_device_list` contains the local Modbus meter's SN (injected
  as `anker.getMeterSn` in index.js) → `site_list[0]` WITH a loud warning.
  Only the deterministic resolutions are CACHED — the fallback is returned
  uncached so a boot-time "meter SN unknown yet" (empty DB + meter
  unreachable) can't lock the process onto the wrong site until restart.
  Side effect: in fallback mode `anker.siteId` stays unset, so the power
  plan can't write to a guessed site at all — safer than before.
- **SB4 monitoring, read-only**: `syncSecondBattery()` in index.js — 30 s
  `scen_info` against the non-primary site (resolved once, cached;
  single-site accounts skip entirely), in-memory `latestBattery2` only.
  Deliberately no: power-plan control, MQTT (the AE103 telemetry field map
  is unverified — ours is the SB2's `_A17C1_0405` community map),
  `get_power_cutoff`, and NO DB persistence (`battery_snapshots`' PRIMARY
  KEY is bare `ts` — two batteries would collide on the same second; the
  SN-column-vs-second-table decision waits until the SB4 actually joins
  the house system).
- `/api/battery/params` gains `batteries`: `[0]` = the existing
  `{live, config, features, constants}` payload (top-level fields kept for
  backward compat), `[1]` = SB4 live-only with null config/features/
  constants. The multi-battery-ready frontend from 2026-09-21
  (`BatteryTab.jsx` maps `data.batteries`) took it with only null-guards:
  gauge kWh subtitle and usable-window math tolerate null constants, the
  details section is replaced by a "live monitoring only" note when
  config/features are null, the WS live-merge applies to `batteries[0]`
  ONLY (the pushed flow.battery is the SB2 — merging into every entry
  would have shown the SB2's numbers on the SB4's card), and
  `dischargeTolerancePct` (a power-plan concept) is passed to the primary
  card only.
- Verified: fresh dev process pinned h-solar via the meter SN from
  cloud_history despite `site_list[0]` being h-power (exactly the
  restart-time-bomb scenario), no fallback warnings in the log; Strategy
  tab screenshot shows both cards (SB2 full: 33% charging 42 W, min 8% /
  floor 11% / max 95% ticks; SB4: 47%, idle, capacity n/a); SB4 ts
  refreshes on the 30 s cadence with zero `[battery2]` errors; Docker-
  runtime-layout smoke passes (one-entry `batteries` with null live when
  cloud is disabled + empty DB — no crash on the new path).
- **Note for the user, not done**: ROI BOM's `SOLIX4E5000` entry is still
  "Extended (not yet purchased)" although the device now physically
  exists — flipping `excluded: false` changes `totalInvestedEur` by
  €2,349, so it waits for the user to confirm price/date.
- Also observed, unchanged: Anker MQTT stalled AGAIN (health:
  connected:true, fresh:false — the recurring broker-side pattern); the
  3 s REST fast path covers live data.

## ROI BOM: E1600 Plus returned, replaced by the E1600 Pro (2026-09-26, user request)

- User returned the originally purchased Solarbank 2 E1600 Plus (€398.99,
  Amazon B0D1XMRC56) and instead has the **Solarbank 2 E1600 Pro**
  (€429.00, solago.de). BOM entry replaced (`SB2E1600PRO`, synthetic asin
  like PVMOUNT/BP5000, thumbnail fetched from the Shopify CDN — a PNG
  despite the .webp URL, converted to 400px JPEG with sips per the
  established pattern); the stale Plus image was removed.
  `totalInvestedEur` 904.34 → **934.35**, verified live via /api/roi.
- Hardware note: the E1600 Pro is the A17C1 the user mentioned as "not
  yet registered with the Anker account" — the A17C3 (Plus) still in the
  account is the unit currently wired in; the swap happens with the
  h-power switchover (epic #218).

## ROI BOM: entire planned/extended list purchased (2026-09-26, user: "more or less all")

- All seven extended entries moved to purchased: `excluded` AND
  `category: "extended"` both removed (removing only `excluded` would
  have DOUBLE-COUNTED in roi-pdf.js, whose grand total is
  totalInvestedEur + extendedSubtotal). The "Extended (not yet
  purchased)" UI card and PDF section now render nothing (both guarded
  on non-empty lists). Descriptions de-"planned"-ified (the SB4 bundle
  now described as the h-power system for the epic #218 switchover; the
  standalone BP5000 noted as an ADDITIONAL unit beyond the one in the
  bundle — confirm with the user if that's wrong).
- `totalInvestedEur` 934.35 → **5,139.63** (verified live via /api/roi;
  PDF still renders with the extended path empty). Consequence: payback
  moved out to ~2043 — expected, the invested sum roughly 5.5x'ed while
  the savings baseline (measured on the small balcony system) is
  unchanged. The baseline refresh (ROI tab ↻) should be re-run once the
  h-power system is actually producing, so the forecast reflects the
  bigger installation.

## ROI BOM: 6 more panels + cables + Y-splitters (2026-09-26, user request)

- Added: NAKA 500 W 6er-Angebot (€609.99, `NAKA6PACK` — 8 panels/4000 Wp
  total now, the h-power generation side), a second purchase of the
  Anker 10 m 6 mm² extension cables (3 sets @ €44.90, different price
  from the first batch → separate row), and Anker SOLIX Y cables
  (2 packs @ €19.90, B0F4QH9F1Q, parallel PV connection).
  `totalInvestedEur` 5,139.63 → **5,924.12** (verified live; ROI tab
  screenshot with all 15 rows + thumbnails).
- Gotcha: `/api/roi/image/:asin` strips non-alphanumerics from the asin
  before resolving the file — an asin like `B0F4QGJVXN-B` 404s; the file
  must be named after the SANITIZED asin (`B0F4QGJVXNB.jpg`). Keep
  synthetic asins alphanumeric-only.
- Follow-up for the user, NOT done: `.env`'s `PV_PEAK_KWP` is still 1.0
  — once the 6 new panels are installed it should become 4.0 (Welcome/
  PVGIS projections scale from it).

## ROI BOM: 4-module flat-roof mount (2026-09-26, user request)

- Added `PVMOUNT4` (€176.95, no-drill ballasted mount for 4 modules —
  for four of the six new h-power panels). `totalInvestedEur` 5,924.12
  → **6,101.07** (verified live; image serves 200).

## ROI BOM: 6-module mount + grouped ordering (2026-09-26, user request)

- Added `PVMOUNT6` (€209.95, 6-module no-drill mount — matches the six
  new h-power panels). `totalInvestedEur` 6,101.07 → **6,311.02**
  (17 rows, verified live).
- BOM reordered by category so like items sit together (order drives
  the ROI tab list and the PDF): PV panels → mounts → cabling →
  storage (SB2 Pro, SB4 bundle, BP5000) → Power Dock → metering →
  electrical protection (breaker, RCD) → housing/insulation.

## Battery hardware swap: Solarbank 2 E1600 Plus → E1600 Pro (2026-09-26, user did the swap in the Anker app)

- The user removed the A17C3 Plus (APCN900E26200204) and added the A17C1
  Pro (AL3GQ80F27202185, "Solarbank 2 E1600 Pro") to h-solar — and Anker
  RECREATED the h-solar site (e8991374-… → 1ffbe087-…). The meter SN is
  unchanged, so the meter-anchored resolveSiteId() (v1.5.63) follows the
  new site automatically on restart. Without a restart, a running process
  keeps polling the DELETED site id — production needs a redeploy/
  `docker compose restart` to pick the Pro up.
- Code changes for the swap:
  - mqtt.js's pn was hardcoded "A17C3" (MQTT topics are keyed by product
    number). getBatteryInfo() now returns `pn` from scen_info, and
    startBatteryMqtt() passes it AND rebinds (stop + re-create) when the
    live battery's SN changes under a running process. The A17C1 is the
    exact device the community _A17C1_0405 field map was built for, so
    telemetry should decode natively (unverified — the broker was stalled
    again at swap time; REST covers it).
  - getBatterySn() (db.js) now picks the SN with the FRESHEST rows
    (MAX(period_start), MAX(fetched_at)) — the old "any non-meter SN,
    LIMIT 1" was arbitrary once two battery SNs existed. New
    getBatterySns() returns ALL non-meter SNs.
  - History continuity: dayBattery() (energy-day.js) accepts an SN ARRAY
    and sums across them — old and new batteries never overlap in time
    (physical swap), so per-day sums stay physically correct. stats.js
    (overview/period/top-days incl. today's hourly bars) and roi.js
    (measured savings + install-date detection — would otherwise have
    reset to the swap day!) all pass the full SN list via a new
    getBatterySns dep (index.js's batterySns() helper: live SN first,
    then all DB SNs).
  - Verified live: /api/battery/live shows the Pro (soc 40, pv 662,
    out 800); ROI savingsSoFarEur/measuredDays/installDate IDENTICAL to
    pre-swap (10.97 / 13 / 2026-09-13); pre-swap day battery figures
    intact (09-23: 0.1 kWh); week battery total spans the swap; SB4
    secondary card unaffected.
- **New unit is at the FACTORY floor**: get_power_cutoff works on the
  A17C1 (limitsSource power_cutoff) but reads discharge_lower_limit 5%
  — the user's 8% setting lived on the old unit. If they want 8% again
  it must be set in the Anker app for the Pro.
- .power-plan-state.json's originalRaw is the OLD unit's schedule —
  a disable-restore would write those stale bytes to the Pro's site.
  Same device family so likely harmless, but stale; noted, not cleaned.
- get_power_cutoff/site write surface on A17C1 assumed same-family as
  A17C3 (both Solarbank 2) — ticket #210 covers verification before the
  power plan ever targets h-power; h-solar's plan keeps working since
  the schedule payload shape is shared across the SB2 family.

## Expansion-pack detection (BP5000 on the Pro) + per-model constants (2026-09-26, user request)

- The Pro has a BP5000 attached; the cloud reports it as
  `sub_package_num: 1` in scen_info's solarbank entry (COUNT only, no
  pack model). getBatteryInfo() now returns `expansionPacks` + `pv3W`/
  `pv4W` (the A17C1 Pro has 4 MPPT — pv_name lists PV1–PV4).
- battery-params.js: `resolveConstants(pn, expansionPacks)` — per-model
  base specs (A17C1 Pro: 1.6 kWh base, 800 W AC, 2400 W PV; A17C3 Plus
  unchanged) + `EXPANSION_PACK_KWH` (env, default 5.0 = this account's
  BP5000 per the BOM — the cloud never says WHICH pack). Effective
  capacity 1.6 + 5.0 = **6.6 kWh**. /api/battery/params' constants +
  storedKwh and /api/flow's ETA capacityKwh both use it; all ETAs and
  the gauge's "X kWh of Y kWh" follow automatically.
- BatteryCard: "+N ext" badge in the card header (hover explains), PV
  status row switches to PV1/PV2/PV3/PV4 when the 4-channel payload is
  present (pv3W/pv4W are null, not 0, on older hardware so the UI can
  tell). WS live-merge recomputes storedKwh against the resolved
  capacity, so it can't disagree with the gauge.
- Known limitation: the DB fallback path (getLatestBattery) has no pn/
  expansionPacks columns, so capacity falls back to the A17C3 defaults
  until the first REST sync after boot — cosmetic, seconds-long.
- Verified live: params shows pn A17C1, expansionPacks 1, capacityKwh
  6.6, storedKwh 2.64 at soc 40; flow capacityKwh 6.6; Strategy tab
  screenshot shows the badge + "2.64 kWh of 6.6 kWh" + ETA at the new
  capacity.

## Per-module battery data (MQTT 040a) + upright segmented modules view (2026-09-26, user request)

- User: "there could be more than one battery attached to the solarbank —
  detect all of them and their load status, display them as segments...
  show them up standing." Per-module data is MQTT-ONLY (no REST
  equivalent): message type **040a** on the param_info topic (community
  `_A17C1_040a`) carries per-pack controller SN, battery status,
  temperature, **SOC**, **SOH**, and pack SN for up to 5 packs; the 0405
  map's `a3` (main_battery_soc) is the main unit's own SOC vs `ad`'s
  controller+expansions average. Expansion messages stream only while the
  realtime trigger is active — our existing 4-min re-trigger covers it.
- mqtt.js: 040a routed in #onMessage to a new `onExpansion` callback via
  `decodeExpansionData()` (exported; composite bin fields parsed by byte
  offsets per the map); 0405's mainSoc is now forwarded too. index.js
  merges both into latestBattery and carries them forward across REST
  syncs (same pattern as temperatureC — a full REST replace must not
  blank MQTT-only fields).
- UI: `BatteryModules` (BatteryTab.jsx) — an upright portrait battery
  split into per-module segments (main unit at the bottom, expansions on
  top like the hardware; height ∝ capacity; fill = module SOC, same
  lvl-* palette) + a legend row per module (kWh, SOC, SOH, temperature).
  Shown only when expansionPacks > 0. Per-module SOC shows "—" until
  MQTT delivers, with an explanatory note — deliberately NOT the overall
  average (that would be fabrication).
- **Verified with a synthetic wire message, not live** (the broker was
  stalled again at implementation time): crafted a 040a binary per the
  community map (pack SN, soc 41, soh 100, temp 19) and confirmed
  parseDeviceMessage + decodeExpansionData extract it exactly; the UI
  was verified with a temporary route injection (screenshot: both
  segments, legend with SOH/temp) which was REMOVED before committing.
  First live 040a will log `[mqtt] expansion data: N pack(s) ...` —
  check that line when the broker recovers.

## Strategy tab: h-solar batteries only + estimated per-module fill (2026-09-26, user request)

- User (with a production screenshot): "show only the batteries in the
  h-solar system vertically and show them how full they are too." Two
  changes, both BatteryTab.jsx:
  1. **Only the primary system renders** (`batteries.slice(0, 1)`) — the
     h-solarbank-4 (h-power site) stays tracked in the backend/API but
     no longer gets a card here; it belongs to the future multi-system
     view (epic #218). The "2 batteries" stamp goes back to the primary
     name by construction.
  2. **Estimated per-module fill while MQTT is stalled**: per-module SOC
     is MQTT-only and the broker was (again) delivering nothing, so
     waiting for exact values wasn't a viable answer to the request.
     Each module now falls back to the OVERALL charge, clearly marked
     "≈" (segment fill + legend), with the note "≈ overall charge shown
     per module — exact per-module values arrive via MQTT". Exact
     mainSoc/040a values replace the estimate automatically when they
     land (anyEstimate disappears then).
- Verified via headless-Chrome screenshot with real (MQTT-stalled) data:
  both segments filled ≈24%, SB4 card gone.

## Battery card: vertical segmented view replaces the horizontal gauge (2026-09-26, user request)

- User: "show only the vertical not the horizontal." When expansionPacks
  > 0 the horizontal SOC gauge is no longer rendered at all —
  BatteryModules is now the card's hero view: upright segmented battery
  on the left, and beside it the overall SOC hero number + stored kWh +
  the min/floor/max limits (previously the gauge's tick labels, now a
  text row) + the module legend + status line. Cards WITHOUT expansions
  keep the horizontal gauge unchanged (single-module systems have
  nothing to segment).
- Also answered for the user: both segments showed the SAME fill level
  because both were the "≈" estimate (the overall charge) — exact
  per-module levels only exist on the MQTT 040a channel, stalled at the
  time. Nothing was wrong with the rendering.
- Verified via headless-Chrome screenshot: no horizontal gauge, vertical
  segments ≈22%, hero/limits/legend all present.

## MQTT stall diagnosed live (3rd recurrence) + per-module estimate reverted (2026-09-26, user: "my MQTT does not work? check the online account")

- Standalone diagnostic against the live account (AnkerMqtt, 75 s window):
  get_user_mqtt_info OK, connect OK, subscribe OK, realtime trigger
  publish OK — and ZERO messages routed by the broker. Same Anker-side
  stall signature as 2026-09-11 and 2026-09-22 (production /api/health:
  connected:true, fresh:false, lastDataAt:null). Nothing on our side is
  broken; the Anker app keeps working because it polls REST scen_info,
  which is also what we fall back to. No action possible; it self-heals
  when Anker's side recovers.
- User on the ≈-estimate per-module fill: "showing them both at 22%
  looks stupid." REVERTED: per-module segments show "—" again until real
  040a/0405-mainSoc data arrives, with the note "per-module SOC arrives
  automatically when Anker's push channel (MQTT) delivers — currently
  stalled on Anker's side". The estimate experiment lasted one day
  (v1.5.73 → v1.5.75) — identical fills looked fabricated, honest
  unknowns won.

## How the Anker app shows per-module data during a broker stall: BLE (2026-09-26, user report)

- User: "in the Anker app I see both Solarbank 2 and BP5000 with their
  temperatures and load percentage" — while our MQTT diagnostic got ZERO
  broker-routed messages. Explanation: the app has TWO channels to the
  device — cloud MQTT (stalled for the app too) and **Bluetooth LE
  direct to the device** when the phone is in range. The community
  reverse-engineered the MQTT binary format FROM the BT traffic
  (thomluther/anker-solix-api discussion #222): both carry the identical
  messages (0405 telemetry, 040a expansion). Verified there is NO
  REST/cloud equivalent for per-module data (docs/ANKER_SOLIX_API
  _v3.23.0.md + full scen_info payload). So the app's per-module view
  only works in BLE range during a stall.
- Opened issue #231: give the server its own BLE channel to the
  Solarbank (same philosophy as the meter's local Modbus) — our binary
  parser is already written (mqtt.js works unchanged over BLE); open
  questions are host Bluetooth hardware/range and the BLE stack choice.

## NOT a broker stall: MQTT subscription missed the A17C1's subtopics (2026-09-26 evening, the day's "3rd stall" entries are hereby CORRECTED)

- The user disproved the BLE theory ("I disabled bluetooth and see the
  same thing"), prompting a real test: a raw MQTT session trying the
  realtime trigger AND status-request variants got **46× 0405 + 33× 040a
  + 1× 0500 messages** — the broker was routing fine ALL DAY. Root
  cause: mqtt.js subscribed to `dt/{app}/{pn}/{sn}/` (bare, trailing
  slash). The A17C3 published telemetry on the BARE topic, so this
  worked for two weeks; the **A17C1 publishes on SUBTOPICS**
  (`…/param_info`, `…/state_info`), which a bare subscription never
  matches — so since the Plus→Pro swap we received nothing and it
  masqueraded as the third broker stall. My "diagnostic" even confirmed
  connect/subscribe/trigger all working and still concluded broker-side
  — the lesson: verify the SUBSCRIPTION matches where messages actually
  land before blaming the broker.
- Fix: subscribe `dt/{app}/{pn}/{sn}/#` (the # wildcard also matches the
  bare topic itself per MQTT spec — both generations covered).
- **First real per-module data, and it's dramatic**: main unit 59-60 %
  (mainSoc, 0405 a3 + 040a a3), BP5000 expansion **5 %** (SOH 100 %,
  25 °C, SN ASKDMVS0G29100325, status 2). The overall 19 % is exactly
  the capacity-weighted blend ((0.60×1.6 + 0.05×5.0)/6.6 ≈ 0.19 ✓) —
  the modules are severely imbalanced, which also retroactively proves
  the ≈-estimate idea (v1.5.73) was nonsense for real data. The
  Strategy tab now shows the two segments at their true, very different
  levels (screenshot verified: 5 % red expansion segment, 59 % green
  main segment, temps + SOH in the legend).
- The earlier entries "MQTT stall diagnosed live (3rd recurrence)" and
  "How the Anker app shows per-module data during a broker stall: BLE"
  are therefore WRONG for 2026-09-26 (the 09-11/09-22 stalls with the
  A17C3 may still have been real); issue #231 (BLE channel) got a
  correcting comment — BLE remains a valid independence option but the
  "the app needs BLE for this" premise was disproved.

## Battery modules: physical stack order + phone legend (2026-09-26, user correction)

- User: "the battery stack is first the solarbank and then the battery —
  this is how it's done in practice." The segmented view had it INVERTED
  (expansion on top); now the main unit (solarbank) is the TOP segment,
  expansion(s) below. Phone UX: legend rows stack name-over-detail on
  ≤600px (was mid-phrase wraps: "Expansion"/"1", "· 25 °C" alone),
  name nowrap, min-width:0 on the flex side column.
- Verification gotcha worth remembering: headless Chrome enforces a
  ~500px MINIMUM layout viewport, so a --window-size=390 screenshot
  clips right-aligned content and LOOKS like horizontal overflow when
  there is none. For real phone-width checks use CDP
  Emulation.setDeviceMetricsOverride (mobile: true) — that reported
  scrollW == 390, no overflow, and the earlier "clipping" was purely the
  artifact.

## PV cloud history destroyed by the site recreation — guard + split + self-repair (2026-09-26, user: "I still don't see the green in the flipped daily tiles")

- Root cause, three parts: (1) the Plus→Pro swap RECREATED the h-solar
  site, and the recreated site returns all-ZERO solar_production trends
  for every pre-creation day; (2) catchUpBatteryPvHistory's missing-day
  test was "!storedBatt OR !storedPv" — the NEW battery SN had no
  history, so ALL 31 days counted as missing and every one got a
  site-level PV refetch; (3) saveCloudPvTrend upserted those zeros over
  12 real days (09-14..25, verified in the db: 34 days × 73 rows, all
  0.0). pv_daily (local rollup) survived, which is why the totals still
  showed PV while the flipped bar charts lost all green.
- Fixes: saveCloudPvTrend now REFUSES an all-zero incoming trend over a
  nonzero stored day (zero-clobber guard); the backfill computes
  missing-battery and missing-PV days independently (a fresh battery SN
  can never again trigger a site-wide PV refetch); and a ONE-TIME
  startup repair (kv flag pv_shape_repair_v1) rebuilds each zeroed day
  from pv_daily's real produced total distributed over the most recent
  real day-shape (totals exact — verified 2.91/5.39/…/5.08 kWh match
  pv_daily to the decimal; the shape is approximate — today's shape
  counts as complete only from hour ≥ 20, otherwise the repair waits
  for the next restart). Production self-repairs on the next deploy.
- Verified: 10 days repaired on dev; flipped day tile for 09-24 shows
  green hours summing 0.47 ≈ pvKwh 0.48; /api/timeseries for 09-25
  shows a real curve (peak 713 W) integrating exactly 5.08 kWh.
- Note: 09-19/09-20 stay zero — pv_daily has no rows for them, so
  there's nothing real to reconstruct from (their totals were only ever
  in the destroyed cloud rows).

## Graph tab: battery history missing after the swap (2026-09-26, user report)

- Two compounding causes in /api/timeseries: (1) the battery cloud-anchor
  loop read only `latestBattery.sn` — the cross-SN continuity fix
  (v1.5.70) covered stats/ROI but MISSED this route, so pre-swap days
  anchored on the new SN's all-zero backfill artifacts and the graph's
  battery series went flat beyond the 48h local retention. Now iterates
  batterySns() with prefer-nonzero merging (the two physical batteries
  never ran simultaneously, so nonzero never conflicts; zeros fill only
  genuinely empty buckets). (2) The whole cloud-anchor section was gated
  on `poller.snapshot?.meter?.sn` — when Modbus is unreachable (dev, or
  any meter outage) grid AND battery cloud anchors silently died, the
  opposite of what they're for; now `?? getAnyDeviceSn()` like every
  other call site.
- Zero-clobber guard extended from saveCloudPvTrend to saveCloudTrend
  (ABS sums — meter power is signed): the recreated site had also
  upserted 31 days of zero battery trends under the new SN (harmless
  there — its own PK — but the class is now closed everywhere).
- Verified: 09-23 (pre-swap) batt 49 buckets max 26 W (the old unit's
  real morning discharge) + grid anchors restored on dev (no meter);
  09-25 batt max 566 W; 09-26+ untouched (new SN).

## i18n: English / German / Romanian (2026-09-27, user request — pattern from the h0me project)

- Full app internationalization following the reference project's pattern
  (/Users/lucian.hanga/private/lgit/h0me, plain-JS variant): nested
  dictionaries per language + dot-path keys + {placeholder} interpolation
  with fallback selected→en→key. New web/src/i18n/: translate.js
  (storage key h0mep0wer.language, detect de*/ro*/en), en.js (source of
  truth, 15 surface sections, ~320 keys), de.js, ro.js (full mirrors),
  LanguageProvider.jsx (context, useT/useLanguage/useSpeechLang, mirrors
  <html lang>, stops speech on language change). EN·DE·RO switcher in the
  header. Every component's static strings go through t() — server-
  generated strings (power-plan decision reasons, API payloads) stay
  as-is; units are language-neutral.
- **AI content per language**: GET /api/welcome?lang= + POST
  /api/welcome/refresh?lang= + POST /api/ask {lang} (validated en/de/ro,
  default AI_LANGUAGE). welcome_store cache is keyed per language
  (welcome:<lang>); the 2h scheduler warms ONLY the default language (AI
  cost unchanged), other languages lazy-refresh on request; per-language
  inflight dedupe Maps. The AI context's language field gets the FULL
  name (LANG_NAMES in welcome-sources.js) — prompts already said "see
  language field". Verified live: ?lang=de produced "Guten Abend! Hier
  ist der Energieabschluss für Samstag." The deterministic fallback
  stays English (documented).
- **Voice follows the language**: TTS — speak.js (split out of
  SpeakButton.jsx so LanguageProvider can stopSpeech() without a circular
  import) picks a voice by language prefix (Google voices preferred) with
  BCP-47 fallback; STT — AskButton sets rec.lang from useSpeechLang()
  (en-US/de-DE/ro-RO) and posts lang with the question.
- Gotchas hit: welcome.js's ask route lives in welcome.js, NOT index.js;
  statusQuo context used to spread language AFTER callStatusQuoAI set it
  (would clobber the full name — removed); usePolledResource refetches on
  URL change (verified — lang switch reloads the briefing without a
  flash); ECharts series names double as legend identity, so GraphTab/
  BackBars rebuild charts on language change (savedSpanMs survives).
- Verified: vite build; Strategy tab screenshots in DE and RO (switcher,
  translated chrome, gauge, modules, legends); German AI briefing
  generated end-to-end.

## Strategy PIN + header flags/one-row + Graph module tiles (2026-09-27, user requests, one PR)

- **Strategy PIN**: POST /api/power-plan/strategy now requires `pin` in
  the body, matched at REQUEST time against `STRATEGY_PIN` from .env
  (default 0000 — request-time read, immune to the dotenv-hoisting
  class). 403 {ok:false,error:"invalid PIN"} otherwise. Only that
  endpoint (enable/disable stays ungated on purpose). StrategyTab: the
  first change per tab session opens a PIN modal (reuses the .ask-*
  chrome, .pin-input style, numeric keyboard on phones); the PIN is
  kept in sessionStorage; a 403 re-asks with "wrong PIN" and the
  selection is never applied client-side-first. Verified: no/wrong pin
  → 403, 0000 with env unset → 200; modal screenshot; production .env
  needs STRATEGY_PIN set by the user (default 0000 until then).
- **Header**: language switcher uses flags 🇬🇧🇩🇪🇷🇴 instead of EN/DE/RO
  (user request); header is ONE row on desktop (flex-wrap: nowrap,
  nav scrolls horizontally with hidden scrollbar, buttons/h1/lang-switch
  flex-shrink: 0) — German tab titles had wrapped it to two rows — but
  TWO rows on phones (title+mic+flags row, nav on its own full-width
  row; user correction: tabs must not share the title row). Verified at
  390px + 1000px.
- **Graph tab: per-module tiles** (user: "visualization of the solarbank
  and attached battery temperatures + a tile with their load statuses"):
  new module_snapshots table (ts, module "main"/"expN", soc,
  temperature_c; 48h retention, pruned with battery_snapshots),
  persisted from MQTT 0405 (main) + 040a (expansions) in index.js;
  /api/timeseries Source 1d exposes socMain/socExp1/tempMain/tempExp1
  (per-bucket mean; NO cloud fallback — 040a is realtime-only, history
  exists from 2026-09-26 on). GraphTab gained per-graph `unit` (W/°C/%)
  for the axis + tooltip + stats line (graph.avgRes now takes {unit}),
  and two tiles: "Battery temperature" and "Battery charge per module".
  Also fixed a pre-existing quirk the tiles exposed: the stats "avg"
  was hardcoded to the GRID series for every graph ("avg 201 °C") —
  now per-graph avgKey (power graphs keep grid as before).
- Note: header/CI verification hit a real tooling fact — headless
  Chrome's remote-debugging port occasionally refuses the first
  connection; retrying with a fresh port/process works.

## Strategy tab phone UX polish (2026-09-27, user screenshot: "does not look right")

- Three fixes from the user's phone screenshot:
  1. The single native-mode/live-numbers info card rendered HALF-WIDTH
     (a lone card in the 2-col .cards grid) — now spans full width via
     .cards-single.
  2. The battery card header broke mid-word ("h-solarbank-/2") and the
     "+1 ext" badge split in two — .batt-card-head now wraps as whole
     groups (flex-wrap + children white-space: nowrap), so the SN drops
     to its own line intact instead.
  3. The big live line ("PV 0 W · house 438 W · SOC 5%") wrapped
     BETWEEN number and unit — strategy.liveLine and powerplan.inputs
     templates now use non-breaking spaces (U+00A0) between value and
     unit in all three dictionaries (i18n-safe: the text stays one
     translated template per language).
- Verified at real 390px emulation: name on one line, badge intact,
  legend stacked clean, single-card rule confirmed in markup.

## Ask AI: full energy + per-module context (2026-09-27, user request)

- The /api/ask context was just buildContext + live grid power. User:
  "it should get all the important information — production/consume for
  today, yesterday, … split on battery, solar, grid; the battery and
  extensions' current load status, temperature and historic values;
  weather/outside temperature/climate in the area; all the other
  significant information." Now the handler additionally fetches (best-
  effort, same internal-loopback pattern as the welcome refresh)
  /api/stats/overview (today/week/month byPeriod splits) and
  /api/stats/period?type=day&offset=1 (yesterday), exposed as
  live.energy {today, yesterday, week, month} (gridKwh/battKwh/pvKwh/
  pvProducedKwh/exportKwh/homeKwh per period), plus live.batteryModules
  (soc, mainUnitSoc, temperatureC, expansionPacks, expansions[] with
  soc/soh/temperatureC/status, and history24h = each module's 24h
  min/max SOC and temperature from module_snapshots). Weather/7-day
  forecast/PVGIS were already in buildContext. ASK_SYSTEM_PROMPT gained
  bullets explaining these blocks (answer splits from live.energy;
  expansions may be null while the realtime channel stalls — say so,
  don't guess).
- Verified with real asks: "Wie voll ist die Erweiterungsbatterie und
  wie warm ist sie?" → "Die Erweiterungsbatterie ist zu 5 Prozent
  geladen und hat 24 Grad Celsius." (the real 040a values);
  "how much did we produce and consume yesterday, split by source?" →
  "produced 5.08 kWh; consumed 11 kWh: 6.56 from the grid, 3.96
  supplied through the battery unit from PV, 0.48 from battery
  discharge; nothing was exported." — all exact, and correctly
  inverter-routed per the flow-model rule.

## Ask context: full battery size + factory-floor deep-sleep warning (2026-09-27, user requests)

- **Full battery size in the Ask context** (user: "put in the context
  also the full battery size: the one from solarbank + the extension"):
  live.batteryModules.capacity = {totalKwh, mainUnitKwh,
  perExpansionPackKwh} via the existing resolveConstants (1.6 + 5.0 =
  6.6 kWh); ASK prompt documents it. Verified: "Wie groß ist unsere
  Batterie insgesamt und wie ist sie aktuell geladen?" → "Die Batterie
  hat insgesamt 6,6 Kilowattstunden Kapazität. Aktuell ist sie zu 5
  Prozent geladen."
- **The 5% deep-sleep question** (user's Anker-app screenshot: "Device
  sleeping due to low battery. It will wake up automatically when solar
  power is available", battery 5%): the device behaved exactly as
  configured — native self-consumption honors its OWN Anker-app cutoff,
  which is the FACTORY 5% on the new Pro (the user's 8% died with the
  old Plus; flagged on swap day). It wakes with solar, it's not stuck —
  but the way to AVOID it is raising the discharge lower limit in the
  Anker app (8–10%). This is the documented 2026-09-23 decision: in
  native mode the device's own cutoff is the single honest knob, we
  deliberately don't run a margin watchdog. To keep it VISIBLE instead
  of decided-in-a-thread: BatteryCard now shows a warning whenever the
  account's discharge floor is ≤ 5% ("Discharge floor is at the factory
  5% — the battery can drain into deep sleep overnight… raise it in the
  Anker app (e.g. 8–10%)", en/de/ro), verified rendering live at 390px.

## PV repair v2: retryable + self-diagnosing (2026-09-27)

- User: "check the graph tab for the battery and PV production — the
  history is now shown." Battery history verified WORKING on production
  (cross-SN timeseries fix): 09-20..09-26 show the old unit's real
  values (51/94/97/13/2/340/377 W). But PV production was still flat
  for everything before 09-25 despite v1.5.87 being deployed and
  pv_daily having all the totals. Root cause of the repair not firing:
  v1's kv flag was set UNCONDITIONALLY — a startup with no reference
  shape (or 0 repaired days) latched the one-time repair off forever.
  v2: new flag key pv_shape_repair_v2, latched ONLY when days were
  actually repaired or verifiably nothing needs repairing, and every
  branch logs a line ("no reference shape", "0 repaired (N candidates)
  — will retry", "repaired N zeroed PV-history day(s)").
- Verified end-to-end on dev: re-zeroed 09-24 + cleared the flag +
  restart → "repaired 1 zeroed PV-history day(s)" and the day's sum is
  back to 2730.1 (= produced 0.91 kWh × 3000, exact). Clean systems log
  "nothing to repair — all days intact" and latch.
- Production action: redeploy → the startup log will either show the
  repair firing (graph gets its green back) or say exactly which branch
  it took.

## PV graph still flat: "HH:MM" vs "HH:MM:SS" duplicate rows (2026-09-27, fixed live on production via SSH)

- The v2 repair correctly reported "nothing to repair — all days intact"
  (the v1 repair HAD written real values), yet the graph stayed flat:
  the recreated site returns solar_production labels as **"HH:MM"** while
  older syncs AND the repair wrote **"HH:MM:SS"** — every affected day
  held BOTH rows per 20-min interval (145 rows/day: 73 zero + 72 real),
  and the plain read's first row per bucket (the zero one) shadowed the
  real values. Confirmed live on production's DB (ssh lh@192.168.1.10 —
  server is h-iot-serv, checkout ~/lgit/h0me-p0wer, docker compose
  volume /data/data.db).
- Fix, three parts (db.js): getCloudPvDayPower DEDUPES per normalized
  interval (label[:5]) preferring the max-power row; saveCloudPvTrend
  NORMALIZES labels to "HH:MM:SS" on write so upserts replace instead of
  duplicating; an idempotent boot-time DELETE removes short-label zero
  rows shadowed by a nonzero sibling. Verified on dev (graph shows real
  curves 09-21..09-25: 1068/1016/874/235/482 W), then deployed to
  production via SSH and verified there.
- Note: production's meter now answers at a NEW IP (192.168.1.16, was
  .102 — the meter re-pair reset Modbus AND its DHCP lease; the server
  .env on h-iot-serv was updated accordingly).

## Production access & deploy boundary (2026-09-27, user instruction)

- SSH access to production exists and works: `ssh lh@192.168.1.10`
  (host h-iot-serv, checkout `~/lgit/h0me-p0wer`, Docker named volume
  with the DB at /data/data.db inside the container). It was used ONCE
  (2026-09-27) for the PV-history emergency repair, at the user's
  explicit request.
- **From now on production updates are the user's own step again**
  (explicit instruction 2026-09-27 — same as the standing rule). This
  repo's job stops at commit/PR/merge to `main`; the user runs
  `git pull --ff-only && docker compose up -d --build` themselves.
  SSH may still be used for READ-ONLY diagnosis when the user asks
  (logs, DB queries) — never for deploys/restarts unless they
  explicitly request it again.

## Battery information: labeled per device + expansion subsection (2026-09-27, user request)

- User asked whether the expanded "Battery information" describes the
  Solarbank 2 Pro or the BP5000 (answer: the Pro — config via its SN,
  status from its own telemetry; the extension only appeared in the
  modules view). Made unambiguous: the Status card is now titled
  "Status · Solarbank (controller)", the Configuration card carries a
  muted "applies to the whole stack (main unit + expansion)" note, and
  each expansion pack gets its OWN card in the expanded area (charge
  level, SOH, temperature, battery status, serial number — from
  live.expansions, en/de/ro). Verified with a screenshot of the
  expanded section (3 cards, real 040a values).
- Also observed: the user raised the discharge floor to 8% (the
  deep-sleep recommendation) — the gauge reads min 8% / floor 11% and
  the factory-floor warning is gone by construction.

## Activity log + header bell (2026-09-27, user request: "some activity log where you log these major decisions... read aloud... notify")

- Structured journal of the MAJOR decisions, not every preset write:
  activity_log table (id, ts, level, kind, params — never pre-rendered
  text, so every entry renders in the selected UI language), capped at
  200 rows. One `activity(kind, params)` helper in index.js persists +
  instantly pushes {type:"activity"} over the existing WS channel;
  GET /api/activity?limit= serves the baseline poll.
- Emit points: power-plan (strategy/trigger/manual changes via
  setStrategy, native-mode on/off, floor_guard enter/exit from BOTH
  latches — dischargeToTarget's holdingAtFloor AND passthroughOnly's
  hard-zero at the raw floor, the user's exact "why is it charging at
  8%?" scenario, plus export_correction), index.js (meter up/down
  transitions — skipped in MODBUS_TRANSIENT dev mode, MQTT fresh/stalled
  transitions, battery_swapped on the MQTT rebind, expansion_detected on
  first 040a pack, pv_history_repaired), battery-params (floor_changed
  detected on config refresh).
- Frontend: ActivityBell in the header (bell + unread badge from a
  localStorage watermark + pulse on WS push — useLiveStream now forwards
  {type:"activity"} alongside live), panel reusing the .ask-* chrome:
  timestamped translated entries, new entries accent-highlighted
  (watermark frozen at open), per-entry SpeakButton (reads in the
  selected language via the existing speech.js machinery). i18n kinds:
  strategy_changed, trigger_changed, manualDischarge.on/off,
  nativeMode.on/off, floorGuard.enter/exit, export_correction, meter.up/
  down, mqtt.fresh/stalled, battery_swapped, expansion_detected,
  floor_changed, pv_history_repaired (en/de/ro).
- Verified live: strategy toggles + boot-time expansion detection land
  in /api/activity; badge counts unseen; panel renders highlighted with
  speak buttons.

## passthroughOnly floor guard: release hysteresis (2026-09-27, user-observed oscillation)

- User (house priority + manual + don't-discharge): "Home consumption
  constantly changes without modifying consumers; PV swings between
  house / not-to-house / charging battery — something is wrong with the
  algorithm." Confirmed the mechanism live: the passthrough floor guard
  blocked at soc <= floor and released at soc > floor with NO
  hysteresis — the whole-point SOC jitters 8↔9 at the floor, so the
  preset flip-flopped 0 ↔ ~220 W every couple of minutes (PV swinging
  battery↔house, Home = grid + inverter out swinging with it, and the
  demandW feedback amplifying through the write-discipline settling
  guards). Fix: the guard now releases only at floor +
  DISCHARGE_RESUME_HYSTERESIS_PCT (3 points, the same constant the
  discharge path's latch already used). Simulated through the real
  method: soc sequence 9,8,9,8,9,10,8,10,11,10,9,8 → stays blocked
  through the entire 8-10 jitter, releases exactly at 11, re-enters at
  8. The Activity log's floor_guard enter/exit entries now also mean
  something stable (one pair per real floor event, not per blip).
- Second, unrelated observation from the same data (NOT a bug, no
  change): with the expansion module at 7% (below the 8% floor), the
  DEVICE itself routes PV into charging the low module (~110 W) and
  lets the grid carry the house even while our passthrough target is
  nonzero — device-level pack protection until the expansion recovers.

## Home display smoothing ~25 s (2026-09-27, user: "Home still oscillates, the Anker app looks fine")

- After the floor-guard hysteresis (v1.5.93), the remaining Home
  oscillation was the MEASUREMENT itself: home = raw meter net +
  inverter output, and the meter's net jitters ±25-35 W from the
  documented phase artifact (single-phase inverter on L1, loads on L3).
  Evidence over 2 min with outW=0: grid 183→240 W, home tracking it
  exactly (173→243). The 5 s GRID_DISPLAY_SMOOTH_MS covers only the
  grid NODE, not the sum; the Anker app conditions its Home Load
  device-side and looks steady. Fix: getSmoothedHomeConsumption() — a
  ~25 s time-windowed rolling mean applied ONLY to the displayed
  flow.home.consumption (both /api/flow and the WS push share it); the
  power plan keeps the unsmoothed despiked median-of-3 (reaction speed
  is the controller's, display steadiness is the user's).

## Home display: use the Anker app's own home_load_power (2026-09-27, supersedes the v1.5.94 smoothing)

- User: "the Anker app displays correctly (~500 W), our Live tab shows
  ~300 and oscillates." Root cause, finally pinned with simultaneous
  live data: our Home summed TWO feeds with different latencies — the
  1 s local meter + the cloud-lagged inverter output — so every output
  transition produced a phantom swing (the 2026-09-17 cross-feed
  artifact class), and my v1.5.94 attempt (25 s rolling mean) only hid
  it by making every transition display WRONG for ~25 s (the ~300 vs
  ~500 the user compared). The Anker app's own Home Load
  (`home_load_power` = grid_to_home + to_home_load) comes from ONE feed
  with ONE timestamp, already conditioned device-side — verified
  live: 442 = 254 + 188 exactly, while our lagged mix read 252.
  refreshHomeConsumption() now prefers homeLoadW when the battery feed
  is online (meter+outW fallback when it's down); the despike
  median-of-3 stays for its transient incidents; the v1.5.94 display
  smoother is REVERTED (pure lag on a single conditioned feed).
  Verified live: home reads ~386-425 tracking homeLoadW (≈ the Anker
  app's display), no more ±30 W phase jitter, no transition lag.

## PV→Home arc: sticky visibility (2026-09-27, display-only)

- User: "the PV power sent to house oscillates between being displayed
  and not displayed" (Home itself was fine by then). The flow diagram's
  Edge hid the active arc the moment its tweened value hit exactly 0 —
  and pvToHome (gated on outputW > 0, pvW − chargeW) hits 0 transiently
  during regulation (momentary output clamp, one charge≥PV report).
  Display-only fix: the pv-home edge is now STICKY — it stays active as
  long as the flow was positive within a ~12 s hold window and hides
  only after a sustained zero (a genuinely off flow, e.g. night).
  Other edges unchanged (the grid edges already have their deadband).

## ROOT CAUSE of the whole oscillation saga: MQTT vs REST outputW semantics (2026-09-27, deep review)

- The user demanded a deep review ("quality decreased since yesterday").
  They were right: v1.5.93-96 patched SYMPTOMS of one root cause.
  **Raw 0405 capture proved it**: during pure PV passthrough, b7
  (bat_discharge_power) reads 0 while d3 (output_power) reads ~320.
  mqtt.js's merge PREFERRED b7 ("dischargeW") — but b7 is CELLS-ONLY
  discharge while scen_info's output_power (what REST writes into the
  same latestBattery.outputW) is the TOTAL inverter output. Once
  v1.5.77's wildcard fix made MQTT deliver on the Pro (09-26 evening),
  MQTT (0) and REST (330) alternated every few seconds — outputW
  flickered, and with it: the PV→Home arc, the Home line (grid +
  outW), the battery gauge's cellsW, and the graphs' battOut/Home.
  Before v1.5.77, MQTT delivered NOTHING on the Pro → REST-only →
  consistent → "worked fine yesterday."
- **Fix**: the merge now prefers d3 (total) — outputW:
  out.outputW ?? out.dischargeW ?? out.acOutputW. Same class in c4: it
  is home_demand (≈ home_load_power), NOT to_home_load — remapped to
  homeLoadW; toHomeW is REST-only now (the MQTT data object also no
  longer overwrites REST channels with nulls — only present values are
  forwarded). Verified live: pv.toHome steady 318-381 over 90 s
  (was flipping 0↔330), home smooth.
- **Cascade cleanup**: the v1.5.96 sticky-arc hack REVERTED (values are
  stable without it). Kept deliberately: v1.5.93 floor hysteresis
  (correct on its own), v1.5.95 homeLoadW display (still the best Home
  source — the Anker app's own channel), v1.5.92 activity log.
- Known artifact, no action: battery_snapshots rows from the
  09-26-evening→09-27-morning flicker window hold alternating 0/total
  output_w — graphs covering that window average them out oddly; they
  age out with the 48 h retention.
- User suggestion, answered: "use the Anker API data for display — it's
  always good there." That IS the direction: PV/battery/Home-load are
  all cloud-sourced already (scen_info REST + MQTT, now semantically
  consistent); Home specifically is the Anker app's own home_load_power
  since v1.5.95. Grid stays on the local meter BY DESIGN (1 s
  resolution, per-phase detail, offline-proof) with the cloud-live
  fallback — that part is our advantage over the app, not a bug.

## Graph tab: per-phase (L1/L2/L3) toggle (2026-09-27, long-standing ideas item)

- The "Home Power Usage" graph gains an L1·L2·L3 button in its controls
  row: swaps the source-split series (grid/PV/battery/home) for the
  three phase lines — data was always in /api/timeseries (l1/l2/l3),
  just never surfaced there. Signed phases — live on production: L1 =
  −178 W (the single-phase inverter's feed) while L3 = +354 W (the
  loads), which is also the visual explanation for the meter's net
  jitter users see on the grid node. Reuses the existing re-init path
  (same mechanism as the language-switch series swap); i18n
  (en/de/ro) for the button + tooltip. Verified: legend/series swap on
  dev; phase data confirmed full on production (61/61 buckets). Empty
  on dev only because its meter is unreachable (phases are local-
  meter-only data — cloud has no phase channels).
- Also triaged #212 (SB2 Pro onboarding): commented as mostly done
  (registration ✓, MQTT verified via the raw 0405 capture, expansion
  ✓); only multi-solarbank solarbank_list handling remains, moved to
  the #216 switchover context.

## Simple view toggle ("Tesla way") (2026-09-27, user request)

- A view-mode toggle (◉ full / ◑ simple) in the header next to the
  language flags, persisted like the language (new ViewProvider,
  localStorage h0mep0wer.view). Simple mode = ONE calm screen: the
  animated flow diagram at hero size, the upright segmented battery
  stack underneath, a quiet updated stamp — no nav, no cards, no
  decision panels; the important values live ON the visuals.
- Reused controls, as requested ("reuse the current controls maybe in a
  simple configuration"): FlowDiagram unchanged; BatteryModules was
  EXTRACTED from BatteryTab.jsx into web/src/battery/BatteryModules.jsx
  (BatteryTab imports it back — no duplication) so SimpleHome can render
  it standalone. Data: same /api/flow + /api/battery/params polls as the
  Live tab, WS pushes merged for instant updates. i18n tooltips
  (en/de/ro). Header keeps mic/bell/view-toggle/flags/version in both
  modes; nav hides only in simple mode.
- Verified via CDP: toggle swaps nav→SimpleHome, flow + modules render,
  screenshot shows the minimal Tesla-like layout.

## Phone header: two rows even with all the new controls (2026-09-27, user: "something expands on the second line because it's too long")

- The activity bell + view toggle pushed row 1 (title + mic + flags)
  past 390px, so the language flags wrapped to their OWN row — the
  phone header became THREE rows (measured 138px). The ≤600px layout
  is now explicitly ordered: row 1 = title + flags (flags pinned with
  margin-left:auto so they can never leave row 1), row 2 = mic + bell +
  view toggle + nav (nav takes the remaining width and scrolls).
  Verified via CDP at real 390px emulation in BOTH modes: 102px header
  in full, 97px in simple, scrollW == 390, no overflow anywhere.

## Spartan top bar (2026-09-27, user: "the languages make it only one button, the notification something more spartan, tabs on a second line")

- Language switcher is now ONE cycling flag button (tap cycles EN → DE →
  RO) instead of three buttons — .lang-btn replaces .lang-switch (dead
  CSS removed; base + ≤600px ordering rules consolidated).
- Activity notification: the loud red count bubble is now a small,
  spartan orange dot in the bell's corner (.activity-dot), no number.
- Phone header final layout (verified at real 390px): row 1 = title +
  flag + mic + bell + view-toggle (fits again thanks to the single flag
  button); row 2 = the tab names, full width, own line (user: "the tabs
  selection names should be on a second line under the title line").
  Header 102px, scrollW == 390, desktop unchanged (single row).

## Dock era: h-power is the system — dual solarbanks + meter swap + site-bind via API (2026-09-27)

- The user commissioned the Power Dock (AE100) and moved everything to
  h-power (recreated AGAIN as d2cb5b1b-…): SB4 (socket A) + SB2 Pro
  (socket B) + meter-2. Self-consumption initially produced ZERO output:
  the meter was missing from the recreated site. Fixed VIA THE API (user
  asked "can't you do it through API?"): get_addable_site_list confirmed
  meter-2 addable, then `POST power_service/v1/site/add_site_devices`
  with `{site_id, grid_list: [{device_sn, device_pn}]}` bound it —
  grid_to_home_power went live immediately. (The repeater/LAN-discovery
  limitation the app complained about is bypassed by the site binding —
  the cloud relays the meter's data.) Lesson: Anker's 10000 "Failed to
  request" means the BODY SHAPE is wrong; grid_list is the meter list.
- **App adaptations shipped**: getBatteryInfo() returns the AGGREGATE of
  ALL solarbanks on the site (summed outputW/chargeW/pvW — sums of valid
  per-unit flow invariants stay valid; SOC = the site's capacity-weighted
  total_battery_power) + members[] per unit; index.js keeps a
  latestBatteries map (SN → unit, MQTT-only fields preserved per unit)
  with one AnkerMqtt client PER unit (batteryMqtts map; the AE103 is
  REST-ONLY — its 0405 map is NOT ours: decoded soc=0 vs real 17% —
  gated via MQTT_KNOWN_PN until its map is verified, ticket #210);
  battery-params batteries[] = [aggregate(aggregate:true, capacity = Σ
  members), ...members(member:true, per-model capacity + storedKwh)];
  BatteryTab renders ALL of them again (the v1.5.73 slice(0,1) predated
  the dock), aggregate card never shows the per-module view, members show
  theirs; member note text replaces "not part of the house system".
  syncSecondBattery/second-site machinery REMOVED (the second battery is
  a member now; epic #215 will rebuild multi-site properly if ever
  needed). AE103 added to BASE_BY_PN (5.0 kWh base; AC/PV caps
  datasheet-approximate until #210 verifies).
- **Meter swap continuity (user: "reuse the house consumption, grid, PV,
  battery history for the new system")**: meters are the cloud_history
  devices with month/year rows (batteries only have day) — new
  getMeterSns() + getCloudTrendMulti() (energy sums per label across
  meters; day power prefers fresher nonzero) + getBatterySns() now
  EXCLUDES meter SNs by that shape (meter-1 would otherwise read as a
  battery!). stats.js (monthKwh/monthRows/dayGrid/top-days/earliest),
  roi-baseline avgDailyImportKwh, welcome-ai consumption averages,
  energy-day dayGridImportKwh, and the timeseries meter anchors all
  aggregate across meter SNs; catchUpCloudHistory backfills every meter
  SN (meter-2's own history starts at its link date). grid_daily/
  snapshots are date/ts-keyed — already continuous.
- Live data verified on dev against the docked system: aggregate
  "Battery system" 14% / 1.62 of 11.6 kWh / 477 W discharge; members
  SB4 (5 kWh) + Pro (6.6 kWh, modules main 19% / exp 12%) each with
  their own card; flow Home == Anker's home_load; MQTT per-unit fresh.
- PRODUCTION config step (user's deploy): METER_IP=192.168.1.15
  (meter-2) in the server .env + Modbus TCP re-enabled on meter-2 (its
  reads currently hang — power-cycle/re-toggle fixes it). The site
  anchor then resolves h-power via meter-2's SN automatically.

## Battery display rework: all-vertical Strategy cards + per-module graphs (2026-09-27, user requests)

- **Strategy tab** (user: "both solarbanks vertical one near the other
  with extensions if they exist; get rid of the horizontal views; remove
  the horizontal code for good; metrics underneath each unit"): the
  horizontal gauge JSX AND its CSS (batt-gauge-body/fill/cap/tick*,
  batt-shimmer) are DELETED from git, not just hidden. BatteryModules
  handles single-module units (one full-height segment — the SB4 and the
  aggregate) so EVERY card is vertical; .battery-list is now a wrapping
  side-by-side row (cards flex 1 1 300px); the metrics legend rows stack
  name-over-detail everywhere (the side-by-side detail wrapped
  mid-phrase inside the narrower unit cards); the aggregate card drops
  the misleading inherited pn/SN and renders as ONE system segment
  (BatteryModules `single` prop) instead of the Pro's modules.
- **Graph tab** (user: "Battery, Battery temperature, charge per module
  — all batteries and their extensions; Home/Production/Battery stay
  united"): module_snapshots are now keyed by each PHYSICAL module's SN
  (unit SN per solarbank, pack SN per expansion) — written from MQTT
  0405/040a AND from the REST sync (the SB4 is REST-only but its SOC now
  lands in history too); legacy "main"/"exp1" keys age out with the 48h
  retention, no migration needed. /api/timeseries emits dynamic
  soc__<sn>/temp__<sn> bucket fields + a `modules` meta list; GraphTab's
  two module charts build their series dynamically from the module list
  (MODULE_COLORS palette), i18n keys for the dead fixed series removed.
  Verified: 3 modules in the legends, dynamic fields in the payload
  (legacy main/exp1 keys orphan silently for 48h — invisible since the
  series come from the meta list, not the fields).

## Dock-era Home consumption + system capacity fixes (2026-09-27, user report)

- User: "in the live tab, you have again problems calculating the house
  consumption — check the Anker app and compare." Root cause found by
  sampling our /api/flow and raw scen_info simultaneously: our Home
  (flow.home.consumption) lagged/wandered up to ~150 W off the real
  house load while scen_info's home_load_power matched the physical
  identity EXACTLY on every sample (home_load_power == grid_to_home +
  total_output_power − pv_to_grid). Three compounding causes:
  1. **The aggregate's homeLoadW lost its fast refresh.** Pre-dock, the
     Pro's MQTT c4 (home_demand ≈ home_load_power) merged straight onto
     latestBattery at 3-5 s cadence. The dock-era upsertMember keeps
     MQTT fields member-local, so the aggregate's homeLoadW refreshed
     only via REST every 10 s.
  2. **c4 is NOT whole-house demand behind a dock** (verified live via
     temporary instrumentation: Pro's c4=183 while the house drew 443 —
     it tracks the unit's OWN output). So MQTT can never refresh the
     whole-house figure in a multi-unit site; scen_info's
     home_load_power is the only correct channel.
  3. **The 3 s REST fast path (Anker-app parity) was gated OFF whenever
     the Pro's MQTT was fresh** — always — so home_load_power never got
     the fast cadence. Gate now: skip the fast path only when MQTT is
     fresh AND the site has ≤ 1 solarbank (single-unit sites DO get a
     fast home via MQTT c4, promoted to the aggregate again in
     recomputeAggregate). Dock-era sites run scen_info at ~3 s whenever
     a UI watches (~20 req/min, the documented on-demand precedent).
  4. **The despike lagged by design**: it pushed a sample on every WS
     push, so duplicates of the stale REST value dominated the
     median-of-3 for ~2 push cycles after each refresh (up to ~20 s of
     pure lag). Now samples on CHANGE only, padding a short history
     with its oldest value so a lone transient misreport (the
     2026-09-17 incident class) is still rejected.
- **System capacity was wrong everywhere the aggregate is shown**:
  resolveConstants(b.pn, b.expansionPacks) on the aggregate used the
  PRIMARY unit's pn with the SUM of all members' packs → 6.6 kWh
  instead of 11.6 (SB4 5.0 + Pro 1.6 + BP5000 5.0). New
  systemCapacityKwh() (battery-params.js) sums resolveConstants per
  member; used by /api/flow (battery.capacityKwh — drives the Live
  tab's ETA), /api/battery/params (constants.capacityKwh — storedKwh,
  the gauge's "X of Y kWh") and welcome.js's batteryModules.capacity.
- Verified live: ours vs scene_home tracks within ~10-40 W transiently
  and converges (was 100-150 W off for 15+ s stretches); /api/flow cap
  11.6; /api/battery/params aggregate 11.6/stored 1.16@10%, members
  5.0/6.6. Meter-2 Modbus still hangs (user-side power-cycle pending),
  so grid stays cloud-live — unaffected by this fix.

## Solarbank 4 (AE103) MQTT map + its BP5000 expansion (2026-09-28, user added a BP5000 to the SB4)

- User: "I added an extension battery for the Solarbank 4 — 10 kWh, system
  16.6 kWh." Capacity adapted automatically (sub_package_num=1 via
  scen_info → resolveConstants), but the SB4 was REST-only (ticket #210's
  open half): no per-module data, no fast telemetry.
- The community map (thomluther/anker-solix-api mqttmap.py) HAS
  _AE103_0405/_AE103_0404/_AE103_040a — a DIFFERENT wire layout than the
  SB2 family: SOC in a3 (ad is output_power there — the blind SB2-map
  reuse on 2026-09-27 decoded soc=0), temperature a5, and ALL power
  fields raw watts (community parser factor default is 1 — SB2 uses
  ×0.1/×0.01 deci/centiwatts). Implemented per-pn map selection
  (fields0405For) + decodeExpansionDataAE103 (040a: a3=total soc, a4=
  main pack composite, a5..a9 packs; offsets 26 temp / 27 status / 28
  soc / 29 soh; NO separate pack SN — sn-less packs get a stable
  synthetic "<unitSn>-exp<N>" key in index.js's onExpansion so
  module_snapshots, /api/timeseries modules meta and the UI key them
  identically). AE103 added to MQTT_KNOWN_PN.
- **Live-verified against REST** (night, discharging): MQTT soc=27 ==
  REST 27; out(ad)=370-380 == REST output_power 370; charge=0 ==
  REST bat_charge_power=0 after the sign fix — ac
  battery_power_signed read −380 WHILE discharging, so POSITIVE =
  charging (chargeW = max(0, ac)). battery_status a4: 1 = discharging
  (community map had "?" there). SB4's BP5000 decoded: 48% SOC,
  SOH 100%, 20 °C (main pack 8% → unit 27% capacity-weighted ✓).
- **Dock-era caveat, verified**: behind the Power Dock the AE103's c4
  (grid_power_signed) reads exactly −outputW and c5 (home_demand) reads
  0 while the house drew ~350 W — both unit-local, NOT whole-system
  channels; scen_info home_load_power stays the whole-house source.
  Not wired into the aggregate.
- BatteryModules legend detail: NBSP between numbers and units so
  wraps happen only at " · " separators ("SOH 100 %" no longer splits).
- Ticket #210's remaining half: SB4 CONTROL surface (set schedule /
  usage mode writes) still unverified. PV field factors (c6-c9, ab)
  unverifiable tonight (PV=0) — sanity-check them on the next sunny
  day against REST photovoltaic_power.

## Module-history semantics fix + two-row header on all widths (2026-09-28)

- **Module SOC history mixed two semantics under one key** (found while
  verifying the SB4's graphs): the module_snapshots key is the unit SN,
  and MQTT 040a writes the MAIN PACK's SOC under it — but the REST sync
  wrote the unit-TOTAL soc under the same key (and the AE103's 0405
  `?? d.soc` fallback did too, since AE103's 0405 a3 IS the unit total,
  unlike the SB2's a3 = main pack). Result: the SB4's module line read a
  meaningless 18% (mix of main-pack 8% and unit-total 27%). Fixes:
  syncBatteryInner writes module snapshots only for models with NO MQTT
  map (`!MQTT_KNOWN_PN.has(m.pn)`); the onData fallback is gated to
  non-AE103 (`d.mainSoc ?? (pn === "AE103" ? null : d.soc)`). A gap
  during an MQTT stall is more honest than a mixed value.
- **Header: two rows on ALL widths** (user request — browser should look
  like the phone view): row 1 = title + flag/mic/bell/view-toggle (+
  version, desktop only), row 2 = tab nav full width. The explicit
  flex orders + the flag button's auto margin moved from the phone media
  query to the BASE header rule; the media query keeps only
  phone-specific sizing. nav scrolls horizontally rather than producing
  a third row. Verified by screenshot at 1280px and 390px.

## Outside temperature overlay on the battery-temperature chart (2026-09-28, user request)

- User: "Graph tab — battery temperature: add also the outside
  temperature, obtained by scraping the website which gives the
  temperature for the current address from the config file."
  Implemented via Open-Meteo's hourly API instead of HTML scraping —
  same HOME_ADDRESS from .env (geocoded via the Welcome tab's existing
  Nominatim + KV-cache path), but a stable API rather than markup that
  breaks on every redesign. Free, keyless.
- `fetchHourlyTemperatures()` (welcome-sources.js): Open-Meteo forecast
  endpoint with `past_days=31&forecast_days=1&hourly=temperature_2m` —
  one call covers every chart window up to 30d. `getOutsideTempSeries()`
  (index.js) KV-caches the hourly series for 60 min (key
  `outsideTempHourlyV1`) so the Graph tab's constant zoom/pan refetches
  never hit Open-Meteo; a failed refresh serves the stale cache; no
  HOME_ADDRESS → feature silently off.
- /api/timeseries merged `outsideTempC` per bucket (nearest hourly
  sample) — the handler became async (wrapped with a .catch → 500
  envelope; everything else inside stays synchronous).
- GraphTab: the battery-temperature chart appends a static "Outside"
  series after the dynamic module series — dashed, neutral grey
  (#90a4ae), width 1, so it reads as a reference line, not a fifth
  module. i18n: graph.series.outsideTemp (en "Outside" / de "Außen" /
  ro "Exterior"). lineStyle gained a `dashed` prop.
- Verified: all 721 buckets of a 24h window carry outsideTempC
  (6.7-26.7 °C, plausible late-September); screenshot shows the dashed
  line tracing the overnight dip under the four module-temperature
  lines with the Outside legend entry.

## Strategy tab: decision-card polish + horizontal Battery-system summary tile (2026-09-28, user requests)

- **Decision card** ("Native self-consumption active / PV · house · SOC /
  reason · last write"): restructured into .decision-card — title, one-line
  muted reason, labeled metric chips (PV/House/SOC, i18n strategy.metric.*),
  and the last-write timestamp pinned BOTTOM-RIGHT (.decision-ts) instead
  of appended to the reason text. Applied to both the native/anker_app
  single card and the preset-path inputs card.
- **"Battery system" aggregate is no longer a battery-shaped gauge** (user:
  "should not be a battery tile... horizontal tile"): new BatterySystemTile
  in BatteryTab.jsx — hero capacity-weighted SOC % + stored kWh, a 0–100 %
  horizontal bar (hatched reserve zone below min SOC, live fill in the
  level color, ticks at min / effective floor / max SOC), four capacity
  figures (usable now to the effective floor / available now incl. reserve
  / usable window min→max / total capacity), total discharge rate with the
  floor ETA, last-update bottom-right. The collapsible Battery information
  section survives: BatteryCard's details block was extracted into a
  shared BatteryDetails component used by both the unit cards and the
  system tile. Server: the aggregate entry's expansions now span EVERY
  member's packs (was the primary's only — the details section rendered an
  empty second card), with constants.expansionPacks to match.
- Bar-label collision guards: "0" hidden when min ≤ 10 %, "100" hidden
  when max ≥ 90 %, the max label end-aligned at its tick near the edge.
  NBSPs keep numbers glued to units.
- i18n battery.system.* in en/de/ro. Verified by screenshot at 1280px and
  390px (bar, metrics, ETA, bottom-right timestamps all render; unit
  cards unaffected). The decision card itself couldn't be exercised live
  on dev (POWER_PLAN_DISABLE=true → no ticks, no lastDecision) — markup
  is the same card chrome as before, only rearranged.

## Battery-system tile: summary-only, no details toggle (2026-09-28, user follow-up)

- User: "remove the 'Battery information ▸' from the tile which you just
  updated." The BatterySystemTile no longer renders BatteryDetails — the
  aggregate is summary-only now; per-unit details live on the unit cards.
  BatteryDetails is back to being BatteryCard-only; BatterySystemTile's
  onRefresh prop dropped. Verified by screenshot.

## Unit battery tiles: glass-cylinder restyle + per-unit details (2026-09-28, user request + reference pictures)

- User provided two reference images (liquid-fill battery cylinders with
  lightning arcs; 5-step red→orange→yellow→lime→green level ramp) and
  asked the unit tiles (solarbank + extension) to follow that language.
  BatteryModules.jsx restyled accordingly: dark glass tube with metallic
  terminal nub + base band, per-module "liquid" fills with a glossy
  surface ellipse (radial-gradient ::before), the 5-step ramp computed
  from EACH module's own SOC (seg-crit/low/mid/good/full), and a soft
  light streak flowing UP while charging / DOWN while discharging
  (.flow-up/.flow-down on the container, driven by the card's existing
  dominant-direction mode) — the reference's lightning extrapolated into
  an animation our flat style can carry; prefers-reduced-motion disables
  it. Each segment now also shows its stored kWh under the SOC %, and the
  legend rows carry "stored / capacity kWh · soc % · SOH · temp".
- **Collapsible details on every unit card** (BatteryDetails restructured):
  a Capacity card for every unit (total / main / per-expansion / max AC
  output / max PV input, plus the usable window only where the account
  limits are actually known — the primary unit), the config card only
  when config exists, the status card, and one card per expansion pack.
  Members previously got only the "per-unit live view" note (kept, under
  the toggle). i18n battery.details.* in en/de/ro.
- Verified by screenshot (desktop + phone): SB4 main 8 % red / ext 35 %
  yellow with kWh labels, Pro main 16 % / ext 15 %, toggles present,
  layout intact.

## Mobile battery-card fixes: full-width legend + label pills (2026-09-28, user report)

- User screenshot: on the phone the unit cards' module legend detail
  ("1.7 / 5 kWh · 34 % · SOH 100 % · 21 °C") wrapped, leaving "21 °C"
  dangling — the side column next to the 72px cylinder only has ~250px
  at 390px, the line needs ~300px. Fix (CSS only): inside the ≤600px
  media query, `.batt-modules` gets `flex-wrap: wrap` and
  `.batt-modules-side` gets `display: contents`, so hero + legend become
  direct flex children and the legend wraps to a FULL-WIDTH row below
  the cylinder — one line in en/de/ro. Desktop unchanged; the simple
  view inherits the same fix.
- Same screenshots showed the segment SOC/kWh labels struck through by
  the fill's glossy surface ellipse whenever the fill level sits at
  label height (z-index/text-shadow alone didn't stop the bright band
  from cutting the glyphs). `.batt-seg-soc`/`.batt-seg-kwh` now carry a
  dark pill backdrop (`rgba(0,0,0,.45)`, all widths).
- Verification tooling note: drove headless Chrome via CDP
  `Emulation.setDeviceMetricsOverride` (390×844, mobile:true, DSR 2 —
  the exact mechanism DevTools device mode uses) against the dev server
  with live data. Two harness gotchas: hash-only navigation does NOT
  remount the app (language/view localStorage changes need a real
  `Page.reload`), and the simple-view toggle's persisted state survives
  into later screenshots of other tabs (reset `h0mep0wer.view`).
  Verified post-fix: one-line legend details EN+DE on both unit cards,
  legible pill labels on all segments, simple view fixed the same way,
  desktop 1280px unaffected, scrollW == 390 everywhere.

## Battery status badges: expressive icons replace chevron stack + ⏏ (2026-09-28, user request)

- The charge/discharge status lines carried a TRIPLE-symbol clutter:
  cascading ▲▲▲/▼▼▼ chevron spans PLUS an in-text ⚡/⏏ glyph from the
  i18n strings — and ⏏ reads as "eject", not "battery out". Replaced
  with one `StatusBadge` (BatteryTab.jsx): a round tinted badge holding
  a single emoji — ⚡ charging (green tint) / 🔋 discharging (purple
  tint) / 💤 idle (grey) — with a gentle scale+brightness pulse only
  while energy actually flows (prefers-reduced-motion disables it).
  Used by both the unit cards and the Battery-system tile status lines;
  the i18n `battery.status.*` strings lost their emoji prefixes (the
  icon is JSX now, not text). `.batt-chevs` CSS deleted.
- Same symbol swap for consistency in the two other live surfaces:
  Live tab's Battery tile value (⏏ −NW → 🔋 −NW, idle gets 💤) and the
  flow diagram's battery node label.
- Verified by screenshot at 390px and 1280px with live discharging
  data; scrollW == 390 unchanged.

## Live tab: all PV strings per unit, connected vs disconnected (2026-09-28, user request)

- User: "now there are more PVs installed and there is the possibility to
  have even more... display in the expanded Solar PV all the PVs, enabled
  = connected, disabled = disconnected." scen_info carries per-UNIT
  per-channel PV: each solarbank entry has `pv_power` {pv1..pv4, total}
  and `pv_name` {pvN_name, user-renamable} — every MPPT channel,
  wired or not. There is NO connection flag in the payload.
- `getBatteryInfo()` members now carry `pvChannels: [{n, name, watts}]`
  (channel count taken from pv_power's own keys, not hardcoded to 4).
- **Connected = "ever seen producing"**: `decoratePvChannels()` (index.js,
  on every REST sync) marks a channel connected when watts > 5, recorded
  STICKY in kv (`pvSeen:<unitSn>:<n>`) — at night every channel reads 0 W,
  so only a persistent marker distinguishes "wired" from "empty". A newly
  wired string lights up with its first sunny hour. NOTE: no bootstrap
  from history — markers accumulate from first deploy of this version, so
  on a fresh DB everything shows "not connected" until the next sunny
  period (battery_snapshots' pv1_w/pv2_w are the SITE-level solar_power
  fields and don't map cleanly onto per-unit channels under the dock —
  today they read 0 all day while the SB4 produced 4.61 kWh).
- `/api/flow` battery gains `pvUnits: [{sn, name, channels}]`; the
  aggregate's members now come from the upserted (decorated +
  MQTT-preserved) map, not raw REST members.
- Live tab Details → Solar PV: Total card + one channel group PER UNIT
  (unit name label only when > 1 unit). Connected channels are normal
  flippable phase-cards with live watts; disconnected ones are dimmed,
  dashed, non-flippable "not connected" cards (i18n en/de/ro). Old
  aggregate PV1/PV2 cards remain as a fallback when no pvUnits exist
  (DB-fallback battery). Per-channel kWh-today sublabels dropped — the
  pv1_w/pv2_w integration no longer maps to identifiable unit channels.
- Verified: pvUnits payload live; sticky markers flip channels to
  connected; screenshots phone (390px, full-width stacked cards) +
  desktop (side-by-side), scrollW == 390.

## Battery state icons: MDI SVG paths replace emoji (2026-09-28, user request)

- User: the charging/discharging/idle status deserves "some kind of icon —
  search the best representation". Emoji render platform-dependently and
  clash with the spartan style; the reference set for home-energy
  dashboards is MDI (Home Assistant's family). New
  `web/src/components/StateIcon.jsx` inlines three MDI paths
  (Apache-2.0, no dependency): battery-charging (bolt) / battery-arrow-down
  (draining) / power-standby (idle). `fill: currentColor` — the icons
  inherit the state colors (green/purple/grey).
- Used by BatteryTab's StatusBadge (unit cards + system tile; badge tint
  + pulse unchanged) and the Live tab's Battery tile value line
  (`.batt-card-value svg` alignment). The flow diagram's battery node
  keeps its emoji — it's SVG <text>, embedding paths there is a layout
  change for near-zero gain.

## Graph tab: taller charts (2026-09-28, user request)

- `.chart-box-sm` 220→320px desktop, 140→210px phone — with five stacked
  charts the small boxes flattened short swings into noise ("make the
  graphs higher so we can see better the components"). The landscape-phone
  rule (`(100dvh - 220px)/3`, ~70px strips, written when there were three
  charts) replaced with a fixed 210px — five charts can't share one
  landscape viewport, the page scrolls instead.
- Verified: desktop + 390px screenshots, all five charts legible,
  scrollW == 390.

## Graph module charts: meta list is data ∪ live, not live-only (2026-09-28, user report)

- User: "Battery temperature / charge per module should show all 4
  (solarbanks + extensions) and the outside temp — why did you remove
  them?" Nothing was removed deliberately: the `modules` meta list in
  /api/timeseries was built from the LIVE members map alone — but
  expansion-pack state is MQTT-only, so after any restart with a stalled
  broker (or before the first 040a arrives) the extension series silently
  vanished even though their history sat in module_snapshots. Now the meta
  is the UNION of live members (names, order) and the module keys actually
  present in the window's data (Source 1d collects them while bucketing);
  DB-only keys get named via the live unit ("<unit> ext N") or fall back
  to the raw key. Legacy "main"/"exp1" keys and a malformed "-exp" (no
  index) stray key are filtered out explicitly.

## Strategy cards: taller cylinders, per-card timestamps, status spacing (2026-09-28, user requests)

- `.batt-seg` 180→260px desktop, 150→200px phone ("make the batteries
  longer/higher").
- Every unit card gets the bottom-right "updated HH:MM:SS" stamp the
  system tile already had (`.batt-sys-ts` reused; `.batt-gauge-card` is
  now position:relative with extra bottom padding so the status line
  never collides with the stamp).
- `.batt-status` gains margin-top — breathing room between the module
  legend and the discharging line.

## Dashboard top-days: symmetric 4-metric grid (2026-09-28, user request)

- The Highest/Lowest production days tiles used ragged free-text lines
  ("battery 0.39 kWh out · 2.15 kWh in"). Now each day renders a fixed
  4-cell grid — HOUSE / GRID / BATTERY OUT / BATTERY IN, muted uppercase
  label above, tabular colored value below (grid orange, discharge
  purple; battery-in stays grey per the Dashboard convention) — all four
  cells always shown (0 kWh included) for symmetry. i18n keys changed
  from sentence templates to plain labels (en/de/ro).

## Header buttons: uniform box (2026-09-28, user request)

- The flag/mic/bell/view-toggle buttons had four slightly different
  padding/font-size combinations. One shared rule: inline-flex, centered,
  width 2.4em, same padding/font-size/line-height — all four measure
  exactly 38×29px (44px min-height on coarse pointers still applies to
  all equally).

## Strategy decision card: full-width on phones + label-over-value metrics (2026-09-28, user screenshot)

- User screenshot: the native-mode decision card rendered HALF-width on
  the phone with the "last write" timestamp overlapping the SOC metric.
  Root cause: the ≤600px media rule `.cards { repeat(2, 1fr) }` comes
  AFTER the base `.cards-single { 1fr }` and wins the equal-specificity
  tie — the lone card got a half-width cell (same tie-break class as the
  2026-09-13 min-width bug: media-query overrides must come after or
  out-specify). Fixed with `.cards.cards-single { 1fr }` inside the media
  query. The metrics chips are now label-ABOVE-value cells (same pattern
  as the Dashboard's top-days metric grid), so they stack cleanly instead
  of scattering into the corner timestamp's space.
- Verified via a static harness page (the card needs a live power-plan
  decision, which POWER_PLAN_DISABLE=true on dev never produces):
  full-width 366px at 390px, no timestamp overlap.

## Simple view: both batteries as parallel vertical stacks (2026-09-28, user request)

- User: "in the simplified view present both batteries vertical, parallel,
  one near the other, with the texts including the percentage
  underneath." SimpleHome used to render the AGGREGATE stack only; now it
  renders one BatteryModules column per UNIT (members from
  /api/battery/params; falls back to the aggregate/primary for
  single-battery setups). BatteryModules gains a `stacked` prop: cylinder
  on top, all texts centered underneath — unit name (`.batt-modules-title`,
  rendered first under the cylinder), hero % + kWh, then the per-module
  legend. Phones keep both columns SIDE BY SIDE (flex-wrap: nowrap, gap
  1.25rem, legend rows 0.72rem — long detail lines wrap at the " · "
  separators, NBSP keeps number+unit together). Per-unit zone badge
  (LOW/FULL) computed per unit.
- Verified: desktop (two parallel stacks, centered texts) + 390px phone
  (side by side, scrollW == 390).

## Simple view: per-unit status+ETA, three charts, Today tile, proportional stacks, default view (2026-09-28, user requests)

- **Status + ETA per unit** (replacing the per-module legend in the simple
  view, user request): each stack shows the same charging/discharging/idle
  StatusBadge + "empty/full in ≈ …" as the Strategy cards — StatusBadge is
  now EXPORTED from BatteryTab.jsx; batteryEtaHours targets the SYSTEM's
  ceiling/floor (members carry no config; aggregate's config = primary's
  account limits). `mode` is now also passed so the cylinder's flow streak
  animates. BatteryModules gained `legend` (false in simple view) and
  `heightPx` props.
- **Three read-only charts** (`web/src/simple/SimpleCharts.jsx`): Home
  Power Usage (grid/PV/battery stacked + home line), Power Production
  (total), Battery charge/discharge — the Graph tab's G1–G3 definitions,
  but interaction-free: fixed trailing 24h window, no zoom/span buttons,
  60 s refresh. The row derivations (pvHomeOf/cellsNetOf/homeOf/…) moved
  to `web/src/graph/derive.js`, imported by BOTH GraphTab and SimpleCharts
  — one definition, no drift.
- **Today tile at the end** (user: "but just for today!"): Dashboard's
  SourceCard is now exported and rendered with type="day" — flip side
  (hourly bars) and ‹ › day navigation work unchanged.
- **Default view is SIMPLE** for fresh visitors (ViewProvider loadView —
  an explicit stored choice still wins).
- **Cylinders proportional to capacity**: SB4 (10 kWh) renders visibly
  taller than the Pro (6.6 kWh) — heightPx = base(260/200px) × cap/maxCap,
  floored at 55% so small units stay legible; cylinders are BOTTOM-aligned
  (margin-top: auto) so they "stand" on the same line and the
  name/%/status texts align across columns. `.batt-gauge-pct` is nowrap
  ("13 %" never splits in narrow columns).
- Verified: fresh profile lands in simple view; phone (390px, scrollW
  390) + desktop screenshots; Today tile flip verified via CDP click;
  SB4 "idle" state confirmed correct against live data (it hit its own
  10% cutoff — outputW 0 while the Pro carried the house).

## Flow diagram: Anker-app channels + generic FlowView control (2026-09-29, user request + analysis)

- **Analysis (delivered as a report first)**: same-second live capture
  showed our Home 521 W vs the app's 658 W — the display-side median-of-3
  despike (added for the CONTROLLER's transient protection) lagging a real
  load change; arcs were derived from mixed-freshness fields. Decision per
  the user's direction: the live flow DIAGRAM displays Anker's own
  scen_info channels (the direct Modbus connection brings no advantage
  there); the meter stays for DB/timeseries/stats (1 s, per-phase,
  offline-proof).
- **/api/flow gains a `diagram` block** (computeFlowPayload):
  homeW=home_load_power RAW (the despiked refreshHomeConsumption() now
  feeds ONLY powerPlan.tick), gridToHomeW/pvToGridW from grid_info,
  battToHomeW=Σ bat_discharge_power (new member+aggregate field in
  anker-cloud.js — the app's own battery→house channel),
  pvToBattW=Σ bat_charge_power, pvToHomeW=to_home_load−Σdischarge (≥0),
  pvW=Σ photovoltaic_power, batterySoc=total_battery_power, and
  timeToEmptyH = stored kWh ÷ (avgDailyHomeKwh7d()/24) — the 7-day-average
  consumption the user asked for, computed from energy-day.js helpers
  (home = grid import + cells + PV-to-home per finished day, SN-array
  safe), memoized 1 h, null with < 3 days of data. Everything falls back
  to the previous derived values when the battery feed is down. The arcs
  close EXACTLY to the Home node (grid_to_home + to_home_load ==
  home_load_power) — verified live: all 7 channel comparisons OK +
  identity closes.
- **The four Live-tab TILES deliberately keep their own sources** (meter
  where available) — the request was about the graph; tile↔arc source
  split is documented in computeFlowPayload.
- **Generic control**: web/src/flow/ — model.js (buildFlowModel: the ONE
  place payload→nodes/edges; Grid node carries NO value per the user,
  battery node = soc% + "≈ {eta}"), FlowView.jsx (<FlowView flow
  variant="basic"> — the single control both views use; variants are a
  registry, an artistic variant with icon nodes plugs in WITHOUT touching
  the model), variants/basic.jsx (the current SVG presentation + tweened
  labels, moved verbatim-ish). FlowDiagram.jsx DELETED; LiveTab +
  SimpleHome both render FlowView. i18n flow.eta "≈ {eta}" (en/de/ro).
- **Same PR: simple-view centering** (user screenshot): the per-unit
  status line's ETA ("full in ≈ 149h 22m") pushed the column off-center —
  ETA now on its OWN centered line below the status text; simple charts'
  titles and legends centered.
- Verified: live same-second channel comparison ALL OK; 7-day average
  per-day print matches the Dashboard's own figures; screenshots both
  views phone+desktop (Grid node valueless, battery node "8% · ≈ 9h 42m"),
  scrollW == 390.

## Grid arc: dominant direction + negative-channel clamp (2026-09-29, user report)

- User: "between grid and home the arc goes both directions." The new
  app-channel model draws grid→home from grid_to_home_power AND
  home→grid from photovoltaic_to_grid_power — two SEPARATE channels
  (the old diagram had ONE signed value, so only one direction could
  draw). Both can be nonzero at once (per-phase import on L3 + inverter
  export on L1, plus timing), and pv_to_grid can even read a small
  NEGATIVE (seen live: −7) — which drew an export arc labeled "−7 W"
  next to the import arc. model.js now nets them
  (max(0,import) − max(0,export), dominant direction only — the same
  rule the battery pair always used) and basic.jsx's Edge hides any arc
  with w <= 0 (was only w == 0).

## PV→Home arc: to_home_load is unit-local behind the dock (2026-09-29, user report)

- User: "PV to House + Grid to House don't add up to Home" (screenshot:
  210 + 51 ≠ 518). Root cause found live: behind the Power Dock the
  site-level scen_info `to_home_load` carries only ONE unit's output
  (verified: 210 == h-solarbank-4's output_power while the Pro pushed
  another 342 W). My v1.5.118 formula `to_home_load − Σdischarge` was
  pre-dock correct, dock-wrong. Fixed: `pvToHomeW = max(0, Σ output_power
  − photovoltaic_to_grid_power − Σ bat_discharge_power)` — closes exactly
  via the validated identity grid_to_home + Σoutput − pv_to_grid ==
  home_load_power. Verified live: 17+371+0 = 388 vs home 387 (Δ 1 W
  rounding); PV split 371+938=1309 vs 1319 (Δ 10 W inverter losses).

## Simple-view stack alignment + arc label legibility (2026-09-29, user screenshots)

- **Desktop: cylinders were TOP-aligned** despite the v1.5.117
  margin-top:auto rule — measured live: the flex column had zero free
  main-axis space, so the auto margin resolved to 0. Replaced with a
  deterministic slot: `.batt-seg-slot` reserves the tallest stack's
  height (`slotHeightPx`, = baseH) and bottom-aligns the cylinder inside
  (flex-end). Cylinders now stand on the same line like the physical
  stack; texts align across columns. Verified by measurement: both
  cylinder bottoms at y=778.
- **PV→Battery arc label sat ON the dashed line** — diagonal edges now
  offset their label PERPENDICULAR to the arc (always above it), and
  every arc label gets a dark outline (`paintOrder="stroke"` +
  strokeWidth 3 in the flow diagram's palette) so it stays legible even
  when a line passes underneath. Vertical/horizontal edge label
  positions unchanged.

## Battery energy-rain animation + taller simple-view stacks (2026-09-29, user requests)

- Simple-view cylinders taller: baseH 260→300 desktop, 200→230 phone
  (heightPx/slotHeightPx scale from it, so capacity proportions hold).
- **Charging/discharging animation, researched conventions**: charging =
  particles flowing IN top-down, discharging = the mirror (drifting up
  and out) — fill-colored drops raining through the glass tube
  (`.batt-rain`, 4 staggered drops, color from the unit's current seg-*
  level ramp; `rain-in`/`rain-out` = animation-direction reverse).
  Replaces the old subtle ::after light streak (deleted). Below the
  segment labels (they keep z-index 1); prefers-reduced-motion hides it.
  Applies to BOTH the simple view and the Strategy unit cards (same
  BatteryModules), driven by the card's dominant-direction mode.
- Verified with two timed screenshots catching drops mid-fall on both
  units while charging (live state: PV splitting into both), desktop +
  phone; scrollW == 390.

## Aggregate SOC: one writer (REST total_battery_power) (2026-09-29, user report)

- User: the Battery-system tile oscillated 17%↔18% within 5 s while
  charging 932 W (physically impossible — 932 W × 5 s = 0.08% of 16.6
  kWh). Root cause: TWO writers — REST sync wrote the site's own
  total_battery_power; every MQTT message recomputed a capacity-weighted
  mean via weightedSoc(). The two straddle a rounding boundary at
  different moments → flip-flop. Fix: recomputeAggregate() no longer
  touches soc — the aggregate SOC comes only from Anker's site-level
  total_battery_power (what the app displays; SOC moves far too slowly
  to need MQTT cadence). weightedSoc() deleted (dead). Also summed
  dischargeW in recomputeAggregate (the flow diagram's batt→home arc
  reads it since v1.5.118 — it went stale between REST syncs under MQTT
  cadence). Verified: 40 s watch with interleaved MQTT/REST — steady.

## Simple view: 4-face flip chart tiles + Week/Month tiles + equal battery columns (2026-09-29, user requests)

- **QuadFlipTile** (`web/src/components/QuadFlipTile.jsx`): generic
  round-robin multi-face flipper — tap the title (or the tile) to cycle
  faces. Single-content swap (rotate edge-on → onFlip fires at the
  invisible moment → rotate back), no fixed pixel dimensions needed;
  same >10px drag guard as FlipTile; reduced-motion aware. Controlled:
  the parent owns the face index (it drives data loading).
- **SimpleCharts reworked**: each of the three tiles (Home Power Usage /
  Power Production / Battery) is now a 4-face tile cycling
  12h → 24h → 1w → 1h (user's face order); each face fetches its own
  /api/timeseries window (points=600, 60 s refresh for the active face);
  x-axis switches to day+time labels on the 7d face; legend hidden (the
  title button carries identity + current span "· 12h ⟳"). Chart re-inits
  per fetch (60 s cadence + flips — the 1-3 Hz re-init storm class from
  the Live mini-charts can't happen here).
- **Week + Month tiles** under Today: the Dashboard's real SourceCards
  (flip + ‹ › period nav included), stacked in a 460px centered column
  (.simple-periods replaces .simple-today).
- **Equal battery columns** (user screenshot: pair off-center when only
  one unit charged): content-sized columns drifted when one status block
  was taller (charging+ETA vs bare "idle") — now flex 1 1 0 + max-width
  320px, symmetric regardless of content (verified: both columns 173px,
  symmetric margins at 390px).

## Swipe gestures: no more tab switching; period tiles swipe through history (2026-09-29, user request)

- **Removed** the global swipe-left/right tab navigation (App.jsx) — tabs
  are switched via the tab bar only now.
- **SourceCard (Dashboard period tiles + the simple view's Today/Week/
  Month)**: swiping left on a card goes to the OLDER period (‹), right to
  the NEWER (›) — same go() as the chevron buttons; 50px minimum,
  horizontal must dominate 1.5×, gestures starting on buttons ignored,
  FlipTile's >10px drag guard still prevents accidental flips. Works on
  the flipped (bar-chart) side too.
- Verified via CDP touch events: Today →(swipe left)→ Yesterday
  →(swipe right)→ Today; background swipes no longer change the tab.

## Cross-source field mixing: the Battery-tile oscillation (2026-09-29, user report)

- User: "without changes in home load or PV, the PV→battery arc and the
  Live-tile numbers oscillate from −xxx to +xxx or 0 to xxx." Observed
  live: the tile jumped 733→914→778 W within seconds and BOTH charge and
  cells were simultaneously large (457/329). Root cause: the REST sync
  overwrote each unit's power/SOC fields every 10 s while that unit's MQTT
  was fresh — the two sources' values are seconds apart, so fields that
  are internally consistent per SOURCE (pvW/chargeW/outputW/dischargeW)
  got mixed ACROSS sources inside one member object. deriveBatteryFlow on
  that mix produced bogus simultaneous charge+discharge per unit, and the
  aggregate's dominant-direction mode flipped when the bogus pair crossed.
  Same class as the 2026-09-27 b7/d3 outputW saga — but ACROSS channels.
- Fix (index.js syncBatteryInner): while a unit's MQTT is fresh, REST
  does NOT overwrite that unit's soc/pvW/chargeW/outputW/dischargeW
  (deleted from the REST upsert; upsertMember keeps the previous —
  MQTT-fresh — values). After the upserts, recomputeAggregate() rebuilds
  the aggregate's sums from the preserved members, so the aggregate no
  longer alternates REST-sums vs MQTT-sums either (the ±40 W jitter).
  soc aggregate untouched (single REST writer since v1.5.123). When MQTT
  stalls, isFresh() goes false and REST fills in again automatically.
- Verified live: charge 678-707 W smooth drift (real PV wobble), cells
  0, soc steady, no mode flips over 45 s.

## Live tiles follow the same app channels as the diagram (2026-09-29, user report)

- User screenshot (a few-seconds transition): diagram Grid arc 10 W while
  the Grid TILE read 992 W "meter direct", Battery tile −188 W while the
  PV→Home arc exceeded PV production. The tiles mixed the 1 s local meter
  with cloud channels; during device transitions the two genuinely
  diverge, and the Anker app "is always ok" because it shows ONE payload.
  Per the user's standing direction ("if the direct connection brings no
  advantage, do it like the Anker app"), the tile-facing blocks of
  /api/flow now prefer the app channels whenever the battery feed is live:
  grid.import/export = grid_to_home_power / max(0, photovoltaic_to_grid),
  battery.cells = Σ bat_discharge_power (?? derived), pv.toHome = the
  diagram's value, home.consumption = home_load_power RAW (the despike
  stays with the controller). Meter values remain the fallback when the
  feed is down, and remain the source for DB/graphs/stats/watchdog. The
  "meter direct/online" badge still reflects meter health; the grid tile
  labels the displayed value "via cloud". Verified: tiles ≡ diagram
  field-for-field on a live sample; screenshot shows 929 PV → 455 home +
  478 battery, house 625, grid 41 — matching arcs exactly.

## Progressive battery color + 7-day coverage + simple-view spacing (2026-09-29, user requests)

- **Progressive fill color** (user: "are you changing progressively the
  color of the battery animated content?" — it was the 5-step ramp):
  continuous hue sweep hsl 4 (red, 0%) → 140 (green, 100%) via `socHue()`
  in BatteryModules — applied to the module fills (inline gradient) AND
  the rain drops (`--rain-color` CSS var). SEG_LEVELS/segLevel and the
  seg-* CSS ramp + per-level rain colors deleted; the flow-up/flow-down
  streak classes removed from the JSX (the streak was already replaced
  by the rain).
- **"Covers ≈ Xh at average use"** (7-day average consumption — the same
  avgDailyHomeKwh7d() the diagram's battery node uses, 2026-09-29):
  /api/battery/params gains `coverH` per entry (aggregate + every member;
  new getAvgHomeKwh7d dep on registerBatteryParamsRoute). Shown as a
  muted line under the status on: the simple view's per-unit stacks, the
  Strategy tab's unit cards, and the Battery-system tile — distinct from
  the current-rate ETA. i18n battery.coverAvg en/de/ro.
- **Spacing**: `.simple-charts` gains margin-top 1.75rem (user: "put some
  space between the battery and the graphs").
- Verified: coverH consistent (system 30.3h ≈ SB4 18.2h + Pro 12.5h);
  screenshots phone simple + strategy (all three placements), scrollW
  == 390.

## Cells discharge: derived everywhere — bat_discharge_power is unreliable (2026-09-29, user reports)

- User: "the Live tab's battery→home arc shows NOTHING while the Anker
  app shows discharging" and "one battery discharging, one idle, but the
  TOTAL shows idle too — the total should be a composition." Live proof:
  Σoutput 270 W with ΣPV+Σcharge 132 W (≈138 W provably from cells) while
  `bat_discharge_power` read 0 on BOTH units. The discharge channel is
  simply not trustworthy; v1.5.118/v1.5.127 had switched the arc and the
  tile to it. The WS live-merge then overwrote the params-computed
  derived cellsW with the channel's 0 → system tile "idle".
- Fix: battToHomeW (arc), battery.cells (tile) and pvToHomeW are DERIVED
  again — from the same app channels and closing the validated identity
  (output = pvThrough + cells; home = grid_to_home + Σoutput −
  pv_to_grid). pvToHomeW = max(0, Σoutput − pvToGrid − cellsDerived).
  Verified live: grid 0 + pvHome 121 + batt 182 = 303 vs home 298 (Δ 5 W
  rounding); tile cells == arc; params' aggregate + members consistent
  (system discharging 190 W, composition of SB4 100 + Pro 90).
- The dischargeW field stays in the payload for reference/debugging but
  no longer feeds any display.

## Simple view: section dividers + text alignment + night PV arc (2026-09-29, user requests)

- **Section dividers** (`web/src/components/SectionTitle.jsx`): minimal
  centered uppercase label with hairlines flanking it (standard dashboard
  composition pattern — researched; decoration only, no data). SimpleHome
  sections: Power Flow / Batteries / Trends / Totals (i18n simple.* in
  en/de/ro; reuses live.powerFlow).
- **Battery texts misaligned between the two columns** (user screenshot):
  the ≤600px `display: contents` side-flattening (built for the Strategy
  cards' legend wrap) applied to the STACKED layout too, landing the two
  columns' text rows at different heights. The flattening rules are now
  scoped `:not(.stacked)`; stacked mode keeps a real centered side column.
  The coverage line ("covers ≈ … at average use") is nowrap + 0.72rem on
  phones so it never wraps to two rows in a ~173px column.
- **"3 W from PV while PV produces nothing"** (user screenshot): the
  PV→Home arc glowed at night — output/cells channel wobble left a small
  remainder on pvToHomeW (output − pvToGrid − cells). Now CAPPED at
  current production (PV→home can never exceed it): `min(pvW, …)` — at
  night pvW=0 forces 0.
- Verified: pvToHome 0 at night; phone + desktop screenshots (dividers,
  aligned columns, single-line coverage); scrollW == 390 both.

## One "time until empty" basis everywhere (2026-09-29, user report)

- User: "the tile is not right" — the Battery tile read "empty in ≈ < 1
  min" while the flow node read "≈ 3h 54m". Three different bases had
  grown apart: tile = current rate to the effective floor; node = average
  rate to ZERO; cards' coverage = average rate to zero. Unified:
  - **Floor basis everywhere**: node timeToEmptyH and params' coverH now
    measure to the EFFECTIVE floor (account floor + controller margin —
    floorEffPct computed once in computeFlowPayload, shared via the
    getFloorPct dep), null at/below the floor (the node then shows just
    the %, the coverage lines hide).
  - **No more "< 1 min"**: batteryEtaHours returns null when the
    discharge ETA computes under 2 minutes (at the floor the estimate is
    meaningless — the device simply stops there).
- Verified at the floor (soc 11% == floor 11%): node shows "11%", tile
  shows just "discharging 365 W", no coverage lines — nothing contradicts.

## Four-area review #2 — findings fixed (2026-09-29/30, user-requested thorough review)

Four parallel reviewers (backend / power-plan+params / frontend /
cross-cutting), every finding re-verified by hand before fixing:
- **Grid tile never consumed flow.grid** (v1.5.127's frontend half was
  never wired): LiveTab now reads flow.grid import−export (app channels),
  meter is the fallback; the old flowDisplay deadband wrapper was dead
  code (the model reads diagram.*) — the ±20 W deadband moved INTO
  model.js's grid-net.
- **appCh had no freshness gate + num() null→0**: grid channels now
  null-preserve (numOrNull), and a dedicated lastRestSyncAt timestamp
  (set on each successful scen_info sync; b.ts can't be used — MQTT
  merges refresh it) gates appCh/getGridLive/refreshHomeConsumption at
  60 s → a dead cloud falls back to the meter instead of freezing.
- **SB4's day-trend was never synced** (primary-SN-only since the dock):
  regular sync AND catchUpBatteryPvHistory now iterate batterySns() with
  per-SN missing-day sets — fixes the undercounted "From battery" on
  finished days, top-days, ROI savings, and the 7-day-average behind
  coverH/timeToEmptyH (which was biased HIGH).
- **welcome-ai.js dailyImportRows referenced undefined `meterSns`**
  (pre-existing since the meter swap — every scheduled Welcome refresh
  failed); now takes the meter SN array properly.
- SimpleCharts: memoized chartDef (dispose/init storm on every WS push)
  + rows cleared on face flip (stale-span flash). SimpleHome: REST poll
  overwrites unconditionally (`prev ?? flowRest` never fired), per-unit
  ETAs use the flow payload's effective floor (a third basis removed).
  batteryEtaHours suppresses < 2 min ETAs on the CHARGING branch too.
  floorEffPct drops the +3 margin in native mode (the device enforces the
  bare cutoff there — matches StrategyTab's gauge). mqtt.js forwards only
  non-null fields (a missing SOC no longer overwrites a good one).
  Dead: dischargeW aggregate sum removed, .simple-today CSS removed.
  Minors: SectionTitle is a real heading (aria-level 2), QuadFlipTile
  cleans its timers, "6 h cache" comments → 1 h, .env.example documents
  the tuning vars (PROBE_*/HYSTERESIS_*/EXPORT_CORRECT_MIN_W/
  EXPANSION_PACK_KWH/MQTT_DEBUG), README documents the simple-default
  view + all-MPPT PV channels.
- Verified: fresh-sync flow identity closes (Δ 0), Grid tile == arc ==
  House tile; welcome error gone from the log; build + node --check pass;
  scrollW == 390.

## Module charts: fixed caps, no power-robustCap (2026-09-30, user report)

- User screenshots (30d): the battery-temperature chart scaled to 300 °C
  and charge-per-module to 300 %, each with a nonsense "peak 610 W
  (off-scale)" note. Root cause: applyRows() ran robustCap() (built for
  power graphs) on the °C/% module charts too — battCellsOf() over the
  shared timeseries rows yields real battery watts, so the axis cap became
  ~610 (in °C/%!) and the clipped-peak note showed W. robustCap() now runs
  ONLY on the three power graphs (gi <= 2); module charts get fixed caps:
  °C → max 60 (min auto — outside temps go below 0 in winter), % → exactly
  0..100. The off-scale note can no longer fire there.

## Strategy cards: capacity-proportional cylinders (2026-09-30, user request)

- User: "make the battery in the second tile proportionally smaller than
  the one in the first tile... tiles and texts stay the same size and
  properly aligned." The Strategy unit cards rendered both cylinders at
  the same fixed height. Now the same heightPx/slotHeightPx mechanism as
  the simple view: BatteryTab computes maxCap across member units and
  baseH (260/200px); each BatteryCard forwards heightPx (= baseH ×
  max(0.55, cap/maxCap)) + slotHeightPx (= baseH) to BatteryModules; the
  slot's height style no longer requires stacked mode. Result (measured):
  SB4 cylinder 270px vs Pro 182px (66% ≈ 6.6/10 kWh), both cards exactly
  392px tall, bottoms aligned, text rows aligned.

## Unit cards: headroom between title and cylinder (2026-09-30, user request)

- User: "the battery is very close to the title on the left tile." The
  tallest cylinder (SB4, fills its whole slot) had its terminal nub (10px
  above the tube) right under the card title — .batt-modules' 0.9rem top
  margin was visually tight. `.batt-gauge-card .batt-modules` gets
  margin-top 1.3rem (uniform — equal card heights/alignment unaffected,
  verified: both cards 398px, bottoms aligned).

## Discharge ETA = 7-day-average figure everywhere (2026-09-30, user report)

- User: "the estimated unload time is not based on the average consumption
  of the last 7 days — it changes every time the battery feed changes"
  (screenshot: discharging 10 W read "empty in ≈ 265h 36m"). The
  current-rate ETA explodes at low discharge rates and jumps every few
  seconds. Now: the DISCHARGE estimate everywhere is the stable
  average-rate-to-effective-floor figure — the Live tab tile shows
  `diagram.timeToEmptyH` ("empty in ≈ 12h 30m", verified); the Strategy
  unit cards / system tile / simple stacks show NO separate discharge ETA
  (their "covers ≈ … at average use" line already carries exactly that
  number — showing both read as two contradicting figures). Charging keeps
  the current-rate estimate (PV-driven, steady).

## "This year" tile: aggregate across meters (2026-09-30, user report)

- User: "the this year calculation is wrong" — the year tile read 98.85
  kWh while "This month" read 364.73 (year must be ≥ month). Root cause:
  both year paths (byPeriod.year in /api/stats/overview AND the
  /api/stats/period year navigation) read a SINGLE meter's year rows via
  getCloudTrend(sn, "year", …) — after the meter-1 → meter-2 swap the
  tile showed only one meter's share. Month/week already aggregated via
  getCloudTrendMulti(meterSns, …) — the year paths now do too. Verified
  on dev: year == month (223.58 ≈ 223.6 — only September has data there).

## PV repair v3: physical caps on repaired days (2026-09-30, user report)

- User (30d graphs): "there was not such high momentary production...
  nor such a high discharge in the past." Production's cloud_pv_history
  peaked 1454-2140 W on 09-12..25 — the v2 repair amplified the borrowed
  shape past the hardware when a day's produced total exceeded the shape
  day's (scale = produced/shapeSum × a narrow tall shape peak = 2000+ W
  on a 1 kWp system). And the Battery chart's impossible −1500/−2000 W
  "charging" needles were DOWNSTREAM: cellsNetOf = battOut − pvHome with
  pvHome computed against the inflated PV. One root cause.
- Fix: cap-and-redistribute (`capAndRedistribute` + `pvRepairCapW`) —
  each repaired interval capped at the physical max for its date
  (pre-expansion ≤ 2026-09-25: 1050 W = the 1 kWp balcony era; later:
  PV_PEAK_KWP × 1000 × 1.05), the excess redistributed over the day's
  other producing intervals — totals stay exact. v2's zeroed-day repair
  uses the same helper now; v3 (`pv_shape_repair_v3`) re-repairs days
  whose stored peak exceeds the cap (v2 had already latched its flag on
  production). Verified on dev: 8 days re-repaired, peaks ≤ 807 W,
  totals match pv_daily exactly (09-15: 5.39 == 5.39).

## Browser cache for immutable history (2026-10-01, user request)

- User: "cache historical values in the browser — less data to fetch for
  visualizations; cache only values which are not changing anymore."
  `web/src/historyCache.js`: localStorage, version-keyed by
  __APP_VERSION__ (a deploy evicts automatically), max 12 entries, LRU
  eviction + quota fallback, and a server-side `historyV` marker
  (getHistoryVersion in db.js — the pv_shape_repair_v2/v3 timestamps)
  carried by /api/timeseries and /api/stats/period: a mismatch purges
  every cached entry (a repair rewrites history exactly once).
- Immutability rule (`immutableBeforeMs()`): a window/period is cached
  only when it ENDS before yesterday 00:00 local — today AND yesterday's
  cloud day-trends are still rewritten by the sync loop, so yesterday is
  deliberately NOT cached.
- Consumers: GraphTab's fetchTimeseries (past windows served instantly;
  live-edge spans never touch the cache) and SourceCard's ‹ › period
  navigation (offset ≥ 2 days / past weeks/months/years cached).
  SimpleCharts' windows always end at "now" — never cached by design.
- Verified via CDP: live-edge 30d span never caches; period nav offset 2+
  caches; re-navigation serves from cache without a network fetch;
  yesterday (offset 1) correctly stays uncached.

## PV→Home arc bounded by the house's draw (2026-10-01, user report)

- User screenshot: PV→Home 336 W over a Home of 286 W — impossible; "the
  Anker app has no problem with this." The arc used the inverter-output
  basis (Σoutput − export − cells), which transiently disagrees with
  home_load_power by ~50 W. Now pvToHomeW = clamp(min(pvW, pvW − charge −
  export, home − grid − cells), 0) — the PV-split identity BOUNDED by the
  house's actual draw, all from the same payload. Arcs into Home can never
  exceed Home. Verified live: 318 ≤ 325 (was 348 > 325 before).

## The flow diagram ALWAYS closes to Home (2026-10-01, user report)

- User (production screenshot): "PV→Home 159 + Grid ~0 ≠ Home 229 — it was
  not fixed; check the live tab in parallel with the Anker app — the values
  should be consistent." Parallel audit (same-second samples vs raw
  scen_info) showed the channels themselves don't close moment-to-moment
  (device-side sample skew; also REST bat_charge_power read 0 while MQTT
  reported the real 423 W charge). No formula over the raw channels closes
  in those moments.
- Final model: pvToHome = clamp(min(pv, pv − charge − export, home − grid),
  0) — PV-split identity bounded by the house draw (can never exceed Home);
  battToHome = max(0, home − grid − pvToHome) — the BATTERY as the
  balancing remainder, which is exactly its physical role in
  self-consumption and how the Anker app's flow reads. The diagram closes
  by construction: grid + pvToHome + battToHome == homeW. The Battery TILE
  reads the same value (cells: diagram.battToHomeW) — tile == arc.
  Fallback path (feed down) keeps the derived values.
- Verified live across samples: 6 + 214 + 0 = 220 == home every time.

## /api/health carries the deployed version (2026-10-01, user request)

- User: "to make sure there are no older versions — can't you know what
  version it is when you make the call?" /api/health's data now includes
  `version` (the same APP_VERSION the WS pushes carry). **Before
  diagnosing a production screenshot, check
  `curl -s http://192.168.1.10:3001/api/health | jq .data.version`**
  against the version where the fix landed — most "it's not fixed"
  reports so far were simply production lagging behind main.

## PWA: installable app window (2026-10-01, user request)

- User: "Chrome on screen with as small as possible browser overhead."
  The manifest existed but had `display: "browser"` — never installable.
  Now `display: standalone` + `display_override: [window-controls-overlay,
  standalone]` (WCO = slim themed title bar on desktop, no tabs/address
  bar/menus). Chrome installability requires HTTPS (or localhost): works
  via the Cloudflare tunnel; plain LAN http://192.168.1.10:3001 won't
  offer install (Chrome's secure-context rule — the
  unsafely-treat-insecure-origin-as-secure flag is the workaround).

## ROI BOM: NAKA 4-pack added (2026-10-01, user request)

- New entry NAKA4PACK (€419.99, 4× 500 W NAKA panels, sold by Solarway
  GmbH, same Amazon link as the other panel orders, thumbnail copied from
  NAKA6PACK). Total invested 6,311.02 → 6,731.01 €.

## ROI BOM: MC4 Y-splitter cables (2026-10-01, user request)

- New entry B0HFJTNQQM (amzn.eu/d/013Slinn): MC4 Y-splitter solar cable
  sets, 2 pieces, €258 total (€129 each). Total invested 6,731.01 →
  6,989.01 €. The product title couldn't be verified (Amazon robot-wall;
  search backend down) — the name is descriptive from the user-provided
  photo; correct the name if it differs.

## Docker port binding configurable via BIND_IP (2026-10-01, user request)

- User applied a localhost-only binding on production manually (a manual
  edit gets reverted on the next git pull + recreate). docker-compose.yml
  now publishes `${BIND_IP:-0.0.0.0}:3001:3001` — compose interpolates
  from the project .env. Default unchanged (LAN-open). Production sets
  BIND_IP=127.0.0.1 in the server .env → the app is reachable ONLY via
  the Cloudflare tunnel. Documented in .env.example.

## PIN brute-force lockout (2026-10-01, user request)

- STRATEGY_PIN set in the local .env (production's .env needs the same
  line by hand — user-managed). After PIN_MAX_ATTEMPTS=3 wrong PINs, the
  client IP is blacklisted (kv `pin_blacklist`, survives restarts) — even
  the CORRECT PIN is refused while locked. clientIp() prefers
  cf-connecting-ip / x-forwarded-for (through the tunnel, remoteAddress
  would be the tunnel's and every visitor would share one counter).
  Unblock: POST /api/security/unblock {ip, pin} — requires the CORRECT
  PIN (owner-only), returns the current blacklist; correct PIN also
  resets the failure counter. Activity-log events pin_ip_locked/
  pin_ip_unlocked. Frontend: the PIN modal shows "N attempts left" after
  a wrong try and a locked message instead of the form once blocked
  (i18n pin.* in en/de/ro).

## Simple view: per-module battery temperatures (2026-10-01, user request)

- Each simple-view stack shows a temperature row under the coverage line:
  solarbank (main unit) + every expansion pack. Progressive cold→hot
  color: hue 220 (deep blue, ≤ −10 °C) → 0 (dark red, ≥ +40 °C), same
  progressive approach as the SOC fills. ⚠ at the bounds (≤ +3 °C cold —
  "charging may be limited"; ≥ +35 °C hot — "performance and lifetime at
  risk") with the reason in the chip's hover tooltip (i18n
  battery.tempWarn.cold/hot in en/de/ro). Null temps render nothing
  (honest unknowns — e.g. a momentary MQTT gap on one unit).

## ROI baseline: 12 panels / 6 kWp, prompt made physically explicit (2026-10-01, user request)

- User: "update the ROI with calculation based on having 12 PVs installed."
  Set `PV_PEAK_KWP=6.0` in the local .env and refreshed — but the AI STILL
  returned annualPvKwh 995, reasoning "The listed two 500 W panels indicate
  1 kWp, so the 6 kWp PVGIS yield was scaled to 1 kWp". Two root causes in
  roi-baseline.js: SYSTEM_PROMPT hardcoded "the house baseload always
  exceeds the 1 kWp production" (stale since the balcony-only era), and
  the context's battery line was still the hardcoded "Solarbank 2 E1600
  Plus, 1.6 kWh" — the model invented a small system around them and
  dutifully down-scaled the 6 kWp PVGIS climatology.
- Fixes: the prompt no longer asserts ANY system size — it now says the
  PVGIS climatology is computed for the EXACT pvSystem (peakKwp ×
  panelCount) and must be used AS-IS, never re-scaled; the
  selfConsumptionRatio rule is data-driven (compare PVGIS yearly yield
  vs. avgImportKwhPerDay × 365 and the battery capacity — production far
  above consumption ⇒ clearly lower ratio, surplus is curtailed under
  zero export, not consumed). config.pv gains panelW (new optional env
  PV_PANEL_W, default 500) and panelCount = round(peakKwp×1000/panelW),
  so the prompt states "12 × 500 W" explicitly. The battery context is
  built from the LIVE aggregate via resolveConstants/systemCapacityKwh
  (new describeBattery() — per-unit product names, capacities incl.
  expansion packs, AC caps; registerRoiRoute gains a getLiveBattery dep)
  — a hardcoded hardware description went stale after every swap.
- Verified live: baseline refresh now returns annualPvKwh 5900 (just
  under the 6287.2 kWh PVGIS ceiling for 6 kWp — used as-is), ratio 0.74
  (sensible: ~5900 kWh/yr production vs ~4000 kWh/yr consumption),
  €1339.49/yr, payback 2031-10-22, source "ai". PRODUCTION .env needs
  PV_PEAK_KWP=6.0 + a baseline refresh (ROI tab ↻) to pick this up.

## PV config validation: name the exact bad variable (2026-10-01, production incident)

- User refreshed the ROI baseline on production and got an error: the log
  said "PV_PEAK_KWP/PV_TILT_DEG/PV_PANEL_W not numeric: 6.0/17\`/undefined"
  — the real cause was a stray backtick in the .env line PV_TILT_DEG=17\`,
  but the joined three-variable message (plus "undefined" for the unset
  optional PV_PANEL_W) sent the user hunting through all three.
  parseWelcomeConfig() now throws "PV_TILT_DEG not numeric: \"17\`\"" —
  the exact key and raw value, and unset optional vars never appear.
- Note for .env edits on the server: docker compose only picks up env_file
  changes on container RECREATION (docker compose up -d, not restart).

## ROI BOM: real product photo for the Solarbank 4 bundle (2026-10-01, user-provided)

- SOLIX4E5000 (Anker SOLIX Solarbank 4 E5000 Pro + BP5000 + Smart Meter
  Gen 2) finally gets its real product photo — the user supplied a
  screenshot of the unit (Solarbank 4 stacked on its BP5000), resized to
  the established 400px JPEG convention at
  server/roi-images/SOLIX4E5000.jpg. The earlier placeholder (a broken
  scrape) is gone.

## "covers ≈ N at average use" now states the average (2026-10-01, user request)

- User: the battery coverage line says "at average use" without saying what
  that average IS. /api/battery/params now exposes the 7-day-average home
  consumption behind every coverH figure as data.avgUseKwhPerDay (the same
  avgDailyHomeKwh7d the coverage math already used — no second derivation),
  and the battery.coverAvg template gains a {avg} placeholder in en/de/ro:
  "covers ≈ 8 h at average use (≈ 6 kWh/day)". Threaded as an
  avgUseKwhPerDay prop into BatteryCard + BatterySystemTile (Strategy tab)
  and read from params in SimpleHome.
- Phone-width fix alongside: .simple-batt .batt-cover had white-space:
  nowrap — fine for the old short line, but with the average appended it
  overflowed each ~50%-wide battery column and bled into the neighboring
  one. Dropped the nowrap; the line wraps centered to two lines.
- Verified by screenshots at 420px emulation: simple view (both stacks,
  clean two-line wrap) and Strategy tab (system tile + unit cards).

## Per-string PV: scen_info's pv_power is FROZEN — MQTT is the only truthful source (2026-10-02, user report)

- User screenshot: Live tab's expanded Solar PV section showed PV total
  220 W while the per-string cards summed to 21 W (SB4 PV1 12, Pro PV1 5,
  PV2 4). Investigation against the raw scen_info payload: per-unit
  photovoltaic_power moved normally (140/123 → 140/121 W across a minute)
  while the pv_power {pv1..pv4} block returned BYTE-IDENTICAL values the
  whole time — it is not a live channel (update cadence unknown, possibly
  device-config-rate). The site-level solar_power_N fields are equally
  misleading: solar_power_1 read exactly the SB4's unit TOTAL, not a
  string. (This also retroactively explains the 2026-09-28 note "PV field
  factors unverifiable tonight" — the REST side was never going to match.)
- Fix: per-string watts now come from MQTT only. A17C1's 0405 map gains
  ca-cd = pv_1..4_power ×0.1 (community _A17C1_0405 — found via
  thomluther/anker-solix-api src/anker_solix_api/mqttmap.py; the repo
  moved, old path 404s); AE103 already had c6-c9 raw W. mqtt.js forwards
  pv1W-4W for ALL units (was gated on isAE103). /api/flow's pvUnits are
  built by livePvUnits(): channel list/names still from scen_info (that's
  metadata, fine), but watts overridden from the unit's MQTT fields when
  fresh, else null (honest gap) — never the frozen REST number. The
  LiveTab card renders "—" for null watts. The sticky pvSeen marker now
  also feeds from MQTT watts (extracted pvSeenConnected helper).
- Verified live: SB4 PV1 130 == unit total 130; Pro PV1 62 + PV2 53 =
  115 == unit total 115; section sum == PV total (245, then 281 on the
  screenshot pass). Caveat: when a unit's MQTT stalls, per-string watts
  read "—" (connected flags survive via the sticky markers) — the frozen
  REST numbers are gone for good.

## Coverage figures: device floor (no +3 margin), clamp at 0 instead of hiding (2026-10-02, user report)

- User: "the estimation for how much will cover the batteries... is again
  missing" on production. Diagnosis: SOC was 11%, the account floor 10%,
  and the coverage figures (flow node's timeToEmptyH, params route's
  coverH) measured to floor + DISCHARGE_TOLERANCE_PCT (13% on the preset
  path — production runs house_priority + manual trigger). 11 < 13 →
  aboveFloorKwh 0 → both values returned null and the lines vanished.
  Nothing had regressed in code — the 2026-09-29 "null at/below the
  floor" design met a low battery.
- Fix: the coverage figures now measure to the DEVICE's own account
  cutoff (no margin). The +3 margin is the controller's cushion for its
  OWN preset writes, not a property of how much energy the battery can
  still deliver — native mode already dropped it for exactly this reason,
  and the user's question ("how long will the battery cover the house")
  is about capability. The margin stays in the two places it belongs:
  power-plan's dischargeToTarget (unchanged controller behavior) and the
  tile's current-rate "empty in" ETA (battery.floorPct in /api/flow —
  the user's explicit 2026-09-18 "including the extra amount" request).
- And instead of HIDING at/below the floor, both figures now clamp to 0
  ("covers ≈ < 1 min") — present and truthful; null only for genuine
  unknowns (no avg data / no soc). Verified: system 11% → 0.6 h, SB4 →
  0.4 h, Pro 13% → 0.7 h; node == tile, all consistent.

## Simple view: battery stacks at WS push cadence (2026-10-02, user request)

- User: "have the simple view pulling with the same speed like the
  extended view the ones which are displayed in the simple view." The
  simple view's flow diagram already updated at push cadence (~1-5 s),
  but the battery stacks (SOC, status, module segments, temps) waited
  for their 30 s /api/battery/params poll — the one surface in the app
  with no WS merge.
- /api/flow's battery payload gains `members` — per-unit {sn, soc,
  chargeW, cellsW (per-unit deriveBatteryFlow), outputW, temperatureC,
  mainSoc, expansions, ts} from latestBattery.members (the MQTT-preserved
  per-unit objects). Shared REST↔WS, so both channels carry it.
- SimpleHome merges the pushed members into its params state BY SN (same
  merge pattern as BatteryTab's aggregate merge — soc/charge/cells/temps/
  expansions + storedKwh recomputed from the pushed soc so "X kWh of
  Y kWh" can't disagree with the %), and the params poll drops 30 s →
  10 s (matching BatteryTab; it now only covers the slow fields: config,
  coverH, limits). Single-battery setups merge too: the aggregate entry
  carries the primary unit's sn.
- Verified: rendered stack status changed "idle → discharging 10 W" and
  "6 W → 4 W" between two samples 4 s apart inside ONE 10 s poll window
  — push-cadence updates, no JS errors.

## Simple view charts: 6h face (2026-10-02, user request)

- The simple view's round-robin chart tiles gained a fifth face: 6h
  (cycle 12h → 24h → 1w → 1h → 6h). The graph.span.6h i18n key already
  existed (Graph tab's span buttons) — SPANS-only change.

## Passthrough trickle discharge: cells correction (2026-10-02, user report)

- User: "strategy house priority, battery on manual + don't discharge —
  however the battery is discharging, very slow." Verified live on
  production: preset 260 W (written when PV was higher), PV sagged to
  245 W, and the device covered the 15 W difference from the CELLS —
  continuously, all afternoon. Root cause: passthroughOnly() caps the
  target at CURRENT PV, but the already-written preset only steps down
  when the gap beats the 50 W write deadband — a sub-50 W PV sag left
  the preset permanently above PV, and "never discharge under this
  strategy" was violated by design gap, not by a bug in any single
  check. The export watchdog can't see it (the house imports plenty;
  nothing is exported).
- Fix: passthroughOnly() gains the battery_priority probe's correction
  mechanism — when cellsW ≥ CELLS_CORRECT_MIN_W (env, default 10), the
  target retreats by EXACTLY the observed cell draw from
  lastWrittenPower (ground truth), and the write discipline writes it
  promptly (settling-guard exemption + 10 W deadband, scoped to
  passthroughCorrecting — battery_priority keeps its proven 50 W
  behavior). The correction cooldown (60 s ≈ device apply lag) is
  anchored at the correction WRITE, not at the branch firing — the sim
  caught that anchoring at fire-time let a write-gap-blocked correction
  burn its cooldown and then sit behind the 120 s settling guard for
  minutes. Small trickles (< 10 W, mostly sensor noise) are ignored.
- Verified with the closed-loop simulation (real controller + stateful
  mock device): PV 270 → initial write 270 after the hold; sag to 245 →
  "cells correction (-25 W)" written at the next writable tick, cells 0;
  stale telemetry (output still 270) does NOT ratchet (cooldown);
  cells 5 ignored; second real sag corrected to 210; PV recovery steps
  back up only through the normal 120 s settling + 90 s hold. Writes:
  270 → 240 → 210 → 300.

## Temperature graph: comfort-bound threshold lines + fixed −10…+50 °C scale (2026-10-02, user requests)

- User: "on the temperature graph add display also the values which are
  considered limits for too hot and too cold as described in the code"
  and "the scale for temperature should be between −10 and +50".
- The bounds were magic numbers (3 / 35) inside SimpleHome's TempChip —
  now ONE shared source: web/src/tempLimits.js (TEMP_COLD_MAX_C=3,
  TEMP_HOT_MIN_C=35), imported by both TempChip and GraphTab.
- The Battery temperature chart gains two dashed markLines with i18n
  labels (graph.tempLimit.cold/hot in en/de/ro, {t} = the bound): blue
  "cold limit 3 °C" (charging may be limited) and red "hot limit 35 °C"
  (lifetime/performance risk) — the same semantics as the simple view's
  ⚠ chips. Attached to the chart's first series at init (survives the
  applyRows data merges).
- The °C chart's y-axis is now FIXED −10…+50 (was max 60, auto min) so
  the threshold lines have a stable scale to read against; SOC stays
  0..100.

## ROI BOM: Anker SOLIX Y-Kabel (2er-Pack) removed (2026-10-02, user request)

- User: "remove this Anker SOLIX Y-Kabel für Solarpanels (2er-Pack) from
  ROI — both of them." Deleted the B0F4QH9F1Q entry (qty 2 × €19.90)
  and its thumbnail. totalInvestedEur 6860.01 → 6820.21. The separate
  €129 MC4 Y-parallel splitter (B0HFJTNQQM) is a different item and
  stays.

## PV channel tiles: uniform sizing (2026-10-03, user screenshot)

- The Live tab's expanded Solar PV per-channel tiles rendered with wild
  width differences: connected channels (FlipTile-wrapped, content-sized)
  vs "not connected" (bare .phase-card with flex: 1 1 180px, stretched to
  the whole remaining row). CSS fix: .phase-cards .flip-tile gets the
  same flex sizing; the inner card fills its width. A first attempt also
  set height: 100% on the flip wrapper's inner/faces — that ballooned
  every tile to ~370px tall on phone widths (percentage-height feedback
  inside the flip grid); reverted, widths only. Verified at 1400px (4
  identical tiles per unit row) and 390px (stacked full-width, matching
  the L1/L2/L3 phase cards' established phone pattern).

## Flow diagram: Home→Battery arc for grid-sourced charging (2026-10-03, user report)

- User: "PV production 89 W doesn't match battery charging 129 W" —
  then confirmed the Anker app shows the same, and guessed "the
  solarbank 4 is loading from the grid". Correct, and proven from the
  device's own telemetry: the SB4's MQTT bc channel
  (grid_to_battery_power) read exactly 40 W while it reported pv 80 W
  and charge 120 W (80 + 40 = 120 ✓). Physics: the battery sat at the
  10% floor overnight (standby drain nibbles below it); in the morning
  the system tops up the shortfall from the grid — Anker's low-SOC
  recovery / backup-reserve behavior (Anker documents grid charging and
  reserve-SOC features for the Power Dock / X1 family).
- The diagram bug: pvToBattW carried the RAW chargeW, so the whole
  129 W drew on the PV→Battery arc. Now pvToBattW = pvToBattery
  (min(pvW, chargeW) — the validated split), and a new diagram field
  homeToBattW = gridChargeW feeds a Home→Battery edge in model.js
  (grid orange — it's grid energy through the home's AC bus). The
  battery↔home pair follows the same dominant-direction netting as the
  grid pair. With the meter as grid source the arcs then close exactly
  (import 393 = home 353 + 40 grid-charge); with cloud-live grid they
  can be off by the grid-charge amount — Anker's grid_to_home channel
  doesn't carry that energy, the battery side is the only truthful
  source for it.

## Grid-charging display: status text + anti-flap activity log (2026-10-03, user request)

- Follow-up to the Home→Battery arc (#316): "how do you recommend to
  display when the battery is charging from the grid? go for it" — with
  the user's own constraint: "take care with the activity log, if you do
  it too granular you might have few-times-per-minute changes."
- Status text: ONE shared chargingStatus(t, chargeW, gridChargeW) helper
  (batteryEta.js) — "charging 129 W · 40 W from grid" for a PV+grid mix,
  "charging 40 W from grid" when purely grid-sourced, plain "charging
  N W" otherwise — plus gridDominant (grid ≥ half the charge) which
  tints the status ORANGE (grid money) instead of PV green. Applied at
  every battery status line: Strategy-tab unit cards + system tile,
  simple-view stacks, and the Live tile's sub-label ("charging · 10% ·
  40 W from grid"). The WS per-unit member push gained gridChargeW so
  the simple-view stacks see it at push cadence.
- Activity log: gridCharge start/stop — deliberately anti-flap per the
  user's constraint: a 20 W noise floor, a 60 s continuous-above hold
  to ENTER and a 120 s continuous-below hold to EXIT (one pair per
  genuine episode, never per-minute spam). Tracked in
  recomputeAggregate() (runs on every REST sync + MQTT merge). i18n
  kinds activity.gridCharge.start/stop in en/de/ro; ActivityBell
  resolves the nested state key.

## ROI Projection: break-even year tile (2026-10-03, user request)

- User: "Projection (baseline estimate) — add a tile with the break even
  year, the profit that year." New first tile in the Projection row:
  the YEAR of the baseline paybackDate (2031) and the profit earned
  INSIDE that year after the break-even point — cumulative baseline
  savings at Dec 31 (walked from the payload's forecastSeries) minus
  totalInvestedEur; the curve crosses invested exactly at paybackDate
  by construction. Baseline basis (the section IS the baseline
  estimate); i18n roi.projection.breakEven/profitThatYear in en/de/ro.

## ROI Projection: break-even tile sorted into the year sequence, same shape (2026-10-03, user follow-up)

- User: "put the break even tile in the right order of years, make it
  look like the others, just change its color a bit to be somehow
  highlighted." The tile now sorts among the year tiles by
  daysToPayback/365.25 (between 5 and 10 YEARS at a ~5.1-year payback),
  carries the same shape (small title "BREAK-EVEN 2031", big cumulative
  € figure at the break-even point walked from forecastSeries, the
  profit-that-year sub-line), and is distinguished only by a subtle
  green highlight (.tile.roi-be — green-tinted background + border).

## ROI Projection row: 1/3/5/BE/10/15, uniform profit sub-line (2026-10-03, user request)

- User: "I just want to have one line with these tiles: 1, 3, 5, break
  even, 10, 15 would be enough; also in the break even tile don't write
  'that year' — have the text the same look and feel like the other
  tiles." projections[] in roi.js trimmed [1,2,3,5,10,15] → [1,3,5,10,15]
  (the row fits one line now); the break-even tile's sub-line uses the
  same roi.projection.profit key as the year tiles ("+€X profit" — the
  roi.projection.profitThatYear keys were removed from en/de/ro).

## Artistic view (iteration 1): the house picture with the live flow ON it (2026-10-03, user request)

- Third view mode next to full/simple: the header view toggle now cycles
  full ◉ → simple ◑ → artistic 🏠 (ViewProvider VIEWS, persisted like the
  language; nav hidden in both non-full modes). User-supplied reference
  image ("Modern Solar-Powered Home System.png") at web/public/house.jpg
  — FULL 1536×1024 resolution (JPEG q92, 532 KB) because the user wants
  to zoom in.
- SimpleHome gains an `artistic` prop: in artistic mode the HouseView
  replaces BOTH the flow diagram and the battery stacks (the TRENDS
  charts and the Today/Week/Month tiles stay, same as the simple view).
- HouseView (web/src/simple/HouseView.jsx): percent-positioned overlays
  on the image — PV production chip on the roof (once for all panels;
  per-panel split is a future iteration), Home chip, Power Dock label,
  grid symbol far right (label only, no value — the arcs carry the
  usage); animated dashed edges (PV→dock, PV→house, dock→house,
  house→dock for grid charging, grid↔house, and per-unit dock
  connections showing each solarbank's own charge/discharge direction
  and watts); edge values from the SAME buildFlowModel as the basic
  diagram (the WHAT can never drift). Battery overlays: semi-transparent
  SOC fills over the two stacks in the picture (Solarbank 4 left/bigger,
  Solarbank 2 right — each rect covers the solarbank AND its BP5000),
  level-colored, with a sheen animation (charging = swept top-down,
  discharging = mirror) + SOC/name/status text. Edge labels are HTML,
  never SVG text (non-uniform viewBox scaling distorts text); the SVG
  uses viewBox 0 0 100 100 preserveAspectRatio="none" so all
  coordinates are plain image percents.
- i18n: view.artisticTip, flow.powerDock, simple.houseAlt (en/de/ro).

## Artistic view (iteration 2): animations follow the picture's PAINTED cables (2026-10-03, user request)

- User: "use the already existing painted connections from the picture
  to animate the flow of current" — and supplied a highlighted copy of
  the image (red = PV → Solarbank 4 Pro) to trace the circuit (the app
  keeps using the ORIGINAL, unhighlighted house.jpg — the highlighted
  one was only for tracing). All edges re-traced at native resolution:
  - the two roof cable bundles feed the solarbanks DIRECTLY (left at
    x≈47 from y≈38 to the SB4, right at x≈71.5 from y≈34 to the SB2),
    each animating with its own unit's pvW (physically the DC arrival)
  - per-unit dock links along the painted SB4→Dock / SB2→Dock cables
  - the dock's own vertical wall cable (x≈58.6) carries the three
    logical flows as hair-offset parallel dashes: PV→home (green, up),
    battery→home (purple, up), home→battery = grid charging (orange,
    down)
  - the grid is the right-side chain: house junction → meter → pylon
    (y≈68.4, dominant direction)
  - battery overlay rects re-measured against the actual boxes (SB4
    43.5/64.5/8.5/26.5, SB2 67.5/67.5/8/23.5); the dock label chip was
    dropped (the picture itself prints "Solar Power Dock")

## Artistic view (iteration 3): curved cable paths + transparent backdrop (2026-10-03, user requests)

- "Make it a bit smoother and follow the curves" (with a second
  highlighted image — red = PV → Solarbank 2): both roof cable paths
  are now quadratic curves following the actual bend from the roof edge
  into the vertical wall run (traced at native resolution: SB4 bend at
  (47.2, 38), SB2 at (71.4, 33.5)); cables use strokeLinecap round.
- "Make the background of the house transparent": house.jpg replaced by
  house.png with a REAL alpha channel — the black studio backdrop was
  removed via a BFS flood fill from the image borders through
  near-black pixels (luminance < 42), so the dark battery boxes, window
  frames and cables INSIDE the silhouette survive untouched, plus a
  1.2 px edge feather. Full 1536×1024 resolution kept (2.2 MB RGBA).
  The .house-view container no longer paints a black background or
  border — the app's own dark background shows through the cutout.
  (Processing script: /tmp — redo if the source image ever changes.)

## Artistic view (iteration 4): per-unit dock links on the RED cables only, geometry re-measured (2026-10-03, user's annotated image)

- User supplied the image with annotations: BLUE = connections not
  required to be displayed, RED = the solarbank↔Power Dock connections.
  Between each solarbank and the dock the picture paints TWO cables —
  the per-unit animated edges now follow only the UPPER (red) pair, as
  direction-aware quadratic curves (d = unit→dock, dRev = dock→unit);
  the lower (blue) pair stays untouched (we never drew on it).
- Geometry re-measured against that native-resolution crop: the
  solarbank box tops sit at ~69-70.5% height (my it2/it3 overlay rects
  started at 64.5/67.5 — the fill would have painted the wall above the
  boxes at high SOC): BATT_RECTS now SB4 (43/69.3/8.8/21.5), SB2
  (66.5/70.5/8.7/20.3); the roof cables land on the box tops (69.3 /
  70.5); the dock's vertical house cable is x≈58.4 from y≈69.3; the
  grid chain sits at y≈71 (SB2 → junction → meter → pylon).

## Artistic view REMOVED (2026-10-03, user decision: "does not look right — remove the code and the artistic tab")

- Four iterations (#321-#324, v1.5.166-v1.5.169) of the house-picture
  view were built, tried, and ultimately rejected by the user. All of it
  is removed: the third view mode (toggle is full ◉ / simple ◑ again),
  HouseView.jsx, house.png (the alpha-cutout), all .house-view/.hv-*
  CSS, and the view.artisticTip / flow.powerDock / simple.houseAlt i18n
  keys. A stored "artistic" preference in a browser's localStorage falls
  back to simple (VIEWS validation in ViewProvider). The iterations stay
  in git history if the idea ever comes back — the flow-model split
  (model.js WHAT vs variants HOW) remains the right seam for it.

## Flow diagram: bigger nodes + PV production as % of installed peak (2026-10-03, user requests)

- "Make the rectangles a bit bigger": the basic flow variant's nodes are
  now 110×72 (was 96×60), PV center nudged down (y 30 → 40) so the
  taller rect stays in the viewBox; value font 13 → 14.
- "Write in the PV rectangle the percentage of maximum capacity":
  /api/flow's pv object gains peakW (PV_PEAK_KWP × 1000 — 12 × 500 W =
  6000 W) and the PV node's sub-line reads "13 % of 6 kWp"
  (flow.pvOfMax in en/de/ro).

## Home node: "usual ≈ N W" from the 56-day home_usage profile (2026-10-03, user request)

- User: "in the Home rectangle I want an estimation of the usual consume
  in that period of time on that day — calculate it based on the
  historic values; remake the historic values calculations in the
  backend regularly."
- Source: the site-level device_type "home_usage" day-trend (73× 20-min
  power points/day — probed: exact home consumption). New
  cloud_home_history table (same shape/guards as cloud_pv_history:
  label normalization, zero-clobber guard), synced today+yesterday every
  15 min alongside solar_production and backfilled 30 days by
  catchUpBatteryPvHistory (own missing-day set, 6 s/day throttle).
  GOTCHA found the hard way: home_usage returns ALL-ZERO trends when
  device_sn is a solarbank SN — it needs device_sn="" (verified by
  direct probe); the first sync stored 31 zero days, wiped via the kv
  flag home_history_zero_fix_v1.
- Profile: computeConsumptionProfile(56) (db.js) = avg W per
  (weekday, hour), skipping partial days (< 20 covered hours) and
  ALL-ZERO days (the recreated site returns zeros for every
  pre-creation day — 25 of the first 31 days were data holes and
  dragged every cell ~6x low before this filter). Recomputed HOURLY
  into kv consumption_profile_v1 ("regularly", per the user) and served
  as /api/flow's home.usualW (null until ≥ 5 usable days). The flow
  model renders it as the Home node's sub-line ("usual ≈ 422 W",
  flow.usualW in en/de/ro). Verified live: live 436 W next to usual
  422 W on a Saturday evening.

## "usual ≈ N W" missing on the Home node — backfill order + zero-interval poisoning (2026-10-03, user report)

- User: "you don't display in the home rectangle the expected consume like I
  asked." Production (v1.5.172) had the feature but /api/flow returned
  home.usualW: null. Three compounding causes, all fixed:
  1. **Home-usage backfill fetched OLDEST-first** — the recreated site
     (2026-09-27) returns all-zero trends for every pre-creation day, so
     every rate-limited run (429 → break → hourly re-arm) burned its budget
     on ~24 known-zero days; after hours only 09-03..09-05 had landed.
     missingHome now iterates NEWEST-first — the real recent days (the only
     ones the profile can use) land in the first run.
  2. **The profile recomputed only at startup + hourly** — at startup zero
     usable days existed, so daysUsed=0 latched until the next hourly tick
     even after the 15-min sync stored real days. refreshConsumptionProfile()
     now also runs after syncCloudHistory()'s home sync and at the end of
     catchUpBatteryPvHistory() (both the completed and the re-armed path).
  3. **Today's trend pads open/future 20-min intervals with 0** (verified:
     574 W at 20:40, then 0 from 21:00 on while the house drew ~450 W) —
     computeConsumptionProfile now skips exact-zero rows (a real home never
     averages exactly 0 W over a closed interval), and the /api/flow lookup
     falls back to an all-days-per-hour average (cellsAny) when the current
     weekday+hour cell doesn't exist yet (young history, today's remaining
     evening hours).
- Verified end-to-end on the dev stack with a wiped cloud_home_history:
  backfill filled 10-03 → 09-27 first, daysUsed=6 (the 09-27 partial day
  correctly excluded by the < 20 covered-hours filter), usualW=743 next to
  consumption=463, Home node renders "usual ≈ 743 W"; both CI smoke layouts
  pass.
- Note: production self-heals within hours even without this fix (the
  hourly re-arm eventually reaches the real days) — the fix makes it fast
  and robust instead.

## Flow diagram: per-source % contribution to the house on the nodes (2026-10-03, user request)

- User: "in the Grid, PV, Battery system rectangles at the bottom show the
  proportional contributions to the House consumption in percentage" — for
  BOTH visualizations (full Live tab + simple view; both share FlowView →
  the basic variant, so the model.js change covers both).
- model.js computes contrib per source node from the SAME values the arcs
  display (gridNet import / pvToHomeW / battNet discharge), so node and arc
  can never disagree; they sum to ~100% by construction (battToHomeW is the
  balancing remainder). Hidden while homeW ≤ 10 W (percentages of a ~0 W
  house are noise). Rendered as a fourth, node-colored text line at the
  bottom of the rectangle (basic.jsx Node layout gained a compact 4-row
  mode: label/value/sub/contrib). i18n flow.pctOfHome (en/de/ro).
- Verified by screenshot in the full Live tab, the simple view, and German
  at 420px: night state reads Grid 0 % / PV 0 % / Battery 95 % (340 of
  358 W), no overflow.

## Flow diagram: contribution line pinned to the same bottom y in every node (2026-10-03, user request)

- The contrib line added in v1.5.175 sat at +27 in the 4-row nodes but at
  +12 in the value-less Grid node (its fallback offset) — visibly misaligned
  across rectangles. contribY is now ALWAYS p.y + 27 regardless of how many
  rows the node has. Screenshot-verified: Grid's "0 % of house" and Battery
  system's "98 % of house" share the same bottom line.

## Flow nodes: separator rule + bigger rectangles + wider battery cylinders (2026-10-03, user requests)

- "Put a -------- over the percentage to delimit it" — a muted separator
  rule (same #2a3238 as inactive edges) now sits above the contribution
  line in every flow node that has one.
- "Make the rectangles bigger / the batteries a bit more wider / cover a
  bit more from the space": flow nodes 110×72 → 128×84 (positions adjusted,
  still edge-to-edge in the 440 viewBox); battery cylinders 84→104px wide
  desktop / 72→88px phone, terminal nub 30→36px. Verified: desktop + 390px
  phone (scrollW == 390), simple view and full Live tab.

## Dashboard period tiles: per-source % of consumption + Today's "stored" share (2026-10-03, user request)

- User: "in the tiles with today/week/month put the percentage of how the
  consumption was done: grid, pv, battery." Each consumption-source row
  (Grid / PV direct / From battery) now shows its share of the period's
  homeKwh (the books balance — house = grid + PV-direct + battery — so they
  sum to 100%). Computed client-side from the existing kWh fields, works on
  current AND navigated past periods.
- **Today solution** (user flagged the partial-day complication: PV parked
  in the battery now is consumed later): the percentages stay honest
  "of what the house has consumed so far" — energy counts when it reaches
  the house, same rule as every historical tile — and the pending part is
  made explicit on the To-battery row: "stored · N % of production"
  (battInKwh / pvProducedKwh) instead of the bare "stored" label. No
  invented projected split.
- CSS: .src-label nowrap+ellipsis (the new %-column squeezed labels into
  wraps), .src-pct muted tabular column. i18n dashboard.storedShare
  (en/de/ro). Verified desktop + 390px German phone (scrollW == 390).

## Power charts: tight Y range (2026-10-03, user request + screenshot)

- User (12h Home Power Usage screenshot, axis −1000…3000 W over mostly
  200-800 W data): "maximize the shown data, make the Y range as small as
  possible to accommodate the values. Temperature and load charts keep
  their fixed ranges."
- New tightAxisBounds(dataMin, dataMax) in graph/derive.js (shared Graph
  tab + simple view): 8% padding snapped outward to a 1-2-5 nice step
  (round tick labels — the 2026-09-20 lesson); all-positive charts keep 0
  as floor only when the data actually comes near it. robustCap() moved
  from GraphTab into derive.js unchanged (dual threshold: ratio AND ≥300 W
  margin).
- GraphTab applyRows: the envelope is now the per-row max/min across the
  graph's series (covers the stack tops — home/pv lines equal them — and
  the phase view's L1-L3), and NEGATIVE-side capping now applies to every
  power graph (was Battery-only): a brief export blip stretched the floor
  the same way spikes stretched the top. Axis = tight bounds around the
  capped extrema; the "off-scale" note keeps working.
- SimpleCharts: same tight bounds + same cap (a capped spike flat-tops
  silently — no note mechanism in the glance view).
- °C (−10…+50) and SOC (0…100) charts untouched per the request.
- Verified: the 12h Home chart now renders 0…1500 W with "peak 2169 W
  (off-scale)"; simple view −500…1000 W; module charts fixed as before.

## Simple view: AI day briefing as the first section (2026-10-03, user request)

- User: "a first section before the live diagram, generated by AI: the
  hello, the forecasted weather with emoticons, the forecasted production
  by the installed capacity (from .env), the estimated house consumption
  total (use the estimation already calculated) and the split grid/battery
  plus what remains in the battery. Generate at the beginning of the day,
  keep it for that day, give the AI all required values."
- New server/daybrief.js (registerDayBriefRoute, same DI pattern as
  welcome.js): GET /api/daybrief?lang= → kv key daybrief:<lang>:<date> —
  the key IS the date, so it can't refresh mid-day. A 1-min scheduler
  generates the default language from 05:00 on; other languages lazily on
  first request (same pattern as welcome). Cold start waits once; AI-down
  fallbacks are NOT cached (next request retries).
- "AI narrates, server computes": forecastPvKwh is the PVGIS projection
  (context.pvProjectedTodayKwh) and usage.houseKwh is the measured 56-day
  consumption profile's weekday sum (houseEstimateFromProfile — the same
  profile behind "usual ≈ N W") — both hard-overridden; the AI reasons the
  grid/battery split + end-of-day SOC from the full buildContext (weather,
  PVGIS, live battery + system capacity via a new getCapacityKwh dep,
  strategy.effectiveBehavior), with server-side clamps (sum must equal the
  house total, ±5% else normalized; SOC clamped 0..100).
- Frontend: web/src/simple/DayBrief.jsx as SimpleHome's first section —
  greeting, weather line, five metrics (☀️ forecast · 🏠 house total · 🔌
  grid · 🔋 battery · 🌙 battery at nightfall), note. i18n simple.brief.*
  (en/de/ro); AI text comes in the requested language. Polls every 15 min
  (renders nothing until the first payload, no layout shift).
- Verified live with real AI calls: EN ("Good morning…", fog 🌫️ 12.4-20.1
  °C, 10.9 kWh of 6 kWp, house 10.2 = grid 1.5 + battery 8.7, night 10% —
  floor-aware) and DE ("Guten Abend…" — the greeting matches generation
  time via context.localTime); screenshots desktop (5-metric row) + 390px
  phone (3+2 wrap, scrollW == 390).

## Day briefing: abstract stroke glyphs replace emoji (2026-10-03, user request)

- User: "make the emoticons more spartan, more abstract." New
  web/src/components/Glyph.jsx — hand-drawn 24×24 stroke glyphs
  (sun/partly/cloud/rain/fog/snow/thunder + home/grid-tower/battery/moon),
  stroke currentColor, no fill — they inherit the text color, same
  reasoning as StateIcon.jsx's MDI paths (2026-09-28: emoji render
  platform-dependently and clash with the flat style). The weather glyph
  comes from the DETERMINISTIC WMO weathercode (weatherGlyphName), not the
  AI's prose.
- server/daybrief.js: the prompt's weatherText is now plain text (NO
  emojis — UI renders its own glyph), the payload carries weatherCode, and
  a defensive \\p{Extended_Pictographic} strip catches any pictograph that
  slips past the prompt. The deterministic fallback lost its emoji too.
- Verified: regenerated today's briefing with the new prompt ("Foggy today,
  with temperatures…", code 45 → fog glyph), screenshots desktop + 390px
  phone (scrollW == 390).

## Weather glyphs redrawn as recognizable conditions (2026-10-03, user request)

- User: "when you show the weather, put actually an appropriate icon which
  represents the weather" — the bare-lines fog glyph read as a hamburger
  menu. Glyph.jsx's weather set is now built on one shared cloud-silhouette
  path (cloudPath(dy)) with condition marks: fog = cloud + lines, rain =
  cloud + strokes, snow = cloud + dots, thunder = cloud + lightning,
  partly = small sun + cloud, sun/cloud standalone. Verified by rendering
  all 11 glyphs side-by-side and by a live screenshot (fog, code 45).

## Ask AI: full simple-view context (2026-10-03, user request)

- User: "in the simple screen I tried to ask something — make sure you give
  the AI all the data in the context." The 2026-09-27 ask context predated
  the simple view; it was missing exactly what that screen shows. The
  /api/ask handler now additionally threads:
  - live.flow — the flow diagram's own channel values (pvW, pvToHomeW,
    pvToBattW, battToHomeW, gridToHomeW, pvToGridW, homeToBattW, homeW,
    batterySoc, timeToEmptyH) via a new getFlowPayload dep on
    registerWelcomeRoute (wraps index.js's computeFlowPayload);
  - live.usualHomeW — the 56-day profile's current weekday+hour cell;
  - live.batteryUnits[] — per-solarbank state (soc/chargeW/cellsW/outputW/
    temperature/mainSoc/expansions) from the flow payload's members;
  - live.dayBrief — today's once-a-day briefing (production forecast,
    expected house total + grid/battery split, expected night SOC, note).
  ASK_SYSTEM_PROMPT documents all four blocks (including "answer
  per-solarbank questions from batteryUnits, system totals from
  batteryModules").
- Verified live: "what is expected for today, will the battery last
  through the night" → quoted the day brief (10.9 kWh PV, 10.2 house,
  3 grid + 7.2 battery, night 10%) AND the live state; "how full is each
  solarbank, is anything charging" → per-unit answer from batteryUnits.

## Ask voice input: submit on session end, never hang (2026-10-03, user report)

- User (ro): "it didn't recognize that I finished the question and now I
  get 'Recunoașterea vocală a eșuat' errors — it stayed hanging." Root
  causes in AskButton.jsx: (1) the question was submitted ONLY when an
  isFinal result arrived — Chrome's SpeechRecognition routinely ends a
  session on its pause timeout WITHOUT marking the last utterance final,
  so onend discarded the finished question and reset to idle; (2) the
  session wasn't stopped on submit/speechend/close, so it hung open and
  the next start() hit the hung session → network/aborted errors.
- Fix: transcript mirrored in transcriptRef; submittedRef guards double
  submits; onspeechend stops the session promptly; onend SUBMITS the last
  interim transcript instead of dropping it; onerror with a pending
  transcript submits it too (aborted = our own stop, ignored; no-speech
  gets the existing friendly ask.noSpeech message); start() aborts any
  hung previous session; close() during listening aborts the mic (the
  overlay closing no longer leaves the mic open). Side benefit: tapping
  the mic button to stop now SUBMITS the pending question instead of
  discarding it.
- Note: headless verification isn't possible (no mic in headless Chrome) —
  build green, logic reviewed; needs a real-mic pass by the user.

## Read-aloud: units pronounced as words per language (2026-10-03, user request)

- User: "in Romanian kWh should be called 'kilowați oră' when you read it
  loud." speech.js's speakText() now expands units for the UTTERANCE only:
  kWh/kWp/kW/W/°C → ro "kilowați oră"/"kilowați vârf"/"kilowați"/"wați"/
  "grade Celsius", de "Kilowattstunden"/"Kilowatt-Peak"/"Kilowatt"/"Watt"/
  "Grad Celsius", en "kilowatt-hours"/"kilowatt-peak"/"kilowatts"/"watts"/
  "degrees Celsius". Applies to EVERY read-aloud (Welcome cards, whole-tab
  summary, Ask answers, activity log).
- The word-by-word highlight (SyncedSpeech onboundary charIndex) needed the
  indices to still point at the DISPLAYED text: expandUnits() builds a
  char-level map from expanded positions back to the original string and
  speakText translates the boundary index through it. Two real bugs caught
  by the isolated test before shipping: replace() callbacks receive
  (match, ...groups, offset, string) — rest.at(-2) is the offset, not
  at(-1) — and the splice must fill with map[offset] (the ORIGINAL index),
  not the intermediate-string offset. Verified in isolation across all
  three languages, mapping included.

## Plugs tab: smart plugs (A17X8) live + history (2026-10-06, user request)

- User added 6 Smart Plugs Gen2 (A17X8) to the site and asked for a full-view
  tab listing them, each with a consumption graph, plus a "rest of home"
  graph = total consumption − Σ plugs.
- Data availability (probed live before designing): v2 device
  energy_analysis REJECTS plug SNs (any device_type: "Failed to request");
  get_user_op_shelly_status 400s (Shelly-only). What works: (1) live
  per-plug watts in get_scen_info's smart_plug_info.smartplug_list
  (current_power) — piggybacked on the existing 10 s scene poll in
  getBatteryInfo, zero extra API calls; (2) per-plug DAILY kWh in the
  home_usage energy_analysis response's smart_plug_info.smartplug_list[]
  .total_power — the SAME query the home-trend sync already runs, also zero
  extra calls. NO intraday per-plug power history exists in the cloud, so
  the curves are local accumulation only (plug_samples table, 10 s cadence,
  7-day retention) and fill in from deploy day; daily kWh lands in
  plug_daily via both the 15-min sync and the startup backfill.
- Gotcha: a home_usage query for a day whose plug aggregation isn't
  finalized yet returns an EMPTY smartplug_list + total_power "0.00"
  (seen for yesterday while today was already populated) — that's a
  not-yet-aggregated day, not "plugs used nothing".
- "Rest of home" is computed CLIENT-side: the tab fetches
  /api/plugs/timeseries and /api/timeseries with the same `bucket` param
  (rows align by t), derives home via derive.js's homeOf, subtracts Σ plugs,
  floors at 0 (meter 1 s vs plug 10 s sampling skew makes small negatives at
  load edges an artifact). Deliberately NOT added to the /api/timeseries
  merge — that contract is the most intricate code in the repo and plugs
  don't need to touch it.
- Frontend: PlugsTab (web/src/plugs/PlugsTab.jsx) — one card per plug
  (live W + today kWh header, 24 h ECharts line, palette per plug) + a gray
  "Rest of home" card; charts refresh 60 s, headers poll /api/plugs 10 s.
  Tab registered in App.jsx PAGES as "plugs"; i18n en/de/ro.

## Consume tab: Graph-style resolution choices + rename (2026-10-06, user requests)

- User: "have the plugs have the same resolution choices like the graphs" and
  "instead of plugs call the tab consume". Two changes:
  1. PlugsTab charts now behave like GraphTab's: per-card span buttons
     (SHORTCUTS now EXPORTED from GraphTab.jsx — don't fork the list),
     zoom/pan with the 250 ms debounced padded refetch, live-edge
     incremental appends (10 s tick — plug samples arrive at the scene-poll
     cadence, GraphTab's 5 s would find nothing new), and last-span
     persistence across tab switches via a module-level savedSpanMs keyed by
     card (sn / "rest"). Per-plug cards fetch only /api/plugs/timeseries;
     the Rest card adds /api/timeseries with the same bucket. The old
     tab-level 60 s full refetch is gone.
  2. Tab label renamed Plugs → Consume / Verbrauch / Consum (en/de/ro). The
     internal route key stays "plugs" (hash #plugs, i18n prefix plugs.*,
     file PlugsTab.jsx) — only the visible label changed.

## Faster plug reads + Dashboard Consumers tile (2026-10-06, user requests)

- "Read the values as often as possible" (Consume): probing showed the
  cloud's plug current_power changes on EVERY 5 s probe, so sampling was
  the limiter. Baseline scen_info cadence lowered 10 s → 7 s (~8.6/min,
  still inside the ~10-12/min guideline with headroom for on-demand
  refreshes); while any UI is watched the pre-existing fast path already
  polls at ~2.5 s (Anker-app parity, ~20/min). Consume tab ticks lowered
  to 3 s (header poll + chart live-append) to match the watched cadence.
- Dashboard Consumers tile (web/src/dashboard/ConsumersCard.jsx +
  /api/stats/consumers in server/stats.js): front = day's home kWh total +
  one row per plug (color dot, name, kWh, %) with the Rest-of-home row
  pinned last; flip side = stacked bars for the 7 days ending at the
  selected day, rest series FIRST (bottom of stack), plug colors matching
  the front AND the Consume tab (PLUG_COLORS/REST_COLOR exported from
  PlugsTab.jsx; both sort plugs by name). Day navigation (‹ › + swipe)
  mirrors SourceCard; immutable days (offset ≥ 2) cached in the browser.
  Home kWh integrates cloud_home_history's 20-min rows; per-plug kWh is
  plug_daily. hasData requires plug rows for the selected day — plug
  history starts 2026-10-06, so the past opens as days accumulate.
- NOTE: local dev-server oddity seen while verifying (pre-existing, NOT
  this change): .env's METER_IP=192.168.1.102 is meter-1, which is
  offline/unbound, so no Modbus snapshots → the meter-gated cloud sync
  starter never fires locally → week/month cloud trends stale → Dashboard
  week/month tiles read 0 locally. Production (meter-2) unaffected.

## Simple view: Consumers ring flip tile (2026-10-06, user request)

- Simple view gained a Consumers tile in the Totals row (after the month
  SourceCard): front = ECharts donut of today's split (one segment per
  plug + Rest-of-home; the ring's total IS the whole house, shown as an
  HTML center overlay), back = value list (consumers, rest, then the Whole
  house total row). Same /api/stats/consumers data + shared PLUG_COLORS/
  REST_COLOR as the Dashboard tile and Consume tab. Renders nothing on
  plug-less accounts.
- Gotcha: the slim ECharts build (web/src/echarts.js) has no TitleComponent
  — an ECharts `title` option silently renders nothing. PieChart had to be
  registered for the donut; the center total is an HTML overlay instead
  (also more in the app's "values ON the visuals" style).

## Simple view: Consume section with period tiles + 3-face flip (2026-10-07, user request)

- The Consumers ring moved OUT of the Totals row into its own "Consume"
  section after it, and became THREE period tiles (day / week / month) —
  "like in case of total". Each tile round-robins three faces via
  QuadFlipTile: ring (donut split + house total center) → stacked per-day
  bars (rest at bottom) → value list (consumers, rest, whole house).
  Period nav (‹ › + swipe) mirrors SourceCard; immutable periods cached
  via periodImmutable (now exported from Dashboard.jsx).
- Server: /api/stats/consumers gained type=week|month (calendar week
  Monday-Sunday, calendar month; current period clamps to today). Bars:
  day keeps the 7-day trailing window, week/month give one bar per day in
  the period. The plug list now comes from getAllPlugNames() (every plug
  ever seen) so a plug that reported 0 in a period still shows.
- ConsumersRing.jsx deleted (superseded); ConsumerBars exported from
  dashboard/ConsumersCard.jsx for reuse; PieChart stayed registered.
- Headless-verification trap (hit twice): tile titles render uppercase via
  CSS text-transform but textContent keeps the original case —
  case-insensitive matching only.

## Dashboard: same Consume period tiles as the simple view (2026-10-07, user request)

- The Dashboard's day-only ConsumersCard (added 2026-10-06) is REPLACED by
  the same three period tiles the simple view's Consume section got hours
  earlier: Consume · Today / This week / This month, each with the
  ring → bars → list round-robin. "Consume ·" prefix on the titles because
  the Dashboard grid has no section headers and the Totals tiles already
  read "Today"/"This week"/"This month".
- Refactor to make that sharing clean: ConsumersPeriodCard (+ RingFace,
  ListFace, ConsumerBars) moved to web/src/components/; periodImmutable
  moved from Dashboard.jsx to historyCache.js (importing it from
  Dashboard.jsx into a components/ file used BY Dashboard.jsx would have
  been a circular import). dashboard/ConsumersCard.jsx deleted;
  simple/ConsumersSection.jsx is now just the section wrapper.

## Consume section: face labels removed + hourly bars for Today (2026-10-07, user request)

- The QuadFlipTile face-name title ("Ring"/"Bars"/"Values") is gone from
  all Consume tiles — QuadFlipTile's title is now optional (title == null
  → no title bar; the box alone flips). SimpleCharts still passes titles.
  plugs.faces.* i18n keys removed again (added yesterday, now unused).
- /api/stats/consumers type=day bars are now HOURLY (24 bars, epoch-ms
  labels formatted HH:MM by the frontend) — same granularity as the Totals
  "Today" tile: home per hour from the cloud 20-min home trend, per-plug
  per hour from LOCAL plug_samples (mean watts over the hour = Wh). Days
  past plug_samples' 7-day retention render home-only (rest) bars. Week/
  month bars stay per-day (weekday / day-of-month labels) — they already
  matched the Totals tiles.
- Note: early-morning hours can show rest=0 with plug segments only — the
  home trend syncs every 15 min while plug samples are live, so the
  current hour's home figure lags; the floor-at-0 keeps it sane.

## Consume tiles: full-period empty-slot bars + year tile (2026-10-07, user request)

- Bars now show the WHOLE period with future slots empty, like the
  production/Totals tiles: week = all 7 Mon–Sun slots (not clamped to
  today), month = all 28–31 day slots, and a NEW year tile (12 monthly
  slots, month-name labels). Added to both the simple Consume section and
  the Dashboard's Consume row. Period SUMS (ring/list faces) still clamp
  to today — the placeholders are bar-chart-only.
- Server: /api/stats/consumers gained type=year (12 monthly bars grouped
  from the per-day maps; label = year number for past years).
- DST bug caught by verification: building bar days with `+86400000 ms`
  loops produced 32 "days" for October 2026 (CEST→CET on Oct 25) —
  day-stepping must use `setDate(d.getDate() + 1)`, not millisecond
  arithmetic.

## Phone scroll blocked over charts (2026-10-07, user report)

- Symptom (Consume tab, phone): a vertical swipe over a chart showed the
  axis tooltip but the page never scrolled. Root cause (traced through
  zrender → ECharts): zrender maps touchmove to mousemove; the inside
  dataZoom's RoamController is created with `preventDefaultMouseMove: true`
  (the DEFAULT), which preventDefaults every touchmove-as-mousemove → the
  browser never gets to scroll. The tooltip still shows because the event
  is processed before being swallowed.
- Fix: `preventDefaultMouseMove: false` on the inside dataZoom in BOTH
  chart builders that have one (PlugsTab + GraphTab — same latent bug on
  the Graph tab). Desktop drag-pan is unaffected (the preventDefault there
  only suppresses text selection). Headless verification of touch scroll
  isn't possible — bundle-level check + needs a real-phone pass.
- Not affected: SimpleCharts/BackBars/ConsumerBars (no inside dataZoom →
  no roam controller → scroll was never blocked there).

## Totals tiles: 'To grid' value alignment (2026-10-07, user report)

- The To-grid row's kWh aligned under the OTHER rows' percentages, not
  their values: .src-pct's min-width (2.6em) only exists on share-bearing
  rows, so share-less rows ran to the row's right edge. CSS-only fix:
  .src-value:not(:has(.src-pct)):not(:has(.src-eur)) .src-kwh gets
  margin-right = pct min-width + row gap. Covers the Consume list's
  whole-house row too. PR #393 also carried the version bump PR #392
  (PVs spacing) missed — the every-PR-bumps-version rule applies even to
  single-file CSS PRs.

## Display names: strip the h-solar-/h- prefix (2026-10-07, user request)

- The account's devices are named with an internal convention
  ("h-solar-tv", "h-solarbank-4") that leaked into every UI surface. New
  displayDeviceName() (server/device-name.js) strips ^h-(solar-)? and is
  applied at UI-payload emit points ONLY: plugs in anker-cloud.js's
  getBatteryInfo, pvUnits in index.js's livePvUnits, battery live names in
  battery-params.js, plug_daily names on write AND on read (old rows keep
  the prefix in the DB).
- HARD-WON: strip AFTER internal lookups — pvSlotPeakWatts builds
  PV_PORT_W_<sanitized name> env keys from the RAW unit name; stripping
  m.name itself would silently zero every PV port's capacity bar
  (verified intact after the change: peaks 500/1000 per port).

## Consume tiles: period navigation clobbered by the refresh effect (2026-10-08, user report)

- Symptom: ‹ on a Consume tile (simple Consume section AND Dashboard row —
  same shared component) never moved the tile to the previous period.
- Root cause (single-state design flaw in ConsumersPeriodCard): go() set
  the navigated period into the SAME `data` state the offset-0 refresh
  effect owns; the effect's `offset === 0` dep flipped on navigation,
  re-ran, and overwrote the navigated data with today's — so the tile
  kept showing today while offset said 1. SourceCard avoids this by
  keeping overview data (props) and past data (state) separate.
- Fix: split into `current` (effect-owned, offset 0) + `past` (go-owned);
  active = offset === 0 ? current : past; go(−1→0) clears past and
  restores blocked from current.hasEarlier. Verified headless: ‹ turns
  the Today tile into "Yesterday".

## Config-drift watchdog (2026-10-09, user request — fear: Anker account takeover silently changing device settings)

- Threat model: the cloud account is a remote write-channel that CANNOT be
  closed from our side (devices always listen to Anker's cloud MQTT; local
  Modbus control does not unsubscribe them). No TOTP 2FA on Anker accounts
  as far as the community tooling shows. So the defense is DETECTION +
  owner decision, not prevention.
- New server/config-watchdog.js (ConfigWatchdog): watches the battery
  schedule (param_type 6, own 5-min read cadence — ~0.3 req/min, no
  rate-limit pressure) and smart-plug MEMBERSHIP (sn+name+tag, rides the
  existing scene poll free). Plug on/off state is NOT watched (scene parse
  gives connectivity only). SOC floors were already covered by
  battery-params.js's floor_changed.
- Baseline in kv `config_watchdog`; first run adopts silently. Comparison
  is a sorted recursive stringify — the cloud reshuffles JSON key order
  between reads, naive string compare would false-alert.
- Self-change attribution: power-plan got a `hooks.onScheduleWritten(raw)`
  callback (set by index.js after construction — constructor takes no new
  param), fired after its preset writes AND the disable() restore; the
  watchdog adopts the written value as baseline and opens a 3-min grace
  window in which BOTH old and new values pass (cloud propagation lag
  would otherwise "detect" our own write's old value as drift).
- NO auto-rollback — a drift can be the owner's own legitimate Anker-app
  change and auto-revert would fight them. Instead: one
  activity("config_drift") per distinct value (alert-once per value, not
  per sighting), ActivityBell rows get PIN-protected Accept (adopt
  observed as new baseline) / Revert (schedule only — plugs have no write
  path) buttons; the PIN is shared with the strategy gate's sessionStorage
  entry. Routes: GET /api/security/drift, POST .../accept, .../revert
  (pinGate extracted from the strategy route's pattern, same blacklist
  rules).
- Verified with the throwaway-harness pattern (/tmp/watchdog-sim.mjs, 18
  checks: baseline adoption, key-order shuffle, foreign drift once-only,
  grace suppression, own-write silence, plug add/remove/rename, accept,
  revert, restart persistence) + live endpoints after restart.
- Latent bug found + fixed while wiring it: power-plan's
  readSchedule/writeSchedule read `this.anker.siteId` DIRECTLY, but on the
  site_list[0] fallback path resolveSiteId deliberately returns UNCACHED —
  siteId stays undefined and the param endpoints answer HTTP 400 (seen on
  the dev instance, whose meter SN is in no site). Both now resolve via
  `this.anker.siteId ?? await this.anker.resolveSiteId()`, same as
  getBatteryInfo.

## Activity panel readability (2026-10-09, user report: "transparent background makes it hard to read")

- Root cause was not a design choice but a missing class: every modal in
  the app composes `ask-panel card` (`.card` carries the opaque #1a2128
  background) — the ActivityBell panel was `ask-panel activity-panel`
  WITHOUT card, and the StrategyTab PIN modal had the same omission. Both
  fixed. Best-practice sweep (notification-center UX guidance) added:
  Esc-to-close, and a quiet row-hover state that never overrides the
  unread highlight.
- Verified with a raw-CDP headless-Chrome script (/tmp/shot-activity-panel.mjs,
  drives the real page over the DevTools protocol using the repo's ws
  package — reusable pattern for click-dependent UI checks): computed
  background rgb(26,33,40), 50 rows, screenshot inspected.

## Stable, maximally-distinct plug colors (2026-10-10, user request)

- Old palette had 8 colors with near-twins (#5fce80 vs #8ee3a8), wrapped at
  plug #9, and — worst — assigned by NAME-SORTED position, so every new plug
  whose name sorted earlier silently recolored all existing plugs (happened
  twice on 2026-10-09 with cooking/kaffeemaschine).
- New: 16 hues 22.5° apart (HSL S65/L62 for the dark card bg), ordered by
  BIT-REVERSED index ([0,8,4,12,2,10,...]) so any used prefix is maximally
  hue-separated and unused tail slots stay reserved+distinct for future
  plugs. Assignment is stable: server keeps first-seen SN order in kv
  `plug_color_order` (db.js ensurePlugColors, fed by the scene poll AND
  /api/stats/consumers for plug_daily-only SNs), served as colorIdx on
  /api/plugs + /api/stats/consumers; frontend plugColor() falls back to
  list position for old payloads.
- Verified live the same evening: a 10th plug (spüler) installed mid-work
  landed in reserved slot 9 automatically. Side discovery: the startup
  home_usage backfill only fetches MISSING days — a restart rewrites
  plug_daily for today only when today's row is absent (e.g. after
  midnight); the 15-min rewrite of today still needs the meter gate lifted
  (open offer from 2026-10-09).

## Site-less plug ingestion via MQTT (2026-10-10, user request — hit Anker's cap: "maximum device limit reached" on plug #11)

- Anker caps a home energy system at 10 Smart Plug Gen 2 (SB4/Max AC; 5 on
  older solarbanks; 5 mixed Gen1+Gen2) — official spec. Plug #11+
  (h-solar-sofa) stays bound to the ACCOUNT without a site: never in
  scen_info, no cloud daily kWh, no Anker smart features.
- Ingestion: getAccountPlugs() (anker-cloud.js, bind_devices — response's
  data is an ARRAY, not {device_list}) every 15 min; per-device MQTT with
  the community A17X8 0405 map (aa=watts ×0.1, a4=switch, a8/a9
  voltage/current, ab=energy counter ×0.001 kWh — sofa read 0 kWh at
  pairing, consistent with a lifetime counter; DAILY-vs-lifetime semantics
  still unverified — if lifetime, daily kWh could later switch from
  sample-integration to counter-delta, robust to server downtime).
  AnkerMqtt gained kind="plug" (pn-derived) — the connect/subscribe/
  trigger/TLV machinery was already device-generic.
- Daily kWh for site-less plugs is LOCAL: plugDayKwhFromSamples
  (trapezoid over plug_samples, gaps clamped to 15 min) →
  upsertPlugDailyRow → Consume tiles include them. todayKwh in /api/plugs
  computed the same way.
- Merge contract: latestPlugs stays the SCENE list (site membership
  source); mergedPlugs() = scene + site-less for /api/plugs +
  /api/plugs/timeseries. A plug joining the site later wins — its MQTT
  client stops. accountLevel: true marks them in the payload.
- Watchdog: onAccountPlugs() watches account-level membership (own
  baseline field, alert-once, adopt via the same Accept action).
- Verified live with the online sofa plug: discovered at +60 s, MQTT
  telemetry decoded (1.4 W, switch on, counter 0 kWh), present in
  /api/plugs (11 plugs) and /api/stats/consumers, no false drift alert.

## Consumers tile face ordering (2026-10-10, user request)

- Bars face (flip 2): ECharts axis tooltips default to seriesAsc, which
  listed "rest of home" FIRST while it sits at the BOTTOM of the stack —
  tooltip now order:"seriesDesc" so it reads exactly like the bar,
  top segment first. Verified headless (CDP hover over a bar, tooltip DOM
  dump).
- List face (flip 3): consumers sort by kWh DESC; "rest of home" pinned
  after the consumers, whole-house total stays the footer. Colors are
  unaffected by the sort (they key off the stable server colorIdx, not
  list position — the 2026-10-10 palette work paying off immediately).

## Module SOC/temp charts capped at 2 days (2026-10-10, user report: "30-day view shows just 2 days")

- Root cause: module_snapshots — the ONLY source of per-module SOC% and
  temperature (MQTT 0405/040a, no cloud equivalent anywhere) — was pruned
  at RETENTION_MS = 48 h, the retention meant for live-resolution POWER
  samples (which have cloud history as fallback). The prune destroyed
  unrecoverable history; the 30-day SOC view physically could not show
  more than 2 days. Pruned rows are gone for good — no recovery path.
- Fix: MODULE_RETENTION_MS = 93 days (3× the largest graph span) + a 60 s
  per-module write throttle in saveModuleSnapshot (MQTT writes every 3-5 s
  ≈ 25 M rows/year untamed; throttled ≈ 0.5 M/quarter — SOC/temp move far
  slower than that). Throttle subtleties: null-only rows never arm it
  (they'd starve a real value arriving seconds later); out-of-order
  (older-ts) writes always land (backfills/tests — caught by the harness,
  which seeds oldest-last).
- Verified: 6-check harness (retention boundaries 3d/50d/100d, throttle
  spacing, null-arming, out-of-order) + live (clean 60 s row spacing per
  module after restart; the interleaved pre-restart rows were the old
  process draining). The 30-day view fills in going forward — complete a
  month from the fix, on both this machine and production.

## Graph span caching (2026-10-10, user report: switching 7d→30d→7d refetches everything)

- The browser history cache (historyCache.js) existed but span clicks could
  never hit it, twice over: (1) only windows ENDING before yesterday 00:00
  were cacheable (live-edge spans never qualified); (2) setSpan built
  to=Date.now() per click — a unique URL each time, so even a relaxed
  cache would never see the same key twice.
- Fix: setSpan snaps the window UP to 5-min boundaries (repeat clicks
  within a bucket share a URL; the 5 s live appender re-anchors and heals
  the right edge), and live-edge span loads get a 10-min TTL in the same
  localStorage cache (readCached gained maxAgeMs). Zoom/pan refetches and
  the 5 s live deltas stay uncached — unique URLs would only pollute the
  12-slot LRU. The server clamps a snapped-future `to` already.
- Verified headless (CDP network tap): 7d→30d→7d = 2 network fetches, the
  return trip served from cache; chart renders the cached window, live
  edge heals within seconds.

## Dependency security sweep + Dependabot (2026-10-11, user request)

- Dependabot was entirely absent: alerts disabled repo-side, no config
  file. Added .github/dependabot.yml (weekly Monday ~06:13 PRs for the
  root/server/web npm trees, 5-PR cap). NOTE: security ALERTS themselves
  are a GitHub repo setting (Settings → Security → Dependabot alerts) —
  the file only enables version-update PRs.
- npm audit found 5 server-side vulns, one CRITICAL and directly relevant
  here: proxy-addr IP spoofing via IPv4-mapped IPv6 trust subnet
  (GHSA-jqcg-44mw-7w3h) — the PIN lockout blacklist is IP-based (mitigated
  already: clientIp() prefers cf-connecting-ip). npm audit fix pulled
  express 4.22.3 with patched proxy-addr/qs/ip-address; also mqtt 5.16.0,
  ws 8.22.0, concurrently 9.2.5. 0 vulnerabilities after.
- Deferred majors (need deliberate testing, not a sweep): react 19,
  vite 8 + @vitejs/plugin-react 6, express 5, dotenv 18, concurrently 10.
- Verified after restart: health, both battery units, 12 plugs (incl.
  site-less sofa + keller), drift endpoint. (Watch out: the battery
  details route is /api/battery/params — a bare /api/battery 404s, red
  herring during verification.)

## PV ports configured as 0 W now visible (2026-10-11, user request)

- The cloud's pv_power block omits ports that never produced, so a port
  explicitly configured as 0 W in PV_PORT_W_* (nothing installed there)
  vanished from every surface. livePvUnits now emits ALL configured slots
  for units with a PV_PORT_W_* key — missing ones synthesized as disabled
  placeholders (watts null, connected false). Live tab showed them for
  free (it already renders unconnected channels); the simple view's
  PvStrings filtered c.connected — now keeps connected OR configured
  (peakW != null), rendering the empty slot dimmed/dashed ("—", no meter;
  GradientMeter renders nothing for max<=0 by design).
- Config-vs-doc mismatch noticed in passing: the local .env's
  PV_PORT_W_* sums to 4000 W while PV_PEAK_KWP=6.0 drives the Live tab's
  "of 6000 W" total — the two PV capacity configs are independent by
  design, but if the real layout is 12×500 W the port keys deserve an
  update (user informed).

## Disabled PV ports keep their bar, grayed (2026-10-11, user request)

- Follow-up to the 0-W-port visibility change: the placeholders showed
  just "—". Now both views render the FULL GradientMeter with value 0
  (all segments unlit) inside a .gradient-meter-off wrapper
  (grayscale+fade) — the port reads as an empty placeholder with its
  shape intact. A 0-configured port's bar uses the 500 W default weight
  purely as the bar's display scale; labels only when a real peakW
  exists (a "0 W" label would be noise).

## Stack majors upgrade (2026-10-11, user request — "update to the latest versions")

- concurrently 9→10 (PR #407), dotenv 16→18 (PR #406 — v17+ prints an
  "injected env (n)" line per boot; silenced via quiet: true in env.js),
  express 4→5.3.0 (PR #409 — path-to-regexp v8 rejects bare "*": the SPA
  fallback became app.get("/*splat"); async route errors now hit Express's
  default handler instead of hanging — behavior improvement for free).
- Web majors combined into ONE branch (chore/web-majors, PR merged as
  1.5.248) instead of 4 conflicting lockfile PRs: react 19.3, react-dom
  19.3, vite 8.3.4, @vitejs/plugin-react 6.1.2. Vite 8 is ROLLDOWN-based —
  first install hit the npm optional-deps bug (npm/cli#4828,
  @rolldown/binding-darwin-arm64 missing); fixed by regenerating
  web/package-lock.json from scratch. Builds 7× faster (~0.5 s vs ~3.5 s).
- Verified with the full CDP rig: both views, all 7 tabs, graph span
  switch, activity bell, plugs — ZERO console errors/exceptions.
- Dependabot PRs #408/#410/#411/#412 closed as superseded by the combined
  branch. Engine reality check: vite 8 needs Node ^20.19/>=22.12 — the
  Dockerfile's node:22-alpine and CI's node 22 cover it; the h-iot-serv
  HOST node (v18) never runs the app (Docker), no host changes needed.

## 6.0 kWp completion: ROI baseline refresh + upgrade tracking (2026-10-11, user request)

- The 12×500 W array was completed today (eras: balcony 2×500 W →
  +6 panels/4 kWp on 2026-09-26 → 6.0 kWp on 2026-10-11). The hardcoded
  PV_EXPANSION_DATE became a proper PV_ERAS list in index.js (pvRepairCapW
  picks the era's kWp for historical days).
- Local .env PV_PEAK_KWP=6.0 (production already had it); baseline
  recomputed via POST /api/roi/baseline/refresh: AI estimate €3.93/day
  (€1435.82/yr, 6000 kWh @ 0.78 self-consumption — the ratio drop from
  ~1.0 is the AI pricing in surplus curtailment of the bigger array).
- New `upgrade` block in /api/roi + tile in the ROI tab: measured € vs
  baseline-plan € from the upgrade day forward — the new system's own
  read, undiluted by the 1/4 kWp eras. NOTE the deliberate side effect:
  the all-time tracking % now compares old-era measurements to the new
  6 kWp baseline and reads low (34% at refresh) — it converges as
  post-upgrade days accumulate; the upgrade tile is the undistorted
  window.
- Reminder for the user: the 4 new panels belong in server/roi-bom.json
  (invested sum drives payback), and production needs a deploy + its own
  baseline refresh (kv is per-instance).

## BOM thumbnails/PDF 401 on production (2026-10-12, user report: "cannot see the icons in the BOM")

- Root cause: app.use("/api", requireAuth) covers /api/roi/image/:asin and
  /api/roi/bom.pdf, but the frontend loads them through PLAIN <img>/<a>
  URLs — the wrapped fetch's Bearer header and the WS query-param pattern
  don't apply to browser-native loads, so on production (API_TOKEN active)
  every thumbnail and the PDF download answered 401. Locally auth fails
  open (no token configured) — invisible in dev, like most auth regressions.
- Fix: apiUrl() in web/src/auth.js appends ?token= for browser-native
  resource URLs; RoiTab's <img> and PDF <a> use it.
- Verified with API_TOKEN forced on a test instance: no-token 401 vs
  ?token= 200 for both the image and the PDF routes.

## HmIP "house light" aggregate consumer (2026-10-12, user request + API contract)

- The Homematic IP bridge (h0me.lucianhanga.stream, FastAPI) meters 13
  HmIP-BSM devices; h0me-p0wer polls /api/meters (X-Api-Key) every 10 s
  and treats ALL of them as ONE consumer named "house light"
  (server/hmip.js, HmipPoller). Null power_w datapoints are skipped;
  stale_seconds > 180 → offline. Daily kWh prefers the per-device
  energy_wh counter-delta (midnight anchor in kv hmip_energy_anchor —
  robust across server downtime; counter reset re-anchors with a log
  line), written via upsertPlugDailyRow so plug_daily/Consume/todayKwh
  work unchanged. Samples go to plug_samples like any plug.
- Config: HMIP_API_URL / HMIP_API_KEY in .env (documented in
  .env.example); unconfigured → disabled with one log line, zero impact.
- Verified offline against a mock bridge serving the exact contract
  (8-check harness: aggregation, nulls, freshness, anchor, daily write).
  BLOCKED for live verification at merge time: the endpoint 404'd on the
  deployed bridge (v0.2.0 — no /api/meters route in its OpenAPI yet) and
  no API key was available.

## Aggregate card flip: sub-consumers of "house light" (2026-10-12, user request)

- The "house light" tile in the Consume tab is a COLLECTION (13 HmIP
  devices). Aggregate cards (plug.external === true) are now wrapped in
  FlipTile: front stays the power chart, back lists every sub-consumer
  with room, current watts, and kWh over the CARD's selected span
  (biggest first, same rule as the Consume list). Span buttons and chart
  clicks are stopPropagation'd so only the header flips.
- Data path: hmip.js keeps a per-device registry (parent SN → name/room/
  watts/stale) and writes PER-DEVICE samples to plug_samples under
  hmip-<parent> SNs (they feed nothing else — plug_daily is untouched,
  so devices never become standalone consumers). New endpoint
  /api/hmip/devices?from&to serves the back face (period kWh via the
  same trapezoid integration as plugDayKwhFromSamples).
- onSample signature changed to (ts, rows) batch — update any future
  callers. Verified: 9-check mock harness + full e2e (mock 13-device
  bridge → real server → /api/hmip/devices → CDP flip + screenshot).

## PRODUCTION INCIDENT: UI unreachable/very slow (2026-10-12, user report)

- Symptoms: tunnel up, requests arrived at the origin but never answered
  ("context canceled" in cloudflared); container at 117% CPU; even a
  tokenless /api/health 401 took >15 s.
- Root cause: plugDayKwhFromSamples read the ENTIRE plug_samples range
  into JS and filtered by sn there. plug_samples had grown to 1.18M rows
  (~450 ms per full read), and the function ran once per site-less plug
  per /api/plugs call (3 s poll × 2 clients) plus 13× per
  /api/hmip/devices call (aggregate flip face, 30 s poll) — the event
  loop never caught up. Introduced by the site-less plugs (2026-10-10)
  + HmIP aggregate (2026-10-12) features, deployed to production the
  same day.
- Fix: sn filtering moved INTO SQL (SELECT ... WHERE sn = ? AND ts
  range) + a (sn, ts) index on plug_samples. Identical results, 14×
  faster locally (48→3.4 ms at 295k rows; far more at 1.18M).
- Lesson: "filter in JS" helpers are fine at 50k rows and fatal at 1M —
  any helper called per-request per-entity needs its predicate in SQL.

## HmIP review batch (2026-10-12, user request: code review + browser caching + Consume slowness)

Findings & fixes (all verified):
1. Per-device energy anchor: summing counters meant one flaked-out device
   dropped the total → false "counter reset" re-anchor. Anchor is now per
   device (kv hmip_energy_anchor {date, per}); a missing device keeps its
   frozen last-known contribution (lastEnergy map); a backwards counter
   re-anchors ONLY that device. 7-check harness.
2. AggregateBack spam: Date.now() in render → new URL every render →
   usePolledResource refetched constantly; and the back face polled even
   while hidden (FlipTile keeps both faces mounted). Fixed: snapped 30 s
   window via useMemo, FlipTile passes `flipped` to back render functions,
   enabled: visible. (Also: useMemo was missing from the React import —
   crashed the whole Consume tab render; CDP flow caught it.)
3. Consume first-load >15 s: every card's /api/plugs/timeseries call
   full-scanned plug_samples (300k-1.2M rows) for ALL plugs then read one
   column. New sn= param → (sn, ts) index, per-card reads only its own
   rows (14× fewer, ms-fast). Rest card stays unfiltered.
4. house light 1h span rendered NOTHING: 30 s samples in 5 s buckets
   never give two adjacent non-null points, and the series was line-only
   (showSymbol: false). Tiny symbols (2.5px) now — sparse series render
   as dots, dense series visually unchanged.
5. /api/plugs payload dropped the 30-day `daily` array — nothing in the
   frontend read it; it rode every 3 s poll.
6. Browser caching (user request "cache everything, also consume"):
   usePolledResource gained cacheTtlMs (historyCache with maxAgeMs);
   hmip/devices 60 s; ConsumersPeriodCard current period 2 min TTL
   (immutable periods were already forever-cached); graph spans got
   10-min TTL + URL snapping earlier the same day.

## Plug chart symbols only when sparse (2026-10-12, user feedback: "the dots look strange")

- The showSymbol fix for the house-light 1h rendering went onto EVERY
  series — dense 10 s plug charts looked peppered. Now decided per data
  load (full range AND live appends): < 50% non-null buckets → symbols
  on (sparse sources like the 30 s HmIP cadence stay visible), dense
  series back to clean lines. Verified: Consume screenshot shows smooth
  dense charts.

## Plug charts: gap-capped forward hold (2026-10-12, user request — "house light should be a continuous line like the others")

- bridgeGaps() in PlugCard: a null bucket takes the previous value when
  the gap to the last real sample is ≤ 2 min — bridges the SAMPLING
  cadence (30 s HmIP polls in 5 s buckets at 1h span) without ever
  drawing across a real outage (> 2 min gaps stay null). Step/hold
  semantics, honest for power (a load holds its state until it changes).
  Applies to ALL plug charts; dense series have no nulls to bridge.
  Symbols now keyed off the BRIDGED coverage: healthy sparse sources
  render as clean continuous lines, no dots, same look as dense charts.
- Verified headless: house light 1h span shows a continuous line at
  ~89 W across the whole window.

## ROI anchored at full-capacity date (2026-10-12, user decision: "should be from 11 october — everything")

- installDate floor moved from PANELS_INSTALL_DATE (2026-09-13, first
  panels) to FULL_CAPACITY_DATE (2026-10-11, 12×500 W completed). Saved
  so far, tracking %, forecast, outlook, payback — the WHOLE ROI page
  now measures from the 6.0 kWp completion; the separate "Since the
  upgrade" tile (added 2026-10-11) became redundant and was removed
  (payload block, tile, i18n keys).
- Bug found while verifying: the outlook note was cached per lastDate,
  which did NOT change across the re-anchor — the stale 29-day note was
  served against the new 1-day window. Cache now keys on forDate +
  measuredDays.
- After the change: saved €3.24 (1 day), tracking 94% of seasonal
  baseline, baseline €3.85/day, payback Aug 2031 (baseline plan) /
  Nov 2031 (outlook).

## ROI tracked-performance annual projection (2026-10-13, user request)

- The "Projected per year" tile now shows a second figure: baseline
  annual × performance ratio (the same ratio the outlook curve applies).
  Chosen over measured€/day × 365 deliberately — the seasonal SHAPE
  survives and only its amplitude adjusts, so a few sunny autumn days
  don't get linearly extrapolated into winter months. The sub-line
  carries the measured-days count as the weak-signal caveat.
- First live read (2 days in): tracked €2,161.56/yr vs baseline
  €1,403.61/yr at 154% of plan — the 6 kWp array is beating the baseline
  hard early (expect regression toward 100% as the window grows).

## Amortization chart: baseline break-even alongside tracked (2026-10-13, user request)

- The flat seasonal baseline plan was only visible as a date in the
  Payback tile's sub-line. It's now a third series on the chart (muted
  dashed gray) with its own "plan break-even" marker on the invested
  line — tracked outlook (green dotted, orange marker) vs baseline plan
  (gray dashed, gray marker) read side by side. i18n: roi.chart.baseline
  + roi.chart.breakEvenPlan (en/de/ro).

## Disabled PV cards sized like connected ones (2026-10-12, user report: PV4 a different size than PV1-3)

- The bare .phase-card.off lacked the FlipTile wrapper's box metrics
  (border-box, min-width: 0) and had a 4th element (the separate
  "not connected" line) — it stretched wider/taller than its row
  siblings. Fixed both: CSS box metrics for bare off cards, and the off
  card now mirrors the connected structure exactly (name / power line
  with the note inline / meter label row rendered manually so a
  0-configured port shows "—" instead of a fake "500 W" limit).

## Site plugs on MQTT (2026-10-13, user report: phantom "rest of home" spike minutes before the washing machine's watts appeared)

- Forensics on production data: the washer drew real power from ~13:13
  (program start) and ~1.9 kW from ~13:18 (heater) while its plug reported
  47 W until ~13:22 — plug→cloud→scene lag. "Rest of home" (home − Σplugs)
  showed the load as unexplained house consumption for ~4 minutes.
- Fix: SITE plugs get the same A17X8 MQTT ingestion the site-less plugs
  got on 2026-10-10 (the device streams 0405 regardless of site
  membership). MQTT-fresh watts win over the scene value everywhere, and
  the scene's sample write is suppressed for MQTT-fresh plugs — the exact
  cross-source oscillation lesson from the batteries (2026-09-29).
  startSitePlugMqtts() runs from the scene poll's plugs block; clients
  stop when a plug leaves the site.
- Side confirmation from the first live reads: the A17X8 ab energy field
  is a LIFETIME counter (tv 10.288 kWh since teach-in, 0 at pairing) —
  the open question from the site-less plugs feature. The site-less daily
  kWh could later switch from sample-integration to counter-delta (more
  robust across downtime) — not done here.
- Verified live: all 12 plugs streaming within seconds of boot; /api/plugs
  watts visibly update at MQTT cadence (68.6 → 73 W in 6 s).

## Consume card span cache + slow live tick at wide spans (2026-10-13, user phone report)

- User noticed on the phone: (1) refreshing the Consume tab refetched
  EVERYTHING — the plug cards' timeseries loads had no cache at all;
  (2) unclear live-pull cadence at wide spans. Answer to (2) for the
  record: live deltas every 3 s at ANY span while watching the live edge,
  plus the 3 s /api/plugs header poll.
- PlugCard span loads now cached like GraphTab's (5-min snapped URLs,
  10-min TTL, live appender heals the edge; zoom/pan + deltas uncached).
  Verified with a CDP network tap: reload = 13 → 2 full fetches.
- Live deltas at ≥6h spans capped at 30 s (user request). FIRST threshold
  attempt (>= 6h exactly) never fired — ECharts CLAMPS the zoom window to
  the data extent (a "6h" span reads 5.96h wide), caught via a temporary
  window.__tickLog probe. Threshold is 5.9h. Verified: 2 fetches/70 s at
  6h (was ~23).

## PV curtailment potential — ghost bars (2026-10-13, user request)

- Answers "how much WOULD the array produce without the battery-full
  limit": server/pv-potential.js estimates current potential from
  Open-Meteo hourly shortwave_radiation (GHI, already in the weather
  pipeline): potential ≈ GHI/1000 × nameplate × PR(0.8), cached 30 min.
  Per-port potentials scale by each port's PV_PORT_W_* nameplate.
  Deliberately a VISUAL estimate, not a billing number (GHI ignores
  per-port orientation/tilt) — shown as a "ghost" wash on the bars.
- GradientMeter gained a `ghost` prop (third segment state: lighter wash
  between lit and unlit). Both views show it (simple PvCard + total, Live
  phase-cards + PV total), gated on potential > actual × 1.2 + 20 W.
- pv.curtailed flag (soc ≥ ceiling−1 AND production < potential × 0.85)
  drives the note "held back — the array could make ≈ N W now (battery
  full)" on the Live PV total card (i18n en/de/ro).
- First live read was CORRECT: battery 93% idle (ceiling 90%), 233 W
  actual vs ≈1992 W potential.

## Curtailment: badge instead of ghost bars (2026-10-13, user decision — "remove this, I don't like it; just put a badge")

- The ghost-segment experiment (potential as a bar extension) was removed
  after 3 tint rounds — user verdict: didn't like the look. GradientMeter
  reverted to the plain two-state bar; all ghost plumbing removed from
  both views.
- Instead: a compact amber badge "⚠ limited by solarbank ≈N W" on the
  PV total card in BOTH views (simple view: inside the Total card's
  label row; Live tab: on the PV total card), shown only while
  pv.curtailed (battery at ceiling + production held back). The
  estimation math (server/pv-potential.js, GHI-based) stays — it feeds
  the badge's ≈W figure and the title tooltip. i18n live.pvLimitedBadge
  en/de/ro; live.pvCurtailed text kept for the tooltip.

## SOC limit lines + stars, and REAL tab caching (2026-10-14, two user requests)

1. "Battery charge by module" chart: charge-ceiling (BLUE) and
   discharge-floor (RED) dashed lines from the account config
   (/api/battery/params config.chargeUpperLimitPct/dischargeLowerLimitPct —
   the real values, 93/11, not assumed), plus a star at every ceiling/floor
   crossing per module (custom star path — ECharts has no star symbol).
   socLimits state feeds applyRows; the chart effect re-runs on its arrival.

2. "Graph and Consume take forever on tab switch": implemented
   STALE-WHILE-REVALIDATE — span loads serve ANY cached window instantly
   (no more 10-min TTL hard-miss) and always revalidate in the background;
   the live appender fills the tail. Verified: charts fully rendered 400 ms
   after tab click while "updating…" runs. Two real bugs fixed along the
   way: (a) the historyV purge compared null-vs-server version and PURGED
   the whole cache on every plug-card read (plug payloads carry no
   historyV) — purge now only when BOTH sides versioned; (b) the working
   set (~20 entries) thrashed the 16-slot LRU — raised to 24 and added
   keys+rows compression for timeseries payloads (~60-70% smaller).

## Timeseries perf batch (2026-10-14, user report: span switching slow against PRODUCTION on laptop Chrome)

Production measurements (docker-exec SQL bench): plug_samples had grown to
1.76 M rows (MQTT samples × 12 plugs); the Rest-of-home card's full-range
read cost 3.8 s of event loop per 7d load. And GraphTab's five
"self-contained" charts each fired the IDENTICAL /api/timeseries request
per span switch (~670k rows × 5 at 7d on the small host).

- web/src/fetchDedupe.js (fetchOnce): identical in-flight GETs share one
  promise — GraphTab 24h→7d→24h→7d now makes 3 requests total (was up to
  15). Used by GraphTab's fetchTimeseries and PlugCard's fetchRows
  (incl. the rest card's companion fetch). Coalescing only, not a cache.
- /api/plugs/timeseries bucketing moved INTO SQLite (GROUP BY bt, sn with
  CAST(? AS INTEGER) divisor — the CAST avoids the REAL-division bucket
  drift documented in AGENTS.md): rest card 7d went from seconds to
  ~0.2 s. Emission contract unchanged (dense rows, nulls, rounded means).

## Cache LRU thrash on tab switch (2026-10-15, user: "the data should be there!")

- Root cause of the LAST tab-switch slowness: the working sets of the two
  heavy tabs don't fit in one LRU. Consume's mount writes ~17 entries
  (14 plug cards + rest + tiles); the 24-slot cap then evicted HALF the
  oldest — the just-viewed Graph entries — so every Graph → Consume →
  Graph roundtrip refetched the graphs. My earlier size estimate (16-24)
  was made BEFORE the SWR change cached every span load and before the
  plug-card entries existed.
- Fix: MAX_ENTRIES 24 → 64. With keys+rows compression the whole working
  set is ~2-3 MB, far under the 5 MB quota; 64 also covers 2-3 span
  variants per chart. Verified: graph entries survive the Consume visit,
  charts render 400 ms after switching back.
- Inline audit (subagents failed on OAuth timeout): no other unbounded
  DB reads, no other per-entity N+1 loops, no other duplicate-fetch
  paths, no render-time cache-busting URLs left. Maintenance item noted:
  plug_samples grows ~250k/day (MQTT era) — reads are indexed/SQL now,
  but consider 1-min thinning past 48 h if the host ever struggles.

## /api/timeseries: SQL-bucketed battery + module sources (2026-10-15, user report: Battery-charge-per-module chart still delayed)

The merge's two raw sources were the last big JS-bucketing loops: per
7d request it read 365k module_snapshots rows (609 ms read alone on
production, plus the JS merge) and 160k battery_snapshots rows. Both are
now SQL GROUP BYs with the same CAST(? AS INTEGER) divisor pattern (COALESCE
preserves the old null semantics: battery nulls counted as 0, module
nulls skipped). Production bench: module 609 → 289 ms (2716 rows),
battery → 78 ms (231 rows). Anchor-fill semantics unchanged (anchors
still only fill empty buckets; pre-aggregated buckets count as covered).

## Module charts empty at ≤6h spans (2026-10-15, user report: "6h and I don't see anything anymore")

- Root cause chain: the 60 s module write throttle (2026-10-10) made
  module SOC/temp series sparse at fine spans — at 6h the 27 s buckets
  hold data every ~2nd bucket and connectNulls:false draws nothing. The
  24h default (108 s buckets) masked it; the user hit it on first 6h use
  after the throttle reached production.
- Fix: bridgeModuleSeries() in GraphTab's applyRows — forward-hold null
  buckets ≤150 s (covers the 60 s cadence + jitter; real outages stay
  gaps) for soc__/temp__ series only (outsideTempC's hourly reference
  stays unbridged). Same class as the house-light/plug bridging.
- Verified headless: 6h module charts render all 5 series; the visible
  13:41 SOC dip-to-55% is the exp1/exp2 positional swap at the pack
  install (real data quirk, documented), not a rendering bug.

## Battery visuals: shared capacity scale + symmetric cards (2026-10-15, user request — "I want symmetry")

- Segment heights were PERCENTAGES of each card's own total — a 5 kWh
  pack rendered 117 px in the SB4 card but ~150 px in the SB2 card. Now
  both parents compute pxPerKwh = baseH ÷ maxCapacity and BatteryModules
  sizes segments in absolute px: a BP5000 reads identically everywhere,
  and the cylinder height IS the unit's capacity (SB4 350 px vs SB2 160 px
  — proportionality restored by removing the 0.55 readability floor).
- BatteryTab + SimpleHome: bigger cylinders (260→340 / 230→260 desktop,
  200→240 phone) — "make the batteries a bit bigger so you better can
  see the load".
- Symmetry: .battery-list stretches (equal card heights), header rows
  reserve two lines (wrapped name+SN no longer shifts the hero block).
  Verified headless: cards 496 = 496 px, heads 38.4 = 38.4 px, cylinders
  350/160 px, shared 23.3 px/kWh.

## Simple view: system battery total + red→blue usable-window gradient (2026-10-15, user request)

- New compact system bar above the unit stacks (simple view): big %
  (hue-swept), stored/total kWh, and the 0–100% bar with min/floor/max
  ticks + dimmed reserve — the Strategy tile's language, slimmed down.
  Width 100%/620px max (first render hugged content at 222px).
- Fill gradient changed per user request: red → orange → yellow → green
  → BLUE, mapped over the USABLE window (account min→max SOC = 11→93),
  not 0–100: socHue domains (minPct, maxPct) via a hueDomain prop;
  BatteryTab passes the aggregate's config, SimpleHome the account min
  (NOT the controller-padded effective floor — the first version showed
  "min 14"). fillColor is exported for the system bar's fill + % color.
- Verify footnote for future me: headless Chrome REUSES the default
  profile across runs (view mode/localStorage persist!) — pass a fresh
  --user-data-dir per run or you'll chase ghosts like "card not found"
  while the DOM is actually fine.

## Battery fills: gradient clipped at fill level (2026-10-15, user request — "paint the battery with the gradient up to the level it is filled")

- sweepGradient(minPct, maxPct) builds the red→orange→yellow→green→blue
  linear-gradient over the usable window ONCE per card; each fill applies
  it with background-size scaled by 100/soc + position:bottom, anchoring
  the sweep to the SEGMENT — a half-full module shows red→yellow, a full
  one the whole sweep to blue. Same trick horizontally for the simple
  view's system bar (to right, position left).
- Verified headless (fresh profile per run — headless Chrome reuses the
  default profile otherwise): cylinders + total bar show the sweep.

## Simple view: battery column alignment + borderless total bar (2026-10-15, user report — "discharging vs idle not on the same line")

- Root cause measured headless (/tmp/measure-align.mjs): columns bottom-
  anchor via flex; the 3-module unit's temp chips wrap to TWO lines while
  the 2-module unit fits one, and the extra line's slack landed in the
  other column's slot — status/cover rows off by ~17px. Reserving two
  lines in .batt-temps didn't fully close it at min-height 2.1em
  (~25px vs the real 32px); final fix 2.7em + flex:1 on .batt-seg-slot.
  Verified: status.top/cover.top/temps.top identical across columns.
- Total bar reworked per user: NOT a card anymore (no border/background,
  width 100% max 620px), slim 8px bar (.batt-sys-bar-slim), and a meta
  line: "Usable now (to 14 %) 17.06 kWh" + "covers ≈ 41h 6m at average
  use" from battery.coverAvg. Usable-now floor is the padded effective
  floor (14 %); the min tick stays the raw account min (11 %).
- BatteryModules slot uses minHeight (not height) so wrapped temps don't
  clip.
- Later same day: simple-view cylinders +25 % in both dimensions (user
  request — "25% taller, keep the proportions"): SimpleHome baseH
  340→425 / 260→325, scoped width override .simple-batt-row .batt-seg
  104→130 / 88→110 (Strategy cards untouched). Verified headless: SB4
  (15 kWh after the day's pack install) 435 px, SB2 (6.6 kWh) 197 px —
  exact 6.6/15 ratio on the shared 28.33 px/kWh scale; status tops still
  identical across columns.

## Simple view battery alignment, round 2 (2026-10-15, user phone screenshot — "still not aligned")

- PR #447's fix (reserve 2 temp lines + slot flex:1) worked on desktop but
  NOT on the phone, and the reasoning was wrong anyway: with stretch-
  equalized columns the slack lands wherever a flex:1 child sits — the
  side block (flex:1) absorbed it BELOW the hero, pushing status/cover/
  temps down by the temps-wrap difference (3-module unit's chips wrap to
  more lines on narrow screens; no min-height reserve matches every width).
- Root cause #2 found by headless measurement: .batt-seg renders its
  explicit height as CONTENT box (+6px padding +4px border), so the
  tallest cylinder is baseH+10 tall and overflowed the slot reservation
  by 10px, dropping that column's texts.
- Final design: slotHeightPx = baseH + 10 (SimpleHome); nothing inside
  batt-modules grows (slot/side flex:0 0 auto, modules justify-content:
  flex-end so any slack sits ABOVE the slot); .simple-batt-row
  align-items:flex-start — with equal slot reservations both modules
  blocks are naturally identical height, so top-aligned columns line up
  EVERY shared row; only the last row (temps) may extend lower in the
  taller column, invisible. Verified headless at 390px AND 1400px:
  status/cover/temps tops identical across columns.

## ROI: BOM BP5000 #3 + tracked per-year projections (2026-10-15, user requests)

- roi-bom.json: third BP5000 (the day's solarbank-4 install, 15 kWh unit /
  21.6 kWh system) — €943.95 at bm-distribution.shop, asin BP5000B,
  thumbnail = copy of BP5000.jpg (same product). Total invested €7,689.16.
- Projection row: each year tile (1/3/5/10/15) gains a muted "tracked:
  €X (+€Y)" line = baseline cumulative × performance ratio (the outlook
  curve's scaling). Server: projections[] gains trackedCumulativeSavingsEur
  / trackedProfitEur (null without a ratio). Section retitled from
  "Projection (baseline estimate)" to just "Projection" (en/de/ro).
  "(+€Y)" wrapped in .roi-nowrap so it never splits mid-number on the
  narrow tiles.
- PV curtailment badge: margin-left 0.45rem when inline in .pv-slot-label
  (user screenshot: badge touched the "1%" on the simple view's Total
  card).

## Battery gradient dimmed a second time (2026-10-15, user request — "make the colors not so bright, reduce the brightness with 20%")

- sweepGradient lightness 36% → 29% (the earlier 45→36% step wasn't
  enough); the same −20% applied to the two fillColor surfaces that were
  still at 55%: the charge/discharge energy animation (--energy-color) and
  the simple view's system-total big % — both now 44%.

## Chart tooltips killed by the live push (2026-10-16, user report — "hovering the consume bars, the tooltip closes after 1-2 s")

- Root cause proven by CDP instrumentation (WS-message log vs chart DOM
  mutations): every live push re-rendered SimpleHome, and the Consume
  tile's `barLabel` was an inline arrow → new identity per render →
  ConsumerBars' init effect [bars, plugs, t, labelOf] re-ran → ECharts
  dispose+init on EVERY push → tooltip DOM destroyed. Headless repro:
  tooltip died at 4.1 s, exactly on a WS message; re-init bursts at 0/10/20 s
  in perfect correlation with pushes.
- Same bug class as the 2026-09-29 TodayMiniChart/SimpleCharts memoize fix
  — those two were fixed back then, the period tiles were missed.
- Fix: shared module-level formatters (web/src/dashboard/periodFormats.js)
  — FMT_HOUR_MIN / FMT_WEEKDAY / FMT_DAY_OF_MONTH / FMT_MONTH_NAME +
  PERIOD_FORMAT map. ConsumersPeriodCard's barLabel, SimpleHome's 3
  SourceCards and Dashboard's 4 SourceCards all use the stable constants.
- Audited every echarts.init call site: LiveTab + SimpleCharts (memoized,
  OK), PlugCard (primitive deps, OK), RingFace (init [] + setOption, OK),
  RoiTab/Dashboard (60 s poll renders only, OK), GraphTab (memoized, OK).
- Verified headless after the fix: 3 WS pushes → ZERO re-inits; tooltip
  visible in 50/50 300 ms samples over 15 s.

## Named plug groups — "cooking*" as one consumer (2026-10-16, user request: "add together all the cooking, cooking2, ... into one entry, like house light, everywhere")

- New `server/plug-groups.js`: PLUG_GROUPS (prefix → virtual SN
  `agg-cooking`, display name "cooking"), `applyPlugGroups()` splits raw
  plug states into display list + member map. NO synthetic storage —
  members keep their plug_samples/plug_daily rows and everything sums at
  read time, so the aggregate has full history and rest-of-home math is
  unchanged (same total).
- Touch points: `mergedPlugs()` (members out, aggregate state in —
  external:true + membersUrl), /api/plugs (todayKwh summed), /api/plugs/
  timeseries?sn=agg-cooking (per-bucket sum of members' bucketed watts),
  /api/stats/consumers (keyOf() rolls member SNs into the group for the
  list, period sums and ALL bar builders — hourly means summed per member,
  NOT mean-of-sums), new GET /api/plugs/group/:sn/members (flip face;
  hybrid span kWh: plug_daily beyond the 7-day sample retention, trapezoid
  within). ensurePlugColors registers agg-* at startup.
- Frontend: AggregateBack no longer hardcodes /api/hmip/devices — reads
  `membersUrl` off the plug payload (hmip.js getState() exposes its own
  now). ConsumersPeriodCard needed NO changes (the group is just one row).
- Dev-box caveat: local plug_samples were nearly empty today (yesterday's
  password incident starved the scene poll), so the flip face showed 0 kWh
  while plug_daily had 0.45 — a data artifact, not a bug; production's
  scene-poll/MQTT density makes trapezoid kWh track the cloud figure.
- KNOWN pre-existing issue spotted while mapping (NOT fixed): the
  unfiltered /api/plugs/timeseries (Rest card) sums hmip-* member rows
  AND the hmip-house-light aggregate row → house-light watts are
  subtracted twice from "rest of home". Fix would be excluding hmip member
  SNs from the unfiltered sns set.
- HARDENING (same PR): `PRAGMA busy_timeout = 5000` in db.js — a diagnostic
  second process holding data.db made ensurePlugColors throw SQLITE_BUSY
  inside syncAccountPlugs and crash the whole server. Background writes
  must never be fatal.

## Battery unit flip tiles (2026-10-16, user request — "front: compact battery, one block; back: as now")

- New `CompactBattery` export in BatteryModules.jsx: one unsegmented
  .batt-seg block per unit (unit-level SOC fill with the same
  usable-window sweep), % + stored kWh inside, name above, status one-liner
  below. Used as the flip FRONT of every unit tile in the simple view
  (SimpleHome) and the Strategy tab (BatteryCard) — the back face is the
  previous detailed per-module stack, unchanged. The aggregate system card
  stays unflipped (it already is one block).
- CSS machinery: `.batt-flip` carries the flex chain (flip root → inner →
  faces → card all fill the tile, so the Strategy cards keep equal
  heights); flip-back's built-in chrome is disabled (callers' .card is the
  chrome) and its overflow stays visible or the cylinder nub clips.
  `.batt-seg-compact` sizing rules live at the END of styles.css to win the
  specificity tie against `.simple-batt-row .batt-seg` (the +25 % rule).
- Verified headless: both views flip both tiles; back faces pixel-identical
  structure with aligned status/temps rows; fronts centered compact blocks.

## Battery tile fronts reworked: single-mode BatteryModules (2026-10-16, same-day follow-up — "proportional to capacity, with metrics, animation and everything, but as a block; without the temperatures")

- The CompactBattery component (added hours earlier) was deleted again —
  the front faces now render BatteryModules itself with `single` (one
  block) instead of a separate compact design: capacity-proportional via
  the shared pxPerKwh, same sweep, same charge/discharge animation, hero
  % + kWh-of-total + status + coverage metrics. Simple-view fronts skip
  the temp chips; the Strategy front's legend row hides temps via the new
  `legendTemps` prop (front only — the back keeps them).
- BatteryCard's gauge card is now `gaugeCard(singleBlock)` — front =
  gaugeCard(true), back = gaugeCard(false), literally the same card
  modulo segmentation. Aggregate card unchanged.

## Battery tiles: mobile overlap fix, faded chrome, name on top (2026-10-16, user screenshots)

- OVERLAP on mobile: .flip-inner's implicit grid column was auto-sized =
  the faces' MAX-content — the long coverage line blew the tile past its
  flex column; the two tiles overlapped and overflowed the screen. Fix:
  `grid-template-columns: minmax(0, 1fr)` (faces may shrink below content
  width). This was latent in EVERY FlipTile; the battery tiles' long
  status/cover lines were the first content wide enough to trigger it.
- UNEQUAL TILE HEIGHTS: back to `align-items: stretch` on
  .simple-batt-row — with the flip-card structure the slack now lands
  above the cylinder slot (flex:1 + justify-end inside the face card), so
  equal heights AND aligned text rows. (Measured "misalignment" in flipped
  state was a getBoundingClientRect-under-rotateY(180°) artifact — rects
  mirror around the pivot; the screenshots were always aligned.)
- Tile background faded per request: #1a212866 / border #2a323866 on
  .simple-batt-front/.simple-batt-back.
- Unit NAME moved to the top of the tile (user request): SimpleHome
  renders .batt-tile-name as the face card's first child; BatteryModules'
  in-stack title suppressed via new showName={false} prop.
- ACTIVITY noise dedupe (user report — "expansion detected"/"battery
  changed" fire too often): both now log only on a REAL change against a
  kv-persisted set (battery_unit_set / expansion_packs_<sn>), adopted
  silently on first observation. battery_swapped params changed to
  {from,to} SN lists (i18n en/de/ro updated — {name} dropped).
- NOTE: the Anker REST API timed out repeatedly on the dev box around
  20:20 (all battery syncs aborted; MQTT unaffected) — /api/battery/params
  returned 0 units and the battery section hid itself. Environmental,
  recovered on its own.

## Activity panel: selection + bulk delete; MQTT flap hysteresis (2026-10-16, user request — "select one, all, then remove all or similar")

- Server: `deleteActivity(ids)` / `clearActivity()` in db.js; POST
  /api/activity/delete {ids} + POST /api/activity/clear in index.js.
  Token auth via the /api middleware is enough (log entries carry no
  device-control risk — no PIN, unlike config-drift actions).
- UI (ActivityBell.jsx): checkbox per row + toolbar with a select-all
  checkbox (indeterminate when partial), "Delete (n)" (disabled at 0),
  red "Clear all"; window.confirm before both destructive actions
  (project's existing confirm/alert pattern); selection is pruned when
  entries disappear; refresh() after each delete. i18n en/de/ro.
- MQTT noise hysteresis (same "happens too often" class as the dedupe in
  PR #454): the fresh/stalled watcher now logs "stalled" only after 2 min
  of continuous staleness and "fresh" only after a logged stall. Found
  because a real Anker cloud wobble tonight flooded the log with 144
  stalled/fresh pairs — which incidentally masked the first UI test (the
  panel refilled with new mqtt entries between clicks).

## Battery tiles on narrow phones — the missing piece (2026-10-16, Galaxy S25 user report — "still too wide, they overlap")

- TESTING TRAP: headless Chrome enforces a 500px MINIMUM window width —
  every earlier "390px" test actually rendered at 500 CSS px, so the S25's
  true 360px was never tested. `Emulation.setDeviceMetricsOverride` is the
  only honest narrow viewport (all future mobile checks must use it).
- At real 360px the remaining culprit was `.card { min-width: 180px }`:
  two columns of ~158px each could never fit 2×220px cards. Fix:
  `.batt-flip .flip-face > * { min-width: 0 }` next to the height rule.
- Verified at true 360×800 (deviceScaleFactor 2): row 336px, columns
  158px, zero elements wider than the viewport, both faces render clean.
- NOTE: the user's 20:15 screenshot predates the #454 deploy — production
  lagged main again; the version check via the tunnel 401s without the
  API token, so "please deploy + hard-refresh" is the answer when the
  deployed version is old.

## Battery tiles: cross-tile text alignment (2026-10-16, user phone screenshot — "tiles ok but images and text not aligned")

- Root cause: the status row wrapped DIFFERENTLY per column — the icon and
  "discharging 420 W" were separate flex items, so the longer text pushed
  the icon onto its own line (orphan) and added a line only in one column;
  that shrank the left tile's module area (flex:1), shifting the cylinder
  bottom, hero %, and every following row by ~20px vs the right tile.
- Fix: icon+text wrapped in an atomic .batt-status-line (inline-flex,
  nowrap) in all three status renderers (SimpleHome front/back,
  BatteryTab); on ≤600px the simple-view status zone gets min-height 3.4em
  (2-line main + ETA worst case, content centered) so both columns reserve
  identical height regardless of text length; battery tile cards get
  tighter side padding (0.6rem) on phones.
- Verified with the honest 360px override: name/hero/kWh/status rows all
  aligned across tiles; cylinder bottoms aligned; in-fill labels still
  center per fill (inherent to proportional heights).

## Battery tile fronts: bigger blocks, no title gap (2026-10-16, user screenshot — "either make the batteries bigger (proportionally) or reduce the space between the title and the battery")

- Both, in effect: the front block now hugs the title (slot reservation
  dropped on the front — .simple-batt-front overrides the row's flex:1
  modules rule; a .batt-front-spacer pins status/cover to the card bottom)
  and the front blocks render at their own ~15 % larger scale
  (frontPxPerKwh = (baseH+60)/maxCap — same px/kWh for both units, so
  proportionality holds; faces never show simultaneously, so the front
  needn't match the back's scale).
- Consequence (accepted via the user's either/or): the SMALL unit keeps a
  middle band of air between its hero and the bottom-pinned status —
  unavoidable with capacity-proportional blocks in equal-height tiles.
- Verified at true 360px: blocks top-aligned under the titles, statuses
  bottom-aligned across tiles, heroes caption their own blocks.

## Battery fronts: bottom-aligned blocks (2026-10-17, user request — "align the batteries at the bottom, not at the top")

- The spacer moved ABOVE the block (was between block and status): the
  block + hero + status + cover now bottom-anchor as one group — both
  batteries stand on the same line above their metrics, and the small
  unit's air band sits between its title and its block.

## Battery tiles: the alignment endgame (2026-10-17, user — "still not properly aligned… start the browser in mobile mode")

- TESTING TRAP #2 (worse than the 500px floor): headless window-size lies;
  AND getBoundingClientRect under rotateY(180°) mirrors rect tops — two
  phantom "misalignments" earlier were measurement artifacts. Real mobile
  checks need Emulation.setDeviceMetricsOverride + unrotated faces.
- The real bug chain, finally closed: (1) Chrome's display:contents + flex
  left the spacer inert (13px offset between the tiles' bottom groups) —
  the wrapper divs are GONE, the flip face itself carries the card chrome +
  flex column (.batt-flip .flip-face; gaugeCard split into gaugeCardBody +
  a wrapper for the unflipped aggregate path). (2) .flip-back's base
  height:100% is circular during grid track sizing → the back overflowed
  the tile by the front/back height difference → height:auto + grid
  stretch. (3) The 2026-10-15 "slack above the slot" fix turned poisonous
  once the hero lived INSIDE the growing modules block (justify-end pushed
  the hero down in the shorter column) — nothing grows inside the face
  anymore; temps-wrap variance lands below the last row. (4) slotH now =
  the tallest stack's REAL height (Σ round(kwh·px) + gaps + chrome) instead
  of baseH+10 — the 3-module stack overflowed the reservation by 5px.
  (5) "discharging 386 W" + icon measured 152px vs the 137px two-up card —
  0.75rem status + 0.5rem side padding on ≤600px.
- Verified with true device-metrics override at 360px: EVERY row identical
  across tiles on both faces (seg bottoms, hero, status, temps to the px);
  desktop 1280 strategy front/back unchanged and correct.

## 7d+ graphs wrong for older days — three independent data bugs (2026-10-17, user report — "only the last two days are correct; 10-12 shows less PV than yesterday despite 25.22 vs 16.21 kWh")

Root causes, all proven against production data:
1. **PV one-unit**: the solar_production sync passed `deviceSn:
   latestBattery.sn` — the endpoint then returns only THAT unit's
   production. cloud_pv_history silently held the SECONDARY unit's ~25-35 %
   share (verified live on 2026-10-12: device_sn "" → 24.05 kWh site
   total, SB4 → 17.78, SB2 → 6.30). Fixed: deviceSn "" at both call sites
   (periodic sync + backfill). cloud_pv_history wiped once (kv flag
   pv_site_total_fix_v1) → backfill refetched 31 days of site totals.
2. **SB4 battery trend never synced**: batterySns() = primary SN +
   history-seen SNs — the SB4 wasn't either (circular: it never got into
   cloud_history because it was never synced). batterySns() now includes
   all live units (latestBatteries.keys()).
3. **Discharge-only battery rows**: the battery day-trend's `power`
   channel is discharge-only; the charging curve lives in the response's
   `charge_trend` (negative, verified: −14.90 kWh ≈ charge_total 13.59 on
   10-12). The merge AND dayBattery already treat power as signed — the
   sync just never stored the charge half. Now merged into signed rows
   (discharge + charge per 20-min interval) at both sync sites; battery
   SNs' cloud_history wiped once (kv flag batt_charge_fix_v1, placed AFTER
   the latestBatteries declaration — the first placement died on the const
   TDZ and the flag never latched).
- getHistoryVersion now folds in both new flags → browser chart caches
  invalidate (historyV contract).
- COST NOTE: the battery wipe dropped pre-30-day battery cloud history
  (Sept 7–16 discharge curves) — outside BACKFILL_DAYS reach, not
  recoverable via the standard backfill. pv_daily/grid_daily long-term
  totals are unaffected; the ROI anchor (2026-10-11) is unaffected.
- Verified on dev after full re-backfill: series PV integrals ≈ pv_daily
  for every day (10-12: 22.44 vs 24.22 — the residual ~8 % is the
  still-open-interval/edge skips), battery discharge now includes the SB4,
  and charge rows are signed (charge visible for older days).
- SIDE DISCOVERY (not chased): APCN900E26200204 held byte-identical
  duplicates of SB2's rows — dayBattery summed both, double-counting
  discharge on days where both existed. The wipe removed it; watch for
  recurrence (its origin is unclear — possibly the dock's SN shadowing
  SB2's data).

## Azure Blob backup + PIN-gated restore (2026-10-17, user request)

- `server/backup.js`: daily 03:17 local snapshot — `VACUUM INTO` (WAL-safe,
  read-only handle) → gzip (~240 MB → ~58 MB) → PUT BlockBlob with the SAS
  URL from `AZURE_BACKUP_URL` (.env, full container URL incl. token —
  SECRET, never logged/committed). GFS retention prune after each upload
  (user's exact tiers): 7 daily · 4 weekly · 12 monthly · 1 per year —
  `retentionTiers()` (per-blob tier for the UI) + `retentionKeep()` (the
  prune's keep-set).
- Endpoints: GET /api/backup/status (list + tiers + last-run kv), POST
  /api/backup/now (token), POST /api/backup/restore (PIN-gated, same
  STRATEGY_PIN as the strategy gate).
- Restore: download → gunzip → SQLite-magic + page_count validation →
  staged swap over DB_PATH (old file kept as data.db.pre-restore) →
  **delete data.db-wal/-shm** (the first restore test booted into
  "database disk image is malformed": the OLD running server's WAL was
  applied to the restored snapshot) → exit(0) after the response; Docker's
  restart policy boots the restored DB.
- UI: Strategy tab's BackupCard — last-run line, "Back up now", blob list
  with tier badges, restore with confirm → PIN prompt → alert + 20 s
  auto-reload. i18n en/de/ro.
- .gitignore now covers `server/data.db.*` (the pre-restore safety copy
  must never be committed either).
- Verified end-to-end locally against the copied production DB: upload
  (58.3 MB blob), status+tier, PIN restore, exit, healthy boot on the
  restored file.

## Appliance consumers on the second meter (2026-10-18, user request — "h-solar-meter-multi-1 with 3 appliances on different phases; add microwave + heating")

- `server/meter-consumers.js`: second MeterPoller (transient, 5 s) reads
  per-phase active power over Modbus TCP (192.168.1.16 = METER_MULTI_IP).
  Mapping (user's assignment): L1 → `meter-multi-microwave`,
  L2+L3 → `meter-multi-heating`. Values clamped at ≥ 0 (export ≠ load).
- Rides the existing plug machinery: plug_samples (7 d, curves + Rest math)
  and plug_daily (trapezoid + gap clamp, today running + yesterday final on
  rollover, 60 s cadence). mergedPlugs() appends getStates() — plain
  consumer cards (tag "Meter", typeTag "Phases"), NOT aggregate flips.
- .env: METER_MULTI_IP documented in .env.example; set on dev + production.
- Verified live on the real meter: microwave 0 W (idle), heating 18 W,
  samples + /api/plugs/timeseries?sn=… curve, /api/stats/consumers rows
  with color slots.

## Heating flip face + aggregate SOC alternation (2026-10-18, user requests)

- Heating (L2+L3 composite) is now an AGGREGATE card (external: true,
  typeTag "Aggregate", membersUrl /api/meter-multi/members): flip it to see
  L2 "underfloor heating" and L3 "district heating" with live watts +
  span kWh (trapezoid from their per-phase plug_samples). Per-phase rows
  are stored but carry no card of their own.
- Rest-of-home double-count closed: unfiltered /api/plugs/timeseries now
  skips member rows (hmip-* and meter-multi-l*) from the sns set, so the
  Rest card no longer subtracts a composite AND its members. This also
  fixes the pre-existing house-light double-subtraction noted 2026-10-16.
- Aggregate SOC alternation root cause: the aggregate entry in
  /api/battery/params kept the primary unit's SN — SimpleHome's WS
  mergeUnit matched it by SN and overwrote the aggregate SOC with a
  member's value whenever that unit's MQTT push arrived (and the primary
  unit alternates). The aggregate entry now carries sn: "aggregate" —
  synthetic, so no member can clobber it. SOC itself stays sourced from
  Anker's site-level total_battery_power (unchanged).

## PVGIS expected-production curve (2026-10-18, user request)

- `server/pv-forecast.js` downloads PVGIS v5.3 seriescalc (2005–2023,
  configured 6.0 kWp / tilt / aspect, crystSi2025), caches the raw response
  per location+array config, converts UTC to Europe/Berlin with Intl, and
  averages each hour for the SAME local month/day. `/api/pv/forecast` returns
  24 hourly watts plus the deterministic daily kWh total; no LLM arithmetic.
- DayBrief and Welcome use that total (forecastVersion=1 forces a one-time
  refresh of legacy cached briefings). Welcome shows the expected daily total.
- Simple + advanced Power Production charts overlay a dashed, interpolated
  PVGIS line. The production-only expected face/button shows the hourly curve
  from local 00:00 to 24:00; ordinary spans restore the actual chart.
- Verified with the live PVGIS service (15.24 kWh for 2026-10-18), API and
  interpolation checks, Vite build, and headless Chrome in simple + advanced
  views (expected face, restore, Welcome note, zero browser exceptions).

## Weather-based PV forecast replaces the historical mean (2026-10-18, user clarification)

- The user intended a forecast for TODAY, not a climatological average.
  `server/pv-forecast.js` now uses Open-Meteo `global_tilted_irradiance`
  with the configured tilt/azimuth, 6.0 kWp and 14% system loss: hourly W =
  GTI × kWp × 0.86; hourly energy sums to the full-day kWh. No LLM arithmetic.
- Weather responses cache for 15 min per location+array geometry, with
  last-good fallback. The API shape and 00:00–24:00 chart contract stay intact;
  labels/internal fields now say weather forecast instead of PVGIS expected.
- Welcome's AI/fallback context receives the same weather forecast as DayBrief;
  forecastVersion=2 invalidates the historical-mean cached briefings.
- Verified by a red/green deterministic conversion check, live API (5.54 kWh
  for 2026-10-18 vs the historical 15.24), matching DayBrief/Welcome values,
  Vite build, and headless simple/advanced chart flows with zero exceptions.

## Actual production on the expected tile face (2026-10-20, user request)

- Simple view → Trends → Power Production → expected now loads today's
  timeseries from local midnight through now and draws actual PV production
  together with the dashed weather forecast through 24:00.
- Verified red/green in headless Chrome: the expected face previously made no
  new timeseries request; after the change it loads today-to-now and the canvas
  contains both green actual-production and blue forecast pixels.

## Consume cache-first entry (2026-10-21, user report — still waits on page entry)

- The cache existed, but two UNCACHED gates blocked it: the simple view's
  Consume summary probe and the advanced tab's /api/plugs list rendered nothing
  until their requests finished; only child tiles/charts used historyCache.
- `usePolledResource` cacheTtlMs is now true stale-while-revalidate: a stale
  entry renders immediately and fresh data replaces it; fresh entries skip the
  request. The Consume summary and /api/plugs both opt in.
- Current ConsumersPeriodCard periods also render any cached payload before
  the refresh fetch, while immutable periods still use forever cache.
- Verified in headless Chrome with API requests delayed 1.5 s: simple Consume
  and advanced Consume both render instantly from cache; cacheEntries=21.

## Estimated consumers via category config (2026-10-21, user request)

- `server/estimated-consumers.js` parses ESTIMATED_CONSUMERS_JSON entries
  `{name,count,averageWatts,category,since?}` (watts PER DEVICE). Same-category
  entries collapse into one synthetic aggregate. Defaults: FritzPoE 5×10 W +
  Netgear Orbi 2×20 W = routers 90 W; .env.example documents the one-line JSON
  override. Optional since clamps the estimate; omitted applies historically.
- The aggregate rides the existing consumer paths: /api/plugs card (Estimate,
  90 W), constant /api/plugs/timeseries values, members flip endpoint
  (FritzPoE 50 W, Netgear Orbi 40 W), and /api/stats/consumers period/bars.
  Rest-of-home subtracts the estimate instead of hiding it there.
- Verified red/green parser/energy arithmetic, live API day/week/month/year
  totals, chart and member endpoints, and headless browser card + flipped
  member list with zero browser exceptions.

## Rest-of-home header and Rest audit (2026-10-21, user requests)

- Advanced Consume's Rest card no longer hardcodes both header values null:
  live watts come from the latest value of the SAME derived Rest series the
  chart draws; today's kWh comes from /api/stats/consumers?type=day&offset=0
  (the SAME period identity used by the Consume totals, with browser SWR cache).
- Rest-of-home audit: live /api/plugs/timeseries includes est-routers (90 W)
  in the subtraction set and excludes hmip-*/meter-multi-l*/estimated member
  keys (no double-count). Period identity verified exactly: home 6.52 kWh −
  consumers 5.85 kWh = rest 0.67 kWh; routers contributed 1.73 kWh.
- Production DB cleanup (explicit user request): removed control plug
  AYTQNA0G22410842 — 570 plug_samples, 2 plug_daily rows, and its color slot;
  checkpointed backup /data/data.db.backup-control-20261021171010. The plug
  remains connected in Anker, so it will collect new rows unless removed there
  or ignored in config later.

## Provider's official meter + Gen 2 accuracy check (2026-10-21, user request)

- BitShake/Tasmota endpoint: PROVIDER_METER_URL points at
  /cm?cmnd=Status%208. server/provider-meter.js polls every 10 s and stores
  provider_meter_samples (7 d): import/export kWh, reported Power, derived
  power, source, meter number. Independent of consumers/Rest by design.
- Until the E220's PIN-locked extended dataset reports nonzero Power, watts
  derive from the monotonic ImportActive delta over ~60 s (1 Wh resolution;
  0 W while the official import counter is flat). Any nonzero reported Power
  (including export-sign) wins and is marked "meter".
- /api/provider-meter, /timeseries, /accuracy. Accuracy compares matching
  provider counter deltas with the CANONICAL Gen 2 snapshot trapezoid moved
  to server/energy-grid.js (welcome-ai shares it): 1h/24h/tracked windows,
  deviation kWh + %.
- UI: advanced Consume gets a separate Provider meter card (odometer, source,
  tracked/today kWh, power chart) + Meter check card; simple view gets a
  compact Provider meter summary. PROVIDER_METER_URL documented in
  .env.example; no Rest-of-home subtraction.
- Verified red/green parse/derive/accuracy math, live BitShake (9655.000 kWh,
  derived 0 W while import is flat), browser simple+advanced cards, and Vite
  build.

## Provider meter card layout (2026-10-21, user feedback — simple tile too tight, advanced meter value hard to find)

- Simple view: ProviderMeterSimple now has a dedicated spacious card — large
  odometer reading plus three metric boxes (power+source, tracked energy,
  accuracy) instead of compact plug rows; phone stacks them.
- Advanced Consume: the Provider chart card now shows a dedicated prominent
  meter-reading block above its span buttons/chart (9655.000 kWh + source),
  not only a small subtitle.

## Consume colors + estimated-router start date (2026-10-21, user report)

- Consumers list face sorted by kWh before assigning fallback colors, so the
  list could disagree with ring/bars. consumerListRows() now maps colors in
  the original ring/bar order first, then sorts rows.
- Routers were estimated for the WHOLE year (634.67 kWh) because the default
  config had no since and year home history is incomplete (rest collapsed to
  0). Defaults and production ESTIMATED_CONSUMERS_JSON now start both entries
  at 2026-10-21; year routers drop to 1.88 kWh (0.7%) and rest recovers.
- Production backup: .env.backup-estimated-since-20261021-205536; container
  recreated and verified 90 W with since on both members.

## Accuracy baseline from the first counter change (2026-10-21, user request)

- Provider/Gen 2 accuracy no longer starts at the poller's first sample. It
  waits for the first ImportActive increment and anchors at that CHANGED
  reading (9656 kWh) — anchoring before the jump would falsely inject 1 kWh
  and show −100%. Until then APIs/UI report waiting-official-change.
- Advanced Provider meter: while Power is derived/unavailable the card keeps
  the prominent odometer but hides the meaningless chart, span buttons and
  provider-timeseries fetches; it switches to the full chart card when the
  E220 reports nonzero Power (PIN-locked extended dataset).

## Watch consumersToday (2026-10-21, leftover WIP port)

- The old wip/watch-consumers-today branch read raw plug_daily rows, which
  would have missed estimated routers, HmIP, meter aggregates and named
  groups. /api/watch/status now reuses /api/stats/consumers?type=day via the
  existing internal loopback, exposing optional consumersToday [{name,kwh}]
  and consumersRestToday exactly equal to the web Consume breakdown.
- Verified against the live stats endpoint: 18 consumers, rest 0.3 kWh;
  Garmin's flat optional-field contract remains backward compatible.

## Dependency maintenance batch (2026-10-21, user request — fix all Dependabot issues)

- Merged all five open Dependabot PRs: concurrently 10.0.6, react 19.3.1,
  react-dom 19.3.1, mqtt 5.16.1, dotenv 18.0.8. react-dom and dotenv needed
  Dependabot rebases after their paired PRs landed; every final CI run passed.
- npm run setup + full Vite build pass with 0 vulnerabilities. Open PRs and
  unmerged branches are now empty; local has only main.

## Safety-first frontend cleanup (2026-10-21, deep review PR 1)

- Generic controls/helpers extracted without behavior changes: chart color
  constants, SpanButtons+shared spans, PeriodNavTitle, usePeriodSwipe,
  forwardHoldBridge and mergeRowsByT. Graph/Consume/Dashboard/Live/ROI use
  the shared controls; duplicated ECharts theme literals removed.
- usePolledResource's dead envelope:false branch removed after grep showed
  no callers. 14 verified-unused i18n keys removed from all languages;
  translation parity remains 470 keys. Stale allowScripts.esbuild entry
  removed (no esbuild package remains in the lockfile).
- Verified with helper dry-run assertions, i18n parity script, Vite build,
  headless simple/advanced Consume, Graph expected-face, and Dashboard
  period-controls browser checks (zero browser exceptions).

## Safety-first server cleanup (2026-10-21, deep review PR 2)

- Extracted parseSpan for the seven from/to route preambles and
  respondMembers for the four aggregate flip-face routes; specialized member
  lookups/kWh functions remain at the call sites. stats.js now has one
  monthRowsFor helper and reuses hourlyKwhFromRows for consumer day bars.
- localDate is canonical in welcome-sources.js and imported by index/stats/roi
  (no behavior change; avoids four copies). Removed unused
  METER_MULTI_MEMBERS and dead BATTERY_IP env example.
- Verified by parseSpan dry-run, node --check on all touched server files,
  and fixed-window API fixtures for consumers day/month plus all four member
  endpoints (unchanged after restart; cooking2 reappeared after account sync,
  proving the initial diff was timing, not a refactor regression).

## Healthcheck + current docs (2026-10-21, deep review PR 3)

- docker-compose healthcheck now calls /api/health with
  Authorization: Bearer $$API_TOKEN instead of unauthenticated /api/live —
  real API check without weakening token auth (fail-open still applies when
  no token is configured). docker compose config validates.
- README intro/tab tour refreshed for the dock-era system (Power Dock, SB4,
  SB2, 12×500 W PV, smart plugs, Consume/provider meter). AGENTS.md current
  state moved to 2026-10-21/v1.5.311, Node 22+, completed watch WIP removed,
  and the stale esbuild allow-scripts note generalized.

## Stats overview hotfix (2026-10-22, final cleanup audit catch)

- Final Dashboard browser verification caught a PR 2 regression: one
  year-overview reducer still called the removed monthKwh alias, returning
  HTTP 500 from /api/stats/overview. Replaced it with monthRowsFor and
  verified /api/stats/overview ok:true plus Dashboard cards render again.
  v1.5.310 was therefore never tagged; release proceeds as v1.5.311.

## Rest-of-home pulse aliasing fix (2026-10-22, user report)

- User ran the coffee machine and saw its ~1.4 kW spike duplicated in the
  "Rest of home" consumer chart with nothing else running. Production data
  (5 s buckets, 06:43-06:46 CEST) showed home and the coffee plug reading
  OUT OF PHASE: the machine's thermoblock duty-cycles at ~6 s (1.4 kW on /
  ~0 off), the plug reports only every ~3 s via MQTT (arrival-time ts), so a
  5 s plug bucket holds 1-2 samples and aliases the pulse phase, while the
  meter's 1 s samples make its bucket a true mean. home − Σplugs then
  compared out-of-phase values (live: home 1299 W with plug bucket 0 W →
  phantom 824 W Rest; max Rest 824 W during the session vs ~110 W baseline).
- Fix: web/src/graph/restOfHome.js — restOfHomeSeries() smooths BOTH home
  and the plug sum with the same centered moving average (±~17 s window)
  before subtracting, only for buckets ≤30 s (larger buckets already hold
  ≥10 plug samples = true means). PlugsTab's Rest card uses it; per-plug
  charts stay unsmoothed. Dry-run on the captured production window: Rest
  max 824→168 W, oscillation band 0-824→80-170 W; daily kWh math is energy-
  based and untouched.

## Provider Meter tile absorbs Meter check (2026-10-22, user request)

- Consume tab (advanced): the standalone Meter check tile is gone; the
  Provider Meter tile moved to LAST position and is flippable — front keeps
  reading/power/today, back shows the check rows (deviation prominent,
  official / gen2 kWh muted in brackets). PlugCard gained a flipBack prop
  (same FlipTile wrapper as aggregates, click-stop on the chart included).
- accuracyWindows() is now CHANGE-ANCHORED instead of clock-anchored. The
  official meter reports whole kWh only, so every counter increment is an
  exactly-known 1 kWh reference: windows are "lastChange" (previous →
  latest increment), "24h" (last change ≤ now−24h → latest change, ≈24 h),
  "tracked" (first sample → latest change). Clock windows chopped
  fractional kWh at both ends and showed meaningless deviations
  ("4.000 vs 4.573 kWh"). The simple view keeps working — it already looks
  up the "24h" key.
- Verified by dry-run against the live DB (lastChange span 2.9 h official
  1 kWh; gen2 0 locally only because the meter is production-connected) and
  /api/provider-meter/accuracy over HTTP after restart.

## Meter-check window START anchor fix (2026-10-22, user catch)

- The 24h/tracked windows still showed −0.918 kWh after the first fix:
  they ended at the last official change but STARTED at the first sample,
  crediting a whole official kWh whose energy was mostly consumed BEFORE
  the window opened (the official counter had crossed that kWh boundary
  earlier; gen2 rightly measured only the tail). Verified per-block on
  production: every complete change→change kWh block matches gen2 within
  ±0.001 kWh. Both windows now anchor change→change on BOTH ends (24h
  fallback = first observed CHANGE, never the first sample; tracked =
  first change → latest change). Result on production data: 4.000 vs
  3.999 kWh → −0.001.

## Battery grid charging as a consumer (2026-10-22, user request)

- The SB4 periodically pulls from the grid; that energy used to land in
  "rest of home". New synthetic consumer "Battery grid charge"
  (BATT_GRID_SN): watts = max(0, charge − min(pv, charge)) per aggregate
  battery snapshot — the existing deriveBatteryFlow gridChargeW
  definition. Wired like the est-* consumers: live entry in mergedPlugs
  (tile with chart), bucketed series from battery_snapshots in
  /api/plugs/timeseries (sn-filtered AND merged into the unfiltered
  response so Rest subtracts it), today's kWh via battGridChargeKwh
  (trapezoid, 15-min gap clamp), hourly day bars in stats.js (mean watts
  per hour = Wh), and a 60 s rollup of today+yesterday into plug_daily
  (battery_snapshots has only 48 h retention; plug_daily is forever) so
  week/month/year bars and every consumers surface get full history.
- Verified locally: /api/plugs entry watts 40 (live trickle), timeseries
  121/121 buckets, unfiltered column present for Rest, day bars 8h=0.04
  kWh, week bar yesterday 0.06 kWh.

## native_mode activity logged once per CHANGE (2026-10-22, user report)

- "Native self-consumption active" appeared on every process start:
  nativeMode was a memory-only flag (constructor false), so each
  deploy/restart re-discovered mode_type=1 and re-logged. It now persists
  in .power-plan-state.json (saved on both transitions, restored in the
  constructor) — the entry means a CHANGE, not a rediscovery. Simulated:
  first process logs on:true once; restarted process with the device still
  native logs nothing; leaving native logs on:false once; restart while
  off logs nothing.

## Visitor IPs on hover (2026-10-22, user request)

- visitors.js now tracks each active visitor's last-seen IP (REST touch
  and WS upgrade both supply it; broadcast keep-alive touches preserve
  it). /api/visitors/active returns {count, ips} — unique, sorted,
  ::ffff:-normalized; the endpoint stays behind the shared token like all
  /api routes. The header count's native tooltip lists them, one per
  line. activeVisitorCount/visitorKeyFromUpgradeRequest folded into
  activeVisitors/visitorInfoFromUpgradeRequest.

## "Running now" big-consumer report (2026-10-22, user request)

- Simple view, tail of the first (day-briefing) section: one AI-written
  sentence naming the big appliances currently running + live-watt chips.
  New server/big-consumers.js: BigConsumerTracker samples mergedPlugs()
  every 10 s; start at ≥100 W, end only after <30 W for a continuous
  20-min grace (washer/dishwasher start-pause-restart cycles must not
  read as ended — user: "don't see them as ending because they had 15 min
  low consume"); 30–100 W is a hysteresis band. Consumer list from
  BIG_CONSUMERS env (default waschmaschine/trockner/spüler/cooking/…),
  matched case-insensitive substring — "cooking" covers the aggregate.
- AI (same OpenAI-compatible config as the briefing) is called ONLY on
  start/end transitions, min 60 s apart (bursts collapse into one delayed
  regeneration); end-with-nothing-running clears the line without a call.
  Template fallback when the AI fails. Served via /api/big-consumers; the
  sentence is cached between transitions, live watts refresh per read.
  Dry-run verified: 10-min pause keeps the session, 21-min pause ends it,
  60 W band never triggers, one event per real transition.

## Visitor real IPs + big-consumer AI 400 (2026-10-22, post-deploy review)

- /api/visitors/active returned 127.0.0.1/::1/172.19.0.1 for tunneled
  users: production is behind the Cloudflare tunnel (BIND_IP=127.0.0.1)
  and docker NAT, so the socket address is the same for everyone. The
  real client IP now comes from CF-Connecting-IP (then X-Real-IP, then
  socket) in both the REST touch and the WS upgrade.
- The running-now AI call 400'd on production: the body sent
  max_tokens/temperature, which the configured reasoning model
  (gpt-5.6-luna) rejects. Now mirrors welcome-ai.js's verified body
  (reasoning_effort: "low", no sampling params). Reporter also tolerates
  a missing ai config object.

## floorPct strategy-aware (2026-10-22, user request)

- /api/flow's battery.floorPct (the "Usable now (to X%)" floor, Live-tab
  ETA, watch endpoint) added DISCHARGE_TOLERANCE_PCT unconditionally — but
  in native self-consumption (house_priority + auto) and anker_app mode
  the controller never writes presets and nothing enforces the margin,
  so "usable now" was understated by 3% × capacity. The tolerance now
  applies only where the controller actually writes (battery_priority or
  manual trigger); native/anker_app show the bare account cutoff (11%).

## Running-now sentence drops the numbers (2026-10-22, user request)

- The AI sentence repeated wattages ("The dryer is currently running at
  524 W") although the live chips right beside it already show them — and
  the cached sentence's numbers go stale between transitions. Prompt now
  forbids numbers/watts/durations outright; the template fallback lists
  names only. The chips keep carrying the live values.

## Devices tab — appliance usage timeline (2026-10-23, user request)

- New advanced-view tab (nav: Devices/Geräte/Aparate) with the usage
  history of the big consumers as a Gantt (prototype choice "B1"): day
  strips × device rows, start–end times at the bar edges, kWh inside wide
  bars (side caption for narrow ones), full values (period · avg W ·
  peak W · kWh) in the hover tooltip, 3d/7d spans, colors matched to the
  Consume tiles via the shared colorIdx.
- Server: extractSessions() in big-consumers.js replays plug_samples
  through the same pause-tolerant state machine as Running-now (start ≥
  100 W, end after < 30 W for 20 min), integrating kWh by trapezoid
  (15-min gap clamp) and tracking peak W; /api/big-consumers/sessions
  serves it (7-day plug_samples retention is the reach). Patterns group
  members like the live tracker (cooking = cooking + cooking2). Bare
  {ts,watts} rows from getPlugSamplesForSn get tagged with their member
  sn for correct multi-member summing.
- Verified against the production DB in-container: washer 3.3 h cycle
  (incl. phase pauses) = ONE session 446 W avg / 2314 W peak / 1.48 kWh;
  dishwasher, dryer, two cooking sessions equally plausible.

## Devices tab mobile layout (2026-10-23, user request)

- Phones (≤640 px) render the vertical timeline (prototype pick "M2")
  instead of the Gantt: time flows down a center line, hour ticks left,
  sessions as blocks with a 3-line label (name / times·duration·kWh /
  avg·peak). Labels alternate left/right lanes with collision avoidance —
  if the preferred lane is occupied the other is tried, else the label
  slides below the previous one; verified with 5 mutually overlapping
  sessions (washer + dryer + 2× dishwasher + cooking): no text collisions.
  Empty days still render (continuity), with a short "nothing ran" note.
  Desktop unchanged (B1 Gantt).

## Devices tab: one centered timeline on all screens (2026-10-23, user request)

- The M2 vertical timeline now renders on desktop too (the B1 Gantt and
  its Bar component are gone). The line is exactly CENTERED with symmetric
  left/right label lanes; hour labels sit ON the line behind a
  card-colored punch-through rect, so lane text can never overlap an hour
  label (previously left-lane long labels could reach the hour column).
  Lane collision algorithm unchanged (verified collision-free with 5
  overlapping sessions).

## Persistent Provider/Gen 2 tracking (2026-11-02, user report)

- Production diagnosis: container recreation did NOT erase
  provider_meter_samples (60k+ rows and the original baseline survived in
  the named volume). The -100% tracked comparison came from recomputing
  old spans after Gen 2 snapshots (48 h) had been pruned; provider samples
  themselves have 7-day retention.
- provider_meter_tracking now preserves the original odometer baseline
  forever. provider_meter_accuracy_checkpoints permanently accumulates
  each official change-to-change provider/Gen 2 result, so tracked accuracy
  survives restarts and raw-sample pruning without retaining high-frequency
  history. Migration anchors only where Gen 2 samples exist; already-lost
  history stays unavailable instead of persisting a false 0 kWh / -100%.
- ProviderMeterSimple now selects ONLY the tracked accuracy row, never the
  24 h row or an arbitrary available fallback.
- Verified red/green with separate Node processes on a temporary SQLite DB:
  baseline + tracked values survive restart/pruning, repeated sync is
  idempotent, and the next counter change continues from the checkpoint.
  Headless Chrome with distinct 24 h/tracked fixtures confirmed the simple
  view renders only tracked. Vite build and node --check pass.

## Strategy PIN for both Azure backup actions (2026-11-02, user request)

- /api/backup/now previously ran with token auth alone; restore compared
  STRATEGY_PIN but bypassed the Strategy lockout. Both endpoints now call
  the shared pinGate: 3 wrong attempts blacklist the client IP, responses
  report attemptsLeft, and a correct PIN resets the counter. The scheduled
  daily backup is unchanged.
- BackupCard's backup-now and restore buttons share one session-cached PIN
  helper (strategyPin), including wrong-PIN attempts-left and locked
  messages. Restore keeps its destructive-action confirmation.
- Verified against isolated runtime routes: missing/wrong/correct PIN,
  counter reset, and lockout on both endpoints. Headless Chrome confirmed
  both buttons send the PIN and restore still sends its backup name. Vite
  build and node --check pass.

## Simple Trends: combined battery capacity over time (2026-11-02, user design choice)

- After browser mockups, the user chose ONE combined stored-energy series —
  no per-battery lines or stacks — in the existing Simple Trends flip-tile
  style. The capacity tile cycles 12h → 24h → 7d → 30d (other tiles keep
  their existing 6h default and spans).
- server/battery-capacity.js converts the existing 93-day module_snapshots
  SOC rows to kWh using base-pack capacity for MQTT-mapped units, whole-unit
  capacity for REST-only units, and expansion-pack capacity for packs;
  unknown/legacy module keys are skipped. /api/timeseries emits their sum as
  battStoredKwh per bucket, so all four spans work without a new
  high-frequency table or the 48 h battery_snapshots limit.
- SimpleCharts adds the kWh area chart with kWh tooltip/axis formatting and
  translated Battery capacity titles in en/de/ro. .superpowers/ is ignored
  for local browser-design artifacts.
- Verified capacity conversion fixtures (including REST-only semantics), Vite
  build/server syntax, and a real-timing headless-Chrome CDP run that clicked
  the tile through 12h/24h/7d/30d and checked every requested view window.

## Battery capacity: percentage + full scale + SOC limits (2026-11-02, user request)

- The combined-capacity tooltip now shows kWh AND percentage of total system
  capacity (e.g. 10.10 kWh · 61%). Its y-axis is ALWAYS the full 0…system
  capacity scale (currently 0…16.6 kWh), not the power charts' tight bounds.
- /api/battery/params supplies total capacity plus the account's discharge
  floor / charge ceiling. SimpleCharts converts those SOC percentages to kWh
  and draws dotted red/blue limit lines with the existing translated labels.
- web/src/simple/batteryCapacity.js holds the formatting/axis/limit helpers;
  other Trends tiles keep their existing units and tight-axis behavior.
- Verified helper fixtures (10.10 kWh · 61%, 0…16.6 axis, 11% = 1.83 kWh),
  a real-browser tooltip assertion, and a full-page screenshot showing both
  dotted lines and the full axis. Vite build and git diff --check pass.

## Capacity scale mismatch fix + hourly buckets (2026-11-02, user report)

- Production evidence: aggregate SOC stayed 48% while the new chart showed
  39% then ~49%. Stored kWh used the physical MQTT expansion list, but the
  tooltip/axis used the cloud expansionPacks-derived aggregate capacity;
  those counts can disagree. 10.5 kWh / ~26.6 = 39%, while the same module
  data on the physical 21.6 kWh scale is ~49%.
- systemModuleCapacityKwh() now derives scale capacity from the SAME module
  map as storedKwhByBucket. /api/timeseries returns it as batteryCapacityKwh;
  SimpleCharts uses it for percentage, full-scale axis, and SOC-limit lines,
  overriding the params aggregate (which remains the limits/fallback source).
- Capacity requests now force bucket=3600000: hourly averages, never finer,
  for all 12h/24h/7d/30d spans. Other Trends tiles keep their resolution.
- Verified a deliberate params=26.6 / timeseries=21.6 mismatch: browser
  tooltip reads 10.50 kWh · 49% (never 39%), request carries bucket=3600000,
  and an isolated API smoke confirms bucketMs=3600000 and capacity metadata.

## Capacity: missing-module carry-forward + hourly bars (2026-11-02, user report)

- Root cause of the remaining 18:00→19:00 jump: storedKwhByBucket summed only
  modules PRESENT in each hourly bucket. SB4 main had no rows at 18:00, so its
  5 kWh capacity vanished (8.31 kWh / 38%); at 19:00 its ~52% SOC returned and
  added ~2.6 kWh (10.6 / 49%). Advanced per-module charts only gap that
  module's line, so they never had this aggregate jump.
- storedKwhByBucket now carries each known module's last SOC into missing
  buckets. getLatestModuleSocBefore seeds every known module before the window
  (indexed per-module lookup), then hourly rows update it. Replaying the actual
  production buckets now decreases 11.21 → 10.60 kWh instead of jumping.
- Capacity visualization is hourly BARS (not a line/area), with 24h → 7d → 30d
  spans only; 12h removed. Full scale, percentages, and dotted SOC limits stay.
- Verified red/green carry-forward fixtures, history-seed lookup, production
  bucket replay, real-browser span cycle and hourly request params, and a
  full-page screenshot showing the bars. Vite build/server syntax pass.

## Softer capacity-bar color (2026-11-02, user request)

- Hourly capacity bars now use the same translucent purple as the Battery
  chart's area fill (#c084fc44) instead of solid #c084fc. Scale, tooltips,
  hourly buckets, spans, and SOC-limit lines are unchanged.
- Verified the softer rendering with a full-page headless-Chrome screenshot
  and a clean Vite build.

## Duplicate dock battery energy in historical Totals (2026-11-03, user report)

- Simple Totals said 12.53 kWh for 2026-11-02 while Consume said 7.35. All
  seven checked past days showed the same systematic gap. Initial suspicion
  that Anker home_usage alone underreported was disproved: both battery SNs
  return the SAME site-total day series (73/73 identical 20-min rows), and
  dayBattery summed 4.96 + 4.96 = 9.92 kWh. Plug cloud daily kWh matched
  local sample integration within 0.01, ruling out plug timing/inflation.
- energy-day.js's batteryCloudDayPower drops only EXACT full-day duplicate
  series; genuinely different unit series still sum. batteryCloudPowerRange
  applies it to the main timeseries. Stats day bars, current-day profile and
  gap backfill use it too; dayBattery automatically fixes ROI and all Totals.
- Corrected seven-day Totals now closely match Consume (2026-11-02: 7.57 vs
  7.35 kWh; other differences -0.09…+0.50). Rest is ~1.53 kWh, close to the
  existing 1.31, not the 6.49 that using the double-counted total would cause.
- NO database recalculation was needed: raw cloud rows stay untouched and no
  persisted table stores battery-discharge totals. All historical responses
  are recomputed at read time. Verified exact-duplicate and independent-unit
  fixtures, production seven-day comparisons, Vite build and server syntax.

## PV forecast day rollover without browser reload (2026-11-07, user report)

- Simple Power Production fetched /api/pv/forecast only on mount; Advanced →
  Graph → Power Production likewise cached its first expectedRows forever.
  Both now refresh the forecast every 60 s, so the blue dashed line reaches
  the new local day without a reload and also picks up intraday revisions.
- The advanced loader's force path bypasses only its rows memoization;
  fetchOnce still deduplicates concurrent requests. The simple loader skips a
  poll while its previous request is pending. Failed refreshes retain the last
  good forecast and both implementations clear their timers.
- Verified with the real React/ECharts components in headless Chrome, mocked
  current-day responses and manually advanced timers: red before, green after
  for both views, including last-good retention, unmount cleanup, deferred
  request overlap prevention, and advanced expected-face zoom rollover.

## Simple Trends 3d + full capacity history (2026-11-07, user request)

- All three power tiles add 3d between 24h and 7d. Battery capacity keeps 24h
  as its shortest face and rotates 24h → 3d → 7d → 30d → full; the full label
  is localized like the other span labels.
- /api/timeseries?capacity=full resolves from=0 to the earliest non-null
  module-SOC timestamp (24h fallback when empty), avoiding a 1970 scan. Full
  capacity remains hourly and covers all retained history (currently 93 days).
- Verified red/green real-component flip checks for every tile, exact 72-hour
  request windows, no sub-24h capacity face, and the full request contract.
  Real API returned 710 hourly rows beginning with the first SOC bucket;
  built-app browser checks rendered production 3d and capacity full without
  exceptions. Vite build, server syntax and git diff --check pass.


## Sofa smart plugs as one named group (2026-11-13, user request)

- Read-only production detection confirmed both account-level plugs before
  implementation: `sofa` (AYTQNA0G23306528) and the new `sofa2`
  (AYTQNA0G23304403), both online with live watts and recent plug_samples
  history. Display-name stripping turns the raw `h-solar-sofa*` names into
  the prefixes the existing named-group code expects.
- Added `{ sn: "agg-sofa", name: "sofa", prefix: "sofa" }` to
  `PLUG_GROUPS`; no frontend, storage, or aggregation-algorithm change. The
  existing read-time paths now provide one flippable sofa card, summed live
  watts/today kWh/history/consumer bars, and both members on the flip face.
- Inline grouping assertions failed before the entry and passed after,
  including exact 97 + 15.7 = 112.7 W aggregation, cooking regression, and
  unrelated-plug independence. Real local API checks passed for /api/plugs,
  the two-member endpoint, populated agg-sofa history, and one sofa row in
  /api/stats/consumers. The unfiltered timeseries intentionally retains the
  member series for Rest-of-home math, exactly like cooking; checked that no
  bucket exposes both aggregate and member values. Vite build passed.
- Production was inspected read-only and NOT deployed.


## Anker network inventory webpage and reboot handoff (2026-11-13, user request)

- Added `docs/anker-device-inventory.html`, a standalone responsive snapshot
  of all 23 SOLIX and 3 Eufy devices with model, IP, and Wi-Fi MAC. SOLIX
  entries were cross-checked across Anker cloud, ARP, and router DNS; Eufy
  entries across DNS and ARP. Sofa and sofa2 are highlighted as one group.
- Semantic tables use sticky desktop headers and transform into labeled cards
  through container queries. Verified all 26 rows, desktop rendering, and true
  390 px mobile emulation with no horizontal overflow; the Eufy mobile label
  correctly says Type. No runtime dependencies or external assets.
- Preserved the 2026-11-04 and 2026-11-13 resume notes as project handoff
  documentation. The newer note records the merged sofa PR, runtime restart
  commands, webpage status, and the fact that production was not deployed.
- Version bumped to 1.5.337 for this documentation-only follow-up.


## Consume 30d daily-average fallback (2026-11-14, user report)

- Symptom: advanced Consume per-plug charts showed only the last seven days;
  the older part of 30d was empty. Reproduced on production v1.5.336: a 30d
  agg-cooking request returned 189 populated buckets beginning seven days ago,
  while /api/stats/consumers had daily kWh throughout the month.
- Root cause: /api/plugs/timeseries read only plug_samples, which is pruned to
  seven days. plug_daily already keeps long-term daily energy. Anker exposes
  no historical intraday plug power, so the missing shapes cannot be recovered.
- New `server/plug-daily-history.js` converts COMPLETED local days beyond the
  retention edge to flat daily-average watts, dividing by the actual local day
  length (23/24/25 h). Named-group members sum their daily kWh first; null days
  stay missing and 0-kWh days stay 0. /api/plugs/timeseries merges these only
  where no sampled value exists, for individual cards, groups, and Rest-of-home
  inputs. Recent samples and all pre-retention outage gaps remain unchanged.
- Updated the Consume note in EN/DE/RO to identify older flat values as daily
  averages. No database migration or retention change.
- Verification: red/green fixtures for cutoff, zero/null, groups, filtering and
  DST; real local 30d response grew to 592 older daily-average buckets and Rest
  computed there without group/member double counting. Built-app advanced
  Consume selected 30d and rendered the full month with zero browser exceptions.
  Server syntax, Vite build and git diff --check passed.


## Consume daily-fallback review hardening (2026-11-15, PR #516 review)

- Review found that unfiltered named-group samples used raw member SNs while
  daily fallback used `agg-*`, so an hourly-prune boundary bucket could contain
  both and understate Rest-of-home. Unfiltered samples are now canonicalized
  through `canonicalPlugSn()` and summed under the same aggregate key before
  rounding; fallback precedence therefore works in every bucket.
- Review also found a one-bucket gap when a request began just after local
  midnight: dense output starts at floor(from/bucketMs), potentially on the
  previous local day, but daily lookup started at localDate(from). The route
  now computes `outputFrom` once and uses it for the daily query, fallback
  overlap, and dense output.
- Regression checks cover canonical group keys and a 00:05/54-minute-bucket
  request. Real 30d API output contains no raw cooking member keys or overlaps,
  retains 654 populated agg-cooking buckets, and backfills the midnight edge.


## Devices parallel tracks, dishwasher continuity, newest-first days (2026-11-15, user request)

- Advanced Devices previously drew every session block on one center track;
  only the labels had collision handling. New `sessionTracks.js` greedily
  assigns overlapping intervals to separate tracks centered around the hour
  axis (two for two parallel sessions, more only when real concurrency needs
  them), reusing the first free track. Label collision handling remains.
- Spüler/spueler/dishwasher now use 45 minutes below END_W before ending;
  all other appliances keep 20. The previous 20-minute detector emitted a
  displayed session end 20 minutes into a pause, so the user's 20–25-minute
  inter-episode gaps really require roughly 40–45 minutes of tolerance, not
  merely 25. The same per-pattern `endGraceMs()` drives live tracking and
  historical extraction. EN/DE/RO notes describe both timeouts.
- Day cards are reversed to newest local day first. Added a root SVG title
  for each day's session chart.
- Verification: red/green track assignment (parallel/reuse/third/empty) and
  tracker grace fixtures (25-minute displayed gap, 45-minute cutoff, other
  appliances unchanged). Production data confirmed repeated split spüler
  pairs; local DB had no historical spüler samples, so no invalid exact-count
  assertion was used. Built advanced Devices showed today first and parallel
  washer/cooking bars at different x positions with zero browser exceptions.
  Vite build and server syntax passed.


## Devices multi-track label anchors (2026-11-15, PR #517 review)

- Review caught that three simultaneous tracks expanded outward while label
  anchors stayed at CX ± 18, putting the outer session's text over its bar.
  `sessionTrackX()` and `sessionLabelAnchor()` now derive anchors from the
  outermost tracks (including the existing 18-unit bar/gap spacing) instead.
- Geometry fixtures cover 1–4 tracks. A real React/CDP check with three
  overlapping sessions at 390 px verified every device label clears its bar
  and produced zero browser exceptions. Vite build and git diff --check pass.


## Ongoing Devices sessions stop at current time (2026-11-15, user report)

- Advanced Devices hardcoded ongoing sessions to minute 1440 for chart height,
  bar end, and label midpoint, so a dryer that had just started appeared to run
  until midnight. `sessionEndMs(session, nowMs)` now returns current time for
  ongoing sessions and the recorded end for finished ones.
- One per-render timestamp drives chart bounds, bar geometry, label midpoint,
  tooltip duration, and visible duration, keeping all ongoing values aligned.
- Verified with a 19-minute ongoing-session fixture and a mocked real React
  dryer session: last hour label was current time + 30 minutes (not 23:00),
  duration was 19 minutes, and there were zero browser exceptions.


## Ongoing-session midnight and parallel-boundary hardening (2026-11-15, PR #518 review)

- Review found that an ongoing session started yesterday used today's minutes
  on its start-day card, inverting the scale. `sessionGeometryMinutes()` now
  clamps an ongoing session to 1440 on previous-day cards while duration still
  uses absolute current time; today's cards continue to end at now.
- `assignSessionTracks()` now takes the render timestamp and uses
  `sessionEndMs()` for interval assignment, so staggered ongoing sessions
  cannot overlap just because one member's last sample is stale.
- Regression fixtures cover 23:50→00:10, current-day geometry, finished ends,
  and two ongoing sessions with staggered sample timestamps. Vite build and
  git diff --check pass.


## Simple-view Devices today (2026-11-15, user request)

- New `SimpleDevicesToday` section beside Running now: one compact row per
  appliance, running first, with current duration or latest end time and total
  kWh for the current local day. It hides completely on inactive days and does
  not reproduce the advanced timeline.
- `simpleDevicesToday.js` aggregates repeated sessions per device, uses
  `sessionEndMs()` for ongoing durations, and sorts running devices before
  recent activity. Local-day URL rolls at midnight; polling is 60 s.
- Semantic `<ul role="list">` rows reuse plug colors and localized
  Devices today/running/ended labels in EN/DE/RO. Mobile CSS is a quiet single
  column with no charts or extra controls.
- Verification: red/green aggregation and duration fixtures; real React 390 px
  check with ongoing dryer, repeated cooking and spüler sessions confirmed
  running first, one row per appliance, 0.50 kWh cooking total, no timeline SVG,
  no overflow, and zero browser exceptions. Vite build and diff check passed.


## Simple Devices overnight and review hardening (2026-11-15, PR #519 review)

- `extractSessions()` now warms up from seven days before the requested window
  (the full sample-retention reach), retaining the real start of overnight
  sessions. Returned energy, peak, and average are clipped to the request:
  integration uses only the overlap and duration uses the clipped interval.
  A temporary-SQLite fixture proves ongoing and completed 23:50 sessions keep
  their actual starts while only current-day kWh is returned.
- Simple finished devices now sort by `activityTs` descending after running
  rows, not by latest start. Longer-but-earlier sessions therefore order by
  their actual recent end.
- A minute tick updates ongoing durations during failed polls; the content
  component is keyed by local day so midnight remounts cannot retain yesterday's
  rows. Main name/status columns flex and wrap anywhere for long names.
- Updated the Running now integration and sessions-endpoint comments. Final
  React check at 390 px covers recent-end ordering, repeated cooking, and an
  80-character name with zero overflow or browser exceptions.


## Simple Devices flip timeline under batteries (2026-11-15, user request)

- Moved Devices today out of the introductory Running now area into one flip
  tile directly under the battery stacks. Front = current-day horizontal
  session bars on separate tracks with device labels and hour axis; back =
  seven local days newest first, each with thin vertical session columns.
- Shared `sessionDayFractions()` clips overnight sessions to each displayed
  local day with actual 23/24/25-hour lengths; `recentDayStarts()` supplies
  newest-first days. Existing effective-end track assignment prevents overlap.
- Back content renders only while flipped so its greater height does not leave
  a large blank area on today's compact face. Full session details stay in SVG
  tooltips and each chart has a root title. Removed the obsolete list-summary
  helper and old row styles.
- Verification: overnight/DST/week-order fixtures and real React 390 px flip
  check: distinct front tracks, seven stacked day labels newest first, 6px back
  columns, no overflow or browser exceptions. Front/back screenshots verified
  after letting the simple page's battery layout stabilize. Vite build passed.


## Simple flip-timeline review fixes (2026-11-15, PR #520 review)

- Front labels now render once per device per track, so sequential different
  appliances no longer overprint; repeated devices do not duplicate labels.
  Long names shorten to 15 characters + ellipsis with the full name in a
  tooltip. Text summaries expose every session outside SVG tooltips.
- Week track assignment accepts a 4-hour minimum rendered interval so repeated
  20–45-minute sessions cannot paint over one another on reused tracks.
  `dayHourFraction()` positions ticks by actual elapsed local-day time, which
  handles 23/25-hour DST days instead of assuming midnight + n/24.
- Localized today SVG title, visually hidden textual session details,
  `aria-pressed` on FlipTile, and aria-hidden on the non-visible face. Updated
  the sessions-endpoint comment to the flip-timeline surface.
- Regression fixtures cover min-duration tracks, DST ticks and label truncation.
  Real React checks cover sequential A/B/long names, three short-session tracks,
  localized title, text summaries, aria state, 390 px width and zero exceptions.


## Simple Devices minimal daily strips on both faces (2026-11-15, user selected option C)

- Replaced the front's per-session device labels and the back's vertical
  columns with one shared color legend and horizontal mini-lanes on both faces.
  Today and each of the last seven days now use the same 24-hour presentation:
  day/title first, elapsed-time hour ticks, then 9px colored session bars.
- Sequential non-overlapping sessions share lanes without label collisions;
  overlapping sessions still use separate tracks. Text summaries preserve full
  session details for assistive technology and SVG tooltips preserve all values.
- Back no longer needs the vertical-column minimum-height workaround; normal
  timestamp track assignment is sufficient for duration-width bars.
- Browser RED→GREEN: shared five-device legend, zero per-row labels, 9px bars,
  seven stacked newest-first days, text summaries, aria flip state, no overflow
  or browser exceptions. Vite build and diff check passed.


## Daily-strip paint order, stable colors, running emphasis (2026-11-15, PR #521 review + user request)

- Review found that each reused lane painted an opaque background over the
  previous session's bar. Lanes now render once per track in a first pass and
  every session bar renders afterward, so sequential bars stay visible.
- One device-to-color map now covers every legend and every bar, including
  null colorIdx values and repeat sessions across days. Legend names use a
  dedicated constrained/wrapping element and full-name tooltip; removed the
  obsolete per-row label rule.
- Running appliances now sort first in the shared legend and on every day's
  timeline, with a localized Running now indicator. This keeps option C while
  making current activity immediately visible.
- Browser checks cover two sequential A bars with identical stable fill,
  running-first legend, lane paint order, 9px back bars, 80-character names,
  390 px width, and zero browser exceptions. Vite build and diff check passed.


## Solarbank MQTT power and per-string freshness (2026-11-28, issue #527)

- Production v1.5.343 intermittently dropped Solarbank 4 from the simple-view
  power flow while its per-string values stayed live. A simultaneous sample
  read 223 W solar in h0me-p0wer vs 951 W from raw Anker scen_info; SB4 REST
  reported 720 W PV / 430 W output / 290 W charge while the app's merged
  member held 0/0/0 and the diagram invented 433 W of cell discharge. House
  total itself was 493 vs 495 W — the source split, not that channel, was bad.
- Restarting temporarily fixed the values, disproving a static AE103 field-map
  failure. The real merge flaw was treating ANY fresh 0405 message as proof
  that every power field was fresh: partial messages or zero totals alongside
  producing strings blocked the normal REST sync from repairing cached zeros.
- `AnkerMqtt` now tracks aggregate-power freshness separately. AE103 forwards
  pvW/chargeW/outputW only as a complete bundle, rejects zero PV while its
  remembered strings produce, and lets REST own/repair totals until a valid
  bundle arrives. Valid positive bundles and legitimate all-zero nighttime
  telemetry keep the fast MQTT path; SOC/status/expansion handling is intact.
- Related user report in the same session: Solarbank 2 showed 0% per string
  while Anker produced. Generic MQTT was fresh but ca-cd were absent; the API
  emitted null and the simple UI displayed null as zero. Raw scen_info at the
  same time carried live pv1/pv2/pv4 values (159/150/147 W). Per-string
  freshness is now independent per channel: fresh MQTT values win, missing or
  stale ones fall back to that channel's fresh scen_info pv_power value; both
  sources stale yields null. One active sibling cannot keep another channel fresh.
- Inline RED→GREEN assertions cover partial totals, producing-strings/zero-PV,
  valid nighttime zeroes, valid positive bundles, per-model freshness, and
  MQTT-missing/stale REST fallback. No historical snapshots or rollups are
  repaired — the user explicitly scoped this fix to live data going forward.


## Production token renewal and current README screenshots (2026-12-02)

- Renewed the expired production API token with `server/generate-token.js` on
  h-iot-serv, recreated the container without deploying code, and verified a
  successful authenticated `/api/health`, HTTP 401 without the token, and a
  healthy Docker health check. The token value stays only in production `.env`
  and the user's client-configuration instructions.
- Replaced all six README phone captures from the current production UI through
  a temporary SSH tunnel and headless Chrome: Welcome, Live, Strategy, Graph,
  Dashboard, and ROI now use consistent 390×844 images. Existing README paths
  are unchanged; the stale-screenshot known limitation is removed.
- Verification: every capture visually inspected with its correct active tab,
  loaded live data, and no authentication prompt or transient updating label.
  `git diff --stat` showed only the six intended image replacements before the
  documentation and routine PR version updates.


## README screenshot cache busting (2026-12-02, follow-up to PR #530)

- The merged PNGs were correct on GitHub: the repository blob SHA and the raw
  download's SHA-256 both matched the local `docs/phone-live.png`. The project
  page still showed old captures because it reused the same image URLs; raw
  GitHub responses carry `Cache-Control: max-age=300`, and browser caches can
  retain the old response beyond the merge.
- A versioned raw URL returned exactly the new bytes. Added `?v=1.5.346` to all
  six existing README image references so this update creates a fresh cache key
  without renaming files or changing the table layout.


## API latency overhaul (2026-12-31, perf/api-latency)

User report: API calls felt slow ("is it Cloudflare or the code?"). Measured on
production (then at `192.168.1.81`, tunnel `https://h0me-p0wer.lucianhanga.stream`
→ cloudflared `localhost:3001`):

- Cloudflare added only ~30–50 ms per request and compressed JSON at its edge
  (Brotli: 382 KB chart JSON → 29 KB on wire). Direct container calls were
  ~1.3 ms for `/api/health` and `/api/flow` WHEN IDLE.
- Real cause: synchronous `node:sqlite` + JS loops on the single Node thread.
  Proven: `/api/flow` went from 1.3 ms baseline to **2.22 s** while one
  `/api/big-consumers/sessions` + two `/api/stats/consumers` ran concurrently.
- Hot spots found by profiling on prod's real DB (`plug_samples` 4.13M rows /
  ~600k/day over 7d retention, `snapshots` ~130k rows, 490 MB DB):
  1. `extractSessions` read `[from - 7d, to]` raw rows for each pattern SN into
     `{ts,watts,sn}` objects + JS `sort` — ~1M rows (~1.7–2.3 s per call). The
     default simple view's `SimpleDevicesToday` polls a 7d window every 60 s.
  2. `/api/plugs` (polled every 3 s) recomputed today's trapezoid kWh from all
     raw rows per site-less plug + all of today's `battery_snapshots`
     (`battGridChargeKwh`) on every call (~150–180 ms).
  3. `/api/stats/consumers?type=day` pulled all ~600k raw `plug_samples` + ~80k
     battery rows for the day into JS to build 24 hourly means (~450 ms).
  4. `/api/timeseries` called `getSnapshotBuckets`, which materialized all raw
     `snapshots` rows and allocated 5 arrays/row for trimmed means/envelopes
     (~214–380 ms).
  5. `/api/watch/status` awaited 4 loopback fetches (`overview`, `consumers`,
     `timeseries`) sequentially (~850 ms), each themselves slow endpoints.
  6. `usePolledResource` had no in-flight sharing: `ConsumersSection`'s probe
     plus its 4 `ConsumersPeriodCard`s fired duplicate cold-load requests.

Fixes shipped:
- `big-consumers.js`: per-pattern incremental session trackers (anchored 6 h
  before first window, fed only new rows after that; 6 h warm-up verified exact
  on prod sessions). Closed interior sessions emit precomputed unclipped totals
  directly; the at-most-one session per pattern straddling `from` integrates
  only `[from, end]` rows seeded from `getLastPlugSampleAtOrBefore`. Explicit
  historical windows reaching behind tracker horizon run a 6 h-warm-up bounded
  replay without mutating tracker state. `prewarmSessions()` runs 5 s after
  boot yielding between patterns (~0.55 s one-time total on prod snapshot).
  Cross-SN merge uses 15-min paged `.all()` slices — `node:sqlite` iterators
  throw `ERR_INVALID_STATE` when interleaved with other queries on the same
  connection (caught by local verification before merge).
- `/api/plugs`: `todayKwh` map cached 2.5 s across callers; `mergedPlugs()` live
  watts still computed fresh on every call.
- `stats.js` `/api/stats/consumers`: day hourly means via SQL
  `getPlugSamplesBucketed` / `getBattGridChargeBucketed` (0/480 value mismatches
  vs old JS loop); payload cached 15 s for `offset=0`, 60 s for past offsets.
- `getSnapshotBuckets` streams via `.iterate()` (single open iterator, no other
  queries inside loop) with direct pushes and in-place sort — output verified
  deep-equal to old implementation across 1h/6h/24h/48h.
- `watch.js`: four tasks run via `Promise.all` keeping per-task `.catch` field
  fallback; result cached 4 s.
- `compression` (`threshold: 1024`) added to `server/` and mounted before
  `express.json()` / `/api` auth (LAN-direct now gets gzip/br too).
- Frontend: `web/src/sharedFetch.js` `fetchJsonShared(url)` shares in-flight
  JSON GET promises; used by `usePolledResource` and `ConsumersPeriodCard`.

Verification on a VACUUM-INTO snapshot of prod's DB pulled to this Mac (and a
throwaway isolated server on :3199 with `CLOUD_ENABLED=false`,
`POWER_PLAN_DISABLE=true`): 100% deep equality on sessions across historical,
live advancing, and boundary-straddling windows (12/12 straddlers exact).
Live HTTP after boot prewarm: `/api/big-consumers/sessions` (7d) **1.6–2.8 ms**
(was 1,700–2,300 ms), `/api/plugs` ~1–20 ms (was 150–850 ms),
`/api/stats/consumers` ~1 ms cached / 5–117 ms cold (was 450 ms), `/api/timeseries`
~102 ms with gzip header present (was 230–380 ms), `/api/watch/status` 159 ms
cold / 1 ms cached (was 850 ms). `/api/flow` stayed **2.4–2.8 ms** under a
concurrent burst of sessions + consumers requests (was 2,217 ms). Production
deploy left to the user (`git pull --ff-only && docker compose up -d --build`).
