import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { EditrimIcon } from './EditrimIcon';
import type { EditorStore } from '../editor/useEditor';
import type { ImageElement, ShapeElement, TextElement } from '../lib/types';
import { clamp } from '../lib/utils';

type Pos = { left: number; top: number; below: boolean };

function normalizeHex(color: string | undefined, fallback = '#14130F'): string {
  if (!color) return fallback;
  const c = color.trim();
  if (/^#[0-9a-f]{6}$/i.test(c)) return c;
  if (/^#[0-9a-f]{3}$/i.test(c)) {
    return `#${c[1]}${c[1]}${c[2]}${c[2]}${c[3]}${c[3]}`;
  }
  return fallback;
}

export function SelectionToolbar({
  store,
  transforming,
  onEditText,
}: {
  store: EditorStore;
  transforming: boolean;
  onEditText: () => void;
}) {
  const barRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<Pos | null>(null);
  const { selected, editingId } = store;

  const visible = selected.length > 0 && !transforming && !editingId;
  const single = selected.length === 1 ? selected[0] : null;
  const allLocked = selected.length > 0 && selected.every(el => el.locked);
  const anyGrouped = selected.some(el => Boolean(el.groupId));

  const updatePosition = useCallback(() => {
    if (!visible) {
      setPos(null);
      return;
    }
    const selEl = document.querySelector<HTMLElement>('.cv-sel, .cv-sel-group');
    const areaEl = document.querySelector<HTMLElement>('.ed-canvas-area');
    if (!selEl || !areaEl) {
      setPos(null);
      return;
    }
    const rect = selEl.getBoundingClientRect();
    const areaRect = areaEl.getBoundingClientRect();
    const stripEl = document.querySelector<HTMLElement>('.page-strip');
    const stripTop = stripEl?.getBoundingClientRect().top ?? areaRect.bottom;
    const barW = barRef.current?.offsetWidth ?? 280;
    const barH = barRef.current?.offsetHeight ?? 36;
    const half = barW / 2;

    const minLeft = areaRect.left + 12 + half;
    const maxLeft = areaRect.right - 12 - half;
    const rawCenter = rect.left + rect.width / 2;
    const left = maxLeft >= minLeft ? clamp(rawCenter, minLeft, maxLeft) : areaRect.left + areaRect.width / 2;

    const aboveClearance = single && !single.locked ? 54 : 16;
    const aboveTop = rect.top - aboveClearance;
    const topLimit = areaRect.top + 10 + barH;
    const below = aboveTop < topLimit;

    let top = below ? rect.bottom + 14 : aboveTop;
    if (below && top + barH > stripTop - 10) {
      top = Math.max(areaRect.top + 10, stripTop - barH - 12);
    }

    setPos(prev => {
      if (prev && Math.abs(prev.left - left) < 0.5 && Math.abs(prev.top - top) < 0.5 && prev.below === below) {
        return prev;
      }
      return { left, top, below };
    });
  }, [visible, single]);

  const geomKey = selected.map(e => `${e.id}:${e.x}:${e.y}:${e.w}:${e.h}:${e.rotation}:${e.locked ? 1 : 0}`).join('|');

  useLayoutEffect(() => {
    updatePosition();
  }, [updatePosition, geomKey]);

  useEffect(() => {
    if (!visible) return;
    const onChange = () => updatePosition();
    window.addEventListener('resize', onChange);
    window.addEventListener('scroll', onChange, true);
    const vp = document.querySelector('.cv-viewport');
    vp?.addEventListener('wheel', onChange, { passive: true });
    const rafId = window.setInterval(onChange, 250);
    return () => {
      window.removeEventListener('resize', onChange);
      window.removeEventListener('scroll', onChange, true);
      vp?.removeEventListener('wheel', onChange);
      window.clearInterval(rafId);
    };
  }, [visible, updatePosition]);

  if (!visible || !pos) return null;

  const text = single?.type === 'text' ? (single as TextElement) : null;
  const shape = single?.type === 'shape' ? (single as ShapeElement) : null;
  const image = single?.type === 'image' ? (single as ImageElement) : null;
  const icon = single?.type === 'icon' ? single : null;

  const cycleAlign = () => {
    if (!text) return;
    const order: TextElement['align'][] = ['left', 'center', 'right'];
    const next = order[(order.indexOf(text.align) + 1) % order.length];
    store.patchElement(text.id, { align: next } as Partial<TextElement>);
  };

  const stepFont = (delta: number) => {
    if (!text) return;
    const next = clamp(Math.round(text.fontSize + delta), 6, 800);
    store.patchElement(text.id, { fontSize: next } as Partial<TextElement>, { merge: 'quick-font' });
  };

  return (
    <div
      ref={barRef}
      className={`cv-quickbar ${pos.below ? 'is-below' : ''}`}
      style={{ left: pos.left, top: pos.top }}
      role="toolbar"
      aria-label="Selection quick actions"
      onPointerDown={e => e.stopPropagation()}
    >
      {allLocked ? (
        <>
          <span className="cv-qb-status">
            <EditrimIcon name="lock" size={12} />
            Locked
          </span>
          <button
            type="button"
            className="cv-qb-btn is-accent"
            onClick={() => store.setLocked(false)}
            title="Unlock selection"
          >
            <EditrimIcon name="unlock" size={13} />
            <span>Unlock</span>
          </button>
        </>
      ) : (
        <>
          {text && (
            <>
              <button type="button" className="cv-qb-btn" onClick={onEditText} title="Edit text (Double-click)">
                <EditrimIcon name="text" size={13} />
                <span>Edit</span>
              </button>
              <label className="cv-qb-color" title="Text colour">
                <span className="cv-qb-swatch" style={{ background: text.color }} />
                <input
                  type="color"
                  value={normalizeHex(text.color)}
                  onChange={e => store.patchElement(text.id, { color: e.target.value } as Partial<TextElement>, { merge: 'quick-color' })}
                  aria-label="Text colour"
                />
              </label>
              <div className="cv-qb-stepper" aria-label="Font size">
                <button type="button" onClick={() => stepFont(-4)} title="Decrease font size" aria-label="Decrease font size">
                  <EditrimIcon name="minus" size={11} />
                </button>
                <span className="cv-qb-val">{Math.round(text.fontSize)}</span>
                <button type="button" onClick={() => stepFont(4)} title="Increase font size" aria-label="Increase font size">
                  <EditrimIcon name="plus" size={11} />
                </button>
              </div>
              <button type="button" className="cv-qb-icon" onClick={cycleAlign} title={`Alignment: ${text.align}`} aria-label="Cycle text alignment">
                <EditrimIcon
                  name={text.align === 'center' ? 'alignCenter' : text.align === 'right' ? 'alignRight' : 'alignLeft'}
                  size={13}
                />
              </button>
              <span className="cv-qb-sep" aria-hidden="true" />
            </>
          )}

          {shape && (
            <>
              <label className="cv-qb-color" title={shape.shape === 'line' ? 'Line colour' : 'Fill colour'}>
                <span
                  className="cv-qb-swatch"
                  style={{
                    background:
                      shape.shape === 'line'
                        ? shape.stroke !== 'transparent' ? shape.stroke : '#14130F'
                        : shape.fill.kind === 'solid'
                          ? shape.fill.color
                          : shape.fill.kind === 'linear'
                            ? `linear-gradient(${shape.fill.angle}deg, ${shape.fill.from}, ${shape.fill.to})`
                            : 'repeating-conic-gradient(#d4d4d8 0 25%, #fff 0 50%) 0 0/6px 6px',
                  }}
                />
                <input
                  type="color"
                  value={normalizeHex(
                    shape.shape === 'line'
                      ? shape.stroke
                      : shape.fill.kind === 'solid'
                        ? shape.fill.color
                        : shape.fill.kind === 'linear'
                          ? shape.fill.from
                          : '#14130F',
                  )}
                  onChange={e => {
                    if (shape.shape === 'line') {
                      store.patchElement(shape.id, { stroke: e.target.value } as Partial<ShapeElement>, { merge: 'quick-color' });
                    } else {
                      store.patchElement(shape.id, { fill: { kind: 'solid', color: e.target.value } } as Partial<ShapeElement>, { merge: 'quick-color' });
                    }
                  }}
                  aria-label={shape.shape === 'line' ? 'Line colour' : 'Fill colour'}
                />
              </label>
              <span className="cv-qb-sep" aria-hidden="true" />
            </>
          )}

          {icon && (
            <>
              <label className="cv-qb-color" title="Icon colour">
                <span className="cv-qb-swatch" style={{ background: icon.color }} />
                <input
                  type="color"
                  value={normalizeHex(icon.color)}
                  onChange={e => store.patchElement(icon.id, { color: e.target.value }, { merge: 'quick-color' })}
                  aria-label="Icon colour"
                />
              </label>
              <span className="cv-qb-sep" aria-hidden="true" />
            </>
          )}

          {image && (
            <>
              <button
                type="button"
                className="cv-qb-btn"
                onClick={() => store.patchElement(image.id, { fit: image.fit === 'cover' ? 'contain' : 'cover' } as Partial<ImageElement>)}
                title="Switch image fit (Cover / Contain)"
              >
                <span>{image.fit === 'cover' ? 'Fill' : 'Fit'}</span>
              </button>
              <button
                type="button"
                className="cv-qb-btn"
                onClick={() => store.patchElement(image.id, { flipX: !image.flipX } as Partial<ImageElement>)}
                title="Flip horizontally"
              >
                <span>Flip</span>
              </button>
              <span className="cv-qb-sep" aria-hidden="true" />
            </>
          )}

          {single?.type === 'table' && (
            <>
              <button type="button" className="cv-qb-btn" onClick={() => store.setEditingId(single.id)} title="Edit table cells">
                <EditrimIcon name="table" size={13} />
                <span>Edit cells</span>
              </button>
              <span className="cv-qb-sep" aria-hidden="true" />
            </>
          )}

          {!single && (
            <>
              <button
                type="button"
                className="cv-qb-btn"
                onClick={() => (anyGrouped ? store.ungroupSelected() : store.groupSelected())}
                title={anyGrouped ? 'Ungroup (Ctrl+Shift+G)' : 'Group (Ctrl+G)'}
              >
                <EditrimIcon name={anyGrouped ? 'ungroup' : 'group'} size={13} />
                <span>{anyGrouped ? 'Ungroup' : 'Group'}</span>
              </button>
              <button
                type="button"
                className="cv-qb-btn"
                onClick={() => store.tidyUp()}
                title="Arrange into an even grid"
              >
                <span>Tidy</span>
              </button>
              <span className="cv-qb-sep" aria-hidden="true" />
            </>
          )}

          <button type="button" className="cv-qb-icon" onClick={() => store.reorder('forward')} title="Bring forward (Ctrl+])" aria-label="Bring forward">
            <EditrimIcon name="chevronUp" size={13} />
          </button>
          <button type="button" className="cv-qb-icon" onClick={() => store.reorder('backward')} title="Send backward (Ctrl+[)" aria-label="Send backward">
            <EditrimIcon name="chevronDown" size={13} />
          </button>
          <button type="button" className="cv-qb-icon" onClick={() => store.centerOnPage()} title="Centre on page" aria-label="Centre on page">
            <EditrimIcon name="alignHorizontalCenter" size={13} />
          </button>
          <span className="cv-qb-sep" aria-hidden="true" />
          <button type="button" className="cv-qb-icon" onClick={() => store.duplicateSelected()} title="Duplicate (Ctrl+D)" aria-label="Duplicate">
            <EditrimIcon name="duplicate" size={13} />
          </button>
          <button type="button" className="cv-qb-icon" onClick={() => store.toggleLock()} title="Lock" aria-label="Lock">
            <EditrimIcon name="lock" size={13} />
          </button>
          <button type="button" className="cv-qb-icon is-danger" onClick={() => store.deleteSelected()} title="Delete (Del)" aria-label="Delete">
            <EditrimIcon name="trash" size={13} />
          </button>
        </>
      )}
    </div>
  );
}
