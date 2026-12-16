import { useCallback, useEffect, useRef, useState } from 'react';
import type React from 'react';
import { GlassButtonGroup, GlassButtonGroupItem, GlassButtonGroupSeparator, GlassCard } from '@/components/liquid-glass';
import { EditrimIcon } from '../components/EditrimIcon';

import type { CanvasComment, El, GridElement, ImageElement, MockupElement, Page, Point, Rect, ShapeKind, TableElement } from '../lib/types';
import type { Design } from '../lib/types';
import { PageBackground, ElementView } from '../components/ElementView';
import { TableEditor } from './TableEditor';
import { createDrawing, createImage } from './factory';
import type { DrawSettings } from './Panels';
import { pointsToStrokePath } from '../lib/rich/drawing';
import { FONT_CSS_STACK } from '../lib/fonts';
import { paintToCss } from '../lib/render';
import { measureTextHeight } from '../lib/render';
import { animState } from '../lib/animation';
import { clamp, rotatePoint, rotatedBBox, round, uid, unionRect } from '../lib/utils';

type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

const HANDLES: { id: Handle; x: number; y: number }[] = [
  { id: 'nw', x: 0, y: 0 },
  { id: 'n', x: 50, y: 0 },
  { id: 'ne', x: 100, y: 0 },
  { id: 'e', x: 100, y: 50 },
  { id: 'se', x: 100, y: 100 },
  { id: 's', x: 50, y: 100 },
  { id: 'sw', x: 0, y: 100 },
  { id: 'w', x: 0, y: 50 },
];

const HANDLE_ANGLES: Record<Handle, number> = {
  n: 0,
  ne: 45,
  e: 90,
  se: 135,
  s: 180,
  sw: 225,
  w: 270,
  nw: 315,
};

const cursorForHandle = (dir: Handle, rotation = 0): string => {
  const angle = (((HANDLE_ANGLES[dir] + rotation) % 180) + 180) % 180;
  if (angle < 22.5 || angle >= 157.5) return 'ns-resize';
  if (angle < 67.5) return 'nesw-resize';
  if (angle < 112.5) return 'ew-resize';
  return 'nwse-resize';
};

export type ViewPrefs = {
  rulers: boolean;
  margins: boolean;
  bleed: boolean;
  guides: boolean;
  grid?: boolean;
  snap?: boolean;
};

type Props = {
  design: Design;
  page: Page;
  selectedIds: string[];
  setSelectedIds: (ids: string[]) => void;
  editingId: string | null;
  setEditingId: (id: string | null) => void;
  updateElements: (updates: Record<string, Partial<El>>, opts?: { transient?: boolean; merge?: string }) => void;
  pushHistory: () => void;
  comments?: CanvasComment[];
  drawMode?: boolean;
  drawSettings?: DrawSettings;
  viewPrefs?: ViewPrefs;
  onSetGuides?: (guides: { x: number[]; y: number[] }) => void;
  onAddElements?: (els: El[]) => void;
  onRemoveElement?: (id: string) => void;
  onDropAsset?: (file: File) => Promise<string | null>;
  onElementContextMenu?: (e: React.MouseEvent, el: El) => void;
  onCanvasContextMenu?: (e: React.MouseEvent, point: Point) => void;
  onCommentClick?: (target: { elementId?: string; x: number; y: number }) => void;
  onOpenShortcuts?: () => void;
  onTransformingChange?: (active: boolean) => void;
  croppingId?: string | null;
  setCroppingId?: (id: string | null) => void;
  onCloneForDrag?: (ids: string[]) => El[];
  previewTime?: number | null;
  onOpenCommand?: () => void;
};

type View = { zoom: number; pan: Point };

const isTypingTarget = (t: EventTarget | null) => {
  const el = t as HTMLElement | null;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
};

/** Screen-space slop before a drag starts. */
const MARQUEE_THRESHOLD = 4;
const MOVE_THRESHOLD = 4;

const rectFromPoints = (a: Point, b: Point): Rect => {
  const x1 = Math.min(a.x, b.x);
  const y1 = Math.min(a.y, b.y);
  const x2 = Math.max(a.x, b.x);
  const y2 = Math.max(a.y, b.y);
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
};

const rectsIntersect = (a: Rect, b: Rect) =>
  a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

/**
 * The two tightest gaps between a moving box and its neighbours: one
 * horizontal, one vertical. Returned in page coordinates, labelled in page
 * units, capped at 320px so distant elements don't shout.
 */
function measureGaps(moving: Rect, others: Rect[]) {
  let bestH: { gap: number; x: number; y: number } | null = null;
  let bestV: { gap: number; x: number; y: number } | null = null;

  for (const other of others) {
    const vOverlap = Math.min(moving.y + moving.h, other.y + other.h) - Math.max(moving.y, other.y);
    if (vOverlap > 1) {
      const right = other.x - (moving.x + moving.w);
      const left = moving.x - (other.x + other.w);
      const gap = right >= 0 ? right : left >= 0 ? left : -1;
      if (gap > 2 && gap <= 320 && (!bestH || gap < bestH.gap)) {
        bestH = {
          gap,
          x: right >= 0 ? (moving.x + moving.w + other.x) / 2 : (other.x + other.w + moving.x) / 2,
          y: Math.max(moving.y, other.y) + vOverlap / 2,
        };
      }
    }

    const hOverlap = Math.min(moving.x + moving.w, other.x + other.w) - Math.max(moving.x, other.x);
    if (hOverlap > 1) {
      const below = other.y - (moving.y + moving.h);
      const above = moving.y - (other.y + other.h);
      const gap = below >= 0 ? below : above >= 0 ? above : -1;
      if (gap > 2 && gap <= 320 && (!bestV || gap < bestV.gap)) {
        bestV = {
          gap,
          x: Math.max(moving.x, other.x) + hOverlap / 2,
          y: below >= 0 ? (moving.y + moving.h + other.y) / 2 : (other.y + other.h + moving.y) / 2,
        };
      }
    }
  }

  const out: { id: string; x: number; y: number; label: string; vertical: boolean }[] = [];
  if (bestH) out.push({ id: 'h', x: bestH.x, y: bestH.y, label: `${Math.round(bestH.gap)}`, vertical: false });
  if (bestV) out.push({ id: 'v', x: bestV.x, y: bestV.y, label: `${Math.round(bestV.gap)}`, vertical: true });
  return out;
}

