import { useCallback, useEffect, useImperativeHandle, useRef, useState, forwardRef } from 'react';
import type { RefObject } from 'react';

/**
 * Presenter "magic shortcuts": live, audience-visible moments a speaker can
 * trigger from the keyboard (or the presenter view) without leaving the deck.
 * Everything is synthesised at runtime (canvas particles + Web Audio), so it
 * works offline and adds no asset weight.
 */
export type FxKind = 'confetti' | 'drumroll' | 'bubbles' | 'curtain' | 'quiet' | 'micdrop' | 'timer' | 'clear';

export type FxTrigger = { kind: FxKind; minutes?: number };

export type PresentFxHandle = {
  trigger: (fx: FxTrigger) => void;
  laser: (nx: number, ny: number) => void;
};

export const FX_SHORTCUTS: { key: string; label: string; kind: FxKind | 'blur' | 'laser' | 'sound' }[] = [
  { key: 'C', label: 'Confetti', kind: 'confetti' },
  { key: 'D', label: 'Drumroll', kind: 'drumroll' },
  { key: 'O', label: 'Bubbles', kind: 'bubbles' },
  { key: 'U', label: 'Curtain call', kind: 'curtain' },
  { key: 'Q', label: 'Quiet, please', kind: 'quiet' },
  { key: 'M', label: 'Mic drop', kind: 'micdrop' },
  { key: 'Shift B', label: 'Blur slide', kind: 'blur' },
  { key: 'L', label: 'Laser pointer', kind: 'laser' },
  { key: '1–9', label: 'Countdown (minutes)', kind: 'timer' },
  { key: 'X', label: 'Clear effects', kind: 'clear' },
  { key: 'S', label: 'Sound on / off', kind: 'sound' },
];

/* ------------------------------------------------------------------ audio */

let audioCtx: AudioContext | null = null;

function ctx(): AudioContext | null {
  try {
    if (!audioCtx) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      audioCtx = new Ctor();
    }
    if (audioCtx.state === 'suspended') void audioCtx.resume().catch(() => null);
    return audioCtx;
  } catch {
    return null;
  }
}

