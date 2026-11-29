const ALLOWED_SVG_TAGS = new Set([
  'svg', 'g', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon',
  'defs', 'linearGradient', 'radialGradient', 'stop', 'clipPath',
]);

const ALLOWED_SVG_ATTRS = new Set([
  'xmlns', 'viewBox', 'width', 'height', 'fill', 'stroke', 'stroke-width',
  'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit', 'stroke-dasharray',
  'opacity', 'fill-opacity', 'stroke-opacity', 'fill-rule', 'clip-rule',
  'clip-path', 'd', 'transform', 'cx', 'cy', 'r', 'rx', 'ry',
  'x', 'y', 'x1', 'y1', 'x2', 'y2', 'points', 'offset',
  'stop-color', 'stop-opacity', 'gradientUnits', 'gradientTransform',
  'id', 'preserveAspectRatio',
]);

const NUMERIC_ATTRS = new Set([
  'width', 'height', 'stroke-width', 'stroke-miterlimit', 'opacity',
  'fill-opacity', 'stroke-opacity', 'cx', 'cy', 'r', 'rx', 'ry',
  'x', 'y', 'x1', 'y1', 'x2', 'y2', 'offset', 'stop-opacity',
]);

const PAINT_COLOR_RE =
  /^(#[0-9a-f]{3,8}|rgba?\(\s*[\d.]+\s*,\s*[\d.]+\s*,\s*[\d.]+\s*(?:,\s*[\d.]+\s*)?\)|none|transparent|currentColor)$/i;
const LOCAL_URL_REF_RE = /^url\(#([A-Za-z][A-Za-z0-9_-]*)\)$/;
const SAFE_ID_RE = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const SAFE_TRANSFORM_RE = /^[A-Za-z0-9\s(),.+-]{1,400}$/;
const SAFE_VIEWBOX_RE = /^-?\d*\.?\d+(?:[\s,]+-?\d*\.?\d+){3}$/;
const SAFE_NUM_RE = /^-?\d*\.?\d+(?:%|px)?$/i;

function safePaintValue(value: string): string {
  const v = value.trim();
  if (PAINT_COLOR_RE.test(v)) return v;
  if (LOCAL_URL_REF_RE.test(v)) return v;
  return 'none';
}

function scrubElementAttributes(el: Element) {
  for (const attr of [...el.attributes]) {
    const name = attr.name;
    const val = attr.value.trim();

    if (!ALLOWED_SVG_ATTRS.has(name)) {
      el.removeAttribute(name);
      continue;
    }
    if (name === 'xmlns') {
      if (el.localName !== 'svg' || val !== 'http://www.w3.org/2000/svg') {
        el.removeAttribute(name);
      }
      continue;
    }
    if (NUMERIC_ATTRS.has(name)) {
      if (!SAFE_NUM_RE.test(val)) el.removeAttribute(name);
      continue;
    }
    if (name === 'fill' || name === 'stroke' || name === 'stop-color') {
      el.setAttribute(name, safePaintValue(val));
      continue;
    }
    if (name === 'clip-path') {
      if (!LOCAL_URL_REF_RE.test(val)) el.removeAttribute(name);
      continue;
    }
    if (name === 'id') {
      if (!SAFE_ID_RE.test(val)) el.removeAttribute(name);
      continue;
    }
    if (name === 'transform' || name === 'gradientTransform') {
      if (!SAFE_TRANSFORM_RE.test(val) || /url\s*\(/i.test(val)) el.removeAttribute(name);
      continue;
    }
    if (name === 'viewBox') {
      if (!SAFE_VIEWBOX_RE.test(val)) el.removeAttribute(name);
      continue;
    }
    if (name === 'd' && val.length > 24_000) {
      el.removeAttribute(name);
      continue;
    }
    if (name === 'points' && (val.length > 24_000 || !/^[\d\s,.-]+$/.test(val))) {
      el.removeAttribute(name);
      continue;
    }
    if (name === 'stroke-dasharray' && !/^(none|[\d\s,.-]+)$/i.test(val)) {
      el.removeAttribute(name);
      continue;
    }
    if (name === 'stroke-linecap' && !/^(butt|round|square)$/.test(val)) {
      el.removeAttribute(name);
      continue;
    }
    if (name === 'stroke-linejoin' && !/^(miter|round|bevel)$/.test(val)) {
      el.removeAttribute(name);
      continue;
    }
    if ((name === 'fill-rule' || name === 'clip-rule') && !/^(nonzero|evenodd)$/.test(val)) {
      el.removeAttribute(name);
      continue;
    }
    if (name === 'gradientUnits' && !/^(userSpaceOnUse|objectBoundingBox)$/.test(val)) {
      el.removeAttribute(name);
      continue;
    }
    if (name === 'preserveAspectRatio' && !/^(none|x(Min|Mid|Max)Y(Min|Mid|Max)(\s+(meet|slice))?)$/.test(val)) {
      el.removeAttribute(name);
      continue;
    }
  }
}

export function sanitizeSvgMarkup(
  raw: string,
  opts: { maxBytes?: number; defaultWidth?: number; defaultHeight?: number } = {},
): string {
  const maxBytes = opts.maxBytes ?? 120_000;
  if (typeof raw !== 'string') return '';
  const source = raw.trim();
  if (!source || source.length > maxBytes || typeof DOMParser === 'undefined') return '';

  let doc: Document;
  try {
    doc = new DOMParser().parseFromString(source, 'image/svg+xml');
  } catch {
    return '';
  }
  if (doc.querySelector('parsererror')) return '';
  const svg = doc.documentElement;
  if (!svg || svg.localName !== 'svg') return '';

  // Scrub the root <svg> element itself as well as every descendant.
  scrubElementAttributes(svg);

  const walk = (node: Element, depth: number) => {
    if (depth > 32) {
      node.remove();
      return;
    }
    for (const child of [...node.childNodes]) {
      if (child.nodeType === Node.COMMENT_NODE || child.nodeType === Node.PROCESSING_INSTRUCTION_NODE) {
        child.parentNode?.removeChild(child);
        continue;
      }
      if (child.nodeType === Node.TEXT_NODE) {
        // Disallow non-whitespace text inside vector-only SVGs.
        if ((child.textContent ?? '').trim()) child.parentNode?.removeChild(child);
        continue;
      }
      if (child.nodeType !== Node.ELEMENT_NODE) {
        child.parentNode?.removeChild(child);
        continue;
      }
      const el = child as Element;
      if (!ALLOWED_SVG_TAGS.has(el.localName) || el.localName === 'svg') {
        el.remove();
        continue;
      }
      scrubElementAttributes(el);
      walk(el, depth + 1);
    }
  };

  walk(svg, 0);

  svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  if (!svg.getAttribute('viewBox')) {
    const w = Number.parseFloat(svg.getAttribute('width') || '') || (opts.defaultWidth ?? 800);
    const h = Number.parseFloat(svg.getAttribute('height') || '') || (opts.defaultHeight ?? 600);
    svg.setAttribute('viewBox', `0 0 ${Math.max(1, Math.min(10000, w))} ${Math.max(1, Math.min(10000, h))}`);
  }

  const serialized = new XMLSerializer().serializeToString(svg);
  if (serialized.length > maxBytes) return '';
  return serialized;
}

export function sanitizeSvgDataUrl(dataUrl: string, maxBytes = 120_000): string {
  if (typeof dataUrl !== 'string' || !/^data:image\/svg\+xml/i.test(dataUrl)) return '';
  const comma = dataUrl.indexOf(',');
  if (comma === -1) return '';
  const meta = dataUrl.slice(0, comma).toLowerCase();
  const payload = dataUrl.slice(comma + 1);
  if (payload.length > maxBytes * 2) return '';

  let decoded = '';
  try {
    decoded = meta.includes(';base64') ? atob(payload) : decodeURIComponent(payload);
  } catch {
    return '';
  }
  const clean = sanitizeSvgMarkup(decoded, { maxBytes });
  if (!clean) return '';
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(clean)}`;
}
