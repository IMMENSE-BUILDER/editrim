import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { MenuSurface, type MenuPoint } from '../components/ContextActions';
import { EditrimIcon, type EditrimIconName } from '../components/EditrimIcon';
import type { EditorStore } from './useEditor';
import type { El, Point } from '../lib/types';

export type CanvasMenuState = MenuPoint & {
  kind: 'element' | 'page';
  elementId?: string;
  pagePoint?: Point;
};

// Top-layer popovers escape the scrollable menu without breaking focus or
// outside-click handling. Small screens use inline expansion instead.
const supportsFlyout = () => window.innerWidth >= 820 && 'showPopover' in HTMLElement.prototype;

function Submenu({ children, label }: { children: ReactNode; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const floating = supportsFlyout();
  useLayoutEffect(() => {
    const node = ref.current!;
    if (!floating) return;
    const trigger = node.previousElementSibling!;
    const menu = node.closest('.cv-menu')!;
    const position = () => {
      const rect = trigger.getBoundingClientRect();
      const x = rect.right + node.offsetWidth + 8 <= window.innerWidth ? rect.right : rect.left - node.offsetWidth;
      node.style.left = Math.max(8, x) + 'px';
      node.style.top = Math.max(8, Math.min(rect.top - 6, window.innerHeight - node.offsetHeight - 8)) + 'px';
    };
    node.showPopover();
    position();
    menu.addEventListener('scroll', position);
    return () => {
      menu.removeEventListener('scroll', position);
      if (node.matches(':popover-open')) node.hidePopover();
    };
  }, [floating]);
  return <div ref={ref} className="cv-menu-sub" popover={floating ? 'manual' : undefined} role="menu" aria-label={label}>{children}</div>;
}

function Row({
  icon, label, shortcut, onClick, disabled, danger, submenu, active,
}: {
  icon: EditrimIconName;
  label: string;
  shortcut?: string;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
  submenu?: boolean;
  active?: boolean;
}) {
  return (
    <button
      className={`cv-menu-row ${active ? 'is-open' : ''} ${danger ? 'is-danger' : ''}`}
      onPointerEnter={e => {
        if (submenu && !disabled && !active && e.pointerType === 'mouse' && supportsFlyout()) onClick();
      }}
      onClick={e => {
        if (submenu && active && e.detail && supportsFlyout()) {
          e.currentTarget.nextElementSibling?.querySelector<HTMLButtonElement>('button:enabled')?.focus();
        } else onClick();
      }}
      disabled={disabled}
      type="button" role="menuitem" tabIndex={-1}
      onKeyDown={e => {
        if (e.key === 'ArrowRight' && submenu) {
          e.preventDefault();
          const button = e.currentTarget;
          if (!active) onClick();
          requestAnimationFrame(() => button.nextElementSibling?.querySelector<HTMLButtonElement>('button:enabled')?.focus());
        } else if (e.key === 'ArrowLeft') {
          const parent = e.currentTarget.closest('.cv-menu-sub')?.previousElementSibling;
          if (parent instanceof HTMLButtonElement) {
            e.preventDefault();
            parent.click();
            parent.focus();
          }
        }
      }}
      aria-haspopup={submenu ? 'menu' : undefined}
      aria-expanded={submenu ? active : undefined}
    >
      <span className="cv-menu-icon"><EditrimIcon name={icon} size={16} /></span>
      <span className="cv-menu-label">{label}</span>
      {shortcut && <span className="cv-menu-key">{shortcut}</span>}
      {submenu && <EditrimIcon name="chevronRight" size={14} className="cv-menu-chev" />}
    </button>
  );
}

export function CanvasContextMenu({
  menu,
  onClose,
  store,
  hasClipboard,
  styleLabel,
  onCopy,
  onPaste,
  onCopyStyle,
  onPasteStyle,
  onRename,
  onCreateComponent,
  onComment,
  onApplyColors,
  onDownloadSelection,
  onMagicWrite,
  onTranslate,
  onOpenBackground,
  onResize,
  onAddPage,
  onDuplicatePage,
  onFit,
  onConnect,
  onShowLayers,
  onShowTiming,
  onSetImageAsBg,
  onDetachBgImage,
  onTogglePageHidden,
  onCopyPageStyle,
  onPastePageStyle,
  hasPageStyle,
  onToggleGuides,
  onEditAsVideo,
}: {
  menu: CanvasMenuState;
  onClose: () => void;
  store: EditorStore;
  hasClipboard: boolean;
  styleLabel: string | null;
  onCopy: () => void;
  onPaste: (at?: Point) => void;
  onCopyStyle: (elementId?: string) => void;
  onPasteStyle: () => void;
  onRename: (el: El) => void;
  onCreateComponent: () => void;
  onComment: () => void;
  onApplyColors: () => void;
  onDownloadSelection: () => void;
  onMagicWrite: () => void;
  onTranslate: () => void;
  onOpenBackground: () => void;
  onResize: () => void;
  onAddPage: () => void;
  onDuplicatePage: () => void;
  onFit: () => void;
  onConnect: () => void;
  onShowLayers?: () => void;
  onShowTiming?: () => void;
  onSetImageAsBg?: () => void;
  onDetachBgImage?: () => void;
  onTogglePageHidden?: () => void;
  onCopyPageStyle?: () => void;
  onPastePageStyle?: () => void;
  hasPageStyle?: boolean;
  onToggleGuides?: () => void;
  onEditAsVideo?: () => void;
}) {
  const [sub, setSub] = useState<'layer' | 'align' | 'lock' | null>(null);

  const act = (fn: () => void) => () => {
    onClose();
    menu.target?.focus({ preventScroll: true });
    fn();
  };

  const selected = store.selected;
  const locked = selected.filter(e => e.locked);
  const allLocked = selected.length > 0 && locked.length === selected.length;
  const anyGrouped = selected.some(e => e.groupId);
  const textLayers = selected.filter(e => e.type === 'text');
  const canEdit = selected.some(e => !e.locked);

  return (
    <MenuSurface point={menu} label={menu.kind === 'element' ? 'Element menu' : 'Canvas menu'} onClose={onClose}>
        {menu.kind === 'page' ? (
          <>
            <Row icon="clipboard" label="Paste" shortcut="Ctrl+V" disabled={!hasClipboard} onClick={act(() => onPaste(menu.pagePoint))} />
            <Row icon="layers" label="Select all" shortcut="Ctrl+A" onClick={act(store.selectAll)} />
            {onCopyPageStyle && <Row icon="paintbrush" label="Copy page style" onClick={act(onCopyPageStyle)} />}
            {hasPageStyle && onPastePageStyle && <Row icon="paintbrush" label="Paste page style" onClick={act(onPastePageStyle)} />}
            <div className="cv-menu-sep" />
            <Row icon="page" label="Add page" onClick={act(onAddPage)} />
            <Row icon="duplicate" label="Duplicate page" onClick={act(onDuplicatePage)} />
            {onTogglePageHidden && (
              <Row icon={store.page.hidden ? 'eye' : 'eyeOff'} label={store.page.hidden ? 'Show page in present' : 'Hide page'} onClick={act(onTogglePageHidden)} />
            )}
            <Row icon="component" label="Resize canvas" onClick={act(onResize)} />
            <Row icon="paintBucket" label="Page background" onClick={act(onOpenBackground)} />
            {store.page.background.kind === 'image' && onDetachBgImage && (
              <Row icon="image" label="Detach image from background" onClick={act(onDetachBgImage)} />
            )}
            <Row icon="comment" label="Comment here" onClick={act(onComment)} />
            <div className="cv-menu-sep" />
            {onToggleGuides && <Row icon="sliders" label="Toggle guides" shortcut="Shift+;" onClick={act(onToggleGuides)} />}
            {onEditAsVideo && <Row icon="play" label="Show timeline" onClick={act(onEditAsVideo)} />}
            <Row icon="fit" label="Fit canvas" shortcut="Ctrl+Shift+1" onClick={act(onFit)} />
          </>
        ) : (
          <>
            {selected.length === 1 && (
              <Row icon="pencil" label="Rename layer" onClick={act(() => onRename(selected[0]))} disabled={allLocked} />
            )}
            <Row icon="copy" label="Copy" shortcut="Ctrl+C" onClick={act(onCopy)} />
            <Row icon="paintbrush" label="Copy style" shortcut="Ctrl+Alt+C" onClick={act(() => onCopyStyle(menu.elementId))} />
            {styleLabel && <Row icon="paintbrush" label={`Paste ${styleLabel}`} shortcut="Ctrl+Alt+V" onClick={act(onPasteStyle)} />}
            <Row icon="clipboard" label="Paste" shortcut="Ctrl+V" disabled={!hasClipboard} onClick={act(() => onPaste())} />
            <Row icon="duplicate" label="Duplicate" shortcut="Ctrl+D" onClick={act(store.duplicateSelected)} disabled={locked.length > 0} />
            <Row icon="trash" label="Delete" shortcut="Del" onClick={act(store.deleteSelected)} disabled={!canEdit} danger />

            <div className="cv-menu-sep" />

            <div className="cv-menu-subwrap">
              <Row
                icon="layers"
                label="Layer"
                submenu
                active={sub === 'layer'}
                onClick={() => setSub(sub === 'layer' ? null : 'layer')}
                disabled={!canEdit || locked.length > 0}
              />
              {sub === 'layer' && (
                <Submenu label="Layer">
                  <Row icon="layerFront" label="Bring to front" shortcut="Ctrl+Alt+]" onClick={act(() => store.reorder('front'))} />
                  <Row icon="chevronUp" label="Bring forward" shortcut="Ctrl+]" onClick={act(() => store.reorder('forward'))} />
                  <Row icon="chevronDown" label="Send backward" shortcut="Ctrl+[" onClick={act(() => store.reorder('backward'))} />
                  <Row icon="layerBack" label="Send to back" shortcut="Ctrl+Alt+[" onClick={act(() => store.reorder('back'))} />
                  {onShowLayers && (
                    <>
                      <div className="cv-menu-sep" />
                      <Row icon="layers" label="Show layers" shortcut="Alt+1" onClick={act(onShowLayers)} />
                    </>
                  )}
                </Submenu>
              )}
            </div>

            <div className="cv-menu-subwrap">
              <Row
                icon="alignCenter"
                label="Align to page"
                submenu
                active={sub === 'align'}
                onClick={() => setSub(sub === 'align' ? null : 'align')}
                disabled={!canEdit || locked.length > 0}
              />
              {sub === 'align' && (
                <Submenu label="Align to page">
                  <Row icon="alignLeft" label="Align left" onClick={act(() => store.align('left', 'page'))} />
                  <Row icon="alignCenter" label="Center horizontally" onClick={act(() => store.align('hcenter', 'page'))} />
                  <Row icon="alignRight" label="Align right" onClick={act(() => store.align('right', 'page'))} />
                  <Row icon="alignTop" label="Align top" onClick={act(() => store.align('top', 'page'))} />
                  <Row icon="alignMiddle" label="Center vertically" onClick={act(() => store.align('vcenter', 'page'))} />
                  <Row icon="alignBottom" label="Align bottom" onClick={act(() => store.align('bottom', 'page'))} />
                </Submenu>
              )}
            </div>

            <div className="cv-menu-sep" />

            {anyGrouped ? (
              <Row icon="ungroup" label="Ungroup" disabled={locked.length > 0} shortcut="Ctrl+Shift+G" onClick={act(store.ungroupSelected)} />
            ) : (
              <Row icon="group" label="Group" shortcut="Ctrl+G" onClick={act(store.groupSelected)} disabled={selected.length < 2 || locked.length > 0} />
            )}
            {selected.length === 2 && (
              <Row icon="arrowRight" label="Connect elements" onClick={act(onConnect)} />
            )}
            <Row icon={selected.some(el => !el.hidden) ? 'eyeOff' : 'eye'}
              label={selected.some(el => !el.hidden) ? 'Hide selection' : 'Show selection'} onClick={act(store.toggleHidden)} />
            <Row icon="component" label="Create component" shortcut="Ctrl+Alt+K" onClick={act(onCreateComponent)} />
            <Row icon="comment" label="Comment" shortcut="Ctrl+Alt+N" onClick={act(onComment)} />

            <div className="cv-menu-subwrap">
              <Row
                icon="lock"
                label="Lock"
                submenu
                active={sub === 'lock'}
                onClick={() => setSub(sub === 'lock' ? null : 'lock')}
              />
              {sub === 'lock' && (
                <Submenu label="Lock">
                  <Row icon="lock" label="Lock selection" onClick={act(() => store.setLocked(true))} disabled={allLocked} />
                  <Row icon="unlock" label="Unlock selection" onClick={act(() => store.setLocked(false))} disabled={locked.length === 0} />
                  <div className="cv-menu-sep" />
                  <Row icon="lock" label="Lock all on page" onClick={act(() => store.lockAllOnPage(true))} />
                  <Row icon="unlock" label="Unlock all on page" onClick={act(() => store.lockAllOnPage(false))} />
                </Submenu>
              )}
            </div>

            <div className="cv-menu-sep" />

            <Row icon="paintBucket" label="Apply colors to page" onClick={act(onApplyColors)} />
            {selected.length === 1 && selected[0].type === 'image' && onSetImageAsBg && (
              <Row icon="image" label="Replace page background" onClick={act(onSetImageAsBg)} />
            )}
            {onShowTiming && <Row icon="clock" label="Show element timing" onClick={act(onShowTiming)} />}
            <Row icon="download" label="Download selection" onClick={act(onDownloadSelection)} />

            <div className="cv-menu-sep" />

            <Row icon="magic" label="Magic Write" onClick={act(onMagicWrite)} />
            <Row
              icon="language"
              label="Translate text"
              disabled={!textLayers.some(e => !e.locked)}
              onClick={act(onTranslate)}
            />
          </>
        )}
    </MenuSurface>
  );
}