function noiseBuffer(ac: AudioContext, seconds: number) {
  const buffer = ac.createBuffer(1, Math.max(1, Math.floor(ac.sampleRate * seconds)), ac.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  return buffer;
}

function noiseHit(ac: AudioContext, at: number, opts: { gain: number; decay: number; type: BiquadFilterType; freq: number; q?: number }) {
  const src = ac.createBufferSource();
  src.buffer = noiseBuffer(ac, opts.decay + 0.05);
  const filter = ac.createBiquadFilter();
  filter.type = opts.type;
  filter.frequency.value = opts.freq;
  filter.Q.value = opts.q ?? 0.8;
  const g = ac.createGain();
  g.gain.setValueAtTime(opts.gain, at);
  g.gain.exponentialRampToValueAtTime(0.0008, at + opts.decay);
  src.connect(filter).connect(g).connect(ac.destination);
  src.start(at);
  src.stop(at + opts.decay + 0.05);
}

function tone(ac: AudioContext, at: number, opts: { from: number; to?: number; dur: number; gain: number; type?: OscillatorType }) {
  const osc = ac.createOscillator();
  osc.type = opts.type ?? 'sine';
  osc.frequency.setValueAtTime(opts.from, at);
  if (opts.to) osc.frequency.exponentialRampToValueAtTime(opts.to, at + opts.dur);
  const g = ac.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(opts.gain, at + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, at + opts.dur);
  osc.connect(g).connect(ac.destination);
  osc.start(at);
  osc.stop(at + opts.dur + 0.02);
}

const SFX = {
  pop() {
    const ac = ctx();
    if (!ac) return;
    const t = ac.currentTime;
    noiseHit(ac, t, { gain: 0.5, decay: 0.12, type: 'bandpass', freq: 1800, q: 1.2 });
    noiseHit(ac, t + 0.09, { gain: 0.32, decay: 0.1, type: 'bandpass', freq: 2600, q: 1.4 });
    tone(ac, t, { from: 520, to: 1300, dur: 0.18, gain: 0.08, type: 'triangle' });
  },
  drumroll(seconds: number) {
    const ac = ctx();
    if (!ac) return;
    const t = ac.currentTime;
    const hits = Math.floor(seconds / 0.034);
    for (let i = 0; i < hits; i++) {
      const p = i / hits;
      noiseHit(ac, t + i * 0.034, { gain: 0.05 + p * 0.28, decay: 0.07, type: 'bandpass', freq: 1400 + p * 500, q: 0.9 });
    }
    const crash = t + seconds;
    tone(ac, crash, { from: 120, to: 48, dur: 0.45, gain: 0.5 });
    noiseHit(ac, crash, { gain: 0.42, decay: 1.8, type: 'highpass', freq: 4200, q: 0.5 });
  },
  bloop() {
    const ac = ctx();
    if (!ac) return;
    const t = ac.currentTime;
    for (let i = 0; i < 5; i++) {
      const base = 320 + Math.random() * 260;
      tone(ac, t + i * 0.16 + Math.random() * 0.06, { from: base, to: base * 2.6, dur: 0.13, gain: 0.09 });
    }
  },
  swoosh() {
    const ac = ctx();
    if (!ac) return;
    noiseHit(ac, ac.currentTime, { gain: 0.24, decay: 0.85, type: 'lowpass', freq: 900, q: 0.4 });
  },
  shh() {
    const ac = ctx();
    if (!ac) return;
    noiseHit(ac, ac.currentTime, { gain: 0.16, decay: 1.1, type: 'highpass', freq: 3800, q: 0.3 });
  },
  thud() {
    const ac = ctx();
    if (!ac) return;
    const t = ac.currentTime + 0.62;
    tone(ac, t, { from: 110, to: 36, dur: 0.5, gain: 0.7 });
    noiseHit(ac, t, { gain: 0.3, decay: 0.35, type: 'lowpass', freq: 600 });
    tone(ac, t + 0.18, { from: 80, to: 40, dur: 0.3, gain: 0.25 });
  },
  chime() {
    const ac = ctx();
    if (!ac) return;
    const t = ac.currentTime;
    tone(ac, t, { from: 880, dur: 0.9, gain: 0.16 });
    tone(ac, t + 0.18, { from: 1318, dur: 1.1, gain: 0.13 });
    tone(ac, t + 0.36, { from: 1760, dur: 1.3, gain: 0.1 });
  },
};

/* --------------------------------------------------------------- confetti */

type Piece = {
  x: number; y: number; vx: number; vy: number;
  rot: number; vr: number; w: number; h: number;
  color: string; shape: 0 | 1 | 2; tilt: number; vt: number;
};

const CONFETTI_COLORS = ['#2440F0', '#D8F55A', '#FF6A46', '#B9AEFF', '#FFD23F', '#16C79A', '#FF5DA8', '#FFFFFF'];

function runConfetti(canvas: HTMLCanvasElement, onDone: () => void) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const W = window.innerWidth;
  const H = window.innerHeight;
  canvas.width = W * dpr;
  canvas.height = H * dpr;
  const g = canvas.getContext('2d');
  if (!g) { onDone(); return () => {}; }
  g.scale(dpr, dpr);

  const pieces: Piece[] = [];
  const spawn = (x: number, y: number, angle: number, spread: number, n: number, power: number) => {
    for (let i = 0; i < n; i++) {
      const a = angle + (Math.random() - 0.5) * spread;
      const v = power * (0.55 + Math.random() * 0.6);
      pieces.push({
        x, y,
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v,
        rot: Math.random() * Math.PI * 2,
        vr: (Math.random() - 0.5) * 0.4,
        w: 7 + Math.random() * 7,
        h: 4 + Math.random() * 6,
        color: CONFETTI_COLORS[(Math.random() * CONFETTI_COLORS.length) | 0],
        shape: (Math.random() * 3) as 0 | 1 | 2,
        tilt: Math.random() * Math.PI,
        vt: 0.08 + Math.random() * 0.12,
      });
    }
  };
  const power = Math.max(18, H / 34);
  spawn(0, H, -Math.PI / 3.2, 0.7, 110, power);
  spawn(W, H, -Math.PI + Math.PI / 3.2, 0.7, 110, power);
  window.setTimeout(() => spawn(W / 2, -20, Math.PI / 2, 2.6, 90, power * 0.35), 260);

  let raf = 0;
  let last = performance.now();
  const start = last;
  const frame = (now: number) => {
    const dt = Math.min(2.4, (now - last) / 16.67);
    last = now;
    g.clearRect(0, 0, W, H);
    let alive = 0;
    const fade = Math.max(0, Math.min(1, (4200 - (now - start)) / 900));
    for (const p of pieces) {
      p.vy += 0.42 * dt;
      p.vx *= Math.pow(0.985, dt);
      p.vy *= Math.pow(0.985, dt);
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vr * dt;
      p.tilt += p.vt * dt;
      if (p.y > H + 40) continue;
      alive++;
      g.save();
      g.globalAlpha = fade;
      g.translate(p.x, p.y);
      g.rotate(p.rot);
      g.scale(1, Math.cos(p.tilt));
      g.fillStyle = p.color;
      if (p.shape === 0) g.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      else if (p.shape === 1) { g.beginPath(); g.arc(0, 0, p.h * 0.7, 0, Math.PI * 2); g.fill(); }
      else { g.beginPath(); g.moveTo(0, -p.h); g.lineTo(p.w / 2, p.h / 2); g.lineTo(-p.w / 2, p.h / 2); g.closePath(); g.fill(); }
      g.restore();
    }
    if ((alive > 0 || now - start < 600) && fade > 0) raf = requestAnimationFrame(frame);
    else { g.clearRect(0, 0, W, H); onDone(); }
  };
  raf = requestAnimationFrame(frame);
  return () => cancelAnimationFrame(raf);
}

