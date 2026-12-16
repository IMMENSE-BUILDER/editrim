import type { El, Page, Paint } from './types';
import { resolveSrc } from './storage';

let probe: CanvasRenderingContext2D | null = null;

function probeContext() {
  if (!probe) {
    const c = document.createElement('canvas');
    c.width = 1;
    c.height = 1;
    probe = c.getContext('2d', { willReadFrequently: true });
  }
  return probe;
}

/** Normalise any CSS colour to #rrggbb; transparent and unparseable colours return null. */
export function normalizeColor(color: string | undefined | null): string | null {
  if (!color || color === 'transparent' || color === 'none') return null;
  const ctx = probeContext();
  if (!ctx) return null;
  try {
    ctx.clearRect(0, 0, 1, 1);
    ctx.fillStyle = '#000000';
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
    if (a < 24) return null;
    return `#${[r, g, b].map(v => v.toString(16).padStart(2, '0')).join('')}`;
  } catch {
    return null;
  }
}

function rgb(hex: string): [number, number, number] {
  return [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
}

function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map(v => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function wcagRatio(hexA: string, hexB: string): number {
  const la = luminance(hexA);
  const lb = luminance(hexB);
  const hi = Math.max(la, lb);
  const lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}

export function contrastColor(hex: string): string {
  return luminance(hex) > 0.34 ? '#14130F' : '#FAF8F3';
}

export function pickReadableInk(bgHex: string, candidates: string[]): string {
  const normalized = candidates
    .map(c => normalizeColor(c))
    .filter((c): c is string => Boolean(c));
  const bestCandidate = [...normalized].sort((a, b) => wcagRatio(b, bgHex) - wcagRatio(a, bgHex))[0];
  if (bestCandidate && wcagRatio(bestCandidate, bgHex) >= 4.5) return bestCandidate;
  const darkInk = '#14130F';
  const lightInk = '#FAF8F3';
  return wcagRatio(darkInk, bgHex) >= wcagRatio(lightInk, bgHex) ? darkInk : lightInk;
}

function distance(a: string, b: string) {
  const [ar, ag, ab] = rgb(a);
  const [br, bg, bb] = rgb(b);
  return Math.hypot(ar - br, ag - bg, ab - bb);
}

function paintColors(paint: Paint | undefined): string[] {
  if (!paint) return [];
  if (paint.kind === 'solid') return [paint.color];
  if (paint.kind === 'linear') return [paint.from, paint.to];
  return [];
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  if (!src) return Promise.resolve(null);
  return new Promise(resolve => {
    const img = new Image();
    if (/^https?:/.test(src)) img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

async function imagePalette(src: string): Promise<string[]> {
  try {
    const resolved = await resolveSrc(src);
    const img = await loadImage(resolved);
    if (!img) return [];
    const canvas = document.createElement('canvas');
    const w = 48;
    const h = 48;
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return [];
    ctx.drawImage(img, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h).data;
    const buckets = new Map<string, number>();
    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3];
      if (a < 120) continue;
      const r = Math.round(data[i] / 32) * 32;
      const g = Math.round(data[i + 1] / 32) * 32;
      const b = Math.round(data[i + 2] / 32) * 32;
      const key = `#${[r, g, b].map(v => Math.min(255, v).toString(16).padStart(2, '0')).join('')}`;
      buckets.set(key, (buckets.get(key) ?? 0) + 1);
    }
    return [...buckets.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([color]) => color)
      .filter((color, i, all) => all.findIndex(other => distance(color, other) < 42) === i)
      .slice(0, 5);
  } catch {
    return [];
  }
}

/** Build a small, ordered palette from everything selected, including photo pixels. */
export async function paletteFromElements(elements: El[]): Promise<string[]> {
  const scores = new Map<string, number>();
  const add = (color: string | undefined | null, weight = 1) => {
    const hex = normalizeColor(color);
    if (!hex) return;
    scores.set(hex, (scores.get(hex) ?? 0) + weight);
  };

  await Promise.all(elements.map(async el => {
    if (el.type === 'text') {
      add(el.color, 4);
      paintColors(el.background).forEach(c => add(c, 1));
    } else if (el.type === 'shape') {
      paintColors(el.fill).forEach(c => add(c, 3));
      add(el.stroke, 1);
    } else if (el.type === 'icon') {
      add(el.color, 3);
    } else if (el.type === 'image') {
      const colors = await imagePalette(el.src);
      colors.forEach((c, i) => add(c, Math.max(2, 8 - i)));
      add(el.overlay, 1);
    }
  }));

  const ordered = [...scores.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c);
  const palette: string[] = [];
  ordered.forEach(color => {
    if (palette.every(existing => distance(existing, color) >= 38)) palette.push(color);
  });
  return palette.slice(0, 6);
}

/**
 * Recolour the page with semantic contrast roles, supporting `variant` shuffling.
 * Photos are never repainted and locked elements are preserved.
 */
export function applyPaletteToPage(page: Page, palette: string[], variant = 0): Page {
  const clean = palette
    .map(c => normalizeColor(c))
    .filter((c, i, all): c is string => Boolean(c) && all.indexOf(c) === i);
  const base = clean.length ? clean : ['#2440f0', '#f4f1ea', '#14130f', '#d8f55a'];
  const rot = ((variant % base.length) + base.length) % base.length;
  const rotated = [...base.slice(rot), ...base.slice(0, rot)];

  const bgColor = rotated[0];
  const surfaceColor = rotated[1] ?? rotated[0];
  const accents = rotated.slice(1).filter(c => c !== bgColor);
  const pool = accents.length ? accents : [contrastColor(bgColor)];

  const totalCanvas = page.elements.reduce((m, e) => Math.max(m, (e.x + e.w) * (e.y + e.h)), 1);
  let accentIdx = 0;
  const nextAccent = () => pool[(accentIdx++) % pool.length];

  // Track updated shape fills so text sitting inside cards gets contrast against that card's new fill.
  const shapeFillById = new Map<string, string>();
  const intermediate = page.elements.map(el => {
    if (el.locked) {
      if (el.type === 'shape' && el.fill.kind === 'solid') {
        const hex = normalizeColor(el.fill.color);
        if (hex) shapeFillById.set(el.id, hex);
      }
      return el;
    }
    if (el.type === 'shape') {
      const areaRatio = (el.w * el.h) / totalCanvas;
      const fillHex = areaRatio > 0.18 && surfaceColor !== bgColor ? surfaceColor : nextAccent();
      const fill = el.fill.kind === 'none' ? el.fill : { kind: 'solid' as const, color: fillHex };
      if (el.fill.kind !== 'none') shapeFillById.set(el.id, fillHex);
      const stroke = el.stroke && el.stroke !== 'transparent' ? pickReadableInk(bgColor, pool) : el.stroke;
      return { ...el, fill, stroke };
    }
    if (el.type === 'icon') {
      const color = pickReadableInk(bgColor, pool);
      return { ...el, color };
    }
    if (el.type === 'chart') {
      return {
        ...el,
        colors: pool,
        textColor: pickReadableInk(bgColor, [contrastColor(bgColor)]),
      };
    }
    return el;
  });

  const elements = intermediate.map((el, idx) => {
    if (el.locked || el.type !== 'text') return el;
    let backdrop = bgColor;
    if (el.background?.kind === 'solid') {
      const badgeBg = normalizeColor(el.background.color);
      if (badgeBg) backdrop = badgeBg;
    } else {
      const cx = el.x + el.w / 2;
      const cy = el.y + el.h / 2;
      for (let j = idx - 1; j >= 0; j--) {
        const behind = intermediate[j];
        if (behind.hidden || behind.type !== 'shape' || behind.shape === 'line' || behind.fill.kind === 'none') continue;
        if (cx >= behind.x && cx <= behind.x + behind.w && cy >= behind.y && cy <= behind.y + behind.h) {
          backdrop = shapeFillById.get(behind.id) ?? backdrop;
          break;
        }
      }
    }
    const accentCandidates = el.fontSize >= 28 ? [...pool, contrastColor(backdrop)] : [contrastColor(backdrop)];
    return { ...el, color: pickReadableInk(backdrop, accentCandidates) };
  });

  return {
    ...page,
    background: { kind: 'solid', color: bgColor },
    elements,
  };
}
