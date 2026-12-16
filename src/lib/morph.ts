import type { El, Page } from './types';

export type MorphPlan = {
  /** Keyed by incoming element id -> matching outgoing element from previous slide. */
  matched: Map<string, El>;
  /** Incoming elements without a match on the previous slide. */
  entered: Set<string>;
  /** Outgoing elements that disappear on the incoming slide. */
  exited: El[];
};

function fingerprint(el: El): string {
  switch (el.type) {
    case 'text':
      return `text:${el.text.trim().slice(0, 60)}`;
    case 'image':
      return `image:${el.src}`;
    case 'icon':
      return `icon:${el.icon}`;
    case 'shape':
      return `shape:${el.shape}:${el.name ?? ''}`;
    case 'chart':
      return `chart:${el.chartKind}`;
    case 'mockup':
      return `mockup:${el.device}`;
    case 'qr':
      return `qr:${el.value}`;
    default:
      return `${el.type}:${el.name ?? ''}`;
  }
}

/**
 * Pair elements across two slides for "Match & Move" transitions:
 * 1. Explicit `morphKey` (preserved across duplicatePage) or identical `id`.
 * 2. Same semantic fingerprint (identical text/image/icon/shape).
 * 3. Same single element type on both slides (e.g. both have a single chart or hero photo).
 */
export function buildMorphPlan(prevPage: Page, nextPage: Page): MorphPlan {
  const prevVisible = prevPage.elements.filter(e => !e.hidden);
  const nextVisible = nextPage.elements.filter(e => !e.hidden);
  const usedPrev = new Set<string>();
  const matched = new Map<string, El>();

  const prevByMorph = new Map<string, El>();
  for (const el of prevVisible) {
    const key = el.morphKey ?? el.id;
    if (!prevByMorph.has(key)) prevByMorph.set(key, el);
  }

  // Pass 1: morphKey / exact id
  for (const el of nextVisible) {
    const key = el.morphKey ?? el.id;
    const hit = prevByMorph.get(key) ?? prevVisible.find(p => p.id === el.id);
    if (hit && !usedPrev.has(hit.id) && hit.type === el.type) {
      matched.set(el.id, hit);
      usedPrev.add(hit.id);
    }
  }

  // Pass 2: semantic fingerprint
  const prevByFp = new Map<string, El[]>();
  for (const el of prevVisible) {
    if (usedPrev.has(el.id)) continue;
    const fp = fingerprint(el);
    const bucket = prevByFp.get(fp);
    if (bucket) bucket.push(el);
    else prevByFp.set(fp, [el]);
  }
  for (const el of nextVisible) {
    if (matched.has(el.id)) continue;
    const bucket = prevByFp.get(fingerprint(el));
    const hit = bucket?.find(p => !usedPrev.has(p.id));
    if (hit) {
      matched.set(el.id, hit);
      usedPrev.add(hit.id);
    }
  }

  // Pass 3: unique-role text matching (if 1 heading or 1 remaining text/chart/mockup per slide)
  const prevUnmatched = prevVisible.filter(e => !usedPrev.has(e.id));
  const nextUnmatched = nextVisible.filter(e => !matched.has(e.id));
  for (const t of ['chart', 'mockup', 'qr', 'grid'] as const) {
    const ps = prevUnmatched.filter(e => e.type === t);
    const ns = nextUnmatched.filter(e => e.type === t);
    if (ps.length === 1 && ns.length === 1) {
      matched.set(ns[0].id, ps[0]);
      usedPrev.add(ps[0].id);
    }
  }

  const entered = new Set<string>();
  for (const el of nextVisible) {
    if (!matched.has(el.id)) entered.add(el.id);
  }
  const exited = prevVisible.filter(e => !usedPrev.has(e.id));
  return { matched, entered, exited };
}
