'use strict';
// The options menu itself, and how Pure looks: its font and, in the app, its size. Both are remembered on this computer.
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

  // Each font has Latin and Cyrillic letters, except Saira, which takes its Cyrillic from Exo 2.
  const FONTS = { Saira: "Saira,'Exo 2','Arial Narrow',sans-serif", 'Exo 2': "'Exo 2',sans-serif", Manrope: 'Manrope,sans-serif', Rubik: 'Rubik,sans-serif', Jura: 'Jura,sans-serif', Comfortaa: 'Comfortaa,sans-serif', Unbounded: 'Unbounded,sans-serif', Literata: 'Literata,serif', 'JetBrains Mono': "'JetBrains Mono',monospace" };
  const font = $('font'), loaded = new Set(['Saira', 'Exo 2']);
  font.innerHTML = Object.keys(FONTS).map((name) => `<option>${name}</option>`).join('');
  const setFont = (name) => {
    if (!Object.hasOwn(FONTS, name)) name = 'Saira';
    if (!invoke && !loaded.has(name)) { // the app has the fonts in it, the web version gets one when it is chosen
      const link = document.createElement('link'); link.rel = 'stylesheet';
      link.href = `https://fonts.googleapis.com/css2?family=${name.replace(/ /g, '+')}:wght@400;500;600&display=swap`;
      document.head.append(link); loaded.add(name);
    }
    font.value = name;
    document.documentElement.style.setProperty('--font', FONTS[name]);
  };
  font.addEventListener('change', () => { setFont(font.value); keep('pure-font', font.value); });
  setFont(kept('pure-font') ?? 'Saira');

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
