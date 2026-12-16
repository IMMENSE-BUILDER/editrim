import LZString from 'lz-string';
import type { Align, Background, Design, El, ElementLink, Paint, Page, Shadow, VAlign } from './types';
import { isVisibleLayer, renderSnapshot, validSnapshotSize } from './snapshot';
import { safeCssColor, safeHref, safeMediaSrc, stripDangerousKeys } from './safeUrl';
import { sanitizeSvgDataUrl } from './safeSvg';

const MAX_COMPRESSED_CHARS = 120_000;
const MAX_JSON_CHARS = 1_500_000;
const MAX_PAGES = 50;
const MAX_ELEMENTS_PER_PAGE = 400;
const VALID_ELEMENT_TYPES = new Set([
  'text', 'shape', 'image', 'icon', 'chart', 'table', 'drawing', 'qr', 'grid', 'mockup', 'connector',
]);
const VALID_ALIGNS = new Set<Align>(['left', 'center', 'right']);
const VALID_VALIGNS = new Set<VAlign>(['top', 'middle', 'bottom']);
const VALID_FITS = new Set(['cover', 'contain']);
const VALID_SHAPES = new Set([
  'rect', 'ellipse', 'triangle', 'line', 'star', 'diamond', 'hexagon',
  'blob', 'heart', 'arrow', 'burst', 'wave', 'ring',
]);
const VALID_MASKS = new Set(['none', 'rect', 'ellipse', 'triangle', 'diamond', 'hexagon', 'star', 'blob', 'heart']);

const fin = (v: unknown, fallback: number, min = -50_000, max = 50_000) => {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
};

const shortStr = (v: unknown, fallback: string, max = 500) =>
  typeof v === 'string' ? v.slice(0, max) : fallback;

function cleanSrc(raw: unknown): string {
  const src = safeMediaSrc(raw);
  if (!src || /^(asset|blob):/i.test(src)) return '';
  if (/^data:image\/svg\+xml/i.test(src)) {
    return sanitizeSvgDataUrl(src);
  }
  return src;
}

function cleanPaint(raw: unknown, fallbackColor = '#14130F'): Paint {
  if (!raw || typeof raw !== 'object') return { kind: 'solid', color: fallbackColor };
  const p = raw as Record<string, unknown>;
  if (p.kind === 'none') return { kind: 'none' };
  if (p.kind === 'linear') {
    return {
      kind: 'linear',
      from: safeCssColor(p.from, fallbackColor),
      to: safeCssColor(p.to, fallbackColor),
      angle: fin(p.angle, 135, -360, 360),
    };
  }
  return { kind: 'solid', color: safeCssColor(p.color, fallbackColor) };
}

function cleanShadow(raw: unknown): Shadow | null {
  if (!raw || typeof raw !== 'object') return null;
  const s = raw as Record<string, unknown>;
  return {
    x: fin(s.x, 0, -200, 200),
    y: fin(s.y, 0, -200, 200),
    blur: fin(s.blur, 0, 0, 200),
    color: safeCssColor(s.color, 'rgba(0,0,0,0.2)'),
  };
}

function cleanLink(raw: unknown): ElementLink | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const l = raw as Record<string, unknown>;
  const pageId = typeof l.pageId === 'string' && l.pageId.trim() ? l.pageId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80) : undefined;
  const url = safeHref(l.url) ?? undefined;
  if (!pageId && !url) return undefined;
  return { ...(pageId ? { pageId } : {}), ...(url ? { url } : {}) };
}

function cleanBackground(raw: unknown): Background {
  if (!raw || typeof raw !== 'object') return { kind: 'solid', color: '#FFFFFF' };
  const b = raw as Record<string, unknown>;
  if (b.kind === 'linear') {
    return {
      kind: 'linear',
      from: safeCssColor(b.from, '#FFFFFF'),
      to: safeCssColor(b.to, '#F4F1EA'),
      angle: fin(b.angle, 135, -360, 360),
    };
  }
  if (b.kind === 'image') {
    const src = cleanSrc(b.src);
    if (!src) return { kind: 'solid', color: '#FFFFFF' };
    return {
      kind: 'image',
      src,
      ...(b.overlay ? { overlay: safeCssColor(b.overlay, 'transparent') } : {}),
      ...(b.overlayOpacity !== undefined ? { overlayOpacity: fin(b.overlayOpacity, 0, 0, 1) } : {}),
      ...(b.blur !== undefined ? { blur: fin(b.blur, 0, 0, 60) } : {}),
      ...(b.fit === 'contain' || b.fit === 'cover' ? { fit: b.fit } : {}),
    };
  }
  return { kind: 'solid', color: safeCssColor(b.color, '#FFFFFF') };
}

