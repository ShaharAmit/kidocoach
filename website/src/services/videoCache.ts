const VIDEO_CACHE_NAME = 'kidocoach-video-cache-v1';

export type CachedVideoSource = {
  src: string;
  release?: () => void;
};

let legacyCachePurged = false;

/**
 * Earlier builds copied the whole welcome video into the Cache API on every first visit (an extra
 * ~4 MB download on mobile). Hosting already serves media with `max-age=86400`, so the browser's
 * HTTP cache covers return visits; drop the old copy once.
 */
function purgeLegacyCache(): void {
  if (legacyCachePurged || typeof window === 'undefined' || typeof window.caches === 'undefined') return;
  legacyCachePurged = true;
  void window.caches.delete(VIDEO_CACHE_NAME).catch(() => undefined);
}

/** Images stream from the network and use the browser's HTTP cache. */
export async function getCachedImageSource(url: string): Promise<CachedVideoSource> {
  purgeLegacyCache();
  return { src: url };
}

/**
 * Videos stream from the network (range requests), so nothing is downloaded until the visitor
 * plays them; the browser's HTTP cache serves return visits.
 */
export async function getCachedVideoSource(url: string): Promise<CachedVideoSource> {
  purgeLegacyCache();
  return { src: url };
}

const POSTER_LS_PREFIX = 'kidocoach:poster:v1:';

function getPosterLsKey(stableVideoUrl: string): string {
  return POSTER_LS_PREFIX + stableVideoUrl;
}

/**
 * Synchronous localStorage check for a cached poster frame.
 * Call this before rendering to avoid a second render flash.
 */
export function getPosterFromCache(stableVideoUrl: string): string {
  if (typeof window === 'undefined') return '';
  const lsKey = POSTER_LS_PREFIX + stableVideoUrl;
  try {
    const cached = window.localStorage.getItem(lsKey);
    if (cached && cached.startsWith('data:image/')) return cached;
  } catch { /* ignore */ }
  return '';
}

/**
 * Extract a JPEG first-frame from a video src (blob or https URL).
 * Result is cached in localStorage keyed by the stable video URL.
 * Returns empty string on failure — caller should handle gracefully.
 */
export function extractPosterFrame(videoSrc: string, stableVideoUrl: string): Promise<string> {
  if (!videoSrc || typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve('');
  }

  const lsKey = getPosterLsKey(stableVideoUrl);
  try {
    const cached = window.localStorage.getItem(lsKey);
    if (cached && cached.startsWith('data:image/')) return Promise.resolve(cached);
  } catch { /* ignore */ }

  return new Promise<string>((resolve) => {
    let settled = false;

    function finish(result: string) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { v.removeAttribute('src'); v.load(); } catch { /* ignore */ }
      resolve(result);
    }

    const timer = setTimeout(() => finish(''), 5000);

    const v = document.createElement('video');
    v.muted = true;
    v.setAttribute('playsinline', '');
    v.preload = 'metadata';

    v.addEventListener('loadeddata', () => {
      // Seek slightly past 0 — iOS won't paint frame 0 without seeking
      v.currentTime = 0.05;
    }, { once: true });

    v.addEventListener('seeked', () => {
      try {
        const W = 240;
        const H = v.videoWidth > 0 ? Math.round(W * v.videoHeight / v.videoWidth) : 426;
        const canvas = document.createElement('canvas');
        canvas.width = W;
        canvas.height = H;
        const ctx = canvas.getContext('2d');
        if (!ctx) { finish(''); return; }
        ctx.drawImage(v, 0, 0, W, H);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
        // A real frame compresses to >2 KB; blank/black frames are much smaller
        if (dataUrl.length > 3000) {
          try { window.localStorage.setItem(lsKey, dataUrl); } catch { /* quota */ }
          finish(dataUrl);
        } else {
          finish('');
        }
      } catch {
        finish('');
      }
    }, { once: true });

    v.addEventListener('error', () => finish(''), { once: true });
    v.src = videoSrc;
  });
}
