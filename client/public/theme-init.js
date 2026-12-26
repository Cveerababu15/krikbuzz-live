// Runs before the app bundle (blocking, in <head>) so the page is painted in
// the right theme. Keep in sync with src/features/theme/themeStorage.js.
(function () {
  var theme = 'light';
  try {
    var saved = window.localStorage.getItem('krikbuzz-theme');
    if (saved === 'light' || saved === 'dark') {
      theme = saved;
    } else if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
      theme = 'dark';
    }
  } catch (error) {
    // Storage can be blocked (private mode); fall back to light.
    console.log(error)
  }
  document.documentElement.setAttribute('data-theme', theme);
  document.documentElement.style.colorScheme = theme;
})();
