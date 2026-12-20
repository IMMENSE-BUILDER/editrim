import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useSearchParams } from 'react-router-dom';
import { EditrimIcon } from './EditrimIcon';
import { GUIDES, WORK_MODES, readGuideProgress, saveGuideProgress, type GuideId } from '../lib/onboarding';

/** Mounted only inside editable workspaces, never on a shared or presentation view. */
export function OnboardingGuide({ id }: { id: GuideId }) {
  const [params, setParams] = useSearchParams();
  const [progress, setProgress] = useState(() => readGuideProgress(id));
  const [active, setActive] = useState(() => params.get('tour') === '1');
  const [index, setIndex] = useState(0);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const guideButtonRef = useRef<HTMLButtonElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const steps = GUIDES[id];
  const current = steps[index];
  const label = id === 'dashboard' ? 'Dashboard' : WORK_MODES.find(mode => mode.id === id)!.label;

  useEffect(() => {
    if (params.get('tour') !== '1') return;
    setIndex(0);
    setActive(true);
    const next = new URLSearchParams(params);
    next.delete('tour');
    setParams(next, { replace: true });
  }, [params, setParams]);

  function remember(status: 'started' | 'dismissed' | 'complete', step = index) {
    const next = { status, step };
    saveGuideProgress(id, next);
    setProgress(next);
  }
  function start() {
    returnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const next = progress?.status === 'started' ? progress.step : 0;
    setIndex(next);
    remember('started', next);
    setActive(true);
  }
  function close(complete = false) {
    remember(complete ? 'complete' : 'started');
    setActive(false);
  }

  useEffect(() => {
    if (!active) return;
    const root = document.getElementById('root');
    const wasInert = root?.inert;
    if (root) root.inert = true;
    const oldOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    cardRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      // Canvas shortcuts must not edit the document behind the walkthrough.
      event.stopImmediatePropagation();
      if (event.key === 'Escape') { event.preventDefault(); close(); }
      if (event.key !== 'Tab') return;
      const focusable = Array.from(cardRef.current?.querySelectorAll<HTMLElement>('button:not([disabled]), a[href]') || []);
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === cardRef.current)) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && (document.activeElement === last || document.activeElement === cardRef.current)) { event.preventDefault(); first?.focus(); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      if (root) root.inert = wasInert ?? false;
      document.body.style.overflow = oldOverflow;
      window.removeEventListener('keydown', onKey, true);
      const target = returnFocusRef.current?.isConnected ? returnFocusRef.current : guideButtonRef.current;
      target?.focus({ preventScroll: true });
    };
  }, [active, index]);

  useEffect(() => {
    if (!active) return;
    const target = document.querySelector<HTMLElement>(`[data-tour="${current.target}"]`);
    const measure = () => {
      const bounds = target?.getBoundingClientRect();
      setRect(bounds && bounds.width > 0 && bounds.height > 0 && bounds.bottom > 0 && bounds.top < window.innerHeight ? bounds : null);
    };
    if (target) {
      const bounds = target.getBoundingClientRect();
      if (bounds.top < 0 || bounds.bottom > window.innerHeight) target.scrollIntoView({ block: 'center', behavior: 'instant' });
    }
    measure();
    const observer = new ResizeObserver(measure);
    if (target) observer.observe(target);
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    return () => { observer.disconnect(); window.removeEventListener('resize', measure); window.removeEventListener('scroll', measure, true); };
  }, [active, current.target]);

  const invitation = !progress && !active;
  return (
    <>
      {id === 'dashboard' && invitation ? (
        <section className="onboarding-welcome" aria-label="Welcome to your studio">
          <div><span className="onboarding-eyebrow">A LITTLE HELP TO GET GOING</span><h2>Your next idea starts here.</h2><p>A tour of your dashboard, or a path made for your kind of work.</p></div>
          <div className="onboarding-welcome-actions"><button className="onboarding-primary" onClick={start}>Tour the dashboard <EditrimIcon name="arrowRight" size={16} /></button><Link to="/onboarding">Choose my workflow</Link></div>
          <button className="onboarding-dismiss" onClick={() => remember('dismissed', 0)} aria-label="Dismiss welcome"><EditrimIcon name="close" size={16} /></button>
        </section>
      ) : <button ref={guideButtonRef} type="button" className="onboarding-guide-button" onClick={start} aria-label={`Open ${label.toLowerCase()} guide`} title={`${label} guide`}><EditrimIcon name="help" size={16} /><span>Guide</span></button>}
      {id !== 'dashboard' && invitation && createPortal(
        <aside className="onboarding-invitation" aria-label={`${label} welcome`}>
          <button className="onboarding-dismiss" onClick={() => remember('dismissed', 0)} aria-label="Dismiss guide invitation"><EditrimIcon name="close" size={15} /></button>
          <span className="onboarding-eyebrow">NEW TO THIS WORKSPACE?</span><h2>Your {label.toLowerCase()} guide</h2><p>Four quick stops, just the tools you need.</p>
          <button className="onboarding-primary" onClick={start}>Show me around <EditrimIcon name="arrowRight" size={16} /></button>
        </aside>, document.body)}
      {active && createPortal(
        <div className="onboarding-tour-layer">
          {rect ? <div className="onboarding-spotlight" style={{ top: Math.max(4, rect.top - 5), left: Math.max(4, rect.left - 5), width: Math.min(rect.width + 10, window.innerWidth - Math.max(4, rect.left - 5) - 4), height: Math.min(rect.height + 10, window.innerHeight - Math.max(4, rect.top - 5) - 4) }} /> : <div className="onboarding-tour-shade" />}
          <div ref={cardRef} tabIndex={-1} className={`onboarding-tour-card ${rect && rect.top > window.innerHeight / 2 ? 'is-top' : ''}`} role="dialog" aria-modal="true" aria-labelledby="onboarding-step-title" aria-describedby="onboarding-step-body">
            <div className="onboarding-tour-top"><span className="onboarding-eyebrow">{label}</span><button onClick={() => close()} aria-label="Close guide"><EditrimIcon name="close" size={17} /></button></div>
            <div className="onboarding-step-count">STEP {index + 1} OF {steps.length}<span>{steps.map((_, i) => <i key={i} className={i <= index ? 'is-filled' : ''} />)}</span></div>
            <div aria-live="polite" aria-atomic="true"><h2 id="onboarding-step-title">{current.title}</h2><p id="onboarding-step-body">{current.body}</p></div>
            <div className="onboarding-tip"><EditrimIcon name="spark" size={15} /><span>{current.tip}</span></div>
            {!rect && <p className="onboarding-mobile-hint">Some controls appear after adding content or opening a tool panel.</p>}
            <div className="onboarding-tour-actions"><button onClick={() => close()}>Skip for now</button><div><button disabled={index === 0} onClick={() => { setIndex(index - 1); remember('started', index - 1); }}>Back</button><button className="onboarding-primary" onClick={() => { if (index === steps.length - 1) close(true); else { setIndex(index + 1); remember('started', index + 1); } }}>{index === steps.length - 1 ? 'Let’s create' : 'Next'}<EditrimIcon name="arrowRight" size={15} /></button></div></div>
            <Link className="onboarding-all-guides" to={`/onboarding${id === 'dashboard' ? '' : `?mode=${id}`}`}>Explore all workflow guides <EditrimIcon name="arrowUpRight" size={13} /></Link>
          </div>
        </div>, document.body)}
    </>
  );
}
