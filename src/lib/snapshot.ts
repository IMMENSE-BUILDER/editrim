import { renderPageCanvas } from './render';
import type { DesignSize, El, Page } from './types';

// Groups in the editor are selection IDs. Pages are the only layer parents.
export const isVisibleLayer = (el: El) => !el.hidden && (el.opacity ?? 1) > 0;

export function validSnapshotSize({ width, height }: Pick<DesignSize, 'width' | 'height'>) {
  return [width, height].every(n => Number.isInteger(n) && n >= 1 && n <= 6000);
}

/** Shared boundary for links and AI Review. Filter before asset resolution. */
export async function renderSnapshot(page: Page, size: DesignSize) {
  if (page.hidden || !validSnapshotSize(size)) throw new Error('Page unavailable');
  const visible: Page = {
    id: page.id, name: '', background: page.background,
    elements: page.elements.filter(isVisibleLayer),
  };
  const scale = Math.min(1, 1280 / Math.max(size.width, size.height));
  let timer: number | undefined;
  try {
    const canvas = await Promise.race([
      renderPageCanvas(visible, size, { scale, snapshot: true }),
      new Promise<never>((_, reject) => {
        timer = window.setTimeout(() => reject(new Error('Snapshot timed out')), 20_000);
      }),
    ]);
    if (!canvas.width || !canvas.height) throw new Error('Empty snapshot');
    return canvas;
  } finally {
    window.clearTimeout(timer);
  }
}
