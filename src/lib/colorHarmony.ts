import { normalizeColor } from './colors';
import type { Page } from './types';

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map(c => c + c).join('') : clean.padEnd(6, '0').slice(0, 6);
  return [
    parseInt(full.slice(0, 2), 16) || 0,
    parseInt(full.slice(2, 4), 16) || 0,
    parseInt(full.slice(4, 6), 16) || 0,
  ];
}

export function hexToHsl(hex: string): [number, number, number] {
  const [r0, g0, b0] = hexToRgb(hex);
  const r = r0 / 255;
  const g = g0 / 255;
  const b = b0 / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, Math.round(l * 100)];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
  else if (max === g) h = ((b - r) / d + 2) / 6;
  else h = ((r - g) / d + 4) / 6;
  return [Math.round(h * 360), Math.round(s * 100), Math.round(l * 100)];
}

export function hslToHex(h: number, s: number, l: number): string {
  const hue = ((h % 360) + 360) % 360 / 360;
  const sat = Math.max(0, Math.min(100, s)) / 100;
  const lig = Math.max(0, Math.min(100, l)) / 100;
  if (sat === 0) {
    const v = Math.round(lig * 255).toString(16).padStart(2, '0');
    return `#${v}${v}${v}`;
  }
  const q = lig < 0.5 ? lig * (1 + sat) : lig + sat - lig * sat;
  const p = 2 * lig - q;
  const hue2rgb = (t: number) => {
    const x = t < 0 ? t + 1 : t > 1 ? t - 1 : t;
    if (x < 1 / 6) return p + (q - p) * 6 * x;
    if (x < 1 / 2) return q;
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
    return p;
  };
  const r = Math.round(hue2rgb(hue + 1 / 3) * 255);
  const g = Math.round(hue2rgb(hue) * 255);
  const b = Math.round(hue2rgb(hue - 1 / 3) * 255);
  return `#${[r, g, b].map(v => v.toString(16).padStart(2, '0')).join('')}`;
}

export function colorHarmonies(hex: string) {
  const norm = normalizeColor(hex) ?? '#2440f0';
  const [h, s, l] = hexToHsl(norm);
  const sat = Math.max(s, 36);
  const lig = Math.max(22, Math.min(76, l));
  return {
    shades: [92, 76, 60, 44, 28, 14].map(lv => hslToHex(h, sat, lv)),
    analogous: [-30, 0, 30, 60].map(off => hslToHex(h + off, sat, lig)),
    complementary: [norm, hslToHex(h + 180, sat, lig), hslToHex(h + 150, sat, lig), hslToHex(h + 210, sat, lig)],
    triadic: [0, 120, 240].map(off => hslToHex(h + off, sat, lig)),
  };
}

/** Fast synchronous extraction of ordered unique colors across all pages in the active design. */
export function extractDesignColors(pages: Page[]): string[] {
  const counts = new Map<string, number>();
  const bump = (c: string | undefined | null, weight = 1) => {
    const hex = normalizeColor(c);
    if (!hex) return;
    counts.set(hex, (counts.get(hex) ?? 0) + weight);
  };
  for (const p of pages) {
    if (p.background.kind === 'solid') bump(p.background.color, 3);
    else if (p.background.kind === 'linear') {
      bump(p.background.from, 2);
      bump(p.background.to, 2);
    }
    for (const el of p.elements) {
      if (el.hidden) continue;
      if (el.type === 'text') {
        bump(el.color, 2);
        if (el.background?.kind === 'solid') bump(el.background.color, 1);
      } else if (el.type === 'shape') {
        if (el.fill.kind === 'solid') bump(el.fill.color, 2);
        else if (el.fill.kind === 'linear') {
          bump(el.fill.from, 1);
          bump(el.fill.to, 1);
        }
        bump(el.stroke, 1);
      } else if (el.type === 'icon') {
        bump(el.color, 2);
      } else if (el.type === 'chart') {
        el.colors.forEach(c => bump(c, 1));
        bump(el.textColor, 1);
      }
    }
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([hex]) => hex)
    .slice(0, 10);
}

/* Lightweight shared context store for ColorField popovers across Inspector & LeftPanel. */
let documentColors: string[] = [];
let brandColors: string[] = [];
let recentColors: string[] = [];
const listeners = new Set<() => void>();

function notify() {
  listeners.forEach(fn => fn());
}

export function setDocumentColors(colors: string[]) {
  const next = colors.slice(0, 10);
  if (next.length === documentColors.length && next.every((c, i) => c === documentColors[i])) return;
  documentColors = next;
  notify();
}

export function setBrandColors(colors: string[]) {
  const next = colors.map(c => normalizeColor(c)).filter((c): c is string => Boolean(c)).slice(0, 8);
  if (next.length === brandColors.length && next.every((c, i) => c === brandColors[i])) return;
  brandColors = next;
  notify();
}

export function pushRecentColor(hex: string) {
  const norm = normalizeColor(hex);
  if (!norm) return;
  recentColors = [norm, ...recentColors.filter(c => c !== norm)].slice(0, 8);
  notify();
}

export function getColorContext() {
  return { documentColors, brandColors, recentColors };
}

export function subscribeColorContext(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
