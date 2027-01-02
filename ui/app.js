'use strict';
{
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
const svg = (d, n = 18) => `<svg aria-hidden="true" width="${n}" height="${n}" viewBox="0 0 18 18"><path d="${d}"/></svg>`;
const PLUS = svg('M9 3v12M3 9h12'), TICK = svg('M3 9.5l4 4 8-9');
const CROSS = svg('M4.5 4.5l9 9M13.5 4.5l-9 9', 16), PIC = svg('M4 3h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM2.5 13l4-4 3 3 2-2 4 4', 16), CHAIN = svg('M7.5 10.5l3-3M8 5l1.5-1.5a3.2 3.2 0 0 1 4.5 4.5L12.5 9.5M10 13l-1.5 1.5A3.2 3.2 0 0 1 4 10l1.5-1.5', 16), COPY = svg('M8.5 6.5h5a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-5a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2zM11.5 3H5a2 2 0 0 0-2 2v6.5');
// How many cards a column shows before "Show more", and how long a card's text and note can be.
const SHOWN = 5, TITLE_MOST = 2000, NOTE_MOST = 10000, PICS_MOST = 12;
// A card's images field lists its images: {id, w, h}. The files are kept apart from the board, see store.js.
// Every row has its own columns, in board/<row id>: c<id> = a title and order = the ids shown. An item's stage is a column id, which never changes.
// A row without that document, from before rows had their own, uses its page's: board/columns for the first page, board/<page id> for another.
// An app row's note is stored in its status field.
// badge, line, text on the colour, button. A style can have its own, as in hills.css.
const PAINTS = { green: ['#27AE50', '#1A873B', '#FFF', '#1A873B'], red: ['#E5484D', '#CF3531', '#FFF', '#CF3531'], amber: ['#F7B23B', '#A06000', '#2A1B00', '#F7B23B'], blue: ['#4A6CF0', '#3557DB', '#FFF', '#3557DB'], violet: ['#9A5CE6', '#8145D1', '#FFF', '#8145D1'], teal: ['#1597A8', '#0B7C8A', '#FFF', '#0B7C8A'] };
const HUES = Object.keys(PAINTS);
const hue = (order) => HUES[(Math.max(1, Math.round(order) || 1) - 1) % HUES.length];
const paintOf = (a) => PAINTS[a.color] ? a.color : hue(a.order);
const nextOrder = () => apps.reduce((m, a) => Math.max(m, a.order || 0), 0) + 1;
const ink = (h) => ['c', 'l', 'on', 'b'].map((k, i) => `--${k}:var(--${h}-${k},${PAINTS[h][i]})`).join(';');
// Every page is a board of its own. The first page has the id main and may have no document yet, and rows with no page field are on it.
const MAIN = 'main', PAGES_MOST = 20;
// A page's background, kept in its color field, and the deep shade for the open page's button. No color means grey.
const PAGE_HUES = { grey: ['#E6E5E3', '#56575D'], green: ['#93CBA4', '#1A873B'], red: ['#EFA7A0', '#CF3531'], amber: ['#F5CB7C', '#A06000'], blue: ['#A3B9F0', '#3557DB'], violet: ['#C8ADED', '#8145D1'], teal: ['#86C8D0', '#0B7C8A'] };
const pageHue = (p) => Object.hasOwn(PAGE_HUES, p?.color) ? p.color : 'grey';
const NAMES = ['Idea', 'Doing', 'Done'], MOST = 12;
const board = $('#board'), toast = $('#toast');

let db = null, pictures = null, adding = 0, readOnly = false, start = false, pending = false, dragging = null, undo = null, toastTimer = 0, want = '';
let apps = [], items = []; // the open page's own, taken by derive() from what is stored
let page = MAIN, allApps = [], allItems = [], boards = {}, pageDocs = [];
const got = { apps: false, items: false, cols: false, pages: false };
// ui.edit is the one open form: {kind:'page'|'col'|'add'|'item'|'app'|'newApp', ...}. ui.draft keeps what is typed, by field id.
// ui.more has the columns that show all their cards, by row id and column id.
let ui = { open: null, edit: null, draft: {}, more: {} };
// The selected cards' ids, and the one of them that shows the buttons and that the arrow keys start from.
let sel = new Set(), cur = null;
// Only one selected card opens, and not while the mouse is held, so that the board doesn't jump.
const isFull = (id) => readOnly ? ui.open === id : sel.size === 1 && cur === id && !dragging;

const pages = () => (pageDocs.some((p) => p.id === MAIN) ? pageDocs : [{ id: MAIN, name: 'Page 1', order: 0 }, ...pageDocs]).filter((p) => !p.gone).sort(byOrder);
const pageOf = (a) => a.page || MAIN;
const colsKey = (p) => p === MAIN ? 'columns' : p;
function derive() {
  const list = pages();
  if (!list.some((p) => p.id === page)) page = list[0]?.id ?? MAIN;
  apps = allApps.filter((a) => pageOf(a) === page);
  const here = new Set(apps.map((a) => a.id));
  items = allItems.filter((k) => here.has(k.app));
}
// All of these take a row's id.
const colsOf = (a) => boards[a] || boards[colsKey(pageOf(allApps.find((x) => x.id === a) || { page }))] || {};
const colName = (a, i) => colsOf(a)['c' + i] || NAMES[i] || 'New column';
const kept = (a) => { const { order } = colsOf(a); return Array.isArray(order) && order.length ? order : NAMES.map((_, i) => i); };
// A column being added shows at the end, but is stored only once it has a name.
const colIds = (a) => ui.edit?.kind === 'col' && ui.edit.fresh && ui.edit.app === a && !kept(a).includes(ui.edit.col) ? kept(a).concat(ui.edit.col) : kept(a);
// The next column that is not folded.
const beside = (a, s, by) => { const ids = colIds(a); let c = ids.indexOf(s) + by; while (c in ids && isShut(a, ids[c])) c += by; return ids[c]; };
const byOrder = (a, b) => (a.order || 0) - (b.order || 0) || (a.id < b.id ? -1 : 1);
const stage = (k) => colIds(k.app).includes(k.stage) ? k.stage : colIds(k.app)[0];
const cell = (app, s) => allItems.filter((k) => k.app === app && stage(k) === s).sort(byOrder);
const isEdit = (kind, id) => ui.edit && ui.edit.kind === kind && ui.edit.id === id;
const val = (id, saved) => esc(ui.draft[id] ?? saved ?? '');
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

// Finds the web addresses in a text: with http(s) or www in front, or as short as cd.cz/tickets. Calls back with each piece of text and its address, if it is one.
const ENDS = 'com|org|net|io|app|dev|ai|edu|gov|info|tv|co|eu|cz|sk|ua|pl|de|at|ch|fr|es|nl|uk|us|ca';
const ADDRESS = new RegExp(`(^|[^\\w@./-])((?:https?://|www\\.)[^\\s<>"]+|(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\\.)+(?:[a-z]{2,12}/[^\\s<>"]*|(?:${ENDS})(?![\\w.-]*\\w)))`, 'gi');
function links(text, each) {
  let at = 0, out = '';
  for (const m of text.matchAll(ADDRESS)) {
    const from = m.index + m[1].length; let to = m[2].replace(/[.,;:!?'’”»…]+$/, '');
    while (/[)\]]$/.test(to) && !to.includes(to.endsWith(')') ? '(' : '[')) to = to.slice(0, -1).replace(/[.,;:!?]+$/, ''); // the bracket is the sentence's
    const url = /^https?:/i.test(to) ? to : 'https://' + to;
    if (!tryUrl(url)) continue;
    out += each(text.slice(at, from)) + each(to, url); at = from + to.length;
  }
  return out + each(text.slice(at));
}
const tryUrl = (url) => { try { return new URL(url); } catch { return null; } };
const hasLink = (text) => { let any = false; links(text || '', (_, url) => { any ||= !!url; return ''; }); return any; };
const linked = (text) => links(text || '', (t, url) => url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(t)}</a>` : esc(t));
// Behind the note that is being written, the same text with only its links underlined.
const under = (text) => links(text, (t, url) => url ? `<u>${esc(t)}</u>` : esc(t)) + '\n';

/* ---------- drawing ---------- */
function headHtml(a, i) {
  const key = a.id + '-' + i, id = esc(key), name = esc(colName(a.id, i));
  const shut = isShut(a.id, i), n = cell(a.id, i).length;
  const title = isEdit('col', key)
    ? `<form data-form="col"><input id="col-${id}" aria-label="Column title. Clear it to delete the column." placeholder="Column name" maxlength="60" enterkeyhint="done" value="${val('col-' + key, ui.edit.fresh ? '' : colName(a.id, i))}" autocomplete="off"></form>`
    : `<h4><button type="button" id="head-${id}" data-do="col" data-app="${esc(a.id)}" data-i="${i}" aria-expanded="${!shut}" aria-label="Column ${name}${shut ? ', ' + count(n, 'item') : ''}.${readOnly ? '' : ' Press Space to fold or unfold it, Enter to rename it.'}" title="${shut ? 'Unfold' : 'Fold'}${readOnly ? '' : '. Double-click to rename'}">${FOLD}<span>${name}</span>${shut ? `<b>${n}</b>` : ''}</button></h4>`;
  return `<div class="head${shut ? ' shut' : ''}" data-app="${esc(a.id)}" data-col="${i}" draggable="${!readOnly && !isEdit('col', key)}">${title}${readOnly || !kept(a.id).includes(i) || kept(a.id).length < 2 ? '' : `<button type="button" class="x" data-do="delCol" data-app="${esc(a.id)}" data-i="${i}" aria-label="Delete column ${name}" title="Delete column">${CROSS}</button>`}</div>`;
}
function huesHtml(p) {
  const now = ui.draft.pageColor ?? pageHue(p), image = pageImage(p);
  return `<div class="hues" role="group" aria-label="Page colour">${Object.entries(PAGE_HUES).map(([h, [c]]) => `<button type="button" id="hue-${h}" data-do="pageColor" data-hue="${h}" style="background:${c}" aria-label="${h}" title="${h[0].toUpperCase() + h.slice(1)}" aria-pressed="${h === now}"></button>`).join('')}${image ? `<div class="pic"><button type="button" id="page-pic" data-do="pagePic" aria-label="Change the background image" title="Change image">${picImg(image)}<span class="late">This image is not here yet.</span></button><button type="button" class="x" data-do="dropPagePic" aria-label="Remove the background image" title="Remove image">${CROSS}</button></div>` : pictures?.save ? `<button type="button" class="btn" id="page-pic" data-do="pagePic">${PIC}${adding ? 'Adding' : 'Add image'}</button>` : ''}</div>`;
}
// A page's background image is in its images field, like a card's, so that it is shared and backed up in the same way.
const pageImage = (p) => ui.draft.pageImage !== undefined ? ui.draft.pageImage : p && picsOf(p)[0];
const back = document.createElement('div'); back.id = 'back'; back.hidden = true; document.body.prepend(back);
let behind = ''; const tones = {};
// How bright the top of an image is, where the name Pure stands on it.
function toneOf(img) {
  const c = Object.assign(document.createElement('canvas'), { width: 16, height: 4 }), g = c.getContext('2d');
  g.fillStyle = '#FFF'; g.fillRect(0, 0, 16, 4); g.drawImage(img, 0, 0, img.naturalWidth, img.naturalHeight / 3, 0, 0, 16, 4);
  const d = g.getImageData(0, 0, 16, 4).data; let sum = 0;
  for (let i = 0; i < d.length; i += 4) sum += d[i] * .3 + d[i + 1] * .59 + d[i + 2] * .11;
  const light = sum / 64 / 255; return light < .47 ? 'dark' : light < .74 ? 'mid' : 'light';
}
function paintImage() {
  const id = pageImage(pages().find((p) => p.id === page))?.id ?? ''; if (id === behind) return;
  const set = (url) => { back.hidden = !url; back.style.backgroundImage = url ? `url("${url}")` : ''; if (url) document.body.dataset.pic = tones[id]; else delete document.body.dataset.pic; };
  behind = id; const src = id && pictures?.known(id);
  if (!id || (src && tones[id])) return set(src);
  set('');
  pictures?.url(id).then(async (url) => { const img = Object.assign(new Image(), { src: url }); await img.decode(); try { tones[id] = toneOf(img); } catch { tones[id] = 'mid'; } if (behind === id) set(url); }).catch(() => { if (behind === id) behind = ''; }); // not here yet: the next drawing tries again
}
// Colours the background. While a new page is being named, it shows the colour picked for it.
function paintPage() {
  const h = ui.draft.pageColor ?? pageHue(pages().find((p) => p.id === page)), b = document.body;
  if (h === 'grey') delete b.dataset.color; else b.dataset.color = h;
  b.style.setProperty('--page', PAGE_HUES[h][0]); b.style.setProperty('--deep', PAGE_HUES[h][1]);
  const box = $('.hues'); if (!box) return;
  const over = box.getBoundingClientRect().right - document.documentElement.clientWidth + 12;
  if (over > 0) box.style.left = -over + 'px';
}
function tabHtml(p, many) {
  const id = esc(p.id), on = p.id === page, form = isEdit('page', p.id), stored = !form || !ui.edit.fresh;
  const body = form
    ? `<form data-form="page"><input id="page-${id}" aria-label="Page name. Clear it to delete the page." placeholder="Page name" maxlength="24" enterkeyhint="done" value="${val('page-' + p.id, p.name)}" autocomplete="off">${huesHtml(p)}</form>`
    : `<button type="button" id="tab-${id}" data-do="page" data-id="${id}"${on ? ' aria-current="page"' : ''} title="${on && !readOnly ? 'Double-click to rename, or to pick a colour or image' : 'Open'}">${esc(p.name)}</button>`;
  const cross = readOnly || !many || !stored ? '' : `<button type="button" class="x" data-do="delPage" data-id="${id}" aria-label="Delete page ${esc(p.name)}" title="Delete page">${CROSS}</button>`;
  return `<div class="tab${on ? ' on' : ''}${cross ? '' : ' only'}">${body}${cross}</div>`;
}
function pagesHtml() {
  const list = pages(), fresh = ui.edit?.kind === 'page' && !list.some((p) => p.id === ui.edit.id);
  return list.concat(fresh ? { id: ui.edit.id, name: '' } : []).map((p) => tabHtml(p, list.length > 1)).join('')
    + (readOnly || fresh || list.length >= PAGES_MOST ? '' : `<button type="button" class="btn" id="new-page" data-do="newPage" aria-label="Add page" title="Add page">${PLUS}</button>`);
}
const picsOf = (k) => Array.isArray(k.images) ? k.images.filter((p) => p && typeof p.id === 'string') : [];
const picImg = (p) => { const src = pictures?.known(p.id); return `<img data-pic="${esc(p.id)}"${src ? ` src="${esc(src)}"` : ''} width="${+p.w || 4}" height="${+p.h || 3}" alt="Image" draggable="false">`; };
function picsHtml(k, list, form) {
  return list.length ? `<div class="pics">${list.map((p, i) => `<div class="pic"><button type="button" data-do="zoom" data-pic="${esc(p.id)}" aria-label="Open image ${i + 1}" title="Open large">${picImg(p)}<span class="late">This image is not here yet.</span></button>${form ? `<button type="button" class="x" data-do="dropPic" data-id="${esc(k.id)}" data-at="${i}" aria-label="Remove image ${i + 1}" title="Remove image">${CROSS}</button>` : ''}</div>`).join('')}</div>` : '';
}
// Loads the images that can be seen now.
function fill() {
  paintImage(); flow();
  document.querySelectorAll('.card.full img[data-pic]:not([src]),.card.open img[data-pic]:not([src]),.hues img[data-pic]:not([src])').forEach((img) => {
    pictures?.url(img.dataset.pic).then((url) => { img.src = url; img.closest('.pic').classList.remove('gone'); }, () => img.closest('.pic').classList.add('gone'));
  });
}
// No line may have only one or two characters. A short last word is tied to the one before it, and a word that is wider than its
// box gets places to break that leave three letters on each side. These marks are only on the screen, never in what is saved or copied.
const FLOW = '.card>[id] span,.more p,.head h4 span,.about h3 button,.about-note', MARKS = /[\u00AD\u200B\u2060]/g;
const pen = document.createElement('canvas').getContext('2d'); let widths = new Map(), flowed = new WeakMap(); const asked = new Set();
function widthOf(text, font) {
  const key = font + '|' + text; let w = widths.get(key);
  if (w === undefined) { if (widths.size > 5000) widths.clear(); pen.font = font; widths.set(key, w = pen.measureText(text).width); }
  return w;
}
const VOWEL = /[аеєиіїоуюяыэёaeiouyáéíóúůýěäöü]/i;
const cut = (word, at) => [0, ...at].map((from, i) => word.slice(from, at[i]));
const places = (word) => Array.from({ length: Math.max(0, word.length - 5) }, (_, i) => i + 3);
function breaks(word, most, font) { // after a vowel, if that is enough
  const parts = cut(word, places(word).filter((i) => VOWEL.test(word[i - 1]) && !VOWEL.test(word[i]) && word[i] !== word[i + 1] && !/[ьъй'’ʼ]/i.test(word[i])));
  return (parts.length > 1 && parts.every((p) => widthOf(p + '-', font) <= most) ? parts : cut(word, places(word))).join('\u00AD');
}
function tie(text, most, font) {
  const tied = text.replace(/ (?=\S{1,2}(?:\n|$))/g, '\u00A0').replace(/-(?=\S{1,2}(?:\s|$))/g, '-\u2060');
  const split = (w) => {
    const word = w.match(/^([^\p{L}]*)([\p{L}\p{M}'’ʼ]+(?:-[\p{L}\p{M}'’ʼ]+)*)([^\p{L}]*)$/u);
    if (word) return word[1] + word[2].split('-').map((p) => breaks(p, most, font)).join('-') + word[3];
    return /[\uD800-\uDFFF]/.test(w) ? w : cut(w, places(w)).join('\u200B'); // an address or a code: no hyphen, which would look like a part of it
  };
  return tied.replace(/(^|\s)(\S{1,2} )?([^ \n]{6,})/g, (all, lead, short, w) => widthOf(w, font) <= most ? all
    : lead + (short ? short.trim() + '\u00A0' : '') + w.split('\u00A0').map(split).join('\u00A0'));
}
function flow() {
  const jobs = [];
  document.querySelectorAll(FLOW).forEach((el) => {
    if (!/\S{6}|[ -]\S{1,2}(?:\n|$)/.test(el.textContent)) return;
    const c = getComputedStyle(el), most = (el.clientWidth - parseFloat(c.paddingLeft) - parseFloat(c.paddingRight)) * .92, font = `${c.fontWeight} ${c.fontSize} ${c.fontFamily}`;
    if (!asked.has(font)) { asked.add(font); document.fonts.load(font, 'Aя').then(reflow, () => {}); } // measured again when the font is there. The Mac does not always say so by itself.
    if (most > 0 && flowed.get(el) !== most + font) jobs.push([el, most, font]);
  });
  for (const [el, most, font] of jobs) {
    flowed.set(el, most + font);
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) { const t = walk.currentNode; t.saved ??= t.data; const next = tie(t.saved, most, font); if (next !== t.data) t.data = next; }
  }
}
// A word that only just fits gets its places too, because engines measure a little differently. They are used only when needed.
const reflow = () => { widths = new Map(); flowed = new WeakMap(); flow(); };
document.fonts.addEventListener('loadingdone', reflow);
document.addEventListener('copy', (e) => {
  const text = getSelection().toString(); if (e.target.closest?.('input,textarea') || !/[\u00A0\u00AD\u200B\u2060]/.test(text)) return;
  e.preventDefault(); e.clipboardData.setData('text/plain', text.replace(MARKS, '').replace(/\u00A0/g, ' '));
});
// A small sign on a closed card for a link and an image in its note.
function signs(k) {
  const link = hasLink(k.note), pics = picsOf(k).length;
  return link || pics ? `<i class="signs" role="img" aria-label="Has ${[link && 'a link', pics && (pics > 1 ? pics + ' images' : 'an image')].filter(Boolean).join(' and ')}">${link ? CHAIN : ''}${pics ? PIC : ''}</i>` : '';
}
function cardHtml(k, at) {
  const id = esc(k.id), cross = `<button type="button" class="x" data-do="delItem" data-id="${id}" aria-label="Delete" title="Delete">${CROSS}</button>`;
  const pics = isEdit('item', k.id) && ui.draft.images || picsOf(k), note = ui.draft['in-' + k.id] ?? k.note ?? '';
  if (isEdit('item', k.id)) return `<article class="card open" data-card="${id}"><form data-form="item">
<textarea class="title" id="it-${id}" rows="1" maxlength="${TITLE_MOST}" aria-label="Item text. Enter saves, Command and Enter starts a new line. Clear it to delete the item.">${val('it-' + k.id, k.title)}</textarea>
${ui.note || note || pics.length ? `<div class="notebox"><div class="under" aria-hidden="true">${under(note)}</div><textarea class="note" id="in-${id}" rows="1" maxlength="${NOTE_MOST}" aria-label="Note. Enter saves, Command and Enter starts a new line. You can paste an image here." placeholder="Write a note">${esc(note)}</textarea>${picsHtml(k, pics, true)}</div>${pictures?.save && pics.length < PICS_MOST ? `<button type="button" class="btn" id="pic-${id}" data-do="addPic" data-id="${id}">${PIC}${adding ? 'Adding' : 'Add image'}</button>` : ''}` : '<button type="button" class="btn" data-do="note">Add a note</button>'}</form>${cross}</article>`;
  const open = readOnly && ui.open === k.id; // cards show three lines, and the open or only selected one shows everything
  return `<article class="card${open ? ' open' : ''}${sel.has(k.id) ? ' sel' : ''}${cur === k.id ? ' cur' : ''}${isFull(k.id) ? ' full' : ''}" data-card="${id}" draggable="${!readOnly}"><button type="button" id="card-${id}" data-do="${readOnly ? 'open' : 'item'}" data-id="${id}"${readOnly ? ` aria-expanded="${open}"` : ''}><b>${at + 1}</b><span>${esc(k.title)}</span>${signs(k)}</button>${readOnly ? '' : `<div class="tools"><button type="button" class="copy" data-do="copy" aria-label="Copy the text" title="Copy the text">${COPY}</button>${cross}</div>`}${k.note || pics.length ? `<div class="more">${k.note ? `<p>${linked(k.note)}</p>` : ''}${picsHtml(k, pics)}</div>` : ''}</article>`;
}
function wellHtml(a, s) {
  const key = a.id + '-' + s, id = esc(key), all = cell(a.id, s), name = esc(colName(a.id, s)), over = all.length - SHOWN;
  // A column that is being typed in shows everything, so nothing jumps.
  const whole = ui.more[key] || isEdit('add', key) || all.slice(SHOWN).some((k) => isEdit('item', k.id));
  const more = over < 1 ? '' : `<button type="button" class="show" id="more-${id}" data-do="more" data-id="${id}" aria-expanded="${!!whole}">${whole ? 'Show less' : `Show more (${over})`}</button>`;
  const adder = readOnly ? '' : isEdit('add', key)
    ? `<form data-form="add"><textarea id="add-${id}" rows="1" aria-label="New item in ${name}. Enter adds it, Command and Enter starts a new line." placeholder="New item" maxlength="${TITLE_MOST}" enterkeyhint="done">${val('add-' + key)}</textarea></form>`
    : `<button type="button" class="plus" id="plus-${id}" data-do="add" data-id="${id}" aria-label="Add an item to ${name} in ${esc(a.name)}" title="Add an item">${PLUS}</button>`;
  return `<div class="well" data-app="${esc(a.id)}" data-stage="${s}">${(whole ? all : all.slice(0, SHOWN)).map(cardHtml).join('')}${more}${adder}</div>`;
}
function appForm(a) {
  const id = a ? a.id : 'new', first = !apps.length, now = ui.draft.color || (a ? paintOf(a) : hue(nextOrder()));
  return `<section class="app"${a ? ` data-row="${esc(a.id)}"` : ''} style="${ink(now)}"><form class="appform" data-form="app"><h3>${a ? 'Edit item' : first ? 'Add your first item' : 'New item'}</h3>
${first ? '<p>Each item gets its own row, with cards that move through the columns above.</p>' : ''}
<label>Name<input id="an-${esc(id)}" maxlength="60" value="${val('an-' + id, a && a.name)}" autocomplete="off"></label>
<label>Note<textarea id="as-${esc(id)}" rows="2" maxlength="500" placeholder="Add a note">${val('as-' + id, a && a.status)}</textarea></label>
<fieldset class="paints"><legend>Colour</legend>${HUES.map((h) => `<button type="button" id="paint-${h}" data-do="paint" data-hue="${h}" style="${ink(h)}" aria-label="${h}" title="${h[0].toUpperCase() + h.slice(1)}" aria-pressed="${h === now}">${h === now ? TICK : ''}</button>`).join('')}</fieldset>
<div class="row">${first ? '' : '<button type="button" class="btn" data-do="cancel">Cancel</button>'}<button class="btn main">${a ? 'Save' : 'Add item'}</button>${a ? `<button type="button" class="btn del" data-do="delApp" data-id="${esc(id)}">Delete row</button>` : ''}</div></form></section>`;
}
// A row can be folded into one line. That is kept with the row, in its folded field, so it is the same on every Mac. A row that something is being written in stays open.
const FOLD = svg('M5 7l4 4 4-4');
let folds = {}; // what someone who can only look has folded or opened
// A column folds to its title and the number of its items. The folded ones' ids are kept with the row's columns, in folded. A column that something is being written in stays open.
const isShut = (app, s) => { const key = app + '-' + s, e = ui.edit, { folded } = colsOf(app);
  return !!(folds[key] ?? (Array.isArray(folded) && folded.includes(s))) && !isEdit('add', key) && !(e?.kind === 'item' && cell(app, s).some((k) => k.id === e.id)); };
const inRow = (e, id) => e && (e.app === id || (e.kind === 'add' && e.id.slice(0, e.id.lastIndexOf('-')) === id) || (e.kind === 'item' && items.some((k) => k.id === e.id && k.app === id)));
const isFolded = (a) => (folds[a.id] ?? !!a.folded) && !inRow(ui.edit, a.id);
function appHtml(a) {
  if (isEdit('app', a.id)) return appForm(a);
  const folded = isFolded(a);
  const id = esc(a.id), name = esc(a.name), mine = allItems.filter((k) => k.app === a.id).length, ids = colIds(a.id), full = readOnly || ids.length >= MOST;
  const area = ` data-do="foldArea" data-id="${id}"`; // a click anywhere on a folded row, or beside an open one's name, folds or unfolds it
  const grip = readOnly ? '' : ' draggable="true"'; // a row is moved by its name, and a folded one by any part
  return `<section data-row="${id}"${folded ? grip : ''} class="app ${folded ? 'folded' : 'grid' + (full ? ' full' : '')}"${folded ? area : ''} style="${ink(paintOf(a))};--n:${ids.length}" aria-label="${name}"><div class="about"${folded ? '' : area}><div class="top"${folded ? '' : grip}><button type="button" class="fold" id="fold-${id}" data-do="fold" data-id="${id}" aria-expanded="${!folded}" aria-label="${folded ? 'Unfold' : 'Fold'} ${name}" title="${folded ? 'Unfold' : 'Fold'}">${FOLD}</button><h3>${readOnly ? name : `<button type="button" id="app-${id}" data-do="app" data-id="${id}" aria-label="${name}. Press Enter to edit it." title="${folded ? 'Unfold' : 'Fold'}. Double-click to edit, drag to move">${name}</button>`}</h3><span class="badge" role="img" aria-label="${mine} item${mine === 1 ? '' : 's'}">${mine}</span></div>
${a.status && !folded ? `<span class="about-note">${linked(a.status)}</span>` : ''}${readOnly ? '' : `<button type="button" class="x" data-do="delApp" data-id="${id}" aria-label="Delete row ${name}" title="Delete row">${CROSS}</button>`}</div>
${folded ? '' : ids.map((s, i) => `<div class="col" style="--i:${i}">${headHtml(a, s)}${isShut(a.id, s) ? '' : wellHtml(a, s)}</div>`).join('')}${full || folded ? '' : `<button type="button" class="new-col" id="new-col-${id}" data-do="newCol" data-app="${id}" aria-label="Add a column to ${name}" title="Add a column to this row">${PLUS}</button>`}</section>`;
}
const grow = (t) => { t.style.height = 'auto'; t.style.height = t.scrollHeight + 'px'; };
const inField = () => document.activeElement && document.activeElement.matches('#pages input,#board input,#board textarea');

// Every row is as wide as the window, or wider when its columns, at their narrowest, don't fit.
function fit() {
  const w = $('#wide'), pad = getComputedStyle(w); w.style.setProperty('--w', w.clientWidth - parseFloat(pad.paddingLeft) - parseFloat(pad.paddingRight) + 'px');
  board.querySelectorAll('.app.grid').forEach((a) => a.classList.toggle('many', a.offsetWidth > parseFloat(w.style.getPropertyValue('--w')) + 1));
  flow();
}
new ResizeObserver(fit).observe($('#wide'));
document.addEventListener('style-change', () => { if (start) draw(); });
addEventListener('resize', () => { document.querySelector('main').style.minHeight = ''; });
// Scrolls only as far as it takes to see something whole.
function reveal(el) {
  const box = (el.closest('.card') || el).getBoundingClientRect(), row = el.closest('.app.grid'), behavior = still.matches ? 'auto' : 'smooth';
  const by = (from, to, min, max) => from < min ? from - min : to > max ? Math.min(to - max, from - min) : 0;
  const top = by(box.top, box.bottom, 20, innerHeight - 20); if (Math.abs(top) > 1) scrollBy({ top, behavior });
  if (!row) return;
  const w = wide.getBoundingClientRect(), name = row.querySelector('.about'), beside = getComputedStyle(name).position === 'sticky' ? name.getBoundingClientRect().right : w.left;
  const left = by(box.left, box.right, beside + 14, w.right - 26); if (Math.abs(left) > 1) wide.scrollBy({ left, behavior });
}
let follow = 0; // until when the moved card is kept in view: one move can arrive as several changes
// Draws from the current state. Changes from elsewhere wait while someone is typing or dragging.
function draw(own, focus) {
  if (!start) return;
  if (dragging || (!own && inField())) { pending = true; return; }
  pending = false;
  const was = document.activeElement, caret = was && was.matches('input,textarea') ? [was.selectionStart, was.selectionEnd] : null;
  const aim = focus || want, keep = aim || was?.id;
  document.querySelector('main').style.minHeight = scrollY > 0 ? scrollY + document.documentElement.clientHeight + 'px' : ''; // a shorter board must not pull the page up
  $('#pages').innerHTML = pagesHtml();
  paintPage();
  const there = new Set(items.filter((k) => !apps.some((a) => a.id === k.app && isFolded(a)) && !isShut(k.app, stage(k))).map((k) => k.id)); // what is folded away can't stay selected
  if ([...sel].some((id) => !there.has(id))) { sel = new Set([...sel].filter((id) => there.has(id))); if (!sel.has(cur)) cur = [...sel].at(-1) ?? null; }
  const list = apps.slice().sort(byOrder), making = ui.edit && ui.edit.kind === 'newApp';
  board.innerHTML = list.map(appHtml).join('') + (!readOnly && (making || !list.length) ? appForm(null) : '') + (readOnly && !list.length ? '<p class="say">There is nothing on this page yet.</p>' : '');
  $('#new-app').hidden = readOnly || !list.length || !!making;
  fit(); fill();
  board.querySelectorAll('.well textarea').forEach(grow);
  const el = keep && document.getElementById(keep);
  want = el ? '' : aim;
  if (!el) return;
  el.focus({ preventScroll: true });
  if (aim || (cur && keep === 'card-' + cur && performance.now() < follow)) reveal(el);
  if (!el.matches('input,textarea')) return;
  if (aim) { if (el.matches('textarea')) el.setSelectionRange(el.value.length, el.value.length); else el.select(); } else if (caret && el.id === was.id) el.setSelectionRange(...caret);
}

/* ---------- saving ---------- */
const queue = {};
function write(path, act) { // one write at a time for each document
  const run = () => act(db.doc(path)), p = (queue[path] || Promise.resolve()).then(run, run);
  queue[path] = p.catch(() => {});
  return p.catch(() => say('That change was not saved. Check that your disk is not full, then try again.'));
}
const put = (path, data) => write(path, (d) => d.set(data));
const patch = (path, data) => write(path, (d) => d.update(data));
const drop = (path) => write(path, (d) => d.delete());
// The first change to a row's columns gives it a full copy of its own.
function saveCols(app, data) {
  const own = boards[app], next = { ...(own || copyCols(app)), ...data };
  boards = { ...boards, [app]: next };
  return own ? patch('board/' + app, data) : put('board/' + app, next);
}
const copyCols = (app) => ({ ...Object.fromEntries(kept(app).map((i) => ['c' + i, colName(app, i)])), order: kept(app).slice() });
const bare = ({ id, ...rest }) => rest;

function say(text, back) {
  clearTimeout(toastTimer); undo = back || null;
  toast.textContent = text;
  if (back) { const b = document.createElement('button'); b.type = 'button'; b.className = 'btn'; b.textContent = 'Undo'; b.style.cssText = 'color:#1E1F23;box-shadow:none'; b.dataset.do = 'undo'; toast.append(b); }
  toast.hidden = false;
  toastTimer = setTimeout(() => { toast.hidden = true; undo = null; }, 10000);
}
function close(focus) { ui.edit = null; ui.note = false; ui.draft = {}; draw(true, focus); }
// Asks before something bigger than a card is deleted.
let yes = null;
function ask(title, text, then, button = 'Delete') {
  yes = then; $('#ask-title').textContent = title; $('#ask-text').textContent = text; $('#ask-yes').textContent = button;
  $('#ask').returnValue = ''; if (!$('#ask').open) $('#ask').showModal();
  $('#ask-no').focus();
}
$('#ask').addEventListener('close', () => { const then = yes; yes = null; if ($('#ask').returnValue === 'yes' && then) then(); });
$('#ask').addEventListener('click', (e) => { if (e.target === $('#ask')) $('#ask').close(); });
const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
// Card text keeps its line breaks. Other runs of spaces become one.
const tidy = (t) => t.replace(/\r\n?/g, '\n').replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
// Saves what is typed in the open item, title or new-item box. An item whose text was cleared is deleted. A cleared column or page is deleted if you say so.
function commit(stay) {
  const e = ui.edit, d = ui.draft; if (!e || readOnly) return;
  if (e.kind === 'item') {
    const k = items.find((x) => x.id === e.id); if (!k) return;
    const title = tidy(d['it-' + k.id] ?? k.title), note = (d['in-' + k.id] ?? k.note ?? '').trim(), images = d.images ?? picsOf(k);
    if (!title) { if (!stay) remove(k); return; }
    if (title !== k.title || note !== (k.note || '') || d.images) patch('items/' + k.id, { title, note, ...(d.images && { images }) });
  } else if (e.kind === 'col') {
    const typed = d['col-' + e.id], name = (typed ?? '').trim();
    if (!allApps.some((a) => a.id === e.app)) return;
    if (name && !kept(e.app).includes(e.col)) saveCols(e.app, { ['c' + e.col]: name, order: kept(e.app).concat(e.col) });
    else if (name && name !== colName(e.app, e.col)) saveCols(e.app, { ['c' + e.col]: name });
    else if (!name && typed !== undefined && !stay && !e.fresh) askCol(e.app, e.col);
  } else if (e.kind === 'page') {
    const typed = d['page-' + e.id], name = (typed ?? '').trim(), own = pages().find((p) => p.id === e.id);
    if (name && !own) { addPage(e.id, name, d.pageColor); if (d.pageImage) savePage(e.id, { images: [d.pageImage] }); }
    else if (name && name !== own.name) savePage(e.id, { name });
    else if (!name && typed !== undefined && !stay && own && !e.fresh) askPage(e.id);
  } else if (e.kind === 'add' && !stay) addItem(e.id, tidy(d['add-' + e.id] ?? ''));
}
// The first page may have no document yet.
function savePage(id, data) {
  const own = pages().find((p) => p.id === id); if (!own) return;
  return pageDocs.some((p) => p.id === id) ? patch('pages/' + id, data) : put('pages/' + id, { name: own.name, order: own.order || 0, ...data });
}
function openPage(id) {
  page = id; derive(); ui.open = null; sel = new Set(); cur = null; wide.scrollLeft = 0;
  try { localStorage.setItem('pure-page', id); } catch { /* the first page opens next time */ }
}
function addPage(id, name, color = 'grey') {
  const first = { ...Object.fromEntries(NAMES.map((n, i) => ['c' + i, n])), order: NAMES.map((_, i) => i) }, order = pages().reduce((m, p) => Math.max(m, p.order || 0), 0) + 1;
  boards = { ...boards, [id]: first }; pageDocs = pageDocs.concat({ id, name, order, color });
  put('board/' + id, first); put('pages/' + id, { name, order, color });
  openPage(id);
}
function askPage(id) {
  const p = pages().find((x) => x.id === id); if (!p || pages().length < 2) return;
  const rows = allApps.filter((a) => pageOf(a) === id), n = allItems.filter((k) => rows.some((a) => a.id === k.app)).length;
  ask(`Delete page “${p.name}”?`, rows.length ? `${count(rows.length, 'row')} and ${count(n, 'item')} on it will be deleted too.` : 'It is empty.', () => { removePage(id); close('tab-' + page); });
}
function removePage(id) {
  const list = pages(), at = list.findIndex((p) => p.id === id); if (at < 0 || list.length < 2) return;
  const p = list[at], rows = allApps.filter((a) => pageOf(a) === id), ids = new Set(rows.map((a) => a.id)), cards = allItems.filter((k) => ids.has(k.app)), cols = [colsKey(id), ...ids].filter((key) => boards[key]).map((key) => [key, boards[key]]);
  const doc = { name: p.name, order: p.order || 0, ...(p.color && { color: p.color }), ...(picsOf(p).length && { images: picsOf(p) }) }, near = (list[at - 1] || list[at + 1]).id;
  cards.forEach((k) => drop('items/' + k.id)); rows.forEach((a) => drop('apps/' + a.id)); cols.forEach(([key]) => drop('board/' + key));
  if (id === MAIN) put('pages/' + id, { ...doc, gone: true }); else drop('pages/' + id);
  pageDocs = pageDocs.filter((x) => x.id !== id).concat(id === MAIN ? { id, ...doc, gone: true } : []);
  if (page === id) openPage(near);
  say(`${p.name} deleted` + (rows.length ? ' with everything on it' : ''), () => {
    cols.forEach(([key, saved]) => put('board/' + key, saved)); boards = { ...boards, ...Object.fromEntries(cols) };
    rows.forEach((a) => put('apps/' + a.id, bare(a))); cards.forEach((k) => put('items/' + k.id, bare(k)));
    put('pages/' + id, doc); pageDocs = pageDocs.filter((x) => x.id !== id).concat({ id, ...doc });
    commit(); openPage(id); close('tab-' + id);
  });
}
function askCol(app, id) {
  const ids = kept(app), at = ids.indexOf(id), to = ids[at - 1] ?? ids[at + 1]; if (at < 0 || to === undefined) return;
  const n = cell(app, id).length;
  ask(`Delete column “${colName(app, id)}”?`, n ? `${n === 1 ? 'Its item moves' : `Its ${n} items move`} to “${colName(app, to)}”.` : 'It is empty.', () => close(removeCol(app, id)));
}
// Removes a column of one row. Its items are kept: they go to the column beside it, whose title is focused next.
function removeCol(app, id) {
  const before = kept(app).slice(), at = before.indexOf(id), to = before[at - 1] ?? before[at + 1];
  if (at < 0 || to === undefined) return;
  const moved = cell(app, id), name = colName(app, id), toName = colName(app, to), last = cell(app, to).at(-1)?.order ?? 0;
  moved.forEach((k, i) => patch('items/' + k.id, { stage: to, order: last + 1 + i }));
  saveCols(app, { order: before.filter((x) => x !== id) });
  say(`${name} deleted` + (moved.length ? `. ${count(moved.length, 'item')} moved to ${toName}.` : ''), () => {
    if (!allApps.some((a) => a.id === app)) return;
    saveCols(app, { order: before }); moved.forEach((k) => allItems.some((x) => x.id === k.id) && patch('items/' + k.id, { stage: k.stage, order: k.order }));
  });
  return 'head-' + app + '-' + to;
}
function moveCol(app, id, to) {
  const ids = kept(app).slice(), at = ids.indexOf(id);
  if (at < 0 || to < 0 || to >= ids.length || to === at) return;
  ids.splice(to, 0, ids.splice(at, 1)[0]); saveCols(app, { order: ids });
}
// Puts a row at a place on its page, counted from 0 without the row itself. A row without a colour has one by its order, so that is kept first.
function moveRow(id, to) {
  const list = rowsInOrder(), at = list.findIndex((a) => a.id === id); if (at < 0 || to < 0 || to >= list.length || to === at) return;
  const a = list.splice(at, 1)[0], save = (x, order) => patch('apps/' + x.id, { order, color: paintOf(x) });
  const before = list[to - 1]?.order ?? (list[to]?.order ?? 1) - 2, after = list[to]?.order ?? before + 2, order = (before + after) / 2;
  if (order > before && order < after) return save(a, order);
  list.splice(to, 0, a); list.forEach((x, i) => save(x, i + 1)); // no room between them: number the rows again
}
function askApp(id) {
  const a = apps.find((x) => x.id === id); if (!a) return;
  const n = allItems.filter((k) => k.app === id).length;
  ask(`Delete row “${a.name}”?`, n ? `${n === 1 ? 'Its item' : `Its ${n} items`} will be deleted too.` : 'It has no items.', () => removeApp(id));
}
function removeApp(id) {
  const a = allApps.find((x) => x.id === id); if (!a) return;
  const mine = allItems.filter((k) => k.app === id), cols = boards[id];
  mine.forEach((k) => drop('items/' + k.id)); if (cols) drop('board/' + id); drop('apps/' + id); close();
  say(`${a.name} deleted` + (mine.length ? ` with ${count(mine.length, 'item')}` : ''), () => {
    if (cols) { put('board/' + id, cols); boards = { ...boards, [id]: cols }; }
    put('apps/' + id, bare(a)); mine.forEach((k) => put('items/' + k.id, bare(k)));
  });
}
function remove(...ks) {
  ks.forEach((k) => drop('items/' + k.id)); select([]);
  say(ks.length > 1 ? `${ks.length} items deleted` : 'Item deleted', () => ks.forEach((k) => put('items/' + k.id, bare(k))));
}
function addItem(key, title) {
  const cut = key.lastIndexOf('-'), app = key.slice(0, cut), s = +key.slice(cut + 1);
  if (!title || !apps.some((a) => a.id === app) || !colIds(app).includes(s)) return false;
  const there = cell(app, s);
  if (there.length >= SHOWN) ui.more[key] = true; // so that the new one is seen
  put('items/' + newId(), { app, stage: s, title, note: '', order: (there.at(-1)?.order ?? 0) + 1 });
  return true;
}
function edit(e, field) { commit(); ui.note = false; ui.edit = e; ui.draft = {}; draw(true, field); }
// Puts cards at a place in a column, counted from 0 without the selected ones, or at its end.
function move(ks, app, s, to) {
  const ids = new Set(ks.map((k) => k.id)), there = cell(app, s).filter((x) => !ids.has(x.id) && !sel.has(x.id)), at = Math.min(to ?? there.length, there.length);
  const before = there[at - 1]?.order ?? (there[at]?.order ?? 1) - ks.length - 1, after = there[at]?.order ?? before + ks.length + 1, gap = (after - before) / (ks.length + 1);
  const orders = ks.map((_, i) => before + gap * (i + 1));
  if (at + ks.length > SHOWN) ui.more[app + '-' + s] = true;
  if ([before, ...orders, after].every((x, i, all) => !i || x > all[i - 1])) return ks.forEach((k, i) => patch('items/' + k.id, { app, stage: s, order: orders[i] }));
  there.splice(at, 0, ...ks); // no room between them: number the column again
  there.forEach((x, i) => patch('items/' + x.id, ids.has(x.id) ? { app, stage: s, order: i + 1 } : { order: i + 1 }));
}
const cardEl = (id) => document.getElementById('card-' + id);
const rowsInOrder = () => apps.slice().sort(byOrder);
// The selected cards, in the order the board shows them.
const chosen = () => rowsInOrder().flatMap((a) => colIds(a.id).flatMap((s) => cell(a.id, s))).filter((k) => sel.has(k.id));
function select(ids, active = ids.at(-1) ?? null) {
  sel = new Set(ids); cur = active;
  follow = 0;
  board.querySelectorAll('.card').forEach((c) => { c.classList.toggle('sel', sel.has(c.dataset.card)); c.classList.toggle('cur', c.dataset.card === cur); c.classList.toggle('full', isFull(c.dataset.card)); });
  fill();
}
// Selects one card with the keyboard. A card that is hidden under "Show more" is shown first.
function goTo(k) {
  const key = k.app + '-' + stage(k);
  if (!cardEl(k.id)) { ui.more[key] = true; draw(true); }
  select([k.id]); const el = cardEl(k.id); if (el) { el.focus({ preventScroll: true }); reveal(el); }
}
// The arrow keys go from card to card and to every plus: down a column to its plus and on to the next row, sideways to the next column,
// and at a row's end to the plus that adds a column. Below the last row is the plus that adds a row. What is folded is passed over.
const ADDERS = '.plus,.new-col,#new-app';
function stopsOf(a) {
  if (isFolded(a) || isEdit('app', a.id)) return [];
  const cols = colIds(a.id).map((s, c) => ({ c, cards: cell(a.id, s), plus: 'plus-' + a.id + '-' + s, shut: isShut(a.id, s) })).filter((x) => !x.shut);
  return document.getElementById('new-col-' + a.id) ? cols.concat({ c: 99, cards: [], plus: 'new-col-' + a.id }) : cols;
}
function walk(key) {
  const toPlus = (id) => { const el = document.getElementById(id); if (!el || el.hidden) return; select([]); el.focus({ preventScroll: true }); reveal(el); };
  const seen = (col) => col.cards.filter((x) => cardEl(x.id)), rows = rowsInOrder().map((a) => ({ id: a.id, cols: stopsOf(a) })).filter((r) => r.cols.length);
  const on = document.activeElement?.matches(ADDERS) ? document.activeElement.id : null, k = !on && items.find((x) => x.id === cur);
  const top = (col) => seen(col).length ? goTo(seen(col)[0]) : toPlus(col.plus);
  if (!on && !k) { const all = rows.flatMap((r) => r.cols), first = all.find((c) => seen(c).length) || all[0]; return first ? top(first) : toPlus('new-app'); }
  if (on === 'new-app') { if (key === 'ArrowUp' && rows.length) toPlus(rows.at(-1).cols[0].plus); return; }
  const r = rows.findIndex((x) => x.cols.some((c) => on ? c.plus === on : x.id === k.app)); if (r < 0) return;
  const { cols } = rows[r], i = cols.findIndex((c) => on ? c.plus === on : c.cards.some((x) => x.id === k.id)), col = cols[i]; if (!col) return;
  const at = on ? col.cards.length : col.cards.findIndex((x) => x.id === k.id);
  if (key === 'ArrowLeft' || key === 'ArrowRight') {
    const next = cols[i + (key === 'ArrowLeft' ? -1 : 1)]; if (!next) return;
    const cards = seen(next); return on || !cards.length ? toPlus(next.plus) : goTo(cards[Math.min(at, cards.length - 1)]);
  }
  if (key === 'ArrowUp' && at > 0) return goTo(on ? seen(col).at(-1) : col.cards[at - 1]);
  if (key === 'ArrowDown' && !on) return col.cards[at + 1] ? goTo(col.cards[at + 1]) : toPlus(col.plus);
  const row = rows[r + (key === 'ArrowUp' ? -1 : 1)]; if (!row) return key === 'ArrowDown' ? toPlus('new-app') : undefined;
  const near = row.cols.slice().sort((x, y) => Math.abs(x.c - col.c) - Math.abs(y.c - col.c))[0];
  return key === 'ArrowUp' ? toPlus(near.plus) : top(near);
}
// fn and an arrow key move the selected cards. A Mac sends these as Page Up, Page Down, Home and End.
const MOVES = { PageUp: 'up', PageDown: 'down', Home: 'left', End: 'right' };
let place = null; // where the cards were before they went sideways, so that a short column on the way doesn't change it
function step(way) {
  const ks = chosen(); if (!ks.length) return;
  const who = [...sel].join();
  const cells = new Map(); ks.forEach((k) => { const key = k.app + '-' + stage(k); cells.set(key, (cells.get(key) || []).concat(k)); });
  if (way === 'left' || way === 'right') {
    const by = way === 'left' ? -1 : 1, groups = [...cells.values()].map((g) => ({ g, to: beside(g[0].app, stage(g[0]), by), at: cell(g[0].app, stage(g[0])).indexOf(g[0]) }));
    if (place?.who !== who) place = { who, at: new Map(ks.map((k) => [k.id, groups.find(({ g }) => g.includes(k)).at])) };
    groups.forEach(({ g, to }) => { if (to !== undefined) move(g, g[0].app, to, place.at.get(g[0].id)); });
  } else { place = null; cells.forEach((g, key) => {
    const list = cell(g[0].app, stage(g[0])), next = way === 'up' ? list.slice() : list.slice().reverse();
    for (let i = 1; i < next.length; i++) if (sel.has(next[i].id) && !sel.has(next[i - 1].id)) [next[i - 1], next[i]] = [next[i], next[i - 1]];
    if (way === 'down') next.reverse();
    if (next.some((k, i) => i >= SHOWN && sel.has(k.id))) ui.more[key] = true;
    const orders = list.map((k) => k.order), fine = orders.every((x, i) => !i || x > orders[i - 1]);
    next.forEach((k, i) => { const order = fine ? orders[i] : i + 1; if (order !== k.order) patch('items/' + k.id, { order }); });
  }); }
  want = 'card-' + cur; follow = performance.now() + 500;
}
// The text of the selected cards, each with its number in front and its note under it.
function copySelected() {
  const text = chosen().map((k) => `${cell(k.app, stage(k)).indexOf(k) + 1}. ${k.title}` + (k.note ? '\n' + k.note : '')).join('\n'); if (!text) return;
  const was = document.activeElement, t = document.createElement('textarea');
  t.value = text; t.style.cssText = 'position:fixed;top:0;left:-999px'; document.body.append(t); t.focus({ preventScroll: true }); t.select();
  const done = document.execCommand('copy');
  t.remove(); was?.focus?.({ preventScroll: true });
  const show = () => { const b = board.querySelector('.card.cur .copy'); if (!b) return; b.innerHTML = TICK; b.setAttribute('aria-label', 'Copied'); setTimeout(() => { b.innerHTML = COPY; b.setAttribute('aria-label', 'Copy the text'); }, 1300); };
  if (done) return show();
  Promise.resolve(navigator.clipboard?.writeText(text) ?? Promise.reject()).then(show, () => say('That could not be copied.'));
}

/* ---------- images ---------- */
// A photo is made smaller, to at most 2000 px, unless its file is small already. A background can be a little larger.
async function shrink(file, most = 2000) {
  const url = URL.createObjectURL(file), img = new Image();
  try {
    await new Promise((done, fail) => { img.onload = done; img.onerror = fail; img.src = url; });
    const { naturalWidth: w, naturalHeight: h } = img; if (!w || !h) throw new Error('empty');
    if (/^image\/(png|jpeg|webp)$/.test(file.type) && file.size < 1.5e6 || file.type === 'image/gif' && file.size < 1e7) return { file, w, h };
    const by = Math.min(1, most / Math.max(w, h)), c = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(w * by)), height: Math.max(1, Math.round(h * by)) }), g = c.getContext('2d');
    g.fillStyle = '#FFF'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
    const small = await new Promise((done) => c.toBlob(done, 'image/jpeg', .88)); if (!small) throw new Error('empty');
    return { file: small, w: c.width, h: c.height };
  } finally { URL.revokeObjectURL(url); }
}
const redraw = (id) => draw(true, document.activeElement?.matches('.card.open textarea') ? undefined : 'in-' + id);
async function addImages(id, files) {
  const list = [...files]; if (!list.length || !pictures?.save) return;
  const now = () => { const k = items.find((x) => x.id === id) || allItems.find((x) => x.id === id); return k && { k, pics: isEdit('item', id) && ui.draft.images || picsOf(k) }; };
  let bad = 0, full = false;
  adding += 1; if (isEdit('item', id)) redraw(id);
  for (const one of list) {
    if ((now()?.pics.length ?? PICS_MOST) >= PICS_MOST) { full = true; break; }
    try {
      const { file, w, h } = await shrink(one), pic = { id: await pictures.save(file), w, h }, at = now(); if (!at) break;
      const images = at.pics.concat(pic); if (isEdit('item', id)) { ui.draft.images = images; ui.note = true; } else await patch('items/' + id, { images });
    } catch { bad += 1; }
  }
  adding -= 1; if (isEdit('item', id)) redraw(id);
  if (bad) say(bad > 1 ? `${bad} images could not be added.` : 'That image could not be added. Try a JPEG or PNG.'); else if (full) say(`A note can have ${PICS_MOST} images.`);
}
const pick = $('#pick'), show = $('#show');
async function addPageImage(id, one) {
  if (!one || !pictures?.save) return;
  adding += 1; draw(true); let pic = null;
  try { const { file, w, h } = await shrink(one, 2880); pic = { id: await pictures.save(file), w, h }; } catch { say('That image could not be added. Try a JPEG or PNG.'); }
  adding -= 1;
  if (pic) { savePage(id, { images: [pic] }); if (isEdit('page', id)) ui.draft.pageImage = pic; }
  draw(true);
}
pick.addEventListener('change', () => { if (pick.dataset.page) addPageImage(pick.dataset.page, pick.files[0]); else addImages(pick.dataset.id, [...pick.files]); pick.value = ''; });
show.addEventListener('click', () => show.close());
show.addEventListener('close', () => { show.querySelector('img')?.remove(); });
document.addEventListener('paste', (e) => {
  const c = e.target.closest?.('.card.open'), files = [...e.clipboardData?.files || []].filter((f) => f.type.startsWith('image/')); if (!c || readOnly || !files.length) return;
  const text = e.clipboardData.getData('text/plain').trim(); if (text && !files.some((f) => text.includes(f.name))) return; // copied text that also has a picture of itself
  e.preventDefault(); addImages(c.dataset.card, files);
});
// Files can be dropped on a card. Anywhere else, nothing happens: the window must not open them.
const hasFiles = (e) => !dragging && [...e.dataTransfer?.types || []].includes('Files');
const clearDrop = () => document.querySelectorAll('.card.into').forEach((c) => c.classList.remove('into'));
document.addEventListener('dragover', (e) => {
  if (!hasFiles(e)) return; e.preventDefault(); clearDrop();
  const c = !readOnly && pictures?.save && e.target.closest?.('.card'); e.dataTransfer.dropEffect = c ? 'copy' : 'none'; if (c) c.classList.add('into');
});
document.addEventListener('dragleave', (e) => { if (!e.relatedTarget) clearDrop(); });
document.addEventListener('drop', (e) => {
  if (!hasFiles(e)) return; e.preventDefault(); clearDrop();
  const c = !readOnly && e.target.closest?.('.card'); if (c) addImages(c.dataset.card, [...e.dataTransfer.files].filter((f) => f.type.startsWith('image/')));
});
for (const t of ['click', 'auxclick']) document.addEventListener(t, (e) => { const a = pictures?.open && e.target.closest?.('a[href]'); if (a) { e.preventDefault(); if (e.button < 2) pictures.open(a.href).catch(() => say('That link could not be opened.')); } });

/* ---------- actions ---------- */
let tapped = null;
// One click on a row's or column's name folds it and two edit it, so the first waits a moment for the second.
function tap(key, twice, e, fold, rename) {
  if (e.type === 'keydown' || !e.detail) { clearTimeout(tapped?.timer); tapped = null; return e.type === 'keydown' ? rename() : fold(); } // the keyboard has a key for each
  if (!twice) { if (!typing()) { const t = tapped = { key, at: performance.now() }, go = () => { if (pressed) { t.timer = setTimeout(go, 40); return; } t.done = true; fold(); }; t.timer = setTimeout(go, 260); } return; }
  if (tapped?.key === key && performance.now() - tapped.at < 700) { clearTimeout(tapped.timer); if (tapped.done) fold(); } // a slow second click: fold it back
  tapped = null; rename();
}
function foldCol(app, s) {
  commit(); if (!kept(app).includes(s)) return;
  const shut = !isShut(app, s), key = app + '-' + s, was = colsOf(app).folded;
  if (readOnly) folds[key] = shut; else saveCols(app, { folded: (Array.isArray(was) ? was : []).filter((x) => x !== s && kept(app).includes(x)).concat(shut ? s : []) });
  close();
}
const typing = () => ['item', 'add', 'col', 'page'].includes(ui.edit?.kind); // a click beside these only closes them
const acts = {
  page: (d, twice) => { if (d.id === page) { if (twice && !readOnly) edit({ kind: 'page', id: d.id }, 'page-' + d.id); return; } commit(); openPage(d.id); close('tab-' + d.id); },
  newPage: () => { const id = newId(); edit({ kind: 'page', id, fresh: true }, 'page-' + id); },
  pageColor: (d) => {
    const id = ui.edit?.kind === 'page' && ui.edit.id, own = pages().find((p) => p.id === id); if (!id || readOnly) return;
    if (own) savePage(id, { color: d.hue });
    ui.draft.pageColor = d.hue; draw(true);
  },
  pagePic: () => { if (ui.edit?.kind !== 'page') return; pick.dataset.page = ui.edit.id; pick.multiple = false; pick.click(); },
  dropPagePic: () => {
    const id = ui.edit?.kind === 'page' && ui.edit.id, own = pages().find((p) => p.id === id), was = own && picsOf(own); if (!id || readOnly) return;
    if (own) savePage(id, { images: [] }); ui.draft.pageImage = null; draw(true);
    if (was?.length) say('Image removed', () => { savePage(id, { images: was }); if (isEdit('page', id)) { ui.draft.pageImage = was[0]; draw(true); } });
  },
  delPage: (d) => { if (!isEdit('page', d.id)) commit(); close(); askPage(d.id); },
  newApp: () => edit({ kind: 'newApp' }, 'an-new'),
  col: (d, twice, e) => readOnly ? foldCol(d.app, +d.i) : tap('col-' + d.app + '-' + d.i, twice, e, () => foldCol(d.app, +d.i), () => edit({ kind: 'col', id: d.app + '-' + d.i, app: d.app, col: +d.i }, 'col-' + d.app + '-' + d.i)),
  paint: (d) => { ui.draft.color = d.hue; draw(true); },
  newCol: (d) => { const col = Math.max(Date.now(), ...kept(d.app).map((x) => x + 1)), id = d.app + '-' + col; edit({ kind: 'col', id, app: d.app, col, fresh: true }, 'col-' + id); },
  delCol: (d) => { if (!isEdit('col', d.app + '-' + d.i)) commit(); close(); askCol(d.app, +d.i); },
  app: (d, twice, e) => tap('app-' + d.id, twice, e, () => acts.fold(d), () => edit({ kind: 'app', id: d.id }, 'an-' + d.id)),
  foldArea: (d, _, e) => { if (e.detail < 2 && !typing() && !e.target.closest('a')) acts.fold(d); },
  fold: (d) => {
    commit(); const a = apps.find((x) => x.id === d.id); if (!a) return;
    const folded = !isFolded(a); close(); if (readOnly) { folds[d.id] = folded; draw(true); } else patch('apps/' + d.id, { folded });
  },
  more: (d) => { ui.more[d.id] = !ui.more[d.id]; draw(true); },
  add: (d) => edit({ kind: 'add', id: d.id }, 'add-' + d.id),
  item: (d, twice, e) => {
    if (e.metaKey || e.ctrlKey) return select(sel.has(d.id) ? [...sel].filter((id) => id !== d.id) : [...sel, d.id]);
    if (e.shiftKey && cur) { // everything from the last one to this one, if they share a column
      const k = items.find((x) => x.id === d.id), list = cell(k.app, stage(k)).map((x) => x.id), [from, to] = [list.indexOf(cur), list.indexOf(d.id)].sort((a, b) => a - b);
      return select([...new Set([...sel, ...(from < 0 ? [] : list.slice(from, to + 1)), d.id])], d.id);
    }
    if (twice) edit({ kind: 'item', id: d.id }, 'it-' + d.id); else select([d.id]);
  },
  copy: () => copySelected(),
  zoom: (d) => pictures?.url(d.pic).then((src) => { if (show.open) return; show.querySelector('img')?.remove(); show.prepend(Object.assign(new Image(), { src, alt: 'Image' })); show.showModal(); }, () => say('That image is not here yet.')),
  addPic: (d) => { delete pick.dataset.page; pick.multiple = true; pick.dataset.id = d.id; pick.click(); },
  dropPic: (d) => { const k = items.find((x) => x.id === d.id); if (!k) return; ui.draft.images = (ui.draft.images || picsOf(k)).filter((_, i) => i !== +d.at); ui.note = true; redraw(d.id); },
  open: (d) => { ui.open = ui.open === d.id ? null : d.id; draw(true); },
  cancel: () => cancel(),
  undo: () => { const u = undo; toast.hidden = true; undo = null; if (u) u(); },
  note: () => { ui.note = true; draw(true, 'in-' + ui.edit.id); },
  delItem: (d) => { const k = items.find((x) => x.id === d.id); if (!k) return; const ks = !isEdit('item', d.id) && sel.has(d.id) && sel.size > 1 ? chosen() : [k];
    if (!isEdit('item', d.id)) commit(); close();
    if (ks.length > 1) ask(`Delete ${ks.length} items?`, 'All the selected items will be deleted.', () => { remove(...ks); draw(true); }); else remove(k); },
  delApp: (d) => { if (!isEdit('app', d.id)) commit(); close(); askApp(d.id); }
};
function cancel() {
  const e = ui.edit; if (!e) return;
  close({ page: e.fresh ? 'new-page' : 'tab-' + e.id, col: e.fresh ? 'new-col-' + e.app : 'head-' + e.id, add: 'plus-' + e.id, item: 'card-' + e.id, app: 'app-' + e.id, newApp: 'new-app' }[e.kind]);
}
const saves = {
  page: () => { const e = ui.edit, typed = (ui.draft['page-' + e.id] ?? '').trim(); commit(); close(e.fresh && !typed ? 'new-page' : 'tab-' + page); },
  col: () => { const e = ui.edit, typed = (ui.draft['col-' + e.id] ?? '').trim(); commit(); close(e.fresh && !typed ? 'new-col-' + e.app : 'head-' + e.id); },
  add: () => {
    const key = ui.edit.id, title = tidy(ui.draft['add-' + key] ?? '');
    if (!title) return cancel();
    ui.draft = {};
    if (addItem(key, title)) draw(true, 'add-' + key); else cancel(); // stays open for the next one
  },
  item: () => { const id = ui.edit.id; commit(); close('card-' + id); },
  app: (f) => {
    const id = ui.edit && ui.edit.kind === 'app' ? ui.edit.id : 'new', name = f('an-' + id), status = f('as-' + id), own = apps.find((a) => a.id === id);
    const color = ui.draft.color || (own ? paintOf(own) : hue(nextOrder()));
    if (!name) return document.getElementById('an-' + id).focus();
    if (id !== 'new') { patch('apps/' + id, { name, status, color }); return close('app-' + id); }
    const nid = newId(), model = apps.slice().sort(byOrder).at(-1); // a new row starts with the titles of the row above it
    if (model) { const cols = copyCols(model.id); boards = { ...boards, [nid]: cols }; put('board/' + nid, cols); }
    put('apps/' + nid, { page, name, status, color, order: nextOrder() });
    close('plus-' + nid + '-' + kept(model ? nid : '')[0]);
  }
};
// Things that rename or open on a double-click. Two quick clicks count, because a phone does not always report a double-click.
let last = { id: '', at: 0 }, drawn = -1e3; // drawn: when a lasso was let go, which is not a click
document.addEventListener('click', (e) => {
  if (performance.now() - drawn < 60) return;
  const now = performance.now(), card = e.detail === 2 && now - last.at < 700 && last.id.startsWith('card-') && document.getElementById(last.id);
  // The first click opens a card and closes another, so the second can meet something else. It still belongs to the first card.
  const b = card || e.target.closest('[data-do]'); if (!b || !(db || b.dataset.do === 'undo')) return;
  const twice = !!b.id && b.id === last.id && (e.detail > 1 || now - last.at < 450);
  last = { id: twice ? '' : b.id, at: now };
  if (b.id && !b.closest('.hues')) b.focus({ preventScroll: true }); // Safari and the Mac app don't do this by themselves
  acts[b.dataset.do](b.dataset, twice, e);
});
document.addEventListener('dblclick', (e) => { if (e.target.closest('[data-do]')) getSelection()?.removeAllRanges(); });
document.addEventListener('submit', (e) => {
  if (e.target.method === 'dialog') return;
  e.preventDefault(); const kind = e.target.dataset.form;
  if (db && saves[kind]) saves[kind]((id) => document.getElementById(id).value.trim());
});
let byMouse = false;
document.addEventListener('pointerdown', (e) => { want = ''; byMouse = true; document.documentElement.classList.remove('keys'); if (!e.target.closest?.('.card,#toast,#ask') && !e.metaKey && !e.ctrlKey && !e.shiftKey) select([]); }, true);
document.addEventListener('keydown', () => { byMouse = false; document.documentElement.classList.add('keys'); }, true); // .keys: what has the focus is outlined
board.addEventListener('focusin', (e) => { if (readOnly || byMouse) return; const c = e.target.closest('[data-card]'), id = c && !c.querySelector('form') ? c.dataset.card : null; if (!id) select([]); else if (!sel.has(id)) select([id]); });
document.addEventListener('input', (e) => { if (e.target.id) ui.draft[e.target.id] = e.target.value; if (e.target.matches('.well textarea')) grow(e.target); if (e.target.matches('.note')) e.target.previousElementSibling.innerHTML = under(e.target.value); });
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || e.isComposing) return;
  const t = e.target;
  if (t.matches('textarea')) {
    if (e.metaKey || e.ctrlKey || e.shiftKey) { // a new line. The browser's own insert keeps Undo working.
      e.preventDefault();
      if (t.value.length < t.maxLength && !document.execCommand('insertText', false, '\n')) { t.setRangeText('\n', t.selectionStart, t.selectionEnd, 'end'); t.dispatchEvent(new Event('input', { bubbles: true })); }
    } else { e.preventDefault(); t.form.requestSubmit(); }
  } else if (!readOnly && db && t.matches('[data-do=item],[data-do=col],[data-do=app],[data-do=page][aria-current]')) { e.preventDefault(); acts[t.dataset.do](t.dataset, true, e); }
});
document.addEventListener('keydown', (e) => {
  if (!db || readOnly || ui.edit || $('#ask').open || show.open || e.target.matches('input,textarea,select') || e.target.closest('.head,#options')) return;
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'c' && sel.size && getSelection().isCollapsed) { e.preventDefault(); return copySelected(); }
  if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
  const name = MOVES[e.key] && e.target.closest('.about') && e.target.closest('[data-row]');
  if (name) { // fn and an arrow key on a row's name move the row
    const by = { up: -1, down: 1 }[MOVES[e.key]]; if (!by) return;
    e.preventDefault(); want = e.target.id; moveRow(name.dataset.row, rowsInOrder().findIndex((a) => a.id === name.dataset.row) + by); return;
  }
  if (MOVES[e.key] && sel.size) { e.preventDefault(); step(MOVES[e.key]); } else if (/^Arrow/.test(e.key) && (e.target === document.body || e.target.closest('.card') || e.target.matches(ADDERS)) && apps.length) { e.preventDefault(); walk(e.key); }
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !e.isComposing && !$('#ask').open && !show.open) { if (ui.edit) { e.preventDefault(); cancel(); } else if (sel.size) { select([]); document.activeElement.blur(); } } });
// Clicking away saves the open item, column title or new item. It waits for the mouse to be released, so the click still lands.
let pressed = false;
document.addEventListener('pointerdown', () => { pressed = true; }, true);
for (const t of ['pointerup', 'pointercancel']) document.addEventListener(t, () => { pressed = false; }, true);
function settle() {
  if (pressed) return setTimeout(settle, 60);
  if (!document.hasFocus()) return;
  const now = document.activeElement, kind = ui.edit?.kind;
  if ((kind === 'item' && !now?.closest('.card.open')) || (kind === 'add' && !now?.closest('.well>form')) || (kind === 'page' && !now?.closest('.tab')?.querySelector('form')) || (kind === 'col' && !now?.closest('.head')?.querySelector('form'))) { commit(); want = ''; close(); }
  else if (pending && !inField()) draw();
}
document.addEventListener('focusout', () => setTimeout(settle, 60));
window.addEventListener('blur', () => { if (db) commit(true); });
document.addEventListener('visibilitychange', () => { if (document.hidden && db) commit(true); });
board.addEventListener('mousedown', (e) => { if (e.target.closest('.card.open button')) e.preventDefault(); });

// Picking a colour leaves the cursor in the page's name.
$('#pages').addEventListener('mousedown', (e) => { if (e.target.closest('.hues')) e.preventDefault(); });

/* ---------- dragging ---------- */
// While cards are dragged, the column under the mouse gets an outline and a line shows where they will land.
const spot = document.createElement('i'); spot.className = 'spot';
let colDrag = null, rowDrag = null;
const cardsDrag = () => dragging && !colDrag && !rowDrag;
const clearOver = () => { spot.remove(); document.querySelectorAll('.well.over,.head.shut.over').forEach((w) => w.classList.remove('over')); };
function landing(w, y) {
  const shown = cell(w.dataset.app, +w.dataset.stage).filter((k) => !sel.has(k.id) && cardEl(k.id)).map((k) => cardEl(k.id).closest('.card').getBoundingClientRect());
  const found = shown.findIndex((box) => y < box.top + box.height / 2), at = found < 0 ? shown.length : found, own = w.getBoundingClientRect();
  const lines = [shown[at - 1] && shown[at - 1].bottom + 5, shown[at] && shown[at].top - 5].filter((x) => x !== undefined);
  return { at, line: (lines.length ? lines.sort((a, b) => Math.abs(a - y) - Math.abs(b - y))[0] : own.top + 5) - own.top };
}
board.addEventListener('dragstart', (e) => {
  const c = e.target.closest?.('[data-card]'); if (!c || readOnly) return;
  dragging = c.dataset.card; if (!sel.has(dragging)) select([dragging]);
  const ks = chosen(); place = null;
  e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', ks.map((k) => k.title).join('\n'));
  if (ks.length > 1) { // a small pile with the number of cards
    const pile = document.createElement('div'); pile.className = 'pile'; pile.style.cssText = c.closest('.app').getAttribute('style') + `;width:${Math.min(c.offsetWidth, 260)}px`;
    pile.innerHTML = `<span>${esc(items.find((k) => k.id === dragging).title.split('\n')[0])}</span><b>${ks.length}</b>`;
    document.body.append(pile); e.dataTransfer.setDragImage(pile, 24, 34); setTimeout(() => pile.remove());
  }
  setTimeout(() => board.querySelectorAll('.card.sel').forEach((x) => x.classList.add('drag')));
});
board.addEventListener('dragover', (e) => {
  const w = cardsDrag() && e.target.closest('.well,.head.shut'); if (!w) return clearOver();
  e.preventDefault(); if (w.matches('.head')) { clearOver(); w.classList.add('over'); return; }
  if (!w.classList.contains('over')) { clearOver(); w.classList.add('over'); }
  spot.style.top = landing(w, e.clientY).line + 'px'; if (spot.parentNode !== w) w.append(spot);
});
document.addEventListener('dragover', (e) => { if (dragging && !e.target.closest?.('#board')) clearOver(); });
board.addEventListener('drop', (e) => {
  const w = cardsDrag() && e.target.closest('.well,.head.shut'); if (!w) return;
  e.preventDefault();
  const title = w.matches('.head'), at = title ? undefined : landing(w, e.clientY).at, app = w.dataset.app, s = +(title ? w.dataset.col : w.dataset.stage); // on a folded column's title: at its end
  dragging = null; clearOver();
  move(chosen(), app, s, at);
  draw(true);
});
// Column titles: drag one onto another in the same row, or press the arrow keys on it.
const clearHeads = () => board.querySelectorAll('.head.over').forEach((h) => h.classList.remove('over'));
const headUnder = (e) => { const h = colDrag && e.target.closest('.head'); return h && h.dataset.app === colDrag.app ? h : null; };
board.addEventListener('dragstart', (e) => { const h = e.target.closest?.('.head'); if (!h || readOnly || !db) return; colDrag = { app: h.dataset.app, id: +h.dataset.col }; dragging = 'col'; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', colName(colDrag.app, colDrag.id)); });
board.addEventListener('dragover', (e) => { if (!colDrag) return; const h = headUnder(e); clearHeads(); if (h) { e.preventDefault(); if (+h.dataset.col !== colDrag.id) h.classList.add('over'); } });
board.addEventListener('drop', (e) => { const h = headUnder(e); if (!h) return; e.preventDefault(); const { app, id } = colDrag; colDrag = dragging = null; moveCol(app, id, kept(app).indexOf(+h.dataset.col)); draw(true); });
board.addEventListener('keydown', (e) => { const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (by && db && !readOnly && e.target.dataset.do === 'col') { e.preventDefault(); const app = e.target.dataset.app, id = +e.target.dataset.i; moveCol(app, id, kept(app).indexOf(id) + by); } });
// Rows: drag one by its name, or press fn and an arrow key on the name. A line shows where it will land.
const line = document.createElement('i'); line.className = 'rowline';
function rowAt(y) {
  const rows = [...board.querySelectorAll('[data-row]')], was = rows.findIndex((r) => r.dataset.row === rowDrag), rest = rows.filter((r) => r.dataset.row !== rowDrag).map((r) => r.getBoundingClientRect());
  const found = rest.findIndex((r) => y < r.top + r.height / 2), to = found < 0 ? rest.length : found;
  if (was < 0 || to === was) return { to: -1 };
  return { to, y: to < was ? rest[to].top - 12 : rest[to - 1].bottom + 12 };
}
board.addEventListener('dragstart', (e) => {
  const r = e.target.matches?.('.top,.app.folded') && e.target.closest('[data-row]'); if (!r || readOnly || !db) return;
  rowDrag = r.dataset.row; dragging = 'row'; line.style.cssText = r.getAttribute('style');
  const a = apps.find((x) => x.id === rowDrag), pile = document.createElement('div'); pile.className = 'pile'; pile.style.cssText = r.getAttribute('style') + ';max-width:300px';
  pile.innerHTML = `<span>${esc(a.name)}</span>`; document.body.append(pile); e.dataTransfer.setDragImage(pile, 24, 34); setTimeout(() => { pile.remove(); r.classList.add('drag'); });
  e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', a.name);
});
document.addEventListener('dragover', (e) => {
  if (!rowDrag) return;
  e.preventDefault(); const at = rowAt(e.clientY); if (at.to < 0) return line.remove();
  const w = wide.getBoundingClientRect(), pad = parseFloat(getComputedStyle(wide).paddingLeft);
  Object.assign(line.style, { top: at.y + 'px', left: w.left + pad + 'px', width: w.width - 2 * pad + 'px' }); if (!line.parentNode) document.body.append(line);
});
document.addEventListener('drop', (e) => { if (!rowDrag) return; e.preventDefault(); const id = rowDrag, { to } = rowAt(e.clientY); rowDrag = dragging = null; line.remove(); if (to >= 0) moveRow(id, to); draw(true); });
board.addEventListener('dragend', () => { colDrag = rowDrag = dragging = null; line.remove(); board.querySelectorAll('.app.drag').forEach((r) => r.classList.remove('drag')); clearOver(); clearHeads(); board.querySelectorAll('.card.drag').forEach((c) => c.classList.remove('drag')); select([...sel], cur); if (pending) draw(true); });

// The board never shows a scroll bar. When its columns don't all fit, it moves sideways by swipe or
// with the wheel: over a row's column titles, or anywhere if the page itself has nothing to scroll.
const wide = $('#wide');
wide.addEventListener('scroll', () => wide.classList.toggle('slid', wide.scrollLeft > 2)); // a row's name then has cards under it
wide.addEventListener('wheel', (e) => {
  const page = document.scrollingElement;
  if (e.ctrlKey || e.shiftKey || wide.scrollWidth <= wide.clientWidth || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;
  if (page.scrollHeight > page.clientHeight && !e.target.closest('.head')) return;
  e.preventDefault(); wide.scrollLeft += e.deltaY * (e.deltaMode ? 30 : 1);
}, { passive: false });
// Dragging from an empty spot draws a lasso around cards. With Command or Shift, they join the ones already selected.
let lasso = null;
document.addEventListener('pointerdown', (e) => {
  if (e.pointerType !== 'mouse' || e.button !== 0 || !db || readOnly || dragging || e.target === document.documentElement || e.target.closest('button,input,textarea,select,.card,.head,[draggable=true],form,dialog,#toast,#options')) return;
  lasso = { x: e.clientX + wide.scrollLeft, y: e.clientY + scrollY, mx: e.clientX, my: e.clientY, had: e.metaKey || e.ctrlKey || e.shiftKey ? [...sel] : [], box: null };
});
function pull() {
  if (!lasso?.box) return;
  const { mx, my, box, had } = lasso, edge = (at, most) => at < 36 ? -10 : at > most - 36 ? 10 : 0;
  scrollBy(0, edge(my, innerHeight)); wide.scrollLeft += edge(mx, innerWidth);
  const x = lasso.x - wide.scrollLeft, y = lasso.y - scrollY, left = Math.min(x, mx), top = Math.min(y, my), right = Math.max(x, mx), bottom = Math.max(y, my);
  box.style.cssText = `left:${left}px;top:${top}px;width:${right - left}px;height:${bottom - top}px`;
  const hit = [...board.querySelectorAll('.card')].filter((c) => { const r = c.getBoundingClientRect(); return r.left < right && r.right > left && r.top < bottom && r.bottom > top; }).map((c) => c.dataset.card);
  const ids = [...new Set([...had, ...hit])]; if (ids.length !== sel.size || ids.some((id) => !sel.has(id))) select(ids);
  requestAnimationFrame(pull);
}
document.addEventListener('pointermove', (e) => {
  if (!lasso) return;
  lasso.mx = e.clientX; lasso.my = e.clientY; getSelection().removeAllRanges();
  if (lasso.box || Math.hypot(e.clientX + wide.scrollLeft - lasso.x, e.clientY + scrollY - lasso.y) < 5) return;
  dragging = 'lasso'; lasso.box = document.createElement('div'); lasso.box.className = 'lasso'; document.body.append(lasso.box); pull();
});
for (const t of ['pointerup', 'pointercancel', 'blur']) (t === 'blur' ? window : document).addEventListener(t, () => {
  if (lasso?.box) { drawn = performance.now(); lasso.box.remove(); dragging = null; select([...sel], cur); if (pending) draw(true); }
  lasso = null;
});

/* ---------- the changing word in the title ---------- */
const WORDS = [['life', '#1A873B'], ['sight', '#3557DB'], ['mind', '#8145D1'], ['blood', '#CF3531'], ['soul', '#0B7C8A'], ['joy', '#B97300']];
const word = $('#word'), still = matchMedia('(prefers-reduced-motion: reduce)');
let turn = 0;
setInterval(() => {
  if (document.hidden) return;
  turn = (turn + 1) % WORDS.length;
  const show = () => { [word.textContent, word.style.color] = WORDS[turn]; word.style.opacity = 1; };
  if (still.matches) return show();
  word.style.opacity = 0; setTimeout(show, 300);
}, 5000);

/* ---------- starting ---------- */
async function boot() {
  try { page = localStorage.getItem('pure-page') || MAIN; } catch { /* the first page */ }
  let notice;
  try { ({ db, notice, pictures } = await window.openStore()); } catch (e) { $('#say').textContent = 'Your board could not be opened: ' + (e?.message ?? e); return; }
  const seen = (key, snap) => {
    got[key] = true;
    if (!start && Object.values(got).every(Boolean)) start = true;
    if (start) { const was = page; derive(); if (page !== was) { ui.edit = null; ui.draft = {}; } }
    draw(!snap.remote); // a change from another Mac waits while you type or drag
  };
  const rows = (snap) => snap.docs.map((d) => ({ ...d.data(), id: d.id }));
  db.collection('apps').onSnapshot((s) => { allApps = rows(s); seen('apps', s); });
  db.collection('items').onSnapshot((s) => { allItems = rows(s); seen('items', s); });
  db.collection('board').onSnapshot((s) => { boards = Object.fromEntries(s.docs.map((d) => [d.id, d.data()])); seen('cols', s); });
  db.collection('pages').onSnapshot((s) => { pageDocs = rows(s); seen('pages', s); });
  pictures.arrived(fill);
  if (notice) say(notice);
}
Object.assign(window.pure ??= {}, { ask, say }); // for the options menu
boot();
}
