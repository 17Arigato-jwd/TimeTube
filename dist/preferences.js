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

// src/shared/webext.ts
var rawApi = globalThis.browser ?? globalThis.chrome;
var webext = rawApi;

// src/shared/preferences.ts
async function updatePreferences(patch) {
  const result = await webext.runtime.sendMessage({ type: "UPDATE_PREFERENCES", patch });
  if ("error" in result) throw new Error(result.error);
  return normalizePreferences(result);
}
function watchPreferences(render) {
  let changed = false;
  let alive = true;
  const listener = (changes, area) => {
    if (area === "local" && changes[PREFERENCES_KEY]) {
      changed = true;
      render(normalizePreferences(changes[PREFERENCES_KEY].newValue));
    }
  };
  webext.storage.onChanged.addListener(listener);
  void webext.storage.local.get(PREFERENCES_KEY).then((stored) => {
    if (!changed && alive) render(normalizePreferences(stored[PREFERENCES_KEY]));
  }).catch(() => {
    if (!changed && alive) render(normalizePreferences(null));
  });
  return () => {
    alive = false;
    webext.storage.onChanged.removeListener(listener);
  };
}

// src/options/preferences.ts
var status = document.querySelector("#settings-status");
var only = document.querySelector("#allowlist-only");
async function send(message) {
  const result = await webext.runtime.sendMessage(message);
  if (result?.error) throw new Error(result.error);
}
watchPreferences((prefs) => {
  only.checked = prefs.allowlistOnly;
  document.querySelectorAll("[data-focus]").forEach((input) => {
    input.checked = Boolean(prefs[input.dataset.focus]);
  });
  for (const list of ["allowlist", "blocklist"]) {
    const root = document.getElementById(list);
    root.replaceChildren();
    if (!prefs[list].length) root.textContent = "No channels added.";
    for (const channel of prefs[list]) {
      const item = document.createElement("li");
      const label = document.createElement("span");
      label.textContent = `${channel.name} (${channel.key})`;
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "Remove";
      remove.setAttribute("aria-label", `Remove ${channel.name} from ${list}`);
      remove.addEventListener("click", async () => {
        remove.disabled = true;
        try {
          await send({ type: "REMOVE_CHANNEL", list, key: channel.key });
          status.textContent = "Channel removed.";
        } catch {
          status.textContent = "Could not remove channel. Try again.";
          remove.disabled = false;
        }
      });
      item.append(label, remove);
      root.append(item);
    }
  }
});
only.addEventListener("change", async () => {
  only.disabled = true;
  try {
    await updatePreferences({ allowlistOnly: only.checked });
    status.textContent = "Saved.";
  } catch {
    status.textContent = "Could not save. Try again.";
    only.checked = !only.checked;
  } finally {
    only.disabled = false;
  }
});
document.getElementById("channel-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const input = document.querySelector("#channel-input");
  const key = channelKey(input.value);
  if (!key) {
    status.textContent = "Enter a YouTube /channel/ URL, channel ID, or @handle.";
    return;
  }
  const button = document.querySelector("#channel-form button");
  button.disabled = true;
  try {
    await send({ type: "ADD_CHANNEL", list: document.getElementById("channel-list").value, channel: { key, name: key, aliases: [key] } });
    input.value = "";
    status.textContent = "Channel added.";
  } catch {
    status.textContent = "Could not add channel. Check the 200-channel limit and retry.";
  } finally {
    button.disabled = false;
  }
});
for (const input of document.querySelectorAll("[data-focus]")) {
  input.addEventListener("change", async () => {
    input.disabled = true;
    const message = document.getElementById("layout-status");
    try {
      await updatePreferences({ [input.dataset.focus]: input.checked });
      message.textContent = "Layout saved.";
    } catch {
      input.checked = !input.checked;
      message.textContent = "Could not save layout. Try again.";
    } finally {
      input.disabled = false;
    }
  });
}
//# sourceMappingURL=preferences.js.map
