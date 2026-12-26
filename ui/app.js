'use strict';
{
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
const svg = (d, n = 18) => `<svg aria-hidden="true" width="${n}" height="${n}" viewBox="0 0 18 18"><path d="${d}"/></svg>`;
const PLUS = svg('M9 3v12M3 9h12'), TICK = svg('M3 9.5l4 4 8-9');
const CROSS = svg('M4.5 4.5l9 9M13.5 4.5l-9 9', 16);
// A column has an id that never changes. board/columns keeps c<id> = its title and order = the ids shown; an item's stage is a column id.
// An app row's note is stored in its status field.
// badge, line, text on the colour, button
const PAINTS = { green: ['#27AE50', '#1A873B', '#FFF', '#1A873B'], red: ['#E5484D', '#CF3531', '#FFF', '#CF3531'], amber: ['#F7B23B', '#A06000', '#2A1B00', '#F7B23B'], blue: ['#4A6CF0', '#3557DB', '#FFF', '#3557DB'], violet: ['#9A5CE6', '#8145D1', '#FFF', '#8145D1'], teal: ['#1597A8', '#0B7C8A', '#FFF', '#0B7C8A'] };
const HUES = Object.keys(PAINTS);
const hue = (order) => HUES[(Math.max(1, Math.round(order) || 1) - 1) % HUES.length];
const paintOf = (a) => PAINTS[a.color] ? a.color : hue(a.order);
const nextOrder = () => apps.reduce((m, a) => Math.max(m, a.order || 0), 0) + 1;
const ink = (h) => ['c', 'l', 'on', 'b'].map((k, i) => `--${k}:${PAINTS[h][i]}`).join(';');
// Every page is a board of its own. The first page has the id main and may have no document yet: its columns are in board/columns, and rows
// with no page field are on it. Any other page keeps its columns in board/<page id>.
const MAIN = 'main', PAGES_MOST = 20;
// A page's background, kept in its color field. No color means grey.
const PAGE_HUES = { grey: '#E6E5E3', green: '#93CBA4', red: '#EFA7A0', amber: '#F5CB7C', blue: '#A3B9F0', violet: '#C8ADED', teal: '#86C8D0', white: '#FFFFFF' };
const pageHue = (p) => Object.hasOwn(PAGE_HUES, p?.color) ? p.color : 'grey';
const NAMES = ['Idea', 'Doing', 'Done'], MOST = 12;
const heads = $('#heads'), board = $('#board'), toast = $('#toast');

let db = null, readOnly = false, start = false, pending = false, dragging = null, undo = null, toastTimer = 0, want = '';
let apps = [], items = [], cols = {}; // the open page's own, taken by derive() from what is stored
let page = MAIN, allApps = [], allItems = [], boards = {}, pageDocs = [];
const got = { apps: false, items: false, cols: false, pages: false };
// ui.edit is the one open form: {kind:'col'|'add'|'item'|'app'|'newApp', ...}. ui.draft keeps what is typed, by field id.
let ui = { open: null, edit: null, draft: {} };

const pages = () => (pageDocs.some((p) => p.id === MAIN) ? pageDocs : [{ id: MAIN, name: 'Page 1', order: 0 }, ...pageDocs]).filter((p) => !p.gone).sort(byOrder);
const pageOf = (a) => a.page || MAIN;
const colsKey = (p) => p === MAIN ? 'columns' : p;
function derive() {
  const list = pages();
  if (!list.some((p) => p.id === page)) page = list[0]?.id ?? MAIN;
  apps = allApps.filter((a) => pageOf(a) === page);
  const here = new Set(apps.map((a) => a.id));
  items = allItems.filter((k) => here.has(k.app));
  cols = boards[colsKey(page)] || {};
}
const colName = (i) => cols['c' + i] || NAMES[i] || 'New column';
const kept = () => Array.isArray(cols.order) && cols.order.length ? cols.order : NAMES.map((_, i) => i);
// A column being added shows at the end, but is stored only once it has a name.
const colIds = () => ui.edit?.kind === 'col' && ui.edit.fresh && !kept().includes(ui.edit.id) ? kept().concat(ui.edit.id) : kept();
const isLast = (s) => colIds().at(-1) === s;
const near = (s, by) => colIds()[colIds().indexOf(s) + by];
const byOrder = (a, b) => (a.order || 0) - (b.order || 0) || (a.id < b.id ? -1 : 1);
const cell = (app, s) => items.filter((k) => k.app === app && stage(k) === s).sort(byOrder);
const stage = (k) => colIds().includes(k.stage) ? k.stage : colIds()[0];
const isEdit = (kind, id) => ui.edit && ui.edit.kind === kind && ui.edit.id === id;
const val = (id, saved) => esc(ui.draft[id] ?? saved ?? '');
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

/* ---------- drawing ---------- */
function headHtml(i) {
  const title = isEdit('col', i)
    ? `<form data-form="col"><input id="col-${i}" aria-label="Column title. Clear it to remove the column." placeholder="Column name" maxlength="24" enterkeyhint="done" value="${val('col-' + i, ui.edit.fresh ? '' : colName(i))}" autocomplete="off"></form>`
    : `<h2>${readOnly ? `<span>${esc(colName(i))}</span>` : `<button type="button" id="head-${i}" data-do="col" data-i="${i}" aria-label="Rename column ${esc(colName(i))}" title="Rename"><span>${esc(colName(i))}</span></button>`}</h2>`;
  return `<div class="head" data-col="${i}" draggable="${!readOnly && !isEdit('col', i)}">${title}${readOnly || !kept().includes(i) || kept().length < 2 ? '' : `<button type="button" class="x" data-do="delCol" data-i="${i}" aria-label="Remove column ${esc(colName(i))}" title="Remove column">${CROSS}</button>`}</div>`;
}
function huesHtml(p) {
  const now = ui.draft.pageColor ?? pageHue(p);
  return `<div class="hues" role="group" aria-label="Page colour">${Object.entries(PAGE_HUES).map(([h, c]) => `<button type="button" id="hue-${h}" data-do="pageColor" data-hue="${h}" style="background:${c}" aria-label="${h}" title="${h[0].toUpperCase() + h.slice(1)}" aria-pressed="${h === now}"></button>`).join('')}</div>`;
}
// Colours the background. While a new page is being named, it shows the colour picked for it.
function paintPage() {
  const h = ui.draft.pageColor ?? pageHue(pages().find((p) => p.id === page)), b = document.body;
  if (h === 'grey') delete b.dataset.color; else b.dataset.color = h;
  b.style.setProperty('--page', PAGE_HUES[h]);
  const box = $('.hues'); if (!box) return;
  const over = box.getBoundingClientRect().right - document.documentElement.clientWidth + 12;
  if (over > 0) box.style.left = -over + 'px';
}
function tabHtml(p, many) {
  const id = esc(p.id), on = p.id === page, form = isEdit('page', p.id), stored = !form || !ui.edit.fresh;
  const body = form
    ? `<form data-form="page"><input id="page-${id}" aria-label="Page name. Clear it to remove the page." placeholder="Page name" maxlength="24" enterkeyhint="done" value="${val('page-' + p.id, p.name)}" autocomplete="off">${huesHtml(p)}</form>`
    : `<button type="button" id="tab-${id}" data-do="page" data-id="${id}"${on ? ' aria-current="page"' : ''} title="${on && !readOnly ? 'Rename' : 'Open'}">${esc(p.name)}</button>`;
  const cross = readOnly || !many || !stored ? '' : `<button type="button" class="x" data-do="delPage" data-id="${id}" aria-label="Remove page ${esc(p.name)}" title="Remove page">${CROSS}</button>`;
  return `<div class="tab${on ? ' on' : ''}${cross ? '' : ' only'}">${body}${cross}</div>`;
}
function pagesHtml() {
  const list = pages(), fresh = ui.edit?.kind === 'page' && !list.some((p) => p.id === ui.edit.id);
  return list.concat(fresh ? { id: ui.edit.id, name: '' } : []).map((p) => tabHtml(p, list.length > 1)).join('')
    + (readOnly || fresh || list.length >= PAGES_MOST ? '' : `<button type="button" class="btn" id="new-page" data-do="newPage" aria-label="Add page" title="Add page">${PLUS}</button>`);
}
function cardHtml(k) {
  const id = esc(k.id), s = stage(k), cross = readOnly ? '' : `<button type="button" class="x" data-do="delItem" data-id="${id}" aria-label="Delete ${esc(k.title)}" title="Delete">${CROSS}</button>`;
  if (isEdit('item', k.id)) return `<article class="card open" data-card="${id}"><form data-form="item">
<textarea class="title" id="it-${id}" rows="1" maxlength="120" aria-label="Item title. Clear it to delete the item.">${val('it-' + k.id, k.title)}</textarea>
${ui.note || (ui.draft['in-' + k.id] ?? k.note) ? `<textarea class="note" id="in-${id}" rows="1" maxlength="2000" aria-label="Note" placeholder="Write a note">${val('in-' + k.id, k.note)}</textarea>` : '<button type="button" class="btn" data-do="note">Add a note</button>'}</form>${cross}</article>`;
  const open = readOnly && ui.open === k.id;
  return `<article class="card${open ? ' open' : ''}" data-card="${id}" draggable="${!readOnly}"><button type="button" id="card-${id}" data-do="${readOnly ? 'open' : 'item'}" data-id="${id}"${readOnly ? ` aria-expanded="${open}"` : ''}>${isLast(s) ? TICK : ''}<span>${esc(k.title)}</span></button>${cross}${open && k.note ? `<div class="more"><p>${esc(k.note)}</p></div>` : ''}</article>`;
}
function wellHtml(a, s) {
  const key = a.id + '-' + s, id = esc(key);
  const adder = readOnly ? '' : isEdit('add', key)
    ? `<form data-form="add"><input id="add-${id}" aria-label="New item in ${esc(colName(s))}" placeholder="New item" maxlength="120" enterkeyhint="done" value="${val('add-' + key)}" autocomplete="off"></form>`
    : `<button type="button" class="plus" id="plus-${id}" data-do="add" data-id="${id}" aria-label="Add an item to ${esc(colName(s))} in ${esc(a.name)}" title="Add an item">${PLUS}</button>`;
  return `<div class="well" data-app="${esc(a.id)}" data-stage="${s}"><span class="lab">${esc(colName(s))}</span>${cell(a.id, s).map(cardHtml).join('')}${adder}</div>`;
}
function appForm(a) {
  const id = a ? a.id : 'new', first = !apps.length, now = ui.draft.color || (a ? paintOf(a) : hue(nextOrder()));
  return `<section class="app" style="${ink(now)}"><form class="appform" data-form="app"><h3>${a ? 'Edit item' : first ? 'Add your first item' : 'New item'}</h3>
${first ? '<p>Each item gets its own row, with cards that move through the columns above.</p>' : ''}
<label>Name<input id="an-${esc(id)}" maxlength="60" value="${val('an-' + id, a && a.name)}" autocomplete="off"></label>
<label>Note<textarea id="as-${esc(id)}" rows="2" maxlength="500" placeholder="Add a note">${val('as-' + id, a && a.status)}</textarea></label>
<fieldset class="paints"><legend>Colour</legend>${HUES.map((h) => `<button type="button" id="paint-${h}" data-do="paint" data-hue="${h}" style="${ink(h)}" aria-label="${h}" title="${h[0].toUpperCase() + h.slice(1)}" aria-pressed="${h === now}">${h === now ? TICK : ''}</button>`).join('')}</fieldset>
<div class="row">${first ? '' : '<button type="button" class="btn" data-do="cancel">Cancel</button>'}<button class="btn main">${a ? 'Save' : 'Add item'}</button>${a ? `<button type="button" class="btn del" data-do="delApp" data-id="${esc(id)}">Delete item</button>` : ''}</div></form></section>`;
}
function appHtml(a) {
  if (isEdit('app', a.id)) return appForm(a);
  const mine = items.filter((k) => k.app === a.id).length;
  return `<section class="app grid" style="${ink(paintOf(a))}" aria-label="${esc(a.name)}"><div class="about"><div class="top"><h3>${readOnly ? esc(a.name) : `<button type="button" id="app-${esc(a.id)}" data-do="app" data-id="${esc(a.id)}" aria-label="Edit ${esc(a.name)}" title="Edit item">${esc(a.name)}</button>`}</h3><span class="badge" role="img" aria-label="${mine} item${mine === 1 ? '' : 's'}">${mine}</span></div>
${a.status ? `<span class="about-note">${esc(a.status)}</span>` : ''}</div>
${colIds().map((s) => wellHtml(a, s)).join('')}</section>`;
}
const grow = (t) => { t.style.height = 'auto'; t.style.height = t.scrollHeight + 'px'; };
const inField = () => document.activeElement && document.activeElement.matches('#pages input,#heads input,#board input,#board textarea');

// Draws from the current state. Changes from elsewhere wait while someone is typing or dragging.
function draw(own, focus) {
  if (!start) return;
  if (dragging || (!own && inField())) { pending = true; return; }
  pending = false;
  const was = document.activeElement, caret = was && was.matches('input,textarea') ? [was.selectionStart, was.selectionEnd] : null;
  const aim = focus || want, keep = aim || was?.id;
  $('#pages').innerHTML = pagesHtml();
  paintPage();
  heads.innerHTML = '<span class="blank"></span>' + colIds().map(headHtml).join('');
  $('#wide').style.setProperty('--n', colIds().length);
  $('#wide').classList.toggle('many', colIds().length > 6);
  const list = apps.slice().sort(byOrder), making = ui.edit && ui.edit.kind === 'newApp';
  board.innerHTML = list.map(appHtml).join('') + (!readOnly && (making || !list.length) ? appForm(null) : '') + (readOnly && !list.length ? '<p class="say">There is nothing on this page yet.</p>' : '');
  $('#new-app').hidden = readOnly || !list.length || !!making;
  const full = readOnly || colIds().length >= MOST;
  $('#new-col').hidden = full; $('#wide').style.setProperty('--bar', full ? '0px' : '60px');
  board.querySelectorAll('.card textarea').forEach(grow);
  const el = keep && document.getElementById(keep);
  want = el ? '' : aim;
  if (!el) return;
  el.focus({ preventScroll: !aim });
  if (!el.matches('input,textarea')) return;
  if (aim) { if (el.matches('.title')) el.setSelectionRange(el.value.length, el.value.length); else el.select(); el.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } else if (caret && el.id === was.id) el.setSelectionRange(...caret);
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
const saveCols = (data, p = page) => (boards[colsKey(p)] ? patch : put)('board/' + colsKey(p), data);
const bare = ({ id, ...rest }) => rest;

function say(text, back) {
  clearTimeout(toastTimer); undo = back || null;
  toast.textContent = text;
  if (back) { const b = document.createElement('button'); b.type = 'button'; b.className = 'btn'; b.textContent = 'Undo'; b.style.cssText = 'color:#1E1F23;box-shadow:none'; b.dataset.do = 'undo'; toast.append(b); }
  toast.hidden = false;
  toastTimer = setTimeout(() => { toast.hidden = true; undo = null; }, 10000);
}
function close(focus) { ui.edit = null; ui.note = false; ui.draft = {}; draw(true, focus); }
// Saves what is typed in the open item, column title or new-item box. An item whose text was cleared is deleted.
function commit(stay) {
  const e = ui.edit, d = ui.draft; if (!e || readOnly) return;
  if (e.kind === 'item') {
    const k = items.find((x) => x.id === e.id); if (!k) return;
    const title = (d['it-' + k.id] ?? k.title).replace(/\s+/g, ' ').trim(), note = (d['in-' + k.id] ?? k.note ?? '').trim();
    if (!title) { if (!stay) remove(k); return; }
    if (title !== k.title || note !== (k.note || '')) patch('items/' + k.id, { title, note });
  } else if (e.kind === 'col') {
    const typed = d['col-' + e.id], name = (typed ?? '').trim();
    if (name && !kept().includes(e.id)) saveCols({ ['c' + e.id]: name, order: kept().concat(e.id) });
    else if (name && name !== colName(e.id)) saveCols({ ['c' + e.id]: name });
    else if (!name && typed !== undefined && !stay && !e.fresh) return removeCol(e.id);
  } else if (e.kind === 'page') {
    const typed = d['page-' + e.id], name = (typed ?? '').trim(), own = pages().find((p) => p.id === e.id);
    if (name && !own) addPage(e.id, name, d.pageColor);
    else if (name && name !== own.name) (pageDocs.some((p) => p.id === e.id) ? patch : put)('pages/' + e.id, { name, order: own.order || 0 });
    else if (!name && typed !== undefined && !stay && own && !e.fresh) removePage(e.id);
  } else if (e.kind === 'add' && !stay) addItem(e.id, (d['add-' + e.id] ?? '').trim());
}
function openPage(id) {
  page = id; derive(); ui.open = null; wide.scrollLeft = 0;
  try { localStorage.setItem('pure-page', id); } catch { /* the first page opens next time */ }
}
function addPage(id, name, color = 'grey') {
  const first = { ...Object.fromEntries(NAMES.map((n, i) => ['c' + i, n])), order: NAMES.map((_, i) => i) }, order = pages().reduce((m, p) => Math.max(m, p.order || 0), 0) + 1;
  boards = { ...boards, [id]: first }; pageDocs = pageDocs.concat({ id, name, order, color });
  put('board/' + id, first); put('pages/' + id, { name, order, color });
  openPage(id);
}
function removePage(id) {
  const list = pages(), at = list.findIndex((p) => p.id === id); if (at < 0 || list.length < 2) return;
  const p = list[at], rows = allApps.filter((a) => pageOf(a) === id), ids = new Set(rows.map((a) => a.id)), cards = allItems.filter((k) => ids.has(k.app)), key = colsKey(id), saved = boards[key];
  const doc = { name: p.name, order: p.order || 0, ...(p.color && { color: p.color }) }, near = (list[at - 1] || list[at + 1]).id;
  cards.forEach((k) => drop('items/' + k.id)); rows.forEach((a) => drop('apps/' + a.id)); if (saved) drop('board/' + key);
  if (id === MAIN) put('pages/' + id, { ...doc, gone: true }); else drop('pages/' + id);
  pageDocs = pageDocs.filter((x) => x.id !== id).concat(id === MAIN ? { id, ...doc, gone: true } : []);
  if (page === id) openPage(near);
  say(`${p.name} removed` + (rows.length ? ` with everything on it` : ''), () => {
    if (saved) { put('board/' + key, saved); boards = { ...boards, [key]: saved }; }
    rows.forEach((a) => put('apps/' + a.id, bare(a))); cards.forEach((k) => put('items/' + k.id, bare(k)));
    put('pages/' + id, doc); pageDocs = pageDocs.filter((x) => x.id !== id).concat({ id, ...doc });
    commit(); openPage(id); close('tab-' + id);
  });
}
// Removes a column. Its items are kept: they go to the column beside it, whose title is focused next.
function removeCol(id) {
  const before = kept().slice(), at = before.indexOf(id), to = before[at - 1] ?? before[at + 1];
  if (at < 0 || to === undefined) return;
  const moved = items.filter((k) => stage(k) === id), name = colName(id), toName = colName(to), end = {}, on = page;
  moved.slice().sort(byOrder).forEach((k) => { end[k.app] = (end[k.app] ?? cell(k.app, to).at(-1)?.order ?? 0) + 1; patch('items/' + k.id, { stage: to, order: end[k.app] }); });
  saveCols({ order: before.filter((x) => x !== id) });
  const n = moved.filter((k) => apps.some((a) => a.id === k.app)).length;
  say(`${name} removed` + (n ? `. Its ${n === 1 ? 'item' : n + ' items'} moved to ${toName}.` : ''), () => {
    saveCols({ order: before }, on); moved.forEach((k) => allItems.some((x) => x.id === k.id) && patch('items/' + k.id, { stage: k.stage, order: k.order }));
  });
  return 'head-' + to;
}
function moveCol(id, to) {
  const ids = kept().slice(), at = ids.indexOf(id);
  if (at < 0 || to < 0 || to >= ids.length || to === at) return;
  ids.splice(to, 0, ids.splice(at, 1)[0]); saveCols({ order: ids });
}
function remove(k) { drop('items/' + k.id); say('Item deleted', () => put('items/' + k.id, bare(k))); }
function addItem(key, title) {
  const cut = key.lastIndexOf('-'), app = key.slice(0, cut), s = +key.slice(cut + 1);
  if (!title || !colIds().includes(s) || !apps.some((a) => a.id === app)) return false;
  put('items/' + newId(), { app, stage: s, title, note: '', order: (cell(app, s).at(-1)?.order ?? 0) + 1 });
  return true;
}
function edit(e, field) { commit(); ui.note = false; ui.edit = e; ui.draft = {}; draw(true, field); }
function move(id, app, s, order) {
  const k = items.find((x) => x.id === id); if (!k) return;
  const there = cell(app, s).filter((x) => x.id !== id);
  patch('items/' + id, { app, stage: s, order: order ?? (there.length ? there[there.length - 1].order + 1 : 1) });
}

/* ---------- actions ---------- */
const acts = {
  page: (d) => { if (d.id === page && !readOnly) return edit({ kind: 'page', id: d.id }, 'page-' + d.id); commit(); openPage(d.id); close('tab-' + d.id); },
  newPage: () => { const id = newId(); edit({ kind: 'page', id, fresh: true }, 'page-' + id); },
  pageColor: (d) => {
    const id = ui.edit?.kind === 'page' && ui.edit.id, own = pages().find((p) => p.id === id); if (!id || readOnly) return;
    if (own) (pageDocs.some((p) => p.id === id) ? patch : put)('pages/' + id, { name: own.name, order: own.order || 0, color: d.hue });
    ui.draft.pageColor = d.hue; draw(true);
  },
  delPage: (d) => { if (!isEdit('page', d.id)) commit(); removePage(d.id); close('tab-' + page); },
  newApp: () => edit({ kind: 'newApp' }, 'an-new'),
  col: (d) => edit({ kind: 'col', id: +d.i }, 'col-' + d.i),
  paint: (d) => { ui.draft.color = d.hue; draw(true); },
  newCol: () => { const id = Math.max(Date.now(), ...kept().map((x) => x + 1)); edit({ kind: 'col', id, fresh: true }, 'col-' + id); },
  delCol: (d) => { if (!isEdit('col', +d.i)) commit(); close(removeCol(+d.i)); },
  app: (d) => edit({ kind: 'app', id: d.id }, 'an-' + d.id),
  add: (d) => edit({ kind: 'add', id: d.id }, 'add-' + d.id),
  item: (d) => edit({ kind: 'item', id: d.id }, 'it-' + d.id),
  open: (d) => { ui.open = ui.open === d.id ? null : d.id; draw(true); },
  step: (d) => {
    const k = items.find((x) => x.id === d.id), to = k && near(stage(k), +d.by);
    if (to !== undefined) move(d.id, k.app, to);
  },
  cancel: () => cancel(),
  undo: () => { const u = undo; toast.hidden = true; undo = null; if (u) u(); },
  note: () => { ui.note = true; draw(true, 'in-' + ui.edit.id); },
  delItem: (d) => { const k = items.find((x) => x.id === d.id); if (!k) return; if (!isEdit('item', d.id)) commit(); close(); remove(k); },
  delApp: (d) => {
    const a = apps.find((x) => x.id === d.id); if (!a) return;
    const mine = items.filter((k) => k.app === a.id);
    ui.edit = null; ui.draft = {};
    mine.forEach((k) => drop('items/' + k.id)); drop('apps/' + a.id); draw(true);
    say(mine.length ? `Item and its ${mine.length} card${mine.length > 1 ? 's' : ''} deleted` : 'Item deleted', () => { put('apps/' + a.id, bare(a)); mine.forEach((k) => put('items/' + k.id, bare(k))); });
  }
};
function cancel() {
  const e = ui.edit; if (!e) return;
  close({ page: e.fresh ? 'new-page' : 'tab-' + e.id, col: e.fresh ? 'new-col' : 'head-' + e.id, add: 'plus-' + e.id, item: 'card-' + e.id, app: 'app-' + e.id, newApp: 'new-app' }[e.kind]);
}
const saves = {
  page: () => { const e = ui.edit, typed = (ui.draft['page-' + e.id] ?? '').trim(); commit(); close(e.fresh && !typed ? 'new-page' : 'tab-' + page); },
  col: () => { const e = ui.edit, typed = (ui.draft['col-' + e.id] ?? '').trim(), next = commit(); close(next || (e.fresh && !typed ? 'new-col' : 'head-' + e.id)); },
  add: () => {
    const key = ui.edit.id, title = (ui.draft['add-' + key] ?? '').trim();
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
    const nid = newId();
    put('apps/' + nid, { page, name, status, color, order: nextOrder() });
    close('plus-' + nid + '-' + colIds()[0]);
  }
};
document.addEventListener('click', (e) => { const b = e.target.closest('[data-do]'); if (b && (db || b.dataset.do === 'undo')) acts[b.dataset.do](b.dataset); });
document.addEventListener('submit', (e) => {
  e.preventDefault(); const kind = e.target.dataset.form;
  if (db && saves[kind]) saves[kind]((id) => document.getElementById(id).value.trim());
});
document.addEventListener('pointerdown', () => { want = ''; }, true);
document.addEventListener('input', (e) => { if (e.target.id) ui.draft[e.target.id] = e.target.value; if (e.target.matches('.card textarea')) grow(e.target); });
document.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing && e.target.matches('.title')) { e.preventDefault(); e.target.form.requestSubmit(); } });
// With an item selected by keyboard, the left and right arrows move it between columns.
board.addEventListener('keydown', (e) => { const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (by && db && !readOnly && e.target.id.startsWith('card-')) { e.preventDefault(); acts.step({ id: e.target.dataset.id, by }); } });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !e.isComposing && ui.edit) { e.preventDefault(); cancel(); } });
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
const clearOver = () => document.querySelectorAll('.well.over').forEach((w) => w.classList.remove('over'));
board.addEventListener('dragstart', (e) => {
  const c = e.target.closest?.('[data-card]'); if (!c || readOnly) return;
  dragging = c.dataset.card; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', c.innerText.split('\n')[0]);
  setTimeout(() => c.classList.add('drag'));
});
board.addEventListener('dragover', (e) => {
  const w = dragging && colDrag === null && e.target.closest('.well'); if (!w) return clearOver();
  e.preventDefault(); if (!w.classList.contains('over')) { clearOver(); w.classList.add('over'); }
});
board.addEventListener('drop', (e) => {
  const w = dragging && colDrag === null && e.target.closest('.well'); if (!w) return;
  e.preventDefault();
  const id = dragging, app = w.dataset.app, s = +w.dataset.stage, there = cell(app, s).filter((k) => k.id !== id);
  const at = there.findIndex((k) => { const r = document.getElementById('card-' + k.id)?.closest('.card').getBoundingClientRect(); return r && e.clientY < r.top + r.height / 2; });
  dragging = null; clearOver();
  move(id, app, s, at < 0 ? undefined : at === 0 ? there[0].order - 1 : (there[at - 1].order + there[at].order) / 2);
  draw(true);
});
// Column titles: drag one onto another, or press the arrow keys on it.
let colDrag = null;
const clearHeads = () => heads.querySelectorAll('.over').forEach((h) => h.classList.remove('over'));
heads.addEventListener('dragstart', (e) => { const h = e.target.closest?.('[data-col]'); if (!h || readOnly || !db) return; colDrag = +h.dataset.col; dragging = 'col'; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', colName(colDrag)); });
heads.addEventListener('dragover', (e) => { const h = colDrag !== null && e.target.closest('[data-col]'); clearHeads(); if (h) { e.preventDefault(); if (+h.dataset.col !== colDrag) h.classList.add('over'); } });
heads.addEventListener('drop', (e) => { const h = colDrag !== null && e.target.closest('[data-col]'); if (!h) return; e.preventDefault(); const id = colDrag; colDrag = dragging = null; moveCol(id, kept().indexOf(+h.dataset.col)); draw(true); });
heads.addEventListener('dragend', () => { colDrag = dragging = null; clearHeads(); if (pending) draw(true); });
heads.addEventListener('keydown', (e) => { const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (by && db && !readOnly && e.target.id.startsWith('head-')) { e.preventDefault(); const id = +e.target.dataset.i; moveCol(id, kept().indexOf(id) + by); } });
board.addEventListener('dragend', () => { dragging = null; clearOver(); document.querySelector('.card.drag')?.classList.remove('drag'); if (pending) draw(true); });

// The board never shows a scroll bar. When its columns don't all fit, it moves sideways by swipe, by dragging an empty part
// with the mouse, or with the wheel: over the column titles, or anywhere if the page itself has nothing to scroll.
const wide = $('#wide');
wide.addEventListener('wheel', (e) => {
  const page = document.scrollingElement;
  if (e.ctrlKey || e.shiftKey || wide.scrollWidth <= wide.clientWidth || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;
  if (page.scrollHeight > page.clientHeight && !e.target.closest('#heads')) return;
  e.preventDefault(); wide.scrollLeft += e.deltaY * (e.deltaMode ? 30 : 1);
}, { passive: false });
let pan = null;
wide.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'mouse' && e.button === 0 && wide.scrollWidth > wide.clientWidth && !e.target.closest('button,input,textarea,.card,.head,form')) pan = { x: e.clientX, left: wide.scrollLeft };
});
document.addEventListener('pointermove', (e) => { if (pan) { wide.scrollLeft = pan.left + pan.x - e.clientX; getSelection().removeAllRanges(); } });
for (const t of ['pointerup', 'pointercancel']) document.addEventListener(t, () => { pan = null; });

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
  try { ({ db, notice } = await window.openStore()); } catch (e) { $('#say').textContent = 'Your board could not be opened: ' + (e?.message ?? e); return; }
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
  if (notice) say(notice);
}
boot();
}
