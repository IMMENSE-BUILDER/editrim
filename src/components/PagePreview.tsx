import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { DesignSize, El, Page } from '../lib/types';
import { animState } from '../lib/animation';
import { buildMorphPlan } from '../lib/morph';
import { safeHref } from '../lib/safeUrl';
import { ElementView, PageBackground } from './ElementView';

export function PagePreview({
  page,
  size,
  className = '',
  ariaLabel,
  time,
  interactiveLinks,
  onNavigatePage,
  morphFrom,
}: {
  page: Page;
  size: DesignSize;
  className?: string;
  ariaLabel?: string;
  time?: number;
  interactiveLinks?: boolean;
  onNavigatePage?: (pageId: string) => void;
  morphFrom?: Page | null;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    if (node.clientWidth > 0) setWidth(node.clientWidth);
    const ro = new ResizeObserver(entries => {
      const w = entries[0]?.contentRect.width ?? 0;
      setWidth(w);
    });
    ro.observe(node);
    return () => ro.disconnect();
  }, []);

  const scale = width ? width / size.width : 0;

  const morphPlan = useMemo(() => {
    if (!morphFrom || morphFrom.id === page.id) return null;
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      return null;
    }
    return buildMorphPlan(morphFrom, page);
  }, [morphFrom, page]);

  return (
    <div
      ref={ref}
      className={`page-preview ${className}`}
      style={{ aspectRatio: `${size.width} / ${size.height}` }}
      aria-label={ariaLabel}
      role={ariaLabel ? 'img' : undefined}
    >
      {scale > 0 && (
        <div
          className="page-preview-scaler"
          style={{ width: size.width, height: size.height, transform: `scale(${scale})` }}
        >
          <PageBackground bg={page.background} />
          {morphPlan && morphPlan.exited.map(ex => (
            <ExitingElement key={`exit-${morphFrom?.id}-${page.id}-${ex.id}`} el={ex} page={morphFrom!} />
          ))}
          {page.elements.map(el => (
            <PreviewElement
              key={el.id}
              el={el}
              page={page}
              time={time}
              interactiveLinks={interactiveLinks}
              onNavigatePage={onNavigatePage}
              morphPrev={morphPlan?.matched.get(el.id)}
              morphEntered={morphPlan ? morphPlan.entered.has(el.id) : false}
              morphEpoch={morphFrom?.id}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function ExitingElement({ el, page }: { el: El; page: Page }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node || typeof node.animate !== 'function') return;
    const anim = node.animate(
      [
        { opacity: el.opacity ?? 1, transform: `rotate(${el.rotation}deg) scale(1)` },
        { opacity: 0, transform: `rotate(${el.rotation}deg) scale(0.95)` },
      ],
      { duration: 300, easing: 'cubic-bezier(0.32, 0, 0.67, 1)', fill: 'forwards' },
    );
    return () => anim.cancel();
  }, [el.opacity, el.rotation]);

  return (
    <div
      ref={ref}
      style={{
        position: 'absolute',
        left: el.x,
        top: el.y,
        width: el.w,
        height: el.h,
        pointerEvents: 'none',
      }}
    >
      <ElementView el={el} page={page} />
    </div>
  );
}

function PreviewElement({
  el,
  page,
  time,
  interactiveLinks,
  onNavigatePage,
  morphPrev,
  morphEntered,
  morphEpoch,
}: {
  el: El;
  page: Page;
  time?: number;
  interactiveLinks?: boolean;
  onNavigatePage?: (pageId: string) => void;
  morphPrev?: El;
  morphEntered?: boolean;
  morphEpoch?: string;
}) {
  const elRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const node = elRef.current;
    if (!node || !morphEpoch || typeof node.animate !== 'function') return;
    if (morphPrev) {
      const prevCx = morphPrev.x + morphPrev.w / 2;
      const prevCy = morphPrev.y + morphPrev.h / 2;
      const nextCx = el.x + el.w / 2;
      const nextCy = el.y + el.h / 2;
      const dx = prevCx - nextCx;
      const dy = prevCy - nextCy;
      const sx = morphPrev.w / Math.max(1, el.w);
      const sy = morphPrev.h / Math.max(1, el.h);
      const anim = node.animate(
        [
          {
            transform: `translate3d(${dx}px, ${dy}px, 0) rotate(${morphPrev.rotation}deg) scale(${sx}, ${sy})`,
            opacity: morphPrev.opacity ?? 1,
          },
          {
            transform: `translate3d(0px, 0px, 0) rotate(${el.rotation}deg) scale(1, 1)`,
            opacity: el.opacity ?? 1,
          },
        ],
        {
          duration: 580,
          easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
        },
      );
      return () => anim.cancel();
    }
    if (morphEntered) {
      const anim = node.animate(
        [
          { opacity: 0, transform: `rotate(${el.rotation}deg) scale(0.95)` },
          { opacity: el.opacity ?? 1, transform: `rotate(${el.rotation}deg) scale(1)` },
        ],
        {
          duration: 420,
          delay: 110,
          easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
          fill: 'backwards',
        },
      );
      return () => anim.cancel();
    }
  }, [morphEpoch, morphPrev, morphEntered, el.x, el.y, el.w, el.h, el.rotation, el.opacity]);

  if (el.hidden) return null;
  const a = time !== undefined ? animState(el, time, page.duration ?? 5) : null;
  const renderedEl: El =
    a?.chars !== undefined && el.type === 'text' ? { ...el, text: el.text.slice(0, a.chars) } : el;
  const baseFilter =
    el.type === 'image' || el.type === 'icon'
      ? el.shadow
        ? `drop-shadow(${el.shadow.x}px ${el.shadow.y}px ${el.shadow.blur}px ${el.shadow.color})`
        : ''
      : '';
  const blurFilter = a && a.blur > 0.1 ? `blur(${a.blur.toFixed(1)}px)` : '';
  const filter = [baseFilter, blurFilter].filter(Boolean).join(' ') || undefined;
  const clipPath = a && a.clipX < 0.999 ? `inset(0 ${((1 - a.clipX) * 100).toFixed(2)}% 0 0)` : undefined;
  const opacity = (el.opacity ?? 1) * (a ? a.opacity : 1);
  const transform = a
    ? `translate(${a.dx}px, ${a.dy}px) rotate(${el.rotation + a.rotate}deg) scale(${a.scale})`
    : `rotate(${el.rotation}deg)`;

  return (
    <div
      ref={elRef}
      style={{
        position: 'absolute',
        left: el.x,
        top: el.y,
        width: el.w,
        height: el.h,
        transform,
        opacity,
        filter,
        clipPath,
      }}
    >
      <ElementView el={renderedEl} page={page} />
      {interactiveLinks && el.link && (el.link.url || el.link.pageId) && (() => {
        if (el.link.pageId && onNavigatePage) {
          return (
            <button
              type="button"
              className="pv-link-hit"
              onClick={() => onNavigatePage(el.link!.pageId!)}
              aria-label="Go to page"
            />
          );
        }
        const safeUrl = safeHref(el.link.url);
        if (!safeUrl) return null;
        return (
          <a
            href={safeUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="pv-link-hit"
            aria-label={`Open ${safeUrl}`}
          />
        );
      })()}
    </div>
  );
}
