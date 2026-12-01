import { extractShortIdFromHref, formatDurationBadge } from '../core/duration';

const SHORT_CARD = 'ytm-shorts-lockup-view-model, ytm-shorts-lockup-view-model-v2, ytd-reel-item-renderer';

export function createShortBadges(
  durations: Map<string, number>,
  resolve: (id: string) => Promise<number | null>,
  changed: () => void,
) {
  const pending = new Set<string>();
  const retryAfter = new Map<string, number>();
  let enabled = false;
  let resolving = false;
  let observing = new WeakSet<Element>();
  const idOf = (card: Element) => extractShortIdFromHref(card.querySelector('a[href*="/shorts/"]')?.getAttribute('href') ?? '');
  const render = (card: HTMLElement, id: string, seconds: number) => {
    if (!enabled || !card.isConnected || idOf(card) !== id) return;
    const thumb = card.querySelector<HTMLElement>('.shortsLockupViewModelHostThumbnailContainer, a[href*="/shorts/"]') ?? card;
    let badge = thumb.querySelector<HTMLElement>('.yt-timefit-short-duration');
    if (!badge) {
      thumb.classList.add('yt-timefit-badge-host');
      badge = document.createElement('span');
      badge.className = 'yt-timefit-short-duration';
      thumb.append(badge);
    }
    const label = formatDurationBadge(seconds);
    if (badge.textContent !== label) badge.textContent = label;
    badge.dataset.videoId = id;
    badge.setAttribute('aria-label', `Short duration ${label}`);
  };
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting || !resolving) continue;
      const card = entry.target as HTMLElement;
      observer.unobserve(card);
      observing.delete(card);
      const id = idOf(card);
      if (!id) continue;
      const cached = durations.get(id);
      if (cached !== undefined) { render(card, id, cached); continue; }
      if (pending.has(id) || (retryAfter.get(id) ?? 0) > Date.now()) continue;
      pending.add(id);
      void resolve(id).then((seconds) => {
        if (seconds !== null && Number.isFinite(seconds) && seconds > 0) {
          durations.set(id, seconds);
          if (durations.size > 500) durations.delete(durations.keys().next().value!);
          retryAfter.delete(id);
          render(card, id, seconds);
          changed();
        } else retryAfter.set(id, Date.now() + 60_000);
      }).catch(() => retryAfter.set(id, Date.now() + 60_000)).finally(() => {
        pending.delete(id);
        if (retryAfter.size > 500) retryAfter.delete(retryAfter.keys().next().value!);
      });
    }
  }, { rootMargin: '200px' });
  return {
    scan(show: boolean, filterActive: boolean) {
      enabled = show;
      resolving = show || filterActive;
      if (!show) {
        document.querySelectorAll('.yt-timefit-short-duration').forEach((el) => el.remove());
        document.querySelectorAll('.yt-timefit-badge-host').forEach((el) => el.classList.remove('yt-timefit-badge-host'));
      }
      if (!resolving) { observer.disconnect(); observing = new WeakSet(); return; }
      const cards = new Set<HTMLElement>();
      for (const link of document.querySelectorAll<HTMLAnchorElement>('a[href*="/shorts/"]')) {
        const card = link.closest<HTMLElement>(SHORT_CARD) ?? link.closest<HTMLElement>('ytd-rich-item-renderer, yt-lockup-view-model') ?? link;
        if (card === link) continue;
        cards.add(card);
      }
      for (const card of cards) {
        const id = idOf(card);
        if (!id) continue;
        card.querySelectorAll<HTMLElement>('.yt-timefit-short-duration').forEach((badge) => {
          if (badge.dataset.videoId !== id) badge.remove();
        });
        const cached = durations.get(id);
        if (cached !== undefined) render(card, id, cached);
        else if (!observing.has(card) && !pending.has(id) && (retryAfter.get(id) ?? 0) <= Date.now()) {
          observing.add(card);
          observer.observe(card);
        }
      }
    },
    disconnect() { observer.disconnect(); observing = new WeakSet(); enabled = resolving = false; },
  };
}
