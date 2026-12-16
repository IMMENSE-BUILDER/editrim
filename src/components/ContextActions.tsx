import {
  createContext, useContext, useLayoutEffect, useRef, useState,
  type KeyboardEvent, type MouseEvent, type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { useLocation } from 'react-router-dom';
import { EditrimIcon, type EditrimIconName } from './EditrimIcon';

export type MenuPoint = { x: number; y: number; target?: HTMLElement; keyboard?: boolean };
export type MenuAction = {
  label: string;
  icon: EditrimIconName;
  run: () => void;
  shortcut?: string;
  danger?: boolean;
  disabled?: boolean;
};
export type MenuItems = (MenuAction | null | false)[];
type Menu = MenuPoint & { label: string; items: MenuItems };
type TriggerEvent = MouseEvent<HTMLElement> | KeyboardEvent<HTMLElement>;

export function isTextControl(target: EventTarget) {
  return target instanceof Element && !!target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])');
}

// Only opt in on actual project objects. Nested targets (e.g. clips on a track)
// own their event, and browser text editing always takes precedence.
export function contextTrigger(show: (point: MenuPoint) => void) {
  function open(e: TriggerEvent) {
    if (e.defaultPrevented || isTextControl(e.target)) return;
    e.stopPropagation();
    e.preventDefault();
    const target = (e.target as Element).closest<HTMLElement>('button, a, [tabindex]') ?? e.currentTarget;
    if ('clientX' in e && (e.clientX || e.clientY)) {
      show({ x: e.clientX, y: e.clientY, target });
    } else {
      const rect = target.getBoundingClientRect();
      show({ x: rect.left + 12, y: rect.top + Math.min(rect.height, 36), target, keyboard: true });
    }
  }
  return {
    'aria-haspopup': 'menu' as const,
    onContextMenu: open,
    onKeyDown(e: KeyboardEvent<HTMLElement>) {
      if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) open(e);
    },
  };
}

const ShowMenu = createContext<(menu: Menu) => void>(() => {});

export function useContextActions() {
  const show = useContext(ShowMenu);
  return (label: string, build: (point: MenuPoint) => MenuItems) =>
    contextTrigger(point => show({ ...point, label, items: build(point) }));
}

export function ContextActionsProvider({ children }: { children: ReactNode }) {
  const [menu, setMenu] = useState<Menu | null>(null);
  const location = useLocation();
  useLayoutEffect(() => setMenu(null), [location]);
  return (
    <ShowMenu.Provider value={setMenu}>
      {children}
      {menu && (
        <MenuSurface point={menu} label={menu.label} onClose={() => setMenu(null)}>
          <div className="cv-menu-heading" title={menu.label}>{menu.label}</div>
          {menu.items.map((item, i) => {
            if (item === false) return null;
            if (!item) return <div key={i} className="cv-menu-sep" role="separator" />;
            return (
              <button
                type="button" role="menuitem" tabIndex={-1}
                className={item.danger ? 'cv-menu-row is-danger' : 'cv-menu-row'}
                key={item.label} disabled={item.disabled}
                onClick={() => {
                  setMenu(null);
                  menu.target?.focus({ preventScroll: true });
                  item.run();
                }}
              >
                <span className="cv-menu-icon"><EditrimIcon name={item.icon} size={16} /></span>
                <span className="cv-menu-label">{item.label}</span>
                {item.shortcut && <span className="cv-menu-key">{item.shortcut}</span>}
              </button>
            );
          })}
        </MenuSurface>
      )}
    </ShowMenu.Provider>
  );
}

// Shared by the action lists and the canvas' richer selection submenus.
export function MenuSurface({ point, label, children, onClose }: {
  point: MenuPoint; label: string; children: ReactNode; onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  useLayoutEffect(() => { close.current = onClose; });
  useLayoutEffect(() => {
    const menu = ref.current!;
    const position = () => {
      menu.style.left = Math.max(8, Math.min(point.x, window.innerWidth - menu.offsetWidth - 8)) + 'px';
      menu.style.top = Math.max(8, Math.min(point.y, window.innerHeight - menu.offsetHeight - 8)) + 'px';
    };
    position();
    const observer = new ResizeObserver(position);
    observer.observe(menu);
    menu.scrollTop = 0;
    (menu.querySelector<HTMLElement>('[role="menuitem"]:enabled') ?? menu).focus({ preventScroll: true });

    const outside = (e: Event) => {
      if (!menu.contains(e.target as Node)) close.current();
    };
    const dismiss = () => close.current();
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside, true);
    document.addEventListener('scroll', outside, true);
    window.addEventListener('blur', dismiss);
    window.addEventListener('resize', dismiss);
    return () => {
      observer.disconnect();
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside, true);
      document.removeEventListener('scroll', outside, true);
      window.removeEventListener('blur', dismiss);
      window.removeEventListener('resize', dismiss);
    };
  }, [point]);

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    e.stopPropagation(); // Never dispatch editor shortcuts while navigating a menu.
    if (e.key === 'Escape' || e.key === 'Tab') {
      if (e.key === 'Escape') e.preventDefault();
      onClose();
      point.target?.focus({ preventScroll: true });
      return;
    }
    const rows = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:enabled'));
    if (!rows.length) return;
    const i = rows.indexOf(document.activeElement as HTMLButtonElement);
    let next: number;
    switch (e.key) {
      case 'Home': next = 0; break;
      case 'End': next = rows.length - 1; break;
      case 'ArrowDown': next = (i + 1) % rows.length; break;
      case 'ArrowUp': next = (i + rows.length - 1) % rows.length; break;
      default: return;
    }
    e.preventDefault();
    rows[next].focus();
  };

  return createPortal(
    <div className="cv-menu" ref={ref} role="menu" tabIndex={-1} aria-label={label}
      onContextMenu={e => e.preventDefault()} onKeyDown={onKey} onPointerDown={e => e.stopPropagation()}>
      {children}
    </div>,
    document.fullscreenElement ?? document.body,
  );
}
