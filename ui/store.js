'use strict';
// The board's documents, kept in memory here and saved by the Rust side (src-tauri/src/store.rs).
// A document is a plain object at a path such as "items/abc". Changes made in the same moment are sent as one batch, which is saved whole or not at all.
window.openStore = async () => {
  const invoke = window.__TAURI__?.core?.invoke;
  if (!invoke) throw new Error('open it with the Pure app, not in a browser.');
  const docs = new Map(), listeners = new Map();
  let batch = null, saving = 0, stale = false, ready = false;

  const list = (name, remote) => ({ remote, docs: [...docs].filter(([path]) => path.startsWith(name + '/')).map(([path, data]) => ({ id: path.slice(name.length + 1), data: () => data })) });
  const tell = (names, remote = false) => names.forEach((name) => listeners.get(name)?.forEach((next) => next(list(name, remote))));
  const put = (path, data) => { if (data) docs.set(path, data); else docs.delete(path); };
  // Changes from another Mac. While something of ours is being saved, it is not clear here which is newer, so ask again afterwards.
  await window.__TAURI__.event.listen('board-changed', ({ payload }) => {
    if (!ready || saving || batch) { stale = true; return; }
    payload.forEach(({ path, data }) => put(path, data));
    tell(new Set(payload.map(({ path }) => path.split('/')[0])), true);
  });
  const reload = async () => {
    stale = false;
    const { docs: fresh } = await invoke('load_board');
    if (saving || batch) { stale = true; return; }
    docs.clear();
    Object.entries(fresh).forEach(([path, data]) => put(path, data));
    tell([...listeners.keys()], true);
  };
  window.reloadBoard = reload; // after the Rust side has changed the board by itself
  // Changes from another Mac can arrive while the board is being opened, so it is read after the listening starts.
  const { docs: saved, notice } = await invoke('load_board');
  Object.entries(saved).forEach(([path, data]) => put(path, data));
  ready = true;
  if (stale) await reload();
  const flush = async () => {
    const { ops, before, names } = batch;
    batch = null;
    tell(names);
    saving += 1;
    try { await invoke('save_changes', { changes: ops }); } catch (e) {
      // Not saved: show what is really stored again.
      before.forEach((data, path) => put(path, data));
      tell(names);
      throw e;
    } finally {
      saving -= 1;
      if (stale && !saving && !batch) reload();
    }
  };
  const change = (path, data) => {
    batch ??= { ops: [], before: new Map(), names: new Set(), done: Promise.resolve().then(flush) };
    if (!batch.before.has(path)) batch.before.set(path, docs.get(path));
    batch.ops.push({ path, data: data ?? null });
    batch.names.add(path.split('/')[0]);
    put(path, data);
    return batch.done;
  };
  const db = {
    doc: (path) => ({
      set: async (data) => change(path, { ...data }),
      update: async (data) => { if (docs.has(path)) await change(path, { ...docs.get(path), ...data }); },
      delete: async () => change(path, null),
    }),
    collection: (name) => ({
      onSnapshot: (next) => { listeners.set(name, [...(listeners.get(name) ?? []), next]); next(list(name)); },
    }),
  };
  // The notes' images, each a file of its own that never changes. The window keeps the ones it has shown.
  const shown = new Map(), KINDS = { jpg: 'jpeg', png: 'png', gif: 'gif', webp: 'webp' };
  const keep = (id, bytes) => { if (!shown.has(id)) shown.set(id, URL.createObjectURL(new Blob([bytes], { type: 'image/' + KINDS[id.split('.')[1]] }))); return shown.get(id); };
  const pictures = {
    known: (id) => shown.get(id),
    url: async (id) => shown.get(id) ?? keep(id, new Uint8Array(await invoke('load_image', { id }))),
    save: async (blob) => { const bytes = new Uint8Array(await blob.arrayBuffer()), id = await invoke('save_image', bytes); keep(id, bytes); return id; },
    open: (url) => invoke('open_link', { url }),
    arrived: (next) => window.__TAURI__.event.listen('images-arrived', next), // from another Mac
  };
  return { db, notice, pictures };
};
