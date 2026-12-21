(function () {
  var EN = {
    'Oberfläche wird geladen …': 'Loading interface …',
    'Einstellungen …': 'Settings …',
    'Hintergrundprozess wird gestartet …': 'Starting background process …',
    'Module werden geladen …': 'Loading modules …',
    'Übersetzungen …': 'Translations …',
    'Oberfläche wird aufgebaut …': 'Building interface …',
    'Katalog …': 'Catalog …',
    'Projekte …': 'Projects …',
    'Fertig': 'Done',
    'Erneut versuchen': 'Try again',
    'Server nicht erreichbar – der Start ist gescheitert.': 'Server not reachable – start failed.',
    'Der Start ist gescheitert.': 'Start failed.',
    'Server nicht erreichbar': 'Server not reachable',
    'Die Verbindung wird automatisch wiederhergestellt.': 'The connection is restored automatically.',
    'Die Oberfläche konnte nicht vollständig geladen werden.': 'The interface could not be loaded completely.',
    'Geräte werden geladen …': 'Loading devices …',
    'Anlage wird geladen …': 'Loading plant …',
    'Gerätemanager': 'Device Manager'
  };
  var CSS_KEY = 'openknx.cssReload', CSS_GAP = 10000, CSS_WAIT = [500, 1000, 2000], cssBusy = false;
  function cssFailed(url) {
    if (cssBusy) return;
    cssBusy = true;
    var last = 0;
    try { last = parseInt(sessionStorage.getItem(CSS_KEY), 10) || 0; } catch { }
    if (last && Date.now() - last < CSS_GAP) { if (window.__splash) window.__splash.fail('Die Oberfläche konnte nicht vollständig geladen werden.', url); return; }
    var n = 0;
    function again() { setTimeout(probe, CSS_WAIT[Math.min(n++, CSS_WAIT.length - 1)]); }
    function probe() {
      if (typeof fetch !== 'function') { reload(); return; }
      fetch(url, { cache: 'no-store' }).then(function (r) {
        var type = (r.headers && r.headers.get && r.headers.get('content-type')) || '';
        if (r.ok && !/text\/html/i.test(type)) reload(); else again();
      }, again);
    }
    function reload() {
      try { sessionStorage.setItem(CSS_KEY, String(Date.now())); } catch { }
      try { var h = window.__splash && window.__splash.onBeforeReload; if (typeof h === 'function') h(); } catch { }
      location.reload();
    }
    again();
  }

  window.addEventListener('error', function (e) {
    var t = e.target;
    if (t && t.tagName === 'SCRIPT') { if (window.__splash) window.__splash.fail('Der Start ist gescheitert.', String(t.getAttribute('src') || '')); }
    else if (t && t.tagName === 'LINK' && /stylesheet/i.test(String(t.rel || (t.getAttribute && t.getAttribute('rel')) || ''))) cssFailed(String(t.href || t.getAttribute('href') || ''));
  }, true);
  (function () {
    var links = (document.head || document).querySelectorAll('link[rel~="stylesheet"]');
    for (var i = 0; i < links.length; i++) if (!links[i].sheet) { cssFailed(String(links[i].href || '')); return; }
  })();

  var root = document.getElementById('ld-splash');
  if (!root) return;
  var tpl = root.cloneNode(true);
  var logoImg = root.querySelector('.ld-logo img');
  var fill, bar, stepEl, msgEl, detEl, retry, retryText, nameEl;
  function bind() {
    fill = root.querySelector('.ld-fill'); bar = root.querySelector('.ld-bar'); stepEl = root.querySelector('.ld-step');
    msgEl = root.querySelector('.ld-msg'); detEl = root.querySelector('.ld-detail'); retry = root.querySelector('.ld-retry'); retryText = root.querySelector('.ld-retry-text');
    nameEl = root.querySelector('.ld-name [data-de]');
  }
  bind();

  var MIN_MS = window.__OPENKNX_TEST__ ? 0 : 1000, t0 = performance.now();
  var calm = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  var smooth = !calm && !window.__OPENKNX_TEST__;
  var HEADER_BYTES = 800, WARM_MIN = 5, WARM_RATIO = 0.9, WARM_BYTES = 50000, wHit = 0, wN = 0, wXfer = 0, perfObs = null;
  try { if (performance.setResourceTimingBufferSize) performance.setResourceTimingBufferSize(1000); } catch { }
  function tally(list) {
    for (var i = 0; i < list.length; i++) {
      var e = list[i];
      if (!e || typeof e.transferSize !== 'number') continue;
      var t = e.transferSize, enc = e.encodedBodySize || 0, dec = e.decodedBodySize || 0;
      if (t === 0) { if (enc > 0 || dec > 0) { wN++; wHit++; } continue; }
      wN++;
      if (t <= HEADER_BYTES && (enc === 0 || t < enc)) wHit++; else wXfer += Math.max(0, t - HEADER_BYTES);
    }
  }
  function warm() { return wN >= WARM_MIN && wHit >= WARM_RATIO * wN && wXfer <= WARM_BYTES; }

  var FROM = 5, LOAD_TO = 70;
  var STAGES = [5, 70, 74, 78, 80, 84, 88, 92, 97, 100];
  var assets = true, nBytes = 0, expected = 0;
  var extra = 0, target = 0, disp = 0, lastT = t0;
  var lang = 'de', steps = [], pct = 0, shown = 0, errKey = '', detKey = '', finished = false, gone = false, fading = false, pending = false, gen = 0, offlineOn = false;

  var MIN_VALID = 10000, FLAT = 2000, AVG = 15000;
  function sizeOf(e) { return (e && (e.encodedBodySize || e.decodedBodySize)) || FLAT; }
  function sum(list) { var b = 0; for (var i = 0; i < list.length; i++) b += sizeOf(list[i]); return b; }
  var isViewer = root.getAttribute('data-app') === 'viewer';
  var storeKey = 'openknx.splash.assets.viewer';
  function estimate() {
    if (isViewer) try { var n = parseInt(localStorage.getItem(storeKey), 10); if (n >= MIN_VALID) return n; } catch { }
    return document.querySelector('script[src^="src/"]') ? 3000000 : 1000000;
  }
  function loadPct() {
    var e = expected || (expected = estimate()), r = nBytes <= e ? 0.95 * nBytes / e : 0.95 + 0.05 * (1 - e / nBytes);
    return FROM + (LOAD_TO - FROM - 1) * r;
  }

  function guess() {
    var s = {};
    if (isViewer) try { s = JSON.parse(localStorage.getItem('openknx.settings') || '{}') || {}; } catch { s = {}; }
    var saved = typeof s.lang === 'string' ? s.lang.trim() : '';
    var tags = saved ? [saved] : (navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language]);
    tags = tags.filter(Boolean);
    for (var i = 0; i < tags.length; i++) {
      var b = String(tags[i]).toLowerCase().split(/[-_]/)[0];
      if (b === 'de' || b === 'en') return b;
      if (saved) return 'en';
    }
    return tags.length ? 'en' : 'de';
  }
  function tr(k) { return (lang === 'en' && EN[k]) || k; }
  function curStep() {
    if (finished && shown >= 100) return 'Fertig';
    var k = steps.length ? steps[0].k : '';
    for (var i = 0; i < steps.length; i++) if (steps[i].p <= shown) k = steps[i].k;
    return k;
  }
  function paint() {
    stepEl.textContent = '';
    var cur = curStep();
    if (cur) {
      stepEl.appendChild(document.createTextNode(tr(cur)));
      if (shown < 100) { var p = document.createElement('span'); p.className = 'ld-pct'; p.textContent = ' ' + shown + ' %'; stepEl.appendChild(p); }
    }
    if (nameEl) nameEl.textContent = tr(nameEl.getAttribute('data-de'));
    retryText.textContent = tr('Erneut versuchen');
    if (errKey) msgEl.textContent = tr(errKey);
    if (detKey) detEl.textContent = tr(detKey);
    bar.setAttribute('aria-label', tr('Oberfläche wird geladen …'));
  }
  var fadeGen = 0;
  function remove(g) { if (gone || g !== fadeGen) return; gone = true; root.remove(); document.body.removeAttribute('aria-busy'); }
  function fade(g) { if (gone || g !== fadeGen) return; if (calm) { remove(g); return; } root.classList.add('fade-out'); setTimeout(function () { remove(g); }, 200); }
  function begin() {
    var g = fadeGen;
    requestAnimationFrame(function () { fade(g); });
    setTimeout(function () { fade(g); }, 300);
  }
  function cap() { for (var i = 0; i < STAGES.length; i++) if (STAGES[i] > pct) return STAGES[i] - 1; return 100; }
  function bump() { var c = cap(), at = pct + extra; if (at < c) extra += (c - at) * 0.15; }

  function tick() {
    if (gone) return;
    var now = performance.now(), dt = Math.min(250, Math.max(0, now - lastT));
    lastT = now;
    if (smooth && !finished) {
      var room = cap() - (pct + extra);
      if (assets) room = Math.min(room, 0.5 * (LOAD_TO - FROM) * AVG / (expected || estimate()) - extra);
      if (room > 0) extra += Math.min(room, 0.5 * dt / 100);
    }
    target = Math.max(target, finished ? 100 : Math.min(pct + extra, cap()));
    if (finished && MIN_MS > 0 && warm()) MIN_MS = 0;
    var timePct = MIN_MS > 0 ? Math.min(100, Math.floor((now - t0) / MIN_MS * 100)) : 100;
    var goal = Math.min(target, timePct);
    if (smooth && !(finished && MIN_MS === 0)) { disp += (goal - disp) * (1 - Math.exp(-dt / (finished ? 80 : 200))); if (goal - disp < 0.5) disp = goal; } else disp = goal;
    var next = Math.round(disp);
    if (next > shown) {
      shown = next;
      fill.style.width = shown + '%'; bar.setAttribute('aria-valuenow', String(shown));
      paint();
    }
    if (finished && shown >= 100) { if (!fading) { fading = true; if (window.__OPENKNX_TEST__) remove(fadeGen); else begin(); } return; }
    schedule();
  }
  function schedule() {
    if (pending || fading) return;
    pending = true;
    var id = ++gen;
    var run = function () { if (!pending || id !== gen) return; pending = false; tick(); };
    if (!calm) requestAnimationFrame(run);
    setTimeout(run, calm ? 250 : 100);
  }

  var api = window.__splash = {
    step: function (key, p) {
      if (finished) return;
      root.classList.remove('is-error'); errKey = '';
      if (p > FROM) assets = false;
      steps.push({ k: key, p: Math.min(100, p || 0) }); pct = Math.max(pct, Math.min(100, p || 0)); extra = 0;
      paint(); tick();
    },
    lang: function (l) { if (l === 'de' || l === 'en') { lang = l; paint(); } },
    fail: function (key, detail) {
      if (finished) return false;
      errKey = key; detKey = ''; root.classList.add('is-error'); detEl.textContent = detail || ''; paint();
      return true;
    },
    offline: function (onRetry) {
      if (!offlineOn || gone) {
        fadeGen++;
        if (!gone) root.remove();
        offlineOn = true; finished = true; fading = true; gone = false; pct = 100;
        root = tpl.cloneNode(true); bind();
        var logoNew = root.querySelector('.ld-logo img');
        if (logoImg && logoNew) logoNew.replaceWith(logoImg);
        root.style.pointerEvents = '';
        fill.style.width = '100%'; bar.setAttribute('aria-valuenow', '100');
        document.body.insertBefore(root, document.body.firstChild);
        document.body.setAttribute('aria-busy', 'true');
        var box = document.createElement('dialog');
        if (typeof box.showModal === 'function') {
          box.className = 'ld-top';
          box.addEventListener('cancel', function (ev) { ev.preventDefault(); });
          box.addEventListener('close', function () { if (box.isConnected) try { box.showModal(); } catch { } });
          document.body.insertBefore(box, document.body.firstChild);
          box.appendChild(root);
          try { box.showModal(); } catch { document.body.insertBefore(root, box); box.remove(); }
        }
      }
      errKey = 'Server nicht erreichbar';
      root.classList.add('is-error');
      detKey = 'Die Verbindung wird automatisch wiederhergestellt.';
      paint();
      retry.onclick = function () { if (onRetry) onRetry(); else location.reload(); };
      return true;
    },
    offlineEnd: function () {
      if (!offlineOn || gone) return;
      offlineOn = false; gone = true; fadeGen++;
      var box = root.parentElement;
      if (box && box.className === 'ld-top') box.remove(); else root.remove();
      document.body.removeAttribute('aria-busy');
    },
    offlineShown: function () { return offlineOn && !gone && root.isConnected; },
    done: function () {
      if (finished) return;
      try { if (perfObs && perfObs.takeRecords) tally(perfObs.takeRecords()); } catch { }
      finished = true; pct = 100; root.classList.remove('is-error');
      root.style.pointerEvents = 'none';
      if (isViewer && !window.__OPENKNX_TEST__) { try { localStorage.setItem(storeKey, String(sum(performance.getEntriesByType('resource')))); } catch { } }
      paint(); tick();
    }
  };
  lang = guess();
  retry.onclick = function () { location.reload(); };
  document.documentElement.lang = lang;
  api.step('Oberfläche wird geladen …', FROM);

  try {
    if (window.PerformanceObserver) {
      perfObs = new window.PerformanceObserver(function (list) {
        var es = list.getEntries(), n = es.length;
        nBytes += sum(es); tally(es);
        if (assets) { pct = Math.max(pct, loadPct()); extra = 0; } else for (var i = 0; i < n; i++) bump();
        tick();
      });
      perfObs.observe({ type: 'resource', buffered: true });
    }
  } catch { }

})();