function cleanElement(raw: unknown, idx: number): El | null {
  if (!raw || typeof raw !== 'object') return null;
  const e = raw as Record<string, unknown>;
  const type = typeof e.type === 'string' ? e.type : '';
  if (!VALID_ELEMENT_TYPES.has(type)) return null;

  const base = {
    id: shortStr(e.id, `el_${idx}`, 80).replace(/[^a-zA-Z0-9_-]/g, '') || `el_${idx}`,
    name: shortStr(e.name, type, 120),
    x: fin(e.x, 0),
    y: fin(e.y, 0),
    w: fin(e.w, 100, 1, 20_000),
    h: fin(e.h, 100, 1, 20_000),
    rotation: fin(e.rotation, 0, -3600, 3600),
    opacity: fin(e.opacity, 1, 0, 1),
    ...(e.locked ? { locked: true } : {}),
    ...(e.hidden ? { hidden: true } : {}),
    ...(typeof e.groupId === 'string' ? { groupId: e.groupId.slice(0, 80) } : {}),
    shadow: cleanShadow(e.shadow),
    link: cleanLink(e.link),
  };

  if (type === 'text') {
    const align = VALID_ALIGNS.has(e.align as Align) ? (e.align as Align) : 'left';
    const valign = VALID_VALIGNS.has(e.valign as VAlign) ? (e.valign as VAlign) : 'top';
    return {
      ...base,
      type: 'text',
      text: shortStr(e.text, '', 10_000),
      fontFamily: shortStr(e.fontFamily, 'Inter', 80),
      fontSize: fin(e.fontSize, 24, 4, 800),
      fontWeight: Math.round(fin(e.fontWeight, 400, 100, 900)),
      italic: Boolean(e.italic),
      underline: Boolean(e.underline),
      uppercase: Boolean(e.uppercase),
      color: safeCssColor(e.color, '#14130F'),
      align,
      valign,
      lineHeight: fin(e.lineHeight, 1.2, 0.5, 4),
      letterSpacing: fin(e.letterSpacing, 0, -40, 200),
      ...(e.background ? { background: cleanPaint(e.background, 'transparent') } : {}),
      ...(e.backgroundRadius !== undefined ? { backgroundRadius: fin(e.backgroundRadius, 0, 0, 500) } : {}),
      ...(e.padding !== undefined ? { padding: fin(e.padding, 0, 0, 400) } : {}),
      ...(e.strokeColor ? { strokeColor: safeCssColor(e.strokeColor, 'transparent') } : {}),
      ...(e.strokeWidth !== undefined ? { strokeWidth: fin(e.strokeWidth, 0, 0, 50) } : {}),
      ...(e.curve !== undefined ? { curve: fin(e.curve, 0, -360, 360) } : {}),
      ...(typeof e.effect === 'string' ? { effect: e.effect as El['type'] extends never ? never : any } : {}),
      ...(e.effectColor ? { effectColor: safeCssColor(e.effectColor, '#14130F') } : {}),
      ...(e.effectIntensity !== undefined ? { effectIntensity: fin(e.effectIntensity, 55, 0, 100) } : {}),
    };
  }

  if (type === 'shape') {
    const shape = VALID_SHAPES.has(String(e.shape)) ? (e.shape as any) : 'rect';
    return {
      ...base,
      type: 'shape',
      shape,
      fill: cleanPaint(e.fill, '#D8F55A'),
      stroke: safeCssColor(e.stroke, 'transparent'),
      strokeWidth: fin(e.strokeWidth, 0, 0, 100),
      radius: fin(e.radius, 0, 0, 2000),
      dash: Boolean(e.dash),
    };
  }

  if (type === 'image') {
    const f = (e.filters && typeof e.filters === 'object' ? e.filters : {}) as Record<string, unknown>;
    return {
      ...base,
      type: 'image',
      src: cleanSrc(e.src),
      fit: VALID_FITS.has(String(e.fit)) ? (e.fit as 'cover' | 'contain') : 'cover',
      radius: fin(e.radius, 0, 0, 2000),
      filters: {
        brightness: fin(f.brightness, 100, 0, 300),
        contrast: fin(f.contrast, 100, 0, 300),
        saturate: fin(f.saturate, 100, 0, 300),
        blur: fin(f.blur, 0, 0, 50),
        grayscale: fin(f.grayscale, 0, 0, 100),
        sepia: fin(f.sepia, 0, 0, 100),
        hue: fin(f.hue, 0, -360, 360),
      },
      flipX: Boolean(e.flipX),
      flipY: Boolean(e.flipY),
      ...(e.overlay ? { overlay: safeCssColor(e.overlay, 'transparent') } : {}),
      ...(e.overlayOpacity !== undefined ? { overlayOpacity: fin(e.overlayOpacity, 0, 0, 1) } : {}),
      ...(e.zoom !== undefined ? { zoom: fin(e.zoom, 1, 1, 8) } : {}),
      ...(e.offsetX !== undefined ? { offsetX: fin(e.offsetX, 0, -2, 2) } : {}),
      ...(e.offsetY !== undefined ? { offsetY: fin(e.offsetY, 0, -2, 2) } : {}),
      ...(VALID_MASKS.has(String(e.mask)) ? { mask: e.mask as any } : {}),
    };
  }

  if (type === 'icon') {
    return {
      ...base,
      type: 'icon',
      icon: shortStr(e.icon, 'star', 60),
      color: safeCssColor(e.color, '#14130F'),
      strokeWidth: fin(e.strokeWidth, 1.8, 0.5, 12),
    };
  }

  if (type === 'table') {
    const rawCells = Array.isArray(e.cells) ? e.cells.slice(0, 60) : [['']];
    const cells = rawCells.map(row =>
      Array.isArray(row) ? row.slice(0, 30).map(cell => shortStr(cell, '', 500)) : [''],
    );
    return {
      ...(e as Record<string, unknown>),
      ...base,
      type: 'table',
      cells,
      align: VALID_ALIGNS.has(e.align as Align) ? (e.align as Align) : 'left',
      headerFill: safeCssColor(e.headerFill, '#14130F'),
      headerColor: safeCssColor(e.headerColor, '#FFFFFF'),
      fill: safeCssColor(e.fill, '#FFFFFF'),
      ...(e.altFill ? { altFill: safeCssColor(e.altFill, '#F4F1EA') } : {}),
      borderColor: safeCssColor(e.borderColor, '#D4CFC3'),
      textColor: safeCssColor(e.textColor, '#14130F'),
      fontFamily: shortStr(e.fontFamily, 'Inter', 80),
      fontSize: fin(e.fontSize, 14, 6, 120),
      borderWidth: fin(e.borderWidth, 1, 0, 20),
      padding: fin(e.padding, 8, 0, 80),
    } as El;
  }

  if (type === 'grid' && Array.isArray(e.cells)) {
    const cells = e.cells.slice(0, 36).map(c => {
      const cell = (c && typeof c === 'object' ? c : {}) as Record<string, unknown>;
      return {
        x: fin(cell.x, 0, 0, 1),
        y: fin(cell.y, 0, 0, 1),
        w: fin(cell.w, 1, 0, 1),
        h: fin(cell.h, 1, 0, 1),
        ...(cell.src ? { src: cleanSrc(cell.src) } : {}),
        ...(cell.zoom !== undefined ? { zoom: fin(cell.zoom, 1, 1, 8) } : {}),
        ...(cell.offsetX !== undefined ? { offsetX: fin(cell.offsetX, 0, -2, 2) } : {}),
        ...(cell.offsetY !== undefined ? { offsetY: fin(cell.offsetY, 0, -2, 2) } : {}),
      };
    });
    return {
      ...base,
      type: 'grid',
      cells,
      gap: fin(e.gap, 8, 0, 100),
      radius: fin(e.radius, 0, 0, 200),
      bg: safeCssColor(e.bg, '#E5E1D8'),
    };
  }

  if (type === 'mockup') {
    return {
      ...base,
      type: 'mockup',
      device: ['phone', 'tablet', 'laptop', 'browser', 'poster', 'polaroid'].includes(String(e.device))
        ? (e.device as any)
        : 'phone',
      ...(e.src ? { src: cleanSrc(e.src) } : {}),
      frameColor: safeCssColor(e.frameColor, '#14130F'),
    };
  }

  if (type === 'qr') {
    return {
      ...base,
      type: 'qr',
      value: shortStr(e.value, 'https://editrim.app', 2000),
      fg: safeCssColor(e.fg, '#14130F'),
      bg: safeCssColor(e.bg, '#FFFFFF'),
      ecc: ['L', 'M', 'Q', 'H'].includes(String(e.ecc)) ? (e.ecc as any) : 'M',
      margin: fin(e.margin, 2, 0, 16),
      rounded: Boolean(e.rounded),
    };
  }

  // chart, drawing, connector: preserve structured numeric/color fields safely
  return {
    ...(e as Record<string, unknown>),
    ...base,
    type,
  } as El;
}

