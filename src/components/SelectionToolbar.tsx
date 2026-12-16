import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { GlassCard } from '@/components/liquid-glass';
import { EditrimIcon } from './EditrimIcon';
import type { EditorStore } from '../editor/useEditor';
import type { ImageElement, ShapeElement, TextElement } from '../lib/types';
import { clamp, round } from '../lib/utils';

type Pos = { left: number; top: number; below: boolean; popUp: boolean };

function normalizeHex(color: string | undefined, fallback = '#14130F'): string {
  if (!color) return fallback;
  const c = color.trim();
  if (/^#[0-9a-f]{6}$/i.test(c)) return c;
  if (/^#[0-9a-f]{3}$/i.test(c)) {
    return `#${c[1]}${c[1]}${c[2]}${c[2]}${c[3]}${c[3]}`;
  }
  return fallback;
}

function cycleListFormat(text: string): string {
  const lines = text.split('\n');
  const allBulleted = lines.every(l => !l.trim() || /^\s*[•\-]\s+/.test(l));
  const allNumbered = lines.every(l => !l.trim() || /^\s*\d+\.\s+/.test(l));
  if (allBulleted) {
    let n = 1;
    return lines.map(l => (l.trim() ? `${n++}. ${l.replace(/^\s*[•\-]\s+/, '')}` : l)).join('\n');
  }
  if (allNumbered) {
    return lines.map(l => l.replace(/^\s*\d+\.\s+/, '')).join('\n');
  }
  return lines.map(l => (l.trim() ? `• ${l.replace(/^\s*(?:[•\-]|\d+\.)\s+/, '')}` : l)).join('\n');
}

export function SelectionToolbar({
  store,
  transforming,
  croppingId,
  onEditText,
  onCropImage,
  onSetImageAsBg,
  onShowTiming,
}: {
  store: EditorStore;
  transforming: boolean;
  croppingId?: string | null;
  onEditText: () => void;
  onCropImage?: (id: string) => void;
  onSetImageAsBg?: (img: ImageElement) => void;
  onShowTiming?: () => void;
}) {
  const barRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<Pos | null>(null);
  const [popover, setPopover] = useState<'spacing' | 'position' | null>(null);
  const { selected, editingId } = store;

  const visible = selected.length > 0 && !transforming && !editingId && !croppingId;
  const single = selected.length === 1 ? selected[0] : null;
  const allLocked = selected.length > 0 && selected.every(el => el.locked);
  const anyGrouped = selected.some(el => Boolean(el.groupId));

  useEffect(() => {
    setPopover(null);
  }, [single?.id, selected.length]);

  useEffect(() => {
    if (!popover) return;
    const onDown = (e: PointerEvent) => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) setPopover(null);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [popover]);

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
    const stripEl = document.querySelector<HTMLElement>('.page-strip, .ed-timeline');
    const stripTop = stripEl?.getBoundingClientRect().top ?? areaRect.bottom;
    const barW = barRef.current?.offsetWidth ?? 300;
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
    if (below && top + barH > stripTop - 48) {
      // Full-height element: keep toolbar cleanly at the top of the stage away from .cv-controls
      top = Math.min(Math.max(areaRect.top + 12, rect.top + 12), Math.max(areaRect.top + 12, stripTop - barH - 56));
    }
    const popUp = top > window.innerHeight - 280;

    setPos(prev => {
      if (prev && Math.abs(prev.left - left) < 0.5 && Math.abs(prev.top - top) < 0.5 && prev.below === below && prev.popUp === popUp) {
        return prev;
      }
      return { left, top, below, popUp };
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
      className={`cv-quickbar-wrap ${pos.below ? 'is-below' : ''} ${pos.popUp ? 'is-pop-up' : ''}`}
      style={{ left: pos.left, top: pos.top }}
      onPointerDown={e => e.stopPropagation()}
    >
      <GlassCard
        blur={8}
        tint={0.76}
        className="cv-quickbar rounded-full"
        role="toolbar"
        aria-label="Selection quick actions"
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
              <button
                type="button"
                className={`cv-qb-icon ${text.fontWeight >= 700 ? 'is-on' : ''}`}
                onClick={() => store.patchElement(text.id, { fontWeight: text.fontWeight >= 700 ? 400 : 700 } as Partial<TextElement>)}
                title="Bold"
                aria-label="Bold"
              >
                <strong style={{ fontSize: 12 }}>B</strong>
              </button>
              <button type="button" className="cv-qb-icon" onClick={cycleAlign} title={`Alignment: ${text.align}`} aria-label="Cycle text alignment">
                <EditrimIcon
                  name={text.align === 'center' ? 'alignCenter' : text.align === 'right' ? 'alignRight' : 'alignLeft'}
                  size={13}
                />
              </button>
              <button
                type="button"
                className="cv-qb-icon"
                onClick={() => store.patchElement(text.id, { text: cycleListFormat(text.text) } as Partial<TextElement>)}
                title="Toggle bullet / numbered list"
                aria-label="Toggle list"
              >
                <span style={{ fontSize: 11, fontWeight: 700 }}>•≡</span>
              </button>
              <button
                type="button"
                className={`cv-qb-btn ${popover === 'spacing' ? 'is-on' : ''}`}
                onClick={() => setPopover(p => (p === 'spacing' ? null : 'spacing'))}
                title="Line & letter spacing"
              >
                <span>Spacing</span>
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
              {onCropImage && (
                <button
                  type="button"
                  className="cv-qb-btn"
                  onClick={() => onCropImage(image.id)}
                  title="Crop & reframe image (Double-click)"
                >
                  <EditrimIcon name="fit" size={12} />
                  <span>Crop</span>
                </button>
              )}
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
              {onSetImageAsBg && (
                <button
                  type="button"
                  className="cv-qb-btn"
                  onClick={() => onSetImageAsBg(image)}
                  title="Set image as page background"
                >
                  <span>Set BG</span>
                </button>
              )}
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

          <button
            type="button"
            className={`cv-qb-btn ${popover === 'position' ? 'is-on' : ''}`}
            onClick={() => setPopover(p => (p === 'position' ? null : 'position'))}
            title="Position, layers & alignment"
          >
            <span>Position</span>
          </button>
          {onShowTiming && (
            <button type="button" className="cv-qb-icon" onClick={onShowTiming} title="Show element timing" aria-label="Show element timing">
              <EditrimIcon name="clock" size={13} />
            </button>
          )}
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

      </GlassCard>

      {popover === 'spacing' && text && (
        <GlassCard blur={10} tint={0.86} className="cv-qb-pop rounded-[18px]" role="dialog" aria-label="Text spacing">
          <label className="cv-qb-pop-slider">
            <div><span>Letter spacing</span><b>{round(text.letterSpacing, 10)}</b></div>
            <input
              type="range"
              min={-10}
              max={30}
              step={0.5}
              value={text.letterSpacing}
              onChange={e => store.patchElement(text.id, { letterSpacing: Number(e.target.value) } as Partial<TextElement>, { merge: 'qb-ls' })}
            />
          </label>
          <label className="cv-qb-pop-slider">
            <div><span>Line height</span><b>{round(text.lineHeight, 100)}</b></div>
            <input
              type="range"
              min={0.75}
              max={2.4}
              step={0.05}
              value={text.lineHeight}
              onChange={e => store.patchElement(text.id, { lineHeight: Number(e.target.value) } as Partial<TextElement>, { merge: 'qb-lh' })}
            />
          </label>
        </GlassCard>
      )}

      {popover === 'position' && (
        <GlassCard blur={10} tint={0.86} className="cv-qb-pop rounded-[18px]" role="dialog" aria-label="Position and alignment">
          <div className="cv-qb-pop-head">Layer order</div>
          <div className="cv-qb-pop-grid-4">
            <button type="button" onClick={() => store.reorder('front')} title="To front">Front</button>
            <button type="button" onClick={() => store.reorder('forward')} title="Forward">Forward</button>
            <button type="button" onClick={() => store.reorder('backward')} title="Backward">Back</button>
            <button type="button" onClick={() => store.reorder('back')} title="To back">Bottom</button>
          </div>
          <div className="cv-qb-pop-head">Align to page</div>
          <div className="cv-qb-pop-grid-3">
            <button type="button" onClick={() => store.align('left', 'page')}>Left</button>
            <button type="button" onClick={() => store.align('hcenter', 'page')}>Center</button>
            <button type="button" onClick={() => store.align('right', 'page')}>Right</button>
            <button type="button" onClick={() => store.align('top', 'page')}>Top</button>
            <button type="button" onClick={() => store.align('vcenter', 'page')}>Middle</button>
            <button type="button" onClick={() => store.align('bottom', 'page')}>Bottom</button>
          </div>
          {single && (
            <div className="cv-qb-pop-meta">
              <span>X {Math.round(single.x)}</span>
              <span>Y {Math.round(single.y)}</span>
              <span>W {Math.round(single.w)}</span>
              <span>H {Math.round(single.h)}</span>
              <span>{Math.round(single.rotation)}°</span>
            </div>
          )}
        </GlassCard>
      )}
    </div>
  );
}
