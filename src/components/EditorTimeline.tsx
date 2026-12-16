import { useContextActions, type MenuItems } from './ContextActions';
import { useEffect, useRef, useState } from 'react';
import { GlassCard } from '@/components/liquid-glass';
import { EditrimIcon } from './EditrimIcon';
import { PagePreview } from './PagePreview';
import type { EditorStore } from '../editor/useEditor';
import type { PageTransition } from '../lib/types';
import { clamp, round } from '../lib/utils';

const TRANSITIONS: { id: PageTransition; label: string }[] = [
  { id: 'none', label: 'None' },
  { id: 'morph', label: 'Match & Move' },
  { id: 'fade', label: 'Dissolve' },
  { id: 'slide', label: 'Slide' },
  { id: 'zoom', label: 'Zoom' },
  { id: 'wipe', label: 'Wipe' },
];

function fmtTime(sec: number): string {
  const s = Math.max(0, sec);
  const m = Math.floor(s / 60);
  const rem = (s % 60).toFixed(1).padStart(4, '0');
  return `${m}:${rem}`;
}

export function EditorTimeline({
  store,
  pageActions,
  previewTime,
  setPreviewTime,
  onClose,
  onOpenGrid,
  onToggleNotes,
  onToggleTimer,
}: {
  store: EditorStore;
  pageActions: (i: number) => MenuItems;
  previewTime: number | null;
  setPreviewTime: (t: number | null) => void;
  onClose: () => void;
  onOpenGrid: () => void;
  onToggleNotes: () => void;
  onToggleTimer: () => void;
}) {
  const actions = useContextActions();
  const { design, page, pageIndex, selected } = store;
  const [playing, setPlaying] = useState(false);
  const [transMenuIndex, setTransMenuIndex] = useState<number | null>(null);
  const trackRef = useRef<HTMLDivElement>(null);

  const pageDur = Math.max(1, page.duration ?? 5);
  const currentT = previewTime ?? 0;
  const totalDur = design.pages.reduce((sum, p) => sum + Math.max(1, p.duration ?? 5), 0);

  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const startWall = performance.now() - currentT * 1000;
    const tick = (now: number) => {
      const next = (now - startWall) / 1000;
      if (next >= pageDur) {
        if (pageIndex + 1 < design.pages.length) {
          store.setActivePage(pageIndex + 1);
          setPreviewTime(0);
        } else {
          setPlaying(false);
          setPreviewTime(0);
        }
        return;
      }
      setPreviewTime(round(next, 100));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, pageDur, pageIndex, design.pages.length, store, setPreviewTime]);

  const single = selected.length === 1 ? selected[0] : null;
  const elTiming = single?.timing ?? { start: 0, end: pageDur };

  const startTrim = (edge: 'start' | 'end' | 'move', e: React.PointerEvent) => {
    if (e.button !== 0 || !single || single.locked) return;
    e.stopPropagation();
    e.preventDefault();
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const origStart = clamp(single.timing?.start ?? 0, 0, pageDur - 0.2);
    const origEnd = clamp(single.timing?.end ?? pageDur, origStart + 0.2, pageDur);
    const startX = e.clientX;
    let moved = false;

    const onMove = (ev: PointerEvent) => {
      const dt = ((ev.clientX - startX) / rect.width) * pageDur;
      if (!moved) {
        moved = true;
        store.pushHistory();
      }
      let nextStart = origStart;
      let nextEnd = origEnd;
      if (edge === 'start') {
        nextStart = clamp(round(origStart + dt, 10), 0, origEnd - 0.2);
      } else if (edge === 'end') {
        nextEnd = clamp(round(origEnd + dt, 10), origStart + 0.2, pageDur);
      } else {
        const span = origEnd - origStart;
        nextStart = clamp(round(origStart + dt, 10), 0, pageDur - span);
        nextEnd = round(nextStart + span, 10);
      }
      store.patchElement(single.id, { timing: { start: nextStart, end: nextEnd } }, { transient: true });
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      window.removeEventListener('blur', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    window.addEventListener('blur', onUp);
  };

  return (
    <div className="ed-timeline" onPointerDown={e => e.stopPropagation()}>
      <div className="ed-tl-top">
        <div className="ed-tl-transport">
          <button
            type="button"
            className="ed-tl-play"
            onClick={() => {
              if (!playing && previewTime === null) setPreviewTime(0);
              setPlaying(p => !p);
            }}
            aria-label={playing ? 'Pause timeline' : 'Play timeline'}
          >
            <EditrimIcon name={playing ? 'pause' : 'play'} size={13} />
          </button>
          <span className="ed-tl-clock">{fmtTime(currentT)} / {fmtTime(pageDur)}</span>
          <input
            type="range"
            className="ed-tl-scrub"
            min={0}
            max={pageDur}
            step={0.05}
            value={currentT}
            onChange={e => {
              setPlaying(false);
              setPreviewTime(Number(e.target.value));
            }}
            aria-label="Timeline playhead"
          />
          {previewTime !== null && (
            <button type="button" className="ed-tl-mini" onClick={() => { setPlaying(false); setPreviewTime(null); }} title="Reset live preview">
              Live edit
            </button>
          )}
        </div>

        <div className="ed-tl-right">
          <label className="ed-tl-dur">
            <span>Scene</span>
            <input
              type="number"
              min={1}
              max={60}
              step={0.5}
              value={pageDur}
              onChange={e => {
                const d = clamp(Number(e.target.value) || 5, 1, 60);
                store.updatePage(p => ({ ...p, duration: d }), { merge: 'page-dur' });
              }}
            />
            <span>s</span>
          </label>
          <span className="ed-tl-total">Total {fmtTime(totalDur)}</span>
          <button type="button" className="ed-tl-mini" onClick={onToggleNotes} title="Speaker notes">Notes</button>
          <button type="button" className="ed-tl-mini" onClick={onToggleTimer} title="Countdown timer">Timer</button>
          <button type="button" className="ed-tl-mini" onClick={onOpenGrid} title="Grid view">Grid</button>
          <button type="button" className="ed-tl-close" onClick={() => { setPlaying(false); setPreviewTime(null); onClose(); }} title="Back to compact pages">
            <EditrimIcon name="close" size={14} />
          </button>
        </div>
      </div>

      {single && (
        <div className="ed-tl-el-row">
          <span className="ed-tl-el-label" title={single.name}>
            <strong>{single.name}</strong>
            <small>{elTiming.start.toFixed(1)}s – {Math.min(pageDur, elTiming.end).toFixed(1)}s</small>
          </span>
          <div className="ed-tl-el-track" ref={trackRef} tabIndex={0} aria-label={`Timing for ${single.name}`}
            {...actions(single.name, () => {
              setPlaying(false);
              return [
                { icon: 'skipStart', label: 'Start at playhead', disabled: !!single.locked || currentT > Math.min(pageDur, elTiming.end) - 0.2,
                  run: () => store.patchElement(single.id, { timing: { ...elTiming, start: currentT } }) },
                { icon: 'skipEnd', label: 'End at playhead', disabled: !!single.locked || currentT < elTiming.start + 0.2,
                  run: () => store.patchElement(single.id, { timing: { ...elTiming, end: currentT } }) },
                { icon: 'clock', label: 'Show for full scene', disabled: !!single.locked || !single.timing,
                  run: () => store.patchElement(single.id, { timing: undefined }) },
                null,
                { icon: single.locked ? 'unlock' : 'lock', label: single.locked ? 'Unlock layer' : 'Lock layer', run: store.toggleLock },
                { icon: 'duplicate', label: 'Duplicate layer', run: store.duplicateSelected, disabled: single.locked },
              ];
            })}
          >
            <div
              className="ed-tl-el-pill"
              style={{
                left: `${(clamp(elTiming.start, 0, pageDur) / pageDur) * 100}%`,
                width: `${(clamp(Math.min(pageDur, elTiming.end) - clamp(elTiming.start, 0, pageDur), 0.2, pageDur) / pageDur) * 100}%`,
              }}
              onPointerDown={e => startTrim('move', e)}
            >
              <span className="ed-tl-handle is-l" onPointerDown={e => startTrim('start', e)} title="Trim start" />
              <span className="ed-tl-pill-name">{single.name}</span>
              <span className="ed-tl-handle is-r" onPointerDown={e => startTrim('end', e)} title="Trim end" />
            </div>
            <div className="ed-tl-playhead" style={{ left: `${(currentT / pageDur) * 100}%` }} />
          </div>
          {single.timing && (
            <button type="button" className="ed-tl-mini" disabled={single.locked} onClick={() => store.patchElement(single.id, { timing: undefined })}>
              Full scene
            </button>
          )}
        </div>
      )}

      <div className="ed-tl-scenes">
        {design.pages.map((p, i) => (
          <div className="ed-tl-scene-wrap" key={p.id}>
            <button
              type="button"
              {...actions(p.name, () => {
                setPlaying(false);
                setPreviewTime(null);
                setTransMenuIndex(null);
                return pageActions(i);
              })}
              className={`ed-tl-scene ${i === pageIndex ? 'is-active' : ''} ${p.hidden ? 'is-hidden' : ''}`}
              onClick={() => { store.setActivePage(i); setPreviewTime(null); }}
            >
              <span className="ed-tl-scene-thumb" style={{ width: Math.max(36, Math.round(48 * (design.size.width / design.size.height))) }}>
                <PagePreview page={p} size={design.size} />
              </span>
              <span className="ed-tl-scene-badge">{(p.duration ?? 5).toFixed(1)}s</span>
              <span className="ed-tl-scene-num">{i + 1}</span>
            </button>
            {i < design.pages.length - 1 && (
              <div className="ed-tl-trans-wrap">
                <button
                  type="button"
                  className={`ed-tl-trans-btn ${design.pages[i + 1].transition && design.pages[i + 1].transition !== 'none' ? 'is-set' : ''}`}
                  onClick={() => setTransMenuIndex(idx => (idx === i + 1 ? null : i + 1))}
                  title={`Transition before page ${i + 2}: ${design.pages[i + 1].transition ?? 'none'}`}
                >
                  ⇄
                </button>
                {transMenuIndex === i + 1 && (
                  <GlassCard blur={10} tint={0.86} className="ed-tl-trans-pop rounded-[16px]" role="dialog" aria-label="Scene transition">
                    <div className="ed-tl-trans-head">Transition</div>
                    <div className="ed-tl-trans-grid">
                      {TRANSITIONS.map(tr => (
                        <button
                          key={tr.id}
                          type="button"
                          className={(design.pages[i + 1].transition ?? 'none') === tr.id ? 'active' : ''}
                          onClick={() => {
                            store.restoreDesign({
                              ...design,
                              pages: design.pages.map((pg, pi) => (pi === i + 1 ? { ...pg, transition: tr.id } : pg)),
                            });
                          }}
                        >
                          {tr.label}
                        </button>
                      ))}
                    </div>
                    <label className="ed-tl-trans-dur">
                      <span>Duration</span>
                      <input
                        type="range"
                        min={0.2}
                        max={1.5}
                        step={0.1}
                        value={design.pages[i + 1].transitionDuration ?? 0.5}
                        onChange={e => {
                          const td = Number(e.target.value);
                          store.restoreDesign({
                            ...design,
                            pages: design.pages.map((pg, pi) => (pi === i + 1 ? { ...pg, transitionDuration: td } : pg)),
                          });
                        }}
                      />
                      <b>{(design.pages[i + 1].transitionDuration ?? 0.5).toFixed(1)}s</b>
                    </label>
                    <button
                      type="button"
                      className="ed-tl-trans-all"
                      onClick={() => {
                        const target = design.pages[i + 1];
                        store.applyTransitionToAll(target.transition ?? 'fade', target.transitionDuration ?? 0.5);
                        setTransMenuIndex(null);
                      }}
                    >
                      Apply between all pages
                    </button>
                  </GlassCard>
                )}
              </div>
            )}
          </div>
        ))}
        <button type="button" className="ed-tl-add" onClick={() => store.addPage(design.pages.length - 1)} title="Add scene">
          <EditrimIcon name="plus" size={16} />
        </button>
      </div>
    </div>
  );
}