function sanitizeSharedDesign(raw: unknown): Design | null {
  if (!raw || typeof raw !== 'object') return null;
  const d = stripDangerousKeys(raw) as Record<string, unknown>;
  if (!Array.isArray(d.pages) || d.pages.length === 0) return null;

  const rawSize = (d.size && typeof d.size === 'object' ? d.size : {}) as Record<string, unknown>;
  const width = Math.round(fin(rawSize.width, 1080, 100, 6000));
  const height = Math.round(fin(rawSize.height, 1080, 100, 6000));

  const pages: Page[] = [];
  for (let pi = 0; pi < Math.min(d.pages.length, MAX_PAGES); pi++) {
    const rp = d.pages[pi];
    if (!rp || typeof rp !== 'object') continue;
    const p = rp as Record<string, unknown>;
    if (p.hidden) continue;
    const rawEls = Array.isArray(p.elements) ? p.elements.slice(0, MAX_ELEMENTS_PER_PAGE) : [];
    const elements: El[] = [];
    for (let ei = 0; ei < rawEls.length; ei++) {
      const cleaned = cleanElement(rawEls[ei], ei);
      if (cleaned && isVisibleLayer(cleaned)) elements.push(cleaned);
    }
    pages.push({
      id: shortStr(p.id, `p_${pi}`, 80).replace(/[^a-zA-Z0-9_-]/g, '') || `p_${pi}`,
      name: shortStr(p.name, `Page ${pi + 1}`, 120),
      background: cleanBackground(p.background),
      elements,
      ...(p.transition && ['none', 'fade', 'slide', 'zoom', 'wipe', 'morph'].includes(String(p.transition))
        ? { transition: p.transition as Page['transition'] }
        : {}),
      ...(p.duration !== undefined ? { duration: fin(p.duration, 5, 0.5, 120) } : {}),
    });
  }

  if (pages.length === 0) return null;

  return {
    id: shortStr(d.id, 'shared', 80).replace(/[^a-zA-Z0-9_-]/g, '') || 'shared',
    title: shortStr(d.title, 'Shared design', 200),
    category: shortStr(d.category, 'Shared', 80),
    size: { name: shortStr(rawSize.name, `${width} × ${height}`, 80), width, height },
    pages,
    createdAt: fin(d.createdAt, Date.now(), 0, 9e15),
    updatedAt: fin(d.updatedAt, Date.now(), 0, 9e15),
  };
}

