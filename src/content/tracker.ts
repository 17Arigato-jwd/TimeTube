import { normalizeTrackedItem, type TrackedItem } from '../core/tracker';
import { webext } from '../shared/webext';
export function identifyTrackedItem(path: string, search: string, title: string, live: boolean): TrackedItem | null {
  if (path === '/watch') return normalizeTrackedItem({ id: new URLSearchParams(search).get('v'), kind: live ? 'livestream' : 'video', title });
  for (const [pattern, kind] of [[/^\/shorts\/([^/]+)/, 'short'], [/^\/post\/([^/]+)/, 'post'], [/^\/playables?\/([^/]+)/, 'game']] as const) {
    const match = path.match(pattern);
    if (match) return normalizeTrackedItem({ id: match[1], kind, title });
  }
  return null;
}
export function startActivityTracker(getVideo: () => HTMLVideoElement | null): void {
  const documentId = crypto.randomUUID();
  let lastInput = Date.now();
  let lastSent = 0;
  let departed = false;
  let navigating = false;
  const sample = (leaving = false) => {
    lastSent = Date.now();
    const candidate = getVideo();
    const video = candidate?.closest('#movie_player, #shorts-player, ytd-reel-video-renderer[is-active]')
      ? candidate : null;
    const live = video?.duration === Infinity || Boolean(document.querySelector('.ytp-live-badge[disabled], .ytp-live-badge[aria-disabled="true"]'));
    const title = document.querySelector('ytd-watch-metadata h1, h1.title, ytd-reel-video-renderer[is-active] h2')?.textContent?.trim() || document.title.replace(/\s*-\s*YouTube$/, '');
    const item = identifyTrackedItem(location.pathname, location.search, title, live);
    const media = item && ['video', 'short', 'livestream'].includes(item.kind);
    const ad = Boolean(video?.closest('.ad-showing'));
    const active = !leaving && !departed && !navigating && !!item && (media
      ? Boolean(video && !video.paused && !video.ended && !video.seeking && video.readyState >= 3 && !ad)
      : !document.hidden && document.hasFocus() && Date.now() - lastInput < 60_000);
    void webext.runtime.sendMessage({ type: 'TRACK_ACTIVITY', documentId, item, active, visible: !document.hidden && !leaving }).catch(() => undefined);
  };
  const heartbeat = window.setInterval(() => { if (!departed) sample(); }, 2000);
  for (const name of ['pointerdown', 'keydown', 'wheel', 'touchstart']) document.addEventListener(name, () => { lastInput = Date.now(); }, { passive: true });
  for (const name of ['playing', 'pause', 'waiting', 'seeking', 'seeked', 'ended']) {
    document.addEventListener(name, (event) => { if (event.target === getVideo()) sample(); }, true);
  }
  document.addEventListener('timeupdate', (event) => { if (event.target === getVideo() && Date.now() - lastSent >= 2000) sample(); }, true);
  document.addEventListener('visibilitychange', () => sample());
  window.addEventListener('focus', () => sample());
  window.addEventListener('blur', () => sample());
  window.addEventListener('yt-navigate-start', () => { navigating = true; sample(true); });
  window.addEventListener('yt-navigate-finish', () => { navigating = false; sample(); });
  window.addEventListener('popstate', () => { navigating = false; sample(); });
  window.addEventListener('pagehide', (event) => { sample(true); departed = true; if (!event.persisted) clearInterval(heartbeat); });
  window.addEventListener('pageshow', () => { departed = false; sample(); });
  sample();
}