export function Canvas({
  design,
  page,
  selectedIds,
  setSelectedIds,
  editingId,
  setEditingId,
  updateElements,
  pushHistory,
  comments = [],
  drawMode = false,
  drawSettings,
  viewPrefs = { rulers: false, margins: false, bleed: false, guides: true, grid: true, snap: true },
  onSetGuides,
  onAddElements,
  onRemoveElement,
  onDropAsset,
  onElementContextMenu,
  onCanvasContextMenu,
  onCommentClick,
  onOpenShortcuts,
  onTransformingChange,
  croppingId = null,
  setCroppingId,
  onCloneForDrag,
  previewTime = null,
  onOpenCommand,
}: Props) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>({ zoom: 0.5, pan: { x: 0, y: 0 } });
  const [zoomMenuOpen, setZoomMenuOpen] = useState(false);

  useEffect(() => {
    if (!zoomMenuOpen) return;
    const close = () => setZoomMenuOpen(false);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setZoomMenuOpen(false);
    };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [zoomMenuOpen]);
  const [space, setSpace] = useState(false);
  const [panning, setPanning] = useState(false);
  const [transforming, setTransformingState] = useState(false);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [guides, setGuides] = useState<{ x: number | null; y: number | null }>({ x: null, y: null });
  const [gaps, setGaps] = useState<{ id: string; x: number; y: number; label: string; vertical: boolean }[]>([]);
  const [hint, setHint] = useState<{ text: string; x: number; y: number } | null>(null);
  const [marquee, setMarquee] = useState<Rect | null>(null);
  const [dropTarget, setDropTarget] = useState<{ id: string; kind: 'image' | 'grid' | 'mockup'; label: string } | null>(null);
  const [pageDragOver, setPageDragOver] = useState(false);
  const [liveStroke, setLiveStroke] = useState<[number, number, number][] | null>(null);
  const [snapReady, setSnapReady] = useState(false);
  const drawPtsRef = useRef<[number, number, number][]>([]);
  const holdTimerRef = useRef<number | null>(null);
  const marqueeCleanup = useRef<(() => void) | null>(null);
  const fittedFor = useRef('');
  const [isFullscreen, setIsFullscreen] = useState(false);

  const setTransforming = useCallback((active: boolean) => {
    setTransformingState(active);
    onTransformingChange?.(active);
  }, [onTransformingChange]);

  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    } else {
      const target = viewportRef.current?.closest('.ed-canvas-area') ?? viewportRef.current;
      void target?.requestFullscreen?.().catch(() => {});
    }
  }, []);

  const size = design.size;

  const fit = useCallback(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const vw = vp.clientWidth;
    const vh = vp.clientHeight;
    if (!vw || !vh) return;
    const insetX = vw < 700 ? 32 : 110;
    const insetY = vh < 700 ? 40 : 100;
    const z = clamp(Math.min((vw - insetX) / size.width, (vh - insetY) / size.height), 0.04, 1.4);
    setView({ zoom: z, pan: { x: (vw - size.width * z) / 2, y: (vh - size.height * z) / 2 } });
  }, [size.width, size.height]);

  useEffect(() => {
    const key = `${size.width}x${size.height}`;
    if (fittedFor.current === key) return;
    fittedFor.current = key;
    const id = requestAnimationFrame(fit);
    return () => {
      cancelAnimationFrame(id);
      if (fittedFor.current === key) fittedFor.current = '';
    };
  }, [fit, size.width, size.height]);

  useEffect(() => {
    const onResize = () => {
      // keep the design visible when the window changes dramatically
      fit();
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('editrim:fit', onResize as EventListener);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('editrim:fit', onResize as EventListener);
    };
  }, [fit]);

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !isTypingTarget(e.target)) {
        e.preventDefault();
        setSpace(true);
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpace(false);
    };
    const blur = () => setSpace(false);
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
    };
  }, []);

  const toPage = (clientX: number, clientY: number): Point => {
    const r = pageRef.current?.getBoundingClientRect();
    if (!r || !view.zoom) return { x: 0, y: 0 };
    return { x: (clientX - r.left) / view.zoom, y: (clientY - r.top) / view.zoom };
  };

  // A marquee can be interrupted by unmount (route change, page switch) — drop its listeners.
  useEffect(
    () => () => {
      marqueeCleanup.current?.();
      marqueeCleanup.current = null;
    },
    [],
  );

  /* ---------- marquee selection ---------- */
  const startMarquee = (e: React.PointerEvent) => {
    const startClient = { x: e.clientX, y: e.clientY };
    const start = toPage(e.clientX, e.clientY);
    const additive = e.shiftKey;
    const baseSelection = selectedIds;
    let active = false;

    const cleanup = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('keydown', onKey, true);
      if (marqueeCleanup.current === cleanup) marqueeCleanup.current = null;
      setMarquee(null);
    };

    const cancel = () => {
      active = false;
      cleanup();
    };

    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      ev.preventDefault();
      // Editor.tsx clears the selection on Escape — cancel the marquee first.
      ev.stopImmediatePropagation();
      cancel();
    };

    const move = (ev: PointerEvent) => {
      if (!active && Math.hypot(ev.clientX - startClient.x, ev.clientY - startClient.y) < MARQUEE_THRESHOLD) return;
      if (!active) {
        active = true;
        setTransforming(true);
      }
      setMarquee(rectFromPoints(start, toPage(ev.clientX, ev.clientY)));
    };

    const up = (ev: PointerEvent) => {
      const wasActive = active;
      const point = toPage(ev.clientX, ev.clientY);
      cleanup();
      if (wasActive) setTransforming(false);
      if (!wasActive) {
        // A plain click on the page or margin deselects.
        setSelectedIds([]);
        return;
      }
      const rect = rectFromPoints(start, point);
      const hits = page.elements
        .filter(el => !el.hidden && !el.locked && rectsIntersect(rotatedBBox(el), rect))
        .map(el => el.id);
      setSelectedIds(additive ? [...new Set([...baseSelection, ...hits])] : hits);
    };

    marqueeCleanup.current?.();
    marqueeCleanup.current = cleanup;
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('keydown', onKey, true);
  };

  const onPageDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || space || e.altKey) return;
    // Elements, handles, pins and the text editor stop propagation, so anything
    // arriving here landed on bare page background.
    e.stopPropagation();
    setEditingId(null);
    setCroppingId?.(null);
    startMarquee(e);
  };

  /* ---------- wheel zoom / pan ---------- */
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) {
        const rect = vp.getBoundingClientRect();
        const mx = e.clientX - rect.left;
        const my = e.clientY - rect.top;
        const factor = e.deltaY > 0 ? 0.9 : 1.1;
        setView(v => {
          const nz = clamp(v.zoom * factor, 0.04, 4);
          const px = (mx - v.pan.x) / v.zoom;
          const py = (my - v.pan.y) / v.zoom;
          return { zoom: nz, pan: { x: mx - px * nz, y: my - py * nz } };
        });
      } else {
        setView(v => ({ ...v, pan: { x: v.pan.x - e.deltaX, y: v.pan.y - e.deltaY } }));
      }
    };
    vp.addEventListener('wheel', onWheel, { passive: false });
    return () => vp.removeEventListener('wheel', onWheel);
  }, []);

  const zoomBy = (factor: number) => {
    const vp = viewportRef.current;
    if (!vp) return;
    const mx = vp.clientWidth / 2;
    const my = vp.clientHeight / 2;
    setView(v => {
      const nz = clamp(v.zoom * factor, 0.04, 4);
      const px = (mx - v.pan.x) / v.zoom;
      const py = (my - v.pan.y) / v.zoom;
      return { zoom: nz, pan: { x: mx - px * nz, y: my - py * nz } };
    });
  };

  const setZoomTo = (targetZoom: number) => {
    const vp = viewportRef.current;
    if (!vp) return;
    const mx = vp.clientWidth / 2;
    const my = vp.clientHeight / 2;
    setView(v => {
      const nz = clamp(targetZoom, 0.04, 4);
      const px = (mx - v.pan.x) / v.zoom;
      const py = (my - v.pan.y) / v.zoom;
      return { zoom: nz, pan: { x: mx - px * nz, y: my - py * nz } };
    });
  };

  /* ---------- pan / deselect ---------- */
  const startPan = (e: React.PointerEvent) => {
    const start = { x: e.clientX, y: e.clientY };
    const origin = view.pan;
    setPanning(true);
    const move = (ev: PointerEvent) => {
      setView(v => ({ ...v, pan: { x: origin.x + ev.clientX - start.x, y: origin.y + ev.clientY - start.y } }));
    };
    const up = () => {
      setPanning(false);
      setTransforming(false);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      window.removeEventListener('blur', up);
    };
    setTransforming(true);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    window.addEventListener('blur', up);
  };

  const onViewportDown = (e: React.PointerEvent) => {
    if (e.button === 1 || space || e.altKey) {
      e.preventDefault();
      startPan(e);
      return;
    }
    if (e.button === 0) {
      setEditingId(null);
      setCroppingId?.(null);
      setZoomMenuOpen(false);
      startMarquee(e);
    }
  };

  /* ---------- snapping ---------- */
  const collectSnapLines = (ignoreIds: string[]) => {
    const primaryX = [0, size.width / 2, size.width, ...(viewPrefs.guides ? (design.guides?.x ?? []) : [])];
    const primaryY = [0, size.height / 2, size.height, ...(viewPrefs.guides ? (design.guides?.y ?? []) : [])];
    const elemX: number[] = [];
    const elemY: number[] = [];
    page.elements.forEach(el => {
      if (ignoreIds.includes(el.id) || el.hidden) return;
      const b = rotatedBBox(el);
      elemX.push(b.x, b.x + b.w / 2, b.x + b.w);
      elemY.push(b.y, b.y + b.h / 2, b.y + b.h);
    });
    return { primaryX, primaryY, elemX, elemY };
  };

  const findBestSnap = (
    targets: number[],
    primary: number[],
    secondary: number[],
    threshold: number,
  ): { diff: number; line: number } | null => {
    let best: { diff: number; line: number; score: number } | null = null;
    for (const m of targets) {
      for (const l of primary) {
        const diff = l - m;
        const abs = Math.abs(diff);
        if (abs <= threshold) {
          const score = abs - 0.75 / Math.max(view.zoom, 0.1);
          if (!best || score < best.score) best = { diff, line: l, score };
        }
      }
      for (const l of secondary) {
        const diff = l - m;
        const abs = Math.abs(diff);
        if (abs <= threshold && (!best || abs < best.score)) {
          best = { diff, line: l, score: abs };
        }
      }
    }
    return best ? { diff: best.diff, line: best.line } : null;
  };

  const snapDelta = (dx: number, dy: number, rects: Rect[], ignoreIds: string[], threshold: number) => {
    const bounds = unionRect(rects);
    if (!bounds) return { dx, dy, gx: null as number | null, gy: null as number | null };
    const moved = { x: bounds.x + dx, y: bounds.y + dy, w: bounds.w, h: bounds.h };
    const { primaryX, primaryY, elemX, elemY } = collectSnapLines(ignoreIds);
    const movingX = [moved.x, moved.x + moved.w / 2, moved.x + moved.w];
    const movingY = [moved.y, moved.y + moved.h / 2, moved.y + moved.h];

    const bestX = findBestSnap(movingX, primaryX, elemX, threshold);
    const bestY = findBestSnap(movingY, primaryY, elemY, threshold);
    return {
      dx: dx + (bestX?.diff ?? 0),
      dy: dy + (bestY?.diff ?? 0),
      gx: bestX?.line ?? null,
      gy: bestY?.line ?? null,
    };
  };

  /* ---------- move element(s) ---------- */
  const startMove = (e: React.PointerEvent, id: string, forcedIds?: string[], altDuplicate = false) => {
    const target = page.elements.find(el => el.id === id);
    if (!target || target.locked) return;
    const ids = forcedIds ?? (selectedIds.includes(id) ? selectedIds : [id]);
    let movable = page.elements.filter(el => ids.includes(el.id) && !el.locked);
    if (!movable.length) return;
    const startClient = { x: e.clientX, y: e.clientY };
    const start = toPage(e.clientX, e.clientY);
    let originals = new Map(movable.map(el => [el.id, { x: el.x, y: el.y, w: el.w, h: el.h, rotation: el.rotation }]));
    let rects = movable.map(el => rotatedBBox(el));
    let startBounds = unionRect(rects);
    let ignoreIds = movable.map(el => el.id);
    let moved = false;
    setHint(null);

    const move = (ev: PointerEvent) => {
      if (!moved) {
        if (Math.hypot(ev.clientX - startClient.x, ev.clientY - startClient.y) < MOVE_THRESHOLD) return;
        moved = true;
        setTransforming(true);
        setHoveredId(null);
        if (altDuplicate && onCloneForDrag) {
          const clones = onCloneForDrag(movable.map(el => el.id));
          if (clones.length) {
            movable = clones;
            originals = new Map(clones.map(el => [el.id, { x: el.x, y: el.y, w: el.w, h: el.h, rotation: el.rotation }]));
            rects = clones.map(el => rotatedBBox(el));
            startBounds = unionRect(rects);
            ignoreIds = clones.map(el => el.id);
          } else {
            pushHistory();
          }
        } else {
          pushHistory();
        }
      }
      const p = toPage(ev.clientX, ev.clientY);
      let dx = p.x - start.x;
      let dy = p.y - start.y;
      if (ev.shiftKey) {
        if (Math.abs(dx) > Math.abs(dy)) dy = 0;
        else dx = 0;
      }
      const snapEnabled = viewPrefs.snap !== false && !ev.ctrlKey && !ev.metaKey;
      const snapped = snapEnabled
        ? snapDelta(dx, dy, rects, ignoreIds, 5 / view.zoom)
        : { dx, dy, gx: null as number | null, gy: null as number | null };
      setGuides({ x: snapped.gx, y: snapped.gy });

      if (startBounds) {
        const moving = { x: startBounds.x + snapped.dx, y: startBounds.y + snapped.dy, w: startBounds.w, h: startBounds.h };
        const neighbours = page.elements.filter(el => !ignoreIds.includes(el.id) && !el.hidden).map(el => rotatedBBox(el));
        setGaps(measureGaps(moving, neighbours));
        setHint({
          text: `${altDuplicate ? 'Copy · ' : ''}${Math.round(moving.x)}, ${Math.round(moving.y)}`,
          x: moving.x + moving.w / 2,
          y: moving.y,
        });
      }
      const updates: Record<string, Partial<El>> = {};
      movable.forEach(el => {
        const o = originals.get(el.id)!;
        const nx = snapped.gx !== null ? round(o.x + snapped.dx, 10) : Math.round(o.x + snapped.dx);
        const ny = snapped.gy !== null ? round(o.y + snapped.dy, 10) : Math.round(o.y + snapped.dy);
        updates[el.id] = { x: nx, y: ny };
      });
      updateElements(updates, { transient: true });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      window.removeEventListener('blur', up);
      if (moved) setTransforming(false);
      setGuides({ x: null, y: null });
      setGaps([]);
      setHint(null);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    window.addEventListener('blur', up);
  };

  /* ---------- inline image crop pan ---------- */
  const startCropPan = (e: React.PointerEvent, el: ImageElement) => {
    e.stopPropagation();
    e.preventDefault();
    const start = toPage(e.clientX, e.clientY);
    const startZoom = Math.max(1.15, el.zoom ?? 1);
    const startOffX = el.offsetX ?? 0;
    const startOffY = el.offsetY ?? 0;
    const maxPan = (startZoom - 1) / (2 * startZoom);
    let moved = false;

    const move = (ev: PointerEvent) => {
      if (!moved) {
        moved = true;
        setTransforming(true);
        pushHistory();
      }
      const p = toPage(ev.clientX, ev.clientY);
      const dx = (p.x - start.x) / Math.max(1, el.w) / startZoom;
      const dy = (p.y - start.y) / Math.max(1, el.h) / startZoom;
      const ox = clamp(startOffX + (el.flipX ? -dx : dx), -maxPan, maxPan);
      const oy = clamp(startOffY + (el.flipY ? -dy : dy), -maxPan, maxPan);
      updateElements({
        [el.id]: {
          zoom: startZoom,
          offsetX: round(ox, 1000),
          offsetY: round(oy, 1000),
        } as Partial<ImageElement>,
      }, { transient: true });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      window.removeEventListener('blur', up);
      if (moved) setTransforming(false);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    window.addEventListener('blur', up);
  };

  const groupMembers = (el: El) =>
    el.groupId ? page.elements.filter(x => x.groupId === el.groupId && !x.hidden) : [el];

  const onElementDown = (e: React.PointerEvent, el: El) => {
    if (e.button !== 0 || space) return;
    e.stopPropagation();
    if (editingId === el.id) return;
    if (croppingId === el.id && el.type === 'image') {
      startCropPan(e, el);
      return;
    }
    if (croppingId && croppingId !== el.id) setCroppingId?.(null);
    setEditingId(null);
    const grouped = groupMembers(el);
    const groupIds = grouped.map(x => x.id);
    let finalIds = selectedIds;
    if (e.shiftKey) {
      const allSelected = groupIds.every(id => selectedIds.includes(id));
      finalIds = allSelected
        ? selectedIds.filter(id => !groupIds.includes(id))
        : [...new Set([...selectedIds, ...groupIds])];
      setSelectedIds(finalIds);
      if (!finalIds.includes(el.id)) return;
    } else if (!groupIds.every(id => selectedIds.includes(id))) {
      finalIds = groupIds;
      setSelectedIds(finalIds);
    }
    if (!el.locked) startMove(e, el.id, finalIds, Boolean(e.altKey));
  };

  /* ---------- resize ---------- */
  const startResize = (e: React.PointerEvent, dir: Handle) => {
    e.stopPropagation();
    e.preventDefault();
    const selected = page.elements.filter(el => selectedIds.includes(el.id));
    if (!selected.length || selected.some(el => el.locked)) return;
    const single = selected.length === 1 ? selected[0] : null;
    const bbox = single ? rotatedBBox(single) : unionRect(selected.map(el => rotatedBBox(el)));
    if (!bbox) return;
    const start = toPage(e.clientX, e.clientY);
    const originals = new Map(selected.map(el => [el.id, structuredClone(el)]));
    const ignoreIds = selected.map(el => el.id);
    const { primaryX, primaryY, elemX, elemY } = collectSnapLines(ignoreIds);
    const hasE = dir.includes('e');
    const hasW = dir.includes('w');
    const hasN = dir.includes('n');
    const hasS = dir.includes('s');
    const isCorner = (hasE || hasW) && (hasN || hasS);
    let moved = false;

    const center = single
      ? { x: single.x + single.w / 2, y: single.y + single.h / 2 }
      : { x: bbox.x + bbox.w / 2, y: bbox.y + bbox.h / 2 };
    const rot = single?.rotation ?? 0;
    const isAxisAligned = Math.abs(rot % 360) < 0.01;
    const startW = Math.max(1, single?.w ?? bbox.w);
    const startH = Math.max(1, single?.h ?? bbox.h);
    const isLine = single?.type === 'shape' && single.shape === 'line';
    const minW = isLine ? 12 : 8;
    const minH = isLine ? 1 : 8;
    const defaultKeepAspect =
      isCorner &&
      (!single ||
        single.type === 'text' ||
        single.type === 'image' ||
        single.type === 'icon' ||
        single.type === 'qr' ||
        single.type === 'mockup');

    const move = (ev: PointerEvent) => {
      if (!moved) {
        moved = true;
        setTransforming(true);
        setHoveredId(null);
        pushHistory();
      }
      const p = toPage(ev.clientX, ev.clientY);
      const snapEnabled = viewPrefs.snap !== false && !ev.ctrlKey && !ev.metaKey;
      const snapThresh = 5 / view.zoom;
      const keepAspect = isCorner ? (defaultKeepAspect ? !ev.shiftKey : ev.shiftKey) : false;

      if (single) {
        const origSingle = originals.get(single.id)!;
        const deltaLocal = rotatePoint({ x: p.x - start.x, y: p.y - start.y }, -rot);
        const fromCenter = ev.altKey;
        const mult = fromCenter ? 2 : 1;

        let nw = startW + (hasE ? deltaLocal.x * mult : hasW ? -deltaLocal.x * mult : 0);
        let nh = startH + (hasS ? deltaLocal.y * mult : hasN ? -deltaLocal.y * mult : 0);
        let gx: number | null = null;
        let gy: number | null = null;

        if (isAxisAligned && snapEnabled && !fromCenter) {
          if (hasE) {
            const snap = findBestSnap([origSingle.x + nw], primaryX, elemX, snapThresh);
            if (snap) { nw += snap.diff; gx = snap.line; }
          } else if (hasW) {
            const snap = findBestSnap([origSingle.x + startW - nw], primaryX, elemX, snapThresh);
            if (snap) { nw -= snap.diff; gx = snap.line; }
          }
          if (hasS) {
            const snap = findBestSnap([origSingle.y + nh], primaryY, elemY, snapThresh);
            if (snap) { nh += snap.diff; gy = snap.line; }
          } else if (hasN) {
            const snap = findBestSnap([origSingle.y + startH - nh], primaryY, elemY, snapThresh);
            if (snap) { nh -= snap.diff; gy = snap.line; }
          }
        }

        nw = Math.max(minW, nw);
        nh = Math.max(minH, nh);

        if (keepAspect) {
          const sx = nw / startW;
          const sy = nh / startH;
          const minScale = Math.max(minW / startW, minH / startH);
          const dominant = Math.abs(sx - 1) >= Math.abs(sy - 1) ? sx : sy;
          const s = Math.max(minScale, dominant);
          nw = startW * s;
          nh = startH * s;
        }

        setGuides({ x: gx, y: gy });

        let fx: number;
        let fy: number;
        let fw: number;
        let fh: number;
        if (isAxisAligned && !fromCenter) {
          fw = gx !== null ? round(nw, 10) : Math.round(nw);
          fh = gy !== null ? round(nh, 10) : Math.round(nh);
          fx = hasW ? round(origSingle.x + startW - fw, 10) : origSingle.x;
          fy = hasN ? round(origSingle.y + startH - fh, 10) : origSingle.y;
        } else {
          let newCenter = center;
          if (!fromCenter) {
            const anchorLocal = {
              x: hasW ? startW / 2 : hasE ? -startW / 2 : 0,
              y: hasN ? startH / 2 : hasS ? -startH / 2 : 0,
            };
            const anchorRot = rotatePoint(anchorLocal, rot);
            const anchorWorld = { x: center.x + anchorRot.x, y: center.y + anchorRot.y };
            const centerOffset = rotatePoint(
              {
                x: hasE ? nw / 2 : hasW ? -nw / 2 : 0,
                y: hasS ? nh / 2 : hasN ? -nh / 2 : 0,
              },
              rot,
            );
            newCenter = { x: anchorWorld.x + centerOffset.x, y: anchorWorld.y + centerOffset.y };
          }
          fw = round(nw, 10);
          fh = round(nh, 10);
          fx = round(newCenter.x - fw / 2, 10);
          fy = round(newCenter.y - fh / 2, 10);
        }

        const patch: Partial<El> = { x: fx, y: fy, w: fw, h: fh };
        let hintText = `${Math.round(fw)} × ${Math.round(fh)}`;

        if (origSingle.type === 'text') {
          if (isCorner && keepAspect) {
            const scale = fw / startW;
            const nextFont = clamp(round(origSingle.fontSize * scale, 10), 6, 800);
            Object.assign(patch, {
              fontSize: nextFont,
              letterSpacing: round(origSingle.letterSpacing * scale, 10),
              ...(origSingle.padding ? { padding: round(origSingle.padding * scale, 10) } : {}),
              ...(origSingle.backgroundRadius ? { backgroundRadius: round(origSingle.backgroundRadius * scale, 10) } : {}),
              ...(origSingle.strokeWidth ? { strokeWidth: round(origSingle.strokeWidth * scale, 10) } : {}),
            });
            hintText = `${Math.round(fw)} × ${Math.round(fh)} · ${Math.round(nextFont)}px`;
          } else if ((hasE || hasW) && !hasN && !hasS) {
            const pad = origSingle.padding ?? 0;
            const fitH = Math.max(
              Math.round(origSingle.fontSize * origSingle.lineHeight + pad * 2),
              Math.round(measureTextHeight({ ...origSingle, w: fw })),
            );
            patch.h = fitH;
            fh = fitH;
            hintText = `${Math.round(fw)} × ${Math.round(fh)}`;
          }
        }

        updateElements({ [single.id]: patch }, { transient: true });
        setHint({ text: hintText, x: fx + fw / 2, y: fy });
      } else {
        const dx = p.x - start.x;
        const dy = p.y - start.y;
        let nw = bbox.w + (hasE ? dx : hasW ? -dx : 0);
        let nh = bbox.h + (hasS ? dy : hasN ? -dy : 0);
        let gx: number | null = null;
        let gy: number | null = null;

        if (snapEnabled) {
          if (hasE) {
            const snap = findBestSnap([bbox.x + nw], primaryX, elemX, snapThresh);
            if (snap) { nw += snap.diff; gx = snap.line; }
          } else if (hasW) {
            const snap = findBestSnap([bbox.x + bbox.w - nw], primaryX, elemX, snapThresh);
            if (snap) { nw -= snap.diff; gx = snap.line; }
          }
          if (hasS) {
            const snap = findBestSnap([bbox.y + nh], primaryY, elemY, snapThresh);
            if (snap) { nh += snap.diff; gy = snap.line; }
          } else if (hasN) {
            const snap = findBestSnap([bbox.y + bbox.h - nh], primaryY, elemY, snapThresh);
            if (snap) { nh -= snap.diff; gy = snap.line; }
          }
        }

        nw = Math.max(20, nw);
        nh = Math.max(20, nh);
        if (keepAspect) {
          const sx0 = nw / bbox.w;
          const sy0 = nh / bbox.h;
          const minScale = Math.max(20 / bbox.w, 20 / bbox.h);
          const s = Math.max(minScale, Math.abs(sx0 - 1) >= Math.abs(sy0 - 1) ? sx0 : sy0);
          nw = bbox.w * s;
          nh = bbox.h * s;
        }
        const nx = hasW ? bbox.x + bbox.w - nw : bbox.x;
        const ny = hasN ? bbox.y + bbox.h - nh : bbox.y;
        const sx = nw / bbox.w;
        const sy = nh / bbox.h;
        const uniform = Math.abs(sx - sy) < 0.02;

        setGuides({ x: gx, y: gy });

        const updates: Record<string, Partial<El>> = {};
        selected.forEach(el => {
          const o = originals.get(el.id)!;
          const nextPatch: Partial<El> = {
            x: round(nx + (o.x - bbox.x) * sx, 10),
            y: round(ny + (o.y - bbox.y) * sy, 10),
            w: Math.max(2, round(o.w * sx, 10)),
            h: Math.max(2, round(o.h * sy, 10)),
          };
          if (uniform && o.type === 'text') {
            Object.assign(nextPatch, {
              fontSize: clamp(round(o.fontSize * sx, 10), 6, 800),
              letterSpacing: round(o.letterSpacing * sx, 10),
              ...(o.padding ? { padding: round(o.padding * sx, 10) } : {}),
              ...(o.backgroundRadius ? { backgroundRadius: round(o.backgroundRadius * sx, 10) } : {}),
            });
          } else if (uniform && o.type === 'shape' && o.radius) {
            Object.assign(nextPatch, { radius: round(o.radius * sx, 10) });
          } else if (uniform && o.type === 'image' && o.radius) {
            Object.assign(nextPatch, { radius: round(o.radius * sx, 10) });
          }
          updates[el.id] = nextPatch;
        });
        updateElements(updates, { transient: true });
        setHint({ text: `${Math.round(nw)} × ${Math.round(nh)}`, x: nx + nw / 2, y: ny });
      }
    };

    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      window.removeEventListener('blur', up);
      if (moved) setTransforming(false);
      setGuides({ x: null, y: null });
      setHint(null);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    window.addEventListener('blur', up);
  };

  /* ---------- rotate ---------- */
  const startRotate = (e: React.PointerEvent) => {
    e.stopPropagation();
    e.preventDefault();
    if (selectedIds.length !== 1) return;
    const el = page.elements.find(x => x.id === selectedIds[0]);
    if (!el || el.locked) return;
    const center = { x: el.x + el.w / 2, y: el.y + el.h / 2 };
    const start = toPage(e.clientX, e.clientY);
    const startAngle = Math.atan2(start.y - center.y, start.x - center.x) * (180 / Math.PI);
    const startRotation = el.rotation;
    let moved = false;
    const move = (ev: PointerEvent) => {
      if (!moved) {
        moved = true;
        setTransforming(true);
        setHoveredId(null);
        pushHistory();
      }
      const p = toPage(ev.clientX, ev.clientY);
      const angle = Math.atan2(p.y - center.y, p.x - center.x) * (180 / Math.PI);
      let next = startRotation + angle - startAngle;
      // Normalize into (-180, 180] for clean display and snapping
      next = ((((next + 180) % 360) + 360) % 360) - 180;
      if (ev.shiftKey) {
        next = Math.round(next / 15) * 15;
      } else if (viewPrefs.snap !== false && !ev.ctrlKey && !ev.metaKey) {
        // Gentle magnetic snap to cardinal angles (0°, ±45°, ±90°, ±135°, 180°)
        const nearest = Math.round(next / 45) * 45;
        if (Math.abs(next - nearest) <= 3) next = nearest;
      }
      next = Math.round(next * 10) / 10;
      if (Object.is(next, -0) || next === -180) next = next === -180 ? 180 : 0;
      updateElements({ [el.id]: { rotation: next } }, { transient: true });
      setHint({ text: `${next}°`, x: center.x, y: el.y - 34 / view.zoom });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      window.removeEventListener('blur', up);
      if (moved) setTransforming(false);
      setHint(null);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    window.addEventListener('blur', up);
  };

  const selectedEls = page.elements.filter(el => selectedIds.includes(el.id) && !el.hidden);
  const single = selectedEls.length === 1 ? selectedEls[0] : null;
  const groupBox = selectedEls.length > 1 ? unionRect(selectedEls.map(el => rotatedBBox(el))) : null;
  const hoveredEl =
    hoveredId && !transforming && !drawMode && !editingId && !selectedIds.includes(hoveredId)
      ? page.elements.find(el => el.id === hoveredId && !el.hidden) ?? null
      : null;
  const handlesVisible = selectedEls.length > 0 && selectedEls.every(el => !el.locked);
  const cornerHs = 11 / view.zoom;
  const edgeLen = 18 / view.zoom;
  const edgeThick = 6 / view.zoom;
  const hitPad = 7 / view.zoom;
  const hintScale = 1 / view.zoom;

  const visibleHandlesFor = (w: number, h: number, isLine = false) => {
    if (isLine) return HANDLES.filter(item => item.id === 'w' || item.id === 'e');
    const sw = w * view.zoom;
    const sh = h * view.zoom;
    return HANDLES.filter(item => {
      if (item.id === 'n' || item.id === 's') return sw >= 42 && sh >= 18;
      if (item.id === 'e' || item.id === 'w') return sh >= 42 && sw >= 18;
      return true;
    });
  };

  const handleStyle = (h: { id: Handle; x: number; y: number }, rotation = 0): React.CSSProperties => {
    const isH = h.id === 'n' || h.id === 's';
    const isV = h.id === 'e' || h.id === 'w';
    return {
      left: `${h.x}%`,
      top: `${h.y}%`,
      width: isH ? edgeLen : isV ? edgeThick : cornerHs,
      height: isV ? edgeLen : isH ? edgeThick : cornerHs,
      borderWidth: 1.5 / view.zoom,
      cursor: cursorForHandle(h.id, rotation),
      ['--cv-hit-pad' as string]: `${hitPad}px`,
    };
  };

  const editText = (el: El) => {
    if (el.locked) return;
    if (el.type === 'image') {
      setSelectedIds([el.id]);
      setCroppingId?.(el.id);
      return;
    }
    if (el.type === 'table') {
      setSelectedIds([el.id]);
      setEditingId(el.id);
      return;
    }
    if (el.type !== 'text') return;
    setSelectedIds([el.id]);
    setEditingId(el.id);
  };

  /* ---------- draw tool pointer handlers ---------- */
  const eraseAt = (p: Point) => {
    if (!onRemoveElement) return;
    for (let i = page.elements.length - 1; i >= 0; i--) {
      const el = page.elements[i];
      if (el.type !== 'drawing') continue;
      if (p.x >= el.x - 8 && p.x <= el.x + el.w + 8 && p.y >= el.y - 8 && p.y <= el.y + el.h + 8) {
        onRemoveElement(el.id);
        break;
      }
    }
  };

  const finishStroke = (pts: [number, number, number][], snapped: boolean) => {
    if (!drawSettings || !onAddElements || pts.length < 2) return;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const [x, y] of pts) {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
    const bw = Math.max(12, maxX - minX);
    const bh = Math.max(12, maxY - minY);

    if (snapped && drawSettings.shapeAssist && pts.length >= 4) {
      const p0 = pts[0];
      const p1 = pts[pts.length - 1];
      const endDist = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
      const diag = Math.hypot(bw, bh);
      let kind: ShapeKind = 'rect';
      if (endDist > diag * 0.4) {
        kind = 'line';
      } else {
        const cx = (minX + maxX) / 2;
        const cy = (minY + maxY) / 2;
        const radii = pts.map(([x, y]) => Math.hypot((x - cx) / (bw / 2 || 1), (y - cy) / (bh / 2 || 1)));
        const meanR = radii.reduce((a, b) => a + b, 0) / radii.length;
        const variance = radii.reduce((a, r) => a + (r - meanR) ** 2, 0) / radii.length;
        kind = variance < 0.08 ? 'ellipse' : 'rect';
      }
      const shapeEl: El = {
        id: uid('sh'),
        type: 'shape',
        name: kind === 'line' ? 'Drawn line' : kind === 'ellipse' ? 'Drawn circle' : 'Drawn box',
        shape: kind,
        x: round(minX, 1),
        y: round(kind === 'line' ? (p0[1] + p1[1]) / 2 - drawSettings.size / 2 : minY, 1),
        w: round(bw, 1),
        h: round(kind === 'line' ? Math.max(4, drawSettings.size) : bh, 1),
        rotation: kind === 'line' ? round((Math.atan2(p1[1] - p0[1], p1[0] - p0[0]) * 180) / Math.PI, 1) : 0,
        opacity: 1,
        fill: kind === 'line' ? { kind: 'none' } : { kind: 'none' },
        stroke: drawSettings.color,
        strokeWidth: Math.max(2, drawSettings.size),
        radius: kind === 'rect' ? 8 : 0,
        shadow: null,
      };
      onAddElements([shapeEl]);
      return;
    }

    const pad = Math.max(8, drawSettings.size);
    const x0 = round(minX - pad, 1);
    const y0 = round(minY - pad, 1);
    const w = round(bw + pad * 2, 1);
    const h = round(bh + pad * 2, 1);
    const rel: [number, number, number][] = pts.map(([x, y, pr]) => [
      round(x - x0, 1),
      round(y - y0, 1),
      round(pr, 2),
    ]);
    const tool = drawSettings.tool === 'eraser' ? 'pen' : drawSettings.tool;
    const drawingEl = createDrawing(
      [{ points: rel, color: drawSettings.color, size: drawSettings.size, tool, smoothing: drawSettings.smoothing }],
      x0,
      y0,
      w,
      h,
    );
    onAddElements([drawingEl]);
  };

  const onDrawPointerDown = (e: React.PointerEvent) => {
    if (!drawMode || !drawSettings || e.button !== 0 || space) return;
    e.stopPropagation();
    e.preventDefault();
    const start = toPage(e.clientX, e.clientY);
    if (drawSettings.tool === 'eraser') {
      eraseAt(start);
      const moveErase = (ev: PointerEvent) => eraseAt(toPage(ev.clientX, ev.clientY));
      const upErase = () => {
        window.removeEventListener('pointermove', moveErase);
        window.removeEventListener('pointerup', upErase);
      };
      window.addEventListener('pointermove', moveErase);
      window.addEventListener('pointerup', upErase);
      return;
    }

    let snapped = false;
    setSnapReady(false);
    const first: [number, number, number] = [round(start.x, 1), round(start.y, 1), e.pressure > 0 ? e.pressure : 0.5];
    drawPtsRef.current = [first];
    setLiveStroke([first]);

    let lastAnchor = start;
    const resetHold = (pt: Point) => {
      if (holdTimerRef.current) window.clearTimeout(holdTimerRef.current);
      if (!drawSettings.shapeAssist) return;
      if (Math.hypot(pt.x - lastAnchor.x, pt.y - lastAnchor.y) > 6) {
        lastAnchor = pt;
        snapped = false;
        setSnapReady(false);
      }
      holdTimerRef.current = window.setTimeout(() => {
        snapped = true;
        setSnapReady(true);
      }, 500);
    };
    resetHold(start);

    const move = (ev: PointerEvent) => {
      const p = toPage(ev.clientX, ev.clientY);
      const nextPt: [number, number, number] = [round(p.x, 1), round(p.y, 1), ev.pressure > 0 ? ev.pressure : 0.5];
      drawPtsRef.current = [...drawPtsRef.current, nextPt];
      setLiveStroke(drawPtsRef.current);
      resetHold(p);
    };
    const up = () => {
      if (holdTimerRef.current) {
        window.clearTimeout(holdTimerRef.current);
        holdTimerRef.current = null;
      }
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      const pts = drawPtsRef.current;
      drawPtsRef.current = [];
      setLiveStroke(null);
      setSnapReady(false);
      finishStroke(pts, snapped);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  /* ---------- image drop onto Image (replace), Grid, Mockup, or Canvas ---------- */
  const findDropTarget = (p: Point): { id: string; kind: 'image' | 'grid' | 'mockup'; label: string } | null => {
    for (let i = page.elements.length - 1; i >= 0; i--) {
      const el = page.elements[i];
      if (el.hidden || el.locked) continue;
      if (p.x < el.x || p.x > el.x + el.w || p.y < el.y || p.y > el.y + el.h) continue;
      if (el.type === 'image') return { id: el.id, kind: 'image', label: 'Drop to replace photo' };
      if (el.type === 'grid') return { id: el.id, kind: 'grid', label: 'Drop into grid cell' };
      if (el.type === 'mockup') return { id: el.id, kind: 'mockup', label: 'Drop into mockup' };
    }
    return null;
  };

  const onPageDragOver = (e: React.DragEvent) => {
    const types = Array.from(e.dataTransfer.types ?? []);
    if (!types.includes('application/x-editrim-img') && !types.includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    setPageDragOver(true);
    const p = toPage(e.clientX, e.clientY);
    const hit = findDropTarget(p);
    setDropTarget(prev => (prev?.id === hit?.id && prev?.kind === hit?.kind ? prev : hit));
  };

  const onPageDragLeave = (e: React.DragEvent) => {
    if (e.currentTarget.contains(e.relatedTarget as Node)) return;
    setPageDragOver(false);
    setDropTarget(null);
  };

  const onPageDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setPageDragOver(false);
    setDropTarget(null);
    let imgSrc = e.dataTransfer.getData('application/x-editrim-img');
    if (!imgSrc && e.dataTransfer.files?.length && onDropAsset) {
      const f = Array.from(e.dataTransfer.files).find(x => x.type.startsWith('image/'));
      if (f) imgSrc = (await onDropAsset(f)) ?? '';
    }
    if (!imgSrc) return;
    const p = toPage(e.clientX, e.clientY);
    for (let i = page.elements.length - 1; i >= 0; i--) {
      const el = page.elements[i];
      if (el.hidden || el.locked) continue;
      if (p.x < el.x || p.x > el.x + el.w || p.y < el.y || p.y > el.y + el.h) continue;
      if (el.type === 'image') {
        updateElements({
          [el.id]: { src: imgSrc, zoom: 1, offsetX: 0, offsetY: 0 } as Partial<ImageElement>,
        });
        setSelectedIds([el.id]);
        return;
      } else if (el.type === 'grid') {
        const grid = el as GridElement;
        const fx = (p.x - grid.x) / Math.max(1, grid.w);
        const fy = (p.y - grid.y) / Math.max(1, grid.h);
        const idx = grid.cells.findIndex(c => fx >= c.x && fx <= c.x + c.w && fy >= c.y && fy <= c.y + c.h);
        if (idx >= 0) {
          const nextCells = grid.cells.map((c, ci) => (ci === idx ? { ...c, src: imgSrc } : c));
          updateElements({ [grid.id]: { cells: nextCells } });
          return;
        }
      } else if (el.type === 'mockup') {
        const mk = el as MockupElement;
        updateElements({ [mk.id]: { src: imgSrc } });
        return;
      }
    }
    if (onAddElements) {
      const el = createImage(imgSrc, page, size);
      el.x = clamp(Math.round(p.x - el.w / 2), 0, Math.max(0, size.width - el.w));
      el.y = clamp(Math.round(p.y - el.h / 2), 0, Math.max(0, size.height - el.h));
      onAddElements([el]);
      setSelectedIds([el.id]);
    }
  };

  const commentPins = (() => {
    const pins = new Map<string, { key: string; x: number; y: number; count: number; elementId?: string }>();
    const pad = 18 / (view.zoom || 1);
    const elementsById = new Map(page.elements.map(el => [el.id, el]));
    comments
      .filter(c => c.pageId === page.id && !c.resolved)
      .forEach(c => {
        const key = c.elementId ?? `page-${c.id}`;
        const anchor = c.elementId ? elementsById.get(c.elementId) : undefined;
        const rawX = anchor ? anchor.x + anchor.w : c.x;
        const rawY = anchor ? anchor.y + 12 : c.y;
        const hit = pins.get(key);
        if (hit) hit.count += 1;
        else pins.set(key, {
          key,
          x: clamp(rawX, pad, size.width - pad),
          y: clamp(rawY, pad, size.height - pad),
          count: 1,
          elementId: c.elementId,
        });
      });
    return [...pins.values()];
  })();

  const renderTextEditor = (el: Extract<El, { type: 'text' }>) => {
    const pad = el.padding ?? 0;
    const justify = el.valign === 'middle' ? 'center' : el.valign === 'bottom' ? 'flex-end' : 'flex-start';
    const textH = Math.max(el.fontSize * el.lineHeight, measureTextHeight({ ...el, padding: 0 }));
    return (
      <div
        className="cv-text-editor-wrap"
        onPointerDown={e => e.stopPropagation()}
        onContextMenu={e => e.stopPropagation()}
        style={{
          position: 'absolute',
          inset: 0,
          display: 'flex',
          flexDirection: 'column',
          justifyContent: justify,
          padding: pad,
          boxSizing: 'border-box',
          background: el.background && el.background.kind !== 'none' ? paintToCss(el.background) : 'transparent',
          borderRadius: el.backgroundRadius || 0,
          zIndex: 6,
        }}
      >
        <textarea
          className="cv-text-editor"
          value={el.text}
          autoFocus
          spellCheck={false}
          onChange={e => {
            const text = e.target.value;
            const measured = Math.max(el.fontSize * el.lineHeight + pad * 2, measureTextHeight({ ...el, text }));
            updateElements({ [el.id]: { text, h: Math.max(el.h, Math.round(measured)) } }, { merge: `text-${el.id}` });
          }}
          onBlur={() => setEditingId(null)}
          onKeyDown={e => {
            e.stopPropagation();
            if (e.key === 'Escape') (e.target as HTMLTextAreaElement).blur();
          }}
          style={{
            width: '100%',
            height: Math.min(Math.max(1, el.h - pad * 2), Math.ceil(textH + 4)),
            minHeight: Math.ceil(el.fontSize * el.lineHeight),
            padding: 0,
            margin: 0,
            border: 'none',
            outline: 'none',
            resize: 'none',
            overflow: 'hidden',
            boxSizing: 'border-box',
            background: 'transparent',
            fontFamily: FONT_CSS_STACK(el.fontFamily),
            fontSize: el.fontSize,
            fontWeight: el.fontWeight,
            fontStyle: el.italic ? 'italic' : 'normal',
            color: el.color,
            lineHeight: el.lineHeight,
            letterSpacing: el.letterSpacing,
            textAlign: el.align,
            textTransform: el.uppercase ? 'uppercase' : 'none',
            textDecoration: el.underline ? 'underline' : 'none',
          }}
        />
      </div>
    );
  };

  const startGuideDrag = (axis: 'x' | 'y', existingIdx: number | null, e: React.PointerEvent) => {
    if (!onSetGuides) return;
    e.stopPropagation();
    e.preventDefault();
    const cur = {
      x: [...(design.guides?.x ?? [])],
      y: [...(design.guides?.y ?? [])],
    };
    let idx = existingIdx;
    const move = (ev: PointerEvent) => {
      const p = toPage(ev.clientX, ev.clientY);
      const pos = Math.round(axis === 'x' ? p.x : p.y);
      const arr = [...cur[axis]];
      if (idx === null) {
        idx = arr.length;
        arr.push(pos);
        cur[axis] = arr;
      } else {
        arr[idx] = pos;
      }
      onSetGuides({ x: axis === 'x' ? arr : cur.x, y: axis === 'y' ? arr : cur.y });
    };
    const up = (ev?: PointerEvent | FocusEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      window.removeEventListener('blur', up);
      if (idx === null || !ev || !('clientX' in ev)) return;
      const p = toPage(ev.clientX, ev.clientY);
      const val = axis === 'x' ? p.x : p.y;
      const limit = axis === 'x' ? size.width : size.height;
      if (val < 0 || val > limit) {
        const nextArr = cur[axis].filter((_, i) => i !== idx);
        onSetGuides({ x: axis === 'x' ? nextArr : cur.x, y: axis === 'y' ? nextArr : cur.y });
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    window.addEventListener('blur', up);
  };

  return (
    <div
      className={`cv-viewport ${space ? 'is-space' : ''} ${panning ? 'is-panning' : ''}`}
      data-transforming={transforming ? '1' : undefined}
      ref={viewportRef}
      onPointerDown={onViewportDown}
      onPointerLeave={() => setHoveredId(null)}
      onContextMenu={e => {
        const target = e.target as HTMLElement;
        if (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT') return;
        e.preventDefault();
        onCanvasContextMenu?.(e, toPage(e.clientX, e.clientY));
      }}
    >
      <div
        className="cv-stage"
        style={{ transform: `translate(${view.pan.x}px, ${view.pan.y}px) scale(${view.zoom})`, width: size.width, height: size.height }}
      >
        <div
          className={`cv-page ${pageDragOver && !dropTarget ? 'is-drag-over' : ''}`}
          ref={pageRef}
          onPointerDown={onPageDown}
          onDragOver={onPageDragOver}
          onDragLeave={onPageDragLeave}
          onDrop={e => { void onPageDrop(e); }}
          style={{ width: size.width, height: size.height }}
        >
          <div className="cv-page-clip">
            <PageBackground bg={page.background} />
            {viewPrefs.grid !== false && (
              <div
                className="cv-page-grid"
                style={{ '--cv-zoom': view.zoom } as React.CSSProperties}
                aria-hidden="true"
              />
            )}
            {page.elements.map(el => {
              if (el.hidden) return null;
              const isSelected = selectedIds.includes(el.id);
              const isCropping = croppingId === el.id && el.type === 'image';
              const isHollow = el.type === 'shape' && el.fill.kind === 'none' && el.shape !== 'line' && !isSelected;
              const a = previewTime !== null ? animState(el, previewTime, page.duration ?? 5) : null;
              const renderedEl: El =
                a?.chars !== undefined && el.type === 'text' ? { ...el, text: el.text.slice(0, a.chars) } : el;
              const elTransform = a
                ? `translate(${a.dx}px, ${a.dy}px) rotate(${el.rotation + a.rotate}deg) scale(${a.scale})`
                : `rotate(${el.rotation}deg)`;
              const elOpacity = (el.opacity ?? 1) * (a ? a.opacity : 1);
              const elClipPath = a && a.clipX < 0.999 ? `inset(0 ${((1 - a.clipX) * 100).toFixed(2)}% 0 0)` : undefined;
              return (
                <div
                  key={el.id}
                  data-element-id={el.id}
                  className={`cv-el ${isSelected ? 'is-selected' : ''} ${el.locked ? 'is-locked' : ''} ${isHollow ? 'is-hollow' : ''} ${isCropping ? 'is-cropping' : ''} ${dropTarget?.id === el.id ? 'is-drop-target' : ''}`}
                  style={{
                    left: el.x,
                    top: el.y,
                    width: el.w,
                    height: el.h,
                    transform: elTransform,
                    opacity: elOpacity,
                    clipPath: elClipPath,
                    filter: a && a.blur > 0.1 ? `blur(${a.blur.toFixed(1)}px)` : undefined,
                    cursor: isCropping ? 'grab' : el.locked ? 'default' : space ? 'grab' : 'move',
                    pointerEvents: isHollow ? 'none' : undefined,
                  }}
                  onPointerEnter={() => { if (!transforming) setHoveredId(el.id); }}
                  onPointerLeave={() => setHoveredId(prev => (prev === el.id ? null : prev))}
                  onPointerDown={e => onElementDown(e, el)}
                  onContextMenu={e => {
                    e.preventDefault();
                    e.stopPropagation();
                    onElementContextMenu?.(e, el);
                  }}
                  onDoubleClick={e => {
                    e.stopPropagation();
                    editText(el);
                  }}
                >
                  {editingId === el.id && el.type === 'text'
                    ? renderTextEditor(el)
                    : editingId === el.id && el.type === 'table'
                      ? (
                        <TableEditor
                          el={el as TableElement}
                          onPatch={(patch, merge) => updateElements({ [el.id]: patch }, merge ? { merge } : undefined)}
                          onExit={() => setEditingId(null)}
                        />
                      )
                      : <ElementView el={renderedEl} page={page} hitHollow={isHollow} />}
                  {isCropping && <div className="cv-crop-grid" aria-hidden="true" />}
                  {dropTarget?.id === el.id && (
                    <div className="cv-drop-badge" style={{ transform: `translate(-50%, -50%) scale(${Math.max(0.65, 1 / (view.zoom || 1))})` }}>
                      {dropTarget.label}
                    </div>
                  )}
                  {el.locked && isSelected && (
                    <span className="cv-lock-badge"><EditrimIcon name="lock" size={Math.max(8, 10 / view.zoom)} /></span>
                  )}
                </div>
              );
            })}
            {page.elements.length === 0 && !drawMode && (
              <div
                className="cv-empty-hint"
                style={{ transform: `translate(-50%, -50%) scale(${hintScale})` }}
                onPointerDown={e => e.stopPropagation()}
              >
                <span>Start from a template, drop an image, or press</span>
                <button type="button" onClick={() => onOpenCommand?.()}>/</button>
                <span>to quick-insert</span>
              </div>
            )}
          </div>

          {drawMode && (
            <svg
              className="draw-overlay"
              viewBox={`0 0 ${size.width} ${size.height}`}
              onPointerDown={onDrawPointerDown}
              style={{
                position: 'absolute',
                inset: 0,
                width: '100%',
                height: '100%',
                zIndex: 25,
                cursor: drawSettings?.tool === 'eraser' ? 'cell' : 'crosshair',
              }}
            >
              {liveStroke && drawSettings && drawSettings.tool !== 'eraser' && (
                drawSettings.tool === 'highlighter' ? (
                  <path
                    d={liveStroke.map(([x, y], i) => `${i === 0 ? 'M' : 'L'} ${x} ${y}`).join(' ')}
                    fill="none"
                    stroke={drawSettings.color}
                    strokeWidth={drawSettings.size}
                    strokeOpacity={0.35}
                    strokeLinecap="butt"
                    strokeLinejoin="round"
                  />
                ) : (
                  <path
                    d={pointsToStrokePath(liveStroke, drawSettings.size, drawSettings.tool, drawSettings.smoothing)}
                    fill={snapReady ? '#2440F0' : drawSettings.color}
                    fillOpacity={drawSettings.tool === 'marker' ? 0.88 : 1}
                  />
                )
              )}
            </svg>
          )}

          {viewPrefs.margins && (() => {
            const m = Math.max(24, Math.round(Math.min(size.width, size.height) * 0.04));
            return (
              <div
                className="cv-margin-overlay"
                aria-hidden="true"
                style={{
                  left: m,
                  top: m,
                  width: Math.max(10, size.width - m * 2),
                  height: Math.max(10, size.height - m * 2),
                  borderWidth: 1 / view.zoom,
                }}
              />
            );
          })()}

          {viewPrefs.bleed && (() => {
            const bleedPx = 11.34;
            return (
              <div
                className="cv-bleed-overlay"
                aria-hidden="true"
                style={{
                  left: -bleedPx,
                  top: -bleedPx,
                  width: size.width + bleedPx * 2,
                  height: size.height + bleedPx * 2,
                  borderWidth: 1.25 / view.zoom,
                }}
              />
            );
          })()}

          {viewPrefs.guides && (
            <>
              {(design.guides?.x ?? []).map((gx, gi) => (
                <div
                  key={`ugx-${gi}`}
                  className="cv-user-guide is-x"
                  style={{ left: gx, width: Math.max(1, 1.5 / view.zoom), height: size.height }}
                  onPointerDown={e => startGuideDrag('x', gi, e)}
                  title={`Guide X: ${gx}px (drag off canvas to remove)`}
                />
              ))}
              {(design.guides?.y ?? []).map((gy, gi) => (
                <div
                  key={`ugy-${gi}`}
                  className="cv-user-guide is-y"
                  style={{ top: gy, height: Math.max(1, 1.5 / view.zoom), width: size.width }}
                  onPointerDown={e => startGuideDrag('y', gi, e)}
                  title={`Guide Y: ${gy}px (drag off canvas to remove)`}
                />
              ))}
            </>
          )}

          {commentPins.map(pin => (
            <button
              key={pin.key}
              className="cv-comment-pin"
              style={{
                left: pin.x,
                top: pin.y,
                transform: `translate(-50%, -50%) scale(${1 / view.zoom})`,
              }}
              onPointerDown={e => e.stopPropagation()}
              onClick={e => { e.stopPropagation(); onCommentClick?.({ elementId: pin.elementId, x: pin.x, y: pin.y }); }}
              onContextMenu={e => { e.preventDefault(); e.stopPropagation(); onCommentClick?.({ elementId: pin.elementId, x: pin.x, y: pin.y }); }}
              title={`${pin.count} ${pin.count === 1 ? 'comment' : 'comments'}`}
              aria-label={`Open ${pin.count} ${pin.count === 1 ? 'comment' : 'comments'}`}
            >
              <EditrimIcon name="comment" size={12} />
              {pin.count > 1 && <span>{pin.count}</span>}
            </button>
          ))}

          {marquee && (
            <div
              className="cv-marquee"
              aria-hidden="true"
              style={{
                left: marquee.x,
                top: marquee.y,
                width: marquee.w,
                height: marquee.h,
                borderWidth: 1 / view.zoom,
              }}
            />
          )}

          {guides.x !== null && (
            <div className="cv-guide cv-guide-x" style={{ left: guides.x, width: 1 / view.zoom, height: size.height }} />
          )}
          {guides.y !== null && (
            <div className="cv-guide cv-guide-y" style={{ top: guides.y, height: 1 / view.zoom, width: size.width }} />
          )}

          {gaps.map(gap => (
            <div
              key={gap.id}
              className="cv-gap"
              aria-hidden="true"
              style={{
                left: gap.x,
                top: gap.y,
                transform: `translate(-50%, -50%) scale(${1 / view.zoom})`,
              }}
            >
              {gap.label}
            </div>
          ))}

          {hoveredEl && (
            <div
              className="cv-hover-box"
              aria-hidden="true"
              style={{
                left: hoveredEl.x,
                top: hoveredEl.y,
                width: hoveredEl.w,
                height: hoveredEl.h,
                transform: `rotate(${hoveredEl.rotation}deg)`,
                borderWidth: 1.25 / view.zoom,
              }}
            />
          )}

          {groupBox && (
            <div
              className="cv-sel-group"
              style={{
                left: groupBox.x,
                top: groupBox.y,
                width: groupBox.w,
                height: groupBox.h,
                borderWidth: 1.5 / view.zoom,
              }}
            >
              {handlesVisible && visibleHandlesFor(groupBox.w, groupBox.h).map(h => (
                <span
                  key={h.id}
                  data-handle={h.id}
                  className={`cv-handle ${h.id.length === 1 ? 'is-edge' : 'is-corner'}`}
                  style={handleStyle(h, 0)}
                  onPointerDown={e => startResize(e, h.id)}
                />
              ))}
            </div>
          )}

          {single && (
            <div
              className={`cv-sel ${single.locked ? 'is-locked' : ''}`}
              style={{
                left: single.x,
                top: single.y,
                width: single.w,
                height: single.h,
                transform: `rotate(${single.rotation}deg)`,
                borderWidth: 1.5 / view.zoom,
              }}
            >
              {handlesVisible && (
                <>
                  <div
                    className="cv-rotate-stem"
                    style={{ width: 1.25 / view.zoom, height: 24 / view.zoom, top: -24 / view.zoom }}
                  />
                  <span
                    className="cv-rotate"
                    style={{
                      width: 20 / view.zoom,
                      height: 20 / view.zoom,
                      top: -34 / view.zoom,
                      borderWidth: 1.5 / view.zoom,
                      ['--cv-hit-pad' as string]: `${hitPad}px`,
                    }}
                    onPointerDown={startRotate}
                    title="Rotate (Shift for 15° steps)"
                  >
                    <EditrimIcon name="rotate" size={11 / view.zoom} strokeWidth={2} className="cv-rotate-icon" />
                  </span>
                  {visibleHandlesFor(single.w, single.h, single.type === 'shape' && single.shape === 'line').map(h => (
                    <span
                      key={h.id}
                      data-handle={h.id}
                      className={`cv-handle ${h.id.length === 1 ? 'is-edge' : 'is-corner'}`}
                      style={handleStyle(h, single.rotation)}
                      onPointerDown={e => startResize(e, h.id)}
                    />
                  ))}
                </>
              )}
            </div>
          )}

          {single && croppingId === single.id && single.type === 'image' && (() => {
            const img = single as ImageElement;
            const z = Math.max(1, img.zoom ?? 1);
            return (
              <GlassCard
                blur={8}
                tint={0.78}
                className="cv-crop-bar rounded-full"
                style={{
                  left: single.x + single.w / 2,
                  top: single.y + single.h + 14 / view.zoom,
                  transform: `translate(-50%, 0) scale(${hintScale})`,
                  transformOrigin: 'top center',
                }}
                onPointerDown={e => e.stopPropagation()}
              >
                <span className="cv-crop-label">Drag photo to pan</span>
                <label className="cv-crop-zoom">
                  <span>Zoom</span>
                  <input
                    type="range"
                    min={100}
                    max={300}
                    value={Math.round(z * 100)}
                    onChange={e => {
                      const nextZ = Number(e.target.value) / 100;
                      const maxPan = (nextZ - 1) / (2 * nextZ);
                      updateElements({
                        [img.id]: {
                          zoom: round(nextZ, 100),
                          offsetX: clamp(img.offsetX ?? 0, -maxPan, maxPan),
                          offsetY: clamp(img.offsetY ?? 0, -maxPan, maxPan),
                        } as Partial<ImageElement>,
                      }, { merge: `crop-${img.id}` });
                    }}
                  />
                  <b>{Math.round(z * 100)}%</b>
                </label>
                <button
                  type="button"
                  onClick={() => updateElements({ [img.id]: { zoom: 1, offsetX: 0, offsetY: 0 } as Partial<ImageElement> })}
                >
                  Reset
                </button>
                <button type="button" className="is-done" onClick={() => setCroppingId?.(null)}>
                  Done
                </button>
              </GlassCard>
            );
          })()}

          {hint && (
            <div
              className="cv-hint"
              style={{
                left: hint.x,
                top: hint.y - 10 / view.zoom,
                transform: `translate(-50%, -100%) scale(${hintScale})`,
                transformOrigin: 'bottom center',
              }}
            >
              {hint.text}
            </div>
          )}
        </div>
      </div>

      {viewPrefs.rulers && (() => {
        const vpW = viewportRef.current?.clientWidth || 1000;
        const vpH = viewportRef.current?.clientHeight || 700;
        const step = view.zoom < 0.35 ? 200 : view.zoom < 0.75 ? 100 : 50;
        const startX = Math.floor(-view.pan.x / view.zoom / step) * step;
        const endX = Math.ceil((vpW - view.pan.x) / view.zoom / step) * step;
        const startY = Math.floor(-view.pan.y / view.zoom / step) * step;
        const endY = Math.ceil((vpH - view.pan.y) / view.zoom / step) * step;
        const xTicks: number[] = [];
        for (let t = startX; t <= endX; t += step) xTicks.push(t);
        const yTicks: number[] = [];
        for (let t = startY; t <= endY; t += step) yTicks.push(t);
        return (
          <>
            <div className="cv-ruler-corner" aria-hidden="true" />
            <div
              className="cv-ruler cv-ruler-top"
              title="Drag down to add horizontal guide"
              onPointerDown={e => startGuideDrag('y', null, e)}
            >
              {xTicks.map(t => (
                <span key={t} className="cv-ruler-tick" style={{ left: t * view.zoom + view.pan.x }}>
                  <b>{t}</b>
                </span>
              ))}
            </div>
            <div
              className="cv-ruler cv-ruler-left"
              title="Drag right to add vertical guide"
              onPointerDown={e => startGuideDrag('x', null, e)}
            >
              {yTicks.map(t => (
                <span key={t} className="cv-ruler-tick" style={{ top: t * view.zoom + view.pan.y }}>
                  <b>{t}</b>
                </span>
              ))}
            </div>
          </>
        );
      })()}

      <div className="cv-controls-wrap" onPointerDown={e => e.stopPropagation()}>
        {zoomMenuOpen && (
          <GlassCard blur={10} tint={0.84} className="cv-zoom-menu rounded-[14px]" role="menu">
            <button type="button" onClick={() => { fit(); setZoomMenuOpen(false); }}>Fit</button>
            {[50, 75, 100, 150, 200].map(pct => (
              <button key={pct} type="button" onClick={() => { setZoomTo(pct / 100); setZoomMenuOpen(false); }}>
                {pct}%
              </button>
            ))}
          </GlassCard>
        )}
        <GlassButtonGroup
          size="sm"
          material="clear"
          tint={0.78}
          className="cv-controls"
          aria-label="Canvas zoom, fullscreen and shortcuts"
        >
          <GlassButtonGroupItem onClick={() => zoomBy(0.9)} aria-label="Zoom out" title="Zoom out">
            <EditrimIcon name="minus" size={15} />
          </GlassButtonGroupItem>
          <input
            type="range"
            className="cv-zoom-slider"
            aria-label="Zoom level"
            min={10}
            max={250}
            value={clamp(Math.round(view.zoom * 100), 10, 250)}
            onChange={e => setZoomTo(Number(e.target.value) / 100)}
          />
          <GlassButtonGroupItem onClick={() => zoomBy(1.1)} aria-label="Zoom in" title="Zoom in">
            <EditrimIcon name="plus" size={15} />
          </GlassButtonGroupItem>
          <GlassButtonGroupItem
            className="cv-zoom-val"
            onClick={() => setZoomMenuOpen(v => !v)}
            title="Zoom presets"
            aria-expanded={zoomMenuOpen}
          >
            {Math.round(view.zoom * 100)}%
          </GlassButtonGroupItem>
          <GlassButtonGroupSeparator />
          <GlassButtonGroupItem onClick={fit} aria-label="Fit to screen" title="Fit to screen">
            <EditrimIcon name="fit" size={15} />
          </GlassButtonGroupItem>
          <GlassButtonGroupItem
            onClick={toggleFullscreen}
            aria-label={isFullscreen ? 'Exit full screen' : 'Full screen'}
            title={isFullscreen ? 'Exit full screen' : 'Full screen'}
          >
            {isFullscreen ? (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M8 3v3a2 2 0 0 1-2 2H3M21 8h-3a2 2 0 0 1-2-2V3M3 16h3a2 2 0 0 1 2 2v3M16 21v-3a2 2 0 0 1 2-2h3" />
              </svg>
            ) : (
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
              </svg>
            )}
          </GlassButtonGroupItem>
          <GlassButtonGroupSeparator />
          <GlassButtonGroupItem onClick={onOpenShortcuts} className="cv-help" aria-label="Keyboard shortcuts" title="Keyboard shortcuts">
            ?
          </GlassButtonGroupItem>
        </GlassButtonGroup>
      </div>
    </div>
  );
}
