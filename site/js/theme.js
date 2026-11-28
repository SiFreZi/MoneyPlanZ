// Runs before the app boots so the stored theme is painted without a flash of the wrong colors.
// The key is a paint cache only; the choice itself lives in app.prefs (see ctx.js, keep THEME_KEY in sync).
(() => {
  let stored = null;
  try { stored = localStorage.getItem('mpz-theme'); } catch { /* storage blocked */ }
  const media = window.matchMedia?.('(prefers-color-scheme: dark)');
  const auto = media ? media.matches : true;
  document.documentElement.dataset.theme = stored === 'light' || stored === 'dark' ? stored : auto ? 'dark' : 'light';
})();
