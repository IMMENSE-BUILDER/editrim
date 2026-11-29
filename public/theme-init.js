(() => {
  try {
    let stored = localStorage.getItem('editrim_theme_v1');
    if (stored !== 'dark' && stored !== 'light') {
      const legacy = localStorage.getItem('vellum_theme_v1');
      if (legacy === 'dark' || legacy === 'light') {
        stored = legacy;
        localStorage.setItem('editrim_theme_v1', legacy);
        localStorage.removeItem('vellum_theme_v1');
      }
    }
    const theme = stored === 'dark' || stored === 'light' ? stored : 'light';
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme === 'dark' ? '#121116' : '#ECE9E0');
  } catch {
    document.documentElement.dataset.theme = 'light';
  }
})();
