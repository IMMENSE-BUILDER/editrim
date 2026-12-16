import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { GlassButton, GlassTabs } from '@/components/liquid-glass';
import { RangeSlider } from '@/components/liquid-glass/controls/RangeSlider';
import { Switch } from '@/components/liquid-glass/controls/Switch';
import { EditrimIcon } from '../components/EditrimIcon';

import type { Paint, Shadow } from '../lib/types';
import { FONTS } from '../lib/fonts';
import { SWATCHES } from '../lib/palettes';
import { colorHarmonies, getColorContext, pushRecentColor, subscribeColorContext } from '../lib/colorHarmony';
import { clamp, round } from '../lib/utils';

export function InspectorSection({
  title,
  children,
  action,
}: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <section className="insp-section">
      <div className="insp-section-head">
        <h4>{title}</h4>
        {action}
      </div>
      {children}
    </section>
  );
}

export function NumberField({
  label,
  value,
  onChange,
  min = -99999,
  max = 99999,
  step = 1,
  suffix,
  className = '',
}: {
  label?: string;
  value: number;
  onChange: (n: number) => void;
  min?: number;
  max?: number;
  step?: number;
  suffix?: string;
  className?: string;
}) {
  const decimals = String(step).includes('.') ? String(step).split('.')[1].length : 0;
  const factor = Math.max(10 ** decimals, 10);
  const formatVal = (n: number) => String(round(n, factor));
  const [text, setText] = useState(formatVal(value));
  const focused = useRef(false);

  useEffect(() => {
    if (!focused.current) setText(formatVal(value));
  }, [value, factor]);

  const commit = (raw: string) => {
    const trimmed = raw.trim();
    const n = trimmed === '' ? NaN : Number(trimmed);
    const clamped = Number.isFinite(n) ? round(clamp(n, min, max), factor) : round(clamp(value, min, max), factor);
    if (Number.isFinite(n)) onChange(clamped);
    setText(String(clamped));
  };

  const startScrub = (e: React.PointerEvent<HTMLSpanElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const startX = e.clientX;
    const startVal = value;
    let moved = false;
    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      if (!moved && Math.abs(dx) < 3) return;
      moved = true;
      const mult = ev.shiftKey ? 10 : ev.altKey ? 0.25 : 1;
      const next = round(clamp(startVal + Math.round(dx / 2) * step * mult, min, max), factor);
      setText(String(next));
      onChange(next);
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
    <label className={`num-field ${className}`}>
      {label && (
        <span
          className="num-label is-scrubbable"
          onPointerDown={startScrub}
          title={`Drag horizontally to adjust ${label}`}
        >
          {label}
        </span>
      )}
      <input
        type="number"
        value={text}
        step={step}
        onFocus={e => {
          focused.current = true;
          e.currentTarget.select();
        }}
        onChange={e => {
          const raw = e.target.value;
          setText(raw);
          const trimmed = raw.trim();
          if (trimmed === '' || trimmed === '-' || trimmed.endsWith('.')) return;
          const n = Number(trimmed);
          if (Number.isFinite(n) && n >= min && n <= max) {
            onChange(round(n, factor));
          }
        }}
        onBlur={e => {
          focused.current = false;
          commit(e.target.value);
        }}
        onKeyDown={e => {
          if (e.key === 'Enter') {
            (e.target as HTMLInputElement).blur();
          } else if (e.key === 'Escape') {
            focused.current = false;
            setText(formatVal(value));
            (e.target as HTMLInputElement).blur();
          } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            const dir = e.key === 'ArrowUp' ? 1 : -1;
            const delta = step * (e.shiftKey ? 10 : 1) * dir;
            const base = Number.isFinite(Number(text)) && text.trim() !== '' ? Number(text) : value;
            const next = round(clamp(base + delta, min, max), factor);
            setText(String(next));
            onChange(next);
          }
        }}
      />
      {suffix && <span className="num-suffix">{suffix}</span>}
    </label>
  );
}

