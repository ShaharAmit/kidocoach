import { RefObject, useEffect, useState } from 'react';

export type VisibilityPosition = 'below' | 'visible' | 'above';

/** Where the element sits relative to the viewport: mostly visible, still below it, or scrolled past. */
export function useVisibility<T extends HTMLElement>(
  ref: RefObject<T | null>,
  threshold = 0.75
): VisibilityPosition {
  const [position, setPosition] = useState<VisibilityPosition>('below');

  useEffect(() => {
    const node = ref.current;
    if (!node || typeof IntersectionObserver === 'undefined') {
      return;
    }

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting && entry.intersectionRatio >= threshold) {
          setPosition('visible');
          return;
        }
        const rootTop = entry.rootBounds?.top ?? 0;
        setPosition(entry.boundingClientRect.top > rootTop ? 'below' : 'above');
      },
      { threshold: [0, 0.5, threshold, 1] }
    );

    observer.observe(node);
    return () => observer.disconnect();
  }, [ref, threshold]);

  return position;
}
