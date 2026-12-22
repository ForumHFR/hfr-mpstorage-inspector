'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { inspector, HASH, inbox, forum, envelope, FULL, LOGGED_OUT, T, memoryStore, login } = require('./helpers');

const run = () => inspector.inspect({ delay: 0 });
const messages = (storage, level) => storage.findings.filter((f) => f.level === level).map((f) => f.message).join('\n');
const healthOf = (text) => ({ findings: inspector.health(text, inspector.parseEnvelope(text)) });

// ---------------------------------------------------------------- inbox

test('finds the storage on page 2 and reads the whole inbox', async () => {
  const calls = forum({
    inboxPages: [
      inbox([{ id: 1, to: 'Alice' }], { pages: [2, 3] }),
      inbox([{ id: 2, subject: HASH }], { pages: [1, 3] }),
      inbox([{ id: 3 }], { pages: [1, 2] }),
    ],
    docs: { 2: JSON.stringify(FULL) },
  });
  const report = await run();
  assert.equal(report.scan.complete, true);
  assert.equal(report.scan.pagesRead, 3);
  assert.deepEqual(report.storages.map((s) => s.row.id), [2]);
  assert.deepEqual(report.storages[0].value, FULL);
  assert.equal(report.storages[0].row.date, '19-06-2026 à 13:28');
  assert.deepEqual(report.others.map((r) => r.id), [3]);
  assert.equal(calls.filter((c) => c.url.pathname === '/forum1.php').length, 4);
});

test('duplicates on one page: the library takes the last, Redface 2 the first', async () => {
  forum({
    inboxPages: [inbox([{ id: 1, subject: HASH }, { id: 2, subject: HASH }])],
    docs: { 1: JSON.stringify(FULL), 2: JSON.stringify(envelope({}, { sourceName: 'HFRGMTools' })) },
  });
  const { storages, picks } = await run();
  assert.deepEqual(storages.map((s) => s.signature), ['used', 'new']);
  assert.equal(picks.library.id, 2);
  assert.equal(picks.redface2.id, 1);
});

test('duplicates on two pages: both take the first page', async () => {
  forum({
    inboxPages: [inbox([{ id: 1, subject: HASH }], { pages: [2] }), inbox([{ id: 2, subject: HASH }])],
    docs: { 1: '{}', 2: '{}' },
  });
  const { storages, picks } = await run();
  assert.equal(storages.length, 2);
  assert.equal(picks.library.id, 1);
  assert.equal(picks.redface2.id, 1);
});

test('a failed page makes the scan incomplete, and later pages are still read', async () => {
  forum({
    inboxPages: [inbox([{ id: 1 }], { pages: [2, 3] }), 503, inbox([{ id: 3, subject: HASH }])],
    docs: { 3: '{}' },
  });
  const { scan, storages } = await run();
  assert.equal(scan.complete, false);
  assert.deepEqual(scan.failed, [2]);
  assert.equal(storages.length, 1);
});

test('an empty page that the pager announced is reported, not taken for the end', async () => {
  forum({ inboxPages: [inbox([{ id: 1 }], { pages: [2, 3] }), inbox([]), inbox([{ id: 3 }])] });
  const { scan } = await run();
  assert.deepEqual(scan.failed, [2]);
  assert.equal(scan.rows.length, 2);
});

test('stops after three failures in a row', async () => {
  const calls = forum({ inboxPages: [inbox([{ id: 1 }], { pages: [2, 50] }), 503, 503, 503, 503] });
  const { scan } = await run();
  assert.equal(calls.length, 4);
  assert.match(scan.stopped, /503/);
});

test('logged out, or blocked: an error, never "no storage"', async () => {
  forum({ inboxPages: [LOGGED_OUT] });
  await assert.rejects(run(), /connecté/);
  forum({ inboxPages: [403] });
  await assert.rejects(run(), /403/);
});

test('an empty inbox is a complete scan', async () => {
  forum({ inboxPages: [inbox([])] });
  const { scan, storages } = await run();
  assert.equal(scan.complete, true);
  assert.equal(storages.length, 0);
});

