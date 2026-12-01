// src/core/tracker.ts
var CONTENT_KINDS = ["video", "short", "livestream", "post", "game"];
var SAMPLE_TTL = 5e3;
function dateKey(time) {
  const date = new Date(time);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
function newCursor(now) {
  return { at: now, enabled: true, samples: {} };
}
function normalizeTrackedItem(value) {
  if (!value || typeof value !== "object") return null;
  const raw = value;
  if (!CONTENT_KINDS.includes(raw.kind) || typeof raw.id !== "string" || !/^[a-zA-Z0-9_-]{1,150}$/.test(raw.id)) return null;
  return { id: raw.id, kind: raw.kind, title: typeof raw.title === "string" ? raw.title.replace(/[\u0000-\u001f]/g, "").slice(0, 200) : raw.id };
}
function advanceTracking(cursor, now) {
  if (!cursor.enabled || now <= cursor.at) return [];
  const rows = [];
  let from = cursor.at;
  const samples2 = Object.entries(cursor.samples).filter(([, sample]) => sample.active && sample.item && sample.at <= now);
  while (from < now) {
    const eligible2 = samples2.filter(([, sample]) => sample.at <= from && sample.at + SAMPLE_TTL > from).sort(([keyA, a], [keyB, b]) => Number(b.visible) - Number(a.visible) || keyA.localeCompare(keyB));
    const selected = eligible2[0]?.[1];
    if (!selected?.item) break;
    const midnight = new Date(from);
    midnight.setHours(24, 0, 0, 0);
    const until = Math.min(now, midnight.getTime(), ...eligible2.map(([, sample]) => sample.at + SAMPLE_TTL));
    if (until <= from) break;
    rows.push({ ...selected.item, day: dateKey(from), ms: until - from });
    from = until;
  }
  return rows;
}
function periodStart(period, now) {
  if (period === "all") return null;
  const date = new Date(now);
  if (period === "week") date.setDate(date.getDate() - (date.getDay() + 6) % 7);
  return dateKey(date.getTime());
}

// src/shared/webext.ts
var rawApi = globalThis.browser ?? globalThis.chrome;
var webext = rawApi;

// src/background/tracker.ts
var database;
var queue = Promise.resolve();
function openDatabase() {
  return database ??= new Promise((resolve, reject) => {
    const request2 = indexedDB.open("TimeTubeUsage", 1);
    request2.onupgradeneeded = () => {
      const db = request2.result;
      db.createObjectStore("usage", { keyPath: ["day", "kind", "id"] }).createIndex("day", "day");
      db.createObjectStore("meta");
    };
    request2.onsuccess = () => {
      request2.result.onversionchange = () => {
        request2.result.close();
        database = void 0;
      };
      resolve(request2.result);
    };
    request2.onerror = () => {
      database = void 0;
      reject(request2.error);
    };
  });
}
function request(operation) {
  return new Promise((resolve, reject) => {
    operation.onsuccess = () => resolve(operation.result);
    operation.onerror = () => reject(operation.error);
  });
}
function complete(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = transaction.onerror = () => reject(transaction.error ?? new Error("History could not be saved"));
  });
}
async function update(message, sender) {
  if (message.type === "OPEN_STATISTICS") {
    await webext.tabs.create({ url: webext.runtime.getURL("popup/statistics.html") });
    return {};
  }
  const tab = sender?.tab;
  if (message.type === "TRACK_ACTIVITY" && (tab?.id === void 0 || typeof message.documentId !== "string" || !/^[a-zA-Z0-9-]{1,80}$/.test(message.documentId))) return {};
  if (message.type === "SET_TRACKING" && typeof message.enabled !== "boolean") throw new Error("Invalid tracking setting");
  const db = await openDatabase();
  const transaction = db.transaction(["usage", "meta"], "readwrite");
  const done = complete(transaction);
  const meta = transaction.objectStore("meta");
  const usage = transaction.objectStore("usage");
  try {
    const now = Date.now();
    let cursor = await request(meta.get("cursor")) ?? newCursor(now);
    if (message.type === "CLEAR_STATISTICS") {
      usage.clear();
      cursor = { ...newCursor(now), enabled: cursor.enabled };
    } else {
      for (const row of advanceTracking(cursor, now)) {
        const previous = await request(usage.get([row.day, row.kind, row.id]));
        usage.put({ ...row, ms: (previous?.ms ?? 0) + row.ms });
      }
      cursor.at = now;
      for (const [key, sample] of Object.entries(cursor.samples)) if (now - sample.at >= SAMPLE_TTL || sample.at > now) delete cursor.samples[key];
      if (message.type === "SET_TRACKING") {
        cursor.enabled = message.enabled;
        cursor.samples = {};
      }
      if (message.type === "TRACK_ACTIVITY" && cursor.enabled) {
        const key = `${tab.id}:${message.documentId}`;
        for (const existing of Object.keys(cursor.samples)) if (existing.startsWith(`${tab.id}:`) && existing !== key) delete cursor.samples[existing];
        cursor.samples[key] = { at: now, active: message.active === true, visible: message.visible === true, item: normalizeTrackedItem(message.item) };
      }
      if (message.type === "TRACKER_TAB_CLOSED") {
        for (const key of Object.keys(cursor.samples)) if (key.startsWith(`${tab?.id}:`)) delete cursor.samples[key];
      }
    }
    meta.put(cursor, "cursor");
    await done;
    if (message.type !== "GET_STATISTICS") return { enabled: cursor.enabled };
    const period = message.period === "today" || message.period === "week" ? message.period : "all";
    const from = periodStart(period, now);
    const until = dateKey(now);
    const read = db.transaction("usage", "readonly");
    const items = /* @__PURE__ */ new Map();
    await new Promise((resolve, reject) => {
      const scan = read.objectStore("usage").index("day").openCursor(from ? IDBKeyRange.bound(from, until) : void 0);
      scan.onerror = () => reject(scan.error);
      scan.onsuccess = () => {
        const entry = scan.result;
        if (!entry) {
          resolve();
          return;
        }
        const row = entry.value;
        if (CONTENT_KINDS.includes(row.kind) && Number.isFinite(row.ms) && row.ms > 0) {
          const key = `${row.kind}:${row.id}`;
          const previous = items.get(key);
          items.set(key, { ...row, ms: (previous?.ms ?? 0) + row.ms });
        }
        entry.continue();
      };
    });
    return { enabled: cursor.enabled, items: [...items.values()].sort((a, b) => b.ms - a.ms), period, updatedAt: now };
  } catch (error) {
    try {
      transaction.abort();
    } catch {
    }
    await done.catch(() => void 0);
    throw error;
  }
}
function runTrackerMessage(message, sender) {
  const next = queue.then(() => update(message, sender));
  queue = next.catch(() => void 0);
  return next;
}

