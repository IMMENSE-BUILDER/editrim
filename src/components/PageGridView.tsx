import { useContextActions, type MenuItems } from './ContextActions';
import { useState } from 'react';
import { GlassButton } from '@/components/liquid-glass';
import { EditrimIcon } from './EditrimIcon';
import { PagePreview } from './PagePreview';
import type { EditorStore } from '../editor/useEditor';

export function PageGridView({
  open,
  onClose,
  store,
  pageActions,
}: {
  open: boolean;
  onClose: () => void;
  store: EditorStore;
  pageActions: (i: number) => MenuItems;
}) {
  const actions = useContextActions();
  const [selection, setPicked] = useState<string[]>([]);
  if (!open) return null;

  const { design } = store;
  const pages = design.pages;
  const picked = selection.filter(id => pages.some(p => p.id === id));
  const allPicked = pages.length > 0 && picked.length === pages.length;

  const togglePick = (id: string) => {
    setPicked(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));
  };

  const deletePicked = () => {
    const keep = pages.filter(p => !picked.includes(p.id));
    if (keep.length === 0) return;
    store.restoreDesign({ ...design, pages: keep });
    setPicked([]);
  };

  const toggleHidePicked = () => {
    if (!picked.length) return;
    const anyVisible = pages.some(p => picked.includes(p.id) && !p.hidden);
    store.restoreDesign({
      ...design,
      pages: pages.map(p => (picked.includes(p.id) ? { ...p, hidden: anyVisible } : p)),
    });
  };

  return (
    <div className="ed-grid-overlay" role="dialog" aria-modal="true" aria-label="Grid view" onPointerDown={e => e.stopPropagation()}>
      <header className="ed-grid-head">
        <div className="ed-grid-title">
          <strong>Grid view</strong>
          <span>{pages.length} {pages.length === 1 ? 'page' : 'pages'}</span>
        </div>
        <div className="ed-grid-actions">
          <GlassButton
            material="clear"
            size="sm"
            pull={false}
            className="ed-grid-btn"
            onClick={() => setPicked(allPicked ? [] : pages.map(p => p.id))}
          >
            {allPicked ? 'Clear selection' : 'Select all'}
          </GlassButton>
          {picked.length > 0 && (
            <>
              <GlassButton material="clear" size="sm" pull={false} className="ed-grid-btn" icon={<EditrimIcon name="eyeOff" size={13} />} iconPosition="start" onClick={toggleHidePicked}>
                Hide / Show ({picked.length})
              </GlassButton>
              <GlassButton
                material="clear"
                size="sm"
                pull={false}
                className="ed-grid-btn is-danger text-red-600 dark:text-red-400"
                icon={<EditrimIcon name="trash" size={13} />}
                iconPosition="start"
                onClick={deletePicked}
                disabled={picked.length >= pages.length}
              >
                Delete ({picked.length})
              </GlassButton>
            </>
          )}
          <GlassButton material="tinted" size="sm" className="ed-grid-btn is-primary bg-[#2440F0] text-white" icon={<EditrimIcon name="plus" size={13} />} iconPosition="start" onClick={() => store.addPage(pages.length - 1)}>
            Add page
          </GlassButton>
          <GlassButton material="clear" size="sm" pull={false} className="ed-grid-close !px-2" onClick={onClose} aria-label="Close grid view">
            <EditrimIcon name="close" size={16} />
          </GlassButton>
        </div>
      </header>

      <div className="ed-grid-body">
        {pages.map((p, i) => {
          const isCurrent = i === store.activePage;
          const isPicked = picked.includes(p.id);
          return (
            <div key={p.id} {...actions(p.name, () => pageActions(i))} className={`ed-grid-card ${isCurrent ? 'is-active' : ''} ${p.hidden ? 'is-hidden' : ''} ${isPicked ? 'is-picked' : ''}`}>
              <div
                className="ed-grid-thumb" role="button" tabIndex={0} aria-label={`Open ${p.name}`}
                onKeyDown={e => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    e.stopPropagation();
                    store.setActivePage(i);
                    onClose();
                  }
                }}
                onClick={() => {
                  store.setActivePage(i);
                  onClose();
                }}
              >
                <PagePreview page={p} size={design.size} />
                {p.hidden && (
                  <span className="ed-grid-hidden-badge">
                    <EditrimIcon name="eyeOff" size={12} /> Hidden
                  </span>
                )}
              </div>
              <div className="ed-grid-meta">
                <label className="ed-grid-check">
                  <input type="checkbox" checked={isPicked} onChange={() => togglePick(p.id)} aria-label={`Select page ${i + 1}`} />
                  <span>{i + 1}. {p.name}</span>
                </label>
                <div className="ed-grid-card-btns">
                  <button type="button" onClick={() => store.movePage(i, i - 1)} disabled={i === 0} title="Move left">
                    <EditrimIcon name="chevronLeft" size={13} />
                  </button>
                  <button type="button" onClick={() => store.movePage(i, i + 1)} disabled={i === pages.length - 1} title="Move right">
                    <EditrimIcon name="chevronRight" size={13} />
                  </button>
                  <button type="button" onClick={() => store.togglePageHidden(i)} title={p.hidden ? 'Show in presentation' : 'Hide page'}>
                    <EditrimIcon name={p.hidden ? 'eye' : 'eyeOff'} size={13} />
                  </button>
                  <button type="button" onClick={() => store.duplicatePage(i)} title="Duplicate page">
                    <EditrimIcon name="duplicate" size={13} />
                  </button>
                  <button type="button" className="is-danger" onClick={() => store.deletePage(i)} disabled={pages.length <= 1} title="Delete page">
                    <EditrimIcon name="trash" size={13} />
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
