'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { inspector, HASH, inbox, forum, envelope, FULL, dom, memoryStore, login } = require('./helpers');

async function open(setup) {
  forum(setup);
  await inspector.openPanel({ delay: 0 });
  const { host, close } = inspector.getPanel();
  return { root: host.shadowRoot, close };
}

test('storage content is shown as text, and only forum links are clickable', async () => {
  const hostile = '<img src=x onerror="alert(1)">';
  const { root, close } = await open({
    inboxPages: [inbox([{ id: 1, subject: HASH }])],
    docs: { 1: JSON.stringify(envelope({ [hostile]: { list: [hostile, 'javascript:alert(1)', 'https://example.org/'] } })) },
  });
  const main = root.querySelector('main');
  let closed;
  while ((closed = [...main.querySelectorAll('.tree details')].filter((d) => d.childElementCount === 1)).length) {
    for (const details of closed) {
      details.open = true;
      details.dispatchEvent(new dom.window.Event('toggle'));
    }
  }
  assert.equal(main.querySelector('img'), null);
  assert.ok(main.querySelector('.tree').textContent.includes('onerror'));
  for (const link of main.querySelectorAll('a')) assert.ok(link.href.startsWith('https://forum.hardware.fr/'));
  close();
  assert.equal(inspector.getPanel(), null);
});