/* ------------------------------------------------------------------ laser */

type LaserPoint = { nx: number; ny: number; t: number };

function LaserCanvas({ pageRef, bus }: { pageRef: RefObject<HTMLElement | null>; bus: { current: ((p: LaserPoint) => void) | null } }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const g = canvas.getContext('2d');
    if (!g) return;
    const trail: LaserPoint[] = [];
    let raf = 0;
    let running = false;

    const resize = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = window.innerWidth * dpr;
      canvas.height = window.innerHeight * dpr;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);

    const draw = () => {
      const now = performance.now();
      while (trail.length && now - trail[0].t > 420) trail.shift();
      g.clearRect(0, 0, window.innerWidth, window.innerHeight);
      const rect = pageRef.current?.getBoundingClientRect();
      if (rect && trail.length) {
        const pts = trail.map(p => ({ x: rect.left + p.nx * rect.width, y: rect.top + p.ny * rect.height, age: (now - p.t) / 420 }));
        g.lineCap = 'round';
        g.lineJoin = 'round';
        for (let i = 1; i < pts.length; i++) {
          const a = pts[i - 1];
          const b = pts[i];
          const life = 1 - b.age;
          g.strokeStyle = `rgba(255, 46, 46, ${0.55 * life})`;
          g.lineWidth = 2 + 7 * life;
          g.shadowColor = 'rgba(255, 30, 30, 0.9)';
          g.shadowBlur = 14 * life;
          g.beginPath();
          g.moveTo(a.x, a.y);
          g.lineTo(b.x, b.y);
          g.stroke();
        }
        const head = pts[pts.length - 1];
        if (head.age < 0.95) {
          g.shadowColor = 'rgba(255, 40, 40, 1)';
          g.shadowBlur = 22;
          g.fillStyle = '#ff3b3b';
          g.beginPath();
          g.arc(head.x, head.y, 7, 0, Math.PI * 2);
          g.fill();
          g.shadowBlur = 0;
          g.fillStyle = '#fff3f3';
          g.beginPath();
          g.arc(head.x, head.y, 2.6, 0, Math.PI * 2);
          g.fill();
        }
      }
      if (trail.length) raf = requestAnimationFrame(draw);
      else {
        running = false;
        g.clearRect(0, 0, window.innerWidth, window.innerHeight);
      }
    };

    bus.current = (p: LaserPoint) => {
      trail.push(p);
      if (!running) {
        running = true;
        raf = requestAnimationFrame(draw);
      }
    };

    return () => {
      bus.current = null;
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
    };
  }, [pageRef, bus]);

  return <canvas ref={canvasRef} className="pfx-laser" aria-hidden="true" />;
}