test('storages the library cannot see are explained', async () => {
  forum({
    inboxPages: [
      inbox([{ id: 1, subject: ' ' + HASH }, { id: 2, subject: HASH, title: '' }], { pages: [2], scrambled: true }),
      inbox([{ id: 3, subject: HASH }]),
    ],
    docs: { 1: '{}', 2: '{}', 3: '{}' },
  });
  const { storages, picks } = await run();
  assert.match(storages[0].blindSpot, /titre/);
  assert.match(storages[1].blindSpot, /titre/);
  assert.match(storages[2].blindSpot, /page 2 .* page 1/);
  assert.equal(picks.library, null);
  assert.equal(picks.redface2.id, 1);
});

test('someone else\'s message is reported as unreadable, not as an empty document', async () => {
  forum({ inboxPages: [inbox([{ id: 1, subject: HASH, to: 'Mallory' }])] });
  const { storages } = await run();
  assert.equal(storages[0].text, undefined);
  assert.match(storages[0].error, /autre auteur/);
});

test('entities in the edit form are decoded', async () => {
  const text = JSON.stringify(envelope({ x: { note: 'a & b "c" <d> éàç &amp;' } }));
  forum({ inboxPages: [inbox([{ id: 1, subject: HASH }])], docs: { 1: text } });
  assert.equal((await run()).storages[0].text, text);
});

test('cancelling stops the requests', async () => {
  const controller = new AbortController();
  const calls = forum({ inboxPages: [inbox([{ id: 1 }], { pages: [2] }), inbox([{ id: 2 }])] });
  const pending = inspector.inspect({ delay: 5, signal: controller.signal });
  setTimeout(() => controller.abort(), 0);
  await assert.rejects(pending);
  assert.ok(calls.length <= 1);
});

// ---------------------------------------------------------------- memory

test('the second run only reads the remembered messages, with fresh content', async (t) => {
  login('Alice');
  t.after(() => login(null));
  const store = memoryStore();
  const inboxPages = [inbox([{ id: 1, subject: HASH }, { id: 2 }, { id: 3, to: 'Bob', subject: 'privé' }])];
  forum({ inboxPages, docs: { 1: '{}' } });
  assert.equal((await inspector.inspect({ delay: 0, store })).scannedAt, null);
  const saved = [...store.values.values()].join();
  assert.doesNotMatch(saved, /Bob|privé/); // other conversations are not kept

  let calls = forum({ inboxPages, docs: { 1: JSON.stringify(FULL) } });
  const again = await inspector.inspect({ delay: 0, store });
  assert.deepEqual(calls.map((c) => c.url.pathname), ['/forum2.php', '/message.php']);
  assert.ok(again.scannedAt);
  assert.deepEqual(again.storages[0].value, FULL);
  assert.deepEqual(again.others.map((r) => r.id), [2]);
  assert.equal(again.picks.library.id, 1);
  assert.ok(![...store.values.values()].join().includes('exemple_pseudo'));

  calls = forum({ inboxPages: [inbox([{ id: 1, subject: HASH }, { id: 9, subject: HASH }])], docs: { 1: '{}', 9: '{}' } });
  assert.equal((await inspector.inspect({ delay: 0, store, rescan: true })).storages.length, 2);
  assert.equal((await inspector.inspect({ delay: 0, store })).storages.length, 2);
});

test('memory belongs to one account, and "nothing found" is not remembered', async (t) => {
  t.after(() => login(null));
  const store = memoryStore();
  const scans = async (rows) => {
    const calls = forum({ inboxPages: [inbox(rows)], docs: { 1: '{}' } });
    await inspector.inspect({ delay: 0, store });
    return calls.some((c) => c.url.pathname === '/forum1.php');
  };
  login('Alice');
  assert.equal(await scans([{ id: 5 }]), true);
  assert.equal(await scans([{ id: 1, subject: HASH }]), true);
  assert.equal(await scans([]), false);
  login('Bob');
  assert.equal(await scans([{ id: 1, subject: HASH }]), true);
  login(null);
  assert.equal(await scans([{ id: 1, subject: HASH }]), true);
  assert.equal(await scans([{ id: 1, subject: HASH }]), true);
});

