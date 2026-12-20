import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { BrandMark } from '../components/Brand';
import { EditrimIcon } from '../components/EditrimIcon';
import { ThemeToggle } from '../components/ThemeToggle';
import { useSurface } from '../hooks/useSurface';
import { useToast } from '../components/Toast';
import { GUIDES, WORK_MODES, readGuideProgress, type WorkMode } from '../lib/onboarding';
import { createDesign } from '../lib/storage';
import { createDocDesign, createSheetDesign, createStoryboardDesign, createWebsiteDesign, createWhiteboardDesign } from '../lib/homeDesigns';
import { createVideoProject } from '../lib/video/storage';

export default function Onboarding() {
  useSurface('neutral');
  const navigate = useNavigate();
  const { toast } = useToast();
  const [params, setParams] = useSearchParams();
  const selected = WORK_MODES.find(mode => mode.id === params.get('mode')) || WORK_MODES[0];
  const [starting, setStarting] = useState(false);
  const progress = readGuideProgress(selected.id);

  function start(mode: WorkMode) {
    setStarting(true);
    try {
      if (mode === 'photo') return navigate('/photo?tour=1');
      if (mode === 'video') return navigate(`/video/${createVideoProject().id}?tour=1`);
      const factories = { document: createDocDesign, whiteboard: createWhiteboardDesign, sheet: createSheetDesign, website: createWebsiteDesign, storyboard: createStoryboardDesign };
      const design = mode in factories ? factories[mode as keyof typeof factories]() : createDesign({
        title: mode === 'presentation' ? 'My first presentation' : mode === 'social' ? 'My first social post' : mode === 'print' ? 'My first poster' : 'My first design',
        category: mode === 'presentation' ? 'Presentation' : mode === 'social' ? 'Social' : mode === 'print' ? 'Print' : 'Custom',
        width: mode === 'presentation' ? 1920 : mode === 'print' ? 1240 : 1080,
        height: mode === 'presentation' ? 1080 : mode === 'print' ? 1754 : 1080,
      });
      navigate(`/editor/${design.id}?tour=1`);
    } catch {
      toast('Could not create your starter. Check the space available in this browser.');
      setStarting(false);
    }
  }

  return (
    <div className="onboarding-page">
      <header className="onboarding-nav">
        <Link to="/dashboard" className="onboarding-brand"><BrandMark size={28} /><span>Editrim</span></Link>
        <div><ThemeToggle /><Link to="/dashboard">Skip to dashboard <EditrimIcon name="arrowRight" size={16} /></Link></div>
      </header>
      <main className="onboarding-main">
        <div className="onboarding-intro">
          <span className="onboarding-eyebrow">YOUR STUDIO, YOUR START</span>
          <h1>What will you<br /><em>make today?</em></h1>
          <p>A little guidance, made for the work you do. Choose a path and we’ll show you around the right tools.</p>
          <Link className="onboarding-dashboard-link" to="/dashboard?tour=1"><EditrimIcon name="home" size={17} /> First, show me the dashboard <EditrimIcon name="arrowUpRight" size={16} /></Link>
        </div>
        <div className="onboarding-layout">
          <section className="onboarding-modes" aria-label="Choose your workflow">
            {WORK_MODES.map(mode => (
              <button key={mode.id} type="button" aria-pressed={mode.id === selected.id} onClick={() => setParams({ mode: mode.id }, { replace: true })}>
                <span className="onboarding-mode-icon"><EditrimIcon name={mode.icon} size={21} /></span>
                <span><strong>{mode.label}</strong><small>{mode.description}</small></span>
                {readGuideProgress(mode.id)?.status === 'complete' ? <EditrimIcon name="check" size={17} /> : <EditrimIcon name="chevronRight" size={15} />}
              </button>
            ))}
          </section>
          <section className="onboarding-path" aria-label={`${selected.label} learning path`}>
            <div className="onboarding-path-heading"><EditrimIcon name={selected.icon} size={30} /><span>{progress?.status === 'complete' ? 'READY FOR ANOTHER LOOK' : 'YOUR PERSONAL STARTER PATH'}</span></div>
            <h2>{selected.label}</h2>
            <p>{selected.outcome}</p>
            <ol>{GUIDES[selected.id].map((step, index) => <li key={step.title}><span>{String(index + 1).padStart(2, '0')}</span><div><h3>{step.title}</h3><p>{step.body}</p></div></li>)}</ol>
            <button type="button" className="onboarding-primary" disabled={starting} onClick={() => start(selected.id)}>{starting ? 'Opening your workspace…' : selected.id === 'photo' ? 'Open photo editor & show me around' : 'Create & show me around'}<EditrimIcon name="arrowRight" size={18} /></button>
            <small className="onboarding-footnote">{selected.id === 'photo' ? 'Opens your current photo session. Export any previous edits before importing a replacement photo.' : 'Opens a new starter, never an existing project. No account needed.'}</small>
          </section>
        </div>
        <footer className="onboarding-footer"><EditrimIcon name="lock" size={14} /> Made for your browser. Progress stays on this device. Replay any guide whenever you like.</footer>
      </main>
    </div>
  );
}
