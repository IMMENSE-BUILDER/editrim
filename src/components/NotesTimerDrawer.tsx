import { useEffect, useState } from 'react';
import { GlassButton, GlassCard } from '@/components/liquid-glass';
import { EditrimIcon } from './EditrimIcon';
import type { EditorStore } from '../editor/useEditor';
import { downloadBlob, safeFilename } from '../lib/utils';

export function SpeakerNotesDrawer({
  open,
  onClose,
  store,
}: {
  open: boolean;
  onClose: () => void;
  store: EditorStore;
}) {
  if (!open) return null;
  const { page, design, pageIndex } = store;
  const notes = page.notes ?? '';
  const words = notes.trim() ? notes.trim().split(/\s+/).length : 0;
  const estSeconds = Math.ceil((words / 140) * 60);

  const generateDraft = () => {
    const texts = page.elements
      .filter(el => el.type === 'text' && !el.hidden)
      .map(el => (el.type === 'text' ? el.text.replace(/\s+/g, ' ').trim() : ''))
      .filter(Boolean);
    const headline = texts[0] ?? page.name;
    const points = texts.slice(1, 5);
    const lines = [
      `Slide ${pageIndex + 1}: ${headline}`,
      '',
      'Key talking points:',
      ...(points.length
        ? points.map(pt => `• Expand on "${pt}" with a concrete example.`)
        : ['• Open with the core takeaway and pause for audience context.']),
      '',
      'Transition: Connect this point to the next slide.',
    ];
    store.updatePage(p => ({ ...p, notes: lines.join('\n') }));
  };

  const downloadNotes = () => {
    const content = design.pages
      .map((p, i) => `=== Page ${i + 1}: ${p.name} ===\n${(p.notes ?? '').trim() || '(No speaker notes)'}`)
      .join('\n\n');
    downloadBlob(new Blob([content], { type: 'text/plain;charset=utf-8' }), `${safeFilename(design.title)}-notes.txt`);
  };

  return (
    <div className="ed-notes-drawer" role="region" aria-label="Speaker notes" onPointerDown={e => e.stopPropagation()}>
      <div className="ed-notes-head">
        <div className="ed-notes-title">
          <EditrimIcon name="comment" size={14} />
          <strong>Speaker notes</strong>
          <span>Page {pageIndex + 1}: {page.name}</span>
          <span className="ed-notes-est">
            {words} {words === 1 ? 'word' : 'words'} · ~{estSeconds}s at 140 WPM
          </span>
        </div>
        <div className="ed-notes-actions">
          <GlassButton material="clear" size="sm" pull={false} className="ed-notes-btn !h-7 !px-2.5 !text-xs" icon={<EditrimIcon name="spark" size={13} />} iconPosition="start" onClick={generateDraft} title="Draft notes from slide text">
            Generate notes
          </GlassButton>
          <GlassButton material="clear" size="sm" pull={false} className="ed-notes-btn !h-7 !px-2.5 !text-xs" icon={<EditrimIcon name="download" size={13} />} iconPosition="start" onClick={downloadNotes} title="Download all notes as .txt">
            Download
          </GlassButton>
          <button type="button" className="ed-notes-close" onClick={onClose} aria-label="Close speaker notes">
            <EditrimIcon name="close" size={14} />
          </button>
        </div>
      </div>
      <textarea
        className="ed-notes-input"
        value={notes}
        maxLength={5000}
        placeholder="Write talking points for presenter view…"
        onChange={e => store.updatePage(p => ({ ...p, notes: e.target.value }), { merge: 'drawer-notes' })}
      />
      <div className="ed-notes-foot">
        <span>{notes.length} / 5,000 characters</span>
      </div>
    </div>
  );
}

export function CountdownTimerWidget({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const [totalSec, setTotalSec] = useState(300);
  const [remaining, setRemaining] = useState(300);
  const [running, setRunning] = useState(false);

  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => {
      setRemaining(r => {
        if (r <= 1) {
          setRunning(false);
          return 0;
        }
        return r - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [running]);

  if (!open) return null;

  const mm = String(Math.floor(remaining / 60)).padStart(2, '0');
  const ss = String(remaining % 60).padStart(2, '0');
  const pct = totalSec > 0 ? Math.round(((totalSec - remaining) / totalSec) * 100) : 100;

  const adjust = (delta: number) => {
    setRemaining(r => {
      const next = Math.max(15, Math.min(3600, r + delta));
      setTotalSec(t => Math.max(next, t + delta));
      return next;
    });
  };

  return (
    <GlassCard blur={8} tint={0.82} className={`ed-timer-widget rounded-full ${remaining === 0 ? 'is-done' : ''}`} role="dialog" aria-label="Countdown timer" onPointerDown={e => e.stopPropagation()}>
      <div className="ed-timer-ring" style={{ ['--timer-pct' as string]: `${pct}%` }}>
        <span>{mm}:{ss}</span>
      </div>
      <div className="ed-timer-controls">
        <button type="button" onClick={() => adjust(-60)} title="-1 minute">-1m</button>
        <button type="button" className="is-play" onClick={() => setRunning(r => !r)} title={running ? 'Pause' : 'Start'}>
          <EditrimIcon name={running ? 'pause' : 'play'} size={13} />
        </button>
        <button type="button" onClick={() => adjust(60)} title="+1 minute">+1m</button>
        <button
          type="button"
          onClick={() => {
            setRunning(false);
            setTotalSec(300);
            setRemaining(300);
          }}
          title="Reset to 05:00"
        >
          <EditrimIcon name="refresh" size={12} />
        </button>
        <button type="button" onClick={onClose} title="Close timer" aria-label="Close timer">
          <EditrimIcon name="close" size={12} />
        </button>
      </div>
    </GlassCard>
  );
}