test('broken memory or storage falls back to a full scan', async (t) => {
  login('Alice');
  t.after(() => login(null));
  t.mock.method(console, 'warn', () => {});
  forum({ inboxPages: [inbox([{ id: 1, subject: HASH }])], docs: { 1: '{}' } });
  const broken = { get: async () => '{"format":2}', set: async () => { throw new Error('full'); } };
  assert.equal((await inspector.inspect({ delay: 0, store: broken })).storages.length, 1);
});

// ---------------------------------------------------------------- health

test('a healthy document has no warning', () => {
  const findings = inspector.health(JSON.stringify(FULL), { ok: true, value: FULL }, T);
  assert.deepEqual(findings.filter((f) => f.level === 'warn' || f.level === 'bad'), []);
  assert.match(messages({ findings }, 'info'), /DTCloud_GM · 26\/01\/2020 01:53/);
});

test('truncated, broken, blank: reset ahead', () => {
  const text = JSON.stringify(FULL);
  assert.match(messages(healthOf(text.slice(0, 200)), 'bad'), /troncature probable[\s\S]*Remise à zéro imminente/);
  const broken = text.replace('"lastUpdate":', '"lastUpdate"');
  assert.equal(inspector.parseEnvelope(broken).truncated, false);
  assert.ok(broken.includes(inspector.parseEnvelope(broken).excerpt));
  assert.match(messages(healthOf(broken), 'bad'), /JSON invalide/);
  assert.doesNotMatch(messages(healthOf('{"data":[],"note":"a " & b"}'), 'bad'), /troncature/); // unescaped quote
  assert.match(messages(healthOf(''), 'bad'), /vide[\s\S]*Remise à zéro/);
  assert.match(messages(healthOf('null'), 'bad'), /Remise à zéro/);
});

test('missing lastUpdate means reset; data without 0.1 means crash', () => {
  assert.match(messages(healthOf(JSON.stringify(envelope({}, { lastUpdate: undefined }))), 'bad'), /Remise à zéro/);
  const v2 = healthOf(JSON.stringify({ data: [{ version: '0.2' }], lastUpdate: T }));
  assert.match(messages(v2, 'bad'), /Aucune entrée 0\.1/);
  assert.doesNotMatch(messages(v2, 'bad'), /Remise à zéro/);
  assert.match(messages(v2, 'info'), /0\.2/);
  assert.match(messages(healthOf(JSON.stringify({ data: {}, lastUpdate: T })), 'bad'), /pas une liste/);
});

test('signatures', () => {
  assert.equal(inspector.signature(envelope({}, { sourceName: 'HFRGMTools' })), 'new');
  assert.equal(inspector.signature(JSON.parse(JSON.stringify(envelope({}, { sourceName: undefined })))), 'reset');
  assert.equal(inspector.signature(FULL), 'used');
  assert.equal(inspector.signature({ data: [] }), 'unknown');
});

test('size above the Redface 2 limit', () => {
  assert.match(messages(healthOf(JSON.stringify(envelope({ x: 'é'.repeat(33000) }))), 'warn'), /64 Kio/);
});

test('inventory names the scripts behind each key', () => {
  const items = inspector.inventory({ ...FULL.data[0], truc: [1], constructor: 1 });
  assert.deepEqual(items.map((i) => [i.key, i.tools.length, i.count]),
    [['mpFlags', 3, 2], ['blacklist', 2, 1], ['truc', 0, 1], ['constructor', 0, null]]);
});

test('stale reading positions are reported, stale settings are not', () => {
  const day = 24 * 3600 * 1000;
  const warnings = (value, now) => messages({ findings: inspector.health(JSON.stringify(value), { ok: true, value }, now) }, 'warn');
  assert.equal(warnings(FULL, T + 29 * day), '');
  assert.match(warnings(FULL, T + 130 * day), /positions de lecture .* 26\/01\/2020 .*il y a 4 mois/);
  assert.equal(warnings(envelope({ blacklist: FULL.data[0].blacklist }), T + 900 * day), '');
  assert.deepEqual(inspector.inventory(FULL.data[0], T + day).map((i) => i.age), ['il y a 1 jour', 'il y a 1 jour']);
  assert.equal(inspector.inventory(FULL.data[0], T - day)[0].age, ''); // a clock in the future proves nothing
});

// ---------------------------------------------------------------- views

