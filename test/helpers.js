'use strict';
const { JSDOM } = require('jsdom');

// The userscript reads these globals; the DOM shapes below follow real HFR pages, with made-up data.
const dom = new JSDOM('<!DOCTYPE html><body></body>', { url: 'https://forum.hardware.fr/' });
global.window = dom.window;
global.document = dom.window.document;
global.DOMParser = dom.window.DOMParser;
global.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);

const inspector = require('../hfr-mpstorage-inspector.user.js');
const HASH = inspector.STORAGE_HASH;

function escapeHtml(text) {
  return text.replace(/&/g, '&amp;').replace(/"/g, '&#034;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function row({ id, subject = 'Une conversation', to = 'MultiMP', title = 'Sujet n°' + id, date = '19-06-2026' }) {
  return `<tr class="sujet ligne_booleen"><td class="sujetCase1"></td>
    <td class="sujetCase3"><span class="red">[non lu]</span> <a href="/forum2.php?config=hfr.inc&amp;cat=prive&amp;post=${id}&amp;page=1" class="cCatTopic" title="${title}">${subject}</a></td>
    <td class="sujetCase6"><a class="Tableau">${to}</a></td>
    <td class="sujetCase9"><a class="Tableau">${date}&nbsp;à&nbsp;13:28<br /><b>quelqu_un</b></a></td></tr>`;
}

/** pages: numbers shown in the pager besides the current page. */
function inbox(rows, { pages = [], scrambled = false } = {}) {
  const links = pages.map((n) => (scrambled
    ? `<span class="md_cryptlink1F44">${n}</span>`
    : `<a href="/forum1.php?config=hfr.inc&amp;cat=prive&amp;page=${n}" class="cHeader">${n}</a>`)).join('&nbsp;');
  return `<table><tr class="cBackHeader fondForum1PagesHaut"><td><div class="left"><b>&nbsp;Page&nbsp;: </b><b>1</b>&nbsp;${links}</div>
    <div class="pagepresuiv">Page Suivante</div></td></tr>${rows.map(row).join('')}</table>`;
}

function thread(numreponse) {
  return `<table class="messagetable"><tr><td class="messCase1"><a name="t${numreponse}"></a></td></tr></table>
    <form name="hop"><textarea id="content_form" name="content_form"></textarea></form>`;
}

function editForm(numreponse, text, post = numreponse / 10, sujet = HASH) {
  return `<form name="hop" action="/bdd.php"><input type="hidden" name="numreponse" value="${numreponse}">
    <input type="hidden" name="post" value="${post}"><input type="hidden" name="sujet" value="${sujet}">
    <input type="hidden" name="cat" value="prive"><input type="hidden" name="hash_check" value="secret"><input name="pseudo" value="Alice">
    <input type="password" name="password" value="hunter2"><input type="checkbox" name="delete" value="1"><input type="checkbox" name="signature" value="1" checked>
    <input type="submit" name="submit" value="Valider">
    <textarea id="content_form" name="content_form">${escapeHtml(text)}</textarea></form>`;
}

const LOGGED_OUT = '<div class="hop">Désolé, vous ne faites pas partie des membres ayant accès à cette catégorie</div>';

/** What HFR does to keywords: cut at 25, words reordered, blank ones dropped. */
function storeKeywords(list) {
  return list.map((k) => k.slice(0, 25).split(/\s+/).reverse().join(' ').trim()).filter(Boolean);
}

function profileForm(keywords) {
  const field = (value, i) => `<input name="keyword_here_${i}" type="hidden" value="1"><input name="keyword${i}" value="${escapeHtml(value)}">`;
  return `<form action="/forum1.php"><input name="hash_check" value="wrong"></form>
    <form action="editprofil_validation.php?config=hfr.inc" method="post"><input type="hidden" name="hash_check" value="secret">${[...keywords, ''].map(field).join('')}</form>`;
}

/**
 * Fake forum. inboxPages: HTML, or a number for an HTTP error. docs: { [post]: storage text }.
 * onWrite: (sent text, old text) => what HFR stores.
 * profile: { keywords, onWrite } ; keywords null means logged out.
 */
function forum({ inboxPages, docs = {}, titles = {}, onWrite, addToForm = '', profile = { keywords: [] } }) {
  const calls = [];
  global.fetch = async (href, init) => {
    const url = new URL(href);
    calls.push({ url, init });
    let body;
    if (url.pathname === '/user/editprofil.php') {
      return { ok: true, status: 200, text: async () => (profile.keywords ? profileForm(profile.keywords) : LOGGED_OUT) };
    }
    if (url.pathname === '/bdd.php') {
      const post = init.body.get('post');
      const sent = init.body.get('content_form');
      docs[post] = onWrite ? onWrite(sent, docs[post]) : sent;
      return { ok: true, status: 200, text: async () => '<div class="hop">Votre message a été édité avec succès !</div>' };
    }
    if (url.pathname === '/user/editprofil_validation.php') {
      const sent = [...init.body].filter(([name]) => /^keyword\d+$/.test(name)).map(([, value]) => value);
      profile.keywords = storeKeywords(profile.onWrite ? profile.onWrite(sent) : sent);
      return { ok: true, status: 200, text: async () => '<div class="hop">Les modifications ont été effectuées avec succès !</div>' };
    }
    if (url.pathname === '/forum1.php') {
      body = inboxPages[Number(url.searchParams.get('page')) - 1];
      if (body === undefined) body = inbox([], { pages: [1, 10], scrambled: true });
    } else {
      const post = url.searchParams.get('post');
      const numreponse = Number(post) * 10;
      if (url.pathname === '/forum2.php') body = thread(numreponse);
      else body = docs[post] === undefined ? LOGGED_OUT : editForm(numreponse, docs[post], post, titles[post]).replace('</form>', addToForm + '</form>');
    }
    if (typeof body === 'number') return { ok: false, status: body };
    return { ok: true, status: 200, text: async () => body };
  };
  return calls;
}

/** Fake extension storage. */
function memoryStore() {
  const values = new Map();
  return { values, get: async (key) => values.get(key) ?? null, set: async (key, value) => { values.set(key, value); } };
}

function login(name) {
  dom.window.document.cookie = 'md_user=' + (name || '') + (name ? '' : '; max-age=0');
}

const T = 1580000000000;

function envelope(namespaces = {}, root = {}) {
  return {
    data: [{ version: '0.1', sourceName: 'HFRGMTools', lastUpdate: T, ...namespaces }],
    sourceName: 'DTCloud_GM',
    lastUpdate: T,
    ...root,
  };
}

const FULL = envelope({
  mpFlags: {
    sourceName: 'DTCloud_GM',
    lastUpdate: T,
    list: [
      { uri: 'https://forum.hardware.fr/forum2.php?config=hfr.inc&cat=prive&post=100001&page=3&p=1#t5000123', post: 100001, page: 3, href: 't5000123', p: '1' },
      { href: 't5000456', post: '100002', page: 2, p: '1' },
    ],
  },
  blacklist: { sourceName: 'ListeNoire_LaMer_GM', lastUpdate: T, list: [{ username: 'exemple_pseudo', createDate: T }] },
});

module.exports = { memoryStore, login, inspector, HASH, dom, inbox, forum, envelope, FULL, LOGGED_OUT, editForm, thread, T };