export type ShareResult = { url: string; ok: boolean; reason?: string };

const MAX_LINK_LENGTH = 100_000;
const SNAPSHOT_PREFIX = 'd=v2.';
const failed = (reason: string): ShareResult => ({ ok: false, url: '', reason });

/** Fit the rendered page into its share of the URL. Never encode project JSON. */
function encodePage(canvas: HTMLCanvasElement, budget: number): string | null {
  const scaled = document.createElement('canvas');
  try {
    for (const edge of [1280, 960, 720, 512, 384, 256]) {
      const ratio = Math.min(1, edge / Math.max(canvas.width, canvas.height));
      const frame = ratio === 1 ? canvas : scaled;
      if (ratio !== 1) {
        scaled.width = Math.max(1, Math.round(canvas.width * ratio));
        scaled.height = Math.max(1, Math.round(canvas.height * ratio));
        scaled.getContext('2d')!.drawImage(canvas, 0, 0, scaled.width, scaled.height);
      }
      const quality = edge >= 960 ? 0.84 : 0.72;
      let image = frame.toDataURL('image/webp', quality);
      if (!image.startsWith('data:image/webp;base64,')) image = frame.toDataURL('image/jpeg', quality);
      const match = /^data:image\/(webp|jpeg);base64,(.+)$/.exec(image);
      if (!match) throw new Error('Could not encode page');
      if (match[2].length <= budget) return match[2].replaceAll('+', '-').replaceAll('/', '_');
    }
    return null;
  } finally {
    scaled.width = canvas.width = 0;
  }
}