const flag = (post, page, message, uri) => ({ post, page, href: 't' + message, p: '1', ...(uri && { uri }) });
const link = (post, page, message) => `https://forum.hardware.fr/forum2.php?config=hfr.inc&cat=prive&post=${post}&page=${page}&p=1#t${message}`;

test('consistent positions have no problem', () => {
  const [a, b] = inspector.decodeFlags({ list: [flag(1, 3, 50, link(1, 3, 50)), flag(2, 1, 60)] }, { 1: 'Mon DT' });
  assert.deepEqual(a, { id: 1, page: 3, message: 50, title: 'Mon DT', problems: [], writer: 'DTCloud' });
  assert.deepEqual([b.title, b.writer, b.problems], [null, 'HFR4K', []]); // unknown title is not an absence
});

test('inconsistent positions are explained', () => {
  const problems = (list, threads) => inspector.decodeFlags({ list }, threads).map((item) => item.problems.join());
  assert.match(problems([flag(1, 1, 5), flag('1', 2, 6)])[0], /double/);
  assert.match(problems([flag(1, 1, 5), flag('1', 2, 6)])[1], /texte.*double/);
  for (const uri of [link(2, 1, 5), link(1, 2, 5), link(1, 1, 6), 'javascript:alert(1)', 'https://example.org/?post=1&page=1#t5']) {
    assert.match(problems([flag(1, 1, 5, uri)])[0], /mène ailleurs/, uri);
  }
  assert.match(problems([flag(1, null, 5)])[0], /page absente/);
  assert.match(problems([{ page: 1 }])[0], /numéro de MP absent.*message absent/);
  assert.match(problems([null, 'x'])[1], /illisible/);
  assert.match(problems([flag(1, 1, 5)], { 1: null })[0], /absent de votre boîte/);
  assert.equal(inspector.decodeFlags({ list: 'x' }), null);
  assert.equal(inspector.decodeFlags(null), null);
});

test('Multi MP flags: the value alone, the whole storage, or a string', () => {
  const flags = { 7: flag(7, 2, 70, link(7, 2, 70)), 8: null };
  const expected = [{ id: 7, page: 2, message: 70 }];
  for (const value of [flags, { 'hfr-multimp-flags': flags, 'hfr-multimp-signatures': {} }, { 'hfr-multimp-flags': JSON.stringify(flags) }, JSON.stringify(flags)]) {
    assert.deepEqual(inspector.parseMultiMp(JSON.stringify(value)), expected);
  }
  for (const text of ['', 'nope', '[]', '{}', 'null', '{"hfr-multimp-flags":3}', '{"a":{"page":1}}', JSON.stringify(FULL)]) {
    assert.equal(inspector.parseMultiMp(text), null, text);
  }
});

test('Multi MP comparison: who is ahead, using messages before pages', () => {
  const local = [[1, 5, 50], [2, 1, 10], [3, 2, 30], [4, 9, 90], [6, 4, null]].map(([id, page, message]) => ({ id, page, message }));
  const shared = { list: [flag(1, 5, 40), flag('1', 1, 5), flag(2, 1, 20), flag(3, 3, 30), flag(5, 1, 1), flag(6, 3, 60), null] };
  const rows = inspector.compareWithMultiMp(local, shared);
  assert.deepEqual(rows.map((r) => [r.id, r.state]),
    [[6, 'multimp-ahead'], [1, 'multimp-ahead'], [4, 'multimp-only'], [2, 'shared-ahead'], [5, 'shared-only'], [3, 'same']]);
  assert.equal(rows[1].shared.message, 40); // the furthest of two shared entries
  assert.ok(inspector.compareWithMultiMp(local, undefined).every((r) => r.state === 'multimp-only'));
});

test('DT titles come from the inbox, are remembered, and absences need a full scan', async (t) => {
  login('Alice');
  t.after(() => login(null));
  const store = memoryStore();
  const docs = { 1: JSON.stringify(FULL) };
  const rows = [{ id: 1, subject: HASH }, { id: 100001, subject: 'DT test', to: 'Bob' }];
  forum({ inboxPages: [inbox(rows)], docs });
  const first = await inspector.inspect({ delay: 0, store });
  assert.deepEqual(first.threads, { 100001: 'DT test', 100002: null });
  assert.deepEqual((await inspector.inspect({ delay: 0, store })).threads, first.threads);

  forum({ inboxPages: [inbox(rows, { pages: [2] }), 503], docs });
  assert.deepEqual((await inspector.inspect({ delay: 0, store, rescan: true })).threads, { 100001: 'DT test' });
});

