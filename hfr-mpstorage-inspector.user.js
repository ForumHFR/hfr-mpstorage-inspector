// ==UserScript==
// @name         [HFR] MPStorage Inspector
// @namespace    https://github.com/ForumHFR/hfr-mpstorage-inspector
// @icon         https://forum.hardware.fr/favicon.ico
// @version      0.9.1
// @description  Lit et analyse le MPStorage de votre compte forum.hardware.fr
// @author       xat
// @match        https://forum.hardware.fr/*
// @run-at       document-idle
// @noframes
// @grant        GM_registerMenuCommand
// @grant        GM.registerMenuCommand
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM.getValue
// @grant        GM.setValue
// @updateURL    https://github.com/ForumHFR/hfr-mpstorage-inspector/raw/refs/heads/master/hfr-mpstorage-inspector.user.js
// @downloadURL  https://github.com/ForumHFR/hfr-mpstorage-inspector/raw/refs/heads/master/hfr-mpstorage-inspector.user.js
// @license      MIT
// ==/UserScript==
// --- Changelog ---
//   0.9.1 - Suppression en un clic sur chaque ligne, ou de plusieurs lignes a la fois
//   0.9.0 - Suppression d'entrees du stockage (positions DT, liste noire), en option, avec sauvegarde et annulation
//   0.8.0 - Emplacement du stockage dans le profil : lu a l'ouverture, enregistre ou retire sur clic
//   0.7.2 - Bouton Sauvegarder a cote du titre de chaque MP de stockage
//   0.7.1 - Aide a trouver le bon MP quand le stockage est en double
//   0.7.0 - Copies locales du stockage, en option, et conseils pour chaque probleme
//   0.6.0 - Comparaison avec une sauvegarde, vues des marque-pages, super-favoris et reglages HFR4K
//   0.5.0 - Options dans l'inspecteur, plus dans le menu de l'extension
//   0.4.0 - S'affiche dans la page (ou par-dessus, au choix), avec les couleurs du forum
//   0.3.1 - Bouton dans la barre du haut, a gauche de Recherche, au choix
//   0.3.0 - Comparaison des positions DT avec les drapeaux du script Multi MP, bouton en bas de page au choix
//   0.2.0 - Vues des positions DT et de la liste noire, stockage a l'abandon, bouton sur les pages du forum
//   0.1.1 - Retient les MP trouves : la boite n'est plus reparcourue a chaque ouverture
//   0.1.0 - Premiere version : recherche des MP de stockage, doublons, sante, cles par script, arbre, exports
// ---