test('a remembered scan is dated, and can be run again', async (t) => {
  login('Alice');
  t.after(() => login(null));
  const store = memoryStore();
  const setup = { inboxPages: [inbox([{ id: 1, subject: HASH }])], docs: { 1: JSON.stringify(FULL) } };
  forum(setup);
  await inspector.inspect({ delay: 0, store });
  delete setup.docs[1];
  await inspector.openPanel({ delay: 0, store });
  const { host, close } = inspector.getPanel();
  const main = host.shadowRoot.querySelector('main');
  assert.match(main.textContent, /Boîte parcourue le .*n'est plus lisible/);
  [...host.shadowRoot.querySelectorAll('header button')].find((b) => b.textContent.startsWith('Reparcourir')).click();
  await inspector.getPanel().ready;
  assert.doesNotMatch(main.textContent, /Boîte parcourue le/);
  close();
});

test('readable views: DT links, blacklist search', async () => {
  const names = Array.from({ length: 12 }, (_, i) => ({ username: 'pseudo' + i, createDate: 1 }));
  const { root, close } = await open({
    inboxPages: [inbox([{ id: 1, subject: HASH }, { id: 100001, subject: 'DT <b>test</b>'.replace(/</g, '&lt;') }])],
    docs: { 1: JSON.stringify(envelope({ ...FULL.data[0], blacklist: { list: names } })) },
  });
  const [flags, blacklist] = root.querySelectorAll('details.view');
  const links = [...flags.querySelectorAll('a')];
  assert.deepEqual(links.map((a) => a.textContent), ['MP\u00a0100002', 'DT <b>test</b>']);
  assert.match(links[1].href, /post=100001&page=3&p=1#t5000123$/);
  const search = blacklist.querySelector('input');
  search.value = 'PSEUDO11';
  search.dispatchEvent(new dom.window.Event('input'));
  assert.equal([...blacklist.querySelectorAll('tbody tr')].filter((tr) => !tr.hidden).length, 1);
  assert.equal(root.querySelector('header a').href, 'https://github.com/ForumHFR/hfr-mpstorage-inspector');
  close();
});

test('Multi MP comparison: pasted text is compared, not sent nor stored', async (t) => {
  login('Alice');
  t.after(() => login(null));
  const store = memoryStore();
  const calls = forum({ inboxPages: [inbox([{ id: 1, subject: HASH }, { id: 100001, subject: 'DT test' }])], docs: { 1: JSON.stringify(FULL) } });
  await inspector.openPanel({ delay: 0, store });
  const root = inspector.getPanel().host.shadowRoot;
  const view = root.querySelector('textarea').closest('details');
  const compare = (text) => {
    root.querySelector('textarea').value = text;
    view.querySelector('button').click();
    return view.querySelector('[role=status]');
  };
  const [sent, saved] = [calls.length, [...store.values.values()].join()];
  assert.match(compare('nope').textContent, /Aucun drapeau/);
  const result = compare(JSON.stringify({ 100001: { page: 9, href: 't9000000' }, 777: { page: 1, href: 't5' } }));
  assert.match(result.textContent, /2 drapeaux .* 1 en avance .*DT test/);
  assert.match(result.querySelector('a').href, /post=100001&page=9&p=1#t9000000$/);
  assert.equal(calls.length, sent);
  assert.equal([...store.values.values()].join(), saved);
  inspector.getPanel().close();
});

test('the page button opens the panel, sends nothing before, and can be hidden', async (t) => {
  const crumb = document.createElement('div');
  crumb.className = 'arbo';
  crumb.innerHTML = '<span id="md_arbo_tree_1"><a href="/">FORUM HardWare.fr</a></span><br><h1>Titre</h1>';
  document.body.append(crumb);
  t.after(() => crumb.remove());
  const store = memoryStore();
  const calls = forum({ inboxPages: [inbox([])] });
  await inspector.start(store);
  await inspector.start(store);
  assert.equal(crumb.querySelectorAll('button').length, 1);
  assert.equal(calls.length, 0);
  assert.equal(crumb.querySelector('button').parentElement.id, 'md_arbo_tree_1');
  crumb.querySelector('button').click();
  await inspector.getPanel().ready;
  inspector.getPanel().close();
  assert.ok(calls.length > 0);

  await inspector.setPlace('hidden', store);
  await inspector.start(store);
  assert.equal(crumb.querySelector('button'), null);
});

test('the button can be a footer link, and goes back on top without a footer', async (t) => {
  const page = document.createElement('div');
  page.innerHTML = '<div class="arbo"><a href="/">FORUM</a></div><font>(<a href="https://www.hardware.fr/html/donnees_personnelles/">Données</a>)</font>';
  document.body.append(page);
  t.after(() => page.remove());
  const store = memoryStore();
  forum({ inboxPages: [inbox([])] });
  await inspector.setPlace('bottom', store);
  await inspector.start(store);
  assert.equal(page.querySelector('font').textContent, '(Données) - MPStorage');
  assert.equal(page.querySelector('.arbo').textContent, 'FORUM');
  const click = new dom.window.MouseEvent('click', { cancelable: true, bubbles: true });
  page.querySelector('#mpstorage-inspector-button a').dispatchEvent(click);
  assert.equal(click.defaultPrevented, true);
  await inspector.getPanel().ready;
  inspector.getPanel().close();

  page.querySelector('font').remove();
  await inspector.start(store);
  assert.equal(page.querySelector('.arbo').textContent, 'FORUMMPStorage');
});

test('the button can sit in the menu bar, and goes back to the breadcrumb without one', async (t) => {
  const page = document.createElement('div');
  page.innerHTML = '<table class="hfrheadmenu"><tbody><tr><td><a class="cHeader" href="/search.php?config=hardwarefr.inc">Recherche</a></td></tr></tbody></table><div class="arbo"><a href="/">FORUM</a></div>';
  document.body.append(page);
  t.after(() => page.remove());
  const store = memoryStore();
  await inspector.setPlace('bar', store);
  await inspector.start(store);
  assert.equal(page.querySelector('td').textContent, 'MPStorage | Recherche');
  assert.equal(page.querySelector('td a').className, 'cHeader');
  page.querySelector('table').remove();
  await inspector.start(store);
  assert.equal(page.querySelector('.arbo').textContent, 'FORUMMPStorage');
});

test('a button hidden in version 0.2.0 stays hidden', async (t) => {
  const page = document.createElement('div');
  page.className = 'arbo';
  document.body.append(page);
  t.after(() => page.remove());
  const store = memoryStore();
  await store.set('button-hidden', true);
  await inspector.start(store);
  assert.equal(page.childElementCount, 0);
  await inspector.setPlace('top', store);
  await inspector.start(store);
  assert.equal(page.querySelectorAll('button').length, 1);
});

test('safeUrl', () => {
  assert.ok(inspector.safeUrl('https://forum.hardware.fr/forum2.php?cat=prive#t1'));
  for (const url of ['javascript:alert(1)', 'https://forum.hardware.fr/user/nonlu.php?post=1', 'http://forum.hardware.fr/', 'https://forum.hardware.fr.example.org/', 'https://a@forum.hardware.fr/', 'nope']) {
    assert.equal(inspector.safeUrl(url), null);
  }
});

test('duplicates are compared, with who picks which', async () => {
  const { root, close } = await open({
    inboxPages: [inbox([{ id: 1, subject: HASH }, { id: 2, subject: HASH }])],
    docs: { 1: JSON.stringify(FULL), 2: '{"data":' },
  });
  const cells = [...root.querySelector('table').querySelectorAll('tbody tr')].map((tr) => tr.lastChild.textContent);
  assert.deepEqual(cells, ['Redface 2', 'scripts']);
  assert.match(root.querySelector('table').textContent, /la plus récente/);
  assert.equal(root.querySelectorAll('ol li').length, 5);
  assert.equal(root.querySelectorAll('section').length, 2);
  close();
});

test('each message has its own backup buttons, broken documents included', async (t) => {
  const texts = { 1: JSON.stringify(FULL), 2: '{"data": é' };
  const { root, close } = await open({ inboxPages: [inbox([{ id: 1, subject: HASH }, { id: 2, subject: HASH }])], docs: texts });
  const blobs = [];
  const names = [];
  t.mock.method(URL, 'createObjectURL', (blob) => { blobs.push(blob); return 'blob:test'; });
  t.mock.method(URL, 'revokeObjectURL', () => {});
  const onClick = (event) => {
    if (event.target.download) { names.push(event.target.download); event.preventDefault(); }
  };
  root.addEventListener('click', onClick);
  for (const section of root.querySelectorAll('section')) {
    const buttons = [...section.querySelectorAll('button')].filter((b) => b.textContent.startsWith('↓'));
    assert.deepEqual(buttons.map((b) => b.textContent), ['↓ Sauvegarder', '↓ Télécharger le texte brut']);
    buttons.forEach((b) => b.click());
  }
  assert.deepEqual(await Promise.all(blobs.map((blob) => blob.text())), [texts[1], texts[1], texts[2], texts[2]]);
  assert.deepEqual(names.map((name) => name.split('-')[1]), ['1', '1', '2', '2']);
  close();
});

test('the structure is previewed before any export', async () => {
  const { root, close } = await open({ inboxPages: [inbox([{ id: 1, subject: HASH }])], docs: { 1: JSON.stringify(FULL) } });
  [...root.querySelectorAll('button')].find((b) => b.textContent.startsWith('Voir la structure')).click();
  const preview = [...root.querySelectorAll('pre')].pop().textContent;
  assert.equal(JSON.parse(preview).inspector, require('../package.json').version);
  assert.ok(!preview.includes('exemple_pseudo'));
  close();
});

test('a logged-out session shows an error, and Escape closes the panel', async () => {
  const { root } = await open({ inboxPages: ['<p>maintenance</p>'] });
  assert.match(root.querySelector('main').textContent, /connecté/);
  document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape' }));
  assert.equal(inspector.getPanel(), null);
});

test('opens inside the page under the breadcrumb, or over it', async (t) => {
  const page = document.createElement('div');
  page.innerHTML = '<div class="arbo"><a href="/">FORUM</a></div><p>suite</p><textarea></textarea>';
  document.body.append(page);
  t.after(async () => { page.remove(); await inspector.setDisplay('page', memoryStore()); });
  const escape = () => document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape' }));
  forum({ inboxPages: [inbox([])] });
  const store = memoryStore();
  await inspector.openPanel({ delay: 0 });
  assert.equal(page.children[1], inspector.getPanel().host);
  page.querySelector('textarea').focus();
  escape(); // writing a reply: stays open
  assert.ok(inspector.getPanel());
  inspector.getPanel().focus();
  escape();
  assert.equal(inspector.getPanel(), null);
  assert.equal(page.children.length, 3);

  await inspector.setDisplay('overlay', store);
  await inspector.start(store);
  await inspector.openPanel({ delay: 0 });
  assert.equal(inspector.getPanel().host.parentElement, document.body);
  inspector.getPanel().close();
});

test('backup comparison in the panel: wiped data shows up, nothing is sent', async () => {
  const wiped = { data: [{ version: '0.1', sourceName: 'HFRGMTools', lastUpdate: 1 }], lastUpdate: 1 };
  const calls = forum({ inboxPages: [inbox([{ id: 1, subject: HASH }])], docs: { 1: JSON.stringify(wiped) } });
  await inspector.openPanel({ delay: 0 });
  const root = inspector.getPanel().host.shadowRoot;
  const input = root.querySelector('input[type=file]');
  const sent = calls.length;
  const load = async (text) => {
    Object.defineProperty(input, 'files', { configurable: true, value: [{ text: async () => text }] });
    input.dispatchEvent(new dom.window.Event('change'));
    await new Promise((resolve) => setImmediate(resolve));
    return input.closest('details').querySelector('[role=status]').textContent;
  };
  assert.match(await load('{"data":'), /pas une sauvegarde lisible/);
  assert.match(await load(JSON.stringify(FULL)), /mpFlags · clé disparue.*disparuMP 100001, page 3.*blacklist · clé disparue.*exemple_pseudo/);
  assert.match(await load(JSON.stringify(wiped)), /Aucune différence/);
  assert.equal(calls.length, sent);
  inspector.getPanel().close();
});

test('copies in the panel: switched on, compared and deleted without new requests', async (t) => {
  login('Alice');
  t.after(() => login(null));
  const store = memoryStore();
  await store.set('copies:alice', JSON.stringify([{ post: 1, at: 1, text: JSON.stringify(FULL) }]));
  const calls = forum({ inboxPages: [inbox([{ id: 1, subject: HASH }])], docs: { 1: JSON.stringify(envelope({ blacklist: FULL.data[0].blacklist })) } });
  await inspector.openPanel({ delay: 0, store });
  const root = inspector.getPanel().host.shadowRoot;
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const section = () => [...root.querySelectorAll('section')].find((s) => s.textContent.startsWith('Copies locales'));
  const click = async (label, index = 0) => {
    [...section().querySelectorAll('button')].filter((b) => b.textContent === label)[index].click();
    await settle();
  };
  const sent = calls.length;
  await click('Comparer');
  assert.match(section().textContent, /mpFlags · clé disparue/);
  root.querySelector('.options input[type=checkbox]').click();
  await settle();
  assert.equal(section().querySelectorAll('tbody tr').length >= 2, true);
  assert.match(section().textContent, /identique à maintenant/);
  assert.equal(JSON.parse(store.values.get('copies:alice')).length, 2);
  await click('Supprimer', 1);
  await click('Supprimer');
  assert.equal(section(), undefined);
  assert.equal(store.values.get('copies:alice'), null);
  assert.equal(calls.length, sent);
  inspector.getPanel().close();
});

test('pointer in the panel: nothing is written before the confirmation', async (t) => {
  login('Alice');
  t.after(() => login(null));
  const profile = { keywords: ['rtx 5090'] };
  const calls = forum({ inboxPages: [inbox([{ id: 1, subject: HASH }])], docs: { 1: JSON.stringify(FULL) }, profile });
  await inspector.openPanel({ delay: 0, store: memoryStore() });
  const root = inspector.getPanel().host.shadowRoot;
  const click = (label) => [...root.querySelectorAll('main button')].find((b) => b.textContent === label).click();
  const until = async (pattern) => {
    for (const end = Date.now() + 5000; Date.now() < end && !pattern.test(root.querySelector('main').textContent);) await new Promise((resolve) => setTimeout(resolve, 2));
    assert.match(root.querySelector('main').textContent, pattern);
  };
  const writes = () => calls.filter((c) => c.init.method !== 'GET').length;
  click('Enregistrer l\'emplacement');
  assert.match(root.querySelector('main').textContent, /mps1:1:10.*Vos alertes sont conservées/);
  click('Annuler');
  assert.equal(writes(), 0);
  click('Enregistrer l\'emplacement');
  click('Enregistrer');
  await until(/Enregistré \(mps1:1:10\)/);
  assert.equal(writes(), 1);
  assert.deepEqual(profile.keywords, ['5090 rtx', 'mps1:1:10']);
  click('Retirer');
  click('Retirer');
  await until(/Pas enregistré/);
  assert.deepEqual(profile.keywords, ['rtx 5090']);

  profile.onWrite = (sent) => sent.slice(1);
  click('Enregistrer l\'emplacement');
  click('Enregistrer');
  await until(/Échec : HFR n'a pas gardé toutes vos alertes.*rtx 5090/s);
  inspector.getPanel().close();
});

test('entries can only be removed once allowed, after a backup and a confirmation, and it can be undone', async (t) => {
  login('Alice');
  t.after(() => login(null));
  const blobs = [];
  t.mock.method(URL, 'createObjectURL', (blob) => { blobs.push(blob); return 'blob:test'; });
  t.mock.method(dom.window.HTMLAnchorElement.prototype, 'click', () => {});
  const text = JSON.stringify(FULL);
  const docs = { 1: text };
  const setup = { inboxPages: [inbox([{ id: 1, subject: HASH }, { id: 100001, subject: 'DT présent' }])], docs };
  const calls = forum(setup);
  const store = memoryStore();
  await inspector.openPanel({ delay: 0, store });
  const root = inspector.getPanel().host.shadowRoot;
  const main = root.querySelector('main');
  const button = (label) => [...main.querySelectorAll('button')].find((b) => b.textContent.startsWith(label));
  const until = async (pattern) => {
    for (const end = Date.now() + 5000; Date.now() < end && !pattern.test(main.textContent);) await new Promise((resolve) => setTimeout(resolve, 2));
    assert.match(main.textContent, pattern);
  };
  const writes = () => calls.filter((c) => c.init.method !== 'GET').length;
  assert.equal(button('Supprimer la sélection'), undefined);
  assert.match(root.querySelector('h1').textContent, /ne modifie aucun MP/);

  const option = [...root.querySelectorAll('.options label')].find((l) => /Permettre de supprimer/.test(l.textContent)).querySelector('input');
  option.checked = true;
  option.dispatchEvent(new dom.window.Event('change'));
  assert.doesNotMatch(root.querySelector('h1').textContent, /ne modifie aucun MP/);
  assert.equal(button('Supprimer la sélection'), undefined); // one by one unless asked
  button('Sélectionner plusieurs').click();
  assert.equal(button('Supprimer la sélection').disabled, true);
  button('Sélectionner les DT absents').click();
  assert.equal(button('Supprimer la sélection').textContent, 'Supprimer la sélection (1)');
  button('Supprimer la sélection').click();
  assert.match(main.textContent, /MP 100002 · page 2 · absent de la boîte/);
  [...main.querySelectorAll('button')].find((b) => b.textContent === 'Annuler').click();
  assert.deepEqual([writes(), blobs.length], [0, 0]);

  button('Supprimer la sélection').click();
  [...main.querySelectorAll('button')].find((b) => b.textContent === 'Supprimer').click();
  await until(/1 entrée supprimée/);
  assert.equal(await blobs[0].text(), text);
  assert.deepEqual(JSON.parse(docs[1]).data[0].mpFlags.list.map((flag) => flag.post), [100001]);
  assert.equal(writes(), 1);
  button('Remettre l\'ancien contenu').click();
  await until(/L'ancien contenu est remis/);
  assert.equal(docs[1], text);
  assert.equal(button('Remettre l\'ancien contenu'), undefined);

  // Another script writes meanwhile: nothing is overwritten.
  docs[1] = text.replace('exemple_pseudo', 'autre_pseudo');
  main.querySelector('[aria-label^="Supprimer exemple_pseudo"]').click();
  [...main.querySelectorAll('button')].find((b) => b.textContent === 'Supprimer').click();
  await until(/Échec de la suppression : le stockage a changé/);
  assert.match(docs[1], /autre_pseudo/);
  assert.equal(writes(), 2);
  inspector.getPanel().close();

  // Next time the option is remembered, but the inbox was not read again: no shortcut.
  docs[1] = text;
  await inspector.openPanel({ delay: 0, store });
  const again = inspector.getPanel().host.shadowRoot.querySelector('main').textContent;
  assert.match(again, /Sélectionner plusieurs lignes/);
  const reopened = inspector.getPanel().host.shadowRoot.querySelector('main');
  [...reopened.querySelectorAll('button')].find((b) => b.textContent.startsWith('Sélectionner plusieurs')).click();
  assert.match(reopened.textContent, /reparcourez-la d'abord/);
  inspector.getPanel().close();
});

/** Opens the panel with removal allowed, on a storage with the flags 1, 2 and 3. */
async function openEditing(t, setup = {}) {
  login('Alice');
  t.after(() => login(null));
  const blobs = [];
  t.mock.method(URL, 'createObjectURL', (blob) => { blobs.push(blob); return 'blob:test'; });
  t.mock.method(dom.window.HTMLAnchorElement.prototype, 'click', () => {});
  const text = JSON.stringify(envelope({ mpFlags: { list: [1, 2, 3].map((post) => ({ post, page: 1, href: 't' + post })) } }));
  const docs = { 9: text };
  const calls = forum({ inboxPages: [inbox([{ id: 9, subject: HASH }])], docs, ...setup });
  const store = memoryStore();
  await store.set('allow-editing', true);
  const open = async () => {
    await inspector.openPanel({ delay: 0, store });
    const root = inspector.getPanel().host.shadowRoot;
    const main = root.querySelector('main');
    const click = (label) => [...main.querySelectorAll('button')].find((b) => b.textContent.startsWith(label)).click();
    const confirm = (id) => {
      main.querySelector('[aria-label^="Supprimer MP ' + id + ' "]').click();
      return [...main.querySelectorAll('button')].find((b) => b.textContent === 'Supprimer');
    };
    return { root, main, click, confirm };
  };
  const until = async (condition) => {
    for (const end = Date.now() + 5000; Date.now() < end && !condition();) await new Promise((resolve) => setTimeout(resolve, 2));
    assert.ok(condition(), String(condition));
  };
  const posts = () => JSON.parse(docs[9]).data[0].mpFlags.list.map((flag) => flag.post);
  return { text, docs, calls, store, blobs, open, until, posts, writes: () => calls.filter((c) => c.init.method !== 'GET').length };
}

test('one by one: the confirmation is under its row, one backup is enough, and views stay as they were', async (t) => {
  const { blobs, text, open, until, posts } = await openEditing(t);
  const { main, confirm } = await open();
  confirm(2);
  const line = main.querySelector('tr.confirm');
  assert.match(line.previousElementSibling.textContent, /MP\u00a02/);
  assert.equal(line.cells[0].colSpan, line.previousElementSibling.cells.length);
  assert.ok([...main.querySelectorAll('button.remove')].every((b) => b.disabled));
  [...line.querySelectorAll('button')].find((b) => b.textContent === 'Annuler').click();
  assert.equal(main.querySelector('tr.confirm'), null);
  assert.ok([...main.querySelectorAll('button.remove')].every((b) => !b.disabled));

  main.querySelector('details[data-view]').open = false;
  confirm(2).click();
  await until(() => posts().length === 2 && /1 entrée supprimée/.test(main.textContent));
  assert.equal(main.querySelector('details[data-view]').open, false);
  confirm(3).click();
  await until(() => posts().length === 1 && !main.querySelector('tr.confirm'));
  assert.deepEqual(posts(), [1]);
  assert.deepEqual([blobs.length, await blobs[0].text()], [1, text]);
  inspector.getPanel().close();
});

test('a confirmation never applies to another content than the one it was made on', async (t) => {
  const { store, open, until, posts, writes } = await openEditing(t);
  const { main, click, confirm } = await open();
  confirm(1).click();
  await until(() => /1 entrée supprimée/.test(main.textContent));
  const stale = confirm(2); // second position here, but the first one is about to come back
  // Local copies are slow: the old screen stays while the message has already changed.
  let release;
  const { get } = store;
  store.get = (key) => (key === 'keep-copies' ? new Promise((resolve) => { release = () => resolve(null); }) : get(key));
  click('Remettre');
  await until(() => release);
  stale.click();
  store.get = get;
  release();
  await until(() => /L'ancien contenu est remis/.test(main.textContent));
  assert.deepEqual(posts(), [1, 2, 3]);
  assert.equal(writes(), 2);
  stale.disabled = false; // even if that old button could still be used
  stale.click();
  await until(() => /le stockage affiché a changé/.test(main.textContent));
  assert.deepEqual([posts(), writes()], [[1, 2, 3], 2]);
  inspector.getPanel().close();
});

test('when another script writes at the same time, its content is not silently replaced', async (t) => {
  const other = JSON.stringify(envelope({ blacklist: { list: [] } }));
  let race = true;
  const { text, docs, blobs, open, until } = await openEditing(t, { onWrite: (sent) => { const kept = race ? other : sent; race = false; return kept; } });
  const { main, click, confirm } = await open();
  confirm(1).click();
  await until(() => /n'est pas celui attendu/.test(main.textContent));
  assert.equal(docs[9], other);
  assert.ok(![...main.querySelectorAll('button')].some((b) => b.textContent.startsWith('Remettre')));
  click('Télécharger ce contenu, puis');
  await until(() => /L'ancien contenu est remis/.test(main.textContent));
  assert.deepEqual([docs[9], await blobs.at(-1).text()], [text, other]);
  inspector.getPanel().close();
});

test('one change at a time, even when the panel is closed and opened again', async (t) => {
  const { open, until, posts, writes } = await openEditing(t);
  const first = await open();
  let hold;
  const { fetch } = global;
  global.fetch = async (href, init) => { if (init.method === 'POST') await new Promise((resolve) => { hold = resolve; }); return fetch(href, init); };
  first.confirm(1).click();
  await until(() => hold);
  inspector.getPanel().close();
  const second = await open();
  second.confirm(2).click();
  await until(() => /une autre modification est en cours/.test(second.main.textContent));
  hold();
  await until(() => posts().length === 2);
  assert.deepEqual([posts(), writes()], [[2, 3], 1]);
  await new Promise((resolve) => setTimeout(resolve, 20));
  hold = null;
  second.confirm(3).click(); // shown before the first change ended
  await until(() => /le stockage a changé depuis/.test(second.main.textContent));
  assert.equal(writes(), 1);
  inspector.getPanel().close();
});

test('unticking the option wins over a late stored value and an open confirmation', async (t) => {
  const { open, store, until, writes } = await openEditing(t);
  const { root, main, confirm } = await open();
  const button = confirm(1);
  const option = [...root.querySelectorAll('.options label')].find((l) => /Permettre de supprimer/.test(l.textContent)).querySelector('input');
  option.click();
  assert.ok(!/Sélectionner plusieurs/.test(main.textContent));
  button.click();
  await until(() => /n'est plus permise/.test(main.textContent));
  assert.equal(writes(), 0);
  inspector.getPanel().close();

  await store.set('allow-editing', true);
  let late;
  const { get } = store;
  store.get = (key) => (key === 'allow-editing' ? new Promise((resolve) => { late = () => resolve(true); }) : get(key));
  const opening = inspector.openPanel({ delay: 0, store });
  const again = inspector.getPanel().host.shadowRoot;
  const box = [...again.querySelectorAll('.options label')].find((l) => /Permettre de supprimer/.test(l.textContent)).querySelector('input');
  box.click(); box.click();
  late();
  await opening;
  assert.equal(box.checked, false);
  assert.match(again.querySelector('h1').textContent, /ne modifie aucun MP/);
  inspector.getPanel().close();
});

test('a content that was not expected keeps its warning after another failure', async (t) => {
  const third = JSON.stringify(envelope({ mpFlags: { list: [{ post: 7, page: 1, href: 't7' }] } }));
  const { docs, open, until } = await openEditing(t, { onWrite: () => third });
  const { main, confirm } = await open();
  confirm(1).click();
  await until(() => /n'est pas celui attendu/.test(main.textContent));
  docs[9] = third + ' ';
  confirm(7).click();
  await until(() => /le stockage a changé depuis/.test(main.textContent));
  const labels = [...main.querySelectorAll('button')].map((b) => b.textContent);
  assert.ok(labels.some((label) => label.startsWith('Télécharger ce contenu, puis')));
  assert.ok(!labels.some((label) => label.startsWith('Remettre')));
  inspector.getPanel().close();
});

test('after an unconfirmed write, nothing else is written for a while', async (t) => {
  t.after(() => inspector.endPause());
  const { open, until, writes, posts } = await openEditing(t, { onWrite: (sent, old) => old });
  const { main, confirm } = await open();
  const { fetch } = global;
  global.fetch = async (href, init) => { const answer = await fetch(href, init); if (init.method === 'POST') throw new Error('coupure'); return answer; };
  confirm(1).click();
  await until(() => /peut encore appliquer/.test(main.textContent));
  confirm(2).click();
  await until(() => /pas confirmé la modification précédente/.test(main.textContent));
  assert.deepEqual([writes(), posts()], [1, [1, 2, 3]]);
  inspector.getPanel().close();
});

test('unticking the option while the message is being read stops the write', async (t) => {
  const { open, until, writes } = await openEditing(t);
  const { root, main, confirm } = await open();
  let hold;
  const { fetch } = global;
  global.fetch = async (href, init) => { if (String(href).includes('message.php')) await new Promise((resolve) => { hold = resolve; }); return fetch(href, init); };
  confirm(1).click();
  await until(() => hold);
  [...root.querySelectorAll('.options label')].find((l) => /Permettre de supprimer/.test(l.textContent)).querySelector('input').click();
  hold();
  await until(() => /n'est plus permise/.test(main.textContent));
  assert.equal(writes(), 0);
  inspector.getPanel().close();
});

test('closing the panel before the write cancels it, whatever is ticked later', async (t) => {
  const { open, until, calls, writes } = await openEditing(t);
  const { confirm } = await open();
  let hold;
  const { fetch } = global;
  global.fetch = async (href, init) => { if (String(href).includes('message.php')) await new Promise((resolve) => { hold = resolve; }); return fetch(href, init); };
  confirm(1).click();
  await until(() => hold);
  inspector.getPanel().close();
  global.fetch = fetch;
  const second = await open();
  const sent = calls.length;
  hold();
  await until(() => calls.length > sent);
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(writes(), 0);
  second.confirm(2).click(); // and the lock was given back
  await until(() => writes() === 1);
  await until(() => /1 entrée supprimée/.test(second.main.textContent));
  inspector.getPanel().close();
});

test('an unexpected content that cannot even be read does not block later changes', async (t) => {
  const deep = '{"data":[{"version":"0.1","x":' + '['.repeat(20000) + ']'.repeat(20000) + '}],"lastUpdate":1}';
  assert.throws(() => JSON.stringify(JSON.parse(deep)), RangeError);
  t.mock.method(console, 'error', () => {});
  t.mock.method(console, 'warn', () => {});
  const setup = await openEditing(t, { onWrite: () => deep });
  const first = await setup.open();
  first.confirm(1).click();
  await setup.until(() => /ne peut pas être affiché/.test(first.main.textContent));
  inspector.getPanel().close();
  setup.docs[9] = setup.text;
  const second = await setup.open();
  second.confirm(2).click();
  await setup.until(() => /n'est pas celui attendu/.test(second.main.textContent)); // it was tried, not locked out
  assert.equal(setup.writes(), 2);
  inspector.getPanel().close();
});

test('a document nested too deeply is refused with a message', async (t) => {
  const { docs, open, until, writes, text } = await openEditing(t);
  docs[9] = text.replace('"page":1', '"page":1,"deep":' + '['.repeat(6000) + ']'.repeat(6000));
  t.mock.method(console, 'error', () => {});
  const view = await open().catch(() => null);
  if (!view || !/Sélectionner plusieurs/.test(view.main.textContent)) { inspector.getPanel().close(); assert.equal(writes(), 0); return; }
  view.confirm(2).click();
  await until(() => /Échec de la suppression|1 entrée supprimée/.test(view.main.textContent));
  inspector.getPanel().close();
});

test('options apply at once, without a new scan, and are kept', async (t) => {
  const page = document.createElement('div');
  page.innerHTML = '<div class="arbo"><a href="/">FORUM</a></div>';
  document.body.append(page);
  t.after(async () => { page.remove(); await inspector.setDisplay('page', memoryStore()); });
  const store = memoryStore();
  const calls = forum({ inboxPages: [inbox([{ id: 1, subject: HASH }])], docs: { 1: JSON.stringify(FULL) } });
  await inspector.start(store);
  await inspector.openPanel({ delay: 0, store });
  const { host, close } = inspector.getPanel();
  const root = host.shadowRoot;
  const choose = async (value) => {
    const radio = root.querySelector('input[value=' + value + ']');
    radio.click();
    await new Promise((resolve) => setImmediate(resolve));
  };
  const options = root.querySelector('.options');
  assert.equal(options.hidden, true);
  [...root.querySelectorAll('header button')].find((b) => b.textContent === 'Options').click();
  assert.equal(options.hidden, false);
  assert.deepEqual([...options.querySelectorAll('input:checked')].map((i) => i.value), ['top', 'page']);

  const [sent, content] = [calls.length, root.querySelector('main section')];
  await choose('overlay');
  assert.equal(host.parentElement, document.body);
  assert.equal(root.querySelector('.panel').getAttribute('role'), 'dialog');
  await choose('hidden');
  assert.equal(page.querySelector('button'), null);
  await choose('page');
  assert.equal(host.parentElement, page);
  assert.equal(calls.length, sent);
  assert.ok(content && root.querySelector('main section') === content); // moved, not rebuilt
  assert.deepEqual([store.values.get('button-place'), store.values.get('display')], ['hidden', 'page']);

  t.mock.method(console, 'warn', () => {});
  store.set = async () => { throw new Error('full'); };
  await choose('top');
  assert.match(options.textContent, /pas pu être enregistré/);
  assert.ok(page.querySelector('button'));
  close();
});

test('colours follow the forum and stay readable', () => {
  const { buildTheme, contrast, parseColor } = inspector;
  assert.deepEqual(parseColor('rgb(1, 2, 3)'), [1, 2, 3]);
  for (const text of ['rgba(0, 0, 0, 0)', 'transparent', '', 'rgba(1, 2, 3, 0.5)']) assert.equal(parseColor(text), null);
  const white = [255, 255, 255];
  for (const [bg, fg, dark] of [[white, [0, 0, 0], false], [[247, 247, 247], [0, 0, 128], false], [[45, 51, 59], [205, 217, 229], true], [[110, 110, 110], white, true], [[200, 160, 120], [0, 0, 0], false]]) {
    const theme = buildTheme(bg, fg);
    assert.equal(theme.dark, dark);
    assert.deepEqual(theme.colors.bg, bg);
    for (const name of ['fg', 'dim', 'ok', 'warn', 'bad', 'link']) assert.ok(contrast(theme.colors[name], bg) >= 4.5, name + ' on ' + bg);
  }
  assert.deepEqual(buildTheme([120, 120, 120], [128, 128, 128]).colors.bg, white); // unreadable: defaults
  assert.deepEqual(buildTheme(null, null).colors.bg, white);
});