test('blacklist: sorted, duplicates by case, odd entries kept', () => {
  const items = inspector.decodeBlacklist({ list: [{ username: 'zoe', createDate: T }, { username: 'Bob\u200b' }, 3, { username: 'bob ' }] });
  assert.deepEqual(items.map((i) => [i.key, i.duplicate]), [['bob', true], ['bob', true], ['zoe', false], [null, false]]);
  assert.match(items[2].date, /26\/01\/2020/);
  assert.equal(inspector.decodeBlacklist([]), null);
});

test('bookmarks: newest first, duplicates, odd entries', () => {
  const mark = (numreponse, extra) => ({ numreponse, post: '100', cat: '13', author: 'a', label: 'l' + numreponse, createDate: T, ...extra });
  const items = inspector.decodeBookmarks({ list: [mark(1), mark(2, { createDate: T + 1 }), mark(1), mark(3, { cat: null }), 'x'] });
  assert.deepEqual(items.map((i) => [i.label, i.cat, i.duplicate]), [['l2', 13, false], ['l1', 13, true], ['l1', 13, true], ['l3', null, false], [null, null, false]]);
  assert.equal(inspector.decodeBookmarks({}), null);
});

test('super-favourites: both lists, category only from bookmarks', () => {
  const items = inspector.decodeSuperFavs({ list: [5, 6], hideableList: [6, null] }, { list: [{ post: '5', cat: '13' }] });
  assert.deepEqual(items.map((i) => [i.id, i.cat, i.hideable, i.both]), [[5, 13, false, false], [6, null, false, true], [6, null, true, true], [null, null, true, false]]);
  assert.equal(inspector.decodeSuperFavs(3), null);
  assert.deepEqual(inspector.decodeSuperFavs({}), []);
});

test('settings: state, valid colours only, other values', () => {
  const rows = inspector.decodeSettings({ egoQuote: { active: true, color: '#DCF3F2', wholePost: false }, oemMP: { active: false, number: 3 }, egoPost: { color: 'red;x:url(//a)' }, truc: { active: true }, superFavs: { settings: { active: true } } });
  assert.deepEqual(rows.map((r) => [r.name, r.active, r.colors.length, r.others.length]),
    [['egoQuote', true, 1, 1], ['egoPost', null, 0, 1], ['oemMP', false, 0, 1], ['superFavs', true, 0, 0]]);
});

test('backup comparison: items added, moved and lost', () => {
  const copy = (value) => JSON.parse(JSON.stringify(value));
  const before = copy(FULL.data[0]);
  const after = copy(before);
  assert.deepEqual(inspector.diffEntries(before, after), []);
  after.mpFlags.lastUpdate = T + 1; // a date alone is not a change
  after.mpFlags.list.reverse(); // nor is the order
  assert.deepEqual(inspector.diffEntries(before, after), []);

  after.mpFlags.list.find((f) => f.post === 100001).page = 4;
  after.mpFlags.list.push(flag(9, 1, 1));
  after.blacklist.list = [{ username: 'autre' }];
  after.egoPost = { active: true };
  after.truc = 1;
  const diff = Object.fromEntries(inspector.diffEntries(before, after).map((r) => [r.key, r]));
  const [flags] = diff.mpFlags.lists;
  assert.deepEqual([flags.added.length, flags.removed.length, flags.changed.length], [1, 0, 1]);
  assert.deepEqual([flags.changed[0][0][0].page, flags.changed[0][1][0].page], [3, 4]);
  assert.deepEqual([diff.blacklist.lists[0].removed[0].username, diff.blacklist.lists[0].added[0].username], ['exemple_pseudo', 'autre']);
  assert.deepEqual([diff.egoPost.state, diff.egoPost.fields[0]], ['added', ['active', undefined, true]]);
  assert.equal(diff.truc.state, 'added');
  assert.deepEqual(inspector.diffEntries(before, {}).map((r) => r.state), ['removed', 'removed']); // a wiped storage
});

