import { useCallback, useEffect, useRef, useState } from 'react';
import type React from 'react';
import { EditrimIcon } from '../components/EditrimIcon';

import type { CanvasComment, El, GridElement, MockupElement, Page, Point, Rect, ShapeKind, TableElement } from '../lib/types';
import type { Design } from '../lib/types';
import { PageBackground, ElementView } from '../components/ElementView';
import { TableEditor } from './TableEditor';
import { createDrawing } from './factory';
import type { DrawSettings } from './Panels';
import { pointsToStrokePath } from '../lib/rich/drawing';
import { FONT_CSS_STACK } from '../lib/fonts';
import { paintToCss } from '../lib/render';
import { measureTextHeight } from '../lib/render';
import { clamp, rotatePoint, rotatedBBox, round, uid, unionRect } from '../lib/utils';
import '../styles/canvas-craft.css';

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

const CURSORS: Record<Handle, string> = {
  nw: 'nwse-resize',
  n: 'ns-resize',
  ne: 'nesw-resize',
  e: 'ew-resize',
  se: 'nwse-resize',
  s: 'ns-resize',
  sw: 'nesw-resize',
  w: 'ew-resize',
};

export type ViewPrefs = {
  rulers: boolean;
  margins: boolean;
  bleed: boolean;
  guides: boolean;
  grid?: boolean;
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
};

type View = { zoom: number; pan: Point };

const isTypingTarget = (t: EventTarget | null) => {
  const el = t as HTMLElement | null;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
};

/** Screen-space slop before a background drag becomes a marquee. */
const MARQUEE_THRESHOLD = 4;

