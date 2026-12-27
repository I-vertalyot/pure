'use strict';
// The options menu: syncing with iCloud, the daily backup and updating the app.
if (window.__TAURI__) {
  const { core: { invoke }, event: { listen } } = window.__TAURI__;
  const $ = (id) => document.getElementById(id);
  const button = $('options-button'), menu = $('menu'), toggle = $('sync-switch'), update = $('update-button');
  const tell = (id, text, bad = false) => { $(id).textContent = text; $(id).classList.toggle('bad', bad); };

  const open = (yes) => { menu.hidden = !yes; button.setAttribute('aria-expanded', yes); };
  button.addEventListener('click', () => {
    open(menu.hidden);
    if (!menu.hidden) invoke('backup_state').then(showBackup);
  });
  document.addEventListener('pointerdown', (e) => { if (!menu.hidden && !e.target.closest('#options')) open(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !menu.hidden) { open(false); button.focus(); } });

  const showSync = ({ available, on, problem }) => {
    $('sync').hidden = !available;
    toggle.setAttribute('aria-checked', on);
    tell('sync-text', !on ? 'Off. Your board is only on this Mac.' : problem ?? 'On. Turn it on in Pure on your other Macs too.', Boolean(on && problem));
  };
  toggle.addEventListener('click', async () => {
    const on = toggle.getAttribute('aria-checked') !== 'true';
    toggle.disabled = true;
    try { showSync(await invoke('set_sync', { on })); } catch (e) { tell('sync-text', `That did not work: ${e}`, true); }
    toggle.disabled = false;
  });
  listen('sync-state', ({ payload }) => showSync(payload));
  invoke('sync_state').then(showSync);

  // Once a day, the board is saved to iCloud Drive as a PDF and as a file that can be restored.
  let backup = null;
  const showBackup = (state) => {
    backup = state;
    $('backup').hidden = !state.available;
    $('backup-switch').setAttribute('aria-checked', state.on);
    $('backup-when').hidden = !state.on;
    if (document.activeElement !== $('backup-time')) $('backup-time').value = state.time;
    $('restore-button').hidden = !state.saved;
    const last = state.saved ? ` Last saved ${state.saved}.` : '';
    tell('backup-text', !state.on ? 'Off. Turn it on on one Mac only.' + last : state.problem ?? `On. It is in iCloud Drive, in Pure, then Backup.${last}`, Boolean(state.on && state.problem));
  };
  const setBackup = async (on, time) => {
    $('backup-switch').disabled = true;
    if (on && !backup.on) tell('backup-text', 'Saving the first one');
    try { showBackup(await invoke('set_backup', { on, time })); } catch (e) { tell('backup-text', `That did not work: ${e}`, true); }
    $('backup-switch').disabled = false;
  };
  $('backup-switch').addEventListener('click', () => backup && setBackup(!backup.on, backup.time));
  $('backup-time').addEventListener('change', (e) => { if (e.target.value && e.target.value !== backup.time) setBackup(backup.on, e.target.value); });
  $('restore-button').addEventListener('click', () => {
    open(false);
    window.pure.ask('Restore from backup?', `Every page goes back to how it was on ${backup.saved}. Later changes are lost, also on your other Macs.`, async () => {
      try {
        const undo = await invoke('restore_backup');
        await window.reloadBoard();
        window.pure.say(undo.length ? 'Your board was restored' : 'Your board is already the same as the backup', undo.length ? async () => {
          try { await invoke('save_changes', { changes: undo }); } catch { window.pure.say('That could not be undone.'); }
          await window.reloadBoard();
        } : null);
      } catch (e) { window.pure.say(String(e)); }
    }, 'Restore');
  });
  listen('backup-state', ({ payload }) => showBackup(payload));
  invoke('backup_state').then(showBackup);

  // One press looks for a newer version, installs it and starts the app again.
  let version = '';
  const found = (next) => {
    update.textContent = `Update to ${next}`;
    update.classList.add('new');
    button.classList.add('new');
    button.setAttribute('aria-label', 'Options. An update is ready.');
  };
  update.addEventListener('click', async () => {
    update.disabled = true;
    tell('update-text', 'Looking for a newer version');
    try {
      await invoke('install_update'); // does not come back if it worked: the app restarts
      tell('update-text', `You have the newest version, ${version}.`);
    } catch (e) { tell('update-text', String(e), true); }
    update.disabled = false;
  });
  listen('update-progress', ({ payload }) => tell('update-text', payload < 100 ? `Downloading, ${payload}%` : 'Installing. Pure will open again by itself.'));
  invoke('app_version').then((v) => { version = v; tell('update-text', `Version ${v}`); });
  invoke('find_update').then((next) => { if (next) found(next); }).catch(() => { /* the button says why when it is pressed */ });
}
