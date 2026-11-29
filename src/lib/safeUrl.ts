const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F]+/g;
const SAFE_COLOR_RE =
  /^(#[0-9a-f]{3,8}|rgba?\(\s*[\d.\s,%/-]+\)|hsla?\(\s*[\d.\s,%/-]+\)|transparent|none|currentColor)$/i;
const SAFE_DATA_IMAGE_RE =
  /^data:image\/(png|jpe?g|webp|gif|avif|svg\+xml)(?:;[a-z0-9.+_-]+=[a-z0-9.+_-]+)*(?:;base64)?,/i;
const SAFE_ASSET_RE = /^asset:[a-zA-Z0-9_-]{1,80}$/;

/**
 * Validates an interactive link URL (`<a href>`).
 * Permits only `https:`, `http:`, `mailto:`, and same-document `#` anchors.
 */
export function safeHref(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.replace(CONTROL_CHARS_RE, '').trim();
  if (!cleaned || cleaned.length > 4096) return null;
  if (cleaned.startsWith('#')) {
    return /^#[a-zA-Z0-9_-]{1,128}$/.test(cleaned) ? cleaned : null;
  }
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'mailto:') {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Validates an image/media source URL (`<img src>`, SVG `<image href>`).
 * Blocks `javascript:`, `vbscript:`, `data:text/html`, etc.
 */
export function safeMediaSrc(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const cleaned = raw.replace(CONTROL_CHARS_RE, '').trim();
  if (!cleaned) return '';
  if (SAFE_ASSET_RE.test(cleaned)) return cleaned;
  if (cleaned.startsWith('blob:')) return cleaned;
  if (SAFE_DATA_IMAGE_RE.test(cleaned)) return cleaned;
  if (cleaned.startsWith('/') && !cleaned.startsWith('//')) return cleaned;
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.href;
    }
    return '';
  } catch {
    return '';
  }
}

export function safeCssColor(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  return SAFE_COLOR_RE.test(trimmed) ? trimmed : fallback;
}

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function stripDangerousKeys<T>(input: T, depth = 0): T {
  if (depth > 20 || input === null || typeof input !== 'object') return input;
  if (Array.isArray(input)) {
    return input.map(item => stripDangerousKeys(item, depth + 1)) as unknown as T;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    if (FORBIDDEN_KEYS.has(k)) continue;
    out[k] = stripDangerousKeys(v, depth + 1);
  }
  return out as T;
}
