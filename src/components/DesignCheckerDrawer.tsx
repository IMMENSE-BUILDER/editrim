import { useMemo, useState } from 'react';
import { GlassButton, GlassCard } from '@/components/liquid-glass';
import { EditrimIcon } from './EditrimIcon';
import { auditDesign, auditPage, type DesignIssue } from '../lib/designCheck';
import type { EditorStore } from '../editor/useEditor';
import type { BrandKit } from '../lib/types';

export function DesignCheckerDrawer({
  open,
  onClose,
  store,
  brand,
}: {
  open: boolean;
  onClose: () => void;
  store: EditorStore;
  brand: BrandKit;
}) {
  const [scope, setScope] = useState<'page' | 'all'>('page');
  const { design, activePage, page } = store;

  const report = useMemo(() => {
    if (!open) return { score: 100, issues: [], counts: { critical: 0, warning: 0, tip: 0 } };
    if (scope === 'all' && design.pages.length > 1) {
      return auditDesign(design.pages, design.size, brand);
    }
    return auditPage(page, activePage, design.size, brand);
  }, [open, scope, design.pages, design.size, brand, page, activePage]);

  if (!open) return null;

  const fixable = report.issues.filter(i => i.autoFix);
  const scoreTone = report.score >= 85 ? 'good' : report.score >= 60 ? 'warn' : 'bad';
  const radius = 17;
  const circumference = 2 * Math.PI * radius;
  const dash = (report.score / 100) * circumference;

  const locateIssue = (issue: DesignIssue) => {
    if (issue.pageIndex !== activePage) store.setActivePage(issue.pageIndex);
    if (issue.elementIds?.length) store.setSelectedIds(issue.elementIds);
    else if (issue.elementId) store.setSelectedIds([issue.elementId]);
  };

  const fixIssue = (issue: DesignIssue) => {
    if (!issue.autoFix) return;
    const fix = issue.autoFix;
    store.apply(d => ({
      ...d,
      pages: d.pages.map((p, idx) => (idx === issue.pageIndex ? fix(p, d.size, brand) : p)),
    }));
  };

  const fixAll = () => {
    if (!fixable.length) return;
    store.apply(d => {
      const nextPages = d.pages.map((p, idx) => {
        const fixes = fixable.filter(i => i.pageIndex === idx && i.autoFix);
        return fixes.reduce((acc, item) => item.autoFix!(acc, d.size, brand), p);
      });
      return { ...d, pages: nextPages };
    });
  };

  return (
    <GlassCard
      blur={10}
      tint={0.86}
      className="ed-checker-drawer rounded-[20px]"
      role="dialog"
      aria-label="Design Checker"
      onPointerDown={e => e.stopPropagation()}
    >
      <div className="ed-checker-head">
        <div className={`ed-checker-score is-${scoreTone}`}>
          <svg viewBox="0 0 42 42" width="42" height="42" aria-hidden="true">
            <circle cx="21" cy="21" r={radius} className="ed-checker-track" />
            <circle
              cx="21"
              cy="21"
              r={radius}
              className="ed-checker-ring"
              strokeDasharray={`${dash} ${circumference}`}
              transform="rotate(-90 21 21)"
            />
          </svg>
          <strong>{report.score}</strong>
        </div>
        <div className="ed-checker-meta">
          <h3>Design Checker</h3>
          <p>
            {report.issues.length === 0
              ? 'Contrast, sizing & safe margins look clean'
              : `${report.counts.critical} critical · ${report.counts.warning} warnings · ${report.counts.tip} tips`}
          </p>
        </div>
        <button type="button" className="ed-checker-close" onClick={onClose} aria-label="Close Design Checker">
          <EditrimIcon name="close" size={14} />
        </button>
      </div>

      {design.pages.length > 1 && (
        <div className="ed-checker-scope" role="tablist" aria-label="Check scope">
          <button type="button" className={scope === 'page' ? 'is-active' : ''} onClick={() => setScope('page')}>
            This page
          </button>
          <button type="button" className={scope === 'all' ? 'is-active' : ''} onClick={() => setScope('all')}>
            All {design.pages.length} pages
          </button>
        </div>
      )}

      {fixable.length > 0 && (
        <GlassButton
          material="tinted"
          size="sm"
          className="ed-checker-fixall bg-[#2440F0] text-white"
          icon={<EditrimIcon name="spark" size={13} />}
          iconPosition="start"
          onClick={fixAll}
        >
          Fix all safe issues ({fixable.length})
        </GlassButton>
      )}

      <div className="ed-checker-list">
        {report.issues.length === 0 ? (
          <div className="ed-checker-empty">
            <span className="ed-checker-ok"><EditrimIcon name="check" size={18} /></span>
            <strong>Ready to publish</strong>
            <p>All checked text passes WCAG contrast, stays readable, and sits inside safe margins.</p>
          </div>
        ) : (
          report.issues.map(issue => (
            <div key={issue.id} className={`ed-checker-item is-${issue.severity}`}>
              <div className="ed-checker-item-top">
                <span className={`ed-checker-dot is-${issue.severity}`} />
                <strong>{issue.title}</strong>
                {scope === 'all' && <span className="ed-checker-page-tag">{issue.pageName}</span>}
              </div>
              <p>{issue.detail}</p>
              <div className="ed-checker-item-actions">
                {(issue.elementId || issue.elementIds?.length || issue.pageIndex !== activePage) && (
                  <button type="button" className="ed-checker-btn" onClick={() => locateIssue(issue)}>
                    Locate
                  </button>
                )}
                {issue.autoFix && (
                  <button type="button" className="ed-checker-btn is-primary" onClick={() => fixIssue(issue)}>
                    {issue.fixLabel ?? 'Fix'}
                  </button>
                )}
              </div>
            </div>
          ))
        )}
      </div>
    </GlassCard>
  );
}
