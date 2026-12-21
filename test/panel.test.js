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
  host.shadowRoot.querySelector('header button').click();
  await inspector.getPanel().ready;
  assert.doesNotMatch(main.textContent, /Boîte parcourue le/);
  close();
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
  assert.equal(root.querySelectorAll('section').length, 2);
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
