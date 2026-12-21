import { Suspense, useEffect, useRef, useState, type ReactNode } from 'react';

export default function DeferredFeatureVisual({ children, collaboration = false, tour = false }: {
  children: ReactNode; collaboration?: boolean; tour?: boolean;
}) {
  const container = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const element = container.current;
    if (!element) return;
    if (!('IntersectionObserver' in window)) { setReady(true); return; }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        setReady(true);
        observer.disconnect();
      }
    }, { rootMargin: '200px 0px' });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return <div ref={container} className="feature-deferred-visual" data-collaboration={collaboration || undefined} data-tour={tour || undefined}>
    {ready && <Suspense fallback={null}>{children}</Suspense>}
  </div>;
}
