import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { GlassButton, GlassCard } from '@/components/liquid-glass';

import { Logo } from '../components/Brand';
import { PagePreview } from '../components/PagePreview';
import { decodeShare, isSnapshotShare } from '../lib/share';
import { saveDesign } from '../lib/storage';
import type { Design } from '../lib/types';
import { downloadBlob, safeFilename, uid } from '../lib/utils';
import { renderPageCanvas, canvasToBlob } from '../lib/render';
import { useToast } from '../components/Toast';
import { EditrimIcon } from '../components/EditrimIcon';

export default function SharedView() {
  const { hash } = useLocation();
  return <SharedPreview key={hash} hash={hash} />;
}

function SharedPreview({ hash }: { hash: string }) {
  const navigate = useNavigate();
  const { toast } = useToast();
  const design = useMemo(() => decodeShare(hash), [hash]);
  const [page, setPage] = useState(0);
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    document.title = design ? `${design.title} — Shared — Editrim` : 'Shared preview — Editrim';
  }, [design]);

  const snapshot = isSnapshotShare(hash);
  const aspect = design ? design.size.width / design.size.height : 1;
  const pages = design?.pages.length ?? 0;

  const importCopy = () => {
    if (!design || !snapshot) return;
    const copy: Design = {
      ...structuredClone(design),
      id: uid('d'),
      title: `${design.title} copy`,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      pages: design.pages.map(p => ({
        ...structuredClone(p),
        id: uid('p'),
        elements: p.elements.map(el => ({ ...structuredClone(el), id: uid(el.type) })),
      })),
    };
    try {
      saveDesign(copy);
      navigate(`/editor/${copy.id}`);
    } catch {
      toast('This design is too large for local storage. Ask for a smaller file.', 'error');
    }
  };

  const download = async () => {
    if (!design) return;
    setDownloading(true);
    try {
      const scale = Math.min(2, (snapshot ? 1280 : 4096) / Math.max(design.size.width, design.size.height));
      const canvas = await renderPageCanvas(design.pages[page], design.size, { scale, snapshot: true });
      const blob = await canvasToBlob(canvas, 'image/png');
      downloadBlob(blob, `${safeFilename(design.title)}.png`);
      toast('PNG downloaded');
    } catch {
      toast('Could not export this design', 'error');
    } finally {
      setDownloading(false);
    }
  };

  if (!design) {
    return (
      <div className="shared-shell">
        <header className="shared-top">
          <Link to="/"><Logo size={30} /></Link>
          <div className="shared-actions">
            <Link to="/templates" className="btn btn-secondary btn-sm">Browse templates</Link>
            <Link to="/editor/new" className="btn btn-cobalt btn-sm">Start designing</Link>
          </div>
        </header>
        <div className="shared-empty">
          <div className="shared-empty-art"><EditrimIcon name="share" size={24} /></div>
          <h1>This link is missing its design.</h1>
          <p>
            An Editrim share link carries the preview inside the URL. If it was shortened or edited,
            part of the design may have been lost. Ask the sender for a fresh link.
          </p>
          <Link to="/" className="btn btn-primary">Go to Editrim <EditrimIcon name="arrowRight" size={15} /></Link>
        </div>
      </div>
    );
  }

  return (
    <div className="shared-shell">
      <header className="shared-top">
        <div className="shared-top-left">
          <Link to="/" aria-label="Editrim home"><Logo size={30} wordmark={false} /></Link>
          <div className="shared-title">
            <strong>{design.title}</strong>
            <span>Shared design · read only</span>
          </div>
        </div>
        <div className="shared-actions">
          <GlassButton material="clear" size="sm" onClick={download} disabled={downloading} icon={<EditrimIcon name="download" size={14} />} iconPosition="start">
            {downloading ? 'Exporting…' : 'PNG'}
          </GlassButton>
          {snapshot && (
            <GlassButton material="clear" size="sm" onClick={importCopy} icon={<EditrimIcon name="pencil" size={14} />} iconPosition="start">
              Edit a copy
            </GlassButton>
          )}
          <GlassButton asChild material="tinted" size="sm" className="bg-[#2440F0] text-white" icon={<EditrimIcon name="arrowRight" size={14} />}>
            <Link to="/editor/new">Make your own</Link>
          </GlassButton>
        </div>
      </header>

      <div className="shared-body">
        <GlassCard blur={6} tint={0.68} className="shared-info rounded-[24px]">
          <span className="eyebrow"><span className="dot" /> Shared with Editrim</span>
          <h1>{design.title}</h1>
          <div className="shared-meta">
            <span>{design.size.width} × {design.size.height}</span>
            <span>{pages} {pages === 1 ? 'page' : 'pages'}</span>
            <span>No account needed</span>
          </div>
          <p>{snapshot
            ? 'Each page is a flat image. Edit a copy to add your own layers on top.'
            : 'This older link may include private project data. Ask the sender for a fresh preview before forwarding it.'}</p>
          <div className="shared-buttons">
            {snapshot && (
              <GlassButton material="tinted" size="md" className="bg-[#14130F] text-[#F4F1EA]" onClick={importCopy} icon={<EditrimIcon name="external" size={14} />}>
                Edit a copy
              </GlassButton>
            )}
            <GlassButton material="clear" size="md" onClick={() => setPage(p => (p + 1) % pages)}>
              Next page
            </GlassButton>
          </div>
          <div className="shared-facts">
            <span>You can</span>
            <ul>
              <li>View every page</li>
              <li>Download a PNG</li>
              {snapshot && <li>Add to a flattened copy</li>}
            </ul>
          </div>
        </GlassCard>

        <main className="shared-stage">
          <div className="shared-page-wrap" style={{ aspectRatio: aspect }}>
            <PagePreview
              key={page}
              page={design.pages[page]}
              size={design.size}
              interactiveLinks
              onNavigatePage={pid => {
                const idx = design.pages.findIndex(pp => pp.id === pid);
                if (idx >= 0) setPage(idx);
              }}
            />
          </div>
          {pages > 1 && (
            <div className="shared-pager">
              <button className="btn-icon" onClick={() => setPage(p => Math.max(0, p - 1))} disabled={page === 0}><EditrimIcon name="arrowLeft" size={16} /></button>
              <span>{page + 1} / {pages}</span>
              <button className="btn-icon" onClick={() => setPage(p => Math.min(pages - 1, p + 1))} disabled={page === pages - 1}><EditrimIcon name="arrowRight" size={16} /></button>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
