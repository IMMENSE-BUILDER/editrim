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

type ViewTransitionLike = {
  ready: Promise<void>;
  finished: Promise<void>;
};

type ViewTransitionDocument = Document & {
  startViewTransition?: (updateCallback: () => void | Promise<void>) => ViewTransitionLike;
};

let transitionSeq = 0;

function runFallbackCurtain(direction: 'to-dark' | 'to-light') {
  if (typeof document === 'undefined') return;
  const existing = document.querySelector('.theme-sweep-fallback');
  existing?.remove();

  const curtain = document.createElement('div');
  curtain.className = 'theme-sweep-fallback';
  curtain.dataset.dir = direction;
  curtain.setAttribute('aria-hidden', 'true');
  document.body.appendChild(curtain);

  const cleanup = () => curtain.remove();
  curtain.addEventListener('animationend', cleanup, { once: true });
  window.setTimeout(cleanup, 760);
}

function animateThemeViewTransition(direction: 'to-dark' | 'to-light') {
  const root = document.documentElement;
  if (typeof root.animate !== 'function') return;

  if (direction === 'to-dark') {
    root.animate(
      { filter: ['brightness(1)', 'brightness(0.9)'] },
      {
        duration: 620,
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
        fill: 'both',
        pseudoElement: '::view-transition-old(root)',
      }
    );
    root.animate(
      {
        clipPath: [
          'inset(100% 0% 0% 0% round 28px 28px 0px 0px)',
          'inset(0% 0% 0% 0% round 0px 0px 0px 0px)',
        ],
      },
      {
        duration: 620,
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
        fill: 'both',
        pseudoElement: '::view-transition-new(root)',
      }
    );
  } else {
    root.animate(
      {
        clipPath: [
          'ellipse(110% 0% at 50% -4%)',
          'ellipse(135% 78% at 50% 0%)',
          'ellipse(160% 135% at 50% 0%)',
        ],
        filter: [
          'brightness(1.06) saturate(1.04)',
          'brightness(1.02) saturate(1.01)',
          'brightness(1) saturate(1)',
        ],
      },
      {
        duration: 680,
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
        fill: 'both',
        pseudoElement: '::view-transition-new(root)',
      }
    );
  }
}

export function applyTheme(theme: Theme, options: { persist?: boolean; animate?: boolean } = {}) {
  const { persist = true, animate = true } = options;
  const root = document.documentElement;
  const prev = readTheme();
  const reduce = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const commit = () => {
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

  if (!animate || reduce || prev === theme) {
    commit();
    return;
  }

  const direction: 'to-dark' | 'to-light' = theme === 'dark' ? 'to-dark' : 'to-light';
  const doc = document as ViewTransitionDocument;

  if (typeof doc.startViewTransition === 'function') {
    const seq = ++transitionSeq;
    root.classList.remove('theme-switching');
    root.dataset.themeTransition = direction;
    try {
      const transition = doc.startViewTransition(() => {
        commit();
      });
      transition.ready
        .then(() => {
          if (transitionSeq === seq) {
            animateThemeViewTransition(direction);
          }
        })
        .catch(() => {});
      transition.finished.catch(() => {}).finally(() => {
        if (transitionSeq === seq) {
          delete root.dataset.themeTransition;
        }
      });
    } catch {
      delete root.dataset.themeTransition;
      commit();
    }
    return;
  }

  root.classList.add('theme-switching');
  window.setTimeout(() => root.classList.remove('theme-switching'), 520);
  commit();
  runFallbackCurtain(direction);
}

export function toggleTheme(): Theme {
  const next: Theme = readTheme() === 'dark' ? 'light' : 'dark';
  applyTheme(next);
  return next;
}

export function subscribeTheme(handler: (theme: Theme) => void) {
  const listener = (event: Event) => handler((event as CustomEvent<Theme>).detail);
  window.addEventListener(THEME_EVENT, listener);
  return () => window.removeEventListener(THEME_EVENT, listener);
}