export function SliderField({
  label,
  value,
  onChange,
  min,
  max,
  step = 1,
  format,
}: {
  label: string;
  value: number;
  onChange: (n: number) => void;
  min: number;
  max: number;
  step?: number;
  format?: (n: number) => string;
}) {
  return (
    <div className="slider-field">
      <div className="slider-head">
        <span>{label}</span>
        <span className="slider-value">{format ? format(value) : value}</span>
      </div>
      <div className="insp-glass-slider">
        <RangeSlider
          label=""
          showValue={false}
          size="sm"
          color="#2563eb"
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={onChange}
        />
      </div>
    </div>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  full = true,
}: {
  value: T;
  options: { value: T; label: ReactNode; title?: string }[];
  onChange: (v: T) => void;
  full?: boolean;
}) {
  return (
    <GlassTabs
      aria-label="Options"
      size="sm"
      value={value}
      onValueChange={onChange}
      options={options.map(o => ({ value: o.value, label: o.label, 'aria-label': o.title }))}
      className={full ? 'w-full [&_[role=radio]]:flex-1' : ''}
    />
  );
}

export function ColorField({
  value,
  onChange,
  label,
  allowNone = false,
}: {
  value: string;
  onChange: (c: string) => void;
  label?: string;
  allowNone?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ left: 0, top: 0 });
  const [harmonyMode, setHarmonyMode] = useState<'shades' | 'analogous' | 'complementary' | 'triadic'>('shades');
  const [, setCtxVersion] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [hex, setHex] = useState(value.toUpperCase());

  useEffect(() => {
    setHex(value.toUpperCase());
  }, [value]);

  useEffect(() => {
    if (!open) return;
    const unsub = subscribeColorContext(() => setCtxVersion(v => v + 1));
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (target && (ref.current?.contains(target) || popRef.current?.contains(target))) return;
      setOpen(false);
    };
    const onScroll = (e: Event) => {
      if (e.target instanceof Node && popRef.current?.contains(e.target)) return;
      setOpen(false);
    };
    const onResize = () => setOpen(false);
    document.addEventListener('mousedown', onDown);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    return () => {
      unsub();
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
    };
  }, [open]);

  const normalized = /^#[0-9a-f]{6}$/i.test(value) ? value : '#000000';
  const hasEyeDropper = typeof window !== 'undefined' && 'EyeDropper' in window;
  const ctx = open ? getColorContext() : { documentColors: [], brandColors: [], recentColors: [] };
  const harmonies = open ? colorHarmonies(normalized) : null;

  const commitColor = (c: string) => {
    if (c !== 'transparent') pushRecentColor(c);
    onChange(c);
  };

  const pickWithEyedropper = async () => {
    try {
      const Ctor = (window as unknown as { EyeDropper?: new () => { open: () => Promise<{ sRGBHex: string }> } }).EyeDropper;
      if (!Ctor) return;
      const result = await new Ctor().open();
      if (result?.sRGBHex) commitColor(result.sRGBHex);
    } catch {
      // User cancelled eyedropper (Esc)
    }
  };

  const openPopover = () => {
    const r = triggerRef.current?.getBoundingClientRect();
    if (!r) return;
    const width = 252;
    const height = 410;
    const left = Math.max(8, Math.min(window.innerWidth - width - 8, r.left - 8));
    let top = r.bottom + 5;
    if (top + height > window.innerHeight - 8) {
      top = Math.max(8, Math.min(window.innerHeight - height - 8, r.top - height - 5));
    }
    setPos({ left, top });
    setOpen(v => !v);
  };

  return (
    <div className="color-field" ref={ref}>
      {label && <span className="field-label">{label}</span>}
      <button type="button" className="color-trigger" onClick={openPopover} ref={triggerRef}>
        <span className="color-chip" style={{ background: value === 'transparent' ? 'repeating-conic-gradient(#ddd 0 25%, #fff 0 50%) 0 0/8px 8px' : value }} />
        <span className="color-hex-text">{value === 'transparent' ? 'None' : hex}</span>
        <EditrimIcon name="chevronDown" size={13} />
      </button>
      {open && typeof document !== 'undefined' && createPortal(
        <div ref={popRef} className="color-pop" style={{ position: 'fixed', left: pos.left, top: pos.top, width: 252, zIndex: 9000 }}>
          <div className="color-pop-top">
            <label className="color-native" style={{ background: normalized }} title="Custom colour spectrum">
              <input type="color" value={normalized} onChange={e => commitColor(e.target.value)} aria-label="Pick colour" />
            </label>
            <div className="color-hex-input">
              <span>#</span>
              <input
                value={hex.replace('#', '')}
                onChange={e => {
                  const v = e.target.value.replace(/[^0-9a-f]/gi, '').slice(0, 6);
                  setHex(`#${v.toUpperCase()}`);
                  if (v.length === 6) commitColor(`#${v}`);
                }}
                aria-label="Hex colour"
              />
            </div>
            {hasEyeDropper && (
              <button
                type="button"
                className="color-eyedropper"
                onClick={() => { void pickWithEyedropper(); }}
                title="Pick colour from screen (Eyedropper)"
                aria-label="Eyedropper"
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="m2 22 1-1h3l9-9" />
                  <path d="M3 21v-3l9-9" />
                  <path d="m15 6 3.4-3.4a2.1 2.1 0 1 1 3 3L18 9l.4.4a2.1 2.1 0 1 1-3 3l-3.8-3.8a2.1 2.1 0 1 1 3-3l.4.4Z" />
                </svg>
              </button>
            )}
            {allowNone && (
              <button type="button" className="color-none" onClick={() => { commitColor('transparent'); setOpen(false); }}>
                None
              </button>
            )}
          </div>

          {ctx.documentColors.length > 0 && (
            <div className="color-pop-group">
              <span className="color-pop-label">Document colours</span>
              <div className="color-swatches is-compact">
                {ctx.documentColors.map(c => (
                  <button
                    key={`doc-${c}`}
                    type="button"
                    style={{ background: c }}
                    className={value.toLowerCase() === c.toLowerCase() ? 'active' : ''}
                    onClick={() => commitColor(c)}
                    title={c.toUpperCase()}
                    aria-label={`Document colour ${c}`}
                  />
                ))}
              </div>
            </div>
          )}

          {ctx.brandColors.length > 0 && (
            <div className="color-pop-group">
              <span className="color-pop-label">Brand kit</span>
              <div className="color-swatches is-compact">
                {ctx.brandColors.map(c => (
                  <button
                    key={`brand-${c}`}
                    type="button"
                    style={{ background: c }}
                    className={value.toLowerCase() === c.toLowerCase() ? 'active' : ''}
                    onClick={() => commitColor(c)}
                    title={c.toUpperCase()}
                    aria-label={`Brand colour ${c}`}
                  />
                ))}
              </div>
            </div>
          )}

          {ctx.recentColors.length > 0 && (
            <div className="color-pop-group">
              <span className="color-pop-label">Recent</span>
              <div className="color-swatches is-compact">
                {ctx.recentColors.map(c => (
                  <button
                    key={`rec-${c}`}
                    type="button"
                    style={{ background: c }}
                    className={value.toLowerCase() === c.toLowerCase() ? 'active' : ''}
                    onClick={() => commitColor(c)}
                    title={c.toUpperCase()}
                    aria-label={`Recent colour ${c}`}
                  />
                ))}
              </div>
            </div>
          )}

          {harmonies && (
            <div className="color-pop-group">
              <div className="color-harmony-tabs" role="tablist" aria-label="Colour harmonies">
                {([
                  ['shades', 'Shades'],
                  ['analogous', 'Analog'],
                  ['complementary', 'Comp'],
                  ['triadic', 'Triad'],
                ] as const).map(([key, txt]) => (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={harmonyMode === key}
                    className={harmonyMode === key ? 'is-active' : ''}
                    onClick={() => setHarmonyMode(key)}
                  >
                    {txt}
                  </button>
                ))}
              </div>
              <div className="color-harmony-row">
                {harmonies[harmonyMode].map((c, idx) => (
                  <button
                    key={`harm-${harmonyMode}-${idx}-${c}`}
                    type="button"
                    style={{ background: c }}
                    className={value.toLowerCase() === c.toLowerCase() ? 'active' : ''}
                    onClick={() => commitColor(c)}
                    title={c.toUpperCase()}
                    aria-label={`Harmony colour ${c}`}
                  />
                ))}
              </div>
            </div>
          )}

          <div className="color-pop-group">
            <span className="color-pop-label">Default swatches</span>
            <div className="color-swatches">
              {SWATCHES.map(c => (
                <button
                  key={c}
                  type="button"
                  style={{ background: c }}
                  className={value.toLowerCase() === c.toLowerCase() ? 'active' : ''}
                  onClick={() => commitColor(c)}
                  aria-label={c}
                />
              ))}
            </div>
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}

export function FontField({ value, onChange }: { value: string; onChange: (f: string) => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [pos, setPos] = useState({ left: 0, top: 0 });
  const ref = useRef<HTMLDivElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (target && (ref.current?.contains(target) || popRef.current?.contains(target))) return;
      setOpen(false);
    };
    const onScroll = (e: Event) => {
      if (e.target instanceof Node && popRef.current?.contains(e.target)) return;
      setOpen(false);
    };
    const onResize = () => setOpen(false);
    document.addEventListener('mousedown', onDown);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
    };
  }, [open]);

  const list = FONTS.filter(f => f.label.toLowerCase().includes(q.toLowerCase()));

  const toggle = () => {
    const r = triggerRef.current?.getBoundingClientRect();
    if (!r) return;
    const width = 258;
    const height = 330;
    const left = Math.max(8, Math.min(window.innerWidth - width - 8, r.left - 8));
    let top = r.bottom + 5;
    if (top + height > window.innerHeight - 8) top = Math.max(8, r.top - height - 5);
    setPos({ left, top });
    setOpen(v => !v);
  };

  return (
    <div className="font-field" ref={ref}>
      <button type="button" className="font-trigger" onClick={toggle} ref={triggerRef}>
        <span className="font-trigger-sample" style={{ fontFamily: `"${value}", sans-serif` }}>Aa</span>
        <span className="font-trigger-name">{value}</span>
        <EditrimIcon name="chevronDown" size={13} />
      </button>
      {open && typeof document !== 'undefined' && createPortal(
        <div ref={popRef} className="font-pop" style={{ position: 'fixed', left: pos.left, top: pos.top, zIndex: 9000 }}>
          <div className="font-search">
            <EditrimIcon name="search" size={13} />
            <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search fonts" autoFocus />
          </div>
          <div className="font-list">
            {list.map(f => (
              <button
                key={f.family}
                className={value === f.family ? 'active' : ''}
                onClick={() => { onChange(f.family); setOpen(false); setQ(''); }}
              >
                <span style={{ fontFamily: `"${f.family}", sans-serif` }}>{f.label}</span>
                <small>{f.category}</small>
                {value === f.family && <EditrimIcon name="check" size={13} />}
              </button>
            ))}
            {list.length === 0 && <div className="font-empty">No fonts found</div>}
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}

export function PaintField({ paint, onChange, label }: { paint: Paint; onChange: (p: Paint) => void; label?: string }) {
  const kind = paint.kind === 'linear' ? 'linear' : 'solid';
  const solid = paint.kind === 'solid' ? paint.color : paint.kind === 'linear' ? paint.from : '#14130F';
  return (
    <div className="paint-field">
      {label && <span className="field-label">{label}</span>}
      <Segmented
        value={kind}
        options={[
          { value: 'solid', label: 'Solid' },
          { value: 'linear', label: 'Gradient' },
        ]}
        onChange={v => {
          if (v === 'solid') onChange({ kind: 'solid', color: solid });
          else onChange({ kind: 'linear', from: solid, to: '#D8F55A', angle: 135 });
        }}
      />
      {paint.kind === 'solid' && <ColorField value={paint.color} onChange={c => onChange({ kind: 'solid', color: c })} />}
      {paint.kind === 'linear' && (
        <div className="paint-gradient">
          <div className="paint-gradient-row">
            <ColorField value={paint.from} onChange={c => onChange({ ...paint, from: c })} />
            <span className="paint-arrow">→</span>
            <ColorField value={paint.to} onChange={c => onChange({ ...paint, to: c })} />
          </div>
          <SliderField label="Angle" value={paint.angle} min={0} max={360} onChange={a => onChange({ ...paint, angle: a })} format={v => `${v}°`} />
          <div className="paint-preview" style={{ background: `linear-gradient(${paint.angle}deg, ${paint.from}, ${paint.to})` }} />
        </div>
      )}
      {paint.kind === 'none' && <div className="muted-note">No fill</div>}
    </div>
  );
}

const SHADOW_PRESETS: { id: string; label: string; value: Shadow | null }[] = [
  { id: 'none', label: 'None', value: null },
  { id: 'drop', label: 'Drop', value: { x: 0, y: 10, blur: 24, color: 'rgba(0,0,0,0.24)' } },
  { id: 'soft', label: 'Soft', value: { x: 0, y: 18, blur: 42, color: 'rgba(0,0,0,0.18)' } },
  { id: 'glow', label: 'Glow', value: { x: 0, y: 0, blur: 28, color: '#2440F0' } },
  { id: 'outline', label: 'Outline', value: { x: 0, y: 0, blur: 2, color: '#14130F' } },
  { id: 'deep', label: 'Deep', value: { x: 10, y: 14, blur: 28, color: 'rgba(0,0,0,0.42)' } },
];

export function ShadowField({ shadow, onChange }: { shadow?: Shadow | null; onChange: (s: Shadow | null) => void }) {
  const enabled = Boolean(shadow);
  return (
    <div className="shadow-field">
      <div className="toggle-row">
        <span>Shadow</span>
        <Switch
          size="sm"
          color="#2563eb"
          checked={enabled}
          onChange={next => onChange(next ? { x: 0, y: 10, blur: 24, color: 'rgba(0,0,0,0.24)' } : null)}
          label=""
        />
      </div>
      <div className="insp-effect-grid" style={{ marginTop: 6 }}>
        {SHADOW_PRESETS.map(p => {
          const active =
            (!p.value && !shadow) ||
            (Boolean(p.value && shadow) &&
              p.value!.x === shadow!.x &&
              p.value!.y === shadow!.y &&
              p.value!.blur === shadow!.blur);
          return (
            <button key={p.id} type="button" className={active ? 'active' : ''} onClick={() => onChange(p.value ? { ...p.value } : null)}>
              {p.label}
            </button>
          );
        })}
      </div>
      {shadow && (
        <div className="shadow-controls">
          <div className="shadow-nums">
            <NumberField label="X" value={shadow.x} onChange={x => onChange({ ...shadow, x })} min={-100} max={100} />
            <NumberField label="Y" value={shadow.y} onChange={y => onChange({ ...shadow, y })} min={-100} max={100} />
            <NumberField label="Blur" value={shadow.blur} onChange={blur => onChange({ ...shadow, blur })} min={0} max={200} />
          </div>
          <ColorField value={shadow.color.startsWith('rgba') ? '#000000' : shadow.color} onChange={color => onChange({ ...shadow, color })} />
        </div>
      )}
    </div>
  );
}

export function ResetButton({ onClick }: { onClick: () => void }) {
  return (
    <button className="insp-reset" onClick={onClick} title="Reset">
      <EditrimIcon name="rotate" size={12} />
    </button>
  );
}

export function ToggleRow({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className="toggle-row">
      <span>{label}</span>
      <Switch size="sm" color="#2563eb" checked={checked} onChange={onChange} label="" />
    </div>
  );
}

export function ModalClose({ onClose }: { onClose: () => void }) {
  return (
    <GlassButton material="clear" size="sm" className="w-8 !px-0" onClick={onClose} aria-label="Close">
      <EditrimIcon name="close" size={16} />
    </GlassButton>
  );
}