/* ------------------------------------------------------------------ layer */

type Active = { id: number; kind: Exclude<FxKind, 'timer' | 'clear'> };

const DURATIONS: Record<Active['kind'], number> = {
  confetti: 4300,
  drumroll: 3900,
  bubbles: 5600,
  curtain: 3600,
  quiet: 2800,
  micdrop: 3400,
};

function clock(ms: number) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export const PresentFx = forwardRef<PresentFxHandle, { pageRef: RefObject<HTMLElement | null>; sound: boolean }>(
  function PresentFx({ pageRef, sound }, ref) {
    const [active, setActive] = useState<Active[]>([]);
    const [timerEnd, setTimerEnd] = useState<number | null>(null);
    const [timerTotal, setTimerTotal] = useState(0);
    const [now, setNow] = useState(() => Date.now());
    const [timeUp, setTimeUp] = useState(false);
    const confettiRef = useRef<HTMLCanvasElement>(null);
    const laserBus = useRef<((p: LaserPoint) => void) | null>(null);
    const seq = useRef(0);
    const timeouts = useRef<number[]>([]);
    const soundRef = useRef(sound);
    soundRef.current = sound;

    const remove = useCallback((id: number) => setActive(list => list.filter(a => a.id !== id)), []);

    const trigger = useCallback((fx: FxTrigger) => {
      if (fx.kind === 'clear') {
        timeouts.current.forEach(t => window.clearTimeout(t));
        timeouts.current = [];
        setActive([]);
        setTimerEnd(null);
        setTimeUp(false);
        return;
      }
      if (fx.kind === 'timer') {
        const minutes = Math.max(0, Math.min(99, fx.minutes ?? 0));
        setTimeUp(false);
        if (minutes <= 0) {
          setTimerEnd(null);
          return;
        }
        setTimerTotal(minutes * 60_000);
        setTimerEnd(Date.now() + minutes * 60_000);
        setNow(Date.now());
        return;
      }
      const kind = fx.kind;
      const id = ++seq.current;
      setActive(list => [...list.filter(a => a.kind !== kind), { id, kind }]);
      const t = window.setTimeout(() => remove(id), DURATIONS[kind]);
      timeouts.current.push(t);
      if (!soundRef.current) return;
      if (kind === 'confetti') SFX.pop();
      else if (kind === 'drumroll') SFX.drumroll(2.3);
      else if (kind === 'bubbles') SFX.bloop();
      else if (kind === 'curtain') SFX.swoosh();
      else if (kind === 'quiet') SFX.shh();
      else if (kind === 'micdrop') SFX.thud();
    }, [remove]);

    useImperativeHandle(ref, () => ({
      trigger,
      laser: (nx: number, ny: number) => laserBus.current?.({ nx, ny, t: performance.now() }),
    }), [trigger]);

    useEffect(() => () => timeouts.current.forEach(t => window.clearTimeout(t)), []);

    /* Confetti canvas lifecycle. */
    const confettiOn = active.find(a => a.kind === 'confetti');
    useEffect(() => {
      if (!confettiOn || !confettiRef.current) return;
      return runConfetti(confettiRef.current, () => remove(confettiOn.id));
    }, [confettiOn, remove]);

    /* Countdown tick. */
    useEffect(() => {
      if (timerEnd === null) return;
      const t = window.setInterval(() => {
        const n = Date.now();
        setNow(n);
        if (n >= timerEnd) {
          window.clearInterval(t);
          setTimerEnd(null);
          setTimeUp(true);
          if (soundRef.current) SFX.chime();
          const hide = window.setTimeout(() => setTimeUp(false), 4000);
          timeouts.current.push(hide);
        }
      }, 250);
      return () => window.clearInterval(t);
    }, [timerEnd]);

    const has = (k: Active['kind']) => active.some(a => a.kind === k);
    const remaining = timerEnd !== null ? timerEnd - now : 0;
    const progress = timerEnd !== null && timerTotal > 0 ? Math.max(0, Math.min(1, remaining / timerTotal)) : 0;

    return (
      <div className="pfx-layer" aria-live="polite">
        <LaserCanvas pageRef={pageRef} bus={laserBus} />

        {confettiOn && <canvas ref={confettiRef} className="pfx-confetti" aria-hidden="true" />}

        {has('drumroll') && (
          <div className="pfx-drumroll" aria-hidden="true">
            <div className="pfx-spot" />
            <div className="pfx-flash" />
          </div>
        )}

        {has('bubbles') && (
          <div className="pfx-bubbles" aria-hidden="true">
            {Array.from({ length: 34 }, (_, i) => {
              const size = 18 + ((i * 37) % 64);
              const left = (i * 53) % 100;
              const delay = ((i * 17) % 22) / 10;
              const dur = 3.2 + ((i * 29) % 18) / 10;
              const drift = ((i % 2 ? 1 : -1) * (14 + ((i * 11) % 40)));
              return (
                <span
                  key={i}
                  style={{
                    width: size,
                    height: size,
                    left: `${left}%`,
                    animationDelay: `${delay}s`,
                    animationDuration: `${dur}s`,
                    ['--drift' as string]: `${drift}px`,
                  }}
                />
              );
            })}
          </div>
        )}

        {has('curtain') && (
          <div className="pfx-curtain" aria-hidden="true">
            <div className="pfx-curtain-half is-left" />
            <div className="pfx-curtain-half is-right" />
            <div className="pfx-curtain-valance" />
          </div>
        )}

        {has('quiet') && (
          <div className="pfx-quiet" role="status">
            <div className="pfx-quiet-card">
              <span className="pfx-quiet-emoji" aria-hidden="true">🤫</span>
              <strong>Quiet, please</strong>
            </div>
          </div>
        )}

        {has('micdrop') && (
          <div className="pfx-micdrop" aria-hidden="true">
            <svg className="pfx-mic" viewBox="0 0 64 160" width="64" height="160">
              <defs>
                <linearGradient id="pfx-mic-head" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0" stopColor="#f4f4f6" />
                  <stop offset="1" stopColor="#8b8d96" />
                </linearGradient>
                <linearGradient id="pfx-mic-body" x1="0" y1="0" x2="1" y2="0">
                  <stop offset="0" stopColor="#1c1d22" />
                  <stop offset="0.5" stopColor="#3b3d46" />
                  <stop offset="1" stopColor="#15161a" />
                </linearGradient>
              </defs>
              <circle cx="32" cy="28" r="26" fill="url(#pfx-mic-head)" />
              <path d="M10 22h44M8 32h48M12 42h40" stroke="#6b6d76" strokeWidth="1.4" opacity="0.6" />
              <rect x="22" y="52" width="20" height="8" rx="2" fill="#2a2b31" />
              <path d="M21 60h22l-4 96a6 6 0 0 1-6 4h-2a6 6 0 0 1-6-4z" fill="url(#pfx-mic-body)" />
            </svg>
            <div className="pfx-micdrop-dim" />
          </div>
        )}

        {(timerEnd !== null || timeUp) && (
          <div className={`pfx-timer ${remaining < 10_000 && timerEnd !== null ? 'is-urgent' : ''} ${timeUp ? 'is-up' : ''}`} role="timer">
            <svg viewBox="0 0 36 36" width="30" height="30" aria-hidden="true">
              <circle cx="18" cy="18" r="15" fill="none" stroke="rgba(255,255,255,0.18)" strokeWidth="3.4" />
              <circle
                cx="18" cy="18" r="15" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round"
                strokeDasharray={`${(timeUp ? 0 : progress) * 94.25} 94.25`}
                transform="rotate(-90 18 18)"
              />
            </svg>
            <span>{timeUp ? "Time's up" : clock(remaining)}</span>
          </div>
        )}
      </div>
    );
  },
);