// ---------------------------------------------------------------- local copies

test('copies: only on change, ten per message, last good one protected', () => {
  const good = JSON.stringify(FULL);
  let copies = inspector.addCopy([], { post: 1, at: 1, text: good });
  assert.equal(inspector.addCopy(copies, { post: 1, at: 2, text: good }), copies);
  copies = inspector.addCopy(copies, { post: 2, at: 3, text: good });
  for (let at = 4; at < 30; at++) copies = inspector.addCopy(copies, { post: 1, at, text: 'broken' + at });
  const own = copies.filter((c) => c.post === 1);
  assert.equal(own.length, 10);
  assert.deepEqual([own[0].at, own[9].at], [29, 1]); // the good copy outlives 26 broken ones
  assert.equal(copies.filter((c) => c.post === 2).length, 1);
  assert.deepEqual(copies.map((c) => c.at), copies.map((c) => c.at).sort((a, b) => b - a));

  const versions = Array.from({ length: 12 }, (_, i) => JSON.stringify(envelope({ x: i })));
  const all = versions.reduce((list, text, at) => inspector.addCopy(list, { post: 1, at, text }), []);
  assert.deepEqual(all.map((c) => c.at), [11, 10, 9, 8, 7, 6, 5, 4, 3, 2]);
});

test('copies are off by default, kept per account, and survive a failing store', async (t) => {
  t.after(() => login(null));
  const store = memoryStore();
  const read = async () => {
    forum({ inboxPages: [inbox([{ id: 1, subject: HASH }])], docs: { 1: JSON.stringify(FULL) } });
    return inspector.inspect({ delay: 0, store });
  };
  login('Alice');
  assert.equal((await read()).copies.length, 0);
  assert.ok(![...store.values.values()].join().includes('exemple_pseudo'));
  await store.set('keep-copies', true);
  assert.equal((await read()).copies.length, 1);
  assert.equal((await read()).copies.length, 1);
  await store.set('keep-copies', false);
  assert.equal((await read()).copies.length, 1); // still there to be downloaded or deleted
  login('Bob');
  assert.equal((await read()).copies.length, 0);

  t.mock.method(console, 'warn', () => {});
  await store.set('copies:bob', '{broken');
  const report = await read();
  assert.equal(report.copiesError, true);
  assert.equal(report.storages.length, 1);
  assert.equal(store.values.get('copies:bob'), '{broken'); // never overwritten when unreadable
});

test('positions written by Redface 2: relative link, right writer, right advice', () => {
  const item = (page) => ({ post: 42, page, href: 't5', uri: '/forum2.php?config=hfr.inc&cat=prive&post=42&page=2#t5', p: '1' });
  const read = (page) => inspector.decodeFlags({ list: [item(page)] }, { 42: 'DT' })[0];
  assert.deepEqual([read(2).writer, read(2).problems], ['Redface 2', []]);
  assert.deepEqual(read(3).problems, ['le lien enregistré mène ailleurs']);
  const doc = envelope({ mpFlags: { sourceName: 'Redface2', lastUpdate: T, list: [item(2)] } });
  assert.match(healthOf(JSON.stringify(doc)).findings.map((f) => f.advice || '').join(), /Redface 2 qui les a partagées/);
});

test('duplicates: empty ones, and the last written among those with data', () => {
  const storage = (id, doc) => ({ row: { id }, value: doc, entry: doc && doc.data[0] });
  const used = (lastUpdate) => envelope({ egoPost: { active: true } }, { lastUpdate });
  const sort = (...list) => inspector.sortDuplicates(list);
  assert.deepEqual(sort(storage(1, envelope({}, { lastUpdate: T + 9 })), storage(2, used(T)), storage(3, used(T + 1)), storage(4, null)), { empty: [1], latest: 3 });
  assert.equal(sort(storage(1, used(T)), storage(2, used(T))).latest, null); // a tie proves nothing
  assert.equal(sort(storage(1, used('hier')), storage(2, null)).latest, null);
});

