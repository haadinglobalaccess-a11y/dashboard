// Older phone browsers (iOS < 15.4, Chrome < 92) lack Array/String .at(); add it before the app loads.
(function () {
  function at(n) { n = Math.trunc(n) || 0; if (n < 0) n += this.length; return n < 0 || n >= this.length ? undefined : this[n]; }
  [Array, String].forEach(function (C) { if (!C.prototype.at) Object.defineProperty(C.prototype, 'at', { value: at, writable: true, configurable: true }); });
})();
// Runs before paint to avoid a flash of the wrong theme.
(function () {
  var pref = 'system';
  try { pref = localStorage.getItem('opsdesk.theme') || 'system'; } catch (e) { /* storage unavailable */ }
  var dark = pref === 'dark' || (pref === 'system' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
})();