// src/core/channels.ts
function channelKey(value) {
  let text = value.trim();
  try {
    if (/^https?:/i.test(text)) {
      const url = new URL(text);
      if (!["youtube.com", "www.youtube.com", "m.youtube.com"].includes(url.hostname)) return null;
      text = url.pathname;
    }
    text = decodeURIComponent(text).split(/[?#]/)[0].replace(/^\//, "").replace(/\/$/, "");
  } catch {
    return null;
  }
  if (text.startsWith("channel/")) text = text.slice(8).split("/")[0];
  else if (text.startsWith("@")) text = text.split("/")[0];
  if (/^UC[a-zA-Z0-9_-]{22}$/.test(text)) return text;
  if (/^@[\p{L}\p{N}_.-]{1,100}$/u.test(text)) return text.toLocaleLowerCase("en-US");
  return null;
}
function normalizeChannels(value) {
  if (!Array.isArray(value)) return [];
  const entries = /* @__PURE__ */ new Map();
  for (const item of value.slice(0, 200)) {
    if (!item || typeof item !== "object" || typeof item.key !== "string") continue;
    const key = channelKey(item.key);
    if (!key) continue;
    const aliases = Array.isArray(item.aliases) ? item.aliases.filter((a) => typeof a === "string").map(channelKey).filter((a) => !!a) : [];
    entries.set(key, { key, name: typeof item.name === "string" ? item.name.slice(0, 100) : key, aliases: [.../* @__PURE__ */ new Set([key, ...aliases])].slice(0, 5) });
  }
  return [...entries.values()];
}

// src/core/preferences.ts
var PREFERENCES_KEY = "timeTubePreferences";
function normalizePreferences(value) {
  const raw = value && typeof value === "object" ? value : {};
  return { version: 1, focused: raw.focused === true, hideHome: raw.hideHome === true, hideShorts: raw.hideShorts !== false, hideRelated: raw.hideRelated !== false, hideEndscreen: raw.hideEndscreen !== false, allowlistOnly: raw.allowlistOnly === true, allowlist: normalizeChannels(raw.allowlist), blocklist: normalizeChannels(raw.blocklist), thumbnailMode: ["normal", "hide", "generic"].includes(raw.thumbnailMode ?? "") ? raw.thumbnailMode : "normal" };
}
function patchPreferences(current, patch) {
  if (!patch || typeof patch !== "object") throw new Error("Invalid preferences");
  const raw = patch;
  if (raw.thumbnailMode !== void 0 && !["normal", "hide", "generic"].includes(raw.thumbnailMode)) throw new Error("Invalid thumbnail mode");
  for (const key of ["focused", "hideHome", "hideShorts", "hideRelated", "hideEndscreen"]) {
    if (raw[key] !== void 0 && typeof raw[key] !== "boolean") throw new Error("Invalid layout setting");
  }
  if (raw.allowlistOnly !== void 0 && typeof raw.allowlistOnly !== "boolean") throw new Error("Invalid allowlist setting");
  for (const key of ["allowlist", "blocklist"]) {
    if (raw[key] !== void 0 && (!Array.isArray(raw[key]) || raw[key].length > 200 || normalizeChannels(raw[key]).length !== raw[key].length)) throw new Error("Use valid, unique channels (maximum 200 per list).");
  }
  return normalizePreferences({ ...current, ...raw });
}

// src/background/preferences.ts
var queue2 = Promise.resolve();
function runPreferencesMessage(message) {
  const next = queue2.then(async () => {
    if (message.type === "OPEN_PREFERENCES") {
      await webext.tabs.create({ url: webext.runtime.getURL("popup/preferences.html") });
      return {};
    }
    const stored = await webext.storage.local.get(PREFERENCES_KEY);
    const current = normalizePreferences(stored[PREFERENCES_KEY]);
    if (message.type === "GET_PREFERENCES") return current;
    let patch = message.patch;
    if (message.type === "ADD_CHANNEL" || message.type === "REMOVE_CHANNEL") {
      if (message.list !== "allowlist" && message.list !== "blocklist") throw new Error("Invalid channel list");
      const list = current[message.list];
      if (message.type === "REMOVE_CHANNEL") patch = { [message.list]: list.filter((entry) => entry.key !== message.key) };
      else {
        const channel = normalizeChannels([message.channel])[0];
        if (!channel) throw new Error("Use a YouTube channel URL, channel ID, or @handle.");
        patch = { [message.list]: [...list.filter((entry) => entry.key !== channel.key), channel] };
      }
    }
    const updated = patchPreferences(current, patch);
    await webext.storage.local.set({ [PREFERENCES_KEY]: updated });
    return updated;
  });
  queue2 = next.catch(() => void 0);
  return next;
}

// src/core/policy.ts
function videoLengthError(min, max) {
  if (!Number.isInteger(min) || !Number.isInteger(max) || min < 0 || max < 1 || max > 240) {
    return "Use whole minutes: minimum 0 or more, maximum 1\u2013240.";
  }
  return min > max ? "Minimum video length cannot exceed the maximum." : null;
}
function resolveBudgetBounds(spec, nowMs) {
  if (spec.mode === "maxLength") {
    const error = videoLengthError(spec.minMinutes ?? 0, spec.maxMinutes);
    if (error) throw new Error(error);
    return { startedAtMs: nowMs, endsAtMs: null };
  }
  if (spec.mode === "countdown") {
    const durationMs = Math.max(1, spec.durationMinutes) * 6e4;
    return { startedAtMs: nowMs, endsAtMs: nowMs + durationMs };
  }
  const parts = spec.endTime.split(":").map((n) => Number.parseInt(n, 10));
  const hours = parts[0];
  const minutes = parts[1];
  if (hours === void 0 || minutes === void 0 || Number.isNaN(hours) || Number.isNaN(minutes) || hours < 0 || hours > 23 || minutes < 0 || minutes > 59) {
    throw new Error(`Invalid endTime format "${spec.endTime}". Expected "HH:MM".`);
  }
  const target = new Date(nowMs);
  target.setHours(hours, minutes, 0, 0);
  if (target.getTime() <= nowMs) {
    target.setDate(target.getDate() + 1);
  }
  return { startedAtMs: nowMs, endsAtMs: target.getTime() };
}
function computeRemainingMs(state, nowMs) {
  if (!state.spec || state.spec.mode === "maxLength") {
    return null;
  }
  if (state.status === "paused") {
    return state.pausedRemainingMs !== null ? Math.max(0, state.pausedRemainingMs) : null;
  }
  if (state.status !== "active" || state.endsAtMs === null) {
    return null;
  }
  return Math.max(0, state.endsAtMs - nowMs);
}
function shouldAutoResetExpiredSession(state, nowMs, cooldownMs = 1e4) {
  if (state.status !== "expired" || state.allYouTubeClosedAtMs === null) {
    return false;
  }
  return nowMs - state.allYouTubeClosedAtMs >= cooldownMs;
}

// src/core/schedule.ts
var SCHEDULE_KEY = "timeTubeSchedule";
var DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
var MINUTE_MS = 6e4;
var MAX_SAMPLE_GAP_MS = 1e4;
var EMPTY_SCHEDULE = { version: 2, enabled: false, rules: [], usage: {} };
function ruleLabel(days) {
  const ordered = [1, 2, 3, 4, 5, 6, 0].filter((day) => days.includes(day));
  if (ordered.length === 7) return "Every day";
  if (ordered.join() === "1,2,3,4,5") return "Weekdays";
  if (ordered.join() === "6,0") return "Weekends";
  return ordered.map((day) => DAY_NAMES[day]).join(", ");
}
function validateSchedule(enabled, rules) {
  if (enabled && !rules.length) throw new Error("Add a rule before enabling the schedule.");
  const owners = /* @__PURE__ */ new Map();
  const ids = /* @__PURE__ */ new Set();
  for (const rule of rules) {
    if (!rule.id || ids.has(rule.id)) throw new Error("Each rule must have a unique ID.");
    ids.add(rule.id);
    if (!rule.days.length) throw new Error("Select at least one day.");
    for (const day of rule.days) {
      if (!Number.isInteger(day) || day < 0 || day > 6) throw new Error("Select a valid day.");
      const owner = owners.get(day);
      if (owner) throw new Error(`${DAY_NAMES[day]} already belongs to the ${ruleLabel(owner.days)} rule.`);
      owners.set(day, rule);
    }
    const time = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
    if (rule.windowEnabled === false && rule.limitEnabled === false) throw new Error("Select an access window or daily limit.");
    if (rule.windowEnabled !== false && (!time.test(rule.start) || !time.test(rule.end) || rule.start === rule.end)) {
      throw new Error("Choose different start and end times.");
    }
    if (rule.limitEnabled === false) continue;
    if (!time.test(rule.resetTime ?? "00:00")) throw new Error("Choose a valid daily reset time.");
    if (!Number.isInteger(rule.limitMinutes) || rule.limitMinutes < 1 || rule.limitMinutes > 1440) {
      throw new Error("Enter a daily limit between 1 and 1,440 minutes.");
    }
    if (rule.mode !== "site" && rule.mode !== "playback") throw new Error("Choose how to count usage.");
  }
}
function dateKey2(date) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((part) => String(part).padStart(2, "0")).join("-");
}
function atTime(day, time, nextDay = false) {
  const [hour = 0, minute = 0] = time.split(":").map(Number);
  return new Date(day.getFullYear(), day.getMonth(), day.getDate() + Number(nextDay), hour, minute).getTime();
}
function localDay(now, offset = 0) {
  const day = new Date(now);
  day.setHours(0, 0, 0, 0);
  day.setDate(day.getDate() + offset);
  return day;
}
function timeline(state, now, daysAhead) {
  const windows = [];
  const budgets = [];
  const boundaries = /* @__PURE__ */ new Set();
  for (let offset = -2; offset <= daysAhead; offset++) {
    const day = localDay(now, offset);
    boundaries.add(day.getTime());
    const rule = state.rules.find((item) => item.days.includes(day.getDay()));
    if (!rule) continue;
    const key = dateKey2(day);
    if (rule.windowEnabled !== false) {
      const start = atTime(day, rule.start);
      const end = Math.max(atTime(day, rule.end, rule.end < rule.start), state.usage[key]?.closesAtOverride ?? 0);
      windows.push({ key, rule, start, end });
      boundaries.add(start);
      boundaries.add(end);
    }
    if (rule.limitEnabled !== false) {
      const reset = rule.resetTime ?? "00:00";
      const start = atTime(day, reset);
      const end = atTime(day, reset, true);
      budgets.push({ key, rule, start, end });
      boundaries.add(start);
      boundaries.add(end);
    }
  }
  const carry = state.legacyCarry;
  if (carry && carry.end > now - MAX_SAMPLE_GAP_MS) {
    const rule = state.rules.find((item) => item.id === carry.ruleId && item.limitEnabled !== false);
    if (rule) {
      budgets.push({ key: carry.key, rule, start: carry.start, end: carry.end });
      boundaries.add(carry.end);
    }
  }
  return { windows, budgets, boundaries: [...boundaries].sort((a, b) => a - b) };
}
function includesTime(period, now) {
  return period.start <= now && now < period.end;
}
function migrateSchedule(state, now) {
  if (state.version === 2) return state;
  const usage = {};
  for (const [key, entry] of Object.entries(state.usage)) {
    const { extra, ...balance } = entry;
    usage[key] = extra ? { ...balance, closesAtOverride: extra.closesAt, limitOverrideMs: extra.limitMs } : balance;
  }
  const migrated = { ...state, version: 2, usage };
  const { windows, budgets } = timeline(migrated, now, 0);
  const activeBudget = budgets.find((period) => includesTime(period, now));
  const oldWindow = windows.find((period) => includesTime(period, now));
  if (oldWindow && activeBudget && oldWindow.key !== activeBudget.key && usage[oldWindow.key]) {
    const previous = usage[oldWindow.key];
    const current = usage[activeBudget.key] ?? { usedMs: 0, recent: [] };
    const balance = { ...current, usedMs: current.usedMs + previous.usedMs };
    if (previous.limitOverrideMs !== void 0) {
      balance.limitOverrideMs = Math.max(current.limitOverrideMs ?? 0, previous.limitOverrideMs);
    }
    usage[activeBudget.key] = balance;
  }
  if (oldWindow && !activeBudget) {
    migrated.legacyCarry = { key: oldWindow.key, ruleId: oldWindow.rule.id, start: now, end: oldWindow.end };
  }
  return migrated;
}
function limitMs(state, period) {
  return Math.max(period.rule.limitMinutes * MINUTE_MS, state.usage[period.key]?.limitOverrideMs ?? 0);
}
function remaining(state, period) {
  return Math.max(0, limitMs(state, period) - (state.usage[period.key]?.usedMs ?? 0));
}
function currentPeriods(state, line, now) {
  const activeWindows = line.windows.filter((item) => includesTime(item, now));
  const today = dateKey2(new Date(now));
  const window = activeWindows.at(-1) ?? line.windows.find((item) => item.key === today);
  const budgets = line.budgets.filter((item) => includesTime(item, now));
  const budget = budgets.slice().sort((a, b) => remaining(state, a) - remaining(state, b))[0];
  const closed = !!window && !activeWindows.length;
  const spent = !!budget && remaining(state, budget) <= 0;
  return { window, budget, budgets, closed, spent };
}
function getScheduleStatus(raw, now) {
  if (!raw.enabled) return { kind: "off" };
  const state = migrateSchedule(raw, now);
  const line = timeline(state, now, 1);
  const { window, budget, budgets, closed, spent } = currentPeriods(state, line, now);
  const active = window ?? budget;
  if (!active) return { kind: "unassigned" };
  if (closed || spent) {
    const future = timeline(state, now, 8);
    const nextOpen = future.boundaries.find((time) => {
      if (time <= now) return false;
      const status = currentPeriods(state, future, time);
      return !status.closed && !status.spent;
    }) ?? null;
    return { kind: spent ? "spent" : "closed", nextOpen };
  }
  const key = [window, ...budgets].filter((p) => !!p).map((p) => p.key + "/" + p.rule.id).join("|");
  return {
    kind: "open",
    key,
    rule: active.rule,
    opensAt: window?.start ?? active.start,
    closesAt: window?.end ?? Infinity,
    remainingMs: budget ? remaining(state, budget) : Infinity,
    limitMs: budget ? limitMs(state, budget) : Infinity
  };
}
function eligible(rule, activity) {
  return rule.mode === "site" ? activity.visible : activity.playing;
}
function updateCounting(state, now, tabs) {
  const { budgets, closed, spent } = currentPeriods(state, timeline(state, now, 0), now);
  let next = state;
  for (const budget of budgets) {
    const active = !closed && !spent && tabs.some((tab) => eligible(budget.rule, tab));
    const entry = next.usage[budget.key] ?? { usedMs: 0, recent: [] };
    const countingUntil = active ? now + 2500 : 0;
    if ((entry.countingUntil ?? 0) === countingUntil) continue;
    next = { ...next, usage: { ...next.usage, [budget.key]: { ...entry, countingUntil } } };
  }
  return next;
}
function recordUsage(raw, start, end, activity) {
  if (!raw.enabled || end <= start || end - start > MAX_SAMPLE_GAP_MS) return raw;
  let state = migrateSchedule(raw, start);
  const line = timeline(state, start, 1);
  let from = start;
  for (const to of [...line.boundaries.filter((t) => start < t && t < end), end]) {
    const { closed, spent, budgets } = currentPeriods(state, line, from);
    if (!closed && !spent) {
      const eligibleBudgets = budgets.filter((budget) => !activity || eligible(budget.rule, activity));
      for (const budget of eligibleBudgets) state = chargeInterval(state, budget.key, from, to);
    }
    from = to;
  }
  return state;
}
function chargeInterval(state, key, start, end) {
  const previous = state.usage[key] ?? { usedMs: 0, recent: [] };
  const recent = [];
  let added = end - start;
  let mergedStart = start;
  let mergedEnd = end;
  for (const [from, to] of previous.recent) {
    if (to < end - MAX_SAMPLE_GAP_MS) continue;
    added -= Math.max(0, Math.min(end, to) - Math.max(start, from));
    if (to < mergedStart || from > mergedEnd) {
      recent.push([from, to]);
    } else {
      mergedStart = Math.min(mergedStart, from);
      mergedEnd = Math.max(mergedEnd, to);
    }
  }
  if (added <= 0) return state;
  recent.push([mergedStart, mergedEnd]);
  recent.sort(([left], [right]) => left - right);
  const oldest = new Date(end);
  oldest.setDate(oldest.getDate() - 7);
  const usage = Object.fromEntries(Object.entries(state.usage).filter(([key2]) => key2 >= dateKey2(oldest)));
  usage[key] = { ...previous, usedMs: previous.usedMs + added, recent };
  return { ...state, usage };
}
function resolveScheduledStart(state, spec, now, choice) {
  state = migrateSchedule(state, now);
  const status = getScheduleStatus(state, now);
  if (status.kind === "closed" || status.kind === "spent") return { kind: "unavailable" };
  const { endsAtMs } = resolveBudgetBounds(spec, now);
  if (choice && (status.kind !== "open" || status.key !== choice.key || choice.untilAt !== void 0 && choice.untilAt !== endsAtMs)) return { kind: "unavailable" };
  if (status.kind !== "open" || endsAtMs === null) return { kind: "start", endsAtMs, schedule: state };
  const { window, budgets } = currentPeriods(state, timeline(state, now, 0), now);
  const binding = budgets.filter((budget) => remaining(state, budget) < budget.end - now);
  const usageAvailable = Math.min(...binding.map((budget) => remaining(state, budget)));
  const availableMs = Math.min(usageAvailable, status.closesAt - now);
  const requestedMs = endsAtMs - now;
  if (requestedMs <= availableMs) return { kind: "start", endsAtMs, schedule: state };
  const extraUsageMs = Math.max(0, ...binding.map(
    (budget) => Math.min(requestedMs, budget.end - now) - remaining(state, budget)
  ));
  const extraWindowMs = Math.max(0, endsAtMs - status.closesAt);
  if (!choice) {
    const untilAt = spec.mode === "until" ? endsAtMs : void 0;
    return { kind: "conflict", key: status.key, availableMs, requestedMs, extraUsageMs, extraWindowMs, untilAt };
  }
  if (choice.action === "shorten") return { kind: "start", endsAtMs: now + availableMs, schedule: state };
  const usage = { ...state.usage };
  if (window && extraWindowMs > 0) {
    const entry = usage[window.key] ?? { usedMs: 0, recent: [] };
    usage[window.key] = { ...entry, closesAtOverride: endsAtMs };
  }
  for (const budget of binding) {
    const neededMs = Math.min(requestedMs, budget.end - now) - remaining(state, budget);
    if (neededMs <= 0) continue;
    const entry = usage[budget.key] ?? { usedMs: 0, recent: [] };
    usage[budget.key] = { ...entry, limitOverrideMs: limitMs(state, budget) + neededMs };
  }
  return { kind: "start", endsAtMs, schedule: { ...state, usage } };
}

// src/background/schedule.ts
var samples = /* @__PURE__ */ new Map();
var pendingUsage = [];
var pending = Promise.resolve();
function chargePendingUsage(schedule) {
  for (const { start, end, activity } of pendingUsage) {
    schedule = recordUsage(schedule, start, end, activity);
  }
  return schedule;
}
async function processMessage(message, sender, startSession2) {
  const stored = await webext.storage.local.get(SCHEDULE_KEY);
  const now = Date.now();
  const raw = stored[SCHEDULE_KEY] ?? EMPTY_SCHEDULE;
  const schedule = migrateSchedule(raw, now);
  if (raw !== schedule) await webext.storage.local.set({ [SCHEDULE_KEY]: schedule });
  switch (message.type) {
    case "SAVE_SCHEDULE": {
      const rules = message.rules ?? schedule.rules;
      validateSchedule(message.enabled, rules);
      const rulesChanged = JSON.stringify(rules) !== JSON.stringify(schedule.rules);
      const enabledChanged = message.enabled !== schedule.enabled;
      const usage = { ...chargePendingUsage(schedule).usage };
      if (rulesChanged || enabledChanged) {
        for (const [key, entry] of Object.entries(usage)) {
          const [year, month, day] = key.split("-").map(Number);
          if (year === void 0 || month === void 0 || day === void 0) continue;
          const weekday = new Date(year, month - 1, day).getDay();
          const oldRule = schedule.rules.find((rule) => rule.days.includes(weekday));
          const newRule = rules.find((rule) => rule.days.includes(weekday));
          const retained = { ...entry, countingUntil: 0 };
          if (!oldRule || !newRule || oldRule.id !== newRule.id || oldRule.start !== newRule.start || oldRule.end !== newRule.end || oldRule.windowEnabled !== newRule.windowEnabled) {
            delete retained.closesAtOverride;
          }
          if (!oldRule || !newRule || oldRule.id !== newRule.id || oldRule.limitMinutes !== newRule.limitMinutes || oldRule.resetTime !== newRule.resetTime || oldRule.limitEnabled !== newRule.limitEnabled) {
            delete retained.limitOverrideMs;
          }
          usage[key] = retained;
        }
      }
      const next = { ...schedule, enabled: message.enabled, rules, usage };
      if (rulesChanged) delete next.legacyCarry;
      await webext.storage.local.set({ [SCHEDULE_KEY]: next });
      pendingUsage.length = 0;
      if (rulesChanged || enabledChanged) samples.clear();
      return next;
    }
    case "SCHEDULE_SAMPLE": {
      const tabId = sender?.tab?.id;
      if (tabId === void 0 || !schedule.enabled) return;
      const id = `${tabId}:${message.documentId}`;
      for (const [key, sample2] of samples) {
        if (now - sample2.at > MAX_SAMPLE_GAP_MS) samples.delete(key);
      }
      const previous = samples.get(id);
      const sample = { at: now, visible: message.visible, playing: message.playing };
      if (previous && previous.at < now && (previous.visible || previous.playing)) {
        pendingUsage.push({ start: previous.at, end: now, activity: previous });
      }
      samples.set(id, sample);
      const activeSamples = [...samples.values()].filter((cursor) => now - cursor.at < 2500);
      const next = updateCounting(chargePendingUsage(schedule), now, activeSamples);
      if (next !== schedule) await webext.storage.local.set({ [SCHEDULE_KEY]: next });
      pendingUsage.length = 0;
      return;
    }
    case "START_SCHEDULED_SESSION": {
      const decision = resolveScheduledStart(schedule, message.spec, now, message.choice);
      if (decision.kind !== "start") return decision;
      const state = await startSession2(
        message.spec,
        now,
        decision.endsAtMs,
        decision.schedule !== schedule ? decision.schedule : void 0
      );
      return { kind: "start", state };
    }
  }
}
function runScheduleMessage(message, sender, startSession2) {
  const next = pending.then(() => processMessage(message, sender, startSession2));
  pending = next.catch(() => void 0);
  return next;
}

// src/core/duration.ts
function formatApproxRemaining(remainingMs) {
  const totalSec = Math.max(0, Math.ceil(remainingMs / 1e3));
  if (totalSec === 0) return "0s";
  if (totalSec < 60) return `${totalSec}s`;
  const totalMin = totalSec / 60;
  if (totalMin < 59.5) {
    return `${Math.max(1, Math.round(totalMin))}m`;
  }
  const halfHours = Math.round(totalSec / 3600 * 2) / 2;
  const formatted = Number.isInteger(halfHours) ? String(halfHours) : halfHours.toFixed(1);
  return `${formatted}hr`;
}
function extractLengthSecondsFromHtml(html) {
  const match = html.match(/"lengthSeconds"\s*:\s*"(\d+)"/);
  if (!match?.[1]) return null;
  const parsed = Number.parseInt(match[1], 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

// src/core/types.ts
var DEFAULT_POLICY = {
  shortsMode: "escalatingNudge",
  shortsLockCutoffMinutes: 5,
  hideShortsNavButton: true,
  showShortDurationBadges: true,
  disableHoverPreviews: false,
  livestreams: "hide",
  unknownDuration: "hide",
  exceedAction: "hide",
  bufferSeconds: 15
};
var INITIAL_PERSISTED_STATE = {
  id: null,
  status: "idle",
  spec: null,
  startedAtMs: null,
  endsAtMs: null,
  pausedAtMs: null,
  pausedRemainingMs: null,
  allYouTubeClosedAtMs: null,
  lastExpiredNotice: null,
  autoplayOnboarding: "unseen",
  shortsLockedForSession: false,
  acknowledgedPrompts: {
    nudge_50: false,
    nudge_25: false
  },
  policy: { ...DEFAULT_POLICY }
};

// src/background/index.ts
var STATE_KEY = "ytTimeFitSessionState";
var SHORT_CACHE_KEY = "ytTimeFitShortDurationCache";
var EXPIRY_ALARM = "yt-timetube-session-expiry";
var BADGE_TICK_ALARM = "yt-timetube-badge-tick";
var SHORT_CACHE_TTL_MS = 7 * 24 * 60 * 6e4;
var EXPIRED_AUTO_RESET_MS = 1e4;
var expiredResetTimer = null;
var inflightShortFetches = /* @__PURE__ */ new Map();
async function loadState() {
  const result = await webext.storage.local.get(STATE_KEY);
  const stored = result[STATE_KEY];
  if (!stored) {
    return {
      ...INITIAL_PERSISTED_STATE,
      policy: { ...INITIAL_PERSISTED_STATE.policy },
      acknowledgedPrompts: { ...INITIAL_PERSISTED_STATE.acknowledgedPrompts }
    };
  }
  return {
    ...INITIAL_PERSISTED_STATE,
    ...stored,
    policy: { ...INITIAL_PERSISTED_STATE.policy, ...stored.policy ?? {} },
    acknowledgedPrompts: {
      ...INITIAL_PERSISTED_STATE.acknowledgedPrompts,
      ...stored.acknowledgedPrompts ?? {}
    }
  };
}
async function saveState(state, schedule) {
  const changes = { [STATE_KEY]: state };
  if (schedule) changes[SCHEDULE_KEY] = schedule;
  await webext.storage.local.set(changes);
  await syncAlarmsAndBadge(state);
}
async function syncAlarmsAndBadge(state) {
  await webext.alarms.clear(EXPIRY_ALARM);
  await webext.alarms.clear(BADGE_TICK_ALARM);
  const nowMs = Date.now();
  const remainingMs = computeRemainingMs(state, nowMs);
  if (state.status === "paused") {
    const label = remainingMs !== null ? formatApproxRemaining(remainingMs) : "II";
    await setBadge(label, "#d97706");
    return;
  }
  if (state.status === "active" && state.spec) {
    if (state.spec.mode === "maxLength") {
      await setBadge(formatApproxRemaining(state.spec.maxMinutes * 6e4), "#2563eb");
      return;
    }
    if (state.endsAtMs !== null && remainingMs !== null && remainingMs > 0) {
      webext.alarms.create(EXPIRY_ALARM, { when: state.endsAtMs });
      webext.alarms.create(BADGE_TICK_ALARM, { periodInMinutes: 1 });
      const label = formatApproxRemaining(remainingMs);
      await setBadge(label, remainingMs <= 5 * 6e4 ? "#ff0033" : "#0f766e");
      return;
    }
  }
  if (state.status === "expired") {
    await setBadge("0s", "#ff0033");
  } else {
    await setBadge("", "#0f766e");
  }
}
async function setBadge(text, color) {
  try {
    await webext.action?.setBadgeText({ text });
    if (text) {
      await webext.action?.setBadgeBackgroundColor({ color });
    }
  } catch {
  }
}
async function resolveShortDuration(videoId) {
  if (!/^[a-zA-Z0-9_-]{6,}$/.test(videoId)) return null;
  const existing = inflightShortFetches.get(videoId);
  if (existing) return existing;
  const task = (async () => {
    const cacheResult = await webext.storage.local.get(
      SHORT_CACHE_KEY
    );
    const cache = cacheResult[SHORT_CACHE_KEY] ?? {};
    const entry = cache[videoId];
    const now = Date.now();
    if (entry && now - entry.cachedAtMs < SHORT_CACHE_TTL_MS) {
      return entry.durationSeconds;
    }
    try {
      const resp = await fetch(`https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`, {
        credentials: "omit"
      });
      if (!resp.ok) return null;
      const html = await resp.text();
      const seconds = extractLengthSecondsFromHtml(html);
      if (seconds !== null) {
        const keys = Object.keys(cache);
        if (keys.length > 400) {
          keys.sort((a, b) => (cache[a]?.cachedAtMs ?? 0) - (cache[b]?.cachedAtMs ?? 0)).slice(0, keys.length - 300).forEach((k) => delete cache[k]);
        }
        cache[videoId] = { durationSeconds: seconds, cachedAtMs: now };
        await webext.storage.local.set({ [SHORT_CACHE_KEY]: cache });
      }
      return seconds;
    } catch {
      return null;
    } finally {
      inflightShortFetches.delete(videoId);
    }
  })();
  inflightShortFetches.set(videoId, task);
  return task;
}
async function finalizeExpiredAutoReset(state, nowMs) {
  const notice = state.spec ? { endedAtMs: state.endsAtMs ?? nowMs, lastSpec: state.spec } : state.lastExpiredNotice;
  const next = {
    ...state,
    id: null,
    status: "idle",
    spec: null,
    startedAtMs: null,
    endsAtMs: null,
    pausedAtMs: null,
    pausedRemainingMs: null,
    allYouTubeClosedAtMs: null,
    shortsLockedForSession: false,
    acknowledgedPrompts: { nudge_50: false, nudge_25: false },
    lastExpiredNotice: notice
  };
  await saveState(next);
  return next;
}
async function checkYouTubeTabsForExpiredReset() {
  const state = await loadState();
  if (state.status !== "expired") {
    if (expiredResetTimer !== null) {
      clearTimeout(expiredResetTimer);
      expiredResetTimer = null;
    }
    return;
  }
  let openYouTubeTabs = 0;
  try {
    const tabs = await webext.tabs.query({
      url: ["https://www.youtube.com/*", "https://m.youtube.com/*"]
    });
    openYouTubeTabs = tabs.length;
  } catch {
    return;
  }
  const nowMs = Date.now();
  if (openYouTubeTabs === 0) {
    if (state.allYouTubeClosedAtMs === null) {
      const stamped = { ...state, allYouTubeClosedAtMs: nowMs };
      await saveState(stamped);
    }
    if (expiredResetTimer !== null) clearTimeout(expiredResetTimer);
    const closedAt = state.allYouTubeClosedAtMs ?? nowMs;
    const waitMs = Math.max(0, EXPIRED_AUTO_RESET_MS - (nowMs - closedAt));
    expiredResetTimer = setTimeout(async () => {
      expiredResetTimer = null;
      const latest = await loadState();
      if (shouldAutoResetExpiredSession(latest, Date.now(), EXPIRED_AUTO_RESET_MS)) {
        try {
          const tabsNow = await webext.tabs.query({
            url: ["https://www.youtube.com/*", "https://m.youtube.com/*"]
          });
          if (tabsNow.length === 0) {
            await finalizeExpiredAutoReset(latest, Date.now());
          }
        } catch {
          await finalizeExpiredAutoReset(latest, Date.now());
        }
      }
    }, waitMs + 50);
  } else {
    if (expiredResetTimer !== null) {
      clearTimeout(expiredResetTimer);
      expiredResetTimer = null;
    }
    if (shouldAutoResetExpiredSession(state, nowMs, EXPIRED_AUTO_RESET_MS)) {
      await finalizeExpiredAutoReset(state, nowMs);
    } else if (state.allYouTubeClosedAtMs !== null) {
      await saveState({ ...state, allYouTubeClosedAtMs: null });
    }
  }
}
async function wakeAllYouTubeTabs() {
  try {
    const tabs = await webext.tabs.query({
      url: ["https://www.youtube.com/*", "https://m.youtube.com/*"]
    });
    await Promise.allSettled(
      tabs.filter((t) => typeof t.id === "number").map((t) => webext.tabs.sendMessage(t.id, { type: "WAKE_FROM_POPUP" }))
    );
  } catch {
  }
}
async function startSession(state, spec, nowMs, endsAtMs, schedule) {
  const next = {
    ...state,
    id: `sess_${nowMs}`,
    status: "active",
    spec,
    startedAtMs: nowMs,
    endsAtMs,
    pausedAtMs: null,
    pausedRemainingMs: null,
    allYouTubeClosedAtMs: null,
    lastExpiredNotice: null,
    shortsLockedForSession: false,
    acknowledgedPrompts: { nudge_50: false, nudge_25: false }
  };
  await saveState(next, schedule);
  await wakeAllYouTubeTabs();
  return next;
}
async function notifyYouTubeTabsOfPolicyUpdate(state) {
  try {
    const tabs = await webext.tabs.query({
      url: ["https://www.youtube.com/*", "https://m.youtube.com/*"]
    });
    await Promise.allSettled(
      tabs.filter((t) => typeof t.id === "number").map((t) => webext.tabs.sendMessage(t.id, { type: "POLICY_UPDATED", state }))
    );
  } catch {
  }
}
async function handleMessage(msg) {
  const state = await loadState();
  const nowMs = Date.now();
  switch (msg.type) {
    case "OPEN_SCHEDULE_SETTINGS":
      await webext.runtime.openOptionsPage();
      return {};
    case "GET_STATE": {
      if (shouldAutoResetExpiredSession(state, nowMs, EXPIRED_AUTO_RESET_MS)) {
        return finalizeExpiredAutoReset(state, nowMs);
      }
      if (state.status === "expired" && state.allYouTubeClosedAtMs !== null) {
        const kept = { ...state, allYouTubeClosedAtMs: null };
        await saveState(kept);
        return kept;
      }
      if (state.status === "active" && state.spec && state.spec.mode !== "maxLength" && state.endsAtMs !== null && state.endsAtMs <= nowMs) {
        const expired = { ...state, status: "expired", allYouTubeClosedAtMs: null };
        await saveState(expired);
        return expired;
      }
      await syncAlarmsAndBadge(state);
      return state;
    }
    case "EXTEND_SESSION": {
      if (state.status !== "active" && state.status !== "paused" && state.status !== "expired") {
        return state;
      }
      if (!state.spec || state.spec.mode === "maxLength") return state;
      const deltaMs = Math.max(1, msg.additionalMinutes) * 6e4;
      if (state.status === "paused") {
        const next2 = {
          ...state,
          pausedRemainingMs: (state.pausedRemainingMs ?? 0) + deltaMs
        };
        await saveState(next2);
        return next2;
      }
      const baseEnd = Math.max(nowMs, state.endsAtMs ?? nowMs);
      const next = {
        ...state,
        status: "active",
        endsAtMs: baseEnd + deltaMs,
        pausedAtMs: null,
        pausedRemainingMs: null
      };
      await saveState(next);
      return next;
    }
    case "EXTEND_SESSION_SECONDS": {
      if (state.status !== "active" && state.status !== "paused" && state.status !== "expired") {
        return state;
      }
      if (!state.spec || state.spec.mode === "maxLength") return state;
      const deltaMs = Math.max(1, Math.ceil(msg.additionalSeconds)) * 1e3;
      if (state.status === "paused") {
        const next2 = {
          ...state,
          pausedRemainingMs: (state.pausedRemainingMs ?? 0) + deltaMs
        };
        await saveState(next2);
        return next2;
      }
      const baseEnd = Math.max(nowMs, state.endsAtMs ?? nowMs);
      const next = {
        ...state,
        status: "active",
        endsAtMs: baseEnd + deltaMs,
        pausedAtMs: null,
        pausedRemainingMs: null
      };
      await saveState(next);
      return next;
    }
    case "PAUSE_TIMER": {
      if (state.status !== "active" || !state.spec || state.spec.mode === "maxLength" || state.endsAtMs === null) {
        return state;
      }
      const remaining2 = Math.max(0, state.endsAtMs - nowMs);
      const next = {
        ...state,
        status: "paused",
        pausedAtMs: nowMs,
        pausedRemainingMs: remaining2
      };
      await saveState(next);
      return next;
    }
    case "RESUME_TIMER": {
      if (state.status !== "paused" || state.pausedRemainingMs === null) {
        return state;
      }
      const pausedDurationMs = state.pausedAtMs !== null ? Math.max(0, nowMs - state.pausedAtMs) : 0;
      const next = {
        ...state,
        status: "active",
        startedAtMs: state.startedAtMs !== null ? state.startedAtMs + pausedDurationMs : nowMs,
        endsAtMs: nowMs + state.pausedRemainingMs,
        pausedAtMs: null,
        pausedRemainingMs: null
      };
      await saveState(next);
      return next;
    }
    case "STOP_SESSION": {
      const next = {
        ...state,
        id: null,
        status: "idle",
        spec: null,
        startedAtMs: null,
        endsAtMs: null,
        pausedAtMs: null,
        pausedRemainingMs: null,
        allYouTubeClosedAtMs: null,
        lastExpiredNotice: null,
        shortsLockedForSession: false,
        acknowledgedPrompts: { nudge_50: false, nudge_25: false }
      };
      await saveState(next);
      return next;
    }
    case "UPDATE_POLICY": {
      const next = {
        ...state,
        policy: { ...state.policy, ...msg.patch }
      };
      await saveState(next);
      await notifyYouTubeTabsOfPolicyUpdate(next);
      return next;
    }
    case "SET_AUTOPLAY_ONBOARDING": {
      const next = {
        ...state,
        autoplayOnboarding: msg.state
      };
      await saveState(next);
      return next;
    }
    case "ACK_SHORTS_PROMPT": {
      const next = {
        ...state,
        acknowledgedPrompts: {
          ...state.acknowledgedPrompts,
          [msg.stage]: true
        }
      };
      await saveState(next);
      return next;
    }
    case "LOCK_SHORTS_FOR_SESSION": {
      if (state.shortsLockedForSession) return state;
      const next = {
        ...state,
        shortsLockedForSession: true
      };
      await saveState(next);
      return next;
    }
    case "DISMISS_EXPIRED_NOTICE": {
      const next = { ...state, lastExpiredNotice: null };
      await saveState(next);
      return next;
    }
    case "SYNC_BADGE": {
      await syncAlarmsAndBadge(state);
      return { ok: true };
    }
    case "WAKE_FROM_POPUP": {
      await wakeAllYouTubeTabs();
      return state;
    }
    case "FETCH_SHORT_DURATION": {
      const durationSeconds = await resolveShortDuration(msg.videoId);
      return { videoId: msg.videoId, durationSeconds };
    }
  }
}
async function handleScheduleMessage(message, sender) {
  return runScheduleMessage(
    message,
    sender,
    async (spec, now, endsAtMs, schedule) => startSession(await loadState(), spec, now, endsAtMs, schedule)
  );
}
function bootBackgroundSessionRuntime() {
  webext.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || typeof message !== "object" || !("type" in message)) {
      return false;
    }
    if (["TRACK_ACTIVITY", "GET_STATISTICS", "CLEAR_STATISTICS", "SET_TRACKING", "OPEN_STATISTICS"].includes(String(message.type))) {
      void runTrackerMessage(message, _sender).then(sendResponse).catch(() => sendResponse({ error: "History storage is unavailable. Please retry." }));
      return true;
    }
    if (message.type === "GET_PREFERENCES" || message.type === "UPDATE_PREFERENCES" || message.type === "ADD_CHANNEL" || message.type === "REMOVE_CHANNEL" || message.type === "OPEN_PREFERENCES") {
      void runPreferencesMessage(message).then(sendResponse).catch((error) => sendResponse({ error: String(error) }));
      return true;
    }
    const request2 = message;
    const response = request2.type === "SAVE_SCHEDULE" || request2.type === "SCHEDULE_SAMPLE" || request2.type === "START_SCHEDULED_SESSION" ? handleScheduleMessage(request2, _sender) : handleMessage(request2);
    response.then((res) => sendResponse(res)).catch((err) => sendResponse({ error: String(err) }));
    return true;
  });
  webext.alarms.onAlarm.addListener(async (alarm) => {
    const state = await loadState();
    if (alarm.name === EXPIRY_ALARM) {
      if (state.status === "active" && state.endsAtMs !== null && state.endsAtMs <= Date.now()) {
        await saveState({ ...state, status: "expired" });
      }
    } else if (alarm.name === BADGE_TICK_ALARM) {
      await syncAlarmsAndBadge(state);
    }
  });
  webext.tabs.onRemoved?.addListener((tabId) => {
    void runTrackerMessage({ type: "TRACKER_TAB_CLOSED" }, { tab: { id: tabId } }).catch(() => void 0);
    checkYouTubeTabsForExpiredReset().catch(() => void 0);
  });
  webext.tabs.onUpdated?.addListener((_tabId, changeInfo) => {
    if (changeInfo.url || changeInfo.status === "complete") {
      checkYouTubeTabsForExpiredReset().catch(() => void 0);
    }
  });
  const rehydrate = () => {
    loadState().then(async (s) => {
      if (shouldAutoResetExpiredSession(s, Date.now(), EXPIRED_AUTO_RESET_MS)) {
        await finalizeExpiredAutoReset(s, Date.now());
      } else {
        await syncAlarmsAndBadge(s);
        await checkYouTubeTabsForExpiredReset();
      }
    }).catch(() => void 0);
  };
  webext.runtime.onInstalled?.addListener(rehydrate);
  webext.runtime.onStartup?.addListener(rehydrate);
  rehydrate();
}
bootBackgroundSessionRuntime();
export {
  bootBackgroundSessionRuntime
};
//# sourceMappingURL=background.js.map
