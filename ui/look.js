'use strict';
// The options menu itself, and how Pure looks: its style, its fonts and, in the app, its size. All are remembered on this computer.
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

  // Every style remembers its own two fonts: one for titles and one for text. The first two are the style's own.
  const STYLES = { grey: ['Saira', 'Saira', ''], hills: ['Forum', 'Alegreya Sans', '-hills'], sky: ['Tenor Sans', 'Alegreya Sans', '-sky'] };
  const style = $('style'); let look = 'grey';

  // Each font has Latin and Cyrillic letters, except Saira, which takes its Cyrillic from Exo 2.
  const FONTS = { Saira: "Saira,'Exo 2','Arial Narrow',sans-serif", 'Exo 2': "'Exo 2',sans-serif", Manrope: 'Manrope,sans-serif', Rubik: 'Rubik,sans-serif', Jura: 'Jura,sans-serif', Comfortaa: 'Comfortaa,sans-serif', Unbounded: 'Unbounded,sans-serif', Literata: 'Literata,serif', Forum: 'Forum,Georgia,serif', 'Tenor Sans': "'Tenor Sans',Optima,sans-serif", 'Alegreya Sans': "'Alegreya Sans','Gill Sans',sans-serif" };
  // The fonts for titles, each with the text font that goes with it.
  const PAIRS = { Saira: 'Manrope', 'Exo 2': 'Rubik', Manrope: 'Literata', Rubik: 'Alegreya Sans', Jura: 'Exo 2', Comfortaa: 'Rubik', Unbounded: 'Manrope', Literata: 'Manrope', Forum: 'Alegreya Sans', 'Tenor Sans': 'Alegreya Sans' };
  const THIN = ['Forum', 'Tenor Sans']; // these have one weight only, and are for titles
  const title = $('title-font'), font = $('font'), loaded = new Set(['Saira', 'Exo 2']);
  const options = (names) => names.map((name) => `<option>${name}</option>`).join('');
  title.innerHTML = options(Object.keys(PAIRS)); font.innerHTML = options(Object.keys(FONTS).filter((name) => !THIN.includes(name)));
  const load = (name) => { // the app has the fonts in it, the web version gets one when it is chosen
    if (invoke || loaded.has(name)) return;
    const link = document.createElement('link'); link.rel = 'stylesheet';
    link.href = `https://fonts.googleapis.com/css2?family=${name.replace(/ /g, '+')}${THIN.includes(name) ? '' : name === 'Alegreya Sans' ? ':wght@400;500;700' : ':wght@400;500;600'}&display=swap`;
    document.head.append(link); loaded.add(name);
  };
  const setFonts = (big, small) => {
    load(big); load(small);
    if (![...title.options].some((o) => o.value === big)) title.add(new Option(big)); // chosen before titles had a font of their own
    title.value = big; font.value = small;
    const root = document.documentElement.style;
    root.setProperty('--title', FONTS[big]); root.setProperty('--title-weight', THIN.includes(big) ? 400 : 600);
    root.setProperty('--font', FONTS[small]);
  };
  const keepFonts = () => { document.dispatchEvent(new Event('style-change')); // the text may need other lines
    keep('pure-title' + STYLES[look][2], title.value); keep('pure-font' + STYLES[look][2], font.value); };
  title.addEventListener('change', () => { setFonts(title.value, PAIRS[title.value] ?? font.value); keepFonts(); });
  font.addEventListener('change', () => { setFonts(title.value, font.value); keepFonts(); });
  const known = (name, or) => Object.hasOwn(FONTS, name) ? name : or;
  const setStyle = (name) => {
    look = Object.hasOwn(STYLES, name) ? name : 'grey'; style.value = look;
    document.documentElement.className = look; // the style sheet of the same name
    const [big, small, end] = STYLES[look], text = known(kept('pure-font' + end), small);
    setFonts(known(kept('pure-title' + end), text === small ? big : text), text); // before there were two, one font was for everything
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
