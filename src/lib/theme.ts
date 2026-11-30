export type Theme = 'light' | 'dark';

export const THEME_KEY = 'editrim_theme_v1';
export const THEME_EVENT = 'editrim:theme';

export function readTheme(): Theme {
  if (typeof document === 'undefined') return 'light';
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
}

export function storedTheme(): Theme | null {
  try {
    const value = localStorage.getItem(THEME_KEY);
    return value === 'dark' || value === 'light' ? value : null;
  } catch {
    return null;
  }
}

let transitionSeq = 0;
let activeCurtain: HTMLDivElement | null = null;
let activeAnim: Animation | null = null;
let pendingTheme: Theme | null = null;

function cleanupTransition(seq: number) {
  if (seq !== transitionSeq) return;
  try {
    activeAnim?.cancel();
  } catch {
    // ignore
  }
  activeAnim = null;
  pendingTheme = null;
  activeCurtain?.remove();
  activeCurtain = null;
  delete document.documentElement.dataset.themeTransition;
}

export function applyTheme(theme: Theme, options: { persist?: boolean; animate?: boolean } = {}) {
  const { persist = true, animate = true } = options;
  const root = document.documentElement;
  const current = pendingTheme ?? readTheme();
  const reduce = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const commit = () => {
    pendingTheme = null;
    root.dataset.theme = theme;
    root.style.colorScheme = theme;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#121116' : '#ECE9E0');
    if (persist) {
      try {
        localStorage.setItem(THEME_KEY, theme);
      } catch {
        // Private browsing can reject storage; the theme still applies for this page.
      }
    }
    window.dispatchEvent(new CustomEvent<Theme>(THEME_EVENT, { detail: theme }));
  };

  if (!animate || reduce || current === theme || typeof document === 'undefined') {
    if (readTheme() !== theme) commit();
    return;
  }

  const direction: 'to-dark' | 'to-light' = theme === 'dark' ? 'to-dark' : 'to-light';
  const seq = ++transitionSeq;
  pendingTheme = theme;

  // Cancel any in-flight curtain cleanly so rapid toggles never stall.
  try {
    activeAnim?.cancel();
  } catch {
    // ignore
  }
  activeAnim = null;
  activeCurtain?.remove();
  activeCurtain = null;

  const curtain = document.createElement('div');
  curtain.className = 'theme-curtain';
  curtain.dataset.dir = direction;
  curtain.setAttribute('aria-hidden', 'true');
  document.body.appendChild(curtain);
  activeCurtain = curtain;
  root.dataset.themeTransition = direction;

  if (typeof curtain.animate !== 'function') {
    commit();
    cleanupTransition(seq);
    return;
  }

  const fromY = direction === 'to-dark' ? '100%' : '-100%';
  const exitY = direction === 'to-dark' ? '-100%' : '100%';

  // Phase 1: Pure GPU translate3d sweep-in (0ms capture stall).
  const enterAnim = curtain.animate(
    [
      { transform: `translate3d(0, ${fromY}, 0)` },
      { transform: 'translate3d(0, 0%, 0)' },
    ],
    {
      duration: 185,
      easing: 'cubic-bezier(0.32, 0, 0.2, 1)',
      fill: 'forwards',
    },
  );
  activeAnim = enterAnim;

  enterAnim.finished
    .then(() => {
      if (seq !== transitionSeq) return;
      // Commit theme while 100% covered by the GPU curtain so repaint is invisible.
      commit();
      // Let the browser paint one frame of the committed theme behind the curtain.
      requestAnimationFrame(() => {
        if (seq !== transitionSeq) return;
        requestAnimationFrame(() => {
          if (seq !== transitionSeq) return;
          const exitAnim = curtain.animate(
            [
              { transform: 'translate3d(0, 0%, 0)' },
              { transform: `translate3d(0, ${exitY}, 0)` },
            ],
            {
              duration: 245,
              easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
              fill: 'forwards',
            },
          );
          activeAnim = exitAnim;
          exitAnim.finished
            .catch(() => {})
            .finally(() => cleanupTransition(seq));
        });
      });
    })
    .catch(() => {
      if (seq === transitionSeq) {
        commit();
        cleanupTransition(seq);
      }
    });
}

export function toggleTheme(): Theme {
  const current = pendingTheme ?? readTheme();
  const next: Theme = current === 'dark' ? 'light' : 'dark';
  applyTheme(next);
  return next;
}

export function subscribeTheme(handler: (theme: Theme) => void) {
  const listener = (event: Event) => handler((event as CustomEvent<Theme>).detail);
  window.addEventListener(THEME_EVENT, listener);
  return () => window.removeEventListener(THEME_EVENT, listener);
}
