/*
 * Light / dark switch, shared by every page. Light is the default; the choice is remembered on this device.
 * Loaded in the head, before anything paints, so a dark page never flashes white.
 */
(function () {
  var root = document.documentElement, KEY = 'fa-theme', st = document.createElement('style');
  st.textContent =
    '.navend{display:flex;align-items:baseline;gap:clamp(14px,2vw,28px);justify-self:end}' +
    // the underline hangs below the text, so it doesn't push the words out of line
    '.navend .navcta{margin-bottom:-3px}' +
    '.themebtn{border:0;background:none;margin:-14px 0;padding:14px 0;cursor:pointer;font:inherit;letter-spacing:inherit;text-transform:lowercase;color:var(--mute);transition:color .2s}' +
    '.themebtn:hover{color:var(--ink)}' +
    'html.dark{--paper:#0e0e0e;--ink:#f2f2f0;--night:#000;--mute:#8c8c88;--soft:#5a5a57;--line:#2b2b2b;--wash:#1a1a1a;color-scheme:dark}' +
    'html.dark :is(.introsub,.lead2,.cols p,.svc p,.lede p,.rows .d,.steps p,.contact p,.beliefs p,.p-copy .body p){color:#b4b4b0}' +
    'html.dark .foot p{color:var(--mute)}html.dark .foot .ftag,html.dark .foot .fname{color:var(--ink)}' +
    // the "what we do" band stays its own block: one step lighter than the page
    'html.dark #services{background:#1b1b1b}' +
    'html.dark #splash .mini,html.dark #splash .emblem,html.dark #splash .std{fill:#fff}' +
    // the page-change panel, light enough to be seen moving over a dark page
    'html.dark #wipe path{fill:#262626}html.dark.wiping body::after{background:#262626}' +
    'html.dark .ph{background:#1a1a1a}html.dark .ph b{color:#444}';
  document.head.appendChild(st);

  var dark = false;
  function read() { try { return localStorage.getItem(KEY) === 'dark'; } catch (e) { return dark; } }
  function apply(d) {
    dark = d; root.classList.toggle('dark', d);
    var m = document.querySelector('meta[name="theme-color"]'); if (m) m.content = d ? '#0e0e0e' : '#ffffff';
    var b = document.getElementById('themeBtn');
    if (b) { b.textContent = d ? 'light' : 'dark'; b.setAttribute('aria-label', 'switch to ' + (d ? 'light' : 'dark') + ' mode'); }
  }
  apply(read());
  document.addEventListener('DOMContentLoaded', function () {
    apply(dark);
    var b = document.getElementById('themeBtn');
    if (b) b.addEventListener('click', function () { apply(!dark); try { localStorage.setItem(KEY, dark ? 'dark' : 'light'); } catch (e) {} });
  });
  // back button or another tab: pick up the latest choice
  addEventListener('pageshow', function (e) { if (e.persisted) apply(read()); });
  addEventListener('storage', function (e) { if (e.key === KEY) apply(read()); });
})();