test('serious problems come with advice', () => {
  const advice = (text) => healthOf(text).findings.filter((f) => f.advice).map((f) => f.advice).join();
  assert.match(advice('{"data":'), /téléchargez le texte brut/i);
  assert.match(advice(''), /plus rien à sauver/);
  assert.match(advice(JSON.stringify(envelope({}, { sourceName: undefined }))), /comparez-le/);
  assert.match(advice(JSON.stringify(FULL)), /DTCloud et HFR4K/);
});

// ---------------------------------------------------------------- structure export

test('the structure export carries no user data', () => {
  const secret = ['Pseudo_Secret', 'mon sujet', '7654321', 'valeur privée', 't5000123', 'exemple_pseudo', '100001', String(T)];
  const document = envelope({
    ...FULL.data[0],
    blacklist: { list: [{ username: 'exemple_pseudo', createDate: T, Pseudo_Secret: 1 }], Pseudo_Secret: { username: 'x' } },
    truc: { Pseudo_Secret: { 7654321: 'valeur privée' }, sourceName: 'mon sujet' },
    'mon sujet': 'valeur privée',
    __proto__x: 1,
  }, { Pseudo_Secret: 'valeur privée', sourceName: 'valeur privée' });
  const text = JSON.stringify(inspector.shapeOf(document, new Date(0)));
  for (const word of secret) assert.ok(!text.includes(word), word + ' leaked');
  assert.match(text, /"mpFlags"/);
  assert.match(text, /"truc"/);
  assert.match(text, /<autre>/);
});

test('the structure export shows mixed types and optional fields', () => {
  const shape = inspector.shapeOf(FULL).data[0].namespaces.find((n) => n.name === 'mpFlags').shape;
  const item = shape.keys.list.items;
  assert.equal(shape.keys.sourceName.value, 'DTCloud_GM');
  assert.equal(shape.keys.list.count, 2);
  assert.equal(item.keys.post.type, 'mixed');
  assert.equal(item.keys.uri.seen, 1);
  assert.equal(item.keys.href.seen, 2);
});

test('the structure export survives odd documents', () => {
  for (const value of [null, 1, [], {}, { data: 1 }, { data: [null, 'x', { version: { a: 1 } }] }, JSON.parse('{"__proto__":{"a":1},"data":[{"__proto__":2}]}')]) {
    assert.doesNotThrow(() => JSON.stringify(inspector.shapeOf(value)));
  }
});

// ---------------------------------------------------------------- read-only guard

test('hfrGet refuses any other page, and only ever sends GET', async () => {
  const calls = forum({ inboxPages: [inbox([{ id: 1, subject: HASH }])], docs: { 1: '{}' } });
  for (const target of ['bdd.php', 'user/nonlu.php', '../bdd.php', 'https://example.org/']) {
    await assert.rejects(inspector.hfrGet(target, {}), /refusé/);
  }
  assert.equal(calls.length, 0);
  await run();
  for (const { url, init } of calls) {
    assert.equal(url.origin, 'https://forum.hardware.fr');
    assert.equal(url.searchParams.get('cat'), 'prive');
    assert.equal(init.method, 'GET');
    assert.equal(init.redirect, 'error');
    assert.equal(init.body, undefined);
  }
});

test('the source has a single fetch and no write path', () => {
  const source = fs.readFileSync(path.join(__dirname, '../hfr-mpstorage-inspector.user.js'), 'utf8');
  assert.equal(source.match(/\bfetch\(/g).length, 1);
  assert.doesNotMatch(source, /bdd\.php|bddpost|nonlu|XMLHttpRequest|sendBeacon|WebSocket|\.submit\(|@require|@connect/i);
  assert.deepEqual(source.match(/\bmethod: .*/g), ["method: 'GET',"]);
  assert.doesNotMatch(source, /(inner|outer)HTML\s*=[^=]|insertAdjacentHTML|document\.write|\beval\(/);
});

test('version is the same everywhere', () => {
  const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  const { version } = JSON.parse(read('package.json'));
  const source = read('hfr-mpstorage-inspector.user.js');
  assert.ok(source.includes('// @version      ' + version + '\n'));
  assert.ok(source.includes("const VERSION = '" + version + "'"));
  assert.ok(source.includes('//   ' + version + ' - '));
  assert.ok(read('CHANGELOG.md').includes('## ' + version + ' '));
});