const rectFromPoints = (a: Point, b: Point, maxW: number, maxH: number): Rect => {
  const x1 = clamp(Math.min(a.x, b.x), 0, maxW);
  const y1 = clamp(Math.min(a.y, b.y), 0, maxH);
  const x2 = clamp(Math.max(a.x, b.x), 0, maxW);
  const y2 = clamp(Math.max(a.y, b.y), 0, maxH);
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
  viewPrefs = { rulers: false, margins: false, bleed: false, guides: true, grid: true },
  onSetGuides,
  onAddElements,
  onRemoveElement,
  onDropAsset,
  onElementContextMenu,
  onCanvasContextMenu,
  onCommentClick,
  onOpenShortcuts,
}: Props) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>({ zoom: 0.5, pan: { x: 0, y: 0 } });
  const [space, setSpace] = useState(false);
  const [panning, setPanning] = useState(false);
  const [guides, setGuides] = useState<{ x: number | null; y: number | null }>({ x: null, y: null });
  const [gaps, setGaps] = useState<{ id: string; x: number; y: number; label: string; vertical: boolean }[]>([]);
  const [hint, setHint] = useState<{ text: string; x: number; y: number } | null>(null);
  const [marquee, setMarquee] = useState<Rect | null>(null);
  const [liveStroke, setLiveStroke] = useState<[number, number, number][] | null>(null);
  const [snapReady, setSnapReady] = useState(false);
  const drawPtsRef = useRef<[number, number, number][]>([]);
  const holdTimerRef = useRef<number | null>(null);
  const marqueeCleanup = useRef<(() => void) | null>(null);
  const fittedFor = useRef('');
  const [isFullscreen, setIsFullscreen] = useState(false);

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
      active = true;
      setMarquee(rectFromPoints(start, toPage(ev.clientX, ev.clientY), size.width, size.height));
    };

    const up = (ev: PointerEvent) => {
      const wasActive = active;
      const point = toPage(ev.clientX, ev.clientY);
      cleanup();
      if (!wasActive) {
        // A plain click on the page background still deselects, as before.
        setSelectedIds([]);
        return;
      }
      const rect = rectFromPoints(start, point, size.width, size.height);
      const hits = page.elements
        .filter(el => !el.hidden && rectsIntersect(rotatedBBox(el), rect))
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
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const onViewportDown = (e: React.PointerEvent) => {
    if (e.button === 1 || space || e.altKey) {
      e.preventDefault();
      startPan(e);
      return;
    }
    if (e.button === 0) {
      setSelectedIds([]);
      setEditingId(null);
    }
  };

  /* ---------- snapping ---------- */
  const snapDelta = (dx: number, dy: number, rects: Rect[], ignoreIds: string[], threshold: number) => {
    const bounds = unionRect(rects);
    if (!bounds) return { dx, dy, gx: null as number | null, gy: null as number | null };
    const moved = { x: bounds.x + dx, y: bounds.y + dy, w: bounds.w, h: bounds.h };
    const others = page.elements
      .filter(el => !ignoreIds.includes(el.id) && !el.hidden)
      .map(el => rotatedBBox(el));
    const xLines = [0, size.width / 2, size.width, ...(viewPrefs.guides ? (design.guides?.x ?? []) : [])];
    const yLines = [0, size.height / 2, size.height, ...(viewPrefs.guides ? (design.guides?.y ?? []) : [])];
    others.forEach(b => {
      xLines.push(b.x, b.x + b.w / 2, b.x + b.w);
      yLines.push(b.y, b.y + b.h / 2, b.y + b.h);
    });
    const movingX = [moved.x, moved.x + moved.w / 2, moved.x + moved.w];
    const movingY = [moved.y, moved.y + moved.h / 2, moved.y + moved.h];

    let bestX: { diff: number; line: number } | null = null;
    for (const m of movingX) {
      for (const l of xLines) {
        const diff = l - m;
        if (Math.abs(diff) <= threshold && (!bestX || Math.abs(diff) < Math.abs(bestX.diff))) {
          bestX = { diff, line: l };
        }
      }
    }
    let bestY: { diff: number; line: number } | null = null;
    for (const m of movingY) {
      for (const l of yLines) {
        const diff = l - m;
        if (Math.abs(diff) <= threshold && (!bestY || Math.abs(diff) < Math.abs(bestY.diff))) {
          bestY = { diff, line: l };
        }
      }
    }
    return {
      dx: dx + (bestX?.diff ?? 0),
      dy: dy + (bestY?.diff ?? 0),
      gx: bestX?.line ?? null,
      gy: bestY?.line ?? null,
    };
  };

  /* ---------- move element(s) ---------- */
  const startMove = (e: React.PointerEvent, id: string, forcedIds?: string[]) => {
    const target = page.elements.find(el => el.id === id);
    if (!target || target.locked) return;
    const ids = forcedIds ?? (selectedIds.includes(id) ? selectedIds : [id]);
    const movable = page.elements.filter(el => ids.includes(el.id) && !el.locked);
    if (!movable.length) return;
    const start = toPage(e.clientX, e.clientY);
    const originals = new Map(movable.map(el => [el.id, { x: el.x, y: el.y, w: el.w, h: el.h, rotation: el.rotation }]));
    const rects = movable.map(el => rotatedBBox(el));
    let moved = false;
    setHint(null);

    const move = (ev: PointerEvent) => {
      const p = toPage(ev.clientX, ev.clientY);
      let dx = p.x - start.x;
      let dy = p.y - start.y;
      if (!moved) {
        if (Math.hypot(dx, dy) < 1.5 / view.zoom) return;
        moved = true;
        pushHistory();
      }
      if (ev.shiftKey) {
        if (Math.abs(dx) > Math.abs(dy)) dy = 0;
        else dx = 0;
      }
      const snapped = snapDelta(dx, dy, rects, movable.map(el => el.id), 6 / view.zoom);
      setGuides({ x: snapped.gx, y: snapped.gy });

      /* Live spacing: the two nearest neighbours on each axis, so the drag can
         be placed to a real gap instead of by eye. */
      const bounds = unionRect(rects);
      if (bounds) {
        const moving = { x: bounds.x + snapped.dx, y: bounds.y + snapped.dy, w: bounds.w, h: bounds.h };
        const ignore = movable.map(el => el.id);
        const neighbours = page.elements.filter(el => !ignore.includes(el.id) && !el.hidden).map(el => rotatedBBox(el));
        setGaps(measureGaps(moving, neighbours));
      }
      const updates: Record<string, Partial<El>> = {};
      movable.forEach(el => {
        const o = originals.get(el.id)!;
        updates[el.id] = { x: round(o.x + snapped.dx, 0.1), y: round(o.y + snapped.dy, 0.1) };
      });
      updateElements(updates, { transient: true });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setGuides({ x: null, y: null });
      setGaps([]);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const groupMembers = (el: El) =>
    el.groupId ? page.elements.filter(x => x.groupId === el.groupId && !x.hidden) : [el];

  const onElementDown = (e: React.PointerEvent, el: El) => {
    if (e.button !== 0 || space || e.altKey) return;
    e.stopPropagation();
    if (editingId === el.id) return;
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
    if (!el.locked) startMove(e, el.id, finalIds);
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
    const originals = new Map(selected.map(el => [el.id, { x: el.x, y: el.y, w: el.w, h: el.h, rotation: el.rotation }]));
    const hasE = dir.includes('e');
    const hasW = dir.includes('w');
    const hasN = dir.includes('n');
    const hasS = dir.includes('s');
    let moved = false;

    const center = single
      ? { x: single.x + single.w / 2, y: single.y + single.h / 2 }
      : { x: bbox.x + bbox.w / 2, y: bbox.y + bbox.h / 2 };
    const rot = single?.rotation ?? 0;
    const startW = single?.w ?? bbox.w;
    const startH = single?.h ?? bbox.h;
    const aspect = startW / startH;

    const move = (ev: PointerEvent) => {
      if (!moved) {
        moved = true;
        pushHistory();
      }
      const p = toPage(ev.clientX, ev.clientY);
      if (single) {
        const local = rotatePoint({ x: p.x - center.x, y: p.y - center.y }, -rot);
        let nw = hasE ? local.x + startW / 2 : hasW ? startW / 2 - local.x : startW;
        let nh = hasS ? local.y + startH / 2 : hasN ? startH / 2 - local.y : startH;
        nw = Math.max(8, nw);
        nh = Math.max(8, nh);
        if (ev.shiftKey && (hasE || hasW) && (hasN || hasS)) {
          const s = Math.max(nw / startW, nh / startH);
          nw = startW * s;
          nh = startH * s;
        }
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
        const newCenter = { x: anchorWorld.x + centerOffset.x, y: anchorWorld.y + centerOffset.y };
        updateElements(
          {
            [single.id]: {
              x: round(newCenter.x - nw / 2, 0.1),
              y: round(newCenter.y - nh / 2, 0.1),
              w: round(nw, 0.1),
              h: round(nh, 0.1),
            },
          },
          { transient: true },
        );
        setHint({ text: `${Math.round(nw)} × ${Math.round(nh)}`, x: newCenter.x, y: newCenter.y - nh / 2 });
      } else {
        let nx = bbox.x;
        let ny = bbox.y;
        let nw = bbox.w;
        let nh = bbox.h;
        if (hasE) nw = p.x - bbox.x;
        if (hasW) {
          nw = bbox.x + bbox.w - p.x;
          nx = p.x;
        }
        if (hasS) nh = p.y - bbox.y;
        if (hasN) {
          nh = bbox.y + bbox.h - p.y;
          ny = p.y;
        }
        nw = Math.max(20, nw);
        nh = Math.max(20, nh);
        if (ev.shiftKey) {
          const s = Math.max(nw / bbox.w, nh / bbox.h);
          nw = bbox.w * s;
          nh = bbox.h * s;
          if (hasW) nx = bbox.x + bbox.w - nw;
          if (hasN) ny = bbox.y + bbox.h - nh;
        }
        const sx = nw / bbox.w;
        const sy = nh / bbox.h;
        const updates: Record<string, Partial<El>> = {};
        selected.forEach(el => {
          const o = originals.get(el.id)!;
          updates[el.id] = {
            x: round(nx + (o.x - bbox.x) * sx, 0.1),
            y: round(ny + (o.y - bbox.y) * sy, 0.1),
            w: round(o.w * sx, 0.1),
            h: round(o.h * sy, 0.1),
          };
        });
        updateElements(updates, { transient: true });
        setHint({ text: `${Math.round(nw)} × ${Math.round(nh)}`, x: nx + nw / 2, y: ny });
      }
    };

    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setHint(null);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    void aspect;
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
        pushHistory();
      }
      const p = toPage(ev.clientX, ev.clientY);
      const angle = Math.atan2(p.y - center.y, p.x - center.x) * (180 / Math.PI);
      let next = startRotation + angle - startAngle;
      if (ev.shiftKey) next = Math.round(next / 15) * 15;
      next = Math.round(next * 10) / 10;
      updateElements({ [el.id]: { rotation: next } }, { transient: true });
      setHint({ text: `${next}°`, x: center.x, y: el.y - 30 / view.zoom });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setHint(null);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const selectedEls = page.elements.filter(el => selectedIds.includes(el.id) && !el.hidden);
  const single = selectedEls.length === 1 ? selectedEls[0] : null;
  const singleBox = single ? rotatedBBox(single) : null;
  const groupBox = selectedEls.length > 1 ? unionRect(selectedEls.map(el => rotatedBBox(el))) : null;
  const handlesVisible = selectedEls.length > 0 && selectedEls.every(el => !el.locked);
  const hs = 9 / view.zoom;
  const hintScale = 1 / view.zoom;

  const editText = (el: El) => {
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

  /* ---------- image drop onto Grid or Mockup ---------- */
  const onPageDrop = async (e: React.DragEvent) => {
    e.preventDefault();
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
      if (el.type === 'grid') {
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
    return (
      <textarea
        className="cv-text-editor"
        value={el.text}
        autoFocus
        spellCheck={false}
        onChange={e => {
          const text = e.target.value;
          const nextH = Math.max(el.fontSize * el.lineHeight + pad * 2, measureTextHeight({ ...el, text }));
          updateElements({ [el.id]: { text, h: Math.round(nextH) } }, { merge: `text-${el.id}` });
        }}
        onBlur={() => setEditingId(null)}
        onPointerDown={e => e.stopPropagation()}
        onContextMenu={e => e.stopPropagation()}
        onKeyDown={e => {
          e.stopPropagation();
          if (e.key === 'Escape') (e.target as HTMLTextAreaElement).blur();
        }}
        style={{
          position: 'absolute',
          inset: 0,
          width: '100%',
          height: '100%',
          padding: pad,
          margin: 0,
          border: 'none',
          outline: 'none',
          resize: 'none',
          overflow: 'hidden',
          boxSizing: 'border-box',
          background: el.background && el.background.kind !== 'none' ? paintToCss(el.background) : 'transparent',
          borderRadius: el.backgroundRadius || 0,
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
          zIndex: 6,
        }}
      />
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
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      if (idx === null) return;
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
  };

  return (
    <div
      className={`cv-viewport ${space ? 'is-space' : ''} ${panning ? 'is-panning' : ''}`}
      ref={viewportRef}
      onPointerDown={onViewportDown}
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
          className="cv-page"
          ref={pageRef}
          onPointerDown={onPageDown}
          onDragOver={e => e.preventDefault()}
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
              return (
                <div
                  key={el.id}
                  data-element-id={el.id}
                  className={`cv-el ${selectedIds.includes(el.id) ? 'is-selected' : ''} ${el.locked ? 'is-locked' : ''}`}
                  style={{
                    left: el.x,
                    top: el.y,
                    width: el.w,
                    height: el.h,
                    transform: `rotate(${el.rotation}deg)`,
                    opacity: el.opacity,
                    cursor: el.locked ? 'default' : space ? 'grab' : 'move',
                  }}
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
                      : <ElementView el={el} page={page} />}
                  {el.locked && selectedIds.includes(el.id) && (
                    <span className="cv-lock-badge"><EditrimIcon name="lock" size={Math.max(8, 10 / view.zoom)} /></span>
                  )}
                </div>
              );
            })}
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
              {handlesVisible && HANDLES.map(h => (
                <span
                  key={h.id}
                  className="cv-handle"
                  style={{
                    left: `${h.x}%`,
                    top: `${h.y}%`,
                    width: hs,
                    height: hs,
                    borderWidth: 1.5 / view.zoom,
                    cursor: CURSORS[h.id],
                  }}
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
                    style={{ width: 1 / view.zoom, height: 26 / view.zoom, top: -26 / view.zoom }}
                  />
                  <span
                    className="cv-rotate"
                    style={{
                      width: 18 / view.zoom,
                      height: 18 / view.zoom,
                      top: -35 / view.zoom,
                      borderWidth: 1.5 / view.zoom,
                    }}
                    onPointerDown={startRotate}
                    title="Rotate"
                  >
                    <EditrimIcon name="rotate" size={11 / view.zoom} strokeWidth={2} className="cv-rotate-icon" />
                  </span>
                  {HANDLES.map(h => (
                    <span
                      key={h.id}
                      className="cv-handle"
                      style={{
                        left: `${h.x}%`,
                        top: `${h.y}%`,
                        width: hs,
                        height: hs,
                        borderWidth: 1.5 / view.zoom,
                        cursor: CURSORS[h.id],
                      }}
                      onPointerDown={e => startResize(e, h.id)}
                    />
                  ))}
                </>
              )}
            </div>
          )}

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

      <div
        className="cv-controls cv-controls-plain"
        role="toolbar"
        aria-label="Canvas zoom, fullscreen and shortcuts"
        onPointerDown={e => e.stopPropagation()}
      >
        <button type="button" onClick={() => zoomBy(0.9)} aria-label="Zoom out" title="Zoom out">
          <EditrimIcon name="minus" size={15} />
        </button>
        <button type="button" className="cv-zoom-val" onClick={() => zoomBy(1 / view.zoom)} title="Reset zoom (100%)">
          {Math.round(view.zoom * 100)}%
        </button>
        <button type="button" onClick={() => zoomBy(1.1)} aria-label="Zoom in" title="Zoom in">
          <EditrimIcon name="plus" size={15} />
        </button>
        <span className="cv-ctrl-sep" aria-hidden="true" />
        <button type="button" onClick={fit} aria-label="Fit to screen" title="Fit to screen">
          <EditrimIcon name="fit" size={15} />
        </button>
        <button
          type="button"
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
        </button>
        <span className="cv-ctrl-sep" aria-hidden="true" />
        <button type="button" onClick={onOpenShortcuts} className="cv-help" aria-label="Keyboard shortcuts" title="Keyboard shortcuts">
          ?
        </button>
      </div>
    </div>
  );
}
