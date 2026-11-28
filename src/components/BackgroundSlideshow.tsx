import { useEffect, useMemo, useState } from 'react';
import { DEFAULT_SLIDE_URLS } from '../types/campaign';

interface BackgroundSlideshowProps {
  slideUrls: string[];
}

export function BackgroundSlideshow({ slideUrls }: BackgroundSlideshowProps) {
  const slides = useMemo(
    () => (slideUrls.length > 0 ? slideUrls : DEFAULT_SLIDE_URLS),
    [slideUrls]
  );

  const [activeIndex, setActiveIndex] = useState(0);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => setPrefersReducedMotion(media.matches);
    sync();
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, []);

  useEffect(() => {
    setActiveIndex(0);
  }, [slides]);

  // Preload only the upcoming slide in sequence
  useEffect(() => {
    if (slides.length <= 1) return;
    const nextIndex = (activeIndex + 1) % slides.length;
    const preloader = new Image();
    preloader.decoding = 'async';
    preloader.src = slides[nextIndex];
  }, [activeIndex, slides]);

  useEffect(() => {
    if (slides.length <= 1 || prefersReducedMotion) return;
    const timer = window.setInterval(() => {
      setActiveIndex((prev) => (prev + 1) % slides.length);
    }, 9000);
    return () => window.clearInterval(timer);
  }, [slides.length, prefersReducedMotion]);

  return (
    <div
      aria-hidden="true"
      className="fixed inset-0 z-0 pointer-events-none overflow-hidden select-none bg-[#FAF9F6]"
    >
      <div className="absolute inset-0 opacity-[0.18]">
        {slides.map((url, idx) => {
          const isCurrent = idx === activeIndex;
          const isNext = idx === (activeIndex + 1) % slides.length;
          // Lazy-mount off-screen slides beyond active + next
          if (!isCurrent && !isNext && slides.length > 2) {
            return null;
          }
          return (
            <img
              key={`${url}-${idx}`}
              src={url}
              alt=""
              loading={isCurrent ? 'eager' : 'lazy'}
              decoding="async"
              referrerPolicy="no-referrer"
              className={`absolute inset-0 w-full h-full object-cover ${
                prefersReducedMotion
                  ? ''
                  : 'transition-opacity duration-1000 ease-out'
              } ${isCurrent ? 'opacity-100' : 'opacity-0'} ${
                isCurrent && !prefersReducedMotion ? 'slideshow-zoom-active' : ''
              }`}
            />
          );
        })}
      </div>
      <div className="absolute inset-0 bg-[#FAF9F6]/15" />
    </div>
  );
}