(function () {
  'use strict';

  const VERSION = '0.9.1';
  const ORIGIN = 'https://forum.hardware.fr';
  const STORAGE_HASH = 'a2bcc09b796b8c6fab77058ff8446c34';
  const STORAGE_RECIPIENT = 'multimp';

  const REPOSITORY = 'https://github.com/ForumHFR/hfr-mpstorage-inspector';

  const PAGE_DELAY_MS = 120;
  const REQUEST_TIMEOUT_MS = 15000;
  const MAX_PAGES = 200;
  const MAX_CONSECUTIVE_FAILURES = 3;

  // Reading positions change with use: no write for this long means nothing updates them any more.
  const STALE_AFTER_DAYS = 30;

  // Redface 2: refuses to write above this size, and stops looking after this many inbox pages.
  const REDFACE2_MAX_BYTES = 64 * 1024;
  const REDFACE2_MAX_PAGES = 50;

  // Namespaces of the v0.1 entry: who writes them, and the field names of their known schema.
  // Namespaces with a readable view have an entry in VIEWS.
  const HFR4K_ONLY = ['HFR4K'];
  const NAMESPACES = new Map([
    ['mpFlags', { tools: ['DTCloud', 'HFR4K', 'Redface 2'], label: 'positions de lecture des DT', fields: ['post', 'page', 'p', 'href', 'uri', 'isDT'] }],
    ['blacklist', { tools: ['ListeNoire LaMer', 'HFR4K'], label: 'liste noire', fields: ['username', 'createDate'] }],
    ['bookmarks', { tools: ['ClaudeMarks'], label: 'marque-pages', fields: ['numreponse', 'post', 'cat', 'author', 'label', 'createDate'] }],
    ['superFavs', {
      tools: ['SuperFavs', 'HFR4K'],
      label: 'super-favoris',
      fields: ['hideableList', 'showHideable', 'onlySF', 'settings', 'compactCats', 'locked',
        'superFavColor', 'superFavColorHover', 'simpleFavColor', 'simpleFavColorHover'],
    }],
    ['hfr4k', { tools: ['SuperFavs', 'HFR4K'], label: 'version de HFR4K', fields: ['lastVersion'] }],
    ['egoQuote', { tools: HFR4K_ONLY, label: 'réglage', fields: ['color', 'wholePost'] }],
    ['egoPost', { tools: HFR4K_ONLY, label: 'réglage', fields: ['color'] }],
    ['lastRead', { tools: HFR4K_ONLY, label: 'réglage', fields: ['color'] }],
    ['ezzziDrap', { tools: HFR4K_ONLY, label: 'réglage', fields: [] }],
    ['fastDelete', { tools: HFR4K_ONLY, label: 'réglage', fields: [] }],
    ['fastValid', { tools: HFR4K_ONLY, label: 'réglage', fields: [] }],
    ['catMP', { tools: HFR4K_ONLY, label: 'réglage', fields: [] }],
    ['oemMP', { tools: HFR4K_ONLY, label: 'réglage', fields: ['number'] }],
  ]);
  const ENVELOPE_FIELDS = ['data', 'version', 'sourceName', 'lastUpdate'];
  const COMMON_FIELDS = ['sourceName', 'lastUpdate', 'active', 'list'];

  // =====================================================================
  // NETWORK: the only way out. Three pages of the private messages, read only,
  // plus two writes, each on request: the keywords of the profile, and the storage message.
  // =====================================================================

  const ALLOWED_PATHS = ['forum1.php', 'forum2.php', 'message.php'];

  class HfrError extends Error {}

  async function hfrGet(path, params, signal) {
    if (!ALLOWED_PATHS.includes(path)) throw new Error('Chemin refusé : ' + path);
    const url = new URL('/' + path, ORIGIN);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value));
    url.searchParams.set('config', 'hfr.inc');
    url.searchParams.set('cat', 'prive');
    return request(url, { method: 'GET' }, signal);
  }

  function readProfile(signal) {
    return request(new URL('/user/editprofil.php?config=hfr.inc&page=6', ORIGIN), { method: 'GET' }, signal);
  }

  /** Replaces ALL the keywords of the profile: HFR deletes the ones that are not sent. */
  function writeProfile(keywords, hashCheck) {
    const body = new URLSearchParams({ hash_check: hashCheck });
    (keywords.length ? keywords : ['']).forEach((keyword, index) => {
      body.set('keyword_here_' + index, '1');
      body.set('keyword' + index, keyword);
    });
    body.set('page', '6');
    body.set('submit', 'Valider les modifications');
    return request(new URL('/user/editprofil_validation.php?config=hfr.inc', ORIGIN), { method: 'POST', body });
  }

  /** `fields` come from HFR's own edit form, see openStorageForm. */
  function writeStorage(fields) {
    return request(new URL('/bdd.php?config=hfr.inc', ORIGIN), { method: 'POST', body: new URLSearchParams(fields) });
  }

  async function request(url, init, signal) {
    const controller = new AbortController();
    const abort = () => controller.abort();
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; abort(); }, REQUEST_TIMEOUT_MS);
    if (signal) {
      if (signal.aborted) abort();
      signal.addEventListener('abort', abort);
    }
    try {
      const response = await fetch(url.href, {
        ...init,
        credentials: 'include',
        redirect: 'error', // never follow HFR to another page or another site
        cache: 'no-store',
        signal: controller.signal,
      });
      if (!response.ok) throw new HfrError('HFR a répondu ' + response.status);
      return new DOMParser().parseFromString(await response.text(), 'text/html');
    } catch (error) {
      if (signal && signal.aborted) throw error;
      if (timedOut) throw new HfrError('pas de réponse en ' + REQUEST_TIMEOUT_MS / 1000 + ' s');
      if (error instanceof HfrError) throw error;
      throw new HfrError('erreur réseau (' + error.message + ')');
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', abort);
    }
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function throwIfAborted(signal) {
    if (signal && signal.aborted) throw new Error('Analyse annulée');
  }

  // =====================================================================
  // HFR PAGES
  // =====================================================================

  function cleanText(node) {
    return node ? node.textContent.replace(/\s+/g, ' ').trim() : '';
  }

  /** Returns null when the page is not an inbox page (logged out, maintenance, challenge). */
  function parseInboxPage(doc, page) {
    const pager = doc.querySelector('.fondForum1PagesHaut');
    if (!pager) return null;

    // Page numbers are links, or scrambled spans on some pages: read their text, not their target.
    const pagerBox = pager.querySelector('.left') || pager;
    const numbers = (pagerBox.textContent.match(/\d+/g) || []).map(Number);

    const rows = [];
    doc.querySelectorAll('tr.sujet').forEach((tr) => {
      const link = tr.querySelector('td.sujetCase3 a.cCatTopic');
      const id = link && (link.getAttribute('href') || '').match(/[?&]post=(\d+)/);
      if (!id) return;
      rows.push({
        id: Number(id[1]),
        page,
        subject: link.textContent.trim(),
        correspondent: cleanText(tr.querySelector('td.sujetCase6')),
        date: cleanText(tr.querySelector('td.sujetCase9 a') && tr.querySelector('td.sujetCase9 a').firstChild),
        // What the original library compares, character for character.
        libraryMatch: Boolean(link.getAttribute('title')) && link.innerHTML === STORAGE_HASH,
      });
    });

    return {
      rows,
      lastPage: Math.max(page, ...numbers),
      // The original library's own page count, computed the way it does.
      libraryPageMax: pager.getElementsByClassName('cHeader').length + 1,
    };
  }

  function parseFirstNumreponse(doc) {
    const anchor = doc.querySelector('.messagetable .messCase1 a[name^="t"]');
    const match = anchor && anchor.getAttribute('name').match(/^t(\d+)$/);
    return match ? Number(match[1]) : null;
  }

  /** The conversation page also has a (blank) content_form: only trust the edit form of our post. */
  function parseEditForm(doc, numreponse) {
    const field = doc.getElementById('content_form') || doc.querySelector('textarea[name="content_form"]');
    const target = field && field.form && field.form.querySelector('input[name="numreponse"]');
    return target && Number(target.value) === numreponse ? field.value : null;
  }

  async function scanInbox({ get = hfrGet, delay = PAGE_DELAY_MS, signal, onProgress = () => {} } = {}) {
    const rows = [];
    const seen = new Set();
    const failed = [];
    let announced = 1; // highest page number named by a page that has rows
    let libraryPageMax = 1;
    let pagesRead = 0;
    let consecutiveFailures = 0;
    let stopped = null;
    let page = 1;

    for (; ; page++) {
      if (page > MAX_PAGES) { stopped = 'limite de ' + MAX_PAGES + ' pages atteinte'; break; }
      if (page > 1) await sleep(delay);
      throwIfAborted(signal);
      onProgress(page, Math.max(page, announced));

      let parsed = null;
      let reason = 'page inattendue';
      try {
        parsed = parseInboxPage(await get('forum1.php', { page }, signal), page);
      } catch (error) {
        throwIfAborted(signal);
        if (!(error instanceof HfrError)) throw error;
        reason = error.message;
      }
      throwIfAborted(signal);

      if (!parsed) {
        if (page === 1) {
          throw new HfrError(reason === 'page inattendue'
            ? 'HFR ne montre pas la boîte de MP. Êtes-vous connecté ?'
            : 'Boîte de MP illisible : ' + reason);
        }
        failed.push(page);
        consecutiveFailures++;
        if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
          stopped = MAX_CONSECUTIVE_FAILURES + ' pages en échec de suite (' + reason + ')';
          break;
        }
        continue;
      }

      consecutiveFailures = 0;
      if (page === 1) libraryPageMax = parsed.libraryPageMax;
      if (!parsed.rows.length) {
        // Past the end, HFR serves an empty list, whose pager names pages that do not exist.
        if (page > announced || page === 1) break;
        failed.push(page);
        continue;
      }
      announced = Math.max(announced, parsed.lastPage);
      pagesRead++;
      for (const row of parsed.rows) {
        if (seen.has(row.id)) continue; // a new message shifted the list during the scan
        seen.add(row.id);
        rows.push(row);
      }
    }
    return { rows, failed, pagesRead, libraryPageMax, stopped, complete: !failed.length && !stopped };
  }

  async function readStorage(row, { get = hfrGet, delay = PAGE_DELAY_MS, signal } = {}) {
    try {
      await sleep(delay);
      const thread = await get('forum2.php', { post: row.id, page: 1, p: 1 }, signal);
      const numreponse = parseFirstNumreponse(thread);
      if (!numreponse) return { error: 'Premier message introuvable.' };
      await sleep(delay);
      const form = await get('message.php', {
        post: row.id, numreponse, page: 1, p: 1, subcat: 0, sondage: 0, owntopic: 0,
      }, signal);
      const text = parseEditForm(form, numreponse);
      if (text === null) {
        return { error: 'HFR ne propose pas d\'éditer ce message : il a un autre auteur, ou la session a expiré.' };
      }
      return { text, numreponse };
    } catch (error) {
      throwIfAborted(signal);
      if (!(error instanceof HfrError)) throw error;
      return { error: 'Lecture impossible : ' + error.message + '.' };
    }
  }

  // =====================================================================
  // ANALYSIS (pure functions)
  // =====================================================================

  function isObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  function typeOf(value) {
    if (value === null) return 'null';
    return Array.isArray(value) ? 'array' : typeof value;
  }

  function utf8Size(text) {
    return new TextEncoder().encode(text).length;
  }

  /** True when the text stops inside a string or before its last closing bracket. */
  function endsEarly(text) {
    let depth = 0;
    let inString = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (inString) {
        if (c === '\\') i++;
        else if (c === '"') inString = false;
      } else if (c === '"') inString = true;
      else if (c === '{' || c === '[') depth++;
      else if (c === '}' || c === ']') depth--;
    }
    return inString || depth > 0;
  }

  /** Error offset from the engine's message: Chrome gives a position, Firefox a line and a column. */
  function errorOffset(text, message) {
    const position = message.match(/position (\d+)/);
    if (position) return Number(position[1]);
    const lineColumn = message.match(/line (\d+) column (\d+)/);
    if (!lineColumn) return null;
    const before = text.split('\n').slice(0, Number(lineColumn[1]) - 1);
    return before.reduce((sum, line) => sum + line.length + 1, 0) + Number(lineColumn[2]) - 1;
  }

  function parseEnvelope(text) {
    try {
      return { ok: true, value: JSON.parse(text) };
    } catch (error) {
      const blank = !text.trim();
      // An unescaped quote also leaves the text unbalanced: the engine must have failed at the end.
      const position = errorOffset(text, error.message);
      const failedAtEnd = /unterminated|end of (data|JSON)|unexpected end/i.test(error.message)
        || position === null || position >= text.trimEnd().length;
      const truncated = !blank && failedAtEnd && endsEarly(text);
      const offset = truncated ? text.length : position;
      return {
        ok: false,
        blank,
        truncated,
        message: error.message,
        excerpt: blank || offset === null ? null : text.slice(Math.max(0, offset - 40), offset + 40),
      };
    }
  }

  /** The original library's validity test. When it fails, the library overwrites the document. */
  function libraryAccepts(value) {
    return Boolean(value && value.lastUpdate && value.data);
  }

  function v01Entry(value) {
    if (!isObject(value) || !Array.isArray(value.data)) return null;
    return value.data.find((entry) => isObject(entry) && entry.version === '0.1') || null;
  }

  function namespaceKeys(entry) {
    return Object.keys(entry).filter((key) => !ENVELOPE_FIELDS.includes(key));
  }

  /** 'new' (created, never used), 'reset' (wiped by the library), 'used' or 'unknown'. */
  function signature(value) {
    const entry = v01Entry(value);
    if (!entry) return 'unknown';
    if (namespaceKeys(entry).length) return 'used';
    if (entry.sourceName === 'HFRGMTools') {
      if (value.sourceName === 'HFRGMTools') return 'new';
      if (value.sourceName === undefined) return 'reset';
    }
    return 'unknown';
  }

  function formatDate(value) {
    const date = typeof value === 'number' ? new Date(value) : null;
    if (!date || Number.isNaN(date.getTime())) return null;
    return new Intl.DateTimeFormat('fr-FR', {
      dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Paris',
    }).format(date);
  }

  function formatSize(bytes) {
    if (bytes < 1024) return bytes + '\u00a0o';
    return (bytes / 1024).toFixed(1).replace('.', ',') + '\u00a0Kio';
  }

  const DAY_MS = 24 * 3600 * 1000;

  /** Whole days since a timestamp, or null when it is missing, unreadable or in the future. */
  function ageInDays(value, now) {
    return formatDate(value) && value <= now ? Math.floor((now - value) / DAY_MS) : null;
  }

  function formatAge(days) {
    if (days === null) return '';
    if (days < 1) return 'aujourd\'hui';
    if (days < 60) return 'il y a ' + plural(days, 'jour');
    if (days < 730) return 'il y a ' + Math.floor(days / 30.44) + ' mois';
    return 'il y a ' + Math.floor(days / 365.25) + ' ans';
  }

  function plural(count, one, many) {
    return count + ' ' + (count > 1 ? many || one + 's' : one);
  }

  /** Among duplicates: the ones without any script data, and the last one written among the others. */
  function sortDuplicates(storages) {
    const empty = storages.filter(({ entry }) => entry && !namespaceKeys(entry).length).map(({ row }) => row.id);
    const dated = storages.filter(({ entry, value }) => entry && namespaceKeys(entry).length && formatDate(value.lastUpdate));
    const last = Math.max(...dated.map(({ value }) => value.lastUpdate));
    const latest = dated.filter(({ value }) => value.lastUpdate === last);
    return { empty, latest: latest.length === 1 ? latest[0].row.id : null };
  }

  function describeStamp(holder) {
    const source = holder.sourceName === undefined ? 'script non indiqué' : String(holder.sourceName);
    const date = holder.lastUpdate === undefined ? 'sans date' : formatDate(holder.lastUpdate) || 'date illisible';
    return source + ' · ' + date;
  }

  function health(text, parsed, now = Date.now()) {
    const findings = [];
    const add = (level, message, advice) => findings.push({ level, message, ...(advice && { advice }) });
    const size = utf8Size(text);

    if (parsed.ok) add('ok', 'JSON valide.');
    else if (parsed.blank) add('bad', 'Le document est vide.');
    else if (parsed.truncated) add('bad', 'JSON coupé avant la fin : troncature probable (' + parsed.message + ').');
    else add('bad', 'JSON invalide : ' + parsed.message + '.');

    if (size > REDFACE2_MAX_BYTES) {
      add('warn', 'Taille : ' + formatSize(size) + '. Au-delà de 64 Kio, Redface 2 refuse d\'écrire.');
    } else {
      add('ok', 'Taille : ' + formatSize(size) + ' (Redface 2 refuse d\'écrire au-delà de 64 Kio ; la limite de HFR est inconnue).');
    }

    const value = parsed.ok ? parsed.value : null;
    if (!libraryAccepts(value)) {
      add('bad', 'Remise à zéro imminente : la bibliothèque MPStorage refuse ce document, et le prochain script qui le lit l\'écrasera par un document vide.', parsed.blank
        ? 'il n\'y a plus rien à sauver ici. Cherchez une copie locale, ou un texte brut téléchargé plus tôt.'
        : 'téléchargez le texte brut maintenant, puis désactivez vos scripts MPStorage avant de rouvrir une page du forum.');
      if (!parsed.ok) return findings;
    } else {
      add('ok', 'Accepté par la bibliothèque MPStorage : pas de remise à zéro.');
    }

    if (!isObject(value) || !Array.isArray(value.data)) {
      add('bad', '« data » n\'est pas une liste : les scripts planteront.');
      return findings;
    }
    const versions = value.data.map((entry) => (isObject(entry) && entry.version !== undefined ? String(entry.version) : 'sans version'));
    const entry = v01Entry(value);
    if (!entry) add('bad', 'Aucune entrée 0.1 : les scripts planteront.');
    if (versions.filter((version) => version === '0.1').length > 1) {
      add('warn', 'Plusieurs entrées 0.1 : les scripts ne lisent que la première.');
    }
    const others = [...new Set(versions.filter((version) => version !== '0.1'))];
    if (others.length) add('info', 'Autres entrées dans « data » : ' + others.join(', ') + '.');

    const state = signature(value);
    if (state === 'new') add('info', 'Document neuf : créé par la bibliothèque, jamais utilisé par un script.');
    if (state === 'reset') add('warn', 'Ce document a été remis à zéro par la bibliothèque, et rien n\'y a été écrit depuis.',
      'si vous avez une copie locale ou un texte brut téléchargé plus tôt, comparez-le pour voir ce qui a disparu.');

    add('info', 'Dernière écriture : ' + describeStamp(value) + '.');
    if (entry) add('info', 'Entrée 0.1 : ' + describeStamp(entry) + '.');
    const flags = entry && entry.mpFlags;
    const days = isObject(flags) ? ageInDays(flags.lastUpdate, now) : null;
    if (days !== null && days >= STALE_AFTER_DAYS) {
      add('warn', 'Les positions de lecture des DT n\'ont pas été mises à jour depuis le ' + formatDate(flags.lastUpdate)
        + ' (' + formatAge(days) + '). Si vous lisez encore des DT, plus aucun de vos outils ne les partage ici.',
      (flags.sourceName === 'Redface2' ? 'c\'est Redface 2 qui les a partagées en dernier, vérifiez que son option est toujours active. ' : '')
      + 'DTCloud et HFR4K savent partager ces positions, Multi MP non. Dans Redface 2, c\'est l\'option « Sync DT en écriture (expérimental) », désactivée au départ.');
    }
    return findings;
  }

  function inventory(entry, now = Date.now()) {
    return namespaceKeys(entry).map((key) => {
      const value = entry[key];
      const known = NAMESPACES.get(key);
      const list = Array.isArray(value) ? value : isObject(value) && Array.isArray(value.list) ? value.list : null;
      return {
        key,
        value,
        tools: known ? known.tools : [],
        label: known ? known.label : null,
        type: typeOf(value),
        count: list ? list.length : null,
        size: utf8Size(JSON.stringify(value)),
        stamp: isObject(value) && (value.sourceName !== undefined || value.lastUpdate !== undefined)
          ? describeStamp(value) : null,
        age: isObject(value) ? formatAge(ageInDays(value.lastUpdate, now)) : '',
      };
    });
  }

  function listOf(value) {
    return isObject(value) && Array.isArray(value.list) ? value.list : null;
  }

  function positiveInteger(value) {
    const number = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
    return Number.isSafeInteger(number) && number > 0 ? number : null;
  }

  function flaggedThreads(value) {
    return (listOf(value) || []).map((flag) => (isObject(flag) ? positiveInteger(flag.post) : null)).filter(Boolean);
  }

  /** True when the stored link does not lead to the stored position. */
  function linkDisagrees(uri, id, page, message) {
    let url;
    try {
      url = new URL(uri, ORIGIN); // Redface 2 stores relative links
    } catch (_) {
      return true;
    }
    const differs = (found, expected) => expected !== null && positiveInteger(found) !== expected;
    return url.origin !== ORIGIN || differs(url.searchParams.get('post'), id)
      || differs(url.searchParams.get('page') || '1', page) || differs(url.hash.replace(/^#t/, ''), message);
  }

  /**
   * DT reading positions. `threads` maps a thread id to its title, or to null when the thread was
   * not in the inbox; an id that is missing from it is simply unknown.
   */
  function decodeFlags(value, threads = {}) {
    const list = listOf(value);
    if (!list) return null;
    const ids = flaggedThreads(value);
    return list.map((flag, index) => {
      const problems = [];
      if (!isObject(flag)) return { index, missing: false, id: null, title: null, page: null, message: null, writer: '', problems: ['entrée illisible'] };
      const { id, page, message } = positionOf(flag);
      const title = id !== null && Object.hasOwn(threads, id) ? threads[id] : undefined;
      if (id === null) problems.push('numéro de MP absent ou invalide');
      else if (typeof flag.post === 'string') problems.push('numéro enregistré comme texte, que DTCloud et HFR4K ne retrouvent pas');
      if (id !== null && ids.filter((other) => other === id).length > 1) problems.push('position en double');
      if (page === null) problems.push('page absente ou invalide');
      if (message === null) problems.push('message absent ou invalide');
      if (typeof flag.uri === 'string' && linkDisagrees(flag.uri, id, page, message)) problems.push('le lien enregistré mène ailleurs');
      if (title === null) problems.push('absent de votre boîte de MP');
      return {
        index, missing: title === null, id, page, message, title: title || null, problems,
        // DTCloud stores a full link, Redface 2 a relative one, HFR4K none. Other tools may do any of these.
        writer: typeof flag.uri !== 'string' ? 'HFR4K' : flag.uri.startsWith('/') ? 'Redface 2' : 'DTCloud',
      };
    });
  }

  // ---------------------------------------------------------------------
  // Multi MP (PetitJean, Rucous) keeps its flags in its own extension storage: { <thread id>: flag }.
  // ---------------------------------------------------------------------

  const MULTIMP_KEY = 'hfr-multimp-flags';

  function positionOf(flag, id = flag.post) {
    return {
      id: positiveInteger(id),
      page: positiveInteger(flag.page),
      message: typeof flag.href === 'string' ? positiveInteger(flag.href.replace(/^#?t/, '')) : null,
    };
  }

  /** Accepts the flags alone or the script's whole storage. Returns positions, or null. */
  function parseMultiMp(text) {
    let value;
    try {
      value = JSON.parse(text);
      if (isObject(value) && Object.hasOwn(value, MULTIMP_KEY)) value = value[MULTIMP_KEY];
      if (typeof value === 'string') value = JSON.parse(value);
    } catch (_) {
      return null;
    }
    if (!isObject(value)) return null;
    const positions = Object.entries(value)
      .filter(([, flag]) => isObject(flag))
      .map(([id, flag]) => positionOf(flag, id))
      .filter((position) => position.id !== null && (position.page !== null || position.message !== null));
    return positions.length ? positions : null;
  }

  /** Positive when a is further than b. Message numbers only grow, so they win over pages. */
  function comparePositions(a, b) {
    if (a.message !== null && b.message !== null) return a.message - b.message;
    return a.page !== null && b.page !== null ? a.page - b.page : 0;
  }

  const DIFFERENCES = ['multimp-ahead', 'multimp-only', 'shared-ahead', 'shared-only', 'same'];

  /** Every thread known to either side, the ones that Multi MP would add or move forward first. */
  function compareWithMultiMp(local, flags) {
    const shared = new Map();
    for (const flag of listOf(flags) || []) {
      const position = isObject(flag) ? positionOf(flag) : { id: null };
      if (position.id === null) continue;
      const known = shared.get(position.id);
      if (!known || comparePositions(position, known) > 0) shared.set(position.id, position);
    }
    const own = new Map(local.map((position) => [position.id, position]));
    return [...new Set([...own.keys(), ...shared.keys()])].map((id) => {
      const a = own.get(id) || null;
      const b = shared.get(id) || null;
      const gap = a && b ? comparePositions(a, b) : 0;
      let state = 'same';
      if (!b) state = 'multimp-only';
      else if (!a) state = 'shared-only';
      else if (gap) state = gap > 0 ? 'multimp-ahead' : 'shared-ahead';
      return { id, state, multimp: a, shared: b };
    }).sort((x, y) => DIFFERENCES.indexOf(x.state) - DIFFERENCES.indexOf(y.state) || y.id - x.id);
  }

  function normalizeName(name) {
    return name.replace(/\u200b/g, '').trim().toLowerCase();
  }

  /** Usernames sorted, with those that only differ by case or invisible characters marked. */
  function decodeBlacklist(value) {
    const list = listOf(value);
    if (!list) return null;
    const items = list.map((item, index) => {
      const name = isObject(item) && typeof item.username === 'string' ? item.username : null;
      return { index, name, key: name === null ? null : normalizeName(name), date: isObject(item) ? formatDate(item.createDate) : null };
    });
    const counts = new Map();
    for (const { key } of items) counts.set(key, (counts.get(key) || 0) + 1);
    return items
      .map((item) => ({ ...item, duplicate: item.key !== null && counts.get(item.key) > 1 }))
      .sort((a, b) => (a.key === null) - (b.key === null) || String(a.key).localeCompare(String(b.key), 'fr'));
  }

  /** ClaudeMarks bookmarks: messages of public topics, newest first. */
  function decodeBookmarks(value) {
    const list = listOf(value);
    if (!list) return null;
    const items = list.map((mark) => {
      if (!isObject(mark)) return { label: null, author: null, date: null, time: 0, cat: null, id: null, message: null };
      return {
        label: typeof mark.label === 'string' ? mark.label : null,
        author: typeof mark.author === 'string' ? mark.author : null,
        date: formatDate(mark.createDate),
        time: formatDate(mark.createDate) ? mark.createDate : 0,
        cat: positiveInteger(mark.cat), id: positiveInteger(mark.post), message: positiveInteger(mark.numreponse),
      };
    });
    const same = (a, b) => a.message !== null && a.message === b.message && a.cat === b.cat;
    return items.map((item) => ({ ...item, duplicate: items.filter((other) => same(item, other)).length > 1 }))
      .sort((a, b) => b.time - a.time);
  }

  /** Topics of both lists. The storage has no category, only the bookmarks may tell it. */
  function decodeSuperFavs(value, bookmarks) {
    if (!isObject(value)) return null;
    const lists = ['list', 'hideableList'].map((name) => (Array.isArray(value[name]) ? value[name] : []));
    const cats = new Map((decodeBookmarks(bookmarks) || []).filter((mark) => mark.id && mark.cat).map((mark) => [mark.id, mark.cat]));
    return lists.flatMap((list, index) => list.map((raw) => {
      const id = positiveInteger(raw);
      return { id, cat: cats.get(id) || null, hideable: index === 1, both: id !== null && lists.every((other) => other.some((x) => positiveInteger(x) === id)) };
    }));
  }

  const SETTINGS = [...NAMESPACES].filter(([, { label }]) => label === 'réglage').map(([key]) => key);

  /** HFR4K settings as rows: on or off, colours, and whatever else they hold. */
  function decodeSettings(entry) {
    const sources = SETTINGS.filter((key) => isObject(entry[key])).map((key) => [key, entry[key]]);
    if (isObject(entry.superFavs) && isObject(entry.superFavs.settings)) sources.push(['superFavs', entry.superFavs.settings]);
    return sources.map(([name, setting]) => {
      const others = Object.entries(setting).filter(([key]) => !['active', 'sourceName', 'lastUpdate'].includes(key));
      const isColor = ([, value]) => typeof value === 'string' && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(value);
      return {
        name,
        active: typeof setting.active === 'boolean' ? setting.active : null,
        colors: others.filter(isColor),
        others: others.filter((pair) => !isColor(pair)),
      };
    });
  }

  // ---------------------------------------------------------------------
  // Differences between a backup and the current storage
  // ---------------------------------------------------------------------

  /** What makes two list items the same one, before and after. */
  function identityOf(key, item) {
    if (key === 'mpFlags' && isObject(item) && positiveInteger(item.post)) return 'id:' + positiveInteger(item.post);
    if (key === 'blacklist' && isObject(item) && typeof item.username === 'string') return 'name:' + normalizeName(item.username);
    if (key === 'bookmarks' && isObject(item) && positiveInteger(item.numreponse)) return 'message:' + item.cat + ':' + item.numreponse;
    return 'value:' + JSON.stringify(item);
  }

  function diffLists(key, before, after) {
    const group = (list) => {
      const groups = new Map();
      for (const item of list) {
        const id = identityOf(key, item);
        groups.set(id, [...(groups.get(id) || []), item]);
      }
      return groups;
    };
    const [old, now] = [group(before), group(after)];
    const added = [];
    const removed = [];
    const changed = [];
    for (const [id, items] of now) if (!old.has(id)) added.push(...items);
    for (const [id, items] of old) {
      if (!now.has(id)) removed.push(...items);
      else if (JSON.stringify(items) !== JSON.stringify(now.get(id))) changed.push([items, now.get(id)]);
    }
    return { added, removed, changed };
  }

  /** One result per key that differs. Dates and tool names alone do not count as a difference. */
  function diffEntries(before, after) {
    const results = [];
    for (const key of new Set([...namespaceKeys(before), ...namespaceKeys(after)])) {
      const [old, now] = [before, after].map((entry) => (Object.hasOwn(entry, key) ? entry[key] : undefined));
      const result = { key, state: old === undefined ? 'added' : now === undefined ? 'removed' : 'changed', lists: [], fields: [] };
      const [oldFields, nowFields] = [old, now].map((value) => (isObject(value) ? value : value === undefined ? {} : { '': value }));
      for (const field of new Set([...Object.keys(oldFields), ...Object.keys(nowFields)])) {
        if (field === 'sourceName' || field === 'lastUpdate') continue;
        const [a, b] = [oldFields, nowFields].map((fields) => (Object.hasOwn(fields, field) ? fields[field] : undefined));
        if ([a, b].every((value) => value === undefined || Array.isArray(value))) {
          const lists = diffLists(key, a || [], b || []);
          if (lists.added.length || lists.removed.length || lists.changed.length) result.lists.push({ field, ...lists });
        } else if (JSON.stringify(a) !== JSON.stringify(b)) result.fields.push([field, a, b]);
      }
      if (result.state !== 'changed' || result.lists.length || result.fields.length) results.push(result);
    }
    return results;
  }

  /** Which storage message each client would bind to if it searched the inbox now. */
  function predictPicks(scan) {
    const visible = scan.rows.filter((row) => row.libraryMatch && row.page <= scan.libraryPageMax);
    // The library stops at the first page with a match, and keeps the last match of that page.
    const library = visible.filter((row) => row.page === visible[0].page).pop() || null;
    const redface2 = scan.rows.find((row) => row.subject === STORAGE_HASH && row.page <= REDFACE2_MAX_PAGES) || null;
    return { library, redface2 };
  }

  // =====================================================================
  // POINTER: where the storage message is, kept as an alert keyword in the user's profile.
  // Format: mps1:<post>:<numreponse>, mps2 for the next version. It is a shortcut, never a proof.
  // =====================================================================

  const KEYWORD_MAX = 25; // HFR cuts the rest without a word
  const POINTER = /^mps([12]):(\d+):(\d+)$/;

  function parsePointer(keyword) {
    const match = keyword.trim().match(POINTER);
    return match ? { version: Number(match[1]), id: Number(match[2]), numreponse: Number(match[3]), keyword: keyword.trim() } : null;
  }

  /** The profile's alert keywords, or null when the page has no such form (logged out). */
  function parseKeywords(doc) {
    const field = doc.querySelector('form[action*="editprofil_validation"] input[name="keyword0"]');
    const hash = field && field.form.querySelector('input[name="hash_check"]');
    if (!hash || !hash.value) return null;
    const keywords = [...field.form.querySelectorAll('input[name^="keyword"]')]
      .filter((input) => /^keyword\d+$/.test(input.name) && input.value.trim())
      .map((input) => input.value);
    return { keywords, hashCheck: hash.value };
  }

  async function readKeywords(signal) {
    const found = parseKeywords(await readProfile(signal));
    if (!found) throw new HfrError('HFR n\'affiche pas vos mots-clés d\'alerte, la session a peut-être expiré');
    return found;
  }

  /** The pointers of the profile. The user's own alerts are not returned. */
  async function readPointers(signal) {
    try {
      return { pointers: (await readKeywords(signal)).keywords.map(parsePointer).filter(Boolean) };
    } catch (error) {
      throwIfAborted(signal);
      if (!(error instanceof HfrError)) throw error;
      return { pointers: [], error: error.message };
    }
  }

  /** The edit form of a storage message, or null: the message must be ours and have the storage title. */
  async function openStorageForm({ id, numreponse }, { get = hfrGet, delay = PAGE_DELAY_MS, signal } = {}) {
    await sleep(delay);
    const doc = await get('message.php', { post: id, numreponse, page: 1, p: 1, subcat: 0, sondage: 0, owntopic: 0 }, signal);
    const text = parseEditForm(doc, numreponse);
    if (text === null) return null;
    const areas = doc.querySelectorAll('textarea[name="content_form"], #content_form');
    if (areas.length !== 1) return null;
    const { form } = areas[0];
    const value = (name) => (form.querySelector('input[name="' + name + '"]') || {}).value;
    return Number(value('post')) === id && value('sujet') === STORAGE_HASH ? { form, text } : null;
  }

  /** The storage a pointer leads to, or null. */
  async function followPointer(target, options = {}) {
    try {
      const found = await openStorageForm(target, options);
      return found && { text: found.text, numreponse: target.numreponse };
    } catch (error) {
      throwIfAborted(options.signal);
      if (!(error instanceof HfrError)) throw error;
      return null;
    }
  }

  // HFR reorders the words of a keyword and trims spaces when saving. Neither matters to the alert.
  function sameKeyword(a, b) {
    const words = (keyword) => keyword.split(/\s+/).filter(Boolean).sort().join(' ');
    return words(a) === words(b);
  }

  function missingKeywords(expected, actual) {
    const left = [...actual];
    return expected.filter((keyword) => {
      const index = left.findIndex((other) => sameKeyword(other, keyword));
      if (index >= 0) left.splice(index, 1);
      return index < 0;
    });
  }

  /**
   * Saves the pointer to `target`, or removes it when null. Everything is read again just before, and checked after.
   * Returns the pointers now in the profile, and the user's alerts that HFR did not keep.
   */
  async function savePointer(target, account, options = {}) {
    const checkAccount = () => {
      if (!account || memoryKey() !== account) throw new HfrError('le compte connecté a changé, rien n\'a été enregistré');
    };
    checkAccount();
    const keyword = target && 'mps1:' + target.id + ':' + target.numreponse;
    if (keyword && (!POINTER.test(keyword) || keyword.length > KEYWORD_MAX)) throw new HfrError('cet emplacement ne tient pas dans un mot-clé');
    if (target && !(await followPointer(target, options))) throw new HfrError('ce MP n\'est plus lisible, rien n\'a été enregistré');
    const { keywords, hashCheck } = await readKeywords();
    const isOurs = (word) => (parsePointer(word) || {}).version === 1;
    const alerts = keywords.filter((word) => !isOurs(word));
    checkAccount();
    let writeError = null;
    try {
      await writeProfile(keyword ? [...alerts, keyword] : alerts, hashCheck);
    } catch (error) {
      if (!(error instanceof HfrError)) throw error;
      writeError = error; // the answer was lost, the change may have been made: only the profile knows
    }
    let after;
    try {
      after = (await readKeywords()).keywords;
    } catch (error) {
      if (!(error instanceof HfrError)) throw error;
      throw Object.assign(new HfrError('le résultat n\'a pas pu être vérifié. Regardez vos mots-clés dans « Mes notifications »'), { lost: alerts });
    }
    const lost = missingKeywords(alerts, after);
    const saved = after.filter(isOurs).map((word) => word.trim());
    if (lost.length || saved.join() !== (keyword || '')) {
      const why = lost.length ? 'HFR n\'a pas gardé toutes vos alertes' : 'HFR n\'a pas enregistré le changement' + (writeError ? ' (' + writeError.message + ')' : '');
      throw Object.assign(new HfrError(why), { lost });
    }
    return after.map(parsePointer).filter(Boolean);
  }

  // =====================================================================
  // EDIT: removes entries of the storage. The rest of the text stays the same, byte for byte.
  // =====================================================================

  /** Where the value starting at `from` ends, and its children. The text must be valid JSON. */
  function jsonNode(text, from) {
    const space = /\s*/y;
    const string = /"[^"\\]*(?:\\.[^"\\]*)*"/y;
    const literal = /[^\s,\]}]+/y;
    const after = (pattern, at) => { pattern.lastIndex = at; pattern.test(text); return pattern.lastIndex; };
    const endOf = (at) => {
      if (text[at] === '"') return after(string, at);
      if (text[at] !== '{' && text[at] !== '[') return after(literal, at);
      let depth = 0;
      for (let i = at; ; i++) {
        if (text[i] === '"') i = after(string, i) - 1;
        else if (text[i] === '{' || text[i] === '[') depth++;
        else if ((text[i] === '}' || text[i] === ']') && --depth === 0) return i + 1;
      }
    };
    const start = after(space, from);
    const node = { start, end: endOf(start), children: [] };
    if (text[start] !== '{' && text[start] !== '[') return node;
    let at = after(space, start + 1);
    while (at < node.end - 1) {
      let key = node.children.length;
      if (text[start] === '{') {
        const end = after(string, at);
        key = JSON.parse(text.slice(at, end));
        at = after(space, after(space, end) + 1); // past the colon
      }
      const end = endOf(at);
      node.children.push({ key, start: at, end });
      at = after(space, end);
      if (text[at] === ',') at = after(space, at + 1);
    }
    return node;
  }

  /** The storage text without some items of a list of the 0.1 entry, or null when that cannot be done safely. */
  function removeItems(text, key, indexes) {
    const parsed = parseEnvelope(text);
    const entry = parsed.ok && libraryAccepts(parsed.value) ? v01Entry(parsed.value) : null;
    const list = entry && Object.hasOwn(entry, key) ? listOf(entry[key]) : null;
    if (!list || !indexes.length || !indexes.every((index) => Number.isInteger(index) && index >= 0 && index < list.length)) return null;
    let node = jsonNode(text, 0);
    for (const step of ['data', parsed.value.data.indexOf(entry), key, 'list']) {
      const child = node.children.findLast((candidate) => candidate.key === step); // like JSON.parse, the last one counts
      node = jsonNode(text, child.start);
    }
    const isKept = (_, index) => !indexes.includes(index);
    const next = text.slice(0, node.start) + '[' + node.children.filter(isKept).map(({ start, end }) => text.slice(start, end)).join(',') + ']'
      + text.slice(node.end);
    entry[key].list = list.filter(isKept);
    return JSON.stringify(JSON.parse(next)) === JSON.stringify(parsed.value) ? next : null;
  }

  /** What a browser would send for this form, without its buttons, its password and its delete box. */
  function formFields(form) {
    return [...form.elements]
      .filter(({ name, type, checked, disabled }) => name && !disabled && !['delete', 'search_smilies', 'content_form'].includes(name)
        && !['submit', 'button', 'image', 'reset', 'file', 'password'].includes(type) && (!['checkbox', 'radio'].includes(type) || checked))
      .map(({ name, value }) => [name, value]);
  }

  /**
   * Replaces `before` with `next` in a storage message, only if it still contains `before`. Reads it again afterwards.
   * Errors: `actual` is what the message contains when that is neither the old nor the new text.
   */
  async function replaceStorage(target, before, next, account, options = {}) {
    const checkAccount = () => {
      if (!account || memoryKey() !== account) throw new HfrError('le compte connecté a changé, rien n\'a été modifié');
    };
    const parsed = parseEnvelope(next);
    if (!parsed.ok || !libraryAccepts(parsed.value) || !v01Entry(parsed.value)) throw new HfrError('le nouveau contenu serait illisible, rien n\'a été modifié');
    // HFR cuts a message at the first character outside the basic plane. Escaped ones are fine.
    if (/[\uD800-\uDFFF]/.test(before + next)) throw new HfrError('le stockage contient un caractère que HFR ne sait pas enregistrer (emoji), rien n\'a été modifié');
    checkAccount();
    const found = await openStorageForm(target, options);
    if (!found) throw new HfrError('ce MP n\'est plus modifiable, rien n\'a été modifié');
    if (found.text !== before) throw new HfrError('le stockage a changé depuis son affichage, rien n\'a été modifié. Reparcourez la boîte pour voir son contenu actuel');
    const fields = formFields(found.form);
    const sent = (name) => fields.filter(([key]) => key === name).map(([, value]) => value).join('\n');
    const expected = { cat: 'prive', post: String(target.id), numreponse: String(target.numreponse), sujet: STORAGE_HASH };
    if (!sent('hash_check') || !Object.entries(expected).every(([name, value]) => sent(name) === value)) {
      throw new HfrError('le formulaire de HFR est inattendu, rien n\'a été modifié');
    }
    checkAccount();
    if (options.isAllowed && !options.isAllowed()) throw new HfrError('la suppression n\'est plus permise dans les options, rien n\'a été modifié');
    let writeError = null;
    try {
      await writeStorage([...fields, ['content_form', next]]);
    } catch (error) {
      if (!(error instanceof HfrError)) throw error;
      writeError = error; // the answer was lost, the change may have been made: only the message knows
    }
    let after = null;
    for (let attempt = 0; attempt < 3 && (after === null || after === before); attempt++) {
      try {
        await sleep((options.delay ?? PAGE_DELAY_MS) * 10 * attempt);
        after = ((await openStorageForm(target, options)) || { text: null }).text;
      } catch (error) {
        if (!(error instanceof HfrError)) throw error;
      }
    }
    if (after === next) return;
    if (writeError && (after === null || after === before)) {
      throw Object.assign(new HfrError('HFR n\'a pas confirmé (' + writeError.message + ') et peut encore appliquer le changement. Attendez une minute, puis reparcourez la boîte'), { pause: true });
    }
    if (after === null) throw new HfrError('le résultat n\'a pas pu être vérifié. Reparcourez la boîte pour voir le contenu actuel');
    if (after === before) throw new HfrError('HFR n\'a pas enregistré le changement');
    throw Object.assign(new HfrError('le contenu enregistré n\'est pas celui attendu'
      + (writeError ? ', et HFR n\'a pas confirmé (' + writeError.message + ') : il peut encore appliquer le changement. Attendez une minute, puis reparcourez la boîte' : '')), { actual: after, pause: Boolean(writeError) });
  }

  /** What the profile says, compared with the storage messages that were read. */
  function pointerState({ pointers, error }, storages) {
    if (error) return 'unreadable';
    const ours = pointers.filter(({ version }) => version === 1);
    if (!ours.length) return 'absent';
    if (ours.length > 1) return 'several';
    return storages.some(({ row, numreponse }) => row.id === ours[0].id && numreponse === ours[0].numreponse) ? 'valid' : 'stale';
  }

  function libraryBlindSpot(row, scan) {
    if (!row.libraryMatch) return 'le titre n\'est pas exactement celui qu\'elle cherche';
    if (row.page > scan.libraryPageMax) {
      return 'il est en page ' + row.page + ' et elle s\'arrête à la page ' + scan.libraryPageMax;
    }
    return null;
  }

  // ---------------------------------------------------------------------
  // Structure export: types, counts and sizes, but no user data.
  // A key name can be data too (an object indexed by username), so unknown names are masked.
  // ---------------------------------------------------------------------

  const MASKED_KEY = '<clé>';

  function shapeMany(values, allowed) {
    const groups = new Map();
    for (const value of values) {
      const type = typeOf(value);
      if (!groups.has(type)) groups.set(type, []);
      groups.get(type).push(value);
    }
    const shapes = [...groups].map(([type, group]) => {
      if (type === 'string') return { type, maxLength: Math.max(...group.map((s) => s.length)) };
      if (type === 'array') {
        const items = group.flat(1);
        const shape = { type, count: items.length };
        if (items.length) shape.items = shapeMany(items, allowed);
        return shape;
      }
      if (type === 'object') return shapeObjects(group, allowed);
      return { type };
    });
    return shapes.length === 1 ? shapes[0] : { type: 'mixed', variants: shapes };
  }

  function shapeObjects(objects, allowed) {
    const fields = new Map();
    for (const object of objects) {
      for (const [key, value] of Object.entries(object)) {
        const name = allowed.includes(key) ? key : MASKED_KEY;
        if (!fields.has(name)) fields.set(name, []);
        fields.get(name).push(value);
      }
    }
    const keys = {};
    for (const [name, values] of fields) {
      keys[name] = shapeMany(values, allowed);
      if (objects.length > 1 || name === MASKED_KEY) keys[name].seen = values.length;
    }
    return { type: 'object', keys };
  }

  function safeName(value) {
    return /^[A-Za-z0-9_.-]{1,40}$/.test(String(value)) ? String(value) : '<autre>';
  }

  function withStamp(shape, holder) {
    for (const field of ['version', 'sourceName']) {
      if (Object.hasOwn(holder, field) && shape.keys[field]) shape.keys[field].value = safeName(holder[field]);
    }
    return shape;
  }

  function shapeEntry(entry) {
    if (!isObject(entry)) return shapeMany([entry], []);
    const envelope = {};
    const namespaces = [];
    for (const [key, value] of Object.entries(entry)) {
      if (ENVELOPE_FIELDS.includes(key)) {
        envelope[key] = value;
        continue;
      }
      const known = NAMESPACES.get(key);
      const shape = shapeMany([value], known ? COMMON_FIELDS.concat(known.fields) : COMMON_FIELDS);
      namespaces.push({
        name: /^[A-Za-z][A-Za-z0-9_-]{0,40}$/.test(key) ? key : MASKED_KEY,
        size: utf8Size(JSON.stringify(value)),
        shape: isObject(value) ? withStamp(shape, value) : shape,
      });
    }
    return { envelope: withStamp(shapeObjects([envelope], ENVELOPE_FIELDS), envelope), namespaces };
  }

  function shapeOf(value, today = new Date()) {
    const report = { inspector: VERSION, date: today.toISOString().slice(0, 10), size: utf8Size(JSON.stringify(value)) };
    if (!isObject(value) || !Array.isArray(value.data)) {
      report.shape = shapeMany([value], ENVELOPE_FIELDS);
      return report;
    }
    const root = Object.fromEntries(Object.entries(value).filter(([key]) => key !== 'data'));
    report.envelope = withStamp(shapeObjects([root], ENVELOPE_FIELDS), root);
    report.data = value.data.map(shapeEntry);
    return report;
  }

  // =====================================================================
  // MEMORY, per account: where the storage messages are, and the titles of the DTs they point to.
  // Never the storage itself.
  // =====================================================================

  const MEMORY_FORMAT = 2;

  const extensionStore = {
    async get(key) {
      return typeof GM_getValue !== 'undefined' ? GM_getValue(key, null) : GM.getValue(key, null);
    },
    async set(key, value) {
      return typeof GM_setValue !== 'undefined' ? GM_setValue(key, value) : GM.setValue(key, value);
    },
  };

  /** Without a known account nothing is remembered: ids belong to one inbox only. */
  function memoryKey() {
    const match = document.cookie.match(/(?:^|;\s*)md_user=([^;]+)/);
    return match ? 'inbox:' + match[1].toLowerCase() : null;
  }

  async function recallScan(store) {
    const key = memoryKey();
    if (!key) return null;
    try {
      const memory = JSON.parse(await store.get(key));
      return memory && memory.format === MEMORY_FORMAT && memory.scan.rows.length ? memory : null;
    } catch (error) {
      console.warn('[MPStorage Inspector] mémoire illisible', error);
      return null;
    }
  }

  async function rememberScan(store, key, scan, threads, savedAt) {
    // Nothing found: search again next time, a script may have created the message meanwhile.
    const found = scan.rows.some((row) => row.subject === STORAGE_HASH);
    const kept = scan.rows.filter(isRelevant);
    try {
      await store.set(key, JSON.stringify(found ? { format: MEMORY_FORMAT, savedAt, threads, scan: { ...scan, rows: kept } } : null));
    } catch (error) {
      console.warn('[MPStorage Inspector] mémoire non enregistrée', error);
    }
  }

  function isRelevant(row) {
    return row.subject === STORAGE_HASH || row.correspondent.toLowerCase() === STORAGE_RECIPIENT;
  }

  // =====================================================================
  // LOCAL COPIES of the storage, per account. Off until the user asks for them.
  // =====================================================================

  const COPIES_PER_MESSAGE = 10;

  /** A copy worth keeping whatever happens next: readable, and used by at least one script. */
  function isGoodCopy({ text }) {
    const parsed = parseEnvelope(text);
    return parsed.ok && libraryAccepts(parsed.value) && signature(parsed.value) === 'used';
  }

  /** Newest first. Unchanged content adds nothing; broken documents never push out the last good copy. */
  function addCopy(copies, copy) {
    const own = copies.filter(({ post }) => post === copy.post);
    if (own.length && own[0].text === copy.text) return copies;
    const kept = [copy, ...own];
    if (kept.length > COPIES_PER_MESSAGE) {
      const lastGood = kept.find(isGoodCopy);
      const dropped = kept[kept.length - 1] === lastGood ? kept[kept.length - 2] : kept[kept.length - 1];
      kept.splice(kept.indexOf(dropped), 1);
    }
    return [...kept, ...copies.filter(({ post }) => post !== copy.post)].sort((a, b) => b.at - a.at);
  }

  function copiesKey(key) {
    return key.replace(/^inbox:/, 'copies:');
  }

  async function readCopies(store, key) {
    const copies = JSON.parse(await store.get(copiesKey(key)) || '[]');
    return Array.isArray(copies) ? copies.filter((copy) => isObject(copy) && typeof copy.text === 'string') : [];
  }

  async function writeCopies(store, key, copies) {
    await store.set(copiesKey(key), copies.length ? JSON.stringify(copies) : null);
  }

  /** The account's copies, after adding the current documents when the option is on. */
  async function updateCopies(store, key, storages, now = Date.now()) {
    const before = await readCopies(store, key);
    if (await store.get('keep-copies') !== true) return before;
    const after = storages
      .filter(({ text }) => text !== undefined)
      .reduce((copies, { row, text }) => addCopy(copies, { post: row.id, at: now, text }), before);
    if (after !== before) await writeCopies(store, key, after);
    return after;
  }

  // =====================================================================
  // FULL RUN
  // =====================================================================

  /** Titles of the given threads. An absence only counts when the whole inbox was read. */
  function threadTitles(scan, ids) {
    const titles = {};
    for (const id of ids) {
      const row = scan.rows.find((candidate) => candidate.id === id);
      if (row) titles[id] = row.subject;
      else if (scan.complete) titles[id] = null;
    }
    return titles;
  }

  function describe(text) {
    const parsed = parseEnvelope(text);
    const value = parsed.ok ? parsed.value : undefined;
    const entry = v01Entry(value);
    return { text, parsed, findings: health(text, parsed), value, entry, inventory: entry ? inventory(entry) : [], signature: signature(value) };
  }

  async function inspect(options = {}) {
    const store = options.store || extensionStore;
    let memory = options.rescan ? null : await recallScan(store);
    const key = memoryKey();
    const profile = await readPointers(options.signal);
    const ours = profile.pointers.filter(({ version }) => version === 1);
    const isKnown = memory && ours.length === 1 && memory.scan.rows.some(({ id, subject }) => id === ours[0].id && subject === STORAGE_HASH);
    let followed = ours.length === 1 && !options.rescan && !isKnown ? await followPointer(ours[0], options) : null;
    // The pointer leads to a storage this browser does not know: its memory is outdated, look at the whole inbox.
    if (followed && memory) memory = followed = null;
    const scan = memory ? memory.scan : followed
      ? { rows: [{ id: ours[0].id, subject: STORAGE_HASH }], complete: false, pagesRead: 0, failed: [] }
      : await scanInbox(options);
    const storages = [];
    for (const row of scan.rows.filter((candidate) => candidate.subject === STORAGE_HASH)) {
      const storage = followed ? { row, ...followed } : { row, blindSpot: libraryBlindSpot(row, scan), ...(await readStorage(row, options)) };
      throwIfAborted(options.signal);
      if (storage.text !== undefined) Object.assign(storage, describe(storage.text));
      storages.push(storage);
    }
    let threads = memory && memory.threads;
    if (!threads) {
      threads = threadTitles(scan, storages.flatMap((storage) => (storage.entry ? flaggedThreads(storage.entry.mpFlags) : [])));
      // Same account at both ends of the run, or the result belongs to nobody in particular.
      if (!followed && key && key === memoryKey()) await rememberScan(store, key, scan, threads, Date.now());
    }
    let copies = [];
    let copiesError = false;
    const account = key && key === memoryKey() ? key : null;
    if (account) {
      try {
        copies = await updateCopies(store, account, storages);
      } catch (error) {
        console.warn('[MPStorage Inspector] copies locales indisponibles', error);
        copiesError = true;
      }
    }
    return {
      account,
      copies,
      copiesError,
      scan,
      threads,
      scannedAt: memory ? memory.savedAt : null,
      storages,
      others: scan.rows.filter((row) => row.subject !== STORAGE_HASH && isRelevant(row)),
      picks: followed ? {} : predictPicks(scan),
      profile,
      followed: Boolean(followed),
    };
  }

  // =====================================================================
  // PANEL. Storage content is third-party data: it only ever becomes text nodes.
  // =====================================================================

  const CSS = `
    :host { all: initial; }
    .panel { display:flex; flex-direction:column; background:var(--bg); color:var(--fg); border:1px solid var(--line); font:14px/1.5 system-ui, sans-serif; text-align:left; }
    .panel.overlay { position:fixed; inset:4vh max(12px, calc(50vw - 460px)); z-index:2147483647; border-radius:8px; box-shadow:0 12px 48px rgba(0,0,0,.35); }
    .panel.overlay main { overflow:auto; }
    .panel.page header { position:sticky; top:0; z-index:1; background:var(--bg); }
    header { display:flex; flex-wrap:wrap; gap:8px; align-items:center; padding:10px 16px; border-bottom:1px solid var(--line); }
    h1 { font-size:16px; margin:0; flex:1; } h2 { font-size:15px; margin:0 0 4px; } h3 { font-size:14px; margin:14px 0 4px; }
    main { padding:12px 16px 20px; } p { margin:4px 0; } ul { margin:4px 0; padding:0; list-style:none; }
    section { border-top:1px solid var(--line); margin-top:16px; padding-top:12px; }
    button { font:inherit; color:inherit; background:var(--soft); border:1px solid var(--line); border-radius:5px; padding:3px 10px; cursor:pointer; }
    button:focus-visible, summary:focus-visible, a:focus-visible { outline:2px solid var(--link); outline-offset:1px; }
    details.view { margin:12px 0; } details.view > summary { font-weight:600; } input { font:inherit; color:inherit; background:var(--bg); border:1px solid var(--line); border-radius:5px; padding:3px 8px; margin:4px 0; }
    textarea { box-sizing:border-box; width:100%; font:12px/1.5 ui-monospace, monospace; color:inherit; background:var(--bg); border:1px solid var(--line); border-radius:5px; padding:6px 8px; }
    .color { display:inline-block; margin-right:12px; } .swatch { display:inline-block; width:12px; height:12px; margin-right:4px; border:1px solid var(--line); vertical-align:-1px; }
    td .actions { margin:0; }
    ol { margin:4px 0; padding-left:22px; }
    .notice { background:var(--soft); border:1px solid var(--line); border-radius:5px; padding:6px 10px; margin:8px 0; }
    section > .notice { position:sticky; bottom:8px; } .bar { position:sticky; bottom:0; z-index:1; background:var(--bg); }
    td.pick { vertical-align:middle; padding-right:8px; } td.pick input { display:block; width:16px; height:16px; margin:0; }
    tr.confirm td > div { width:0; min-width:100%; } /* does not widen the columns */
    button.remove { display:block; padding:0 6px; line-height:1.4; font-size:12px; background:none; } button.remove:hover, button.remove:focus-visible { color:var(--bad); border-color:var(--bad); } button:disabled { opacity:.5; cursor:default; }
    .title { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:4px 12px; } .title h2 { margin:0; }
    .advice { display:block; color:var(--dim); }
    .options { display:flex; flex-wrap:wrap; gap:4px 40px; padding:10px 16px; border-bottom:1px solid var(--line); background:var(--soft); } .options[hidden] { display:none; }
    fieldset { border:0; margin:0; padding:0; } legend { font-weight:600; padding:0; } label { display:block; cursor:pointer; }
    .actions { display:flex; flex-wrap:wrap; gap:8px; margin:10px 0; } .dim { color:var(--dim); } a { color:var(--link); }
    .ok b { color:var(--ok); } .warn b { color:var(--warn); } .bad b { color:var(--bad); } .info b { color:var(--dim); }
    li.finding { display:flex; gap:8px; } li.finding b { flex:0 0 72px; font-weight:600; }
    .scroll { overflow-x:auto; } table { border-collapse:collapse; } th, td { text-align:left; padding:3px 12px 3px 0; border-bottom:1px solid var(--line); vertical-align:top; } th { font-weight:600; }
    pre, .tree { font:12px/1.5 ui-monospace, monospace; } pre { background:var(--soft); padding:8px; margin:6px 0; max-height:45vh; overflow:auto; white-space:pre-wrap; overflow-wrap:anywhere; }
    .tree { overflow-wrap:anywhere; } .tree .children { padding-left:16px; border-left:1px solid var(--line); margin-left:4px; } summary { cursor:pointer; }
  `;

  function h(tag, props, ...children) {
    const node = document.createElement(tag);
    for (const [name, value] of Object.entries(props || {})) {
      if (name === 'onclick') node.addEventListener('click', value);
      else node.setAttribute(name, value);
    }
    node.append(...children.flat().filter((child) => child !== null && child !== undefined));
    return node;
  }

  /** Only links to forum topics are clickable: on HFR, other plain links can change something. */
  function safeUrl(text) {
    try {
      const url = new URL(text);
      const isTopic = url.pathname === '/forum2.php' || url.pathname.startsWith('/hfr/');
      return url.origin === ORIGIN && !url.username && isTopic ? url.href : null;
    } catch (_) {
      return null;
    }
  }

  function link(href, label) {
    return h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, label);
  }

  function renderTree(value, name) {
    const prefix = name === undefined ? '' : name + ' : ';
    if (value === null || typeof value !== 'object') {
      const href = typeof value === 'string' ? safeUrl(value) : null;
      const date = /^(lastUpdate|createDate)$/.test(name) ? formatDate(value) : null;
      return h('div', {}, prefix, href ? link(href, value) : JSON.stringify(value),
        date ? h('span', { class: 'dim' }, ' (' + date + ')') : null);
    }
    const entries = Object.entries(value);
    const what = Array.isArray(value) ? 'liste, ' + plural(entries.length, 'élément') : 'objet, ' + plural(entries.length, 'clé');
    if (!entries.length) return h('div', {}, prefix, h('span', { class: 'dim' }, what));
    const details = h('details', {}, h('summary', {}, prefix,
      h('span', { class: 'dim' }, what + ', ' + formatSize(utf8Size(JSON.stringify(value))))));
    details.addEventListener('toggle', () => {
      if (!details.open || details.childElementCount > 1) return;
      details.append(h('div', { class: 'children' }, entries.map(([key, child]) => renderTree(child, key))));
    });
    return details;
  }

  function backupName({ row }) {
    return 'mpstorage-' + row.id + '-' + new Date().toISOString().slice(0, 19).replace(/:/g, '') + '.json';
  }

  function download(name, text, mount) {
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const anchor = h('a', { href: url, download: name });
    mount.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  async function copy(text, status) {
    try {
      await navigator.clipboard.writeText(text);
      status.textContent = 'Copié.';
    } catch (_) {
      status.textContent = 'Le navigateur a refusé la copie. Sélectionnez le texte à la main, ou téléchargez-le.';
    }
  }

  const LEVELS = { ok: 'OK', info: 'Info', warn: 'Attention', bad: 'Grave' };
  const SIGNATURES = { new: 'neuf, jamais utilisé', reset: 'remis à zéro', used: 'utilisé', unknown: 'indéterminé' };

  function finding(level, message, advice) {
    return h('li', { class: 'finding ' + level }, h('b', {}, LEVELS[level]),
      h('span', {}, message, advice ? h('span', { class: 'advice' }, 'Conseil : ' + advice) : null));
  }

  function table(headers, rows) {
    return h('div', { class: 'scroll' }, h('table', {},
      h('thead', {}, h('tr', {}, headers.map((label) => h('th', {}, label)))),
      h('tbody', {}, rows.map((cells) => h('tr', {}, cells.map((cell) => h('td', {}, cell)))))));
  }

  function threadLink(row) {
    return link(ORIGIN + '/forum2.php?config=hfr.inc&cat=prive&post=' + row.id + '&page=1', 'MP\u00a0' + row.id);
  }

  function positionLink({ id, page, message }, label) {
    return link(ORIGIN + '/forum2.php?config=hfr.inc&cat=prive&post=' + id + '&page=' + (page || 1) + '&p=1' + (message ? '#t' + message : ''), label);
  }

  const DIFFERENCE_LABELS = {
    'multimp-ahead': 'Multi MP est plus avancé',
    'multimp-only': 'seulement dans Multi MP',
    'shared-ahead': 'le MPStorage est plus avancé',
    'shared-only': 'seulement dans le MPStorage',
  };

  function renderComparison(entry, threads) {
    const result = h('div', { role: 'status' });
    const input = h('textarea', { rows: '4', spellcheck: 'false', 'aria-label': 'Drapeaux de Multi MP' });
    const compare = () => {
      const local = parseMultiMp(input.value);
      if (!local) {
        result.replaceChildren(h('p', {}, 'Aucun drapeau trouvé dans ce texte. Collez tout le contenu de l\'onglet Stockage, ou la valeur de « ' + MULTIMP_KEY + ' ».'));
        return;
      }
      const rows = compareWithMultiMp(local, entry.mpFlags);
      const different = rows.filter((row) => row.state !== 'same');
      const count = (state) => rows.filter((row) => row.state === state).length;
      const cell = (position) => (position ? positionLink(position, position.page ? 'page ' + position.page : 'ouvrir') : '');
      result.replaceChildren(
        h('p', {}, plural(local.length, 'drapeau', 'drapeaux') + ' dans Multi MP : ' + count('multimp-ahead') + ' en avance sur le MPStorage, '
          + count('multimp-only') + ' qui n\'y ' + (count('multimp-only') > 1 ? 'sont' : 'est') + ' pas, ' + count('shared-ahead') + ' en retard, ' + count('same') + ' à la même position.'),
        different.length ? table(['MP', 'Multi MP', 'MPStorage', 'Écart'], different.map((row) => [
          threads[row.id] || 'MP\u00a0' + row.id, cell(row.multimp), cell(row.shared), DIFFERENCE_LABELS[row.state]])) : '',
        count('multimp-only') ? h('p', { class: 'dim' }, 'Multi MP garde aussi les MP à deux. DTCloud, lui, ne partage que les DT.') : '');
    };
    return h('details', { class: 'view' }, h('summary', {}, 'Comparer avec Multi MP'),
      h('p', {}, 'Le script Multi MP garde ses drapeaux dans Tampermonkey, sans les partager. Passez Tampermonkey en mode avancé, ouvrez Multi MP, copiez le contenu de l\'onglet Stockage et collez-le ici. Ce texte reste dans la page et n\'est pas enregistré.'),
      input, h('div', { class: 'actions' }, h('button', { type: 'button', onclick: compare }, 'Comparer')), result);
  }

  /**
   * Adds a remove button to each row of a list, or boxes to remove several rows at once. `items` follow the rows.
   * `remove` receives the indexes in the stored list. `preset` is { label, matches }, or a sentence saying why there is none.
   */
  function selectable(list, items, nameOf, remove, preset) {
    const body = list.querySelector('tbody');
    const cells = items.map(() => h('td', { class: 'pick' }));
    list.querySelector('thead tr').prepend(h('th', {}));
    [...body.rows].forEach((tr, row) => tr.prepend(cells[row]));
    const top = h('div', { class: 'actions' });
    const bar = h('div', { class: 'bar' });

    const confirmation = (picked, cancelled) => {
      const status = h('span', { class: 'dim', role: 'status' });
      const confirm = h('button', { type: 'button', onclick: () => {
        confirm.disabled = cancel.disabled = true;
        status.textContent = 'Suppression…';
        remove(picked.map(({ index }) => index));
      } }, 'Supprimer');
      const cancel = h('button', { type: 'button', onclick: cancelled }, 'Annuler');
      const node = h('div', {},
        picked.length > 1 ? h('p', {}, 'Supprimer ces ' + picked.length + ' entrées de votre MPStorage ?') : h('p', {}, 'Supprimer « ' + nameOf(picked[0]) + ' » de votre MPStorage ?'),
        picked.length > 1 ? h('pre', { tabindex: '0' }, picked.map(nameOf).join('\n')) : null,
        h('p', { class: 'dim' }, 'L\'ancien contenu est téléchargé avant la première suppression. Fermez vos autres onglets du forum : DTCloud, HFR4K ou SuperFavs peuvent le remettre.'),
        h('div', { class: 'actions' }, confirm, cancel, status));
      return { node, focus: () => confirm.focus() };
    };

    const oneByOne = () => {
      const buttons = items.map((item, row) => h('button', {
        type: 'button', class: 'remove', title: 'Supprimer', 'aria-label': 'Supprimer ' + nameOf(item), onclick: () => ask(row),
      }, '✕'));
      const several = h('button', { type: 'button', onclick: inBatch }, 'Sélectionner plusieurs lignes');
      const ask = (row) => {
        for (const button of [...buttons, several]) button.disabled = true;
        const { node, focus } = confirmation([items[row]], () => {
          line.remove();
          for (const button of [...buttons, several]) button.disabled = false;
          buttons[row].focus();
        });
        const line = h('tr', { class: 'confirm' }, h('td', { colspan: String(body.rows[row].cells.length) }, node));
        body.rows[row].after(line);
        focus();
      };
      cells.forEach((cell, row) => cell.replaceChildren(buttons[row]));
      top.replaceChildren(several);
      bar.replaceChildren();
    };

    const inBatch = () => {
      const boxes = items.map((item) => h('input', { type: 'checkbox', 'aria-label': 'Sélectionner ' + nameOf(item) }));
      const chosen = () => items.filter((_, row) => boxes[row].checked);
      const back = h('button', { type: 'button', onclick: oneByOne }, 'Annuler la sélection');
      const button = h('button', { type: 'button', onclick: () => {
        for (const control of [...boxes, ...top.children]) control.disabled = true;
        const { node, focus } = confirmation(chosen(), idle);
        bar.replaceChildren(node);
        focus();
      } });
      const refresh = () => {
        button.disabled = !chosen().length;
        button.textContent = 'Supprimer la sélection (' + chosen().length + ')';
      };
      const idle = () => {
        for (const control of [...boxes, ...top.children]) control.disabled = false;
        refresh();
        bar.replaceChildren(h('div', { class: 'actions' }, button));
      };
      for (const box of boxes) box.addEventListener('change', refresh);
      cells.forEach((cell, row) => cell.replaceChildren(boxes[row]));
      top.replaceChildren(back);
      if (typeof preset === 'string') top.append(h('span', { class: 'dim' }, preset));
      else if (preset && items.some(preset.matches)) {
        top.append(h('button', { type: 'button', onclick: () => {
          items.forEach((item, row) => { boxes[row].checked = preset.matches(item); });
          refresh();
        } }, preset.label));
      }
      idle();
    };
    oneByOne();
    return h('div', {}, top, list, bar);
  }

  function renderFlags(value, threads, entry, editing) {
    const items = decodeFlags(value, threads);
    if (!items) return null;
    const odd = items.filter((item) => item.problems.length).length;
    const shown = items.reverse();
    const list = table(['DT', 'Page', 'Écrit par', 'À vérifier'], shown.map((item) => {
      return [
        item.id ? positionLink(item, item.title || 'MP\u00a0' + item.id) : 'inconnu',
        item.page ? String(item.page) : '', item.writer, item.problems.join(', ')];
    }));
    const nameOf = (item) => (item.title ? item.title + ' · ' : '') + 'MP ' + (item.id || 'inconnu') + ' · page ' + (item.page || 'inconnue') + (item.missing ? ' · absent de la boîte' : '');
    return [
      h('p', {}, plural(items.length, 'position') + (odd ? ', dont ' + odd + ' à vérifier' : '') + '. Les dernières enregistrées sont en général en haut.'),
      editing && items.length ? selectable(list, shown, nameOf, (indexes) => editing.remove('mpFlags', indexes), editing.fresh
        ? { label: 'Sélectionner les DT absents de la boîte', matches: (item) => item.missing }
        : 'Pour sélectionner d\'un coup les DT absents de la boîte, reparcourez-la d\'abord.') : list,
      h('p', { class: 'dim' }, '« Écrit par » est déduit de la forme de chaque position : un autre outil peut écrire de la même façon.'),
    ];
  }

  function renderBlacklist(value, threads, entry, editing) {
    const items = decodeBlacklist(value);
    if (!items) return null;
    const duplicates = items.filter((item) => item.duplicate).length;
    const list = table(['Pseudo', 'Ajouté le', 'À vérifier'], items.map((item) => [
      item.name === null ? 'entrée illisible' : item.name, item.date || '', item.duplicate ? 'en double' : '']));
    const search = h('input', { type: 'search', placeholder: 'Chercher un pseudo', 'aria-label': 'Chercher un pseudo' });
    search.addEventListener('input', () => {
      const wanted = search.value.trim().toLowerCase();
      list.querySelectorAll('tbody tr:not(.confirm)').forEach((tr, index) => {
        tr.hidden = !(items[index].key || '').includes(wanted);
      });
    });
    return [
      h('p', {}, plural(items.length, 'pseudo') + (duplicates ? ', dont ' + duplicates + ' en double' : '') + '.'),
      items.length > 10 ? search : null,
      editing && items.length ? selectable(list, items, (item) => item.name === null ? 'entrée illisible' : item.name + (item.date ? ' · ' + item.date : ''),
        (indexes) => editing.remove('blacklist', indexes)) : list];
  }

  function renderBookmarks(value) {
    const items = decodeBookmarks(value);
    if (!items) return null;
    return [
      h('p', {}, plural(items.length, 'marque-page', 'marque-pages') + '.'),
      table(['Marque-page', 'Auteur', 'Ajouté le', 'À vérifier'], items.map((item) => {
        const label = item.label || (item.message ? 'Message ' + item.message : 'entrée illisible');
        const known = item.cat && item.id && item.message;
        return [
          known ? link(ORIGIN + '/forum2.php?config=hfr.inc&cat=' + item.cat + '&post=' + item.id + '&numreponse=' + item.message + '#t' + item.message, label) : label,
          item.author || '', item.date || '',
          [known ? null : 'lien impossible', item.duplicate ? 'en double' : null].filter(Boolean).join(', ')];
      })),
    ];
  }

  function renderSuperFavs(value, threads, entry) {
    const items = decodeSuperFavs(value, entry.bookmarks);
    if (!items) return null;
    return [
      h('p', {}, plural(items.filter((item) => !item.hideable).length, 'super-favori') + ', ' + plural(items.filter((item) => item.hideable).length, 'sujet masquable', 'sujets masquables') + '.'),
      items.length ? table(['Sujet', 'Liste', 'À vérifier'], items.map((item) => [
        item.id && item.cat ? link(ORIGIN + '/forum2.php?config=hfr.inc&cat=' + item.cat + '&post=' + item.id, 'Sujet ' + item.id) : item.id ? 'Sujet ' + item.id : 'entrée illisible',
        item.hideable ? 'masquables' : 'super-favoris', item.both ? 'dans les deux listes' : ''])) : null,
      items.some((item) => item.id && !item.cat) ? h('p', { class: 'dim' }, 'Le stockage ne dit pas dans quelle catégorie est un sujet, et HFR en a besoin pour l\'ouvrir. Seuls les sujets qui ont aussi un marque-page ont un lien.') : null,
    ];
  }

  function renderSettings(value, threads, entry) {
    const states = new Map([[true, 'actif'], [false, 'inactif'], [null, '']]);
    return table(['Réglage', 'État', 'Couleurs', 'Autres valeurs'], decodeSettings(entry).map((item) => [
      item.name, states.get(item.active),
      h('span', {}, item.colors.map(([name, color]) => h('span', { class: 'color' }, h('span', { class: 'swatch', style: 'background:' + color }), name + ' ' + color))),
      item.others.map(([name, other]) => name + ' : ' + JSON.stringify(other)).join(', ')]));
  }

  // --- Comparison with a backup

  function describeItem(key, item, threads) {
    if (key === 'mpFlags' && isObject(item) && positiveInteger(item.post)) {
      const { id, page } = positionOf(item);
      return (threads[id] || 'MP ' + id) + (page ? ', page ' + page : '');
    }
    if (key === 'blacklist' && isObject(item) && typeof item.username === 'string') return item.username;
    if (key === 'bookmarks' && isObject(item) && typeof item.label === 'string') return item.label;
    return shorten(item);
  }

  function shorten(value) {
    const text = value === undefined ? 'absent' : JSON.stringify(value);
    return text.length > 120 ? text.slice(0, 120) + '…' : text;
  }

  function renderDifferences(results, threads) {
    if (!results.length) return [h('p', {}, 'Aucune différence de contenu.')];
    const states = { added: 'nouvelle clé', removed: 'clé disparue', changed: '' };
    return results.map(({ key, state, lists, fields }) => {
      const say = (item) => describeItem(key, item, threads);
      const rows = [
        ...lists.flatMap(({ removed, added, changed }) => [
          ...removed.map((item) => ['disparu', say(item)]),
          ...changed.map(([a, b]) => {
            const [from, to] = [a, b].map((items) => items.map(say).join(' et '));
            return ['modifié', from === to ? a.map(shorten).join(' et ') + ' → ' + b.map(shorten).join(' et ') : from + ' → ' + to];
          }),
          ...added.map((item) => ['ajouté', say(item)]),
        ]),
        ...fields.map(([field, a, b]) => ['modifié', (field ? field + ' : ' : '') + shorten(a) + ' → ' + shorten(b)]),
      ];
      return h('div', {}, h('h3', {}, key + (states[state] ? ' · ' + states[state] : '')), rows.length ? table(['Depuis la sauvegarde', 'Élément'], rows) : null);
    });
  }

  function compareWithBackup(backup, storage, threads) {
    const before = backup.ok ? v01Entry(backup.value) : null;
    if (!before) return [h('p', {}, 'Ce document n\'est pas une sauvegarde lisible de MPStorage 0.1.')];
    return [
      h('p', {}, 'Sauvegarde : ' + describeStamp(backup.value) + '. Maintenant : ' + describeStamp(storage.value) + '.'),
      ...renderDifferences(diffEntries(before, storage.entry || {}), threads)];
  }

  /** `change` receives the copies to keep. */
  function renderCopies(report, threads, change) {
    const { copies, storages, copiesError } = report;
    if (copiesError) return h('section', {}, h('ul', {}, finding('warn', 'Les copies locales n\'ont pas pu être lues ou enregistrées.')));
    if (!copies.length) return null;
    const result = h('div', { role: 'status' });
    const section = h('section', {}, h('h2', {}, 'Copies locales'));
    const readable = storages.filter((storage) => storage.parsed && storage.parsed.ok);
    const rows = copies.map((copy) => {
      const parsed = parseEnvelope(copy.text);
      const target = readable.find((storage) => storage.row.id === copy.post) || readable[0];
      const current = storages.some((storage) => storage.row.id === copy.post && storage.text === copy.text);
      const day = new Date(copy.at).toISOString().slice(0, 10);
      const button = (label, onclick) => h('button', { type: 'button', onclick }, label);
      return [
        formatDate(copy.at) || 'date illisible', 'MP\u00a0' + copy.post,
        (parsed.ok ? SIGNATURES[signature(parsed.value)] : 'illisible') + (current ? ', identique à maintenant' : ''),
        formatSize(utf8Size(copy.text)),
        h('div', { class: 'actions' },
          target && parsed.ok && !current ? button('Comparer', () => result.replaceChildren(
            h('h3', {}, 'Copie du ' + formatDate(copy.at)), ...compareWithBackup(parsed, target, threads))) : null,
          button('Télécharger', () => download('mpstorage-' + copy.post + '-' + day + '.json', copy.text, section)),
          button('Supprimer', () => change(copies.filter((other) => other !== copy))))];
    });
    section.append(
      h('p', { class: 'dim' }, 'Enregistrées dans l\'extension, sur ce navigateur seulement. Elles contiennent des données personnelles.'),
      table(['Date', 'MP', 'État', 'Taille', ''], rows), result);
    return section;
  }

  function renderBackupComparison(storage, threads) {
    const result = h('div', { role: 'status' });
    const input = h('input', { type: 'file', accept: '.json,application/json,text/plain', 'aria-label': 'Fichier de sauvegarde' });
    input.addEventListener('change', async () => {
      const file = input.files[0];
      if (!file) return;
      const say = (message) => result.replaceChildren(h('p', {}, message));
      let backup;
      try {
        backup = parseEnvelope(await file.text());
      } catch (_) {
        say('Ce fichier n\'a pas pu être lu.');
        return;
      }
      result.replaceChildren(...compareWithBackup(backup, storage, threads));
    });
    return h('details', { class: 'view' }, h('summary', {}, 'Comparer avec une sauvegarde'),
      h('p', {}, 'Choisissez un fichier obtenu avec « Sauvegarder » ou « Télécharger le texte brut ». Il est lu dans votre navigateur et n\'est ni envoyé ni enregistré.'),
      input, result);
  }

  const VIEWS = [
    { key: 'mpFlags', title: 'Positions de lecture des DT', render: renderFlags, open: true },
    { key: 'blacklist', title: 'Liste noire', render: renderBlacklist, open: false },
    { key: 'bookmarks', title: 'Marque-pages', render: renderBookmarks, open: false },
    { key: 'superFavs', title: 'Super-favoris', render: renderSuperFavs, open: false },
    { has: (entry) => decodeSettings(entry).length > 0, title: 'Réglages HFR4K', render: renderSettings, open: false },
  ];

  function renderViews(entry, threads, editing) {
    return VIEWS.filter(({ key, has }) => (has ? has(entry) : Object.hasOwn(entry, key))).map(({ key, title, render, open }) => {
      const content = render(entry[key], threads, entry, editing) || [h('p', {}, 'Format inattendu : voyez l\'arbre ci-dessous.')];
      return h('details', { class: 'view', 'data-view': title, ...(open ? { open: '' } : {}) }, h('summary', {}, title), content);
    });
  }

  /** `save` receives the storage message to point to, or null to remove the pointer. */
  function renderPointer(report, save) {
    const { profile, storages, scan } = report;
    const state = pointerState(profile, storages);
    const box = h('div', {}, h('h3', {}, 'Emplacement dans votre profil'));
    if (state === 'unreadable') {
      box.append(h('p', {}, 'Non vérifié : ' + profile.error + '.'));
      return box;
    }
    const pointer = profile.pointers.find(({ version }) => version === 1);
    const next = profile.pointers.some(({ version }) => version === 2);
    const candidates = scan.complete && report.account
      ? storages.filter(({ numreponse, parsed }) => numreponse && parsed.ok && libraryAccepts(parsed.value)) : [];
    const messages = {
      absent: 'Pas enregistré. Les outils doivent parcourir votre boîte pour trouver le MP de stockage.',
      valid: 'Enregistré (' + (pointer && pointer.keyword) + ') : l\'inspecteur retrouve le MP ' + (pointer && pointer.id) + ' sans parcourir la boîte, même sur un autre navigateur.',
      stale: 'L\'emplacement enregistré (' + (pointer && pointer.keyword) + ') ne mène à aucun MP de stockage trouvé ici.',
      several: 'Plusieurs emplacements sont enregistrés : aucun n\'est suivi.',
    };
    box.append(h('p', {}, messages[state]));
    if (next) box.append(h('p', { class: 'dim' }, 'Un emplacement pour MPStorage2 est aussi présent. L\'inspecteur ne le lit pas encore et n\'y touche pas.'));

    const actions = h('div', { class: 'actions' });
    const ask = (storage) => {
      const status = h('div', { role: 'status' });
      const confirm = h('button', {
        type: 'button',
        onclick: async () => {
          confirm.disabled = cancel.disabled = true;
          status.textContent = 'Enregistrement…';
          try {
            await save(storage && { id: storage.row.id, numreponse: storage.numreponse });
          } catch (error) {
            if (!(error instanceof HfrError)) console.error('[MPStorage Inspector]', error);
            cancel.disabled = false;
            status.replaceChildren(h('p', {}, 'Échec : ' + error.message + '.'), ...(error.lost && error.lost.length
              ? [h('p', {}, 'Alertes à vérifier, et à remettre si elles manquent :'), h('pre', {}, error.lost.join('\n'))] : []));
          }
        },
      }, storage ? 'Enregistrer' : 'Retirer');
      const cancel = h('button', { type: 'button', onclick: () => box.replaceWith(renderPointer(report, save)) }, 'Annuler');
      actions.replaceChildren(h('div', {},
        h('p', {}, storage
          ? 'Ajouter « mps1:' + storage.row.id + ':' + storage.numreponse + ' » aux mots-clés de votre profil (Mes notifications) ?' + (state === 'absent' ? '' : ' Il remplacera ce qui est enregistré.')
          : 'Retirer l\'emplacement des mots-clés de votre profil ?'),
        h('p', { class: 'dim' }, 'Vos alertes sont conservées. Aucun MP n\'est modifié.'),
        h('div', { class: 'actions' }, confirm, cancel), status));
      confirm.focus();
    };
    const button = (label, storage) => h('button', { type: 'button', onclick: () => ask(storage) }, label);
    if (state !== 'valid') {
      for (const storage of candidates) actions.append(button(candidates.length > 1 ? 'Enregistrer le MP ' + storage.row.id : 'Enregistrer l\'emplacement', storage));
      if (candidates.length > 1) box.append(h('p', { class: 'dim' }, 'Trouvez d\'abord le bon MP avec les étapes ci-dessus.'));
      else if (!candidates.length && storages.length) box.append(h('p', { class: 'dim' }, 'Pour l\'enregistrer, il faut un parcours complet de la boîte et un stockage lisible.'));
    }
    if (state !== 'absent' && report.account) actions.append(button('Retirer', null));
    if (actions.childNodes.length) box.append(actions);
    return box;
  }

  function renderSummary(report, save) {
    if (report.followed) {
      return [
        h('p', {}, 'MP de stockage ouvert grâce à l\'emplacement enregistré dans votre profil.'),
        h('p', { class: 'dim' }, 'La boîte n\'a pas été parcourue : ni les doublons, ni les titres des DT ne sont connus. Pour les chercher, reparcourez la boîte.'),
        renderPointer(report, save)];
    }
    const { scan, storages, others, picks } = report;
    const nodes = [h('p', {}, plural(scan.pagesRead, 'page') + ' de MP ' + (scan.pagesRead > 1 ? 'lues' : 'lue') + ' · '
      + plural(storages.length, 'MP de stockage', 'MP de stockage') + '.')];
    const list = [];
    if (report.scannedAt) {
      nodes.push(h('p', { class: 'dim' }, 'Boîte parcourue le ' + formatDate(report.scannedAt) + ', contenu relu à l\'instant. Pour chercher un nouveau doublon, reparcourez la boîte.'));
      if (storages.some((storage) => storage.error)) list.push(finding('warn', 'Un MP retenu n\'est plus lisible. Reparcourez la boîte pour mettre la liste à jour.'));
    }
    if (!scan.complete) {
      const missing = scan.failed.length ? ' Pages non lues : ' + scan.failed.join(', ') + '.' : '';
      list.push(finding('warn', 'Parcours incomplet' + (scan.stopped ? ', ' + scan.stopped : '') + '.' + missing + ' Un MP de stockage peut s\'y trouver.', 'reparcourez la boîte dans quelques minutes.'));
    }
    if (!storages.length && scan.complete) list.push(finding('info', 'Aucun MP de stockage : aucun script MPStorage n\'a servi sur ce compte, ou le MP a été supprimé.'));
    if (storages.length > 1) list.push(finding('warn', 'Le stockage est en double. Chaque script garde en mémoire le MP qu\'il a trouvé la première fois : deux scripts peuvent donc écrire dans deux MP différents.',
      'ne supprimez rien tout de suite, suivez les étapes sous le tableau.'));
    if (storages.length && !picks.library) list.push(finding('bad', 'La bibliothèque MPStorage ne trouverait aucun MP de stockage : un script nouvellement installé en créerait un autre.',
      'n\'installez pas de nouveau script MPStorage pour l\'instant.'));
    if (picks.library && picks.redface2 && picks.library.id !== picks.redface2.id) {
      list.push(finding('warn', 'Les scripts et Redface 2 ne choisiraient pas le même MP.'));
    }
    if (list.length) nodes.push(h('ul', {}, list));

    if (storages.length > 1) {
      const { empty, latest } = sortDuplicates(storages);
      nodes.push(h('h3', {}, 'Comparaison des doublons'), table(
        ['MP', 'Page', 'Dernier message', 'État', 'Taille', 'Dernière écriture', 'Clés', 'Choisi par'],
        storages.map(({ row, text, value, signature: state, inventory: keys }) => [
          threadLink(row), String(row.page), row.date,
          text === undefined ? 'illisible' : SIGNATURES[state] + (state !== 'new' && empty.includes(row.id) ? ', aucune donnée de script' : ''),
          text === undefined ? '' : formatSize(utf8Size(text)),
          h('span', {}, isObject(value) ? describeStamp(value) : '', row.id === latest ? h('b', {}, ' · la plus récente') : null),
          keys ? keys.map((item) => item.key).join(', ') || 'aucune' : '',
          [picks.library && picks.library.id === row.id ? 'scripts' : null,
            picks.redface2 && picks.redface2.id === row.id ? 'Redface 2' : null].filter(Boolean).join(', '),
        ])),
      h('p', { class: 'dim' }, '« Choisi par » : le MP que chacun prendrait en cherchant maintenant. Le MP déjà gardé en mémoire par un script n\'est pas visible d\'ici.'),
      h('h3', {}, 'Trouver le bon MP'),
      h('ol', {},
        h('li', {}, 'Sauvegardez chaque MP, avec le bouton à côté de son titre.'),
        h('li', {}, 'Changez un réglage dans le script concerné, puis rouvrez l\'inspecteur. Le MP dont la dernière écriture a changé est celui que ce script utilise sur ce navigateur.'),
        h('li', {}, 'Refaites l\'essai avec vos autres scripts et sur vos autres postes : ils peuvent utiliser un autre MP, même si ce n\'est pas le plus récent.'),
        h('li', {}, 'Vérifiez que les MP restants ne contiennent rien d\'utile, puis supprimez-les.'),
        h('li', {}, 'Si un script utilisait un MP supprimé, désinstallez-le puis réinstallez-le : il garde en mémoire le numéro de son MP.')),
      h('p', { class: 'dim' }, 'Ne vous fiez pas à la date affichée dans la boîte de MP : elle ne change pas quand un script écrit dans le MP. Si aucune dernière écriture ne change, ne supprimez rien.'));
    }
    if (others.length) {
      nodes.push(h('h3', {}, 'Autres MP échangés avec MultiMP'),
        h('ul', {}, others.map((row) => h('li', {}, threadLink(row), ' · ' + row.subject + ' · ' + row.date))));
    }
    if (storages.length || report.profile.pointers.length) nodes.push(renderPointer(report, save));
    return nodes;
  }

  function renderStructure(storage, mount) {
    const text = JSON.stringify(shapeOf(storage.value), null, 2);
    const status = h('span', { class: 'dim', role: 'status' });
    mount.replaceChildren(
      h('h3', {}, 'Structure seule'),
      h('p', {}, 'Types, nombres et tailles, sans vos données. Les noms de clés inconnus sont masqués, sauf ceux de premier niveau, qui identifient les scripts. Relisez avant de partager.'),
      h('pre', { tabindex: '0' }, text),
      h('div', { class: 'actions' },
        h('button', { type: 'button', onclick: () => copy(text, status) }, 'Copier la structure'),
        h('button', { type: 'button', onclick: () => download('mpstorage-structure.json', text, mount) }, 'Télécharger la structure'),
        status));
  }

  /** `edit` is null unless the user allowed changes: { fresh, remove(storage, text, key, indexes), undo(storage, text, notice) }. */
  function renderStorage(storage, threads, edit) {
    const { row, text, notice } = storage;
    const editing = edit && storage.numreponse && storage.entry && libraryAccepts(storage.value)
      ? { fresh: edit.fresh, remove: (...args) => edit.remove(storage, text, ...args) } : null;
    const section = h('section', { 'data-post': String(row.id) });
    const save = () => download(backupName(storage), text, section);
    // Offered for broken documents too: that is when a backup matters most.
    const known = row.page !== undefined; // false when opened through the pointer
    section.append(
      h('div', { class: 'title' }, h('h2', {}, threadLink(row)), text === undefined ? null : h('button', {
        type: 'button', onclick: save, title: 'Télécharger le texte brut de ce MP. Il contient des données personnelles : ne le publiez pas.',
      }, '↓ Sauvegarder')),
      h('p', { class: 'dim' }, !known ? 'Ouvert directement' : 'Page ' + row.page + ' de la boîte · dernier message ' + (row.date || 'sans date') + ' · correspondant ' + (row.correspondent || 'inconnu')));
    const addNotice = () => {
      if (notice) section.append(h('div', { class: 'notice', role: 'status', tabindex: '-1' }, h('p', {}, notice.message), notice.undo && edit
        ? h('div', { class: 'actions' }, h('button', { type: 'button', onclick: (event) => { event.target.disabled = true; edit.undo(storage, text, notice); } },
          notice.risky ? 'Télécharger ce contenu, puis le remplacer par l\'ancien' : 'Remettre l\'ancien contenu')) : null));
    };
    const findings = (storage.findings || []).map((item) => finding(item.level, item.message, item.advice));
    if (storage.error) findings.push(finding('bad', storage.error));
    if (storage.blindSpot) findings.push(finding('warn', 'Invisible pour la bibliothèque MPStorage : ' + storage.blindSpot + '.',
      'un script déjà installé peut continuer à l\'utiliser. Un script installé maintenant risque d\'en créer un second.'));
    if (known && row.correspondent.toLowerCase() !== STORAGE_RECIPIENT) {
      findings.push(finding('warn', 'Le correspondant n\'est pas MultiMP : ce MP n\'a pas été créé par la bibliothèque.'));
    }
    section.append(h('h3', {}, 'Santé'), h('ul', {}, findings));
    if (text === undefined) return section;

    if (storage.parsed.excerpt) {
      section.append(h('p', {}, 'Le texte autour de l\'erreur :'), h('pre', {}, storage.parsed.excerpt));
    }
    if (storage.entry) {
      section.append(h('h3', {}, 'Clés de l\'entrée 0.1'), storage.inventory.length
        ? table(['Clé', 'Contenu', 'Scripts connus', 'Éléments', 'Taille', 'Dernière écriture', 'Âge'], storage.inventory.map((item) => [
          item.key, item.label || 'inconnu', item.tools.join(', ') || 'inconnus',
          item.count === null ? '' : String(item.count), formatSize(item.size), item.stamp || '', item.age]))
        : h('p', {}, 'Aucune clé : aucun script n\'a rien enregistré.'), ...renderViews(storage.entry, threads, editing), renderComparison(storage.entry, threads));
    }
    if (storage.parsed.ok) {
      const tree = renderTree(storage.value);
      if (tree.tagName === 'DETAILS') tree.open = true;
      section.append(h('h3', {}, 'Contenu'), h('div', { class: 'tree' }, tree));
    }
    if (storage.parsed.ok) section.append(renderBackupComparison(storage, threads));
    const status = h('span', { class: 'dim', role: 'status' });
    const structure = h('div');
    section.append(
      h('details', {}, h('summary', {}, 'Texte brut'), h('pre', { tabindex: '0' }, text)),
      h('div', { class: 'actions' },
        h('button', { type: 'button', onclick: () => copy(text, status) }, 'Copier le texte brut'),
        h('button', { type: 'button', onclick: save, title: 'Sauvegarde du MPStorage' }, '↓ Télécharger le texte brut'),
        storage.parsed.ok ? h('button', { type: 'button', onclick: () => renderStructure(storage, structure) }, 'Voir la structure à partager') : null,
        status),
      h('p', { class: 'dim' }, 'Le texte brut contient des données personnelles (pseudos, MP, sujets) : ne le publiez pas.'),
      structure);
    addNotice();
    return section;
  }

  // ---------------------------------------------------------------------
  // Colours: those the forum really shows. HFR lets members choose theirs, and extensions darken it,
  // so the system's dark mode says nothing about the page.
  // ---------------------------------------------------------------------

  const DEFAULT_COLORS = { bg: [255, 255, 255], fg: [28, 30, 33] };
  // Each accent on light and on dark backgrounds.
  const ACCENTS = {
    ok: [[26, 127, 55], [87, 194, 122]],
    warn: [[138, 90, 0], [224, 176, 64]],
    bad: [[183, 28, 28], [255, 143, 134]],
    link: [[11, 87, 208], [138, 180, 248]],
  };
  const MIN_CONTRAST = 4.5;

  /** Opaque colours only: anything else is null. */
  function parseColor(text) {
    const parts = /^rgba?\((.+)\)$/.exec(text || '');
    const numbers = parts ? parts[1].split(/[\s,/]+/).map(Number) : [];
    const valid = numbers.length >= 3 && numbers.every(Number.isFinite) && (numbers.length === 3 || numbers[3] === 1);
    return valid ? numbers.slice(0, 3) : null;
  }

  function luminance(color) {
    const [r, g, b] = color.map((channel) => {
      const c = channel / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }

  function contrast(a, b) {
    const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
    return (high + 0.05) / (low + 0.05);
  }

  function mix(a, b, share) {
    return a.map((channel, i) => Math.round(channel + (b[i] - channel) * share));
  }

  function buildTheme(bg, fg) {
    if (!bg || !fg || contrast(bg, fg) < MIN_CONTRAST) ({ bg, fg } = DEFAULT_COLORS);
    const dim = mix(fg, bg, 0.3);
    const colors = {
      bg, fg, soft: mix(bg, fg, 0.06), line: mix(bg, fg, 0.2),
      dim: contrast(dim, bg) >= MIN_CONTRAST ? dim : fg,
    };
    for (const [name, pair] of Object.entries(ACCENTS)) {
      const best = contrast(pair[0], bg) >= contrast(pair[1], bg) ? pair[0] : pair[1];
      colors[name] = contrast(best, bg) >= MIN_CONTRAST ? best : fg; // a mid-tone background: stay readable
    }
    return { dark: luminance(bg) < luminance(fg), colors };
  }

  function readForumTheme() {
    const sample = document.querySelector('.cBackCouleurTab1, .messagetable td, .cBackCouleurTab2, .arbo');
    if (!sample) return buildTheme(null, null);
    let bg = null;
    for (let node = sample; node && !bg; node = node.parentElement) bg = parseColor(getComputedStyle(node).backgroundColor);
    return buildTheme(bg || DEFAULT_COLORS.bg, parseColor(getComputedStyle(sample).color));
  }

  function applyTheme(box, { dark, colors }) {
    for (const [name, color] of Object.entries(colors)) box.style.setProperty('--' + name, 'rgb(' + color.join(', ') + ')');
    box.style.setProperty('color-scheme', dark ? 'dark' : 'light');
  }

  let display = 'page'; // or 'overlay'

  async function setDisplay(value, store = extensionStore) {
    display = value;
    if (panel) panel.settle();
    await store.set('display', value);
  }

  let panel = null;
  let writing = false; // one change at a time, even when the panel is closed and opened again meanwhile
  let pausedUntil = 0; // after a write HFR did not answer: it could still be carried out, over a newer one
  const PAUSE_MS = 60000;

  function renderOptions(store, refreshCopies, allowing) {
    allowing.addEventListener('change', async () => {
      try {
        await store.set('allow-editing', allowing.checked);
        status.textContent = '';
      } catch (error) {
        console.warn('[MPStorage Inspector] option non enregistrée', error);
        status.textContent = 'Le choix n\'a pas pu être enregistré : il ne vaut que pour cette page.';
      }
    });
    const copying = h('input', { type: 'checkbox' });
    store.get('keep-copies').then((value) => { copying.checked = value === true; }, () => {});
    copying.addEventListener('change', async () => {
      try {
        await store.set('keep-copies', copying.checked);
        await refreshCopies();
        status.textContent = copying.checked ? '' : 'Les copies déjà faites sont gardées : supprimez-les en bas de l\'inspecteur si vous n\'en voulez plus.';
      } catch (error) {
        console.warn('[MPStorage Inspector] option des copies non appliquée', error);
        status.textContent = 'Ce choix n\'a pas pu être appliqué.';
      }
    });
    const status = h('span', { class: 'dim', role: 'status' });
    const group = (name, legend, choices, current, apply) => h('fieldset', {}, h('legend', {}, legend),
      choices.map(([value, label]) => {
        const radio = h('input', { type: 'radio', name, value });
        radio.checked = value === current;
        radio.addEventListener('change', async () => {
          try {
            await apply(value, store);
            status.textContent = '';
          } catch (error) {
            console.warn('[MPStorage Inspector] option non enregistrée', error);
            status.textContent = 'Le choix n\'a pas pu être enregistré : il ne vaut que pour cette page.';
          }
        });
        return h('label', {}, radio, ' ', label);
      }));
    return h('div', { class: 'options', hidden: '' },
      group('place', 'Bouton MPStorage', [
        ['top', 'À côté de « FORUM HardWare.fr »'],
        ['bar', 'Dans la barre du haut'],
        ['bottom', 'En bas de page'],
        ['hidden', 'Masqué (ouverture par le menu de l\'extension)'],
      ], buttonPlace, setPlace),
      group('display', 'Affichage', [['page', 'Dans la page'], ['overlay', 'Par-dessus la page']], display, setDisplay),
      h('fieldset', {}, h('legend', {}, 'Copies locales'),
        h('label', {}, copying, ' Garder une copie du stockage à chaque changement'),
        h('div', { class: 'dim' }, 'Les ' + COPIES_PER_MESSAGE + ' dernières, sur ce navigateur, à l\'ouverture de l\'inspecteur.')),
      h('fieldset', {}, h('legend', {}, 'Suppression'),
        h('label', {}, allowing, ' Permettre de supprimer des entrées du stockage'),
        h('div', { class: 'dim' }, 'Positions de DT et liste noire. Modifie votre MP de stockage, après confirmation.')),
      status);
  }

  function openPanel(options = {}) {
    if (panel) {
      panel.focus();
      return panel.ready;
    }
    const previousFocus = document.activeElement;
    const host = document.createElement('div');
    const root = host.attachShadow({ mode: 'open' });
    let inPage = false;
    const scrollBefore = window.scrollY;
    let scrolled = false;
    let controller = null;

    const main = h('main', {});
    const close = () => {
      controller.abort();
      document.removeEventListener('keydown', onKey, true);
      host.remove();
      panel = null;
      if (scrolled) window.scrollTo(window.scrollX, scrollBefore);
      if (previousFocus && previousFocus.focus) previousFocus.focus({ preventScroll: true });
    };
    const onKey = (event) => {
      // Inside the page, Escape may be meant for something else, such as a reply being written.
      if (event.key === 'Escape' && (!inPage || document.activeElement === host)) close();
    };
    const store = options.store || extensionStore;
    let shown = null;
    const allowing = h('input', { type: 'checkbox' });
    const applyEditing = () => {
      mode.textContent = VERSION + (allowing.checked ? ' · suppression permise' : ' · ne modifie aucun MP');
      if (shown && !refresh.disabled) show(shown);
    };
    let chosen = false; // the user's choice wins over the stored one, however late that one arrives
    allowing.addEventListener('change', () => { chosen = true; applyEditing(); });
    const optionRead = store.get('allow-editing').then((value) => {
      if (chosen || value !== true) return;
      allowing.checked = true;
      applyEditing();
    }, () => {});

    /** Every change of a storage message goes through here. `prepare` runs first, and may refuse with an HfrError. */
    const change = async (storage, source, prepare, { done, failed, canUndo }) => {
      if (refresh.disabled) return; // this panel is already writing, and shows it
      const report = shown;
      const { undo, risky } = storage.notice || {};
      let ours = false;
      try {
        if (writing) throw new HfrError('une autre modification est en cours');
        if (Date.now() < pausedUntil) throw new HfrError('HFR n\'a pas confirmé la modification précédente. Attendez une minute, puis reparcourez la boîte');
        writing = refresh.disabled = ours = true;
        if (!allowing.checked) throw new HfrError('la suppression n\'est plus permise dans les options');
        // What was confirmed was chosen in `source`: its positions mean nothing in another text.
        if (storage.text !== source) throw new HfrError('le stockage affiché a changé, recommencez');
        const next = prepare();
        await replaceStorage({ id: storage.row.id, numreponse: storage.numreponse }, source, next, report.account, { ...options, isAllowed: () => panel !== null && panel.host === host && allowing.checked }); // closing the panel cancels too
        Object.assign(storage, describe(next), { notice: { message: done, undo: canUndo ? source : null }, saved: next });
      } catch (error) {
        if (!(error instanceof HfrError)) console.error('[MPStorage Inspector]', error);
        if (error.pause) pausedUntil = Date.now() + PAUSE_MS;
        const message = failed + ' : ' + (error instanceof HfrError ? error.message : 'erreur inattendue (' + error.message + ')') + '.';
        storage.notice = { message, undo, risky };
        if (error.actual !== undefined) {
          // Perhaps damaged by HFR, perhaps written by another script: only the user can tell.
          try {
            Object.assign(storage, describe(error.actual));
            storage.notice = { message: message + ' Un autre script a peut-être écrit entre-temps : regardez le contenu ci-dessous avant de choisir.', undo: source, risky: true };
          } catch (_) {
            storage.notice = { message: message + ' Il ne peut pas être affiché. L\'ancien contenu est dans le fichier téléchargé.' };
          }
        }
      } finally {
        if (ours) writing = false;
      }
      let { copies } = report;
      try {
        copies = await updateCopies(store, report.account, report.storages);
      } catch (error) {
        console.warn('[MPStorage Inspector] copies locales indisponibles', error);
      }
      if (ours) refresh.disabled = false;
      if (!shown || shown.storages !== report.storages) return;
      show({ ...shown, copies });
      const notice = main.querySelectorAll('section')[report.storages.indexOf(storage)]?.querySelector('.notice');
      if (notice) notice.focus({ preventScroll: true });
    };
    const edit = {
      remove: (storage, source, key, indexes) => change(storage, source, () => {
        const next = removeItems(source, key, indexes);
        if (next === null) throw new HfrError('le contenu de ce MP a une forme inattendue, rien n\'a été modifié');
        // What this panel wrote itself only lacks entries that the first file has.
        if (storage.saved !== source) download(backupName(storage), source, main);
        return next;
      }, {
        done: plural(indexes.length, 'entrée supprimée', 'entrées supprimées')
          + '. Rechargez vos pages du forum, celle-ci comprise : un script qui a gardé l\'ancien contenu pourrait le remettre. Après le rechargement, l\'ancien contenu n\'est plus que dans le fichier téléchargé. Relire un DT peut aussi recréer sa position.',
        failed: 'Échec de la suppression',
        canUndo: true,
      }),
      undo: (storage, source, { undo, risky }) => change(storage, source, () => {
        if (risky) download(backupName(storage), source, main);
        return undo;
      }, { done: 'L\'ancien contenu est remis.', failed: 'Échec', canUndo: false }),
    };
    const views = () => [...main.querySelectorAll('section[data-post] details[data-view]')]
      .map((view) => [view.closest('section').dataset.post + ' ' + view.dataset.view, view]);
    /** Draws the report again. The user keeps their place: what was open, and the scroll position. */
    const show = (report) => {
      const wasOpen = new Map(views().map(([name, view]) => [name, view.open]));
      const place = [window.scrollY, main.scrollTop];
      draw(report);
      for (const [name, view] of views()) if (wasOpen.has(name)) view.open = wasOpen.get(name);
      if (window.scrollY !== place[0]) window.scrollTo(window.scrollX, place[0]);
      if (main.scrollTop !== place[1]) main.scrollTop = place[1];
    };
    const draw = (report) => {
      shown = report;
      const titles = { ...Object.fromEntries(report.scan.rows.map((row) => [row.id, row.subject])), ...report.threads };
      const copies = renderCopies(report, titles, async (kept) => {
        try {
          await writeCopies(store, report.account, kept);
          if (shown === report) show({ ...report, copies: kept });
        } catch (error) {
          console.warn('[MPStorage Inspector] copies locales non modifiées', error);
          if (shown === report) show({ ...report, copiesError: true });
        }
      });
      const save = async (target) => {
        const pointers = await savePointer(target, report.account, options);
        if (shown === report) show({ ...report, profile: { pointers } });
      };
      main.replaceChildren(...renderSummary(report, save), ...report.storages.map((storage) => renderStorage(storage, titles,
        allowing.checked && report.account ? { ...edit, fresh: report.scan.complete && !report.scannedAt } : null)), ...(copies ? [copies] : []));
    };
    /** Applies the option to what is on screen, without reading the forum again. */
    const refreshCopies = async () => {
      const report = shown;
      if (!report || !report.account) return;
      const copies = await updateCopies(store, report.account, report.storages);
      if (shown === report) show({ ...report, copies });
    };
    const run = async (rescan) => {
      shown = null;
      if (controller) controller.abort();
      const current = controller = new AbortController();
      const progress = h('p', { role: 'status' }, 'Lecture…');
      main.replaceChildren(progress);
      try {
        await optionRead;
        const report = await inspect({
          ...options,
          rescan,
          signal: current.signal,
          onProgress: (page, last) => { progress.textContent = 'Lecture de la boîte de MP, page ' + page + (last > page ? ' sur ' + last + ' ou plus' : '') + '…'; },
        });
        if (current.signal.aborted) return;
        show(report);
      } catch (error) {
        if (current.signal.aborted) return;
        if (!(error instanceof HfrError)) console.error('[MPStorage Inspector]', error);
        main.replaceChildren(h('ul', {}, finding('bad', error.message)));
      }
    };

    const refresh = h('button', { type: 'button', onclick: () => { panel.ready = run(true); } }, 'Reparcourir la boîte');
    const settings = renderOptions(store, refreshCopies, allowing);
    const mode = h('span', { class: 'dim' }, VERSION + ' · ne modifie aucun MP');
    const settingsButton = h('button', {
      type: 'button',
      'aria-expanded': 'false',
      onclick: () => {
        settings.hidden = !settings.hidden;
        settingsButton.setAttribute('aria-expanded', String(!settings.hidden));
      },
    }, 'Options');
    const box = h('div', { 'aria-label': 'MPStorage Inspector' },
      h('header', {}, h('h1', {}, 'MPStorage Inspector ', mode),
        link(REPOSITORY, 'GitHub'),
        settingsButton, refresh, h('button', { type: 'button', onclick: close }, 'Fermer')),
      settings, main);
    applyTheme(box, readForumTheme());
    root.append(h('style', {}, CSS), box);
    /** Puts the panel where the display option says. Moving it keeps its content. */
    const settle = () => {
      const breadcrumb = display === 'page' ? document.querySelector('.arbo') : null;
      const focused = root.activeElement;
      inPage = Boolean(breadcrumb);
      box.className = 'panel ' + (inPage ? 'page' : 'overlay');
      box.setAttribute('role', inPage ? 'region' : 'dialog');
      // Inline styles, because the panel's own sheet resets its host. HFR floats the breadcrumb: a margin would vanish above.
      host.style.cssText = inPage ? 'display:block; clear:both; padding:12px 0;' : '';
      if (inPage) breadcrumb.after(host);
      else document.body.append(host);
      if (focused) {
        focused.focus({ preventScroll: true });
        if (inPage) scrollToPanel();
      }
    };
    const scrollToPanel = () => {
      const { top } = host.getBoundingClientRect();
      if (top >= 0 && top <= window.innerHeight * 0.7) return;
      scrolled = true;
      host.scrollIntoView({ block: 'start' });
    };
    settle();
    document.addEventListener('keydown', onKey, true);
    const reveal = () => {
      if (inPage) scrollToPanel();
      refresh.focus({ preventScroll: true });
    };
    panel = { focus: reveal, ready: null, host, close, settle };
    reveal();
    panel.ready = run(false);
    return panel.ready;
  }

  // =====================================================================
  // BUTTON on the forum's pages: in the breadcrumb, or as a plain link in the menu bar or the footer
  // =====================================================================

  const BUTTON_ID = 'mpstorage-inspector-button';
  const PLACES = ['top', 'bar', 'bottom', 'hidden'];

  function addTopButton() {
    const breadcrumb = document.querySelector('.arbo');
    if (!breadcrumb) return;
    const button = h('button', {
      type: 'button',
      id: BUTTON_ID,
      title: 'Inspecter le MPStorage (lecture seule)',
      style: 'margin-left:10px; padding:0 6px; font:11px/16px sans-serif; cursor:pointer;',
      onclick: () => openPanel(),
    }, 'MPStorage');
    // Next to the forum's name: the breadcrumb goes on over several lines, down to the topic title.
    const home = breadcrumb.querySelector('a');
    if (home) home.after(button);
    else breadcrumb.append(button);
  }

  function plainLink(attributes) {
    return h('a', {
      ...attributes,
      href: '#',
      role: 'button',
      title: 'Inspecter le MPStorage (lecture seule)',
      onclick: (event) => { event.preventDefault(); openPanel(); },
    }, 'MPStorage');
  }

  /** In HFR's menu bar, left of the search link. False when that link is missing. */
  function addBarLink() {
    const search = document.querySelector('.hfrheadmenu a[href*="/search.php"]');
    if (!search) return false;
    search.before(h('span', { id: BUTTON_ID }, plainLink({ class: search.className }), ' | '));
    return true;
  }

  /** At the end of HFR's last line, looking like its links. False when that line is missing. */
  function addFooterLink() {
    const neighbour = document.querySelector('a[href*="hardware.fr/html/donnees_personnelles"]');
    if (!neighbour) return false;
    const open = plainLink();
    neighbour.parentElement.append(h('span', { id: BUTTON_ID }, ' - ', open));
    return true;
  }

  let buttonPlace = 'top';

  async function readPlace(store) {
    try {
      const place = await store.get('button-place');
      if (PLACES.includes(place)) return place;
      return await store.get('button-hidden') === true ? 'hidden' : 'top'; // setting of version 0.2.0
    } catch (_) {
      return 'top';
    }
  }

  function showButton(place) {
    buttonPlace = place;
    const current = document.getElementById(BUTTON_ID);
    if (current) current.remove();
    if (place === 'hidden' || (place === 'bottom' && addFooterLink()) || (place === 'bar' && addBarLink())) return;
    addTopButton();
  }

  async function setPlace(place, store = extensionStore) {
    showButton(place);
    await store.set('button-place', place);
  }

  async function start(store = extensionStore) {
    try {
      if (await store.get('display') === 'overlay') display = 'overlay';
    } catch (_) { /* keep the default */ }
    showButton(await readPlace(store));
  }

  // =====================================================================
  // START: no request is sent until the user asks for it
  // =====================================================================

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      STORAGE_HASH, HfrError, hfrGet, parseKeywords, parsePointer, savePointer, pointerState, removeItems, replaceStorage, parseInboxPage, parseFirstNumreponse, parseEditForm, scanInbox,
      parseEnvelope, health, inventory, signature, predictPicks, shapeOf, inspect, safeUrl, renderTree,
      decodeFlags, decodeBlacklist, decodeBookmarks, decodeSuperFavs, decodeSettings, diffEntries, addCopy, sortDuplicates, parseMultiMp, compareWithMultiMp, start, setPlace, setDisplay, buildTheme, contrast, parseColor, openPanel, getPanel: () => panel, endPause: () => { pausedUntil = 0; },
    };
    return;
  }

  const register = typeof GM_registerMenuCommand !== 'undefined'
    ? GM_registerMenuCommand
    : (name, run) => GM.registerMenuCommand(name, run);
  register('Inspecter MPStorage', () => openPanel());
  start();
})();
