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
    for (let i = 0; i < 50 && !pattern.test(root.querySelector('main').textContent); i++) await new Promise((resolve) => setImmediate(resolve));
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
