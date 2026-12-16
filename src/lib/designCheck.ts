import { normalizeColor } from './colors';
import type { BrandKit, DesignSize, El, Page, ShapeElement, TextElement } from './types';
import { clamp } from './utils';

export type CheckSeverity = 'critical' | 'warning' | 'tip';
export type CheckCategory = 'contrast' | 'typography' | 'layout' | 'content';

export type DesignIssue = {
  id: string;
  pageIndex: number;
  pageName: string;
  elementId?: string;
  elementIds?: string[];
  severity: CheckSeverity;
  category: CheckCategory;
  title: string;
  detail: string;
  fixLabel?: string;
  autoFix?: (page: Page, size: DesignSize, brand: BrandKit) => Page;
};

export type DesignAuditReport = {
  score: number;
  issues: DesignIssue[];
  counts: { critical: number; warning: number; tip: number };
};

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map(c => c + c).join('') : clean.padEnd(6, '0').slice(0, 6);
  return [parseInt(full.slice(0, 2), 16) || 0, parseInt(full.slice(2, 4), 16) || 0, parseInt(full.slice(4, 6), 16) || 0];
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map(v => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function wcagContrast(hexA: string, hexB: string): number {
  const la = relativeLuminance(hexA);
  const lb = relativeLuminance(hexB);
  const hi = Math.max(la, lb);
  const lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}

function blendHex(a: string, b: string, ratio = 0.5): string {
  const [ar, ag, ab] = hexToRgb(a);
  const [br, bg, bb] = hexToRgb(b);
  const mix = (x: number, y: number) => Math.round(x + (y - x) * ratio);
  return `#${[mix(ar, br), mix(ag, bg), mix(ab, bb)].map(v => v.toString(16).padStart(2, '0')).join('')}`;
}

export function bestInkForBackdrop(bgHex: string, brandColors: string[] = []): string {
  const candidates = ['#14130F', '#FFFFFF', ...brandColors]
    .map(c => normalizeColor(c))
    .filter((c): c is string => Boolean(c));
  let best = wcagContrast('#14130F', bgHex) >= wcagContrast('#FFFFFF', bgHex) ? '#14130F' : '#FFFFFF';
  let bestScore = wcagContrast(best, bgHex);
  for (const c of candidates) {
    const r = wcagContrast(c, bgHex);
    if (r >= 4.5 && brandColors.some(b => normalizeColor(b) === c)) {
      return c;
    }
    if (r > bestScore) {
      bestScore = r;
      best = c;
    }
  }
  return best;
}

function overlapArea(a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) {
  const ix = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const iy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  return ix * iy;
}

/** Find the visible fill color directly behind `el` (own badge fill -> backing shape -> page background). */
export function effectiveBackdropColor(el: El, page: Page): string | null {
  if (el.type === 'text' && el.background) {
    if (el.background.kind === 'solid') {
      const hex = normalizeColor(el.background.color);
      if (hex) return hex;
    }
    if (el.background.kind === 'linear') {
      const f = normalizeColor(el.background.from);
      const t = normalizeColor(el.background.to);
      if (f && t) return blendHex(f, t, 0.5);
    }
  }

  const idx = page.elements.findIndex(e => e.id === el.id);
  const cx = el.x + el.w / 2;
  const cy = el.y + el.h / 2;
  for (let i = (idx >= 0 ? idx - 1 : page.elements.length - 1); i >= 0; i--) {
    const candidate = page.elements[i];
    if (candidate.hidden || candidate.type !== 'shape') continue;
    const shape = candidate as ShapeElement;
    if (shape.shape === 'line' || shape.fill.kind === 'none') continue;
    if (cx < shape.x || cx > shape.x + shape.w || cy < shape.y || cy > shape.y + shape.h) continue;
    if (shape.fill.kind === 'solid') {
      const hex = normalizeColor(shape.fill.color);
      if (hex) return hex;
    }
    if (shape.fill.kind === 'linear') {
      const f = normalizeColor(shape.fill.from);
      const t = normalizeColor(shape.fill.to);
      if (f && t) return blendHex(f, t, 0.5);
    }
  }

  if (page.background.kind === 'solid') return normalizeColor(page.background.color);
  if (page.background.kind === 'linear') {
    const f = normalizeColor(page.background.from);
    const t = normalizeColor(page.background.to);
    if (f && t) return blendHex(f, t, 0.5);
  }
  if (page.background.kind === 'image' && page.background.overlay && (page.background.overlayOpacity ?? 0) >= 0.45) {
    return normalizeColor(page.background.overlay);
  }
  return null;
}

export function auditPage(page: Page, pageIndex: number, size: DesignSize, brand: BrandKit): DesignAuditReport {
  const issues: DesignIssue[] = [];
  const visible = page.elements.filter(e => !e.hidden);
  const pageName = page.name || `Page ${pageIndex + 1}`;
  const minEdge = Math.min(size.width, size.height);
  const safePad = Math.max(12, Math.round(minEdge * 0.025));
  const minReadableFont = Math.max(11, Math.round(minEdge * 0.012));

  // 1. Contrast, small text & empty text checks
  const textEls = visible.filter((e): e is TextElement => e.type === 'text');
  for (const t of textEls) {
    if (!t.text.trim()) {
      issues.push({
        id: `empty-txt-${t.id}`,
        pageIndex,
        pageName,
        elementId: t.id,
        severity: 'tip',
        category: 'content',
        title: 'Empty text box',
        detail: `An empty text layer sits at (${Math.round(t.x)}, ${Math.round(t.y)}).`,
        fixLabel: 'Remove',
        autoFix: p => ({ ...p, elements: p.elements.filter(el => el.id !== t.id) }),
      });
      continue;
    }

    const fg = normalizeColor(t.color);
    const bg = effectiveBackdropColor(t, page);
    if (fg && bg) {
      const ratio = wcagContrast(fg, bg);
      const isLarge = t.fontSize >= 24 || (t.fontSize >= 18.66 && t.fontWeight >= 700);
      const targetRatio = isLarge ? 3.0 : 4.5;
      if (ratio < targetRatio) {
        const suggested = bestInkForBackdrop(bg, brand.colors);
        issues.push({
          id: `contrast-${t.id}`,
          pageIndex,
          pageName,
          elementId: t.id,
          severity: ratio < 3.0 ? 'critical' : 'warning',
          category: 'contrast',
          title: 'Low text contrast',
          detail: `"${t.text.trim().slice(0, 24)}" has ${ratio.toFixed(1)}:1 contrast (target ${targetRatio}:1).`,
          fixLabel: `Switch to ${suggested.toUpperCase()}`,
          autoFix: p => ({
            ...p,
            elements: p.elements.map(el => (el.id === t.id ? { ...el, color: suggested } : el)),
          }),
        });
      }
    }

    if (t.fontSize < minReadableFont) {
      issues.push({
        id: `small-txt-${t.id}`,
        pageIndex,
        pageName,
        elementId: t.id,
        severity: 'warning',
        category: 'typography',
        title: 'Text may look too small',
        detail: `"${t.text.trim().slice(0, 22)}" is ${Math.round(t.fontSize)}px (recommend ≥ ${minReadableFont}px on ${size.width}×${size.height}).`,
        fixLabel: `Bump to ${minReadableFont}px`,
        autoFix: p => ({
          ...p,
          elements: p.elements.map(el => (el.id === t.id && el.type === 'text' ? { ...el, fontSize: minReadableFont } : el)),
        }),
      });
    }
  }

  // 2. Font family sprawl (> 3 distinct families)
  const nonEmptyTexts = textEls.filter(t => t.text.trim().length > 0);
  const families = new Map<string, number>();
  for (const t of nonEmptyTexts) {
    families.set(t.fontFamily, (families.get(t.fontFamily) ?? 0) + 1);
  }
  if (families.size > 3) {
    const maxFs = nonEmptyTexts.reduce((m, t) => Math.max(m, t.fontSize), 0);
    const headingCandidate = [...nonEmptyTexts].sort((a, b) => b.fontSize - a.fontSize)[0]?.fontFamily ?? brand.fonts[0] ?? 'Inter';
    const bodyCandidate = [...families.entries()].sort((a, b) => b[1] - a[1]).find(([f]) => f !== headingCandidate)?.[0] ?? brand.fonts[1] ?? headingCandidate;
    issues.push({
      id: `font-sprawl-${page.id}`,
      pageIndex,
      pageName,
      severity: 'tip',
      category: 'typography',
      title: `${families.size} different fonts used`,
      detail: `Using more than 3 fonts can look cluttered. Pairing ${headingCandidate} + ${bodyCandidate} keeps hierarchy crisp.`,
      fixLabel: 'Unify to 2 fonts',
      autoFix: p => ({
        ...p,
        elements: p.elements.map(el =>
          el.type === 'text' && !el.locked
            ? { ...el, fontFamily: el.fontSize >= maxFs * 0.65 ? headingCandidate : bodyCandidate }
            : el,
        ),
      }),
    });
  }

  // 3. Edge / Margin clipping & empty placeholders
  for (const el of visible) {
    if (el.type === 'image' && !el.src) {
      issues.push({
        id: `empty-img-${el.id}`,
        pageIndex,
        pageName,
        elementId: el.id,
        severity: 'warning',
        category: 'content',
        title: 'Empty image placeholder',
        detail: `${el.name || 'Image'} has no photo assigned yet.`,
        fixLabel: 'Remove',
        autoFix: p => ({ ...p, elements: p.elements.filter(e => e.id !== el.id) }),
      });
      continue;
    }

    const completelyOut = el.x + el.w <= 0 || el.y + el.h <= 0 || el.x >= size.width || el.y >= size.height;
    if (completelyOut) {
      issues.push({
        id: `offcanvas-${el.id}`,
        pageIndex,
        pageName,
        elementId: el.id,
        severity: 'warning',
        category: 'layout',
        title: 'Off-canvas element',
        detail: `"${el.name}" sits completely outside the page boundaries.`,
        fixLabel: 'Bring into view',
        autoFix: p => ({
          ...p,
          elements: p.elements.map(item =>
            item.id === el.id
              ? {
                  ...item,
                  x: clamp(item.x, safePad, Math.max(safePad, size.width - item.w - safePad)),
                  y: clamp(item.y, safePad, Math.max(safePad, size.height - item.h - safePad)),
                }
              : item,
          ),
        }),
      });
      continue;
    }

    if (el.type === 'text' || el.type === 'qr') {
      const fitsInside = el.w <= size.width - safePad * 2 && el.h <= size.height - safePad * 2;
      const clipped =
        el.x < 4 || el.y < 4 || el.x + el.w > size.width - 4 || el.y + el.h > size.height - 4;
      if (clipped && fitsInside) {
        issues.push({
          id: `margin-${el.id}`,
          pageIndex,
          pageName,
          elementId: el.id,
          severity: 'warning',
          category: 'layout',
          title: 'Too close to page edge',
          detail: `"${el.type === 'text' ? el.text.trim().slice(0, 20) || el.name : el.name}" risks getting trimmed or clipped.`,
          fixLabel: 'Nudge into safe zone',
          autoFix: p => ({
            ...p,
            elements: p.elements.map(item =>
              item.id === el.id
                ? {
                    ...item,
                    x: clamp(item.x, safePad, size.width - item.w - safePad),
                    y: clamp(item.y, safePad, size.height - item.h - safePad),
                  }
                : item,
            ),
          }),
        });
      }
    }
  }

  // 4. Overlapping text boxes
  for (let i = 0; i < nonEmptyTexts.length; i++) {
    for (let j = i + 1; j < nonEmptyTexts.length; j++) {
      const a = nonEmptyTexts[i];
      const b = nonEmptyTexts[j];
      const area = overlapArea(a, b);
      const minArea = Math.min(Math.max(1, a.w * a.h), Math.max(1, b.w * b.h));
      if (area / minArea > 0.25) {
        issues.push({
          id: `overlap-${a.id}-${b.id}`,
          pageIndex,
          pageName,
          elementId: b.id,
          elementIds: [a.id, b.id],
          severity: 'warning',
          category: 'layout',
          title: 'Overlapping text layers',
          detail: `"${a.text.trim().slice(0, 16)}" and "${b.text.trim().slice(0, 16)}" overlap by ${Math.round((area / minArea) * 100)}%.`,
        });
        break;
      }
    }
  }

  return buildReport(issues);
}

export function auditDesign(pages: Page[], size: DesignSize, brand: BrandKit): DesignAuditReport {
  const all = pages.flatMap((page, i) => auditPage(page, i, size, brand).issues);
  return buildReport(all);
}

function buildReport(issues: DesignIssue[]): DesignAuditReport {
  const order: Record<CheckSeverity, number> = { critical: 0, warning: 1, tip: 2 };
  const sorted = [...issues].sort((a, b) => order[a.severity] - order[b.severity]);
  const counts = { critical: 0, warning: 0, tip: 0 };
  for (const item of sorted) counts[item.severity]++;
  const score = Math.max(12, Math.min(100, 100 - counts.critical * 16 - counts.warning * 8 - counts.tip * 3));
  return { score, issues: sorted, counts };
}
