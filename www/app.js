/* SC Fast View — CAD viewer with a DWG FastView-style home screen.
   Depends on DXF (www/dxf.js). Plain script, no build step. */
(function () {
  'use strict';

  var canvas = document.getElementById('canvas');
  var ctx = canvas.getContext('2d');
  var fileInput = document.getElementById('fileInput');
  var fileNameEl = document.getElementById('fileName');
  var infoBar = document.getElementById('infoBar');
  var layersSheet = document.getElementById('layersSheet');
  var layersList = document.getElementById('layersList');
  var measureLabel = document.getElementById('measureLabel');
  var fileListEl = document.getElementById('fileList');
  var homeEmptyEl = document.getElementById('homeEmpty');

  var dpr = Math.max(1, window.devicePixelRatio || 1);

  // ---------- settings (persisted) ----------
  // The cable filter (v1.8.7) was removed entirely 2026-12-02 on the
  // user's order ("شيل الفلتر خالص") — every cable always draws and the
  // cable-measure snap considers every cable. A stored cableFilter from
  // an older version is deliberately never read. UTP is ALWAYS blue
  // (ACI 5) since v1.8.12: the Settings colour picker was removed at
  // the user's request ("لا مش عايز دي") and UTP_ACI below is the only
  // place the colour lives. A stored utpColor from an older version
  // is deliberately never read.
  var settings = { bg: 'black', lineweight: false, fastRender: true, fitAll: false, measureUnit: 'm', showGiantLoops: false, lang: 'ar' };
  try {
    var saved = JSON.parse(localStorage.getItem('scfv-settings') || '{}');
    if (saved.bg) settings.bg = saved.bg;
    // v1.7.7: the viewer opens on black like DWG FastView. A stored
    // 'beige' (cream) came from the pre-1.4 default, not from a choice
    // the user made — reset it once. Picking beige/white in Settings
    // afterwards still sticks (the choice is recorded as bgChosen).
    if (settings.bg === 'beige' && !saved.bgChosen) settings.bg = 'black';
    if (typeof saved.lineweight === 'boolean') settings.lineweight = saved.lineweight;
    if (typeof saved.fastRender === 'boolean') settings.fastRender = saved.fastRender;
    if (typeof saved.fitAll === 'boolean') settings.fitAll = saved.fitAll;
    if (typeof saved.showGiantLoops === 'boolean') settings.showGiantLoops = saved.showGiantLoops;
    if (saved.measureUnit) settings.measureUnit = saved.measureUnit;
    if (saved.lang === 'ar' || saved.lang === 'en' || saved.lang === 'fr') settings.lang = saved.lang;
  } catch (e) { /* ignore */ }
  function saveSettings() {
    try { localStorage.setItem('scfv-settings', JSON.stringify(settings)); } catch (e) { /* ignore */ }
  }

  // ---------- localization (v1.8.1) ----------
  // Strings live in www/i18n.js (window.SCFV_STRINGS: ar/en/fr). t() falls
  // back to Arabic, then to the key itself, so a missing dictionary can
  // never blank the UI. The harness loads i18n.js before app.js; if it
  // ever runs without it, t() still returns Arabic-safe fallbacks via key.
  function t(key, vars) {
    var strings = (typeof window !== 'undefined' && window.SCFV_STRINGS) || null;
    var lang = settings.lang || 'ar';
    var s = strings && strings[lang] && strings[lang][key];
    if (s === undefined && strings && strings.ar) s = strings.ar[key];
    if (s === undefined) s = key;
    if (vars) {
      Object.keys(vars).forEach(function (k) {
        s = String(s).split('{' + k + '}').join(vars[k]);
      });
    }
    return s;
  }
  // Apply the current language to every static label (data-i18n /
  // data-i18n-ph / data-i18n-title / data-i18n-aria / data-i18n-alt /
  // data-i18n-html), flip document direction, then refresh the dynamic
  // labels (library, layers, info sheet, search, file name, measure hint).
  // No restart needed: switching language re-renders everything in place.
  function applyLanguage() {
    var lang = settings.lang || 'ar';
    var dir = lang === 'ar' ? 'rtl' : 'ltr';
    if (typeof document === 'undefined') return;
    if (document.documentElement) {
      document.documentElement.lang = lang;
      document.documentElement.dir = dir;
      document.title = t('docTitle');
    }
    if (typeof document.querySelectorAll === 'function') {
      document.querySelectorAll('[data-i18n]').forEach(function (el) {
        el.textContent = t(el.getAttribute('data-i18n'));
      });
      document.querySelectorAll('[data-i18n-ph]').forEach(function (el) {
        el.placeholder = t(el.getAttribute('data-i18n-ph'));
      });
      document.querySelectorAll('[data-i18n-title]').forEach(function (el) {
        el.title = t(el.getAttribute('data-i18n-title'));
      });
      document.querySelectorAll('[data-i18n-aria]').forEach(function (el) {
        el.setAttribute('aria-label', t(el.getAttribute('data-i18n-aria')));
      });
      document.querySelectorAll('[data-i18n-alt]').forEach(function (el) {
        el.alt = t(el.getAttribute('data-i18n-alt'));
      });
      document.querySelectorAll('[data-i18n-html]').forEach(function (el) {
        el.innerHTML = t(el.getAttribute('data-i18n-html'));
      });
      document.querySelectorAll('#langChoices .lang-choice').forEach(function (b) {
        b.classList.toggle('selected', b.getAttribute('data-lang') === lang);
      });
    }
    refreshDynamicLabels();
  }
  function refreshDynamicLabels() {
    // version row in Settings
    var vl = (typeof document !== 'undefined') ? document.getElementById('versionLabel') : null;
    if (vl) vl.textContent = t('currentVersion', { v: APP_VERSION.version });
    // version lines in the side drawer header and on the splash screen
    var dv = (typeof document !== 'undefined') ? document.getElementById('drawerVersion') : null;
    if (dv) dv.textContent = t('currentVersion', { v: APP_VERSION.version });
    var sv = (typeof document !== 'undefined') ? document.getElementById('splashVersion') : null;
    if (sv) sv.textContent = t('currentVersion', { v: APP_VERSION.version });
    // open file's name + element count in the viewer top bar
    if (state.doc) updateFileNameEl();
    // library empty states are built by renderLibrary
    if (typeof renderLibrary === 'function') renderLibrary();
    if (state.doc && typeof buildLayersPanel === 'function') buildLayersPanel();
    if (state.doc && infoSheetEl && infoSheetEl.classList.contains('open')) buildInfoSheet();
    if (searchSheetEl && searchSheetEl.classList.contains('open')) runSearch(searchInputViewerEl.value);
    // measure / dimension / cable-measure hint line
    if (state.tool === 'measure' && !state.measurePts.length) measureLabel.textContent = t('tapFirstPoint');
    else if (state.tool === 'measure' && state.measurePts.length >= 2) measureLabel.textContent = t('distContinue', { d: fmtDist(state.measureTotal) });
    else if (state.tool === 'cablemeasure' && !state.cableReport.length) measureLabel.textContent = t('tapCable');
    else if (state.tool === 'cablemeasure') measureLabel.textContent = cableTotalLabel();
    else if (state.tool === 'dimension' && state.dimPending) measureLabel.textContent = t('tapSecondDim');
    else if (state.tool === 'dimension') measureLabel.textContent = t('hintDim');
    else if (state.tool === 'draw') measureLabel.textContent = t('hintDraw');
    else if (state.tool === 'edit') measureLabel.textContent = t('hintEdit');
    else if (state.tool === 'annotate') measureLabel.textContent = t('hint' + state.annotateSub.charAt(0).toUpperCase() + state.annotateSub.slice(1));
    // update banner, if a newer release is pending
    if (pendingUpdateUrl && pendingUpdateTag) {
      var ut = document.getElementById('updateText');
      if (ut) ut.textContent = t('updateAvailable', { tag: pendingUpdateTag });
    }
  }
  function setLanguage(lang) {
    if (lang !== 'ar' && lang !== 'en' && lang !== 'fr') return;
    settings.lang = lang;
    saveSettings();
    applyLanguage();
    render();
  }
  function updateFileNameEl() {
    if (!state.doc) { fileNameEl.textContent = t('noFileOpen'); return; }
    fileNameEl.textContent = state.fileName + ' — ' + state.doc.entities.length + ' ' + t('elements');
  }

  var state = {
    doc: null,
    fileName: '',
    scale: 1, ox: 0, oy: 0,
    hiddenLayers: {},
    measureMode: false,
    measurePts: [],
    measureTotal: 0,
    cableMeasured: [], // entities tapped by the cable-measure tool (v1.8.6)
    cableTotal: 0,
    cableLastAci: null, // effective ACI of the last tapped cable (v1.8.7)
    cableReport: [], // v1.8.9: durable per-file list of measured cables —
    // plain { len, aci } entries (NOT entity refs, so it survives tool
    // switches and app restarts). cableTotal is the sum of this list;
    // cableMeasured is only the session's highlight refs.
    cablePreview: null, // v1.8.8: { g, x, y, vertex, d } — the candidate
    // cable under the finger, shown BEFORE it counts. null when the
    // finger is up or no cable is within snap range. Never counted.
    cablePreviewAt: null, // world point the preview was computed at
    selected: null,
    searchHighlight: null,
    screen: 'home',
    tab: 'recent',
    search: '',
    typeFilter: 'all',
    library: [],
    // Professional toolbar tools (like DWG FastView):
    // null | 'measure' | 'cablemeasure' | 'dimension' | 'annotate' | 'draw' | 'edit'
    tool: null,
    // Annotation sub-tools (the bar inside Annotation, like the real app):
    // 'sketch' | 'arrow' | 'text' | 'revcloud' | 'recording' | 'image'
    annotateSub: 'text',
    annotations: [],   // {x, y, text} in world coords — saved per file
    strokes: [],       // {color, pts: [[x,y],...]} — saved per file
    dimensions: [],    // {a: [x,y], b: [x,y], dist} — saved per file
    arrows: [],        // {a: [x,y], b: [x,y]} — saved per file
    revclouds: [],     // {box: [x0,y0,x1,y1]} — saved per file
    recordings: [],    // {x, y, audio: dataURL, dur} — saved per file
    images: [],        // {x, y, data: dataURL} — saved per file
    dimPending: null,
    drawColor: '#EF4444',
    currentStroke: null,
    pendingArrow: null,
    pendingBox: null,
    pendingImagePoint: null,
    pendingAudioPoint: null,
    recording: null,        // {recorder, startTime, secs, timer}
    playingRecording: null, // {item, audio}
    currentImage: null,
    imageCache: {},
    editMoveArmed: false,
    editDrag: null,
    // DWG edit sub-tools inside Edit (v1.8.2): 'trim' | 'extend' | 'offset'
    // | 'fillet' | 'chamfer'. editFirst = first picked entity for the
    // two-pick tools (fillet/chamfer); editTapPoint = world point of the
    // tap that picked the target (decides trim keep-side / extend end /
    // fillet corner side); editDist = distance/radius from the input row.
    editSub: null,
    editFirst: null,
    editTapPoint: null,
    editDist: 1,
    pendingNote: null,
    undoStack: [],
    redoStack: []
  };

  function isDarkBg() { return settings.bg === 'black'; }
  function bgColor() {
    return settings.bg === 'white' ? '#FFFFFF'
      : settings.bg === 'beige' ? '#F5EEDD' : '#121212';
  }
  function fgColor() { return isDarkBg() ? '#FFFFFF' : '#000000'; }
  function gridColor() { return isDarkBg() ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)'; }
  function lineWidth() {
    var w = (settings.lineweight ? 2.4 : 1.1) * dpr;
    // The drawing is dense: 1.1*dpr (~2.9 device px) swamps the plan —
    // the giant loops read as thick scribble while DWG FastView draws
    // ~1 device px lines. Cap the width at 1 device px at every zoom
    // (v1.7.9: the old cap only covered scale*dpr < 1.5, so zoomed-in
    // lines were 2.9px and dense detail turned into grey scribble).
    // A user who explicitly turns on the lineweight setting still gets
    // thick lines (2.4*dpr, uncapped — their choice).
    // V192: when the setting is off the cap is no longer a flat 1 device
    // px — see minMarkPx(): 1 device px at overview, growing to 1 CSS px
    // through the sparse mid-zoom band.
    if (!settings.lineweight) w = minMarkPx();
    return w;
  }

  // V192 (2026-12-02): minimum visible mark, in device px, growing with
  // zoom. At overview (sdp < 1) marks are dense — 1 device px keeps them
  // crisp (v1.7.9 lesson: thicker marks merge into grey blobs). Through
  // the sparse mid-zoom band the mark grows smoothly with sdp to 1 CSS px
  // (dpr device px): at DPR 3 a 1-device-px mark is ~0.06mm, below the
  // eye's resolution limit, so mid-zoom content read as faint smudges
  // even though nothing was dropped (V191: DROPPED = 0 at every zoom, yet
  // the user still saw "disappearing" — 90% of in-view leaves at 3x zoom
  // existed only as 1-device-px dots/hairlines). Same rule for strokes
  // and tiny-pass dots so both stay visible.
  function minMarkPx() {
    var sdp = state.scale * dpr;
    return Math.min(dpr, Math.max(1, sdp));
  }

  function resize() {
    var r = canvas.parentElement.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return;
    canvas.width = Math.max(1, Math.round(r.width * dpr));
    canvas.height = Math.max(1, Math.round(r.height * dpr));
    canvas.style.width = r.width + 'px';
    canvas.style.height = r.height + 'px';
    render();
  }
  window.addEventListener('resize', resize);

  // ---------- screens ----------
  function showScreen(name) {
    state.screen = name;
    document.getElementById('screenHome').classList.toggle('hidden', name !== 'home');
    document.getElementById('screenViewer').classList.toggle('hidden', name !== 'viewer');
    document.getElementById('screenSettings').classList.toggle('hidden', name !== 'settings');
    document.querySelectorAll('.nav-btn').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-nav') === name);
    });
    if (name !== 'viewer') {
      layersSheet.classList.remove('open');
      if (typeof closeSearchSheet === 'function') closeSearchSheet();
      if (typeof closeInfoSheet === 'function') closeInfoSheet();
      if (typeof setTool === 'function') setTool(null);
    }
    // Rebuild the Settings rows (toggles, version, cache size) every
    // time the screen is shown.
    if (name === 'settings' && typeof applySettingsUI === 'function') applySettingsUI();
    if (name === 'viewer') requestAnimationFrame(resize);
    if (name === 'home') renderLibrary();
  }

  document.querySelectorAll('.nav-btn').forEach(function (b) {
    b.addEventListener('click', function () {
      var target = b.getAttribute('data-nav');
      if (target === 'viewer' && !state.doc) {
        showHomeToast(t('openFileFirst'));
        return;
      }
      showScreen(target);
    });
  });
  document.getElementById('btnBack').addEventListener('click', function () { showScreen('home'); });
  document.getElementById('btnBackSettings').addEventListener('click', function () { showScreen('home'); });
  // Tapping the file name opens the file-info sheet (what the parser found,
  // what was skipped, bounds, saved view, fit used) — the diagnostic view
  // for "the drawing looks incomplete" reports.
  fileNameEl.addEventListener('click', function () { showFileInfo(); });

  // App toast (created dynamically). It must live on document.body, not
  // inside the home screen: a toast shown while the user is in Settings (or
  // the viewer) would otherwise be invisible, because its parent screen is
  // hidden — that is why tapping "تحقق" in Settings seemed to do nothing.
  // It uses its own .app-toast class (a small pill): the old code reused
  // .info-bar, whose `top: 12px` plus the inline `bottom: 90px` stretched
  // it into a full-screen dark overlay — ugly and unprofessional.
  var homeToast = document.createElement('div');
  homeToast.className = 'app-toast';
  homeToast.style.display = 'none';
  document.body.appendChild(homeToast);
  var homeToastTimer = null;
  function showHomeToast(msg) {
    homeToast.textContent = msg;
    homeToast.style.display = 'block';
    clearTimeout(homeToastTimer);
    homeToastTimer = setTimeout(function () { homeToast.style.display = 'none'; }, 4500);
  }

  // Full-screen loading overlay while a file opens — a professional
  // determinate progress bar (v1.8.3), not a spinner. The bar only
  // ever shows work that REALLY finished: file bytes read, engine
  // ready, DWG analysis done, elements converted, view fitted, first
  // frame drawn. During the DWG analysis stage (LibreDWG convertEx,
  // one synchronous call with no internal progress) the bar holds at
  // its milestone and the shimmer sweep shows the app is alive — it
  // never creeps forward on a timer and never hits 100% before the
  // first frame is on screen.
  function setLoadingProgress(pct, stageKey, sub) {
    pct = Math.max(0, Math.min(100, pct || 0));
    var fill = document.getElementById('loadingFill');
    var pctEl = document.getElementById('loadingPct');
    var stageEl = document.getElementById('loadingStage');
    if (fill) { fill.style.width = pct + '%'; fill.classList.toggle('done', pct >= 100); }
    if (pctEl) pctEl.textContent = Math.round(pct) + '%';
    if (stageKey && stageEl) stageEl.textContent = t(stageKey);
    if (sub !== undefined) { var s = document.getElementById('loadingSub'); if (s) s.textContent = sub; }
  }
  // DWG.open progress events -> bar positions. Read is 0-10, engine
  // 15, analysis holds at 15 until convertEx returns (40), mapping
  // 40-80 by real chunk progress, view 88, first frame 100.
  function dwgProgress(ev) {
    if (!ev) return;
    if (ev.stage === 'engine') setLoadingProgress(15, 'loadStageEngine');
    else if (ev.stage === 'parse') setLoadingProgress(15, 'loadStageParse');
    else if (ev.stage === 'parsed') setLoadingProgress(40, 'loadStageMap');
    else if (ev.stage === 'map') setLoadingProgress(40 + 40 * (ev.done / Math.max(1, ev.total)), 'loadStageMap');
    else if (ev.stage === 'mapped') setLoadingProgress(80, 'loadStageView', t('loadElements', { n: (ev.total || 0).toLocaleString('en-US') }));
  }
  // Show 100% only after the first frame was really drawn (renderSeq
  // advanced past the value captured before fitView). If the viewer
  // was not laid out yet, fitView retries on its own — keep waiting
  // for its frame (max ~2s), then hide the overlay anyway so the user
  // is never trapped behind it.
  function finishLoading(seq0, tries) {
    if (renderSeq > seq0) {
      setLoadingProgress(100, 'loadStageDone');
      setTimeout(hideLoading, 350);
    } else if ((tries || 0) < 20) {
      setTimeout(function () { finishLoading(seq0, (tries || 0) + 1); }, 100);
    } else {
      hideLoading();
    }
  }
  function showLoading(name, size) {
    document.getElementById('loadingTitle').textContent = t('loadingOpen', { name: name || t('fileWord') });
    var sub = size ? fmtSize(size) : '';
    if (size && size > 10 * 1048576) sub += t('loadingBig');
    document.getElementById('loadingSub').textContent = sub;
    setLoadingProgress(0, 'loadStageRead');
    document.getElementById('loadingOverlay').classList.remove('hidden');
  }
  function hideLoading() {
    document.getElementById('loadingOverlay').classList.add('hidden');
  }

  // ---------- color resolution ----------
  // Per-frame cache: resolving a color does a layer lookup per entity, and
  // a huge file has hundreds of thousands of entities. Cleared each render.
  var colorCache = {};
  function resolveColor(ent) {
    var key = (ent.color === undefined || ent.color === null ? 256 : ent.color) + '|' + (ent.layer || '0');
    var cached = colorCache[key];
    if (cached !== undefined) return cached;
    var c = DXF.aciColor(ent.color, isDarkBg());
    if (c) { colorCache[key] = c; return c; }
    var layer = state.doc && state.doc.layerMap ? state.doc.layerMap[ent.layer] : null;
    if (layer) {
      var lc = DXF.aciColor(layer.color, isDarkBg());
      if (lc) { colorCache[key] = lc; return lc; }
    }
    var fg = fgColor();
    colorCache[key] = fg;
    return fg;
  }

  // ---------- transform ----------
  function w2sx(x) { return (x * state.scale + state.ox) * dpr; }
  function w2sy(y) { return (-y * state.scale + state.oy) * dpr; }
  // Screen (CSS px) -> world. All callers pass CSS pixels (clientX/clientY,
  // getBoundingClientRect), so there is NO /dpr here: w2sx/w2sy already
  // convert the other way (world -> device px). Dividing by dpr here shrank
  // the fast-render culling rect on phones with dpr>1 and culled most of
  // the drawing — that is why B2.dwg rendered only in the top part.
  function s2wx(px) { return (px - state.ox) / state.scale; }
  function s2wy(py) { return -(py - state.oy) / state.scale; }

  // Fit the main drawing. Real fiber drawings have a dense plan plus long
  // sparse routes running far away — fitting the full bounds shrinks the plan
  // into a corner. (An earlier density-grid fit was removed: it finds the
  // DENSEST cluster, and on the 29MB file that is the cable tangle, not the
  // plan — v1.6.9 still opened on the tangle for exactly this reason.)
  function fitBounds() {
    var b = state.doc.bounds;
    if (settings.fitAll) return b;
    // Huge files: the density grid costs more than it helps — plain bounds.
    if ((state.doc.entities || []).length > 100000) return b;
    // Percentile bounds (1%-99%) over each entity's bounding-box corners:
    // frame where the bulk of the geometry is. The density grid was the
    // wrong tool here — it finds the DENSEST cluster, and on this file that
    // is the 971-unit cable tangle, so v1.6.9 still opened on the tangle.
    // Percentiles do not care how dense a spot is; they just cut off the
    // far-out minority on each side, so the box covers the plan and the
    // tangle together. Using bbox corners (2 points per entity) means one
    // long entity cannot dominate the percentile the way 200 sampled
    // points along it could, and no size filter is needed — which matters,
    // because the median entity here is a tiny tangle segment, so a
    // median-based filter would wrongly drop the plan's own lines.
    var xs = [], ys = [];
    (state.doc.entities || []).forEach(function (g) {
      var eb = entityBounds(g);
      // Skip entities with non-finite bounds. A single corrupt entity
      // (NaN/Infinity coordinates) would otherwise poison the percentile
      // box — and a NaN box makes the scale NaN, which blanks the whole
      // screen even though the file loads fine. dwg.js already skips
      // non-finite values when it computes the document bounds; the fit
      // must do the same.
      if (eb && isFinite(eb.minX) && isFinite(eb.maxX) && isFinite(eb.minY) && isFinite(eb.maxY)) {
        xs.push(eb.minX, eb.maxX); ys.push(eb.minY, eb.maxY);
      }
    });
    if (xs.length < 10) return b;
    xs.sort(function (a, c) { return a - c; });
    ys.sort(function (a, c) { return a - c; });
    function pct(arr, q) { return arr[Math.min(arr.length - 1, Math.max(0, Math.floor(arr.length * q)))]; }
    var box = { minX: pct(xs, 0.01), maxX: pct(xs, 0.99), minY: pct(ys, 0.01), maxY: pct(ys, 0.99) };
    if (!(box.maxX > box.minX) || !(box.maxY > box.minY)) return b;
    // 10% padding around the region
    var mx = (box.maxX - box.minX) * 0.1, my = (box.maxY - box.minY) * 0.1;
    var rx0 = Math.max(b.minX, box.minX - mx), rx1 = Math.min(b.maxX, box.maxX + mx);
    var ry0 = Math.max(b.minY, box.minY - my), ry1 = Math.min(b.maxY, box.maxY + my);
    if (!(rx1 > rx0) || !(ry1 > ry0)) return b;
    return { minX: rx0, minY: ry0, maxX: rx1, maxY: ry1 };
  }

  // Opening view: the DWG's saved view (*Active VPORT) itself — but
  // ONLY when it actually shows a meaningful part of the VISIBLE
  // drawing. VG5's file is a _recover file whose *Active VPORT is
  // stale: centre (2298, 678), height 141 — a 389x141 window in an
  // empty region near the origin, while the site sits at x 21000-23500,
  // y 4300-5900. Only 1 of its 13,452 top-level entities lies inside
  // it (0.01%; 0 leaf centres), so the opening frame rendered nothing
  // but the grid and the user had to hunt for the drawing and zoom in
  // first. Cabinet's saved view holds 70% of top-level entities (93%
  // of visible ones) and B2's holds 100% — both pass. The threshold
  // (at least max(10, 1%) of visible top-level entities inside the
  // box) is far below any real saved view and far above a stale one.
  // A rejected saved view falls back to the whole-drawing fit, exactly
  // like a file with no saved view. The 'Fit whole drawing' toggle is
  // NOT the mechanism here: it only affects the fit button, and the
  // tiny view came from the stale saved view, not from far points
  // being included.
  function savedViewShowsDrawing(box) {
    var ents = (state.doc && state.doc.entities) || [];
    if (!ents.length) return false;
    var inside = 0, visible = 0;
    for (var i = 0; i < ents.length; i++) {
      var g = ents[i];
      if (state.hiddenLayers && state.hiddenLayers[g.layer]) continue;
      visible++;
      var eb = entityBounds(g);
      if (eb && eb.maxX >= box.minX && eb.minX <= box.maxX && eb.maxY >= box.minY && eb.minY <= box.maxY) inside++;
    }
    if (!visible) return false;
    var need = Math.max(10, Math.floor(visible * 0.01));
    return inside >= need;
  }
  function openingViewBounds() {
    var sv = state.doc && state.doc.savedView;
    if (!sv || !isFinite(sv.cx) || !isFinite(sv.cy) || !isFinite(sv.height) || !(sv.height > 0)) return null;
    var aspect = (isFinite(sv.aspect) && sv.aspect > 0) ? sv.aspect : 1.5;
    var w = sv.height * aspect, h = sv.height;
    var box = { minX: sv.cx - w / 2, maxX: sv.cx + w / 2, minY: sv.cy - h / 2, maxY: sv.cy + h / 2 };
    var b = state.doc.bounds;
    // sanity: the opening view must overlap the drawing at all
    if (box.maxX < b.minX || box.minX > b.maxX || box.maxY < b.minY || box.minY > b.maxY) return null;
    // and it must actually show a meaningful part of it (see above)
    if (!savedViewShowsDrawing(box)) return null;
    return box;
  }

  // How many entities lie entirely outside a box (their bbox does not
  // touch it at all). Used by fitView: a few strays outside the fit box
  // are junk to ignore, but a substantial number means the outer content
  // is real plan content (buildings, roads spread over the site), not junk.
  function countOutside(box) {
    var n = 0;
    (state.doc.entities || []).forEach(function (g) {
      var eb = entityBounds(g);
      if (eb && (eb.maxX < box.minX || eb.minX > box.maxX || eb.maxY < box.minY || eb.minY > box.maxY)) n++;
    });
    return n;
  }
  // Whole-drawing fit (percentile, or full bounds when a substantial
  // share of the drawing lies outside the percentile box). Used by the
  // fit button and as the opening fallback for files with no saved view.
  // The saved view deliberately does NOT participate here: the fit button
  // frames the whole drawing.
  function fullFitBounds() {
    var fb = state.doc.bounds;
    var b = fitBounds(); var kind = 'percentile';
    // The percentile box frames where the bulk of the geometry is. Only
    // fall back to the full bounds when a SUBSTANTIAL fraction of the
    // drawing lies outside it — that is the sign the plan really is
    // spread over the whole drawing. A handful of far-out entities
    // must not drag the fit out to the inflated full bounds: on the
    // cabinet file only 35 of 3730 entities lie outside the percentile
    // box (0.9%), and framing the full 38.6M bounds makes the whole
    // plan a tiny cluster (the tiny pass plots ~130 pixels there,
    // still nearly blank). The earlier v1.7.1 rule used a tiny
    // threshold (4 entities), so those 35 strays wrongly forced full
    // bounds. The bulk of the plan — buildings and fiber zone — lives
    // inside the percentile box; with the sub-pixel detail pass the
    // buildings are visible there too.
    var outside = countOutside(b);
    state.fitOutside = outside;
    var total = (state.doc.entities || []).length;
    var need = Math.max(20, Math.floor(total * 0.10));
    if (outside >= need) { b = fb; kind = 'full'; }
    return { box: b, kind: kind };
  }

  var fitViewRetries = 0;
  // mode 'open' (default): the opening view — the site-plan area around
  // the saved view, or the whole-drawing fit when there is no saved view.
  // mode 'full': the fit button — always the whole drawing
  // (percentile/full). The two must stay separate: opening on the whole
  // drawing is what hid the plan behind a sub-pixel overview on v1.7.5.
  function fitView(mode) {
    if (!state.doc) return;
    var b, kind;
    // fitAll (the "ملاءمة للرسم كامل" toggle) affects ONLY the fit
    // button (mode 'full'): it forces the full document bounds instead
    // of the percentile fit. It must NEVER touch the opening view —
    // v1.7.6 checked fitAll before the mode, so with fitAll ON the
    // opening bypassed the site view entirely and framed the inflated
    // 38.6M bounds (the 01:31 field report: white screen with fitAll
    // ON, drawing appeared the moment fitAll was turned OFF).
    if (mode === 'full' && settings.fitAll) {
      b = state.doc.bounds; kind = 'full';
    } else {
      // (A bound-less file — e.g. an empty DXF opened from another app —
      // has nothing to fit; leave the view alone.)
      var fb = state.doc.bounds;
      if (!fb || !isFinite(fb.minX) || !isFinite(fb.maxX) || !isFinite(fb.minY) || !isFinite(fb.maxY)) { state.fitKind = 'percentile'; return; }
      if (mode === 'full') {
        var ff = fullFitBounds(); b = ff.box; kind = ff.kind;
      } else {
        var sb = openingViewBounds();
        if (sb) { b = sb; kind = 'site'; state.fitOutside = countOutside(b); }
        else { var ff2 = fullFitBounds(); b = ff2.box; kind = ff2.kind; }
      }
    }
    state.fitKind = kind;
    // remember the box the fit actually chose, so the file-info sheet can
    // show it (diagnosing a wrong fit from a screenshot needs this number)
    state.fitBox = b;
    // an empty or bound-less file has nothing to fit — leave the view alone
    if (!b || !isFinite(b.minX) || !isFinite(b.maxX) || !isFinite(b.minY) || !isFinite(b.maxY)) return;
    var r = canvas.parentElement.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) {
      // The viewer is not laid out yet (can happen when a file is opened
      // right after the app starts or returns from background). Retry
      // shortly instead of leaving the default view — the default
      // (scale 1, origin 0,0) shows an empty region for files whose
      // content is far from the origin, i.e. a blank screen.
      if (fitViewRetries < 20) { fitViewRetries++; setTimeout(fitView, 100); }
      return;
    }
    fitViewRetries = 0;
    var bw = Math.max(b.maxX - b.minX, 0.001);
    var bh = Math.max(b.maxY - b.minY, 0.001);
    state.scale = Math.min(r.width / bw, r.height / bh) * 0.92;
    // Never leave the view with a broken scale (NaN/zero — e.g. from a
    // corrupt entity): fall back to the full document bounds, and if even
    // that is broken, leave the previous view alone instead of blanking
    // the screen. A broken scale makes every entity draw at NaN
    // coordinates (invisible) while the grid still draws.
    if (!isFinite(state.scale) || state.scale <= 0) {
      var db = state.doc.bounds;
      if (db && isFinite(db.minX) && isFinite(db.maxX) && isFinite(db.minY) && isFinite(db.maxY)) {
        b = db; kind = 'full'; state.fitKind = 'full'; state.fitBox = b;
        bw = Math.max(b.maxX - b.minX, 0.001); bh = Math.max(b.maxY - b.minY, 0.001);
        state.scale = Math.min(r.width / bw, r.height / bh) * 0.92;
      }
      if (!isFinite(state.scale) || state.scale <= 0) return;
    }
    var cx = (b.minX + b.maxX) / 2, cy = (b.minY + b.maxY) / 2;
    state.ox = r.width / 2 - cx * state.scale;
    state.oy = r.height / 2 + cy * state.scale;
    // guard the offsets too — a NaN offset hides everything just like a
    // NaN scale does
    if (!isFinite(state.ox) || !isFinite(state.oy)) return;
    render();
  }

  // ---------- viewport culling (fast render for big files) ----------
  function entityVisible(g, x0, y0, x1, y1) {
    // Bounds-based culling (O(1) once the bounds are cached). The old
    // polyline check scanned every point per frame, and it wrongly culled a
    // long segment that crossed the view with no vertex inside it.
    var b = entityBounds(g);
    if (!b) return false;
    return !(b.maxX < x0 || b.minX > x1 || b.maxY < y0 || b.minY > y1);
  }

  // True when the entity is smaller than ~1.5 device pixels on screen in
  // both directions — invisible at the current zoom, so skip drawing it.
  // Text is judged by its height (its bounds are a single point), and
  // points are always drawn (fixed screen-size cross).
  function isTooSmall(g) {
    if (!g || g.type === 'point') return false;
    if (g.type === 'text') return g.h < 1.5 / (state.scale * dpr);
    var b = entityBounds(g);
    if (!b) return false;
    var t = 1.5 / (state.scale * dpr);
    return (b.maxX - b.minX) < t && (b.maxY - b.minY) < t;
  }

  // True for a site-scale loop/outline (parking-area and sidewalk
  // perimeters, microduct rings, road-corridor polylines — thousands of
  // units across) that crosses the opening view as a nearly-straight
  // line. At the opening zoom dozens of them stack into the scribbled
  // web DWG FastView's clean plan does not show, while the roads and
  // villa rows are drawn by shorter polylines (no open polyline on a
  // non-corridor layer exceeds 1000 units in this window).
  // v1.7.8 applied this only at overview zooms (scale*dpr < 1.5) and
  // drew everything on zoom-in — but the web is scale-invariant: the
  // same site-scale loops cross ANY viewport at ANY zoom (proven by
  // the s=6.0 render, still a web), so the filter applies at every
  // zoom (v1.7.9). The rule covers CLOSED loops only (see the main-loop
  // check): long OPEN fibre routes are routes, not loops, and always
  // draw — B6 proved the old rule hid real fibre. Settings keeps an
  // "إظهار الخطوط الطويلة" toggle (showGiantLoops, default off) that
  // brings the closed giants back.
  // Overview detail filter: skip big loops whose outline reads as a
  // scribble, per layer family.
  // Thresholds were measured on the 29.18 MB Cabinet file (v1.7.8):
  //  - 50 on the landscape/parking "arc" layers: 59 leaves >= 50u
  //    (zero 1347u, parking prototype surface 790u, c.l 769u,
  //    A-LANDSCAPE 584u, layer 0 527u, LH-HARD 474u, H-Parking 314u,
  //    BORDERS 302u) are the roundabout knot itself; the <50u leaves
  //    on the same layers draw the readable complex detail.
  //  - 100 on the fibre layers (MICRODUCT / CAT 6A / CABLE): the
  //    50-100u drops are the confined fibre band DWG FastView shows;
  //    the 100-3000u rings are the web.
  //  - 300 on the road-corridor layers (sidewalk, parking, median,
  //    XL, EDGE-B1): keeps the road detail, drops the 300u+ loops.
  // Layer names are matched on the SHORT name (after the last $0$),
  // because nested-block leaves carry XR-...$0$... prefixes — matching
  // the full name misses 'New sidewalk' ('sidewalk' has no space).
  function shortLayerName(n) {
    var s = String(n || '');
    var i = s.lastIndexOf('$0$');
    return i >= 0 ? s.slice(i + 3) : s;
  }
  // Giant-loop threshold for one layer family, computed ONCE per leaf
  // when the flat leaf list is built (v1.8.5) instead of per leaf per
  // frame: the old isGiantLoop ran up to 3 regex tests on every leaf of
  // every frame (2.6M leaves on the Cabinet file), which was a large
  // share of the ~1.2s pan frame. Same thresholds, same layer rules.
  function giantThreshold(layer) {
    var sh = shortLayerName(layer);
    if (/^(zero|A-LANDSCAPE|parking prototype surface|c\.l|LH-HARD|H-Parking|BORDERS|0)$/.test(sh)) return 50;
    if (/MICRODUCT|CAT 6A|CABLE/i.test(sh)) return 100;
    if (/side walk|sidewalk|parking|median|\bXL\b|EDGE-B1/i.test(sh)) return 300;
    return 3000;
  }
  function isGiantLoop(g) {
    if (!g || (g.type !== 'polyline' && g.type !== 'line')) return false;
    if (settings.showGiantLoops) return false;
    var b = entityBounds(g);
    if (!b) return false;
    var maxDim = Math.max(b.maxX - b.minX, b.maxY - b.minY);
    return maxDim > giantThreshold(g.layer);
  }

  // ---------- cable type colours (filter v1.8.7 removed 2026-12-02) ----------
  // The user's fibre drawings are fibre routes + UTP cables, told apart
  // by colour — red (ACI 1) is fibre, blue (ACI 5) is UTP, both confirmed
  // by him on the real B2 file. Colour is data from the file, never a
  // guess about which route a cable belongs to — one-tap route tracing
  // was proven impossible on B2 (the red fibre network is one
  // interconnected trunk + branches). The filter itself was removed
  // entirely on his order ("شيل الفلتر خالص", 2026-12-02): every cable
  // always draws and the cable-measure snap considers every cable.
  // FIBER_ACI / UTP_ACI / effectiveAci remain: the measurement report
  // labels each measured cable فايبر / UTP / (grey) from its colour.
  var FIBER_ACI = 1;
  var UTP_ACI = 5;
  // Effective ACI of one leaf: its own colour, or the layer colour when
  // the leaf is BYLAYER (256) / BYBLOCK (0) — the same fallback
  // resolveColor() uses, so the report label always matches the colour
  // the user sees the cable drawn in.
  function effectiveAci(g) {
    if (!g) return 256;
    var c = (g.color !== undefined && g.color !== null) ? g.color : 256;
    if (c !== 256 && c !== 0) return c;
    var layer = state.doc && state.doc.layerMap ? state.doc.layerMap[g.layer] : null;
    if (layer && layer.color !== undefined && layer.color !== null && layer.color !== 256 && layer.color !== 0) return layer.color;
    return 256;
  }
  // ACI colours present in the open file, with leaf counts. Kept for
  // the test harness (test-snap-188 checks the counts); the Settings
  // UTP picker that used to show this list was removed in v1.8.12.
  function docColorCounts() {
    if (!state.doc) return [1, 2, 3, 4, 5, 6, 7, 8, 9].map(function (a) { return { aci: a, count: 0 }; });
    if (flatDirty || !flatLeaves) buildFlatLeaves();
    var counts = {};
    flatLeaves.forEach(function (g) {
      if (!g || g._deleted) return;
      var a = (g._aci === undefined) ? (g._aci = effectiveAci(g)) : g._aci;
      counts[a] = (counts[a] || 0) + 1;
    });
    return Object.keys(counts).map(function (k) { return { aci: parseInt(k, 10), count: counts[k] }; })
      .sort(function (a, b) { return b.count - a.count; });
  }

  // ---------- flat leaf list + batched stroke path (v1.8.5) ----------
  // Pan/zoom on the 29MB Cabinet file ran at ~1.2s per frame (measured
  // on the real file, villa view s=3.8, Node stub): the render walked
  // 2.6M leaves through recursive drawEntity calls, ran regexes per
  // leaf in isGiantLoop, built a color-key string per leaf in
  // resolveColor, and issued one beginPath+stroke per leaf (719k
  // stroke() calls per frame). The new path flattens the tree ONCE per
  // document into flatLeaves (the same leaf objects, draw order
  // preserved) plus flatOps — the DFS-ordered ops list (leaf objects
  // + one 'groupOpen' marker per group, carrying the group's bounds,
  // the max text-glyph reach inside it, and the index just past its
  // subtree) so the render loop can jump over a whole off-screen or
  // sub-pixel subtree in O(1), exactly as the old recursive drawEntity
  // pruned too-small groups. It precomputes per leaf the giant-loop
  // threshold (_giantMax) and the color-cache key (_ckey), and draws
  // all linework into a handful of paths — one stroke per run of
  // consecutive same-color leaves. Visual output is identical: batching only merges
  // strokes of the same color, and order is preserved (each stroke
  // happens at the same point in the sequence); a circle still starts
  // its own subpath (moveTo to the arc start, so no stray line joins
  // it to the previous leaf). Text still draws per leaf (fillText
  // cannot join a stroke path). The list is rebuilt whenever the
  // document changes or an edit adds/removes entities (flatDirty);
  // in-place geometry moves keep the same objects, so they need no
  // rebuild — _box is recomputed lazily as before.
  var flatLeaves = null;
  var flatOps = null;
  var flatDirty = true;
  var spatialIndex = null; // V199: quadtree index over flatOps (built lazily, rebuilt when flatLeaves rebuilds)
  var flatHasWipeout = false; // set by buildFlatLeaves; drawFlatLeaves skips the wipeout pass when false
  function buildFlatLeaves() {
    var list = [];
    var ops = [];
    flatHasWipeout = false;
    var stack = []; // open group frames: { idx, textExt }
    function enterGroup(g) {
      var marker = { type: 'groupOpen', box: g._box || entityBounds(g), textExt: 0, end: 0 };
      stack.push({ idx: ops.length, textExt: 0 });
      ops.push(marker);
      (g.items || []).forEach(walk);
      var fr = stack.pop();
      marker.end = ops.length; // first index after the subtree
      marker.textExt = fr.textExt;
      if (stack.length) {
        var parent = stack[stack.length - 1];
        if (fr.textExt > parent.textExt) parent.textExt = fr.textExt;
      }
    }
    function walk(g) {
      if (!g) return;
      if (g.type === 'group') { enterGroup(g); return; }
      if (g.wipeout) flatHasWipeout = true;
      g._giantMax = giantThreshold(g.layer);
      g._ckey = (g.color === undefined || g.color === null ? 256 : g.color) + '|' + (g.layer || '0');
      // Effective ACI once per file load — the measurement report reads
      // this, never recomputes colour per frame.
      g._aci = effectiveAci(g);
      if (g.type === 'text') {
        // Glyph extent for culling: text bounds are just the anchor
        // point, but the glyphs extend from it — precompute the reach
        // (longest line × ~0.65em + one line height) so labels near the
        // viewport edge are not wrongly culled.
        var ml = 0;
        (g.str || '').split('\n').forEach(function (ln) { if (ln.length > ml) ml = ln.length; });
        g._textExt = ml * 0.65 * (g.h || 0) + (g.h || 0);
        if (stack.length) {
          var top = stack[stack.length - 1];
          if (g._textExt > top.textExt) top.textExt = g._textExt;
        }
      }
      list.push(g);
      ops.push(g);
    }
    (state.doc && state.doc.entities ? state.doc.entities : []).forEach(walk);
    flatLeaves = list;
    flatOps = ops;
    flatDirty = false;
    spatialIndex = null; // V199: index rebuilt lazily on next draw
    return list;
  }

  // ---------- V199: QUADTREE spatial index over flatOps (from V197 scratch v3) ----------
  // v1 (uniform grid) FAILED on Cabinet: the doc bounds span 26.9M x 38.6M
  // units (a few stray entities at +/-35M) while the real content sits in
  // ~2k-unit islands, so the grid's 661k-unit cells put 2.39M ops in ONE
  // cell and every query returned ~everything (frames 3x SLOWER). A
  // quadtree subdivides by DENSITY, not by global extent, so sparse
  // outlier regions stay shallow and dense villa clusters split deep.
  // Build: ops partitioned by their (text-extent-expanded) box; an op
  // whose box straddles a split stays in the parent. Node extent = the
  // quadrant bounds, which contain every member op's box by construction,
  // so a query visiting nodes whose extent intersects the view finds every
  // in-view op. Query returns op indices in document order (radix sort),
  // so paint order — and every pixel — is unchanged. No leaf is dropped:
  // the query can only over-include; the draw loops re-check everything.
  // When the query would return >60% of all ops it falls back to the dense
  // full scan (overview), and when fastRender is off it always scans full.
  // V199 early-bail: the traversal stops the moment the collected count
  // passes 60% of all ops, so the overview query returns the dense list
  // without walking the whole tree first.
  var _qStamp = new Int32Array(0);
  var _qGen = 0;
  var _qOut = new Int32Array(0);
  var _rsBufA = new Int32Array(0);
  var _rsBufB = new Int32Array(0);
  var _rsCnt = new Uint32Array(65536);
  function radixSortAsc(arr, k) {
    if (k < 2) return arr;
    if (_rsBufA.length < k) { _rsBufA = new Int32Array(k); _rsBufB = new Int32Array(k); }
    var cnt = _rsCnt, i, j, v;
    cnt.fill(0);
    for (i = 0; i < k; i++) cnt[arr[i] & 65535]++;
    var sum = 0;
    for (j = 0; j < 65536; j++) { var c = cnt[j]; cnt[j] = sum; sum += c; }
    for (i = 0; i < k; i++) { v = arr[i]; _rsBufA[cnt[v & 65535]++] = v; }
    cnt.fill(0);
    for (i = 0; i < k; i++) cnt[(_rsBufA[i] >>> 16) & 65535]++;
    sum = 0;
    for (j = 0; j < 65536; j++) { var c2 = cnt[j]; cnt[j] = sum; sum += c2; }
    for (i = 0; i < k; i++) { v = _rsBufA[i]; _rsBufB[cnt[(v >>> 16) & 65535]++] = v; }
    return _rsBufB;
  }
  var QT_LEAF_CAP = 128;
  var QT_MAX_DEPTH = 26;
  function buildSpatialIndex() {
    var t0 = performance.now();
    var ops = flatOps;
    var n = ops.length;
    // expanded query box per op (same rule as the draw loops)
    var qx0 = new Float64Array(n), qy0 = new Float64Array(n), qx1 = new Float64Array(n), qy1 = new Float64Array(n);
    var hasBox = new Uint8Array(n);
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    var noBox = 0;
    var i;
    for (i = 0; i < n; i++) {
      var op = ops[i];
      var b = op.type === 'groupOpen' ? op.box : (op._box || entityBounds(op));
      if (!b) { noBox++; continue; }
      var ex = 0;
      if (op.type === 'groupOpen') ex = op.textExt || 0;
      else if (op.type === 'text') {
        ex = op._textExt;
        if (ex === undefined) {
          var ml = 0;
          (op.str || '').split('\n').forEach(function (ln) { if (ln.length > ml) ml = ln.length; });
          ex = op._textExt = ml * 0.65 * (op.h || 0) + (op.h || 0);
        }
      }
      hasBox[i] = 1;
      qx0[i] = b.minX - ex; qy0[i] = b.minY - ex; qx1[i] = b.maxX + ex; qy1[i] = b.maxY + ex;
      if (qx0[i] < minX) minX = qx0[i];
      if (qy0[i] < minY) minY = qy0[i];
      if (qx1[i] > maxX) maxX = qx1[i];
      if (qy1[i] > maxY) maxY = qy1[i];
    }
    if (!isFinite(minX)) { minX = 0; minY = 0; maxX = 1; maxY = 1; }
    if (maxX - minX < 1e-9) maxX = minX + 1;
    if (maxY - minY < 1e-9) maxY = minY + 1;
    var nodes = []; // {x0,y0,x1,y1, ops:Int32Array|null, kids:[n,n,n,n]|null}
    var maxDepthSeen = 0;
    function buildNode(list, x0, y0, x1, y1, depth) {
      var nodeIdx = nodes.length;
      var node = { x0: x0, y0: y0, x1: x1, y1: y1, ops: null, kids: null };
      nodes.push(node);
      if (depth > maxDepthSeen) maxDepthSeen = depth;
      if (list.length <= QT_LEAF_CAP || depth >= QT_MAX_DEPTH || (x1 - x0) < 1e-9 || (y1 - y0) < 1e-9) {
        node.ops = Int32Array.from(list);
        return nodeIdx;
      }
      var mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
      var c0 = [], c1 = [], c2 = [], c3 = [], stay = [];
      for (var li = 0; li < list.length; li++) {
        var oi = list[li];
        var left = qx1[oi] <= mx, right = qx0[oi] >= mx, bottom = qy1[oi] <= my, top = qy0[oi] >= my;
        if (left && bottom) c0.push(oi);
        else if (right && bottom) c1.push(oi);
        else if (left && top) c2.push(oi);
        else if (right && top) c3.push(oi);
        else stay.push(oi);
      }
      // If a split separates nothing (all straddle), stop: keep as leaf.
      if (!c0.length && !c1.length && !c2.length && !c3.length) {
        node.ops = Int32Array.from(list);
        return nodeIdx;
      }
      node.ops = Int32Array.from(stay);
      node.kids = [
        buildNode(c0, x0, y0, mx, my, depth + 1),
        buildNode(c1, mx, y0, x1, my, depth + 1),
        buildNode(c2, x0, my, mx, y1, depth + 1),
        buildNode(c3, mx, my, x1, y1, depth + 1),
      ];
      return nodeIdx;
    }
    var all = [];
    for (i = 0; i < n; i++) if (hasBox[i]) all.push(i);
    buildNode(all, minX, minY, maxX, maxY, 0);
    var hist = { leaf0: 0, leafSmall: 0, leafCap: 0, leafBig: 0, leafHuge: 0, stayOps: 0, leafOps: 0, maxNodeOps: 0, bigNodes: [] };
    for (var hni = 0; hni < nodes.length; hni++) {
      var hn = nodes[hni];
      var hl = hn.ops ? hn.ops.length : 0;
      if (hl > hist.maxNodeOps) hist.maxNodeOps = hl;
      if (hn.kids) hist.stayOps += hl;
      else hist.leafOps += hl;
      if (!hn.kids) {
        if (hl === 0) hist.leaf0++;
        else if (hl <= QT_LEAF_CAP) hist.leafSmall++;
        else if (hl <= 1000) hist.leafCap++;
        else if (hl <= 10000) hist.leafBig++;
        else { hist.leafHuge++; if (hist.bigNodes.length < 8) hist.bigNodes.push({ node: hni, ops: hl, x0: +hn.x0.toFixed(0), y0: +hn.y0.toFixed(0), x1: +hn.x1.toFixed(0), y1: +hn.y1.toFixed(0) }); }
      }
    }
    var denseList = new Int32Array(n);
    for (i = 0; i < n; i++) denseList[i] = i;
    if (_qStamp.length < n) _qStamp = new Int32Array(n);
    var buildMs = performance.now() - t0;
    // memory: op indices (one Int32Array per node, total n) + dense + stamp
    var memBytes = (n * 4) + denseList.byteLength + _qStamp.byteLength;
    spatialIndex = {
      nodes: nodes, rootX0: minX, rootY0: minY, rootX1: maxX, rootY1: maxY,
      nOps: n, denseList: denseList, noBox: noBox, buildMs: buildMs, memBytes: memBytes,
      maxDepth: maxDepthSeen, nodeCount: nodes.length,
      lastBox: null, lastResult: null, lastQueryMs: 0, lastQueryK: 0, lastDense: false, lastNodes: 0, lastBailed: false,
    };
    window.__v197idx = { buildMs: +buildMs.toFixed(1), nodes: nodes.length, maxDepth: maxDepthSeen, memMB: +(memBytes / 1048576).toFixed(1), noBox: noBox, hist: hist };
    __tinySized = false; // new file / flat rebuild: re-size pools from its warm-up frame
    return spatialIndex;
  }
  function querySpatialIndex(x0, y0, x1, y1) {
    var idx = spatialIndex;
    if (!idx) return null;
    if (idx.lastBox && idx.lastBox[0] === x0 && idx.lastBox[1] === y0 && idx.lastBox[2] === x1 && idx.lastBox[3] === y1) return idx.lastResult;
    var t0 = performance.now();
    var result;
    if (!settings.fastRender) {
      result = idx.denseList; // fastRender off draws everything — full scan, as before
      idx.lastDense = true; idx.lastNodes = 0;
    } else {
      _qGen++;
      if (_qGen > 2000000000) { _qStamp.fill(0); _qGen = 1; }
      if (_qOut.length < idx.nOps) _qOut = new Int32Array(idx.nOps);
      var k = 0;
      var bailed = false;
      var stack = [0];
      var nodesVisited = 0;
      var nodes = idx.nodes;
      while (stack.length) {
        var ni = stack.pop();
        var nd = nodes[ni];
        nodesVisited++;
        if (nd.x1 < x0 || nd.x0 > x1 || nd.y1 < y0 || nd.y0 > y1) continue;
        var opl = nd.ops;
        for (var p = 0; p < opl.length; p++) {
          var oi = opl[p];
          if (_qStamp[oi] !== _qGen) { _qStamp[oi] = _qGen; _qOut[k++] = oi; }
        }
        // V199 early-bail: dense view — stop traversing, dense list wins.
        if (k > 0.6 * idx.nOps) { bailed = true; break; }
        if (nd.kids) {
          stack.push(nd.kids[0], nd.kids[1], nd.kids[2], nd.kids[3]);
        }
      }
      idx.lastNodes = nodesVisited;
      idx.lastBailed = bailed;
      if (bailed || k > 0.6 * idx.nOps) {
        result = idx.denseList; // most of the doc is in view — a scan is the right algorithm
        idx.lastDense = true;
      } else {
        result = radixSortAsc(_qOut, k).subarray(0, k);
        idx.lastDense = false;
      }
    }
    idx.lastBox = [x0, y0, x1, y1];
    idx.lastResult = result;
    idx.lastQueryMs = performance.now() - t0;
    idx.lastQueryK = result.length;
    window.__v197idx = { buildMs: +idx.buildMs.toFixed(1), nodes: idx.nodeCount, maxDepth: idx.maxDepth, memMB: +(idx.memBytes / 1048576).toFixed(1), noBox: idx.noBox, lastK: result.length, lastMs: +idx.lastQueryMs.toFixed(2), dense: idx.lastDense, nodesVisited: idx.lastNodes, bailed: idx.lastBailed, hist: idx.hist };
    return result;
  }

  function drawFlatLeaves(x0, y0, x1, y1) {
    if (flatDirty || !flatLeaves) buildFlatLeaves();
    var ops = flatOps;
    if (!ops || !ops.length) return;
    if (!spatialIndex) buildSpatialIndex();
    var _qlist = querySpatialIndex(x0, y0, x1, y1); // document-order op indices in view (dense full scan when most is in view)
    var showGiants = settings.showGiantLoops;
    var sdp = state.scale * dpr;
    var tooSmallT = 1.5 / sdp;
    // V196 (2026-12-03): length-aware stroke width + the text-leaf drop
    // fix. Two separate defects made the villas read as grey dots:
    // (1) every main-loop segment drew at minMarkPx (3 device px at
    // mid-zoom), so a 1-2 px wall piece became a 3x3 square — a dot, not
    // a line. A segment shorter than 2x the bold width now draws at 1
    // device px (a dash); longer segments keep the bold width. Nothing
    // is hidden: every segment is still drawn, only thinner when short.
    // (2) THE DROP BUG: the text branch calls flush(), which sets
    // pathOpen=false, and the colour-change block only re-opens the path
    // when the colour changes — so a same-colour run following a label
    // was appended to the path while pathOpen was false, and the next
    // colour change discarded it via beginPath() without ever stroking
    // it. At the frame-9 view that dropped 43,058 of 49,707 main-loop
    // segments (87%) — most of the villa walls were never painted at
    // all. The per-segment helpers below re-open the path whenever it
    // is not open (colour, width or pathOpen), so no segment is lost.
    var boldW = lineWidth();
    var thinW = 1;
    var thinLen = 2 * boldW;
    ctx.lineWidth = boldW;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    // Canvas text direction: the app document is RTL (Arabic UI), and a
    // canvas inherits the document direction unless told otherwise — so
    // fillText flipped every Latin/digit label ("329 m" drew as "m 329").
    // Drawing labels are always LTR, in every app language.
    ctx.direction = 'ltr';
    var curColor = null, pathOpen = false;
    function flush() { if (pathOpen) { ctx.stroke(); pathOpen = false; } }
    var curW = null;
    var pathEndX = 0, pathEndY = 0, needMove = false;
    // Fast path: when the bold width is already 1 (overview / low zoom)
    // every segment is thin, so skip the per-segment length measurement.
    var widthVaries = boldW > thinW;
    function segWidth(len) { return len < thinLen ? thinW : boldW; }
    function segWFor(x1, y1, x2, y2) {
      if (!widthVaries) return boldW;
      var dx = x2 - x1, dy = y2 - y1;
      var thinLenSq = thinLen * thinLen;
      return (dx * dx + dy * dy) < thinLenSq ? thinW : boldW;
    }
    function segTo(c, x, y) {
      var w = segWFor(pathEndX, pathEndY, x, y);
      if (!pathOpen || w !== curW || c !== curColor) {
        flush();
        ctx.strokeStyle = c; ctx.lineWidth = w; curColor = c; curW = w;
        ctx.beginPath(); pathOpen = true;
        ctx.moveTo(pathEndX, pathEndY);
      } else if (needMove) {
        ctx.moveTo(pathEndX, pathEndY);
      }
      needMove = false;
      ctx.lineTo(x, y); pathEndX = x; pathEndY = y;
    }
    function segMove(x, y) { pathEndX = x; pathEndY = y; needMove = true; }
    function segLine(c, x1, y1, x2, y2) {
      var w = segWFor(x1, y1, x2, y2);
      if (!pathOpen || w !== curW || c !== curColor) {
        flush();
        ctx.strokeStyle = c; ctx.lineWidth = w; curColor = c; curW = w;
        ctx.beginPath(); pathOpen = true;
      }
      ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
      pathEndX = x2; pathEndY = y2; needMove = false;
    }
    // One fill loop (outer boundary or hole) as a closed subpath, with
    // the same LOD stride as the stroke path below.
    function fillLoop(pts, b) {
      if (!pts || pts.length < 2) return;
      var n = pts.length;
      var step = 1;
      if (n > 100) {
        var ext = Math.max(b.maxX - b.minX, b.maxY - b.minY);
        var screenPx = ext * sdp;
        if (screenPx > 0) step = Math.max(1, Math.floor(n / Math.max(1, screenPx)));
      }
      for (var k = 0; k < n; k += step) {
        if (k === 0) ctx.moveTo(w2sx(pts[k][0]), w2sy(pts[k][1]));
        else ctx.lineTo(w2sx(pts[k][0]), w2sy(pts[k][1]));
      }
      if (step > 1 && (n - 1) % step !== 0) ctx.lineTo(w2sx(pts[n - 1][0]), w2sy(pts[n - 1][1]));
      ctx.closePath();
    }
    // ---- fill pre-pass: SOLID / solid-HATCH fills draw UNDER all strokes
    // and text, so a filled arrow never covers a line or a label. Same
    // guards as the main loop below (hidden layers, viewport culling,
    // sub-pixel skips) — EXCEPT the giant rule (V189): a fill is an
    // area, not a line, and the rule was hiding the 30-70u equipment
    // pads on VG5/B6 layer 0; the knot the rule exists for is stroked
    // polylines, which the main loop still hides. WIPEOUT leaves are
    // NOT painted here either — a wipeout is a mask and has its own
    // pass after the strokes (see the end of this function).
    // 'evenodd' matches
    // AutoCAD's Normal island style: a loop inside a hole fills again,
    // and separate loops (a pole symbol's discs + rectangles) all fill.
    for (var _qi = 0; _qi < _qlist.length; _qi++) {
      var fi = _qlist[_qi];
      var fop = ops[fi];
      if (fop.type === 'groupOpen') {
        var fgb = fop.box;
        if (fgb) {
          var fgex = fop.textExt || 0;
          var fgTooSmall = (fgb.maxX - fgb.minX + 2 * fgex) < tooSmallT && (fgb.maxY - fgb.minY + 2 * fgex) < tooSmallT;
          var fgOutside = settings.fastRender && (fgb.maxX + fgex < x0 || fgb.minX - fgex > x1 || fgb.maxY + fgex < y0 || fgb.minY - fgex > y1);
          if (fgTooSmall || fgOutside) { while (_qi + 1 < _qlist.length && _qlist[_qi + 1] < fop.end) _qi++; continue; }
        }
        continue;
      }
      var fg = fop;
      if (!fg || fg._deleted || !fg.fill) continue;
      if (fg.wipeout) continue; // masks paint in the wipeout pass, after strokes
      if (state.hiddenLayers[fg.layer]) continue;
      if (fg._giantMax === undefined) fg._giantMax = giantThreshold(fg.layer);
      if (fg._ckey === undefined) fg._ckey = (fg.color === undefined || fg.color === null ? 256 : fg.color) + '|' + (fg.layer || '0');
      if (fg._aci === undefined) fg._aci = effectiveAci(fg);
      var fb = fg._box || entityBounds(fg);
      if (!fb) continue;
      if (settings.fastRender) {
        if (fb.maxX < x0 || fb.minX > x1 || fb.maxY < y0 || fb.minY > y1) continue;
      }
      if ((fb.maxX - fb.minX) < tooSmallT && (fb.maxY - fb.minY) < tooSmallT) continue;
      var fc = colorCache[fg._ckey];
      if (fc === undefined) { fc = resolveColor(fg); colorCache[fg._ckey] = fc; }
      ctx.fillStyle = fc;
      ctx.beginPath();
      fillLoop(fg.points, fb);
      if (fg.holes) fg.holes.forEach(function (h) { fillLoop(h, fb); });
      ctx.fill('evenodd');
    }
    for (var _qi = 0; _qi < _qlist.length; _qi++) {
      var i = _qlist[_qi];
      var op = ops[i];
      if (op.type === 'groupOpen') {
        // Whole-subtree pruning, as the old recursive drawEntity did:
        // skip a group whose (text-extent-expanded) bounds are
        // sub-pixel at this zoom, or — fastRender on — entirely
        // off-screen. Jumping op.end skips the subtree in O(1).
        var gb = op.box;
        if (gb) {
          var gex = op.textExt || 0;
          var gTooSmall = (gb.maxX - gb.minX + 2 * gex) < tooSmallT && (gb.maxY - gb.minY + 2 * gex) < tooSmallT;
          var gOutside = settings.fastRender && (gb.maxX + gex < x0 || gb.minX - gex > x1 || gb.maxY + gex < y0 || gb.minY - gex > y1);
          if (gTooSmall || gOutside) { while (_qi + 1 < _qlist.length && _qlist[_qi + 1] < op.end) _qi++; continue; }
        }
        continue;
      }
      var g = op;
      if (!g || g._deleted) continue;
      if (state.hiddenLayers[g.layer]) continue;
      // restoreEntity() wipes per-leaf caches on the entities it
      // touches — recompute them here if a leaf ever lost them, so a
      // missing cache can never draw a giant loop or the wrong color.
      if (g._giantMax === undefined) g._giantMax = giantThreshold(g.layer);
      if (g._ckey === undefined) g._ckey = (g.color === undefined || g.color === null ? 256 : g.color) + '|' + (g.layer || '0');
      if (g._aci === undefined) g._aci = effectiveAci(g);
      var b = g._box || entityBounds(g);
      if (!b) continue;
      // viewport culling only when fastRender is on — with it off the
      // old path drew everything (canvas clipping hid the rest); keep
      // that behavior exactly. Text is culled by its glyph extent, not
      // its anchor point: glyphs extend from the anchor, so a label
      // anchored just outside the viewport can still be visible.
      if (settings.fastRender) {
        if (g.type === 'text') {
          var tw = g._textExt;
          if (tw === undefined) {
            var ml2 = 0;
            (g.str || '').split('\n').forEach(function (ln) { if (ln.length > ml2) ml2 = ln.length; });
            tw = g._textExt = ml2 * 0.65 * (g.h || 0) + (g.h || 0);
          }
          if (b.maxX + tw < x0 || b.minX - tw > x1 || b.maxY + tw < y0 || b.minY - tw > y1) continue;
        } else if (b.maxX < x0 || b.minX > x1 || b.maxY < y0 || b.minY > y1) continue;
      }
      if (g.type === 'text') {
        if (g.h < 1.5 / sdp) continue;
        var tc = colorCache[g._ckey];
        if (tc === undefined) { tc = resolveColor(g); colorCache[g._ckey] = tc; }
        flush();
        var fs = Math.max(9, g.h * sdp);
        ctx.font = fs + 'px sans-serif';
        ctx.fillStyle = tc;
        ctx.save();
        ctx.translate(w2sx(g.x), w2sy(g.y));
        ctx.rotate(-(g.rot * Math.PI) / 180);
        ctx.textBaseline = 'alphabetic';
        g.str.split('\n').forEach(function (line, k) {
          ctx.fillText(line, 0, k * fs * 1.2);
        });
        ctx.restore();
        continue;
      }
      if (g.type !== 'point') {
        if ((b.maxX - b.minX) < tooSmallT && (b.maxY - b.minY) < tooSmallT) continue;
      }
      // Filled leaves are painted by the fill pre-pass above — never
      // stroked here (their boundary is already drawn by the HATCH
      // outline leaves, and stroking a fill would double-draw it).
      if (g.fill) continue;
      // Giant-loop rule (v1.7.9): only CLOSED polylines are loops. The
      // Cabinet roundabout web is closed rings; a long OPEN polyline or
      // line is a route, not a loop — B6's red fibre runs into the TB
      // boxes are 70–1100u open polylines/lines on layer 0 (threshold
      // 50) and were hidden by this check, so DWG showed fibre the app
      // did not. Open geometry always draws now; the Settings "show
      // giant loops" toggle still reveals closed giants.
      if (!showGiants && g.type === 'polyline' && g.closed) {
        if (Math.max(b.maxX - b.minX, b.maxY - b.minY) > g._giantMax) continue;
      }
      var c = colorCache[g._ckey];
      if (c === undefined) { c = resolveColor(g); colorCache[g._ckey] = c; }
      if (g.type === 'line') {
        segLine(c, w2sx(g.x1), w2sy(g.y1), w2sx(g.x2), w2sy(g.y2));
      } else if (g.type === 'polyline') {
        if (!g.points || g.points.length < 2) continue;
        var pts = g.points, n = pts.length;
        // LOD: at low zoom, consecutive points are sub-pixel apart. Draw
        // a subset — at most ~1 point per screen pixel along the
        // polyline's extent — so a 100k-point polyline costs ~1k lineTo
        // calls, not 100k. Zooming in raises the stride back to 1.
        var step = 1;
        if (n > 100) {
          var ext = Math.max(b.maxX - b.minX, b.maxY - b.minY);
          var screenPx = ext * sdp;
          if (screenPx > 0) step = Math.max(1, Math.floor(n / Math.max(1, screenPx)));
        }
        for (var k = 0; k < n; k += step) {
          if (k === 0) segMove(w2sx(pts[k][0]), w2sy(pts[k][1]));
          else segTo(c, w2sx(pts[k][0]), w2sy(pts[k][1]));
        }
        // always end at the last point so the line reaches its true end
        if (step > 1 && (n - 1) % step !== 0) segTo(c, w2sx(pts[n - 1][0]), w2sy(pts[n - 1][1]));
        // closing edge bucketed by its own length (closePath would use
        // whatever width the last segment set)
        if (g.closed) segTo(c, w2sx(pts[0][0]), w2sy(pts[0][1]));
      } else if (g.type === 'circle') {
        var cx = w2sx(g.cx), cy = w2sy(g.cy), r = Math.max(0.5, g.r * sdp);
        var cw = widthVaries ? segWidth(2 * Math.PI * r) : boldW;
        if (!pathOpen || cw !== curW || c !== curColor) {
          flush();
          ctx.strokeStyle = c; ctx.lineWidth = cw; curColor = c; curW = cw;
          ctx.beginPath(); pathOpen = true;
        }
        ctx.moveTo(cx + r, cy);
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        pathEndX = cx + r; pathEndY = cy; needMove = false;
      } else if (g.type === 'point') {
        var s = 3 * dpr;
        var x = w2sx(g.x), y = w2sy(g.y);
        segLine(c, x - s, y, x + s, y);
        segLine(c, x, y - s, x, y + s);
      }
    }
    flush();
    // ---- wipeout pass (V189): WIPEOUT masks paint AFTER all strokes
    // (and after text, which the main loop already drew) so they hide
    // the geometry beneath them — painting them in the fill pre-pass
    // would put them UNDER the strokes they must mask. Painted in the
    // canvas background colour. Order note: a wipeout overlapping a
    // label covers the label too — the single-loop structure cannot
    // paint text after masks without a second text pass; wipeouts in
    // these files mask linework, so this is the honest trade-off.
    // Skipped entirely when the document has no wipeout leaf.
    if (flatHasWipeout) {
      ctx.fillStyle = bgColor();
      for (var _qi = 0; _qi < _qlist.length; _qi++) {
        var wi = _qlist[_qi];
        var wop = ops[wi];
        if (wop.type === 'groupOpen') {
          if (wop.box && (wop.box.maxX < x0 || wop.box.minX > x1 || wop.box.maxY < y0 || wop.box.minY > y1)) { while (_qi + 1 < _qlist.length && _qlist[_qi + 1] < wop.end) _qi++; }
          continue;
        }
        var wg = wop;
        if (!wg || wg._deleted || !wg.wipeout) continue;
        if (state.hiddenLayers[wg.layer]) continue;
        var wb = wg._box || entityBounds(wg);
        if (!wb) continue;
        if (settings.fastRender) { if (wb.maxX < x0 || wb.minX > x1 || wb.maxY < y0 || wb.minY > y1) continue; }
        if ((wb.maxX - wb.minX) < tooSmallT && (wb.maxY - wb.minY) < tooSmallT) continue;
        ctx.beginPath();
        fillLoop(wg.points, wb);
        if (wg.holes) wg.holes.forEach(function (h) { fillLoop(h, wb); });
        ctx.fill('evenodd');
      }
    }
  }

  function drawGrid() {
    var r = canvas.parentElement.getBoundingClientRect();
    ctx.strokeStyle = gridColor();
    ctx.lineWidth = 1;
    var step = 50 * dpr;
    ctx.beginPath();
    for (var x = 0; x < r.width * dpr; x += step) { ctx.moveTo(x, 0); ctx.lineTo(x, r.height * dpr); }
    for (var y = 0; y < r.height * dpr; y += step) { ctx.moveTo(0, y); ctx.lineTo(r.width * dpr, y); }
    ctx.stroke();
  }

  function drawMeasure() {
    if (!state.measurePts.length) return;
    ctx.strokeStyle = '#FFB020';
    ctx.fillStyle = '#FFB020';
    ctx.lineWidth = 2 * dpr;
    ctx.beginPath();
    state.measurePts.forEach(function (p, k) {
      var x = w2sx(p[0]), y = w2sy(p[1]);
      if (k === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      ctx.moveTo(x + 5 * dpr, y); ctx.arc(x, y, 5 * dpr, 0, Math.PI * 2);
    });
    ctx.stroke();
    if (state.measurePts.length >= 2) {
      var last = state.measurePts[state.measurePts.length - 1];
      var label = fmtDist(state.measureTotal);
      ctx.font = 'bold ' + Math.round(14 * dpr) + 'px sans-serif';
      var tw = ctx.measureText(label).width;
      var lx = w2sx(last[0]) + 10 * dpr, ly = w2sy(last[1]) - 10 * dpr;
      ctx.fillStyle = 'rgba(0,0,0,0.65)';
      ctx.fillRect(lx - 4 * dpr, ly - 14 * dpr, tw + 8 * dpr, 20 * dpr);
      ctx.fillStyle = '#FFB020';
      ctx.fillText(label, lx, ly + 2 * dpr);
    }
  }

  // One cable's path, stroked with the caller's strokeStyle /
  // lineWidth / dash. Shared by the measured-cable highlight and the
  // v1.8.8 preview so the two can never drift apart.
  function strokeCablePath(g) {
    if (!g || g._deleted) return;
    if (g.type !== 'line' && g.type !== 'polyline') return;
    var sdp = state.scale * dpr;
    ctx.beginPath();
    if (g.type === 'line') {
      ctx.moveTo(w2sx(g.x1), w2sy(g.y1));
      ctx.lineTo(w2sx(g.x2), w2sy(g.y2));
    } else {
      var pts = g.points || [], n = pts.length;
      if (n < 2) return;
      // Same LOD stride as drawFlatLeaves: a 100k-point giant costs
      // ~1 lineTo per screen pixel per frame, not 100k.
      var b = g._box || entityBounds(g);
      var step = 1;
      if (n > 100 && b) {
        var ext = Math.max(b.maxX - b.minX, b.maxY - b.minY);
        var screenPx = ext * sdp;
        if (screenPx > 0) step = Math.max(1, Math.floor(n / Math.max(1, screenPx)));
      }
      for (var k = 0; k < n; k += step) {
        if (k === 0) ctx.moveTo(w2sx(pts[k][0]), w2sy(pts[k][1]));
        else ctx.lineTo(w2sx(pts[k][0]), w2sy(pts[k][1]));
      }
      if (step > 1 && (n - 1) % step !== 0) ctx.lineTo(w2sx(pts[n - 1][0]), w2sy(pts[n - 1][1]));
      if (g.closed) ctx.closePath();
    }
    ctx.stroke();
  }

  function drawCableMeasured() {
    if (!state.cableMeasured.length) return;
    ctx.strokeStyle = '#4F46E5';
    ctx.lineWidth = 3 * dpr;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    state.cableMeasured.forEach(strokeCablePath);
  }

  // v1.8.8 snap marker: a ring + crosshair on the exact snapped
  // point, white halo under an indigo ring so it reads on black AND
  // white paper. A square ring means the snap landed exactly on an
  // endpoint/vertex; a round ring means it landed mid-segment.
  function drawSnapMarker(sx, sy, vertex) {
    var r = 10 * dpr;
    function ringPath() {
      ctx.beginPath();
      if (vertex) ctx.rect(sx - r, sy - r, r * 2, r * 2);
      else ctx.arc(sx, sy, r, 0, Math.PI * 2);
    }
    ctx.lineWidth = 3.5 * dpr;
    ctx.strokeStyle = '#FFFFFF';
    ringPath();
    ctx.stroke();
    ctx.lineWidth = 2 * dpr;
    ctx.strokeStyle = '#4F46E5';
    ringPath();
    ctx.stroke();
    // crosshair ticks: white halo, indigo core
    var t0 = r + 4 * dpr, t1 = r + 10 * dpr;
    function tickPath() {
      ctx.beginPath();
      ctx.moveTo(sx - t1, sy); ctx.lineTo(sx - t0, sy);
      ctx.moveTo(sx + t0, sy); ctx.lineTo(sx + t1, sy);
      ctx.moveTo(sx, sy - t1); ctx.lineTo(sx, sy - t0);
      ctx.moveTo(sx, sy + t0); ctx.lineTo(sx, sy + t1);
    }
    ctx.lineWidth = 2.5 * dpr;
    ctx.strokeStyle = '#FFFFFF';
    tickPath();
    ctx.stroke();
    ctx.lineWidth = 1.5 * dpr;
    ctx.strokeStyle = '#4F46E5';
    tickPath();
    ctx.stroke();
    // centre dot
    ctx.fillStyle = '#4F46E5';
    ctx.beginPath();
    ctx.arc(sx, sy, 3 * dpr, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 1.5 * dpr;
    ctx.strokeStyle = '#FFFFFF';
    ctx.stroke();
  }

  // v1.8.8 press-preview: the candidate cable, dashed indigo so a
  // preview is never mistaken for a counted cable, plus the snap
  // marker on the exact point the release will measure.
  function drawCablePreview() {
    var p = state.cablePreview;
    if (!p || !p.g || p.g._deleted) return;
    ctx.strokeStyle = '#4F46E5';
    ctx.lineWidth = 3 * dpr;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.setLineDash([8 * dpr, 6 * dpr]);
    strokeCablePath(p.g);
    ctx.setLineDash([]);
    drawSnapMarker(w2sx(p.x), w2sy(p.y), p.vertex);
  }

  function drawSearchHighlight() {
    var h = state.searchHighlight;
    if (!h || Date.now() > h.until) return;
    var x = w2sx(h.x), y = w2sy(h.y);
    ctx.strokeStyle = '#4F46E5';
    ctx.fillStyle = 'rgba(79, 70, 229, .25)';
    ctx.lineWidth = 2.5 * dpr;
    ctx.beginPath(); ctx.arc(x, y, 20 * dpr, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#fff';
    ctx.beginPath(); ctx.arc(x, y, 4 * dpr, 0, Math.PI * 2); ctx.fill();
  }

  // ---------- markup overlays: dimensions, freehand, notes, selection ----------
  function arrowHead(x, y, ang) {
    var s = 9 * dpr;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x - s * Math.cos(ang - 0.42), y - s * Math.sin(ang - 0.42));
    ctx.lineTo(x - s * Math.cos(ang + 0.42), y - s * Math.sin(ang + 0.42));
    ctx.closePath();
    ctx.fill();
  }

  function drawDimension(d) {
    var ax = w2sx(d.a[0]), ay = w2sy(d.a[1]);
    var bx = w2sx(d.b[0]), by = w2sy(d.b[1]);
    var dx = bx - ax, dy = by - ay;
    var len = Math.hypot(dx, dy);
    if (len < 1) return;
    var nx = -dy / len, ny = dx / len;
    var off = 18 * dpr;
    var x1 = ax + nx * off, y1 = ay + ny * off;
    var x2 = bx + nx * off, y2 = by + ny * off;
    var ang = Math.atan2(dy, dx);
    ctx.strokeStyle = '#38BDF8';
    ctx.fillStyle = '#38BDF8';
    ctx.lineWidth = 1.6 * dpr;
    // extension lines (from the measured points out to the dimension line)
    ctx.beginPath();
    ctx.moveTo(ax, ay); ctx.lineTo(x1 + nx * 6 * dpr, y1 + ny * 6 * dpr);
    ctx.moveTo(bx, by); ctx.lineTo(x2 + nx * 6 * dpr, y2 + ny * 6 * dpr);
    ctx.stroke();
    // dimension line + arrowheads at both ends
    ctx.beginPath();
    ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
    ctx.stroke();
    arrowHead(x1, y1, ang + Math.PI);
    arrowHead(x2, y2, ang);
    // distance text (constant screen size) in a dark pill
    var label = fmtDist(d.dist);
    ctx.font = 'bold ' + Math.round(12 * dpr) + 'px sans-serif';
    var tw = ctx.measureText(label).width;
    var mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
    ctx.fillStyle = 'rgba(15, 23, 42, .88)';
    ctx.fillRect(mx - tw / 2 - 6 * dpr, my - 10 * dpr, tw + 12 * dpr, 20 * dpr);
    ctx.fillStyle = '#38BDF8';
    ctx.textAlign = 'center';
    ctx.fillText(label, mx, my + 4 * dpr);
    ctx.textAlign = 'left';
  }

  // Revision cloud: arcs along the perimeter of a world-coords box,
  // drawn in screen space so the arcs stay a readable size at any zoom.
  function drawRevcloud(box) {
    var x0 = w2sx(box[0]), y0 = w2sy(box[3]);
    var x1 = w2sx(box[2]), y1 = w2sy(box[1]);
    var w = x1 - x0, h = y1 - y0;
    if (w < 4 || h < 4) return;
    var r = Math.max(7 * dpr, Math.min(18 * dpr, Math.min(w, h) / 6));
    ctx.strokeStyle = '#22C55E';
    ctx.lineWidth = 2 * dpr;
    ctx.beginPath();
    // top edge (left -> right, bulging up)
    var x = x0;
    while (x < x1) { var cx = Math.min(x + r, x1); ctx.arc((x + cx) / 2, y0, (cx - x) / 2, Math.PI, 0); x = cx; }
    // right edge (top -> bottom, bulging right)
    var y = y0;
    while (y < y1) { var cy = Math.min(y + r, y1); ctx.arc(x1, (y + cy) / 2, (cy - y) / 2, -Math.PI / 2, Math.PI / 2); y = cy; }
    // bottom edge (right -> left, bulging down)
    x = x1;
    while (x > x0) { var cx2 = Math.max(x - r, x0); ctx.arc((x + cx2) / 2, y1, (x - cx2) / 2, 0, Math.PI); x = cx2; }
    // left edge (bottom -> top, bulging left)
    y = y1;
    while (y > y0) { var cy2 = Math.max(y - r, y0); ctx.arc(x0, (y + cy2) / 2, (y - cy2) / 2, Math.PI / 2, Math.PI * 1.5); y = cy2; }
    ctx.stroke();
  }

  function drawOverlays() {
    var k;
    // dimensions
    for (k = 0; k < state.dimensions.length; k++) drawDimension(state.dimensions[k]);
    // arrows (red) + the one being dragged right now
    function drawArrow(a) {
      var ax = w2sx(a.a[0]), ay = w2sy(a.a[1]);
      var bx = w2sx(a.b[0]), by = w2sy(a.b[1]);
      if (Math.hypot(bx - ax, by - ay) < 2) return;
      ctx.strokeStyle = '#EF4444';
      ctx.fillStyle = '#EF4444';
      ctx.lineWidth = 2.5 * dpr;
      ctx.beginPath();
      ctx.moveTo(ax, ay); ctx.lineTo(bx, by);
      ctx.stroke();
      arrowHead(bx, by, Math.atan2(by - ay, bx - ax));
    }
    for (k = 0; k < state.arrows.length; k++) drawArrow(state.arrows[k]);
    if (state.pendingArrow) drawArrow(state.pendingArrow);
    // revision clouds (green arcs around a box) + the one being dragged
    for (k = 0; k < state.revclouds.length; k++) drawRevcloud(state.revclouds[k].box);
    if (state.pendingBox) {
      var pb = state.pendingBox;
      ctx.strokeStyle = '#22C55E';
      ctx.lineWidth = 1.5 * dpr;
      ctx.setLineDash([5 * dpr, 4 * dpr]);
      ctx.strokeRect(w2sx(Math.min(pb.x0, pb.x1)), w2sy(Math.max(pb.y0, pb.y1)),
        Math.abs(pb.x1 - pb.x0) * state.scale * dpr, Math.abs(pb.y1 - pb.y0) * state.scale * dpr);
      ctx.setLineDash([]);
      drawRevcloud([Math.min(pb.x0, pb.x1), Math.min(pb.y0, pb.y1), Math.max(pb.x0, pb.x1), Math.max(pb.y0, pb.y1)]);
    }
    // freehand strokes (plus the one being drawn right now)
    function strokePath(s) {
      if (!s.pts || s.pts.length < 2) return;
      ctx.strokeStyle = s.color;
      ctx.lineWidth = 3 * dpr;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.beginPath();
      s.pts.forEach(function (p, i) {
        if (i === 0) ctx.moveTo(w2sx(p[0]), w2sy(p[1]));
        else ctx.lineTo(w2sx(p[0]), w2sy(p[1]));
      });
      ctx.stroke();
    }
    for (k = 0; k < state.strokes.length; k++) strokePath(state.strokes[k]);
    if (state.currentStroke) strokePath(state.currentStroke);
    // voice-note pins (red circle + mic) and image pins (thumbnail)
    for (k = 0; k < state.recordings.length; k++) {
      var rc = state.recordings[k];
      var rx = w2sx(rc.x), ry = w2sy(rc.y);
      ctx.fillStyle = '#EF4444';
      ctx.beginPath(); ctx.arc(rx, ry, 13 * dpr, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.font = Math.round(14 * dpr) + 'px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('🎙️', rx, ry + 5 * dpr);
      ctx.textAlign = 'left';
      if (rc.dur) {
        ctx.font = 'bold ' + Math.round(11 * dpr) + 'px sans-serif';
        var durTxt = Math.floor(rc.dur / 60) + ':' + ('0' + (rc.dur % 60)).slice(-2);
        var dw = ctx.measureText(durTxt).width;
        ctx.fillStyle = 'rgba(15, 23, 42, .88)';
        ctx.fillRect(rx + 16 * dpr, ry - 9 * dpr, dw + 10 * dpr, 18 * dpr);
        ctx.fillStyle = '#fff';
        ctx.fillText(durTxt, rx + 21 * dpr, ry + 4 * dpr);
      }
    }
    for (k = 0; k < state.images.length; k++) {
      var im = state.images[k];
      var ix = w2sx(im.x), iy = w2sy(im.y);
      var thumb = state.imageCache[im.data];
      if (typeof Image !== 'undefined' && !thumb) {
        thumb = new Image();
        thumb.onload = function () { render(); };
        thumb.src = im.data;
        state.imageCache[im.data] = thumb;
      }
      if (thumb && thumb.complete && thumb.naturalWidth) {
        var ts = 64 * dpr;
        ctx.save();
        ctx.beginPath();
        ctx.rect(ix - ts / 2, iy - ts / 2, ts, ts);
        ctx.clip();
        ctx.drawImage(thumb, ix - ts / 2, iy - ts / 2, ts, ts);
        ctx.restore();
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 2 * dpr;
        ctx.strokeRect(ix - ts / 2, iy - ts / 2, ts, ts);
      } else {
        ctx.fillStyle = '#3B82F6';
        ctx.beginPath(); ctx.arc(ix, iy, 13 * dpr, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.font = Math.round(13 * dpr) + 'px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('🖼️', ix, iy + 5 * dpr);
        ctx.textAlign = 'left';
      }
    }
    // note pins (numbered) + their text in a dark pill
    for (k = 0; k < state.annotations.length; k++) {
      var a = state.annotations[k];
      var x = w2sx(a.x), y = w2sy(a.y);
      ctx.fillStyle = '#FBBF24';
      ctx.beginPath(); ctx.arc(x, y, 11 * dpr, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#111827';
      ctx.font = 'bold ' + Math.round(12 * dpr) + 'px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(String(k + 1), x, y + 4 * dpr);
      ctx.textAlign = 'left';
      ctx.font = Math.round(12 * dpr) + 'px sans-serif';
      var tw = ctx.measureText(a.text).width;
      ctx.fillStyle = 'rgba(15, 23, 42, .88)';
      ctx.fillRect(x + 14 * dpr, y - 10 * dpr, tw + 12 * dpr, 20 * dpr);
      ctx.fillStyle = '#FBBF24';
      ctx.fillText(a.text, x + 20 * dpr, y + 4 * dpr);
    }
    // selected entity highlight (edit mode): dashed bounding box
    if (state.tool === 'edit' && state.selected) {
      var b = entityBounds(state.selected);
      if (b) {
        ctx.strokeStyle = '#4F46E5';
        ctx.lineWidth = 2 * dpr;
        ctx.setLineDash([6 * dpr, 5 * dpr]);
        ctx.strokeRect(w2sx(b.minX), w2sy(b.maxY), (b.maxX - b.minX) * state.scale * dpr, (b.maxY - b.minY) * state.scale * dpr);
        ctx.setLineDash([]);
      }
    }
  }

  // Coalesced render for continuous gestures (pan, pinch, wheel): a drag
  // fires dozens of pointermove events, and a full vector render of a huge
  // file takes real time — rendering synchronously on every move queued up
  // seconds of work and the view felt frozen. Now at most one render runs
  // per animation frame.
  var renderQueued = false;
  function requestRender() {
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(function () {
      renderQueued = false;
      render();
    });
  }

  // ---------- sub-pixel detail pass ----------
  // At a low zoom (e.g. the full-bounds overview of the 29MB cabinet
  // file), the drawing is made of millions of tiny entities — 99.995%
  // of its 2.6M leaves are smaller than 1000 units, each far below one
  // device pixel. The normal path skips them (isTooSmall), so the screen
  // is blank even though the file loads fine and the fit is correct.
  // DWG FastView draws them as 1px lines, so the plan reads as a dense
  // drawing. This pass plots every sub-pixel entity as a visible dot.
  // It MUST draw with fillRect (which composites ON TOP of the canvas).
  // An earlier version used putImageData with a mostly-transparent
  // ImageData buffer — but putImageData REPLACES the pixels (it does
  // not blend), so the transparent buffer ERASED the background, the
  // grid and every line the normal path had just drawn, leaving a blank
  // screen on the phone (v1.7.4 failed in the field for exactly this
  // reason, while the Node harness — whose putImageData stub was a
  // no-op — showed the plan fine). fillRect adds the dots on top.
  // This pass plots every sub-pixel entity as a visible dot.
  // It MUST draw with fillRect (which composites ON TOP of the canvas).
  // An earlier version used putImageData with a mostly-transparent
  // ImageData buffer — but putImageData REPLACES the pixels (it does
  // not blend), so the transparent buffer ERASED the background, the
  // grid and every line the normal path had just drawn, leaving a blank
  // screen on the phone (v1.7.4 failed in the field for exactly this
  // reason, while the Node harness — whose putImageData stub was a
  // no-op — showed the plan fine). fillRect adds the dots on top.
  var tinyColorCache = {};
  var tinyRgbCache = {}; // V197-opt E1: rgb array + 'r,g,b' key per _ckey, reset per render
  function hslToRgb(h, s, l) {
    s /= 100; l /= 100;
    var c = (1 - Math.abs(2 * l - 1)) * s;
    var x = c * (1 - Math.abs(((h / 60) % 2) - 1));
    var m = l - c / 2, r = 0, g = 0, b = 0;
    if (h < 60) { r = c; g = x; }
    else if (h < 120) { r = x; g = c; }
    else if (h < 180) { g = c; b = x; }
    else if (h < 240) { g = x; b = c; }
    else if (h < 300) { r = x; b = c; }
    else { r = c; b = x; }
    return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
  }
  function cssToRgb(css) {
    var c = tinyColorCache[css];
    if (c) return c;
    var m;
    if (css.charAt(0) === '#') {
      var h = css.slice(1);
      if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
      c = [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
    } else if ((m = /rgba?\(([^)]+)\)/.exec(css))) {
      var p = m[1].split(',');
      c = [parseFloat(p[0]) | 0, parseFloat(p[1]) | 0, parseFloat(p[2]) | 0];
    } else if ((m = /hsla?\(([^)]+)\)/.exec(css))) {
      var q = m[1].split(',');
      c = hslToRgb(parseFloat(q[0]), parseFloat(q[1]), parseFloat(q[2]));
    } else {
      c = [0, 0, 0];
    }
    tinyColorCache[css] = c;
    return c;
  }
  // ---------- V198-GC: pooled typed-array storage for the tiny pass ----------
  // Per-frame segment arrays (77k ≈ 8 MB at Cabinet mid, 533k ≈ 55 MB at
  // overview) are the dominant allocator and the GC-spike driver. These
  // pools are allocated ONCE (typed-array backing stores live outside the
  // JS heap) and reused every frame: per-frame JS allocation ≈ 0. Pools
  // are keyed by packed RGB (same batching as the old 'r,g,b' string keys),
  // created lazily per colour, and NEVER grown mid-frame — on overflow the
  // pool is stroked/filled and reset (pixel-identical: every tiny segment
  // is its own moveTo+lineTo subpath, every dot its own fillRect).
  var __TINY_SEG_CAP = 32768; // segments per colour pool (x4 doubles in the buffer)
  var __TINY_DOT_CAP = 8192;  // dot pixels per colour pool
  var __tinySegPools = new Map(); // packedRgb -> {buf:Float64Array, n, rgb}
  var __tinyDotPools = new Map(); // packedRgb -> {buf:Int32Array, n, rgb}
  var __tinyStamp = null, __tinyStampW = 0, __tinyStampH = 0, __tinyStampGen = 0;
  var __tinySegTotal = 0, __tinyDotTotal = 0;
  var __tinySeq = 0; // V199: per-frame first-push sequence (batch draw order)
  var __tinyDrawArr = []; // V199: reused sort buffer for the draw phase
  var __tinySized = false; // pools sized once from the warm-up frame's totals (below)
  window.__tinyFlushes = 0; // overflow flushes this frame (draw-phase strokes do NOT count)
  window.__tinyPoolStats = function () { // debug: max segments / dots per colour pool
    var ms = 0, md = 0, nc = 0;
    __tinySegPools.forEach(function (q) { if (q.tot > ms) ms = q.tot; nc++; });
    __tinyDotPools.forEach(function (q) { if (q.tot > md) md = q.tot; });
    return { maxSegPerColour: ms, maxDotPerColour: md, colours: nc };
  };
  function __tinySegPool(packed, rgbStr) {
    var p = __tinySegPools.get(packed);
    if (!p) { p = { buf: new Float64Array(__TINY_SEG_CAP * 4), n: 0, tot: 0, seq: 0, rgb: rgbStr }; __tinySegPools.set(packed, p); }
    return p;
  }
  function __tinyDotPool(packed, rgbStr) {
    var p = __tinyDotPools.get(packed);
    if (!p) { p = { buf: new Int32Array(__TINY_DOT_CAP), n: 0, tot: 0, seq: 0, rgb: rgbStr }; __tinyDotPools.set(packed, p); }
    return p;
  }
  function __tinyDrawSeg(p) {
    if (!p.n) return;
    ctx.strokeStyle = p.rgb;
    ctx.beginPath();
    var b = p.buf;
    for (var i = 0; i < p.n; i += 4) { ctx.moveTo(b[i], b[i + 1]); ctx.lineTo(b[i + 2], b[i + 3]); }
    ctx.stroke();
    p.n = 0;
  }
  function __tinyFlushSeg(p) { __tinyDrawSeg(p); window.__tinyFlushes++; } // overflow only
  function __tinyPushSeg(p, x1, y1, x2, y2) {
    if (p.n + 4 > p.buf.length) __tinyFlushSeg(p); // pool full: draw what we have, keep going
    if (!p.tot) p.seq = ++__tinySeq; // first push this frame: batch order = this view's first-seen order
    var b = p.buf, n = p.n;
    b[n] = x1; b[n + 1] = y1; b[n + 2] = x2; b[n + 3] = y2;
    p.n = n + 4;
    p.tot++;
    __tinySegTotal++;
  }
  function __tinyDrawDot(p, cw, dot) {
    if (!p.n) return;
    ctx.fillStyle = p.rgb;
    var b = p.buf;
    for (var i = 0; i < p.n; i++) { var key = b[i]; ctx.fillRect(key % cw, (key / cw) | 0, dot, dot); }
    p.n = 0;
  }
  function __tinyFlushDot(p, cw, dot) { __tinyDrawDot(p, cw, dot); window.__tinyFlushes++; } // overflow only
  function drawTinyPixels(x0, y0, x1, y1) {
    if (!state.doc || !state.doc.entities) return;
    // V190 (2026-12-02): this pass runs at EVERY zoom and DURING gestures.
    // The old gate (scale*dpr >= 1.5) and the gesture skip made sub-pixel
    // content vanish at mid-zoom and whenever the user pinched — the
    // user's filmed bug (Cabinet: ~720k in-view leaves dropped at sdp 1.5,
    // 0 dots). Nothing may disappear: a sub-pixel entity is a dot in its
    // own colour until it is big enough to draw as a line, at any zoom.
    // Cost on the 29MB Cabinet file is ~200ms/frame in Node at mid-zoom
    // (measured in the V190 sweep); the rAF coalescing in requestRender
    // already caps renders to one per animation frame, so a slow frame
    // lags the gesture instead of queueing up. A spatial index is the
    // future optimisation if that lag ever bites in the field — it must
    // never be bought back by dropping content.
    // V193 (2026-12-02): a dot is the wrong shape for a sub-pixel LINE or
    // POLYLINE — one square at the bbox centre destroys direction,
    // endpoints and connectivity, so the villas' interior micro-detail
    // (2–7 cm segments, e.g. a 16-segment fixture curve) collapsed to
    // isolated 3-device-px squares and read as grey dots, not lines, on
    // 1.8.18. Tiny line/polyline leaves are therefore STROKED through
    // their real endpoints at 1 device px (below), so connected chains
    // render as continuous thin lines the way DWG renders them. The
    // main loop keeps V192's bold lines; only the micro-detail goes thin.
    // Degenerate line/polyline leaves (< 0.2 device px in both dims —
    // zero-size polylines, sub-1 cm features) are culled here: they
    // cannot form a visible line in any viewer. Filled leaves are
    // never culled — a tiny fill is an area and still gets its dot.
    // The cull is in device px, so the same leaf reappears when the user
    // zooms close enough for it to have extent — nothing is deleted
    // from the file.
    var cw = canvas.width, ch = canvas.height;
    if (!cw || !ch) return;
    // V198-GC: pooled storage (see above) — no per-frame Maps, no
    // per-segment arrays. Dot size is needed by the overflow flush during
    // plot(), so it is computed here instead of after the walk.
    var scale = state.scale;
    var dot = (state.scale * dpr >= 0.3) ? minMarkPx() : 2;
    // first-wins dot stamp: one Uint32 per device pixel (off-heap), one
    // generation per render; realloc only when the canvas size changes.
    if (!__tinyStamp || __tinyStampW !== cw || __tinyStampH !== ch) { __tinyStamp = new Uint32Array(cw * ch); __tinyStampW = cw; __tinyStampH = ch; __tinyStampGen = 0; }
    __tinyStampGen++;
    if (__tinyStampGen >= 2147483647) { __tinyStamp.fill(0); __tinyStampGen = 1; }
    __tinySegPools.forEach(function (p) { p.n = 0; p.tot = 0; });
    __tinyDotPools.forEach(function (p) { p.n = 0; p.tot = 0; });
    __tinySegTotal = 0; __tinyDotTotal = 0;
    window.__tinyFlushes = 0;
    // thin-stroke state up front: a pool flush during plot() must stroke
    // with the same 1px round state as the draw phase below.
    ctx.lineWidth = 1;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    function plot(g) {
      if (!g || g._deleted) return;
      if (g.type === 'group') {
        // skip a whole group whose bounds lie outside the view
        var gb = entityBounds(g);
        if (gb && (gb.maxX < x0 || gb.minX > x1 || gb.maxY < y0 || gb.minY > y1)) return;
        g.items.forEach(plot);
        return;
      }
      if (state.hiddenLayers[g.layer]) return;
      // Text below the draw threshold never draws in the main loop, so
      // it gets a dot in its own colour (V190: labels vanished at
      // mid-zoom — 8,295 of them at the Cabinet opening alone). A text
      // big enough to draw is skipped here; the main loop draws it.
      // Its bounds are the anchor point, plotted as a dot below.
      if (g.type === 'text') {
        if (g.h !== undefined && g.h !== null && g.h >= 1.5 / (scale * dpr)) return;
      } else if (g.type === 'point') {
        // Points draw as crosses in the main loop — except when their
        // group is pruned as sub-pixel. The dot covers that case;
        // where the cross draws, the dot hides underneath it.
      }
      // A sub-pixel wipeout is a mask, not geometry — plotting it as a
      // coloured dot would paint over the mask it is meant to be.
      if (g.wipeout) return;
      var b = entityBounds(g);
      if (!b) return;
      if (b.maxX < x0 || b.minX > x1 || b.maxY < y0 || b.minY > y1) return;
      // only sub-pixel entities (both dims < 2 device px) — larger ones
      // are drawn by the normal path
      if ((b.maxX - b.minX) * scale * dpr >= 2 || (b.maxY - b.minY) * scale * dpr >= 2) return;
      // V193: cull degenerate line/polyline leaves whose extent is < 0.2
      // device px at this zoom — a 1 cm feature at sdp 20; it cannot
      // form a visible line in any viewer, and the file is full of
      // zero-size polylines (all points identical) that only add
      // speckle. Filled leaves are NOT culled: a tiny fill is an area
      // and still gets its dot. The cull is in device px, so the same
      // leaf reappears when the user zooms close enough for it to have
      // extent.
      if ((g.type === 'line' || g.type === 'polyline') && !g.fill && (b.maxX - b.minX) * scale * dpr < 0.2 && (b.maxY - b.minY) * scale * dpr < 0.2) return;
      // V193: a sub-pixel line/polyline is STROKED through its real
      // endpoints (it keeps direction and connects to its neighbours)
      // instead of collapsing to one centre dot (which destroys the
      // chain). Filled leaves stay dots: a tiny fill is an area, and a
      // 1px outline would misrepresent it as hollow.
      if ((g.type === 'line' || g.type === 'polyline') && !g.fill) {
        var ck = g._ckey;
        if (ck === undefined) ck = (g.color === undefined || g.color === null ? 256 : g.color) + '|' + (g.layer || '0');
        var rgbK = tinyRgbCache[ck];
        if (!rgbK) { var rgb0 = cssToRgb(resolveColor(g)); rgbK = tinyRgbCache[ck] = { rgb: rgb0, packed: (rgb0[0] << 16) | (rgb0[1] << 8) | rgb0[2], rgbStr: 'rgb(' + rgb0[0] + ',' + rgb0[1] + ',' + rgb0[2] + ')' }; }
        var __sp = __tinySegPool(rgbK.packed, rgbK.rgbStr);
        if (g.type === 'line') {
          __tinyPushSeg(__sp, w2sx(g.x1), w2sy(g.y1), w2sx(g.x2), w2sy(g.y2));
        } else if (g.points && g.points.length > 1) {
          for (var i = 1; i < g.points.length; i++) {
            __tinyPushSeg(__sp, w2sx(g.points[i - 1][0]), w2sy(g.points[i - 1][1]), w2sx(g.points[i][0]), w2sy(g.points[i][1]));
          }
          if (g.closed) __tinyPushSeg(__sp, w2sx(g.points[g.points.length - 1][0]), w2sy(g.points[g.points.length - 1][1]), w2sx(g.points[0][0]), w2sy(g.points[0][1]));
        }
        return;
      }
      var cx = (b.minX + b.maxX) / 2, cy = (b.minY + b.maxY) / 2;
      var px = Math.round(w2sx(cx)), py = Math.round(w2sy(cy));
      if (px < 0 || py < 0 || px >= cw || py >= ch) return;
      var key = py * cw + px;
      if (__tinyStamp[key] !== __tinyStampGen) { // first colour wins, as before
        __tinyStamp[key] = __tinyStampGen;
        var ck2 = g._ckey; if (ck2 === undefined) ck2 = (g.color === undefined || g.color === null ? 256 : g.color) + '|' + (g.layer || '0');
        var rgbK2 = tinyRgbCache[ck2];
        if (!rgbK2) { var rgb02 = cssToRgb(resolveColor(g)); rgbK2 = tinyRgbCache[ck2] = { rgb: rgb02, packed: (rgb02[0] << 16) | (rgb02[1] << 8) | rgb02[2], rgbStr: 'rgb(' + rgb02[0] + ',' + rgb02[1] + ',' + rgb02[2] + ')' }; }
        var __dp = __tinyDotPool(rgbK2.packed, rgbK2.rgbStr);
        if (__dp.n >= __dp.buf.length) __tinyFlushDot(__dp, cw, dot);
        if (!__dp.tot) __dp.seq = ++__tinySeq; // first push this frame (see __tinyPushSeg)
        __dp.buf[__dp.n++] = key;
        __dp.tot++;
        __tinyDotTotal++;
      }
    }
    if (spatialIndex && flatOps) { var _tq = querySpatialIndex(x0, y0, x1, y1); for (var _ti = 0; _ti < _tq.length; _ti++) { var _op = flatOps[_tq[_ti]]; if (_op && _op.type !== 'groupOpen') plot(_op); } }
    else state.doc.entities.forEach(plot);
    if (!__tinySegTotal && !__tinyDotTotal) return;
    // draw the dots, batched by color (one fillStyle per color).
    // V192: the dot size follows minMarkPx() — 1 device px at the opening
    // zoom (scale*dpr < 1), growing smoothly to 1 CSS px (dpr device px)
    // through the sparse mid-zoom band. The old flat 1px rule made
    // mid-zoom content unreadable on a ~400 PPI phone even though nothing
    // was dropped (V191). Far out (sdp < 0.3) dots stay 2 device px as
    // before: there they are sparse and need the size to be seen at all.
    // 1-CSS-px dots are NOT used at the opening zoom: the marks are dense
    // there and would merge into solid grey blobs (the v1.7.9 lesson).
    if (__tinyDotTotal) {
      // V199: draw colour batches in THIS frame's first-seen order, not
      // the pools' creation order (frozen from the first render).
      __tinyDrawArr.length = 0;
      __tinyDotPools.forEach(function (p) { if (p.n) __tinyDrawArr.push(p); });
      __tinyDrawArr.sort(function (a, b) { return a.seq - b.seq; });
      for (var __di = 0; __di < __tinyDrawArr.length; __di++) __tinyDrawDot(__tinyDrawArr[__di], cw, dot);
    }
    // V193: tiny strokes are THIN (1 device px, like DWG) while the main
    // loop keeps minMarkPx() — the walls stay bold and the micro-detail
    // reads as fine linework, not fat dots. Batched per colour, one
    // stroke each, so a chain of connected tiny segments renders as a
    // continuous line.
    if (__tinySegTotal) {
      __tinyDrawArr.length = 0;
      __tinySegPools.forEach(function (p) { if (p.n) __tinyDrawArr.push(p); });
      __tinyDrawArr.sort(function (a, b) { return a.seq - b.seq; });
      for (var __si = 0; __si < __tinyDrawArr.length; __si++) __tinyDrawSeg(__tinyDrawArr[__si]);
    }
    // V198-GC: size the pools ONCE from this first (warm-up) frame's
    // per-colour totals. The opening view is the overview, which sees
    // every leaf, so its totals bound later views (x3 headroom for the
    // mid-zoom micro-leaves the overview's 0.2px cull drops — B2's peak
    // is 2.31x its overview total). This runs
    // here, between frames — never mid-gesture — and the old buffers are
    // already drawn (n=0), so no copy is needed. A later view that still
    // exceeds a pool flushes instead (safety valve).
    // V198-GC adaptive sizing: a pool that flushed this frame (its tot
    // exceeded its buffer) grows 2x for the next frame. This runs here,
    // after the draw phase and between frames — never mid-gesture — and
    // the old buffer is already drawn (n is reset at the next call), so
    // no copy is needed. One flush frame can reorder dots over segments
    // at crossings; every later frame at that view is flush-free.
    __tinySegPools.forEach(function (p) {
      if (p.tot * 4 > p.buf.length) p.buf = new Float64Array(Math.ceil(p.tot * 2) * 4);
    });
    __tinyDotPools.forEach(function (p) {
      if (p.tot > p.buf.length) p.buf = new Int32Array(Math.ceil(p.tot * 2));
    });
    if (!__tinySized) {
      __tinySized = true;
      __tinySegPools.forEach(function (p) {
        var need = Math.ceil(p.tot * 3);
        if (need > __TINY_SEG_CAP) p.buf = new Float64Array(need * 4);
      });
      __tinyDotPools.forEach(function (p) {
        var needD = Math.ceil(p.tot * 3);
        if (needD > __TINY_DOT_CAP) p.buf = new Int32Array(needD);
      });
    }
  }

  // Frames actually drawn (not queued): the loading overlay waits for
  // this to advance past its captured value, so 100% means a frame
  // really landed — never just "the doc is open".
  var renderSeq = 0;
  function render() {
    var r = canvas.parentElement.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return;
    // Safety net: if a file is loaded but the view was never fitted
    // (fitView bailed while the viewer was not laid out yet), or the
    // view is left with a broken scale (NaN/zero — e.g. from a corrupt
    // entity), the default/broken view shows an empty region for files
    // whose content is far from the origin — a blank screen. Fit now;
    // fitView renders, so return here. (A fit that already ran sets
    // ox/oy/scale, so this only fires for a never-fitted or broken view.)
    var fb2 = state.doc && state.doc.bounds;
    var viewBroken = !isFinite(state.scale) || state.scale <= 0 ||
      (state.scale === 1 && state.ox === 0 && state.oy === 0);
    if (state.doc && fb2 && isFinite(fb2.minX) && isFinite(fb2.maxX) && isFinite(fb2.minY) && isFinite(fb2.maxY) && viewBroken) {
      fitView('open');
      if (isFinite(state.scale) && state.scale > 0) return;
    }
    colorCache = {};
    tinyRgbCache = {};
    renderSeq++;
    ctx.fillStyle = bgColor();
    ctx.fillRect(0, 0, r.width * dpr, r.height * dpr);
    drawGrid();
    if (state.doc) {
      var x0 = s2wx(0), y0 = s2wy(r.height), x1 = s2wx(r.width), y1 = s2wy(0);
      // batched flat path (v1.8.5): one flat leaf list, one stroke per
      // color run — replaces the old per-leaf drawEntity recursion.
      drawFlatLeaves(x0, y0, x1, y1);
      // sub-pixel detail: at overview zoom the plan is millions of tiny
      // entities that the normal path skips — plot them as pixels
      drawTinyPixels(x0, y0, x1, y1);
    }
    drawMeasure();
    drawCableMeasured();
    drawCablePreview();
    drawSearchHighlight();
    drawOverlays();
  }

  function fmtNum(n) {
    return (Math.round(n * 100) / 100).toLocaleString('en-US');
  }
  // Measurement units: the drawing's base unit, converted to meters
  // for display (the user asked for distances in meters).
  var UNIT_TO_M = { m: 1, mm: 0.001, cm: 0.01, ft: 0.3048, in: 0.0254 };
  function toMeters(d) { return d * (UNIT_TO_M[settings.measureUnit] || 1); }
  function fmtDist(d) { return fmtNum(toMeters(d)) + ' ' + t('unit_m'); }
  function fmtSize(bytes) {
    if (bytes >= 1048576) return (Math.round(bytes / 1048576 * 100) / 100) + 'MB';
    if (bytes >= 1024) return Math.round(bytes / 1024) + 'KB';
    return bytes + 'B';
  }
  function fmtDate(t) {
    var d = new Date(t);
    function p(n) { return (n < 10 ? '0' : '') + n; }
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) +
      ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  // ---------- file loading ----------
  // Shared display path for any parsed doc (DXF or DWG).
  function loadDoc(doc, name, opts) {
    opts = opts || {};
    state.doc = doc;
    flatDirty = true; // new document — rebuild the flat leaf list on next render
    state.fileName = name || t('untitled');
    state.fileSize = opts.size || 0;
    // Cache every entity's bounds once (cheap math, one pass) so per-frame
    // culling and the sub-pixel skip are O(1) instead of re-scanning points.
    // For DWG files the boxes already come precomputed from dwg.js (the
    // mapping pass stores g._box), so this loop is cache hits only — the
    // old cold walk over 2.6M leaves is gone. DXF docs and test docs
    // still need it, so the loop stays.
    (doc.entities || []).forEach(function (g) { entityBounds(g); });
    state.hiddenLayers = {};
    // DWG FastView does not draw frozen/off layers (Axes, V-NODE,
    // Defpoints, "power of smart" — ~5,350 entities on the Cabinet
    // file). Start them hidden, like the file says; the user can
    // re-enable any of them from the layers panel.
    (doc.layers || []).forEach(function (layer) {
      if (layer.frozen || layer.off) state.hiddenLayers[layer.name] = true;
    });
    // The road-corridor / fibre layers are NOT hidden any more (v1.7.8):
    // their big loops are caught by the isGiantLoop size filter instead,
    // so the roads, villa clusters and the confined fibre band stay
    // visible at the opening. Only the frozen/off layers (above) and
    // the Boundary outline stay hidden at load; the user can re-enable
    // any layer from the layers panel.
    (doc.layers || []).forEach(function (layer) {
      var short = String(layer.name || '').split('$0$').pop();
      if (short === 'Boundary') state.hiddenLayers[layer.name] = true;
    });
    state.measurePts = [];
    state.measureTotal = 0;
    state.cableMeasured = [];
    // v1.8.9: the new file's own saved report (lengths + types) loads
    // here — the total comes back with it; the highlight refs do not
    // (they belong to the previous document's entities).
    loadCableReport(state.fileName);
    clearCablePreview();
    state.selected = null;
    // fresh markup state for the new file (saved markups load below)
    state.tool = null;
    state.annotateSub = 'text';
    state.annotations = [];
    state.strokes = [];
    state.dimensions = [];
    state.arrows = [];
    state.revclouds = [];
    state.recordings = [];
    state.images = [];
    state.dimPending = null;
    state.currentStroke = null;
    state.pendingArrow = null;
    state.pendingBox = null;
    state.pendingImagePoint = null;
    state.pendingAudioPoint = null;
    state.imageCache = {};
    stopPlayback();
    if (state.recording) stopRecording();
    state.editMoveArmed = false;
    state.editDrag = null;
    state.pendingNote = null;
    state.undoStack = [];
    state.redoStack = [];
    updateUndoButtons();
    hideEditBar();
    closeNoteSheet();
    closeImageViewer();
    document.getElementById('drawPalette').classList.add('hidden');
    document.getElementById('annotateBar').classList.add('hidden');
    updateFileNameEl();
    // The layers panel (280 rows of DOM on the Cabinet file) is built
    // lazily the first time the user opens it, not on the open critical
    // path — the layer state itself (hiddenLayers) is already applied
    // above; only the panel DOM is deferred.
    layersPanelDirty = true;
    searchIndex = null; // built lazily on the first search, not at open time
    closeSearchSheet();
    showScreen('viewer');
    loadMarkups(name);
    requestAnimationFrame(function () {
      var seq0 = renderSeq;
      resize();
      fitView('open');
      finishLoading(seq0, 0);
      if (opts.save !== false) {
        // Save the file to the library after the viewer is interactive,
        // so a big (multi-MB) write does not stall the first view.
        setTimeout(function () { saveToLibrary(name, opts.saveData, opts.size || 0, opts.isDwg); }, 1500);
      }
    });
    showInfo(t('openedOk', { name: state.fileName }));
  }

  function loadDXF(text, name, opts) {
    opts = opts || {};
    showLoading(name, opts.size || text.length);
    setLoadingProgress(15, 'loadStageParse');
    // Let the loading overlay paint before the parse blocks the thread.
    requestAnimationFrame(function () {
      setTimeout(function () {
        try {
          var doc = DXF.parse(text);
          setLoadingProgress(80, 'loadStageView');
          loadDoc(doc, name, { save: opts.save, size: opts.size || text.length, saveData: text, isDwg: false });
        } catch (err) {
          hideLoading();
          showHomeToast(t('notDxf'));
        }
      }, 30);
    });
  }

  function loadDWG(arrayBuffer, name, opts) {
    opts = opts || {};
    showLoading(name, opts.size || arrayBuffer.byteLength);
    // v1.8.11: hash the file, then try the geometry cache — the same
    // bytes (hash + size) open from the saved copy instead of
    // converting again. Any cache failure falls back to converting;
    // the open never fails because of the cache.
    setLoadingProgress(5, 'loadStageHash');
    sha256Hex(arrayBuffer).then(function (hash) {
      if (!hash) { convertDWG(arrayBuffer, name, opts, null); return; }
      setLoadingProgress(10, 'loadStageHash');
      geomCacheGet(hash, arrayBuffer.byteLength).then(function (rec) {
        if (rec) {
          setLoadingProgress(12, 'loadStageCache');
          var doc = null;
          try { doc = DWG.deserializeDoc(rec.data); } catch (e) { doc = null; }
          if (doc) {
            setLoadingProgress(70, 'loadStageCache');
            setLoadingProgress(88, 'loadStageView');
            loadDoc(doc, name, { save: opts.save, size: opts.size || arrayBuffer.byteLength, saveData: arrayBuffer, isDwg: true });
            return;
          }
          // Corrupt cache entry: drop it and convert (never fail the open).
          geomCacheDelete(hash);
        }
        convertDWG(arrayBuffer, name, opts, hash);
      });
    });
  }
  function convertDWG(arrayBuffer, name, opts, hash) {
    setLoadingProgress(10, 'loadStageEngine');
    // Let the loading overlay paint before the heavy parse blocks the thread.
    requestAnimationFrame(function () {
      setTimeout(function () {
        DWG.open(arrayBuffer, dwgProgress).then(function (doc) {
          // Serialize the converted geometry BEFORE the first frame,
          // so the cache always holds the file as converted — never a
          // user-edited copy (edits are session-only, but the save
          // runs 1.5s after open, when an edit could already exist).
          var cacheBuf = null;
          if (hash) {
            try {
              setLoadingProgress(85, 'loadStageCacheSave');
              cacheBuf = DWG.serializeDoc(doc);
            } catch (e) { cacheBuf = null; }
          }
          setLoadingProgress(88, 'loadStageView');
          loadDoc(doc, name, { save: opts.save, size: opts.size || arrayBuffer.byteLength, saveData: arrayBuffer, isDwg: true });
          if (cacheBuf) {
            setTimeout(function () { geomCachePut(hash, arrayBuffer.byteLength, name, cacheBuf); }, 1500);
          }
          if (doc.dwgStats && doc.dwgStats.skipped && Object.keys(doc.dwgStats.skipped).length) {
            showInfo(t('openedPartial', { name: name }));
          }
        }).catch(function (err) {
          hideLoading();
          showHomeToast(t('dwgOpenFail', { err: (err && err.message ? err.message : t('dwgCorrupt')) }));
        });
      }, 30);
    });
  }

  function makeThumbnail() {
    try {
      var small = document.createElement('canvas');
      small.width = 168; small.height = 128;
      var sctx = small.getContext('2d');
      sctx.fillStyle = bgColor();
      sctx.fillRect(0, 0, 168, 128);
      sctx.drawImage(canvas, 0, 0, 168, 128);
      return small.toDataURL('image/jpeg', 0.7);
    } catch (e) { return ''; }
  }

  function openFilePicker() { fileInput.click(); }

  function handlePickedFile(f) {
    if (!f) return;
    // Real read progress: the bar moves 0-10% while the file bytes
    // stream in, then loadDWG/loadDXF take over from 10%.
    showLoading(f.name, f.size);
    var reader = new FileReader();
    reader.onprogress = function (ev) {
      if (ev.lengthComputable && ev.total) setLoadingProgress(ev.loaded / ev.total * 10, 'loadStageRead');
    };
    if (/\.dwg$/i.test(f.name)) {
      reader.onload = function () { loadDWG(reader.result, f.name, { size: f.size }); };
      reader.readAsArrayBuffer(f);
    } else {
      reader.onload = function () { loadDXF(String(reader.result), f.name, { size: f.size }); };
      reader.readAsText(f);
    }
    fileInput.value = '';
  }

  fileInput.addEventListener('change', function () {
    handlePickedFile(fileInput.files && fileInput.files[0]);
  });

  // A DWG/DXF opened with the app from another app (WhatsApp, Files, ...):
  // Android launches us with a VIEW intent; the native IntentFile plugin
  // reads the file's bytes and name, and we open it like a picked file.
  function base64ToBytes(b64) {
    var bin = atob(b64);
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }
  function checkIntentFile() {
    callNativePlugin('IntentFile', 'getIntentFile').then(function (res) {
      if (!res || !res.dataBase64) return;
      var name = res.name || 'file.dwg';
      var bytes = base64ToBytes(res.dataBase64);
      if (/\.dwg$/i.test(name)) {
        loadDWG(bytes.buffer, name, { size: bytes.length });
      } else if (/\.dxf$/i.test(name)) {
        loadDXF(new TextDecoder().decode(bytes), name, { size: bytes.length });
      }
    }).catch(function () { /* no intent file — normal launch */ });
  }

  ['dragenter', 'dragover'].forEach(function (ev) {
    document.addEventListener(ev, function (e) { e.preventDefault(); });
  });
  document.addEventListener('drop', function (e) {
    e.preventDefault();
    handlePickedFile(e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]);
  });

  function loadDemo() {
    fetch('demo.dxf')
      .then(function (res) { return res.text(); })
      .then(function (txt) { loadDXF(txt, t('demoName'), { size: txt.length }); })
      .catch(function () { showHomeToast(t('demoFail')); });
  }

  // ---------- library (IndexedDB) ----------
  var idb = null;
  function openDB() {
    return new Promise(function (resolve) {
      var req = indexedDB.open('scfastview', 4);
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains('files')) db.createObjectStore('files', { keyPath: 'name' });
        // 'wasm' holds the DWG engine (libredwg-web.wasm) once, so a future
        // small APK can load it from here instead of bundling it again.
        if (!db.objectStoreNames.contains('wasm')) db.createObjectStore('wasm', { keyPath: 'name' });
        // 'markups' holds the user's notes, freehand and dimensions per file.
        if (!db.objectStoreNames.contains('markups')) db.createObjectStore('markups', { keyPath: 'name' });
        // v1.8.11 geometry cache: 'geomcache' holds the converted doc
        // (binary, keyed by file hash) and 'geommeta' holds one small
        // record per cached file (sizes + savedAt) so LRU eviction can
        // total the cache without reading the big payloads.
        if (!db.objectStoreNames.contains('geomcache')) db.createObjectStore('geomcache', { keyPath: 'hash' });
        if (!db.objectStoreNames.contains('geommeta')) db.createObjectStore('geommeta', { keyPath: 'hash' });
      };
      req.onsuccess = function () { idb = req.result; resolve(true); };
      req.onerror = function () { resolve(false); };
    });
  }
  // ---------- geometry cache (v1.8.11) ----------
  // First open of a DWG converts it (~33s on the 29MB Cabinet file,
  // 21.5s of it the LibreDWG convertEx floor — that cannot be removed).
  // The converted geometry is then saved here, keyed by the file's
  // content hash + size, so later opens load from the saved copy in
  // seconds. A changed file (hash mismatch) reconverts — stale
  // geometry is never served. The cache holds geometry ONLY: the
  // measurement report stays in localStorage, untouched.
  // Every function resolves, never rejects: a cache failure must never
  // break opening — the caller falls back to converting.
  var GEOM_CACHE_MAX_BYTES = 500 * 1024 * 1024;
  function sha256Hex(buf) {
    try {
      if (typeof crypto === 'undefined' || !crypto.subtle || !crypto.subtle.digest) return Promise.resolve(null);
      return crypto.subtle.digest('SHA-256', buf).then(function (d) {
        var b = new Uint8Array(d);
        var s = '';
        for (var i = 0; i < b.length; i++) s += (b[i] < 16 ? '0' : '') + b[i].toString(16);
        return s;
      }).catch(function () { return null; });
    } catch (e) { return Promise.resolve(null); }
  }
  // The test harness's in-memory IndexedDB keys records by rec.name,
  // real IndexedDB by the keyPath ('hash') — the record carries both
  // so the same code works in both.
  function geomCacheGet(hash, size) {
    return new Promise(function (resolve) {
      if (!idb || !hash) { resolve(null); return; }
      try {
        var req = idb.transaction('geomcache', 'readonly').objectStore('geomcache').get(hash);
        req.onsuccess = function () {
          var rec = req.result;
          if (!rec || rec.format !== DWG.CACHE_FORMAT || rec.size !== size || !rec.data) resolve(null);
          else resolve(rec);
        };
        req.onerror = function () { resolve(null); };
      } catch (e) { resolve(null); }
    });
  }
  function geomCacheDelete(hash) {
    if (!idb || !hash) return;
    try { idb.transaction('geomcache', 'readwrite').objectStore('geomcache').delete(hash); } catch (e) { /* ignore */ }
    try { idb.transaction('geommeta', 'readwrite').objectStore('geommeta').delete(hash); } catch (e) { /* ignore */ }
  }
  function geomCacheEnforceCap() {
    if (!idb) return Promise.resolve(0);
    return new Promise(function (resolve) {
      try {
        var req = idb.transaction('geommeta', 'readonly').objectStore('geommeta').getAll();
        req.onsuccess = function () {
          var metas = (req.result || []).slice().sort(function (a, b) { return (a.savedAt || 0) - (b.savedAt || 0); });
          var total = 0;
          metas.forEach(function (m) { total += m.cacheBytes || 0; });
          var i = 0;
          while (total > GEOM_CACHE_MAX_BYTES && i < metas.length) {
            total -= metas[i].cacheBytes || 0;
            geomCacheDelete(metas[i].hash);
            i++;
          }
          resolve(total);
        };
        req.onerror = function () { resolve(0); };
      } catch (e) { resolve(0); }
    });
  }
  function geomCachePut(hash, size, fileName, dataBuf) {
    if (!idb || !hash || !dataBuf) return Promise.resolve(false);
    return new Promise(function (resolve) {
      try {
        var now = Date.now();
        var rec = { hash: hash, name: hash, fileName: fileName, size: size, cacheBytes: dataBuf.byteLength, savedAt: now, format: DWG.CACHE_FORMAT, data: dataBuf };
        var meta = { hash: hash, name: hash, fileName: fileName, size: size, cacheBytes: dataBuf.byteLength, savedAt: now };
        var tx = idb.transaction(['geomcache', 'geommeta'], 'readwrite');
        tx.objectStore('geomcache').put(rec);
        // Resolve off the meta put's own success (not tx.oncomplete —
        // the in-memory test IndexedDB never fires it); eviction runs
        // after and never blocks the resolve.
        var putReq = tx.objectStore('geommeta').put(meta);
        putReq.onsuccess = function () { geomCacheEnforceCap().then(function () { resolve(true); }); };
        putReq.onerror = function () { resolve(false); };
      } catch (e) { resolve(false); }
    });
  }
  function geomCacheSize() {
    if (!idb) return Promise.resolve(0);
    return new Promise(function (resolve) {
      try {
        var req = idb.transaction('geommeta', 'readonly').objectStore('geommeta').getAll();
        req.onsuccess = function () {
          var total = 0;
          (req.result || []).forEach(function (m) { total += m.cacheBytes || 0; });
          resolve(total);
        };
        req.onerror = function () { resolve(0); };
      } catch (e) { resolve(0); }
    });
  }
  function geomCacheClear() {
    if (!idb) return Promise.resolve(0);
    return geomCacheSize().then(function (freed) {
      try { idb.transaction('geomcache', 'readwrite').objectStore('geomcache').clear(); } catch (e) { /* ignore */ }
      try { idb.transaction('geommeta', 'readwrite').objectStore('geommeta').clear(); } catch (e) { /* ignore */ }
      return freed;
    });
  }
  function refreshCacheSizeLabel() {
    var el = document.getElementById('cacheSizeLabel');
    if (!el) return;
    geomCacheSize().then(function (n) {
      el.textContent = t('cacheSub') + ' — ' + t('cacheSizeText', { size: n ? fmtSize(n) : t('cacheEmpty') });
    });
  }
  // Save the current file's markups (notes, strokes, dimensions, arrows,
  // clouds, voice notes, photos) so they are still there when the file is
  // opened again. Move/delete edits are session-only: they live on the
  // parsed entities, which are rebuilt on load.
  function saveMarkups() {
    if (!idb || !state.fileName || !state.doc) return;
    try {
      var tx = idb.transaction('markups', 'readwrite');
      tx.objectStore('markups').put({
        name: state.fileName,
        annotations: state.annotations,
        strokes: state.strokes,
        dimensions: state.dimensions,
        arrows: state.arrows,
        revclouds: state.revclouds,
        recordings: state.recordings,
        images: state.images
      });
    } catch (e) { /* ignore */ }
  }
  function loadMarkups(name) {
    if (!idb || !name) return;
    try {
      var tx = idb.transaction('markups', 'readonly');
      var req = tx.objectStore('markups').get(name);
      req.onsuccess = function () {
        var rec = req.result;
        if (rec) {
          state.annotations = rec.annotations || [];
          state.strokes = rec.strokes || [];
          state.dimensions = rec.dimensions || [];
          state.arrows = rec.arrows || [];
          state.revclouds = rec.revclouds || [];
          state.recordings = rec.recordings || [];
          state.images = rec.images || [];
          render();
        }
      };
    } catch (e) { /* ignore */ }
  }
  // data: DXF text (string) or DWG raw bytes (ArrayBuffer). isDwg flags which.
  function saveToLibrary(name, data, size, isDwg) {
    if (!idb || !name) return;
    try {
      var tx = idb.transaction('files', 'readwrite');
      var store = tx.objectStore('files');
      var getReq = store.get(name);
      getReq.onsuccess = function () {
        var prev = getReq.result || {};
        var rec = {
          name: name, size: size || 0,
          time: Date.now(), thumb: makeThumbnail(),
          favorite: !!prev.favorite, isDemo: name.indexOf('تجريبية') !== -1 || name.indexOf('Demo') === 0 || name.indexOf('Démonstration') === 0,
          isDwg: !!isDwg
        };
        if (isDwg) rec.data = data; else rec.text = data;
        store.put(rec);
        loadLibrary();
      };
    } catch (e) { /* ignore */ }
  }
  function loadLibrary() {
    if (!idb) return;
    try {
      var tx = idb.transaction('files', 'readonly');
      var req = tx.objectStore('files').getAll();
      req.onsuccess = function () {
        state.library = req.result || [];
        renderLibrary();
      };
    } catch (e) { /* ignore */ }
  }
  // Save the bundled DWG engine (libredwg-web.wasm, ~8 MB) into the app's
  // storage once, in the background, from the local APK assets (no network).
  // The next version's APK will not bundle the engine, so its update
  // download becomes small (~1.5 MB) and the engine loads from here.
  function cacheWasmEngine() {
    if (!idb) return;
    try {
      var tx = idb.transaction('wasm', 'readonly');
      var get = tx.objectStore('wasm').get('libredwg-web.wasm');
      get.onsuccess = function () {
        if (get.result) return; // already cached
        fetch('libredwg/libredwg-web.wasm').then(function (res) {
          if (!res.ok) return null;
          return res.arrayBuffer();
        }).then(function (buf) {
          if (!buf) return;
          try {
            var tx2 = idb.transaction('wasm', 'readwrite');
            tx2.objectStore('wasm').put({ name: 'libredwg-web.wasm', data: buf, size: buf.byteLength, savedAt: Date.now() });
          } catch (e) { /* ignore */ }
        }).catch(function () { /* ignore — DWG still opens from the bundled engine */ });
      };
    } catch (e) { /* ignore */ }
  }
  function toggleFavorite(name) {
    if (!idb) return;
    try {
      var tx = idb.transaction('files', 'readwrite');
      var store = tx.objectStore('files');
      var req = store.get(name);
      req.onsuccess = function () {
        var rec = req.result;
        if (!rec) return;
        rec.favorite = !rec.favorite;
        store.put(rec);
        loadLibrary();
      };
    } catch (e) { /* ignore */ }
  }

  function renderLibrary() {
    var rows = state.library.slice();
    if (state.tab === 'favorites') rows = rows.filter(function (r) { return r.favorite; });
    else if (state.tab === 'drawings') rows.sort(function (a, b) { return a.name.localeCompare(b.name); });
    else rows.sort(function (a, b) { return b.time - a.time; });
    // بحث داخل التطبيق + فلتر نوع الملف
    var hasFilter = state.search !== '' || state.typeFilter !== 'all';
    if (state.typeFilter === 'dwg') rows = rows.filter(function (r) { return r.isDwg; });
    else if (state.typeFilter === 'dxf') rows = rows.filter(function (r) { return !r.isDwg; });
    if (state.search !== '') {
      var q = state.search;
      rows = rows.filter(function (r) { return String(r.name).toLowerCase().indexOf(q) !== -1; });
    }
    fileListEl.innerHTML = '';
    homeEmptyEl.classList.toggle('hidden', rows.length > 0 || state.tab === 'favorites' || hasFilter);
    if (state.tab === 'favorites' && !rows.length) {
      var emptyFav = document.createElement('div');
      emptyFav.className = 'empty-card';
      emptyFav.innerHTML = '<p class="empty-sub">' + escapeHtml(t('noFavorites')) + '</p>';
      fileListEl.appendChild(emptyFav);
      return;
    }
    if (!rows.length && hasFilter) {
      var emptySearch = document.createElement('div');
      emptySearch.className = 'search-empty';
      emptySearch.innerHTML = t('noResultsFor', { q: escapeHtml(state.search || '') });
      fileListEl.appendChild(emptySearch);
      return;
    }
    rows.forEach(function (rec) {
      var card = document.createElement('button');
      card.className = 'file-card';
      var thumb = rec.thumb
        ? '<img class="file-thumb" src="' + rec.thumb + '" alt="">'
        : '<span class="file-thumb-placeholder">📐</span>';
      var typeBadge = rec.isDwg
        ? '<span class="file-type dwg">DWG</span>'
        : '<span class="file-type dxf">DXF</span>';
      card.innerHTML = thumb +
        '<span class="file-meta"><span class="file-name">' + escapeHtml(rec.name) + '</span>' +
        '<span class="file-sub">' + fmtDate(rec.time) + ' &nbsp;' + fmtSize(rec.size) + '</span>' + typeBadge + '</span>' +
        '<span class="file-star' + (rec.favorite ? ' on' : '') + '" data-star="1">' + (rec.favorite ? '★' : '☆') + '</span>';
      card.addEventListener('click', function (ev) {
        if (ev.target.getAttribute('data-star')) {
          ev.stopPropagation();
          toggleFavorite(rec.name);
          return;
        }
        if (rec.isDwg) {
          if (!rec.data) { showHomeToast(t('notStored')); return; }
          loadDWG(rec.data, rec.name, { save: false });
          return;
        }
        if (!rec.text) { showHomeToast(t('notStored')); return; }
        loadDXF(rec.text, rec.name, { save: false });
      });
      fileListEl.appendChild(card);
    });
  }

  document.querySelectorAll('.tab').forEach(function (t) {
    t.addEventListener('click', function () {
      state.tab = t.getAttribute('data-tab');
      document.querySelectorAll('.tab').forEach(function (x) {
        x.classList.toggle('active', x === t);
      });
      renderLibrary();
    });
  });

  // ---------- بحث داخل التطبيق + فلتر النوع ----------
  var searchInputEl = document.getElementById('searchInput');
  var clearSearchEl = document.getElementById('btnClearSearch');
  if (searchInputEl) {
    searchInputEl.addEventListener('input', function () {
      state.search = searchInputEl.value.trim().toLowerCase();
      clearSearchEl.classList.toggle('hidden', !searchInputEl.value);
      renderLibrary();
    });
  }
  if (clearSearchEl) {
    clearSearchEl.addEventListener('click', function () {
      searchInputEl.value = '';
      state.search = '';
      clearSearchEl.classList.add('hidden');
      renderLibrary();
      searchInputEl.focus();
    });
  }
  document.querySelectorAll('#typeChips .chip').forEach(function (c) {
    c.addEventListener('click', function () {
      state.typeFilter = c.getAttribute('data-type');
      document.querySelectorAll('#typeChips .chip').forEach(function (x) {
        x.classList.toggle('active', x === c);
      });
      renderLibrary();
    });
  });

  // ---------- layers panel ----------
  // Layer names from PDF-converted files are Chinese (the converter names
  // them PDF_文字 / PDF_几何图形 / PDF_实体填充). Show them in the current
  // language instead — the internal name stays untouched, so toggling and
  // search keep working exactly as before.
  var LAYER_CN_WORDS = [
    ['PDF_几何图形', 'layerPdfGeom'],
    ['PDF_文字', 'layerPdfText'],
    ['PDF_实体填充', 'layerPdfFill'],
    ['几何图形', 'layerGeom'],
    ['文字', 'layerText'],
    ['实体填充', 'layerFill']
  ];
  function displayLayerName(name) {
    var out = String(name || '');
    LAYER_CN_WORDS.forEach(function (pair) {
      out = out.split(pair[0]).join(t(pair[1]));
    });
    return out;
  }

  // The layers panel DOM is built lazily (v1.8.3): loadDoc only marks
  // it dirty; the rows are built the first time the user opens the
  // panel, so 280 rows of DOM stay off the open critical path.
  var layersPanelDirty = false;
  function buildLayersPanel() {
    layersPanelDirty = false;
    layersList.innerHTML = '';
    if (!state.doc) return;
    state.doc.layers.forEach(function (layer) {
      var row = document.createElement('label');
      row.className = 'layer-row';
      var dot = DXF.aciColor(layer.color, isDarkBg()) || fgColor();
      row.innerHTML =
        '<span class="layer-dot" style="background:' + dot + '"></span>' +
        '<span class="layer-name">' + escapeHtml(displayLayerName(layer.name)) + '</span>' +
        '<input type="checkbox" ' + (state.hiddenLayers[layer.name] ? '' : 'checked') + '>';
      row.querySelector('input').addEventListener('change', function (ev) {
        state.hiddenLayers[layer.name] = !ev.target.checked;
        render();
      });
      layersList.appendChild(row);
    });
  }

  // ---------- معلومات الملف (تشخيص: دوس على اسم الملف فوق) ----------
  // Shows what the parser actually found in the open file — mapped
  // entities, skipped types with counts, drawing bounds, saved view, and
  // which fit was used. This is how a "the drawing looks incomplete"
  // report is diagnosed in the field: the numbers say whether content was
  // skipped (e.g. fills), or the fit zoomed to the wrong region.
  var infoSheetEl = document.getElementById('infoSheet');
  var infoListEl = document.getElementById('infoList');
  function infoRow(k, v) {
    return '<div class="info-row"><span class="info-k">' + escapeHtml(k) + '</span>' +
      '<span class="info-v">' + escapeHtml(String(v)) + '</span></div>';
  }
  function buildInfoSheet() {
    if (!infoListEl || !state.doc) return;
    var doc = state.doc;
    var html = '';
    html += infoRow(t('infoFile'), state.fileName || '');
    html += infoRow(t('infoSize'), state.fileSize ? fmtSize(state.fileSize) : '—');
    html += infoRow(t('infoShown'), (doc.entities || []).length);
    if (doc.dwgStats) {
      html += infoRow(t('infoTotal'), doc.dwgStats.total);
      var sk = doc.dwgStats.skipped || {};
      var keys = Object.keys(sk).sort(function (a, b) { return sk[b] - sk[a]; });
      if (keys.length) {
        html += infoRow(t('infoSkipped'), keys.slice(0, 8).map(function (k) {
          return k + ': ' + sk[k];
        }).join(t('listSep')));
      } else {
        html += infoRow(t('infoSkipped'), t('infoSkippedNone'));
      }
    }
    var b = doc.bounds;
    if (b && isFinite(b.minX)) {
      html += infoRow(t('infoDims'), fmtNum(b.maxX - b.minX) + ' × ' + fmtNum(b.maxY - b.minY));
    }
    html += infoRow(t('infoSavedView'), doc.savedView ? t('infoSavedViewYes', { h: fmtNum(doc.savedView.height) }) : t('infoSavedViewNo'));
    html += infoRow(t('infoFit'), state.fitKind === 'site' ? t('fitSite') : state.fitKind === 'full' ? t('fitFull') : t('fitPct'));
    if (state.fitBox && isFinite(state.fitBox.minX)) {
      html += infoRow(t('infoFitBox'), fmtNum(state.fitBox.maxX - state.fitBox.minX) + ' × ' + fmtNum(state.fitBox.maxY - state.fitBox.minY));
    }
    if (state.fitOutside != null) {
      html += infoRow(t('infoOutside'), state.fitOutside);
    }
    // live view scale — the number that decides whether anything is
    // visible at all (a NaN or 0 scale blanks the screen even though
    // the file loads fine). Shown raw on purpose: if the fit is broken,
    // this row says so.
    html += infoRow(t('infoScale'), isFinite(state.scale) ? state.scale.toExponential(2) : String(state.scale));
    html += infoRow(t('infoLayers'), (doc.layers || []).length);
    infoListEl.innerHTML = html;
  }
  function showFileInfo() {
    if (!state.doc) return;
    closeSearchSheet();
    layersSheet.classList.remove('open');
    buildInfoSheet();
    infoSheetEl.classList.add('open');
  }
  function closeInfoSheet() {
    if (infoSheetEl) infoSheetEl.classList.remove('open');
  }

  // ---------- measurement report sheet (v1.8.9) ----------
  // The cable-measure taps, in tap order: length + type from the
  // cable's colour, with the running total at the bottom. Share sends
  // the plain-text report through the Android share sheet (WhatsApp,
  // …) — no fixed number, the user picks the recipient. Copy to
  // clipboard is the fallback when the share sheet is unavailable.
  var reportSheetEl = document.getElementById('reportSheet');
  var reportListEl = document.getElementById('reportList');
  var reportTotalEl = document.getElementById('reportTotal');
  function buildReportSheet() {
    if (!reportListEl || !reportTotalEl) return;
    var html = '';
    if (!state.cableReport.length) {
      html += '<div class="info-row"><span class="info-k">' + escapeHtml(t('reportEmpty')) + '</span></div>';
    } else {
      state.cableReport.forEach(function (e, i) {
        var type = cableTypeLabel(e.aci);
        var label = (i + 1) + '.' + (type ? ' ' + type : '');
        html += '<div class="info-row"><span class="info-k">' + escapeHtml(label) + '</span>' +
          '<span class="info-v">' + escapeHtml(fmtDist(e.len)) + '</span></div>';
      });
    }
    reportListEl.innerHTML = html;
    reportTotalEl.innerHTML = '<div class="info-row"><span class="info-k">' + escapeHtml(t('reportTotal')) + '</span>' +
      '<span class="info-v">' + escapeHtml(fmtDist(state.cableTotal)) + '</span></div>';
  }
  function openReportSheet() {
    if (!state.doc) { showInfo(t('openFirstCable')); return; }
    closeSearchSheet();
    layersSheet.classList.remove('open');
    buildReportSheet();
    if (reportSheetEl) reportSheetEl.classList.add('open');
  }
  function closeReportSheet() {
    if (reportSheetEl) reportSheetEl.classList.remove('open');
  }
  function buildReportText() {
    var lines = [];
    lines.push(t('reportShareTitle', { file: state.fileName || '' }));
    lines.push(new Date().toLocaleDateString());
    state.cableReport.forEach(function (e, i) {
      var type = cableTypeLabel(e.aci);
      lines.push((i + 1) + '. ' + (type ? type + ' — ' : '') + fmtDist(e.len));
    });
    lines.push(t('reportShareTotal', { d: fmtDist(state.cableTotal) }));
    return lines.join('\n');
  }
  function shareCableReport() {
    if (!state.cableReport.length) { showInfo(t('reportEmpty')); return; }
    var text = buildReportText();
    var nav = (typeof navigator !== 'undefined') ? navigator : null;
    if (nav && typeof nav.share === 'function') {
      try {
        var p = nav.share({ text: text });
        if (p && typeof p.catch === 'function') p.catch(function () { /* user cancelled */ });
        return;
      } catch (e) { /* fall through to clipboard */ }
    }
    if (nav && nav.clipboard && typeof nav.clipboard.writeText === 'function') {
      nav.clipboard.writeText(text).then(function () { showInfo(t('reportCopied')); }, function () { showInfo(text); });
      return;
    }
    showInfo(text);
  }

  // ---------- بحث داخل الرسمة (نصوص + طبقات) ----------
  var searchIndex = null; // { texts: [{str,x,y,layer}], layers: [{name,count,box}] }
  var searchSheetEl = document.getElementById('searchSheet');
  var searchInputViewerEl = document.getElementById('searchInputViewer');
  var searchResultsEl = document.getElementById('searchResults');
  var searchCountEl = document.getElementById('searchCount');

  function collectTexts(list, out) {
    list.forEach(function (g) {
      if (!g) return;
      if (g.type === 'group') { collectTexts(g.items || [], out); return; }
      if (g.type === 'text' && g.str && String(g.str).trim() !== '') {
        out.push({ str: String(g.str), x: g.x, y: g.y, layer: g.layer || '' });
      }
    });
  }
  // Entity bounds, cached on the entity (g._box). A polyline with thousands
  // of points used to be re-scanned on EVERY frame (culling, search, fit),
  // which is what froze the viewer on huge files. The cache is filled once
  // at open time; moving an entity (edit) clears it.
  function entityBounds(g) {
    if (!g) return null;
    if (g._box) return g._box;
    var b = null;
    if (g.type === 'line') b = { minX: Math.min(g.x1, g.x2), maxX: Math.max(g.x1, g.x2), minY: Math.min(g.y1, g.y2), maxY: Math.max(g.y1, g.y2) };
    else if (g.type === 'polyline') {
      (g.points || []).forEach(function (p) {
        if (!b) b = { minX: p[0], maxX: p[0], minY: p[1], maxY: p[1] };
        b.minX = Math.min(b.minX, p[0]); b.maxX = Math.max(b.maxX, p[0]);
        b.minY = Math.min(b.minY, p[1]); b.maxY = Math.max(b.maxY, p[1]);
      });
      // a fill leaf's holes can extend past its outer loop (separate
      // islands) — they belong to the bounds too, or the leaf is culled
      // wrong and its islands never draw.
      (g.holes || []).forEach(function (h) {
        h.forEach(function (p) {
          if (!b) b = { minX: p[0], maxX: p[0], minY: p[1], maxY: p[1] };
          b.minX = Math.min(b.minX, p[0]); b.maxX = Math.max(b.maxX, p[0]);
          b.minY = Math.min(b.minY, p[1]); b.maxY = Math.max(b.maxY, p[1]);
        });
      });
    }
    else if (g.type === 'circle') b = { minX: g.cx - g.r, maxX: g.cx + g.r, minY: g.cy - g.r, maxY: g.cy + g.r };
    else if (g.type === 'text' || g.type === 'point') b = { minX: g.x, maxX: g.x, minY: g.y, maxY: g.y };
    else if (g.type === 'group') {
      (g.items || []).forEach(function (it) {
        var ib = entityBounds(it);
        if (ib) b = b ? unionBox(b, ib) : ib;
      });
    }
    if (b) g._box = b;
    return b;
  }
  function unionBox(a, b) {
    return { minX: Math.min(a.minX, b.minX), maxX: Math.max(a.maxX, b.maxX), minY: Math.min(a.minY, b.minY), maxY: Math.max(a.maxY, b.maxY) };
  }
  // Build the search index on first use (not at open time): on a huge file
  // it is a full pass over every entity, and most opens never search.
  function ensureSearchIndex() {
    if (!searchIndex && state.doc) buildSearchIndex();
  }
  function buildSearchIndex() {
    searchIndex = null;
    if (!state.doc) return;
    var texts = [];
    collectTexts(state.doc.entities || [], texts);
    var layers = {};
    (state.doc.entities || []).forEach(function (g) {
      var name = g.layer || '0';
      if (!layers[name]) layers[name] = { name: name, count: 0, box: null };
      layers[name].count++;
      var b = entityBounds(g);
      if (b) layers[name].box = layers[name].box ? unionBox(layers[name].box, b) : b;
    });
    var layerList = Object.keys(layers).map(function (k) { return layers[k]; });
    layerList.sort(function (a, b) { return b.count - a.count; });
    searchIndex = { texts: texts, layers: layerList };
  }
  function closeSearchSheet() {
    searchSheetEl.classList.remove('open');
    document.getElementById('btnSearch').classList.remove('active');
  }
  function openSearchSheet() {
    if (!state.doc) { showInfo(t('searchOpenFirst')); return; }
    layersSheet.classList.remove('open');
    searchSheetEl.classList.add('open');
    document.getElementById('btnSearch').classList.add('active');
    runSearch(searchInputViewerEl.value);
    setTimeout(function () { searchInputViewerEl.focus(); }, 250);
  }
  function runSearch(q) {
    q = (q || '').trim().toLowerCase();
    searchResultsEl.innerHTML = '';
    document.getElementById('btnClearSearchViewer').classList.toggle('hidden', !searchInputViewerEl.value);
    ensureSearchIndex();
    if (!searchIndex) { searchCountEl.textContent = t('searchNoDrawing'); return; }
    if (!q) {
      searchCountEl.textContent = t('searchTextsCount', { n: searchIndex.texts.length });
      return;
    }
    var textHits = [];
    for (var i = 0; i < searchIndex.texts.length && textHits.length < 50; i++) {
      if (searchIndex.texts[i].str.toLowerCase().indexOf(q) !== -1) textHits.push(searchIndex.texts[i]);
    }
    var layerHits = [];
    for (var j = 0; j < searchIndex.layers.length && layerHits.length < 10; j++) {
      var L = searchIndex.layers[j];
      // match the original name AND the Arabic display name
      if (L.box && (L.name.toLowerCase().indexOf(q) !== -1 ||
          displayLayerName(L.name).toLowerCase().indexOf(q) !== -1)) layerHits.push(L);
    }
    var total = textHits.length + layerHits.length;
    searchCountEl.textContent = total ? t('searchFound', { n: total }) : t('searchNoMatch');
    if (!total) {
      var hint = document.createElement('div');
      hint.className = 'search-hint';
      hint.textContent = t('searchHint');
      searchResultsEl.appendChild(hint);
      return;
    }
    textHits.forEach(function (t) {
      var row = document.createElement('button');
      row.className = 'search-result';
      row.innerHTML = '<span class="res-ico">🔤</span><span class="res-text">' + escapeHtml(t.str) + '</span><span class="res-sub">' + escapeHtml(displayLayerName(t.layer)) + '</span>';
      row.addEventListener('click', function () { jumpToPoint(t.x, t.y, t.str); });
      searchResultsEl.appendChild(row);
    });
    layerHits.forEach(function (L) {
      var row = document.createElement('button');
      row.className = 'search-result';
      row.innerHTML = '<span class="res-ico">🧱</span><span class="res-text">' + escapeHtml(displayLayerName(L.name)) + '</span><span class="res-sub">' + escapeHtml(t('layerWord', { n: L.count })) + '</span>';
      row.addEventListener('click', function () { fitToBox(L.box); });
      searchResultsEl.appendChild(row);
    });
  }
  function jumpToPoint(x, y, label) {
    var r = canvas.parentElement.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return;
    var targetScale = Math.max(state.scale, r.width / 60);
    state.scale = targetScale;
    state.ox = r.width / 2 - x * state.scale;
    state.oy = r.height / 2 + y * state.scale;
    state.searchHighlight = { x: x, y: y, until: Date.now() + 3500 };
    closeSearchSheet();
    render();
    setTimeout(render, 3600);
    if (label) showHomeToast('📍 ' + label);
  }
  function fitToBox(b) {
    var r = canvas.parentElement.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return;
    var bw = Math.max(b.maxX - b.minX, 0.001);
    var bh = Math.max(b.maxY - b.minY, 0.001);
    state.scale = Math.min(r.width / bw, r.height / bh) * 0.92;
    var cx = (b.minX + b.maxX) / 2, cy = (b.minY + b.maxY) / 2;
    state.ox = r.width / 2 - cx * state.scale;
    state.oy = r.height / 2 + cy * state.scale;
    closeSearchSheet();
    render();
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  // ---------- cable measure (v1.8.6) ----------
  // Tap ONE cable (line / polyline) and get its TRUE length along its
  // path, in meters — not a straight line between two points. Arcs
  // arrive as polylines (dwg.js maps ARC -> arcPointsRad), so the
  // polyline sum IS the arc length (chord error < 0.02%). Circles are
  // never cables (manholes, roundabouts) — they return null and are
  // never picked. No route tracing: the file has no traceable fibre
  // route (proven V182/V183/V184), so this measures one entity only.
  function cableLength(g) {
    if (!g) return null;
    if (g.type === 'line') return Math.hypot(g.x2 - g.x1, g.y2 - g.y1);
    if (g.type === 'polyline') {
      var L = 0;
      var pts = g.points || [];
      for (var k = 0; k < pts.length - 1; k++) {
        L += Math.hypot(pts[k + 1][0] - pts[k][0], pts[k + 1][1] - pts[k][1]);
      }
      return L;
    }
    return null;
  }
  // v1.8.7: the running-total line names the type of the LAST tapped
  // cable when it is fibre (red) — the label follows the tap, it does
  // not claim the whole total is fibre when mixed cables were tapped.
  function cableTotalLabel() {
    var vars = { d: fmtDist(state.cableTotal), n: state.cableReport.length };
    if (state.cableLastAci === FIBER_ACI) return t('cableTotalFiber', vars);
    return t('cableTotal', vars);
  }

  // ---------- measurement report (v1.8.9) ----------
  // Every cable the cable-measure tool counts is appended to the report
  // (length + type from its colour) and the list is saved per file in
  // localStorage, so it survives closing the app. The point-to-point
  // measure tool never touches it — cable tool only. Clear (the toolbar
  // 🗑️ and the report sheet's مسح) empties the list AND the total:
  // they are the same data. Switching tools clears only the indigo
  // highlight refs (session-only), never the report.
  function cableReportKey(name) { return 'scfv-cable-report:' + (name || ''); }
  function cableReportTotal() {
    var s = 0;
    state.cableReport.forEach(function (e) { s += e.len; });
    return s;
  }
  function saveCableReport() {
    if (!state.fileName) return;
    try { localStorage.setItem(cableReportKey(state.fileName), JSON.stringify(state.cableReport)); } catch (e) { /* ignore */ }
  }
  function loadCableReport(name) {
    state.cableReport = [];
    if (name) {
      try {
        var arr = JSON.parse(localStorage.getItem(cableReportKey(name)) || 'null');
        if (Array.isArray(arr)) {
          state.cableReport = arr.filter(function (e) { return e && typeof e.len === 'number' && e.len > 0; })
            .map(function (e) { return { len: e.len, aci: (typeof e.aci === 'number' ? e.aci : 256) }; });
        }
      } catch (e) { state.cableReport = []; }
    }
    state.cableTotal = cableReportTotal();
    state.cableLastAci = state.cableReport.length ? state.cableReport[state.cableReport.length - 1].aci : null;
  }
  function clearCableReport() {
    state.cableReport = [];
    state.cableMeasured = [];
    state.cableTotal = 0;
    state.cableLastAci = null;
    clearCablePreview();
    saveCableReport();
  }
  // Type name for one report entry, from its colour: red is fibre,
  // blue (ACI 5) is UTP, anything else has no type — just the length.
  // Never guessed from the route.
  function cableTypeLabel(aci) {
    if (aci === FIBER_ACI) return t('reportFiber');
    if (aci === UTP_ACI) return t('reportUtp');
    return '';
  }

  function entityLength(g) {
    if (g.type === 'line') return Math.hypot(g.x2 - g.x1, g.y2 - g.y1);
    if (g.type === 'polyline') {
      var L = 0;
      for (var k = 0; k < g.points.length - 1; k++) {
        L += Math.hypot(g.points[k + 1][0] - g.points[k][0], g.points[k + 1][1] - g.points[k][1]);
      }
      return L;
    }
    if (g.type === 'circle') return 2 * Math.PI * g.r;
    return null;
  }

  function distToEntity(g, wx, wy) {
    if (!g || g._deleted) return Infinity;
    function seg(px, py, x1, y1, x2, y2) {
      var dx = x2 - x1, dy = y2 - y1;
      var len2 = dx * dx + dy * dy;
      var t = len2 ? ((px - x1) * dx + (py - y1) * dy) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
    }
    if (g.type === 'line') return seg(wx, wy, g.x1, g.y1, g.x2, g.y2);
    if (g.type === 'polyline') {
      var best = Infinity;
      for (var k = 0; k < g.points.length - 1; k++) {
        best = Math.min(best, seg(wx, wy, g.points[k][0], g.points[k][1], g.points[k + 1][0], g.points[k + 1][1]));
      }
      return best;
    }
    if (g.type === 'circle') return Math.abs(Math.hypot(wx - g.cx, wy - g.cy) - g.r);
    if (g.type === 'text' || g.type === 'point') return Math.hypot(wx - g.x, wy - g.y);
    if (g.type === 'group') {
      var m = Infinity;
      g.items.forEach(function (it) { m = Math.min(m, distToEntity(it, wx, wy)); });
      return m;
    }
    return Infinity;
  }

  function describeEntity(g) {
    var label = { line: t('entLine'), polyline: t('entPolyline'), circle: t('entCircle'), text: t('entText'), point: t('entPoint'), group: t('entGroup') }[g.type] || g.type;
    var s = label + t('entLayer', { layer: g.layer });
    var L = entityLength(g);
    if (L !== null) s += t('entLength', { v: fmtNum(L) });
    if (g.type === 'circle') s += t('entRadius', { v: fmtNum(g.r) });
    if (g.type === 'text') s += ' — "' + g.str + '"';
    return s;
  }

  function handleTap(wx, wy) {
    if (!state.doc) return;
    // --- cable measure: tap one cable, add its true path length ---
    if (state.tool === 'cablemeasure') {
      // v1.8.8: confirm the cable the press-preview showed — the one
      // the user SAW highlighted — not a fresh snap at the release
      // point (the finger may have drifted a few px). Without a
      // preview (direct handleTap call, no pointerdown) fall back to
      // the snap, exactly as before.
      var hit = null;
      if (state.cablePreview && state.cablePreview.g && !state.cablePreview.g._deleted) hit = state.cablePreview.g;
      else hit = nearestCable(wx, wy);
      // the preview is consumed by the tap either way — a second tap
      // must compute a fresh preview, never re-count the old one
      clearCablePreview();
      if (!hit) {
        // empty tap: add nothing, never pick a wrong entity
        measureLabel.textContent = t('tapCable');
        render();
        return;
      }
      var clen = cableLength(hit);
      if (clen === null || !(clen > 0)) {
        measureLabel.textContent = t('tapCable');
        render();
        return;
      }
      state.cableMeasured.push(hit);
      state.cableTotal += clen;
      state.cableLastAci = effectiveAci(hit);
      // v1.8.9: the same tap feeds the durable report (and its total)
      state.cableReport.push({ len: clen, aci: state.cableLastAci });
      saveCableReport();
      measureLabel.textContent = cableTotalLabel();
      render();
      return;
    }
    // --- measure: tap points, chain the total distance ---
    if (state.tool === 'measure') {
      state.measurePts.push([wx, wy]);
      if (state.measurePts.length >= 2) {
        var a = state.measurePts[state.measurePts.length - 2];
        var b = state.measurePts[state.measurePts.length - 1];
        state.measureTotal += Math.hypot(b[0] - a[0], b[1] - a[1]);
      }
      measureLabel.textContent = state.measurePts.length < 2
        ? t('tapSecondPoint')
        : t('distContinue', { d: fmtDist(state.measureTotal) });
      render();
      return;
    }
    // --- dimension: two taps = one persistent dimension line ---
    if (state.tool === 'dimension') {
      if (!state.dimPending) {
        state.dimPending = [wx, wy];
        measureLabel.textContent = t('tapSecondDim');
      } else {
        var p1 = state.dimPending, p2 = [wx, wy];
        var dim = { a: p1, b: p2, dist: Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) };
        state.dimensions.push(dim);
        pushUndo({ type: 'add-dimension', item: dim });
        state.dimPending = null;
        measureLabel.textContent = t('dimIs', { d: fmtDist(dim.dist) });
        saveMarkups();
      }
      render();
      return;
    }
    // --- annotate: sub-tools ---
    if (state.tool === 'annotate') {
      var tapSx = wx * state.scale + state.ox;
      var tapSy = -wy * state.scale + state.oy;
      function pinHit(px, py) {
        return Math.hypot(px * state.scale + state.ox - tapSx, -py * state.scale + state.oy - tapSy) <= 26;
      }
      // recording pins: tap to play / stop (any annotate sub-mode)
      for (var ri = 0; ri < state.recordings.length; ri++) {
        if (pinHit(state.recordings[ri].x, state.recordings[ri].y)) {
          togglePlayback(state.recordings[ri]);
          return;
        }
      }
      // image pins: tap to view (any annotate sub-mode)
      for (var ii = 0; ii < state.images.length; ii++) {
        if (pinHit(state.images[ii].x, state.images[ii].y)) {
          openImageViewer(state.images[ii]);
          return;
        }
      }
      if (state.annotateSub === 'text') {
        // tap a note pin to delete it, tap empty space to add a note
        for (var i = 0; i < state.annotations.length; i++) {
          var an = state.annotations[i];
          if (pinHit(an.x, an.y)) {
            state.annotations.splice(i, 1);
            pushUndo({ type: 'delete-annotation', item: an, index: i });
            showHomeToast(t('noteDeleted', { text: an.text }));
            saveMarkups();
            render();
            return;
          }
        }
        state.pendingNote = { x: wx, y: wy };
        document.getElementById('noteInput').value = '';
        noteSheetEl.classList.add('open');
        setTimeout(function () { document.getElementById('noteInput').focus(); }, 250);
        return;
      }
      if (state.annotateSub === 'recording') {
        startRecordingAt(wx, wy);
        return;
      }
      if (state.annotateSub === 'image') {
        openImagePickerAt(wx, wy);
        return;
      }
      // sketch / arrow / revcloud are drag-based — taps do nothing
      return;
    }
    // --- edit: tap an entity to select it ---
    if (state.tool === 'edit') {
      if (state.editSub) {
        handleEditSubTap(wx, wy);
        render();
        return;
      }
      var bestE = nearestEntity(wx, wy);
      if (bestE) {
        state.selected = bestE;
        // record the tap: trim keeps the side of this tap, and fillet &
        // chamfer use it as the first pick's tap when the tool is armed
        // from the edit bar (setEditSub must not clear it)
        state.editTapPoint = [wx, wy];
        showEditBar();
        showInfo(describeEntity(bestE));
      } else {
        state.selected = null;
        hideEditBar();
        infoBar.classList.add('hidden');
      }
      render();
      return;
    }
    // --- draw: taps do nothing (drawing is by dragging) ---
    if (state.tool === 'draw') return;
    // --- view mode: tap an entity to see its info ---
    var best = nearestEntity(wx, wy);
    if (best) {
      state.selected = best;
      showInfo(describeEntity(best));
    } else {
      state.selected = null;
      infoBar.classList.add('hidden');
    }
  }

  function nearestEntity(wx, wy) {
    if (!state.doc) return null;
    var tol = 12 / state.scale;
    var best = null, bestD = Infinity;
    state.doc.entities.forEach(function (g) {
      if (state.hiddenLayers[g.layer] || g._deleted) return;
      var d = distToEntity(g, wx, wy);
      if (d < bestD) { bestD = d; best = g; }
    });
    return (best && bestD <= tol) ? best : null;
  }

  // ---------- cable snap preview (v1.8.8) ----------
  // Press-preview + release-confirm: on pointerdown with the cable
  // tool, the app shows WHERE the tap will land (a ring + crosshair
  // on the exact snapped point, the candidate cable highlighted) and
  // only counts it on pointerup. In dense drawings a tap ~1 unit off
  // a cable snaps to a parallel neighbour (the v1.8.6 harness saw a
  // 76,247 m neighbour measured instead of the intended cable) — the
  // user must SEE which cable is about to be measured before it
  // counts, not find out from the total afterwards.
  // Closest point on one line/polyline to (wx,wy). Returns
  // { x, y, d, vertex } where (x,y) is the snapped point, d is the
  // distance from the tap to the CLOSEST point on the geometry (used
  // for ranking — the vertex snap below never changes it), and
  // vertex=true when the closest point lies within ~6 screen px of an
  // endpoint/vertex, in which case (x,y) is that vertex exactly.
  function closestPointOnEntity(g, wx, wy) {
    if (!g || g._deleted) return null;
    var pts = null;
    if (g.type === 'line') pts = [[g.x1, g.y1], [g.x2, g.y2]];
    else if (g.type === 'polyline') pts = g.points || [];
    else return null;
    if (pts.length < 2) return null;
    var best = null, bestSeg = -1;
    for (var k = 0; k < pts.length - 1; k++) {
      var x1 = pts[k][0], y1 = pts[k][1], x2 = pts[k + 1][0], y2 = pts[k + 1][1];
      var dx = x2 - x1, dy = y2 - y1;
      var len2 = dx * dx + dy * dy;
      var t = len2 ? ((wx - x1) * dx + (wy - y1) * dy) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      var cx = x1 + t * dx, cy = y1 + t * dy;
      var d = Math.hypot(wx - cx, wy - cy);
      if (!best || d < best.d) { best = { x: cx, y: cy, d: d }; bestSeg = k; }
    }
    if (!best) return null;
    // vertex snap: the vertex nearest the closest point is always an
    // endpoint of the closest segment, so this is O(1), not a scan
    // over the polyline's points.
    var vtol = 6 / state.scale;
    var vertex = false;
    for (var j = bestSeg; j <= bestSeg + 1; j++) {
      if (Math.hypot(best.x - pts[j][0], best.y - pts[j][1]) <= vtol) {
        best = { x: pts[j][0], y: pts[j][1], d: best.d };
        vertex = true;
        break;
      }
    }
    return { x: best.x, y: best.y, d: best.d, vertex: vertex };
  }
  // Nearest cable AND the exact point on it the tap snaps to, using
  // the flat leaf list (v1.8.5): group boxes prune whole subtrees in
  // O(1) and leaf boxes prune the rest, so a tap on the 2.6M-leaf
  // Cabinet file stays fast instead of distance-checking every leaf
  // like nearestEntity does. Same tolerance (12 screen px) and rules
  // as nearestCable — hidden layers skipped, so a hidden cable can never
  // be previewed or measured.
  // Circles / text / points are never cables and are skipped outright.
  // Returns { g, x, y, vertex, d } or null.
  function nearestCablePoint(wx, wy) {
    if (!state.doc) return null;
    if (flatDirty || !flatOps) buildFlatLeaves();
    var tol = 12 / state.scale;
    var best = null, bestD = Infinity;
    var ops = flatOps;
    function boxDist(b) {
      var dx = 0, dy = 0;
      if (wx < b.minX) dx = b.minX - wx; else if (wx > b.maxX) dx = wx - b.maxX;
      if (wy < b.minY) dy = b.minY - wy; else if (wy > b.maxY) dy = wy - b.maxY;
      return Math.hypot(dx, dy);
    }
    for (var i = 0; i < ops.length; i++) {
      var op = ops[i];
      if (op.type === 'groupOpen') {
        // Whole-subtree skip, same idea as drawFlatLeaves: a group whose
        // bounds are farther than the tap tolerance cannot hold the cable.
        if (op.box && boxDist(op.box) > tol) { i = op.end - 1; continue; }
        continue;
      }
      var g = op;
      if (!g || g._deleted) continue;
      if (state.hiddenLayers[g.layer]) continue;
      if (g.type !== 'line' && g.type !== 'polyline') continue;
      // A filled shape is not a cable: tapping a SOLID arrowhead would
      // otherwise measure its perimeter as a cable length.
      if (g.fill) continue;
      var b = g._box || entityBounds(g);
      if (!b || boxDist(b) > tol) continue;
      var cp = closestPointOnEntity(g, wx, wy);
      if (cp && cp.d < bestD) { bestD = cp.d; best = { g: g, x: cp.x, y: cp.y, vertex: cp.vertex, d: cp.d }; }
    }
    return (best && bestD <= tol) ? best : null;
  }
  // Recompute the preview for a tap/press point and schedule a frame
  // so the marker appears while the finger is still down. Null when
  // no cable is in range — the marker disappears instead of guessing.
  function updateCablePreview(wx, wy) {
    state.cablePreview = nearestCablePoint(wx, wy);
    state.cablePreviewAt = [wx, wy];
    requestRender();
  }
  function clearCablePreview() {
    state.cablePreview = null;
    state.cablePreviewAt = null;
  }

  // Nearest LINE or POLYLINE to a tap — entity only, same search as
  // nearestCablePoint. Circles / text / points are never cables and
  // are skipped outright.
  function nearestCable(wx, wy) {
    var hit = nearestCablePoint(wx, wy);
    return hit ? hit.g : null;
  }

  // ---------- pointer: pan / pinch / tap / draw / arrow / revcloud ----------
  var pointers = new Map();
  var pinchStart = 0, pinchScale = 1;
  var downPos = null, downTime = 0, moved = 0;

  function isSketching() {
    return state.tool === 'draw' || (state.tool === 'annotate' && state.annotateSub === 'sketch');
  }

  canvas.addEventListener('pointerdown', function (e) {
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) {
      downPos = { x: e.clientX, y: e.clientY };
      downTime = Date.now();
      moved = 0;
      var r = canvas.getBoundingClientRect();
      var wx = s2wx(e.clientX - r.left), wy = s2wy(e.clientY - r.top);
      if (isSketching()) {
        // freehand: a drag draws, panning is off in this mode
        state.currentStroke = { color: state.drawColor, pts: [[wx, wy]] };
      } else if (state.tool === 'annotate' && state.annotateSub === 'arrow') {
        state.pendingArrow = { a: [wx, wy], b: [wx, wy] };
      } else if (state.tool === 'annotate' && state.annotateSub === 'revcloud') {
        state.pendingBox = { x0: wx, y0: wy, x1: wx, y1: wy };
      } else if (state.tool === 'edit' && state.editMoveArmed && state.selected) {
        state.editDrag = { g: state.selected, lastX: wx, lastY: wy, dx: 0, dy: 0 };
      } else if (state.tool === 'cablemeasure' && state.doc) {
        // v1.8.8 press-preview: show the snap marker + candidate cable
        // before anything is counted — the user sees which cable the
        // tap will measure while the finger is still down.
        updateCablePreview(wx, wy);
      }
    } else if (pointers.size === 2) {
      // pinch zoom cancels any in-progress stroke, arrow, cloud or move
      clearCablePreview();
      state.currentStroke = null;
      state.pendingArrow = null;
      state.pendingBox = null;
      state.editDrag = null;
      var pts = Array.from(pointers.values());
      pinchStart = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      pinchScale = state.scale;
    }
  });

  canvas.addEventListener('pointermove', function (e) {
    if (!pointers.has(e.pointerId)) return;
    var prev = pointers.get(e.pointerId);
    var dx = e.clientX - prev.x, dy = e.clientY - prev.y;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) {
      moved += Math.abs(dx) + Math.abs(dy);
      if (state.currentStroke) {
        var r = canvas.getBoundingClientRect();
        var wx = s2wx(e.clientX - r.left), wy = s2wy(e.clientY - r.top);
        var pts = state.currentStroke.pts;
        var last = pts[pts.length - 1];
        if (Math.hypot(wx - last[0], wy - last[1]) > 0.5 / state.scale) pts.push([wx, wy]);
        requestRender();
      } else if (state.pendingArrow) {
        var ra = canvas.getBoundingClientRect();
        state.pendingArrow.b = [s2wx(e.clientX - ra.left), s2wy(e.clientY - ra.top)];
        requestRender();
      } else if (state.pendingBox) {
        var rb = canvas.getBoundingClientRect();
        state.pendingBox.x1 = s2wx(e.clientX - rb.left);
        state.pendingBox.y1 = s2wy(e.clientY - rb.top);
        requestRender();
      } else if (state.editDrag) {
        var r2 = canvas.getBoundingClientRect();
        var wx2 = s2wx(e.clientX - r2.left), wy2 = s2wy(e.clientY - r2.top);
        var ddx = wx2 - state.editDrag.lastX, ddy = wy2 - state.editDrag.lastY;
        translateEntity(state.editDrag.g, ddx, ddy);
        state.editDrag.dx += ddx;
        state.editDrag.dy += ddy;
        state.editDrag.lastX = wx2;
        state.editDrag.lastY = wy2;
        requestRender();
      } else if (state.tool === 'cablemeasure' && state.doc) {
        // v1.8.8 press-preview: while the finger stays down and has
        // not yet become a pan, follow it — the marker tracks the
        // nearest cable live. Once the finger has moved enough to be
        // a pan, drop the preview and pan as usual: a drag must never
        // measure. The preview recompute is throttled to a few screen
        // px so a press on the 2.6M-leaf file does not re-snap on
        // every move event.
        if (moved < 12) {
          var rcm = canvas.getBoundingClientRect();
          var wxm = s2wx(e.clientX - rcm.left), wym = s2wy(e.clientY - rcm.top);
          var last = state.cablePreviewAt;
          if (!last || Math.hypot(wxm - last[0], wym - last[1]) > 3 / state.scale) updateCablePreview(wxm, wym);
        } else {
          clearCablePreview();
          state.ox += dx;
          state.oy += dy;
          requestRender();
        }
      } else {
        state.ox += dx;
        state.oy += dy;
        requestRender();
      }
    } else if (pointers.size === 2) {
      var pts2 = Array.from(pointers.values());
      var dist = Math.hypot(pts2[0].x - pts2[1].x, pts2[0].y - pts2[1].y);
      if (pinchStart > 0) {
        var r3 = canvas.getBoundingClientRect();
        var cx = (pts2[0].x + pts2[1].x) / 2 - r3.left;
        var cy = (pts2[0].y + pts2[1].y) / 2 - r3.top;
        var ns = pinchScale * dist / pinchStart;
        var wx3 = s2wx(cx), wy3 = s2wy(cy);
        state.scale = Math.max(0.001, ns);
        state.ox = cx - wx3 * state.scale;
        state.oy = cy + wy3 * state.scale;
        requestRender();
      }
    }
  });

  function endPointer(e) {
    if (pointers.has(e.pointerId)) pointers.delete(e.pointerId);
    if (pointers.size === 0) {
      var rendered = false;
      if (state.currentStroke) {
        var s = state.currentStroke;
        state.currentStroke = null;
        if (s.pts.length >= 2) {
          state.strokes.push(s);
          pushUndo({ type: 'add-stroke', item: s });
          saveMarkups();
        }
        render(); rendered = true;
      } else if (state.pendingArrow) {
        var ar = state.pendingArrow;
        state.pendingArrow = null;
        if (Math.hypot(ar.b[0] - ar.a[0], ar.b[1] - ar.a[1]) > 2 / state.scale) {
          state.arrows.push(ar);
          pushUndo({ type: 'add-arrow', item: ar });
          saveMarkups();
        }
        render(); rendered = true;
      } else if (state.pendingBox) {
        var bx = state.pendingBox;
        state.pendingBox = null;
        var bw = Math.abs(bx.x1 - bx.x0), bh = Math.abs(bx.y1 - bx.y0);
        if (bw > 2 / state.scale && bh > 2 / state.scale) {
          var cloud = { box: [Math.min(bx.x0, bx.x1), Math.min(bx.y0, bx.y1), Math.max(bx.x0, bx.x1), Math.max(bx.y0, bx.y1)] };
          state.revclouds.push(cloud);
          pushUndo({ type: 'add-revcloud', item: cloud });
          saveMarkups();
        }
        render(); rendered = true;
      } else if (state.editDrag) {
        var d = state.editDrag;
        state.editDrag = null;
        if (Math.abs(d.dx) > 1e-9 || Math.abs(d.dy) > 1e-9) {
          pushUndo({ type: 'move-entity', g: d.g, dx: d.dx, dy: d.dy });
        }
        state.editMoveArmed = false;
        updateEditBar();
        render(); rendered = true;
      } else if (downPos && Date.now() - downTime < 400 && moved < 12 && e.type !== 'pointercancel') {
        var r = canvas.getBoundingClientRect();
        handleTap(s2wx(e.clientX - r.left), s2wy(e.clientY - r.top));
      }
      // v1.8.8: a preview that was never confirmed — long press, a
      // cancelled pointer, or a tap the tool did not take — must not
      // linger on screen. (A confirmed tap already cleared it in
      // handleTap, and a pan cleared it on the move, so this only
      // fires for the paths above.)
      if (state.cablePreview) { clearCablePreview(); requestRender(); }
      // A pan/pinch ends here: the sub-pixel detail pass is skipped
      // while dragging, so do a final full render to bring it back.
      if (!rendered && moved > 12) requestRender();
    }
    if (pointers.size < 2) pinchStart = 0;
    downPos = null;
  }
  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);

  canvas.addEventListener('wheel', function (e) {
    e.preventDefault();
    var r = canvas.getBoundingClientRect();
    var cx = e.clientX - r.left, cy = e.clientY - r.top;
    var wx = s2wx(cx), wy = s2wy(cy);
    var factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    state.scale = Math.max(0.001, state.scale * factor);
    state.ox = cx - wx * state.scale;
    state.oy = cy + wy * state.scale;
    requestRender();
  }, { passive: false });

  // ---------- toolbar ----------
  function showInfo(msg) {
    infoBar.textContent = msg;
    infoBar.classList.remove('hidden');
    clearTimeout(showInfo._t);
    showInfo._t = setTimeout(function () { infoBar.classList.add('hidden'); }, 4000);
  }

  document.getElementById('btnOpenHome').addEventListener('click', openFilePicker);
  document.getElementById('btnDemoHome').addEventListener('click', loadDemo);
  document.getElementById('btnFab').addEventListener('click', openFilePicker);
  document.getElementById('btnSearch').addEventListener('click', function () {
    if (searchSheetEl.classList.contains('open')) closeSearchSheet();
    else openSearchSheet();
  });
  document.getElementById('btnCloseSearch').addEventListener('click', closeSearchSheet);
  document.getElementById('btnCloseInfo').addEventListener('click', closeInfoSheet);
  document.getElementById('btnCloseReport').addEventListener('click', closeReportSheet);
  document.getElementById('btnCableReport').addEventListener('click', openReportSheet);
  document.getElementById('btnShareReport').addEventListener('click', shareCableReport);
  document.getElementById('btnClearReport').addEventListener('click', function () {
    clearCableReport();
    buildReportSheet();
    measureLabel.textContent = t('tapCable');
    showInfo(t('reportCleared'));
    render();
  });
  searchInputViewerEl.addEventListener('input', function () { runSearch(searchInputViewerEl.value); });
  document.getElementById('btnClearSearchViewer').addEventListener('click', function () {
    searchInputViewerEl.value = '';
    runSearch('');
    searchInputViewerEl.focus();
  });
  document.getElementById('btnFit').addEventListener('click', function () { fitView('full'); });
  document.getElementById('btnZoomIn').addEventListener('click', function () {
    var r = canvas.parentElement.getBoundingClientRect();
    var cx = r.width / 2, cy = r.height / 2;
    var wx = s2wx(cx), wy = s2wy(cy);
    state.scale *= 1.25;
    state.ox = cx - wx * state.scale;
    state.oy = cy + wy * state.scale;
    render();
  });
  document.getElementById('btnZoomOut').addEventListener('click', function () {
    var r = canvas.parentElement.getBoundingClientRect();
    var cx = r.width / 2, cy = r.height / 2;
    var wx = s2wx(cx), wy = s2wy(cy);
    state.scale /= 1.25;
    state.ox = cx - wx * state.scale;
    state.oy = cy + wy * state.scale;
    render();
  });
  document.getElementById('btnLayers').addEventListener('click', function () {
    if (!state.doc) { showInfo(t('openFirstLayers')); return; }
    if (layersPanelDirty) buildLayersPanel();
    layersSheet.classList.toggle('open');
  });
  document.getElementById('btnCloseLayers').addEventListener('click', function () {
    layersSheet.classList.remove('open');
  });
  document.getElementById('btnMeasure').addEventListener('click', function () {
    if (!state.doc) { showInfo(t('openFirstMeasure')); return; }
    setTool('measure');
  });
  document.getElementById('btnCableMeasure').addEventListener('click', function () {
    if (!state.doc) { showInfo(t('openFirstCable')); return; }
    setTool('cablemeasure');
  });
  document.getElementById('btnClearMeasure').addEventListener('click', function () {
    if (state.tool === 'cablemeasure') {
      // v1.8.9: clear empties the report list AND the total — same data
      clearCableReport();
      measureLabel.textContent = t('tapCable');
    } else {
      state.measurePts = [];
      state.measureTotal = 0;
      measureLabel.textContent = t('tapFirstPoint');
    }
    render();
  });

  // ---------- professional toolbar: tools, undo/redo, edit, notes, draw ----------
  var noteSheetEl = document.getElementById('noteSheet');
  var editBarEl = document.getElementById('editBar');

  function translateEntity(g, dx, dy) {
    if (!g) return;
    delete g._box; // bounds change with the move — recomputed on next use
    if (g.type === 'line') { g.x1 += dx; g.y1 += dy; g.x2 += dx; g.y2 += dy; }
    else if (g.type === 'polyline') { (g.points || []).forEach(function (p) { p[0] += dx; p[1] += dy; }); (g.holes || []).forEach(function (h) { h.forEach(function (p) { p[0] += dx; p[1] += dy; }); }); }
    else if (g.type === 'circle') { g.cx += dx; g.cy += dy; }
    else if (g.type === 'text' || g.type === 'point') { g.x += dx; g.y += dy; }
    else if (g.type === 'group') { (g.items || []).forEach(function (it) { translateEntity(it, dx, dy); }); }
  }

  // ---------- edit geometry (v1.8.2) ----------
  // Pure functions over the parsed entity model (line / polyline / circle).
  // No DOM access here, so the Node harness extracts and tests this block
  // on its own (see test-edit-geom.mjs). Every tool returns
  // { ok: true, changes: [{ g, entity }], added: [...] } on success —
  // `changes` replace an entity's geometry in place (same object, so the
  // undo system can snapshot it), `added` are brand-new entities to insert
  // — or { ok: false, reason } on failure; the UI maps the reason to a
  // toast instead of doing something wrong.
  // BEGIN EDIT_GEOM
  var editGeom = (function () {
    var EPS = 1e-9;
    function clone(o) { return JSON.parse(JSON.stringify(o)); }
    function sub(a, b) { return [a[0] - b[0], a[1] - b[1]]; }
    function add(a, b) { return [a[0] + b[0], a[1] + b[1]]; }
    function mul(a, s) { return [a[0] * s, a[1] * s]; }
    function dot(a, b) { return a[0] * b[0] + a[1] * b[1]; }
    function cross(a, b) { return a[0] * b[1] - a[1] * b[0]; }
    function len(a) { return Math.hypot(a[0], a[1]); }
    function unit(a) { var l = len(a); return l < EPS ? [0, 0] : [a[0] / l, a[1] / l]; }
    function perp(a) { return [-a[1], a[0]]; } // left normal
    function dist(a, b) { return Math.hypot(a[0] - b[0], a[1] - b[1]); }
    function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

    // segment-segment intersection -> {x, y, t, u} (t along ab, u along cd) or null
    function segInt(ax, ay, bx, by, cx, cy, dx, dy) {
      var r = [bx - ax, by - ay], s = [dx - cx, dy - cy];
      var den = cross(r, s);
      if (Math.abs(den) < 1e-12) return null;
      var qp = [cx - ax, cy - ay];
      var t = cross(qp, s) / den, u = cross(qp, r) / den;
      if (t < -1e-9 || t > 1 + 1e-9 || u < -1e-9 || u > 1 + 1e-9) return null;
      return { x: ax + t * r[0], y: ay + t * r[1], t: clamp(t, 0, 1), u: clamp(u, 0, 1) };
    }
    // infinite-line intersection -> {x, y} or null (parallel)
    function lineInt(ax, ay, bx, by, cx, cy, dx, dy) {
      var r = [bx - ax, by - ay], s = [dx - cx, dy - cy];
      var den = cross(r, s);
      if (Math.abs(den) < 1e-12) return null;
      var qp = [cx - ax, cy - ay];
      var t = cross(qp, s) / den;
      return { x: ax + t * r[0], y: ay + t * r[1], t: t };
    }
    // closest point on segment ab to p -> {x, y, t, d}
    function ptSeg(p, a, b) {
      var ab = sub(b, a), l2 = dot(ab, ab);
      var t = l2 < EPS ? 0 : dot(sub(p, a), ab) / l2;
      t = clamp(t, 0, 1);
      var q = add(a, mul(ab, t));
      return { x: q[0], y: q[1], t: t, d: dist(p, q) };
    }
    // segment ab vs circle c -> [{x, y, t}] (0, 1 or 2 hits)
    function segCircle(a, b, c) {
      var d = sub(b, a), f = sub(a, [c.cx, c.cy]);
      var A = dot(d, d), B = 2 * dot(f, d), C = dot(f, f) - c.r * c.r;
      var disc = B * B - 4 * A * C;
      if (disc < 0 || A < EPS) return [];
      var sq = Math.sqrt(disc), out = [];
      [-B - sq, -B + sq].forEach(function (num) {
        var t = num / (2 * A);
        if (t >= -1e-9 && t <= 1 + 1e-9) out.push({ x: a[0] + d[0] * t, y: a[1] + d[1] * t, t: clamp(t, 0, 1) });
      });
      return out;
    }

    function ptsOf(g) {
      if (!g) return null;
      if (g.type === 'line') return [[g.x1, g.y1], [g.x2, g.y2]];
      if (g.type === 'polyline') return (g.points || []).slice();
      return null;
    }
    function isClosedPts(pts) {
      return !!pts && pts.length > 2 && dist(pts[0], pts[pts.length - 1]) < 1e-9;
    }
    function pathLen(pts) {
      var L = 0;
      for (var i = 0; i < pts.length - 1; i++) L += dist(pts[i], pts[i + 1]);
      return L;
    }
    function cumLen(pts) {
      var c = [0];
      for (var i = 0; i < pts.length - 1; i++) c.push(c[i] + dist(pts[i], pts[i + 1]));
      return c;
    }
    // point at path-length s along pts (clamped to the ends)
    function pointAtS(pts, cum, s) {
      if (s <= 0) return pts[0].slice();
      var total = cum[cum.length - 1];
      if (s >= total) return pts[pts.length - 1].slice();
      for (var i = 0; i < cum.length - 1; i++) {
        if (s <= cum[i + 1]) {
          var segL = cum[i + 1] - cum[i];
          var f = segL < EPS ? 0 : (s - cum[i]) / segL;
          return [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * f, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * f];
        }
      }
      return pts[pts.length - 1].slice();
    }
    // split path at length s -> { before, after }; both include the split point
    function splitPath(pts, s) {
      var cum = cumLen(pts), p = pointAtS(pts, cum, s);
      var before = [], after = [p], placed = false;
      for (var i = 0; i < pts.length; i++) {
        if (!placed && cum[i] >= s - 1e-9) { before.push(p); placed = true; }
        if (cum[i] < s - 1e-9) before.push(pts[i]);
        else after.push(pts[i]);
      }
      if (!placed) before.push(p);
      return { before: before, after: after };
    }
    // nearest point on a path -> { s, x, y, d, seg }
    function projectToPath(pts, p) {
      var best = { s: 0, x: pts[0][0], y: pts[0][1], d: Infinity, seg: 0 };
      var cum = cumLen(pts);
      for (var i = 0; i < pts.length - 1; i++) {
        var r = ptSeg(p, pts[i], pts[i + 1]);
        if (r.d < best.d) best = { s: cum[i] + r.t * dist(pts[i], pts[i + 1]), x: r.x, y: r.y, d: r.d, seg: i };
      }
      return best;
    }
    // all intersections of a target path with another entity, as { s, x, y }
    // (s = path-length along the target, sorted ascending)
    function pathIntersections(pts, other) {
      var out = [];
      var cum = cumLen(pts);
      function addAt(segIdx, tt, x, y) {
        out.push({ s: cum[segIdx] + tt * dist(pts[segIdx], pts[segIdx + 1]), x: x, y: y });
      }
      if (other.type === 'line' || other.type === 'polyline') {
        var oPts = ptsOf(other);
        for (var i = 0; i < pts.length - 1; i++) {
          for (var j = 0; j < oPts.length - 1; j++) {
            var hit = segInt(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], oPts[j][0], oPts[j][1], oPts[j + 1][0], oPts[j + 1][1]);
            if (hit) addAt(i, hit.t, hit.x, hit.y);
          }
        }
      } else if (other.type === 'circle') {
        for (var k = 0; k < pts.length - 1; k++) {
          segCircle(pts[k], pts[k + 1], other).forEach(function (h) { addAt(k, h.t, h.x, h.y); });
        }
      }
      out.sort(function (a, b) { return a.s - b.s; });
      return out;
    }
    // distance from a point to any entity (line/polyline/circle)
    function distToEntityGeom(g, p) {
      if (g.type === 'line' || g.type === 'polyline') return projectToPath(ptsOf(g), p).d;
      if (g.type === 'circle') return Math.abs(dist(p, [g.cx, g.cy]) - g.r);
      return Infinity;
    }
    // a copy of g with its geometry replaced by pts (line or polyline)
    function withPoints(g, pts) {
      var e = clone(g);
      if (e.type === 'line') { e.x1 = pts[0][0]; e.y1 = pts[0][1]; e.x2 = pts[pts.length - 1][0]; e.y2 = pts[pts.length - 1][1]; }
      else if (e.type === 'polyline') e.points = pts;
      delete e._box;
      return e;
    }
    // a brand-new entity on the same layer (and color) as g
    function newEntityLike(g, type, fields) {
      var e = { type: type, layer: g.layer };
      if (g.color !== undefined) e.color = g.color;
      Object.keys(fields).forEach(function (k) { e[k] = fields[k]; });
      return e;
    }
    function fail(reason) { return { ok: false, reason: reason, changes: [], added: [] }; }

    // ----- Trim: cut target at its intersection with cutter, keep the side of keepPt -----
    // keepPt null -> keep the part before the first intersection (path order).
    function trimEntity(target, cutter, keepPt) {
      var pts = ptsOf(target);
      if (!pts || pts.length < 2) return fail('type');
      if (isClosedPts(pts)) return fail('closed');
      if (cutter.type !== 'line' && cutter.type !== 'polyline' && cutter.type !== 'circle') return fail('type');
      var hits = pathIntersections(pts, cutter);
      if (!hits.length) return fail('no-intersect');
      var total = pathLen(pts);
      var kept;
      if (!keepPt) {
        kept = splitPath(pts, hits[0].s).before;
      } else {
        var keep = projectToPath(pts, keepPt);
        var best = hits[0], bd = Infinity;
        hits.forEach(function (h) { var d = Math.abs(h.s - keep.s); if (d < bd) { bd = d; best = h; } });
        if (keep.s <= best.s) {
          if (best.s < 1e-9) return fail('degenerate');
          kept = splitPath(pts, best.s).before;
        } else {
          if (best.s > total - 1e-9) return fail('degenerate');
          kept = splitPath(pts, best.s).after;
        }
      }
      if (kept.length < 2 || pathLen(kept) < 1e-9) return fail('degenerate');
      return { ok: true, changes: [{ g: target, entity: withPoints(target, kept) }], added: [] };
    }

    // ----- Extend: extend target's end nearest tapPt to the boundary -----
    // tapPt null -> extend the end nearest the boundary.
    function extendEntity(target, boundary, tapPt) {
      var pts = ptsOf(target);
      if (!pts || pts.length < 2) return fail('type');
      if (isClosedPts(pts)) return fail('closed');
      if (boundary.type !== 'line' && boundary.type !== 'polyline' && boundary.type !== 'circle') return fail('type');
      var total = pathLen(pts);
      var atStart;
      if (tapPt) {
        atStart = projectToPath(pts, tapPt).s < total / 2;
      } else {
        atStart = dist(pts[0], boundary.type === 'circle' ? [boundary.cx, boundary.cy] : ptsOf(boundary)[0]) <
          dist(pts[pts.length - 1], boundary.type === 'circle' ? [boundary.cx, boundary.cy] : ptsOf(boundary)[0]);
        // nearest end to the boundary entity (not just its first point)
        var dStart = distToEntityGeom(boundary, pts[0]), dEnd = distToEntityGeom(boundary, pts[pts.length - 1]);
        atStart = dStart < dEnd;
      }
      var endPt = atStart ? pts[0] : pts[pts.length - 1];
      var inner = atStart ? pts[1] : pts[pts.length - 2];
      var dir = unit(sub(endPt, inner));
      if (len(dir) < EPS) return fail('degenerate');
      if (distToEntityGeom(boundary, endPt) < 1e-6) return fail('touching');
      // ray endPt + t*dir (t > 0); nearest hit on the boundary wins
      var bestT = Infinity, hitPt = null;
      function raySeg(a, b) {
        var h = lineInt(endPt[0], endPt[1], endPt[0] + dir[0], endPt[1] + dir[1], a[0], a[1], b[0], b[1]);
        if (!h || h.t <= 1e-9) return;
        if (ptSeg([h.x, h.y], a, b).d > 1e-6) return;
        if (h.t < bestT) { bestT = h.t; hitPt = [h.x, h.y]; }
      }
      if (boundary.type === 'line' || boundary.type === 'polyline') {
        var bPts = ptsOf(boundary);
        for (var i = 0; i < bPts.length - 1; i++) raySeg(bPts[i], bPts[i + 1]);
      } else if (boundary.type === 'circle') {
        var f = sub(endPt, [boundary.cx, boundary.cy]);
        var B = 2 * dot(f, dir), C = dot(f, f) - boundary.r * boundary.r;
        var disc = B * B - 4 * C;
        if (disc >= 0) {
          var sq = Math.sqrt(disc);
          [(-B - sq) / 2, (-B + sq) / 2].forEach(function (tt) {
            if (tt > 1e-9 && tt < bestT) { bestT = tt; hitPt = add(endPt, mul(dir, tt)); }
          });
        }
      }
      if (!hitPt) return fail('no-boundary');
      var newPts = pts.slice();
      if (atStart) newPts[0] = hitPt; else newPts[newPts.length - 1] = hitPt;
      return { ok: true, changes: [{ g: target, entity: withPoints(target, newPts) }], added: [] };
    }

    // ----- Offset: parallel copy of an entity at distance d on sidePt's side -----
    function offsetPolyline(pts, d, side, closed) {
      var n = pts.length, off = [];
      for (var i = 0; i < n - 1; i++) {
        var dirv = unit(sub(pts[i + 1], pts[i]));
        var nor = mul(perp(dirv), side * d);
        off.push([add(pts[i], nor), add(pts[i + 1], nor)]);
      }
      var out = [];
      if (!closed) {
        out.push(off[0][0]);
        for (var j = 1; j < off.length; j++) {
          var m = lineInt(off[j - 1][0][0], off[j - 1][0][1], off[j - 1][1][0], off[j - 1][1][1], off[j][0][0], off[j][0][1], off[j][1][0], off[j][1][1]);
          if (m && dist([m.x, m.y], pts[j]) < 5 * d + 1e-9) out.push([m.x, m.y]);
          else { out.push(off[j - 1][1]); out.push(off[j][0]); } // bevel: sharp corner
        }
        out.push(off[off.length - 1][1]);
      } else {
        for (var v = 0; v < n - 1; v++) {
          var prev = off[(v + off.length - 1) % off.length];
          var next = off[v];
          var mm = lineInt(prev[0][0], prev[0][1], prev[1][0], prev[1][1], next[0][0], next[0][1], next[1][0], next[1][1]);
          if (mm && dist([mm.x, mm.y], pts[v]) < 5 * d + 1e-9) out.push([mm.x, mm.y]);
          else { out.push(prev[1]); out.push(next[0]); }
        }
        out.push(out[0].slice());
      }
      return out;
    }
    function offsetEntity(entity, d, sidePt) {
      if (!d || d <= 0) return fail('distance');
      if (entity.type === 'line') {
        var a = [entity.x1, entity.y1], b = [entity.x2, entity.y2];
        var dir = unit(sub(b, a));
        if (len(dir) < EPS) return fail('degenerate');
        var nor = perp(dir);
        var mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        var side = dot(sub(sidePt, mid), nor) >= 0 ? 1 : -1;
        var sh = mul(nor, side * d);
        return { ok: true, changes: [], added: [newEntityLike(entity, 'line', {
          x1: a[0] + sh[0], y1: a[1] + sh[1], x2: b[0] + sh[0], y2: b[1] + sh[1]
        })] };
      }
      if (entity.type === 'polyline') {
        var pts = ptsOf(entity);
        if (!pts || pts.length < 2) return fail('type');
        // side from the segment nearest sidePt
        var best = { d: Infinity, nor: [0, 1], mid: pts[0] };
        for (var i = 0; i < pts.length - 1; i++) {
          var r = ptSeg(sidePt, pts[i], pts[i + 1]);
          if (r.d < best.d) {
            var dv = unit(sub(pts[i + 1], pts[i]));
            best = { d: r.d, nor: perp(dv), mid: [(pts[i][0] + pts[i + 1][0]) / 2, (pts[i][1] + pts[i + 1][1]) / 2] };
          }
        }
        var side2 = dot(sub(sidePt, best.mid), best.nor) >= 0 ? 1 : -1;
        var newPts = offsetPolyline(pts, d, side2, isClosedPts(pts));
        return { ok: true, changes: [], added: [newEntityLike(entity, 'polyline', { points: newPts })] };
      }
      if (entity.type === 'circle') {
        var inside = dist(sidePt, [entity.cx, entity.cy]) < entity.r;
        var nr = inside ? entity.r - d : entity.r + d;
        if (nr <= 1e-9) return fail('radius');
        return { ok: true, changes: [], added: [newEntityLike(entity, 'circle', { cx: entity.cx, cy: entity.cy, r: nr })] };
      }
      return fail('type');
    }

    // ----- Fillet / Chamfer shared corner machinery -----
    // The corner between two entities: intersection C of their active
    // segments (the segments nearest the taps), plus the unit directions
    // u1/u2 from C toward each entity's kept side (the tap side).
    // Returns { c, u1, u2, sC1, sC2, pts1, pts2, seg1, seg2 } or fail().
    function findCorner(e1, e2, tapPt1, tapPt2) {
      // the nearest few segments of a path to a tap, closest first. A tap
      // in a dense drawing can sit on an overlapping segment that does not
      // meet the other entity, so the corner search must try more than the
      // single nearest segment per entity. On ties (a tap exactly on a
      // vertex) the OUTGOING segment comes first, so the corner sits at
      // seg.a and the fillet/chamfer tangent point has room on the tap side.
      function nearSegs(g, tap) {
        var pts = ptsOf(g);
        if (!pts) return [];
        var arr = [];
        for (var i = 0; i < pts.length - 1; i++) {
          var r = ptSeg(tap, pts[i], pts[i + 1]);
          arr.push({ i: i, a: pts[i], b: pts[i + 1], d: r.d });
        }
        arr.sort(function (x, y) { return Math.abs(x.d - y.d) > 1e-9 ? x.d - y.d : y.i - x.i; });
        return arr.slice(0, 3);
      }
      var pts1 = ptsOf(e1), pts2 = ptsOf(e2);
      if (!pts1 || !pts2) return fail('type');
      var segs1 = nearSegs(e1, tapPt1), segs2 = nearSegs(e2, tapPt2);
      if (!segs1.length || !segs2.length) return fail('type');
      var s1 = segs1[0], s2 = segs2[0], C = null;
      outer: for (var i = 0; i < segs1.length; i++) {
        for (var j = 0; j < segs2.length; j++) {
          var c = segInt(segs1[i].a[0], segs1[i].a[1], segs1[i].b[0], segs1[i].b[1],
                         segs2[j].a[0], segs2[j].a[1], segs2[j].b[0], segs2[j].b[1]);
          if (c) { s1 = segs1[i]; s2 = segs2[j]; C = [c.x, c.y]; break outer; }
        }
      }
      if (!C) {
        var li = lineInt(s1.a[0], s1.a[1], s1.b[0], s1.b[1], s2.a[0], s2.a[1], s2.b[0], s2.b[1]);
        if (!li) return fail('parallel');
        var p = [li.x, li.y];
        if (ptSeg(p, s1.a, s1.b).d > 1e-6 || ptSeg(p, s2.a, s2.b).d > 1e-6) return fail('no-corner');
        C = p;
      }
      // Path positions of the corner and of each tap: they decide the kept
      // side on each entity (sT >= sC -> keep the "after" part). The tangent
      // direction u1/u2 uses the SAME side test, or the arc lands on the
      // wrong side of the corner.
      var sC1 = projectToPath(pts1, C).s, sC2 = projectToPath(pts2, C).s;
      var sT1 = projectToPath(pts1, tapPt1).s, sT2 = projectToPath(pts2, tapPt2).s;
      function dirAlong(seg, sT, sC) {
        var d = unit(sub(seg.b, seg.a)); // path direction along this segment
        return sT >= sC ? d : mul(d, -1);
      }
      var u1 = dirAlong(s1, sT1, sC1), u2 = dirAlong(s2, sT2, sC2);
      return { ok: true, c: C, u1: u1, u2: u2, sC1: sC1, sC2: sC2, sT1: sT1, sT2: sT2, pts1: pts1, pts2: pts2, seg1: s1, seg2: s2 };
    }
    // trim an entity's path at path-length sT, keeping the tap side
    function trimPathAt(pts, sC, sT, sTrim) {
      var keepAfter = sT >= sC;
      // if the tap sits right on the corner, keep the longer part
      if (Math.abs(sT - sC) < 1e-9) keepAfter = (pathLen(pts) - sTrim) > sTrim;
      var part = keepAfter ? splitPath(pts, sTrim).after : splitPath(pts, sTrim).before;
      return part;
    }
    // arc samples from T1 to T2 around center O (radius r), through the
    // midpoint M (the arc cuts the corner off, so M is the circle point
    // nearest the corner C — toward C, not away from it)
    function arcSamples(O, r, T1, T2, C) {
      var M = add(O, mul(unit(sub(C, O)), r));
      function ang(p) { return Math.atan2(p[1] - O[1], p[0] - O[0]); }
      var a1 = ang(T1), aM = ang(M), a2 = ang(T2);
      function lerpAngle(from, to, f) {
        var d = to - from;
        while (d > Math.PI) d -= 2 * Math.PI;
        while (d < -Math.PI) d += 2 * Math.PI;
        return from + d * f;
      }
      var N = 8, pts = [];
      for (var i = 0; i <= N; i++) pts.push([O[0] + r * Math.cos(lerpAngle(a1, aM, i / N)), O[1] + r * Math.sin(lerpAngle(a1, aM, i / N))]);
      for (var j = 1; j <= N; j++) pts.push([O[0] + r * Math.cos(lerpAngle(aM, a2, j / N)), O[1] + r * Math.sin(lerpAngle(aM, a2, j / N))]);
      return pts;
    }
    // fillet/chamfer of ONE polyline at the interior vertex nearest tapPt
    function cornerOnSamePolyline(g, tapPt, isFillet, v1, v2) {
      var pts = ptsOf(g);
      if (!pts || pts.length < 3) return fail('type');
      if (isClosedPts(pts)) return fail('closed');
      // nearest interior vertex
      var vi = -1, bd = Infinity;
      for (var i = 1; i < pts.length - 1; i++) {
        var d = dist(tapPt, pts[i]);
        if (d < bd) { bd = d; vi = i; }
      }
      if (vi < 0) return fail('no-corner');
      var V = pts[vi], P = pts[vi - 1], N = pts[vi + 1];
      var uP = unit(sub(P, V)), uN = unit(sub(N, V));
      var cosT = clamp(dot(uP, uN), -1, 1);
      var theta = Math.acos(cosT);
      if (theta < 1e-6 || theta > Math.PI - 1e-6) return fail('parallel');
      if (isFillet) {
        var r = v1;
        var tt = r / Math.tan(theta / 2);
        if (tt > Math.min(dist(P, V), dist(N, V)) + 1e-9) return fail('radius');
        var T1 = add(V, mul(uP, tt)), T2 = add(V, mul(uN, tt));
        var bis = unit(add(uP, uN));
        var O = add(V, mul(bis, r / Math.sin(theta / 2)));
        var arc = arcSamples(O, r, T1, T2, V);
        var newPts = pts.slice(0, vi).concat([T1]).concat(arc.slice(1, -1)).concat([T2]).concat(pts.slice(vi + 1));
        return { ok: true, changes: [{ g: g, entity: withPoints(g, newPts) }], added: [] };
      }
      // chamfer: cut the vertex with a straight segment
      var d1 = v1, d2 = v2;
      if (d1 > dist(P, V) + 1e-9 || d2 > dist(N, V) + 1e-9) return fail('radius');
      var C1 = add(V, mul(uP, d1)), C2 = add(V, mul(uN, d2));
      var newPts2 = pts.slice(0, vi).concat([C1, C2]).concat(pts.slice(vi + 1));
      return { ok: true, changes: [{ g: g, entity: withPoints(g, newPts2) }], added: [] };
    }

    function filletEntities(e1, e2, radius, tapPt1, tapPt2) {
      if (!radius || radius <= 0) return fail('distance');
      if (e1 === e2) return cornerOnSamePolyline(e1, tapPt1 || tapPt2, true, radius, 0);
      var t2 = tapPt2 || tapPt1;
      var corner = findCorner(e1, e2, tapPt1 || t2, t2);
      if (!corner.ok) return corner;
      var theta = Math.acos(clamp(dot(corner.u1, corner.u2), -1, 1));
      if (theta < 1e-6 || theta > Math.PI - 1e-6) return fail('parallel');
      var tt = radius / Math.tan(theta / 2);
      // tangent points must lie on the active segments, on the tap side:
      // remaining length from C toward the tap side along each segment
      var rem1 = corner.sT1 >= corner.sC1 ? dist(corner.c, corner.seg1.b) : dist(corner.c, corner.seg1.a);
      var rem2 = corner.sT2 >= corner.sC2 ? dist(corner.c, corner.seg2.b) : dist(corner.c, corner.seg2.a);
      var sT1 = corner.sC1 + (corner.sT1 >= corner.sC1 ? tt : -tt);
      var sT2 = corner.sC2 + (corner.sT2 >= corner.sC2 ? tt : -tt);
      if (tt > rem1 + 1e-9 || tt > rem2 + 1e-9) return fail('radius');
      var T1 = pointAtS(corner.pts1, cumLen(corner.pts1), sT1);
      var T2 = pointAtS(corner.pts2, cumLen(corner.pts2), sT2);
      var bis = unit(add(corner.u1, corner.u2));
      var O = add(corner.c, mul(bis, radius / Math.sin(theta / 2)));
      var arc = arcSamples(O, radius, T1, T2, corner.c);
      var newPts1 = trimPathAt(corner.pts1, corner.sC1, corner.sT1, sT1);
      var newPts2 = trimPathAt(corner.pts2, corner.sC2, corner.sT2, sT2);
      if (newPts1.length < 2 || newPts2.length < 2) return fail('degenerate');
      return {
        ok: true,
        changes: [
          { g: e1, entity: withPoints(e1, newPts1) },
          { g: e2, entity: withPoints(e2, newPts2) }
        ],
        added: [newEntityLike(e1, 'polyline', { points: arc })]
      };
    }

    function chamferEntities(e1, e2, d1, d2, tapPt1, tapPt2) {
      if (!d1 || d1 <= 0 || !d2 || d2 <= 0) return fail('distance');
      if (e1 === e2) return cornerOnSamePolyline(e1, tapPt1 || tapPt2, false, d1, d2);
      var t2 = tapPt2 || tapPt1;
      var corner = findCorner(e1, e2, tapPt1 || t2, t2);
      if (!corner.ok) return corner;
      var sC1 = corner.sC1, sC2 = corner.sC2;
      var sT1 = corner.sC1 + (corner.sT1 >= corner.sC1 ? d1 : -d1);
      var sT2 = corner.sC2 + (corner.sT2 >= corner.sC2 ? d2 : -d2);
      var rem1 = corner.sT1 >= corner.sC1 ? dist(corner.c, corner.seg1.b) : dist(corner.c, corner.seg1.a);
      var rem2 = corner.sT2 >= corner.sC2 ? dist(corner.c, corner.seg2.b) : dist(corner.c, corner.seg2.a);
      if (d1 > rem1 + 1e-9 || d2 > rem2 + 1e-9) return fail('radius');
      var C1 = pointAtS(corner.pts1, cumLen(corner.pts1), sT1);
      var C2 = pointAtS(corner.pts2, cumLen(corner.pts2), sT2);
      var newPts1 = trimPathAt(corner.pts1, sC1, corner.sT1, sT1);
      var newPts2 = trimPathAt(corner.pts2, sC2, corner.sT2, sT2);
      if (newPts1.length < 2 || newPts2.length < 2) return fail('degenerate');
      return {
        ok: true,
        changes: [
          { g: e1, entity: withPoints(e1, newPts1) },
          { g: e2, entity: withPoints(e2, newPts2) }
        ],
        added: [newEntityLike(e1, 'line', { x1: C1[0], y1: C1[1], x2: C2[0], y2: C2[1] })]
      };
    }

    return {
      trimEntity: trimEntity, extendEntity: extendEntity, offsetEntity: offsetEntity,
      filletEntities: filletEntities, chamferEntities: chamferEntities,
      segInt: segInt, ptSeg: ptSeg, ptsOf: ptsOf, pathLen: pathLen,
      projectToPath: projectToPath, distToEntityGeom: distToEntityGeom
    };
  })();
  // END EDIT_GEOM

  // Geometry-edit undo: a geom-edit action snapshots every entity it
  // modifies (before/after) and lists the entities it created. Undo
  // restores the before snapshots and removes the created entities; redo
  // restores the after snapshots and re-inserts them. Session-only, like
  // move/delete — reopening the file re-parses the original DWG.
  function snapshotEntity(g) {
    var c = JSON.parse(JSON.stringify(g));
    delete c._box;
    return c;
  }
  function restoreEntity(g, snap) {
    Object.keys(g).forEach(function (k) { if (k !== '_box') delete g[k]; });
    var c = JSON.parse(JSON.stringify(snap));
    Object.keys(c).forEach(function (k) { g[k] = c[k]; });
    delete g._box;
  }
  function applyGeomEdit(result) {
    var action = { type: 'geom-edit', changes: [], added: [] };
    (result.changes || []).forEach(function (ch) {
      var before = snapshotEntity(ch.g);
      restoreEntity(ch.g, ch.entity);
      action.changes.push({ g: ch.g, before: before, after: snapshotEntity(ch.g) });
    });
    (result.added || []).forEach(function (e) {
      state.doc.entities.push(e);
      action.added.push(e);
    });
    flatDirty = true; // added entities are not in the flat leaf list yet
    pushUndo(action);
  }

  function removeFrom(arr, item) {
    var i = arr.indexOf(item);
    if (i !== -1) arr.splice(i, 1);
  }

  function updateUndoButtons() {
    document.getElementById('btnUndo').disabled = !state.undoStack.length;
    document.getElementById('btnRedo').disabled = !state.redoStack.length;
  }
  function pushUndo(action) {
    state.undoStack.push(action);
    state.redoStack = [];
    updateUndoButtons();
  }
  function applyAction(a, isUndo) {
    if (a.type === 'add-annotation') {
      if (isUndo) removeFrom(state.annotations, a.item); else state.annotations.push(a.item);
      saveMarkups();
    } else if (a.type === 'delete-annotation') {
      if (isUndo) state.annotations.splice(a.index, 0, a.item); else removeFrom(state.annotations, a.item);
      saveMarkups();
    } else if (a.type === 'add-stroke') {
      if (isUndo) removeFrom(state.strokes, a.item); else state.strokes.push(a.item);
      saveMarkups();
    } else if (a.type === 'clear-strokes') {
      if (isUndo) state.strokes = a.items.slice(); else state.strokes = [];
      saveMarkups();
    } else if (a.type === 'add-dimension') {
      if (isUndo) removeFrom(state.dimensions, a.item); else state.dimensions.push(a.item);
      saveMarkups();
    } else if (a.type === 'add-arrow') {
      if (isUndo) removeFrom(state.arrows, a.item); else state.arrows.push(a.item);
      saveMarkups();
    } else if (a.type === 'add-revcloud') {
      if (isUndo) removeFrom(state.revclouds, a.item); else state.revclouds.push(a.item);
      saveMarkups();
    } else if (a.type === 'add-recording') {
      if (isUndo) removeFrom(state.recordings, a.item); else state.recordings.push(a.item);
      saveMarkups();
    } else if (a.type === 'delete-recording') {
      if (isUndo) state.recordings.splice(a.index, 0, a.item); else removeFrom(state.recordings, a.item);
      saveMarkups();
    } else if (a.type === 'add-image') {
      if (isUndo) removeFrom(state.images, a.item); else state.images.push(a.item);
      saveMarkups();
    } else if (a.type === 'delete-image') {
      if (isUndo) state.images.splice(a.index, 0, a.item); else removeFrom(state.images, a.item);
      saveMarkups();
    } else if (a.type === 'delete-entity') {
      a.g._deleted = !isUndo;
    } else if (a.type === 'move-entity') {
      translateEntity(a.g, isUndo ? -a.dx : a.dx, isUndo ? -a.dy : a.dy);
    } else if (a.type === 'geom-edit') {
      a.changes.forEach(function (ch) {
        restoreEntity(ch.g, isUndo ? ch.before : ch.after);
      });
      (a.added || []).forEach(function (e) {
        if (isUndo) removeFrom(state.doc.entities, e);
        else if (state.doc.entities.indexOf(e) === -1) state.doc.entities.push(e);
      });
    }
  }
  function doUndo() {
    var a = state.undoStack.pop();
    if (!a) return;
    applyAction(a, true);
    state.redoStack.push(a);
    updateUndoButtons();
    flatDirty = true; // undo can add/remove entities or restore geometry
    render();
  }
  function doRedo() {
    var a = state.redoStack.pop();
    if (!a) return;
    applyAction(a, false);
    state.undoStack.push(a);
    updateUndoButtons();
    flatDirty = true; // redo can add/remove entities or restore geometry
    render();
  }
  document.getElementById('btnUndo').addEventListener('click', doUndo);
  document.getElementById('btnRedo').addEventListener('click', doRedo);

  function showEditBar() {
    editBarEl.classList.remove('hidden');
    updateEditBar();
  }
  function hideEditBar() {
    editBarEl.classList.add('hidden');
    state.editMoveArmed = false;
    state.editSub = null;
    state.editFirst = null;
    state.editTapPoint = null;
    updateEditBar();
  }
  var editSubBtns = { trim: 'btnEditTrim', extend: 'btnEditExtend', offset: 'btnEditOffset', fillet: 'btnEditFillet', chamfer: 'btnEditChamfer' };
  function updateEditBar() {
    document.getElementById('btnEditMove').classList.toggle('active', state.editMoveArmed);
    Object.keys(editSubBtns).forEach(function (sub) {
      document.getElementById(editSubBtns[sub]).classList.toggle('active', state.editSub === sub);
    });
    // distance/radius input shows only for offset, fillet and chamfer
    var needsDist = state.editSub === 'offset' || state.editSub === 'fillet' || state.editSub === 'chamfer';
    document.getElementById('editDistRow').classList.toggle('hidden', !needsDist);
    if (needsDist) {
      document.getElementById('editDistLabel').textContent = t(state.editSub === 'fillet' ? 'editRadiusLabel' : 'editDistLabel');
    }
  }
  document.getElementById('btnEditMove').addEventListener('click', function () {
    state.editMoveArmed = !state.editMoveArmed;
    if (state.editMoveArmed) { state.editSub = null; state.editFirst = null; state.editTapPoint = null; }
    updateEditBar();
    showHomeToast(state.editMoveArmed ? t('dragToMove') : t('moveCancelled'));
  });
  document.getElementById('btnEditDelete').addEventListener('click', function () {
    if (!state.selected) return;
    var g = state.selected;
    g._deleted = true;
    pushUndo({ type: 'delete-entity', g: g });
    state.selected = null;
    hideEditBar();
    showHomeToast(t('entityDeleted'));
    render();
  });
  document.getElementById('btnEditCancel').addEventListener('click', function () {
    state.selected = null;
    hideEditBar();
    render();
  });

  // ---------- DWG edit sub-tools (v1.8.2): Trim / Extend / Offset / Fillet / Chamfer ----------
  // Session-only, like move/delete. Flow: arm the tool from the edit bar,
  // then tap the target (already-selected entity counts as the target),
  // then tap the reference (cutter / boundary / second entity / side).
  function setEditSub(sub) {
    if (state.editSub === sub) sub = null; // tapping the active tool disarms it
    state.editSub = sub;
    state.editFirst = null;
    // editTapPoint is deliberately NOT cleared here: it is the tap that
    // selected the current entity, and trim keeps the side of that tap /
    // fillet & chamfer use it as the first pick's tap. It is cleared by
    // hideEditBar (selection cleared) and by finishGeomEdit, and it is
    // overwritten by handleEditSubTap whenever the tool picks its target
    // from a tap instead of the pre-selection.
    state.editMoveArmed = false;
    if (sub === 'fillet' || sub === 'chamfer') {
      // a pre-selected entity becomes the first pick
      if (state.selected) state.editFirst = state.selected;
    }
    updateEditBar();
    if (!sub) return;
    if (sub === 'trim') showHomeToast(state.selected ? t('editPickCutter') : t('editPickTarget'));
    else if (sub === 'extend') showHomeToast(state.selected ? t('editPickBoundary') : t('editPickTarget'));
    else if (sub === 'offset') showHomeToast(state.selected ? t('editPickSide') : t('editPickTarget'));
    else showHomeToast(state.editFirst ? t('editPickSecond') : t('editPickTarget'));
  }
  Object.keys(editSubBtns).forEach(function (sub) {
    document.getElementById(editSubBtns[sub]).addEventListener('click', function () { setEditSub(sub); });
  });
  function isEditableType(g) {
    // A fill leaf is derived geometry (computed from its HATCH boundary,
    // not a path of its own) — trim/extend/fillet/chamfer/offset on it
    // would corrupt the fill, so the sub-tools reject it like a circle.
    // Delete and Move still work on it (translateEntity moves its holes).
    return !!g && !g.fill && (g.type === 'line' || g.type === 'polyline' || g.type === 'circle');
  }
  function readEditDist() {
    var inp = document.getElementById('editDistInput');
    var v = inp ? parseFloat(inp.value) : NaN;
    if (!isFinite(v) || v <= 0) { showHomeToast(t('editBadDistance')); return null; }
    state.editDist = v;
    return v;
  }
  function geomFailKey(reason) {
    return {
      'no-intersect': 'editNoIntersect', 'no-boundary': 'editNoBoundary',
      'type': 'editNotSupported', 'closed': 'editNotSupported',
      'parallel': 'editParallel', 'no-corner': 'editNoCorner',
      'radius': 'editRadiusTooBig', 'degenerate': 'editNoIntersect',
      'touching': 'editTouching', 'distance': 'editBadDistance'
    }[reason] || 'editFailed';
  }
  function finishGeomEdit(res, sub) {
    if (!res || !res.ok) {
      showHomeToast(t(geomFailKey(res && res.reason)));
      return;
    }
    applyGeomEdit(res);
    var doneKey = { trim: 'editTrimDone', extend: 'editExtendDone', offset: 'editOffsetDone', fillet: 'editFilletDone', chamfer: 'editChamferDone' }[sub];
    showHomeToast(t(doneKey));
    state.selected = null;
    state.editFirst = null;
    state.editTapPoint = null;
    showEditBar(); // keep the tool armed for the next operation
    render();
  }
  function handleEditSubTap(wx, wy) {
    var sub = state.editSub;
    if (sub === 'trim' || sub === 'extend') {
      if (!state.selected) {
        var e = nearestEntity(wx, wy);
        if (!e) { showHomeToast(t('editPickTarget')); return; }
        if (e.type !== 'line' && e.type !== 'polyline') { showHomeToast(t('editNotSupported')); return; }
        state.selected = e;
        state.editTapPoint = [wx, wy];
        showEditBar();
        showInfo(describeEntity(e));
        showHomeToast(t(sub === 'trim' ? 'editPickCutter' : 'editPickBoundary'));
        return;
      }
      var ref = nearestEntity(wx, wy);
      if (!ref || ref === state.selected) {
        showHomeToast(t(sub === 'trim' ? 'editPickCutter' : 'editPickBoundary'));
        return;
      }
      if (ref.type !== 'line' && ref.type !== 'polyline' && ref.type !== 'circle') {
        showHomeToast(t('editNotSupported'));
        return;
      }
      var res = sub === 'trim'
        ? editGeom.trimEntity(state.selected, ref, state.editTapPoint)
        : editGeom.extendEntity(state.selected, ref, state.editTapPoint);
      finishGeomEdit(res, sub);
      return;
    }
    if (sub === 'offset') {
      if (!state.selected) {
        var e2 = nearestEntity(wx, wy);
        if (!e2) { showHomeToast(t('editPickTarget')); return; }
        if (!isEditableType(e2)) { showHomeToast(t('editNotSupported')); return; }
        state.selected = e2;
        state.editTapPoint = [wx, wy];
        showEditBar();
        showInfo(describeEntity(e2));
        showHomeToast(t('editPickSide'));
        return;
      }
      var d = readEditDist();
      if (d === null) return;
      finishGeomEdit(editGeom.offsetEntity(state.selected, d, [wx, wy]), sub);
      return;
    }
    // fillet / chamfer: two picks (the second may be the same entity —
    // a polyline corner is filleted/chamfered at its vertex)
    if (!state.editFirst) {
      var f = nearestEntity(wx, wy);
      if (!f) { showHomeToast(t('editPickTarget')); return; }
      if (f.type !== 'line' && f.type !== 'polyline') { showHomeToast(t('editNotSupported')); return; }
      state.editFirst = f;
      state.editTapPoint = [wx, wy];
      state.selected = f;
      showEditBar();
      showInfo(describeEntity(f));
      showHomeToast(t('editPickSecond'));
      return;
    }
    var f2 = nearestEntity(wx, wy);
    if (!f2) { showHomeToast(t('editPickSecond')); return; }
    if (f2.type !== 'line' && f2.type !== 'polyline') { showHomeToast(t('editNotSupported')); return; }
    var d2 = readEditDist();
    if (d2 === null) return;
    var res2 = sub === 'fillet'
      ? editGeom.filletEntities(state.editFirst, f2, d2, state.editTapPoint, [wx, wy])
      : editGeom.chamferEntities(state.editFirst, f2, d2, d2, state.editTapPoint, [wx, wy]);
    finishGeomEdit(res2, sub);
  }

  function closeNoteSheet() {
    noteSheetEl.classList.remove('open');
    state.pendingNote = null;
  }
  document.getElementById('btnCloseNote').addEventListener('click', closeNoteSheet);
  document.getElementById('btnSaveNote').addEventListener('click', function () {
    var text = document.getElementById('noteInput').value.trim();
    if (!text) { showHomeToast(t('writeNoteFirst')); return; }
    if (!state.pendingNote) { closeNoteSheet(); return; }
    var ann = { x: state.pendingNote.x, y: state.pendingNote.y, text: text };
    state.annotations.push(ann);
    pushUndo({ type: 'add-annotation', item: ann });
    saveMarkups();
    closeNoteSheet();
    render();
  });

  document.querySelectorAll('#drawPalette .color-dot').forEach(function (b) {
    b.addEventListener('click', function () {
      state.drawColor = b.getAttribute('data-color');
      document.querySelectorAll('#drawPalette .color-dot').forEach(function (x) {
        x.classList.toggle('selected', x === b);
      });
    });
  });
  document.getElementById('btnClearStrokes').addEventListener('click', function () {
    if (!state.strokes.length) return;
    var old = state.strokes.slice();
    state.strokes = [];
    pushUndo({ type: 'clear-strokes', items: old });
    saveMarkups();
    render();
  });

  // ---------- voice notes (recording sub-tool) ----------
  var recordBarEl = document.getElementById('recordBar');
  var recordPlayBarEl = document.getElementById('recordPlayBar');

  // Call a native plugin. First try Capacitor's low-level nativePromise
  // directly: it routes by plugin name and does NOT depend on PluginHeaders
  // (which may not list a manually registered plugin). If that is
  // unavailable, fall back to the registerPlugin proxy.
  function callNativePlugin(plugin, method, options) {
    var cap = window.Capacitor;
    if (cap && typeof cap.nativePromise === 'function') {
      return cap.nativePromise(plugin, method, options || {});
    }
    if (cap && cap.registerPlugin) {
      var P = cap.registerPlugin(plugin);
      if (P && typeof P[method] === 'function') return P[method](options || {});
    }
    return Promise.reject(new Error('no native plugin'));
  }
  function callRecorder(method, options) { return callNativePlugin('VoiceRecorder', method, options); }

  function startRecordingAt(wx, wy) {
    if (state.recording) { stopRecording(); return; }
    // try the native recorder first; if it is not available, the call
    // rejects and startNativeRecording falls back to the WebView mic
    startNativeRecording(wx, wy);
  }

  function startNativeRecording(wx, wy) {
    callRecorder('hasPermission').then(function (res) {
      if (res && res.granted) return true;
      return callRecorder('requestPermission').then(function (r2) { return !!(r2 && r2.granted); });
    }).then(function (granted) {
      if (!granted) {
        showHomeToast(t('micPermission'));
        state.pendingAudioPoint = { x: wx, y: wy };
        document.getElementById('audioInput').click();
        return;
      }
      return callRecorder('startRecording').then(function () {
        var rec = { native: true, point: [wx, wy], startTime: Date.now(), secs: 0, timer: null };
        state.recording = rec;
        showRecordBar(rec);
      });
    }).catch(function () {
      // native path failed — fall back to the WebView mic
      startWebRecording(wx, wy);
    });
  }
  function showRecordBar(rec) {
    recordBarEl.classList.remove('hidden');
    document.getElementById('recordTimer').textContent = '0:00';
    rec.timer = setInterval(function () {
      rec.secs = Math.floor((Date.now() - rec.startTime) / 1000);
      document.getElementById('recordTimer').textContent =
        Math.floor(rec.secs / 60) + ':' + ('0' + (rec.secs % 60)).slice(-2);
      if (rec.secs >= 60) stopRecording(); // cap: 60 seconds per note
    }, 500);
  }

  function startWebRecording(wx, wy) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showHomeToast(t('audioUnavailable'));
      return;
    }
    navigator.mediaDevices.getUserMedia({ audio: true }).then(function (stream) {
      var mr;
      try { mr = new MediaRecorder(stream); } catch (e) {
        stream.getTracks().forEach(function (t) { t.stop(); });
        showHomeToast(t('audioUnavailable'));
        return;
      }
      var rec = { recorder: mr, point: [wx, wy], startTime: Date.now(), secs: 0, timer: null };
      var chunks = [];
      mr.ondataavailable = function (ev) { if (ev.data && ev.data.size) chunks.push(ev.data); };
      mr.onstop = function () {
        stream.getTracks().forEach(function (t) { t.stop(); });
        var blob = new Blob(chunks, { type: mr.mimeType || 'audio/webm' });
        var reader = new FileReader();
        reader.onload = function () {
          var item = { x: rec.point[0], y: rec.point[1], audio: reader.result, dur: rec.secs };
          state.recordings.push(item);
          pushUndo({ type: 'add-recording', item: item });
          saveMarkups();
          render();
        };
        reader.readAsDataURL(blob);
      };
      state.recording = rec;
      mr.start();
      showRecordBar(rec);
    }).catch(function (err) {
      // Show the real error so the next report names it, then fall back to
      // attaching an existing recording (e.g. from the phone's voice
      // recorder) at the same point.
      var name = (err && err.name) ? err.name : t('errorWord');
      showHomeToast(t('micFailed', { err: name }));
      state.pendingAudioPoint = { x: wx, y: wy };
      document.getElementById('audioInput').click();
    });
  }
  // Attach an existing audio file (fallback when the mic path fails, or
  // when the user recorded the note in the phone's voice recorder app).
  document.getElementById('audioInput').addEventListener('change', function (ev) {
    var f = ev.target.files && ev.target.files[0];
    ev.target.value = '';
    if (!f || !state.pendingAudioPoint) return;
    var point = state.pendingAudioPoint;
    var reader = new FileReader();
    reader.onload = function () {
      var item = { x: point.x, y: point.y, audio: reader.result, dur: 0 };
      // best effort: read the clip length for the pin label
      try {
        var probe = new Audio(reader.result);
        probe.addEventListener('loadedmetadata', function () {
          item.dur = Math.round(probe.duration || 0);
          render();
        });
      } catch (e) { /* ignore */ }
      state.recordings.push(item);
      pushUndo({ type: 'add-recording', item: item });
      saveMarkups();
      state.pendingAudioPoint = null;
      showHomeToast(t('audioAttached'));
      render();
    };
    reader.readAsDataURL(f);
  });

  function stopRecording() {
    if (!state.recording) return;
    var rec = state.recording;
    clearInterval(rec.timer);
    recordBarEl.classList.add('hidden');
    state.recording = null;
    if (rec.native) {
      callRecorder('stopRecording').then(function (res) {
        var item = {
          x: rec.point[0], y: rec.point[1],
          audio: 'data:' + (res.mimeType || 'audio/mp4') + ';base64,' + res.recordDataBase64,
          dur: Math.round((res.msDuration || 0) / 1000)
        };
        state.recordings.push(item);
        pushUndo({ type: 'add-recording', item: item });
        saveMarkups();
        render();
      }).catch(function () {
        showHomeToast(t('recTooShort'));
      });
      return;
    }
    try { if (rec.recorder.state !== 'inactive') rec.recorder.stop(); } catch (e) { /* ignore */ }
  }
  document.getElementById('btnStopRecord').addEventListener('click', stopRecording);

  function togglePlayback(item) {
    if (state.playingRecording && state.playingRecording.item === item) { stopPlayback(); return; }
    stopPlayback();
    var audio = new Audio(item.audio);
    audio.onended = function () { stopPlayback(); };
    audio.play().catch(function () { showHomeToast(t('cantPlayRec')); });
    state.playingRecording = { item: item, audio: audio };
    recordPlayBarEl.classList.remove('hidden');
  }
  function stopPlayback() {
    if (state.playingRecording) {
      try { state.playingRecording.audio.pause(); } catch (e) { /* ignore */ }
      state.playingRecording = null;
    }
    recordPlayBarEl.classList.add('hidden');
  }
  document.getElementById('btnStopPlayback').addEventListener('click', stopPlayback);
  document.getElementById('btnDeleteRecording').addEventListener('click', function () {
    if (!state.playingRecording) return;
    var item = state.playingRecording.item;
    var idx = state.recordings.indexOf(item);
    stopPlayback();
    if (idx !== -1) {
      state.recordings.splice(idx, 1);
      pushUndo({ type: 'delete-recording', item: item, index: idx });
      saveMarkups();
      showHomeToast(t('recDeleted'));
      render();
    }
  });

  // ---------- attached photos (image sub-tool) ----------
  var imageViewerEl = document.getElementById('imageViewer');
  var imageViewerImgEl = document.getElementById('imageViewerImg');

  function openImagePickerAt(wx, wy) {
    state.pendingImagePoint = { x: wx, y: wy };
    document.getElementById('imageInput').click();
  }
  document.getElementById('imageInput').addEventListener('change', function (ev) {
    var f = ev.target.files && ev.target.files[0];
    ev.target.value = '';
    if (!f || !state.pendingImagePoint) return;
    var point = state.pendingImagePoint;
    var reader = new FileReader();
    reader.onload = function () {
      var img = new Image();
      img.onload = function () {
        // downscale so the stored note stays small (max 480px, JPEG 0.75)
        var max = 480, sc = Math.min(1, max / Math.max(img.width, img.height));
        var cv = document.createElement('canvas');
        cv.width = Math.max(1, Math.round(img.width * sc));
        cv.height = Math.max(1, Math.round(img.height * sc));
        cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
        var item = { x: point.x, y: point.y, data: cv.toDataURL('image/jpeg', 0.75) };
        state.images.push(item);
        pushUndo({ type: 'add-image', item: item });
        saveMarkups();
        state.pendingImagePoint = null;
        render();
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(f);
  });
  function openImageViewer(item) {
    state.currentImage = item;
    imageViewerImgEl.src = item.data;
    imageViewerEl.classList.remove('hidden');
  }
  function closeImageViewer() {
    imageViewerEl.classList.add('hidden');
    state.currentImage = null;
  }
  document.getElementById('btnCloseImage').addEventListener('click', closeImageViewer);
  document.getElementById('btnDeleteImage').addEventListener('click', function () {
    if (!state.currentImage) return;
    var item = state.currentImage;
    var idx = state.images.indexOf(item);
    closeImageViewer();
    if (idx !== -1) {
      state.images.splice(idx, 1);
      pushUndo({ type: 'delete-image', item: item, index: idx });
      saveMarkups();
      showHomeToast(t('imageDeleted'));
      render();
    }
  });

  // --- measurement unit (the drawing's base unit; distances display in meters) ---
  function setMeasureUnit(u) {
    settings.measureUnit = u;
    saveSettings();
    document.querySelectorAll('#unitPicker .unit-btn').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-unit') === u);
    });
    updateUnitChip();
    if (state.measurePts.length >= 2) {
      measureLabel.textContent = t('distContinue', { d: fmtDist(state.measureTotal) });
    } else if (state.dimensions.length > 0) {
      measureLabel.textContent = t('dimIs', { d: fmtDist(state.dimensions[state.dimensions.length - 1].dist) });
    }
    render();
  }
  document.querySelectorAll('#unitPicker .unit-btn').forEach(function (b) {
    b.addEventListener('click', function () { setMeasureUnit(b.getAttribute('data-unit')); });
  });
  // mark the saved unit as active on load
  document.querySelectorAll('#unitPicker .unit-btn').forEach(function (b) {
    b.classList.toggle('active', b.getAttribute('data-unit') === settings.measureUnit);
  });
  updateUnitChip();

  // ---------- v1.8.10: unit chip + More sheet ----------
  // The unit picker still auto-shows while measuring (existing behaviour,
  // covered by test-tools) — the compact unit chip collapses it with one
  // tap so the bottom stack stays slim, and reopens it with another tap.
  var unitPickerCollapsed = false;
  function updateUnitPickerVisibility() {
    var measuring = (state.tool === 'measure' || state.tool === 'cablemeasure' || state.tool === 'dimension');
    document.getElementById('unitPicker').classList.toggle('hidden', !(measuring && !unitPickerCollapsed));
    document.getElementById('btnUnitChip').classList.toggle('hidden', !measuring);
    updateUnitChip();
  }
  function updateUnitChip() {
    var chip = document.getElementById('btnUnitChip');
    if (!chip) return;
    var sym = { m: 'm', mm: 'mm', cm: 'cm', ft: 'ft', in: 'in' }[settings.measureUnit] || 'm';
    chip.textContent = sym;
    chip.classList.toggle('active', !document.getElementById('unitPicker').classList.contains('hidden'));
  }
  function openMoreSheet() { document.getElementById('moreSheet').classList.add('open'); }
  function closeMoreSheet() { document.getElementById('moreSheet').classList.remove('open'); }

  // NOTE: the parameter is named `tool`, not `t` — `t()` is the translate
  // function, and a parameter named `t` would shadow it.
  function setTool(tool) {
    if (tool === state.tool) tool = null;
    // clear the previous tool's transient state — v1.8.9: switching
    // tools clears only the cable HIGHLIGHT refs (session-only). The
    // report list and its total survive: they are per-file data, and
    // wiping them on a tool switch would defeat the report.
    state.measureMode = false;
    state.measurePts = [];
    state.measureTotal = 0;
    state.cableMeasured = [];
    clearCablePreview();
    measureLabel.textContent = '';
    state.dimPending = null;
    state.currentStroke = null;
    state.pendingArrow = null;
    state.pendingBox = null;
    state.editMoveArmed = false;
    state.editDrag = null;
    state.editSub = null;
    state.editFirst = null;
    state.editTapPoint = null;
    if (state.tool === 'edit') { state.selected = null; hideEditBar(); }
    closeNoteSheet();
    if (state.recording) stopRecording();
    state.tool = tool;
    if (tool === 'measure') {
      state.measureMode = true;
      measureLabel.textContent = t('tapFirstPoint');
    }
    if (tool === 'cablemeasure') {
      // v1.8.9: coming back to the tool shows the report total again
      measureLabel.textContent = state.cableReport.length ? cableTotalLabel() : t('tapCable');
    }
    // v1.8.10: the hint line names the active tool for every tool — Draw
    // and Edit had no hint before (the line stayed empty).
    if (tool === 'dimension') measureLabel.textContent = t('hintDim');
    if (tool === 'draw') measureLabel.textContent = t('hintDraw');
    if (tool === 'edit') measureLabel.textContent = t('hintEdit');
    if (tool === 'annotate') {
      document.getElementById('annotateBar').classList.remove('hidden');
      setAnnotateSub(state.annotateSub || 'text');
    } else {
      document.getElementById('annotateBar').classList.add('hidden');
    }
    // unit picker shows only while measuring, cable-measuring or dimensioning
    // (existing behaviour, covered by test-tools). v1.8.10: the compact unit
    // chip collapses it with one tap so the bottom stack stays slim.
    if (!(tool === 'measure' || tool === 'cablemeasure' || tool === 'dimension')) unitPickerCollapsed = false;
    updateUnitPickerVisibility();
    document.getElementById('btnAnnotate').classList.toggle('active', tool === 'annotate');
    document.getElementById('btnDraw').classList.toggle('active', tool === 'draw');
    document.getElementById('btnEdit').classList.toggle('active', tool === 'edit');
    document.getElementById('btnMeasure').classList.toggle('active', tool === 'measure');
    document.getElementById('btnCableMeasure').classList.toggle('active', tool === 'cablemeasure');
    document.getElementById('btnDimension').classList.toggle('active', tool === 'dimension');
    // v1.8.10: the More button is highlighted while a More-sheet tool is active
    document.getElementById('btnMore').classList.toggle('active', tool === 'annotate' || tool === 'draw' || tool === 'edit');
    // picking any tool closes the More sheet (its rows call setTool)
    closeMoreSheet();
    updateDrawPalette();
    document.getElementById('btnClearMeasure').classList.toggle('hidden', tool !== 'measure' && tool !== 'cablemeasure');
    document.getElementById('btnCableReport').classList.toggle('hidden', tool !== 'cablemeasure');
    render();
  }

  // The draw color palette shows for the Draw tool and for the Sketch
  // sub-tool inside Annotation (where it floats above the annotate bar).
  function updateDrawPalette() {
    var show = state.tool === 'draw' ||
      (state.tool === 'annotate' && state.annotateSub === 'sketch');
    var pal = document.getElementById('drawPalette');
    pal.classList.toggle('hidden', !show);
    pal.classList.toggle('above-annotate', state.tool === 'annotate' && state.annotateSub === 'sketch');
  }

  // Annotation hints are resolved through t() at call time (not a static
  // object): switching language must change the hint immediately, even
  // when the annotate tool is already active.
  function setAnnotateSub(sub) {
    state.annotateSub = sub;
    document.querySelectorAll('#annotateBar .sub-btn').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-sub') === sub);
    });
    measureLabel.textContent = t('hint' + sub.charAt(0).toUpperCase() + sub.slice(1));
    updateDrawPalette();
    render();
  }
  document.querySelectorAll('#annotateBar .sub-btn').forEach(function (b) {
    b.addEventListener('click', function () { setAnnotateSub(b.getAttribute('data-sub')); });
  });
  document.getElementById('btnAnnotate').addEventListener('click', function () {
    if (!state.doc) { showInfo(t('openFirstNote')); return; }
    setTool('annotate');
  });
  document.getElementById('btnDraw').addEventListener('click', function () {
    if (!state.doc) { showInfo(t('openFirstDraw')); return; }
    setTool('draw');
  });
  document.getElementById('btnEdit').addEventListener('click', function () {
    if (!state.doc) { showInfo(t('openFirstEdit')); return; }
    setTool('edit');
  });
  document.getElementById('btnDimension').addEventListener('click', function () {
    if (!state.doc) { showInfo(t('openFirstDim')); return; }
    setTool('dimension');
  });
  // v1.8.10: More sheet toggle + close button, and the unit chip (one tap
  // collapses/reopens the unit picker while measuring).
  document.getElementById('btnMore').addEventListener('click', function () {
    var s = document.getElementById('moreSheet');
    if (s.classList.contains('open')) closeMoreSheet(); else openMoreSheet();
  });
  document.getElementById('btnCloseMore').addEventListener('click', closeMoreSheet);
  document.getElementById('btnUnitChip').addEventListener('click', function () {
    unitPickerCollapsed = !unitPickerCollapsed;
    updateUnitPickerVisibility();
  });

  // ---------- settings UI ----------
  function applySettingsUI() {
    document.querySelectorAll('#bgChoices .bg-choice').forEach(function (b) {
      b.classList.toggle('selected', b.getAttribute('data-bg') === settings.bg);
    });
    document.getElementById('optLineweight').checked = settings.lineweight;
    document.getElementById('optFastRender').checked = settings.fastRender;
    document.getElementById('optFitAll').checked = settings.fitAll;
    document.getElementById('optShowGiantLoops').checked = settings.showGiantLoops;
    document.getElementById('versionLabel').textContent = t('currentVersion', { v: APP_VERSION.version });
    refreshCacheSizeLabel();
  }
  // Language picker in Settings (v1.8.1): العربية / English / Français.
  // Applies immediately — no restart — via applyLanguage().
  document.querySelectorAll('#langChoices .lang-choice').forEach(function (b) {
    b.addEventListener('click', function () { setLanguage(b.getAttribute('data-lang')); });
  });
  document.querySelectorAll('#bgChoices .bg-choice').forEach(function (b) {
    b.addEventListener('click', function () {
      settings.bg = b.getAttribute('data-bg');
      settings.bgChosen = true;
      saveSettings();
      applySettingsUI();
      if (state.doc) buildLayersPanel();
      render();
    });
  });
  document.getElementById('optLineweight').addEventListener('change', function (ev) {
    settings.lineweight = ev.target.checked;
    saveSettings();
    render();
  });
  document.getElementById('optFastRender').addEventListener('change', function (ev) {
    settings.fastRender = ev.target.checked;
    saveSettings();
    render();
  });
  document.getElementById('optFitAll').addEventListener('change', function (ev) {
    settings.fitAll = ev.target.checked;
    saveSettings();
    if (state.doc) fitView('full');
  });
  document.getElementById('optShowGiantLoops').addEventListener('change', function (ev) {
    settings.showGiantLoops = ev.target.checked;
    saveSettings();
    render();
  });
  document.getElementById('btnTheme').addEventListener('click', function () {
    settings.bg = settings.bg === 'black' ? 'white' : settings.bg === 'white' ? 'beige' : 'black';
    settings.bgChosen = true;
    saveSettings();
    applySettingsUI();
    if (state.doc) buildLayersPanel();
    render();
  });

  // ---------- in-app updates ----------
  // The app checks GitHub Releases for a newer version and offers a one-tap
  // download from inside the app. The repo must be public for the check to
  // work without a login. Keep APP_VERSION in sync with www/version.json.
  var APP_VERSION = { version: '1.8.21', code: 57 };
  var UPDATE_API = 'https://api.github.com/repos/simocelo99-prog/sc-fast-view/releases/latest';
  var pendingUpdateUrl = '';
  var pendingUpdateTag = '';

  function parseReleaseCode(tag) {
    if (!tag) return 0;
    var m = String(tag).match(/v?(\d+)/);
    return m ? parseInt(m[1], 10) : 0;
  }
  function checkForUpdates(manual) {
    var controller = new AbortController();
    var timer = setTimeout(function () { controller.abort(); }, 20000);
    fetch(UPDATE_API, { signal: controller.signal, headers: { 'Accept': 'application/vnd.github+json' } })
      .then(function (res) {
        clearTimeout(timer);
        if (!res.ok) throw new Error('no release');
        return res.json();
      })
      .then(function (rel) {
        var code = parseReleaseCode(rel.tag_name);
        if (code > APP_VERSION.code) {
          var apk = null;
          (rel.assets || []).forEach(function (a) {
            if (/\.apk$/i.test(a.name)) apk = a;
          });
          pendingUpdateUrl = apk ? apk.browser_download_url : rel.html_url;
          pendingUpdateTag = rel.tag_name || '';
          // إشعار صغير فقط (سناكبار) — من غير بانر كبير ومن غير توست تاني
          document.getElementById('updateText').textContent =
            t('updateAvailable', { tag: pendingUpdateTag });
          document.getElementById('updateBanner').classList.remove('hidden');
        } else if (manual) {
          showHomeToast(t('upToDate', { v: APP_VERSION.version }));
        }
      })
      .catch(function () {
        if (manual) showHomeToast(t('updateCheckFail'));
      });
  }
  document.getElementById('btnUpdate').addEventListener('click', function () {
    if (pendingUpdateUrl) window.open(pendingUpdateUrl, '_blank');
  });
  document.getElementById('btnDismissUpdate').addEventListener('click', function () {
    document.getElementById('updateBanner').classList.add('hidden');
  });
  document.getElementById('btnCheckUpdate').addEventListener('click', function () {
    checkForUpdates(true);
  });
  // v1.8.11: clear the geometry cache (saved copies for fast opening).
  // Only the cache is touched — the file library, markups and the
  // measurement reports stay exactly as they are.
  document.getElementById('btnClearFileCache').addEventListener('click', function () {
    geomCacheClear().then(function () {
      showHomeToast(t('cacheCleared'));
      refreshCacheSizeLabel();
    });
  });

  // ---------- splash screen (v1.8.5) ----------
  // Shows once at launch for ~1.5s, then fades. It is only an overlay:
  // the app initializes underneath, so nothing is delayed — hiding it
  // just reveals the already-ready home screen. Our branding only:
  // the SC Fast View artwork, the app name and a short tagline.
  function hideSplash() {
    var s = document.getElementById('splash');
    if (!s) return;
    s.classList.add('hide');
    setTimeout(function () { s.classList.add('done'); }, 500);
  }

  // ---------- side drawer menu (v1.8.5) ----------
  // Slide-in menu from the start side (right in RTL Arabic, left in
  // LTR English/French), like the reference screenshot's pattern —
  // but with OUR items only: files, settings, about, language and
  // update check. No login/upgrade/earn items: this app has none.
  function openDrawer() {
    var d = document.getElementById('drawer');
    if (!d) return;
    // highlight the item for the screen we are on
    if (typeof document.querySelectorAll === 'function') {
      document.querySelectorAll('.drawer-item').forEach(function (b) {
        var a = b.getAttribute('data-drawer');
        b.classList.toggle('active', a === state.screen ||
          (a === 'settings' && state.screen === 'settings'));
      });
    }
    d.classList.add('open');
    var o = document.getElementById('drawerOverlay');
    if (o) o.classList.add('open');
  }
  function closeDrawer() {
    var d = document.getElementById('drawer');
    if (d) d.classList.remove('open');
    var o = document.getElementById('drawerOverlay');
    if (o) o.classList.remove('open');
  }
  function scrollSettingsTo(key) {
    // scroll the settings group with this data-i18n key into view
    setTimeout(function () {
      if (typeof document.querySelectorAll !== 'function') return;
      var els = document.querySelectorAll('[data-i18n="' + key + '"]');
      for (var i = 0; i < els.length; i++) {
        var el = els[i];
        if (el.closest && el.closest('#screenSettings')) {
          if (typeof el.scrollIntoView === 'function') el.scrollIntoView({ behavior: 'smooth', block: 'start' });
          break;
        }
      }
    }, 60);
  }
  function drawerAction(action) {
    closeDrawer();
    if (action === 'home') showScreen('home');
    else if (action === 'settings') showScreen('settings');
    else if (action === 'about') { showScreen('settings'); scrollSettingsTo('groupAbout'); }
    else if (action === 'language') { showScreen('settings'); scrollSettingsTo('groupLanguage'); }
    else if (action === 'report') { showScreen('viewer'); openReportSheet(); }
    else if (action === 'update') checkForUpdates(true);
  }
  if (typeof document.querySelectorAll === 'function') {
    document.querySelectorAll('.btnMenu').forEach(function (b) {
      b.addEventListener('click', openDrawer);
    });
    document.querySelectorAll('.drawer-item').forEach(function (b) {
      b.addEventListener('click', function () { drawerAction(b.getAttribute('data-drawer')); });
    });
  }
  var btnCloseDrawerEl = document.getElementById('btnCloseDrawer');
  if (btnCloseDrawerEl) btnCloseDrawerEl.addEventListener('click', closeDrawer);
  var drawerOverlayEl = document.getElementById('drawerOverlay');
  if (drawerOverlayEl) drawerOverlayEl.addEventListener('click', closeDrawer);

  // ---------- init ----------
  applyLanguage(); // sets lang/dir + all static labels before first paint
  applySettingsUI();
  updateUndoButtons();
  openDB().then(function () { loadLibrary(); cacheWasmEngine(); });
  showScreen('home');
  checkForUpdates(false);
  checkIntentFile(); // open a DWG/DXF shared with the app from another app
  setTimeout(hideSplash, 1500); // splash fades ~1.5s after launch

  // Debug handle for automated checks (harmless in production).
  window.__scfv = {
    state: state, setTool: setTool, setAnnotateSub: setAnnotateSub, handleTap: handleTap,
    translateEntity: translateEntity, doUndo: doUndo, doRedo: doRedo, pushUndo: pushUndo,
    loadDoc: loadDoc, render: render, saveMarkups: saveMarkups, loadMarkups: loadMarkups,
    togglePlayback: togglePlayback, openImageViewer: openImageViewer,
    startRecordingAt: startRecordingAt, setMeasureUnit: setMeasureUnit,
    checkIntentFile: checkIntentFile, loadDWG: loadDWG, loadDXF: loadDXF, ensureSearchIndex: ensureSearchIndex,
    entityBounds: entityBounds, isTooSmall: isTooSmall, requestRender: requestRender,
    giantThreshold: giantThreshold,
    showFileInfo: showFileInfo, closeInfoSheet: closeInfoSheet, buildInfoSheet: buildInfoSheet,
    drawTinyPixels: drawTinyPixels, cssToRgb: cssToRgb, fitView: fitView,
    setLanguage: setLanguage, applyLanguage: applyLanguage, t: t, settings: settings,
    isLayersPanelDirty: function () { return layersPanelDirty; },
    editGeom: editGeom, setEditSub: setEditSub, applyGeomEdit: applyGeomEdit,
    openDrawer: openDrawer, closeDrawer: closeDrawer, drawerAction: drawerAction,
    hideSplash: hideSplash, buildFlatLeaves: buildFlatLeaves,
    nearestCable: nearestCable, cableLength: cableLength,
    nearestCablePoint: nearestCablePoint, closestPointOnEntity: closestPointOnEntity,
    updateCablePreview: updateCablePreview, clearCablePreview: clearCablePreview,
    buildReportText: buildReportText, openReportSheet: openReportSheet,
    closeReportSheet: closeReportSheet, buildReportSheet: buildReportSheet,
    shareCableReport: shareCableReport, clearCableReport: clearCableReport,
    loadCableReport: loadCableReport, saveCableReport: saveCableReport,
    cableTypeLabel: cableTypeLabel, cableReportTotal: cableReportTotal,
    openMoreSheet: openMoreSheet, closeMoreSheet: closeMoreSheet,
    updateUnitChip: updateUnitChip, updateUnitPickerVisibility: updateUnitPickerVisibility,
    effectiveAci: effectiveAci,
    docColorCounts: docColorCounts, cableTotalLabel: cableTotalLabel,
    buildLayersPanel: buildLayersPanel, UTP_ACI: UTP_ACI, FIBER_ACI: FIBER_ACI,
    sha256Hex: sha256Hex, geomCacheGet: geomCacheGet, geomCachePut: geomCachePut,
    geomCacheDelete: geomCacheDelete, geomCacheClear: geomCacheClear,
    geomCacheSize: geomCacheSize, geomCacheEnforceCap: geomCacheEnforceCap,
    refreshCacheSizeLabel: refreshCacheSizeLabel,
    flatLeaves: function () { if (flatDirty || !flatLeaves) buildFlatLeaves(); return flatLeaves; },
    isFlatDirty: function () { return flatDirty; },
    // V199: spatial-index accessors for the test suite (test-v197.mjs) —
    // same debug-handle pattern as buildFlatLeaves/drawTinyPixels above.
    flatOps: function () { if (flatDirty || !flatLeaves) buildFlatLeaves(); return flatOps; },
    spatialIndex: function () { return spatialIndex; },
    buildSpatialIndex: buildSpatialIndex, querySpatialIndex: querySpatialIndex
  };
})();
