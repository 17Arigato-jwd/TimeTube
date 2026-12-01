export const VIDEO_CARD_SELECTORS = [
  'ytd-rich-item-renderer',
  'ytd-video-renderer',
  'ytd-compact-video-renderer',
  'ytd-grid-video-renderer',
  'yt-lockup-view-model',
  'ytm-shorts-lockup-view-model',
  'ytm-shorts-lockup-view-model-v2',
  'ytd-reel-item-renderer',
  'ytm-video-with-context-renderer',
  'ytm-compact-video-renderer',
].join(', ');

export function videoCards(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>(VIDEO_CARD_SELECTORS)].filter((card) => !card.querySelector(VIDEO_CARD_SELECTORS));
}