export async function buildShareLink(design: Design, signal?: AbortSignal): Promise<ShareResult> {
  const pages = design.pages.filter(page => !page.hidden);
  if (!pages.length) return failed('Unhide at least one page before sharing.');
  if (pages.length > MAX_PAGES) return failed(`Share up to ${MAX_PAGES} visible pages at a time.`);
  if (!validSnapshotSize(design.size)) return failed('Check the page dimensions before sharing.');
  const { width, height } = design.size;
  let url = `${window.location.origin}/view#${SNAPSHOT_PREFIX}${width}.${height}.${pages.length}`;
  try {
    for (const [i, page] of pages.entries()) {
      signal?.throwIfAborted();
      const canvas = await renderSnapshot(page, design.size);
      signal?.throwIfAborted();
      const budget = Math.floor((MAX_LINK_LENGTH - url.length) / (pages.length - i)) - 1;
      const frame = encodePage(canvas, budget);
      if (!frame) return failed('Preview too large. Try fewer visible pages or download a PNG of the current page.');
      url += '.' + frame;
    }
    return { ok: true, url };
  } catch {
    return failed('Could not render every visible page. Check the images and try again. No link was created.');
  }
}

function decodeSnapshot(payload: string): Design | null {
  const [w, h, count, ...frames] = payload.split('.');
  const width = Number(w);
  const height = Number(h);
  if (!validSnapshotSize({ width, height }) || !frames.length || frames.length > MAX_PAGES || frames.length !== Number(count)) return null;
  const pages: Page[] = [];
  for (const frame of frames) {
    if (!/^[a-zA-Z0-9_-]+={0,2}$/.test(frame)) return null;
    const base64 = frame.replaceAll('-', '+').replaceAll('_', '/');
    const data = atob(base64);
    // Check file signatures and length so a truncated link cannot silently lose pages.
    const webp = data.startsWith('RIFF') && data.slice(8, 12) === 'WEBP'
      && data.charCodeAt(4) + 256 * data.charCodeAt(5) + 65536 * data.charCodeAt(6) + 16777216 * data.charCodeAt(7) + 8 === data.length;
    const jpeg = data.startsWith('\xff\xd8\xff') && data.endsWith('\xff\xd9');
    if (!webp && !jpeg) return null;
    const src = `data:image/${webp ? 'webp' : 'jpeg'};base64,${base64}`;
    const n = pages.length + 1;
    pages.push({
      id: `p_${n}`, name: `Page ${n}`, elements: [],
      background: { kind: 'image', src, fit: 'contain' },
    });
  }
  return {
    id: 'shared', title: 'Shared preview', category: 'Shared',
    size: { name: `${width} × ${height}`, width, height },
    pages, createdAt: Date.now(), updatedAt: Date.now(),
  };
}

export function isSnapshotShare(hash: string) {
  return hash.replace(/^#/, '').startsWith(SNAPSHOT_PREFIX);
}

export function decodeShare(hash: string): Design | null {
  try {
    const raw = hash.startsWith('#') ? hash.slice(1) : hash;
    if (raw.length > MAX_COMPRESSED_CHARS) return null;
    if (isSnapshotShare(raw)) return decodeSnapshot(raw.slice(SNAPSHOT_PREFIX.length));
    // Read old links only. Their original bytes cannot be recalled or redacted.
    const params = new URLSearchParams(raw);
    const data = params.get('d');
    if (!data || data.length > MAX_COMPRESSED_CHARS) return null;
    const json = LZString.decompressFromEncodedURIComponent(data);
    if (!json || json.length > MAX_JSON_CHARS) return null;
    const parsed = JSON.parse(json);
    return sanitizeSharedDesign(parsed);
  } catch {
    return null;
  }
}
