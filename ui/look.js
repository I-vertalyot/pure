'use strict';
// The options menu itself, and how Pure looks: its style, its font and, in the app, its size. All are remembered on this computer.
{
  const $ = (id) => document.getElementById(id);
  const invoke = window.__TAURI__?.core.invoke;
  const button = $('options-button'), menu = $('menu');
  const kept = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
  const keep = (key, value) => { try { localStorage.setItem(key, value); } catch { /* it lasts until Pure is closed */ } };

  const open = (yes) => {
    menu.hidden = !yes; button.setAttribute('aria-expanded', yes);
    if (yes) document.dispatchEvent(new Event('menu-open'));
  };
  button.addEventListener('click', () => open(menu.hidden));
  document.addEventListener('pointerdown', (e) => { if (!menu.hidden && !e.target.closest('#options')) open(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !menu.hidden) { open(false); button.focus(); } });

  // Every style remembers its own font. The first one is the style's own.
  const STYLES = { grey: ['Saira', 'pure-font'], hills: ['Alegreya Sans', 'pure-font-hills', 'Forum,Georgia,serif'], sky: ['Alegreya Sans', 'pure-font-sky', "'Tenor Sans',Optima,sans-serif"] };
  const style = $('style'); let look = 'grey';

  // Each font has Latin and Cyrillic letters, except Saira, which takes its Cyrillic from Exo 2.
  const FONTS = { Saira: "Saira,'Exo 2','Arial Narrow',sans-serif", 'Exo 2': "'Exo 2',sans-serif", Manrope: 'Manrope,sans-serif', Rubik: 'Rubik,sans-serif', Jura: 'Jura,sans-serif', Comfortaa: 'Comfortaa,sans-serif', Unbounded: 'Unbounded,sans-serif', Literata: 'Literata,serif', 'JetBrains Mono': "'JetBrains Mono',monospace", 'Alegreya Sans': "'Alegreya Sans','Gill Sans',sans-serif" };
  const font = $('font'), loaded = new Set(['Saira', 'Exo 2']);
  font.innerHTML = Object.keys(FONTS).map((name) => `<option>${name}</option>`).join('');
  const setFont = (name) => {
    if (!Object.hasOwn(FONTS, name)) name = STYLES[look][0];
    if (!invoke && !loaded.has(name)) { // the app has the fonts in it, the web version gets one when it is chosen
      const link = document.createElement('link'); link.rel = 'stylesheet';
      link.href = `https://fonts.googleapis.com/css2?family=${name === 'Alegreya Sans' ? 'Forum&family=Tenor+Sans&family=Alegreya+Sans:wght@400;500;700' : name.replace(/ /g, '+') + ':wght@400;500;600'}&display=swap`;
      document.head.append(link); loaded.add(name);
    }
    font.value = name;
    const root = document.documentElement.style;
    root.setProperty('--font', FONTS[name]);
    root.setProperty('--title', name === STYLES[look][0] && STYLES[look][2] || FONTS[name]); // a painted style has a font for titles that goes with its own
  };
  font.addEventListener('change', () => { setFont(font.value); keep(STYLES[look][1], font.value); });
  const setStyle = (name) => {
    look = Object.hasOwn(STYLES, name) ? name : 'grey'; style.value = look;
    document.documentElement.className = look; // the style sheet of the same name
    setFont(kept(STYLES[look][1]) ?? STYLES[look][0]);
    document.dispatchEvent(new Event('style-change'));
  };
  style.addEventListener('change', () => { setStyle(style.value); keep('pure-style', look); });
  setStyle(kept('pure-style'));

  // A browser has its own zoom.
  if (invoke) {
    const SIZES = [60, 70, 80, 90, 100, 110, 125, 150, 175, 200];
    let size = SIZES.includes(+kept('pure-size')) ? +kept('pure-size') : 100;
    const setSize = (next) => {
      size = next; keep('pure-size', size);
      $('percent').textContent = size + '%';
      $('smaller').disabled = size === SIZES[0]; $('bigger').disabled = size === SIZES.at(-1);
      return invoke('set_zoom', { percent: size });
    };
    const step = (by) => setSize(SIZES[Math.min(SIZES.length - 1, Math.max(0, SIZES.indexOf(size) + by))]);
    $('size').hidden = false;
    $('smaller').addEventListener('click', () => step(-1));
    $('bigger').addEventListener('click', () => step(1));
    $('percent').addEventListener('click', () => setSize(100));
    document.addEventListener('keydown', (e) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
      const by = { '+': 1, '=': 1, '-': -1 }[e.key];
      if (by) { e.preventDefault(); step(by); } else if (e.key === '0' || e.code === 'Digit0' || e.code === 'Numpad0') { e.preventDefault(); setSize(100); }
    });
    setSize(size);
  }
  window.pure = { closeMenu: () => open(false) };
}
