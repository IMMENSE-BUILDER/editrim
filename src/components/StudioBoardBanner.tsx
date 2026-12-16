import { Link } from 'react-router-dom';
import { GlassButton, GlassCard } from '@/components/liquid-glass';
import { EditrimIcon } from './EditrimIcon';

export function StudioBoardBanner({ variant = 'landing' }: { variant?: 'landing' | 'dashboard' }) {
  const isDash = variant === 'dashboard';
  return (
    <section
      className={`studio-board-band ${isDash ? 'is-dashboard' : 'is-landing'}`}
      aria-label="Editrim Studio Workspace & Board Introduction"
    >
      <div className="studio-board-grid">
        <GlassCard blur={6} tint={0.62} className="studio-board-shot rounded-[22px]">
          <div className="studio-shot-bar">
            <div className="studio-shot-dots" aria-hidden="true">
              <span />
              <span />
              <span />
            </div>
            <span className="studio-shot-name">THE SIGNAL — Channel · 2560 × 1440</span>
            <span className="studio-shot-pill">Studio Workspace</span>
          </div>
          <Link to="/editor/new" className="studio-shot-media" title="Open in Editrim Studio">
            <img
              src="/studio-preview.jpg"
              alt="Editrim studio workspace editing a 2560 by 1440 project with layers, background photos, AI tools and typography inspector"
              loading="eager"
              decoding="async"
            />
          </Link>
        </GlassCard>

        <GlassCard blur={6} tint={0.68} className="studio-board-card rounded-[24px]" aria-label="Board introduction">
          <i className="sb-handle sb-tl" aria-hidden="true" />
          <i className="sb-handle sb-tr" aria-hidden="true" />
          <i className="sb-handle sb-bl" aria-hidden="true" />
          <i className="sb-handle sb-br" aria-hidden="true" />

          <div className="studio-board-head">
            <span className="eyebrow">
              <span className="dot" /> Board Page · 01
            </span>
            <span className="studio-board-chip">
              <EditrimIcon name="board" size={12} /> Interactive Board
            </span>
          </div>

          <h2 className="studio-board-title">
            Think visually.<br />
            <span className="serif-italic">Ship on one bold board.</span>
          </h2>

          <p className="studio-board-copy">
            Combine layouts, full-bleed photos, AI copy, typography and layered components on a
            unified dotted canvas board — built for instant focus from rough idea to final 3× export.
          </p>

          <div className="studio-board-metrics">
            <div>
              <strong>Layers &amp; Snap</strong>
              <span>Precision grid alignment</span>
            </div>
            <div>
              <strong>AI + Type</strong>
              <span>Live canvas editing</span>
            </div>
            <div>
              <strong>Export Ready</strong>
              <span>PNG, JPG, PDF &amp; SVG</span>
            </div>
          </div>

          <div className="studio-board-actions">
            <GlassButton
              asChild
              material="tinted"
              size="md"
              className="bg-[#2440F0] text-white dark:bg-[#5B7CFF]"
              icon={<EditrimIcon name="arrowUpRight" size={16} />}
            >
              <Link to="/editor/new#board">Open Board</Link>
            </GlassButton>
            {!isDash && (
              <GlassButton asChild material="clear" size="md">
                <Link to="/dashboard">Open Dashboard</Link>
              </GlassButton>
            )}
            {isDash && (
              <GlassButton asChild material="clear" size="md">
                <Link to="/editor/new">Blank Canvas</Link>
              </GlassButton>
            )}
          </div>
        </GlassCard>
      </div>
    </section>
  );
}
