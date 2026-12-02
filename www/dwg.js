/* SC Fast View — DWG loader.
   Uses @mlightcad/libredwg-web 0.9.4 (LibreDWG compiled to WebAssembly).
   Files live in www/libredwg/ (wrapper + glue + .wasm, all local, no CDN):
     libredwg-web.js   — dist ESM wrapper (its "../wasm/..." import was
                         rewritten to "./libredwg-glue.js")
     libredwg-glue.js  — Emscripten glue (wasm/libredwg-web.js)
     libredwg-web.wasm — 7.5 MB, fetched only when a DWG is opened.
   API (per the installed 0.9.4 README / lib/libredwg.d.ts):
     LibreDwg.create() -> instance (singleton)
     dwg_read_data(arrayBuffer, Dwg_File_Type.DWG) -> Dwg_Data pointer
     convertEx(ptr) -> { database: DwgDatabase, stats: { unknownEntityCount } }
     dwg_free(ptr)
   All angles in DwgDatabase are in RADIANS (confirmed in the package's
   svgConverter: INSERT rotation is converted with * (180/Math.PI), and
   ARC angles are used directly with Math.cos/sin). The app expects degrees,
   so rotations are converted here.
   Exposes window.DWG = { open(arrayBuffer) -> Promise<doc> } where doc has
   the exact shape dxf.js produces: {entities, layers, layerMap, bounds}.
   Entity types match app.js: line, polyline, circle, text, point, group.
   Colors are ACI numbers so DXF.aciColor() resolves them like the DXF path.
   Not supported (skipped, counted in doc.dwgStats.skipped): DIMENSION,
   XLINE, RAY, IMAGE, LEADER, TABLE, etc. MULTILEADER maps to a text leaf
   (contentType 2 = MTEXT) plus its leader-line polylines; block-content
   multileaders (contentType 1) are skipped. SOLID / TRACE /
   3DFACE map to closed fill polylines; a solid-filled HATCH maps to its
   boundary outlines plus one fill leaf (outer loop + holes, evenodd).
   Pattern-filled HATCHes keep outlines only.
   Block entities are stored relative to the block base point in the file,
   same convention as dxf.js and the package's own SVG converter, so the
   base point is NOT subtracted on INSERT (matches dxf.js behaviour). */
(function (root) {
  'use strict';

  var loadPromise = null;
  var FileTypeDWG = 0; // Dwg_File_Type.DWG

  // Read the cached DWG engine (saved in the app's storage by an earlier
  // version). Resolves null when there is no cache yet — never rejects.
  function getCachedWasm() {
    return new Promise(function (resolve) {
      try {
        var req = indexedDB.open('scfastview');
        req.onsuccess = function () {
          try {
            var db = req.result;
            if (!db.objectStoreNames.contains('wasm')) { resolve(null); return; }
            var get = db.transaction('wasm', 'readonly').objectStore('wasm').get('libredwg-web.wasm');
            get.onsuccess = function () {
              resolve(get.result && get.result.data ? get.result.data : null);
            };
            get.onerror = function () { resolve(null); };
          } catch (e) { resolve(null); }
        };
        req.onerror = function () { resolve(null); };
      } catch (e) { resolve(null); }
    });
  }

  // The DWG engine as a release asset: used only when the app has no cached
  // engine and no bundled one (small APK). Same file in every release.
  var WASM_RELEASE_URL = 'https://github.com/simocelo99-prog/sc-fast-view/releases/latest/download/libredwg-web.wasm';

  // Save downloaded engine bytes into the app's storage (best effort).
  function putCachedWasm(buf) {
    try {
      var req = indexedDB.open('scfastview');
      req.onsuccess = function () {
        try {
          var db = req.result;
          if (!db.objectStoreNames.contains('wasm')) return;
          db.transaction('wasm', 'readwrite').objectStore('wasm')
            .put({ name: 'libredwg-web.wasm', data: buf, size: buf.byteLength, savedAt: Date.now() });
        } catch (e) { /* ignore */ }
      };
    } catch (e) { /* ignore */ }
  }

  // Download the engine once from the release (only for a fresh install of
  // a small APK, or when the cache missed). Returns ArrayBuffer or null.
  function downloadWasmEngine() {
    return fetch(WASM_RELEASE_URL).then(function (res) {
      if (!res.ok) return null;
      return res.arrayBuffer();
    }).then(function (buf) {
      if (buf) putCachedWasm(buf);
      return buf;
    }).catch(function () { return null; });
  }

  function createFromBytes(mod, bytes) {
    return mod.createModule({ wasmBinary: bytes }).then(function (inst) {
      return mod.LibreDwg.createByWasmInstance(inst);
    });
  }

  // 1) cached engine, 2) bundled file, 3) download once from the release.
  function tryCreate(mod, bytes) {
    var chain = bytes
      ? createFromBytes(mod, bytes).catch(function () { return mod.LibreDwg.create(); })
      : mod.LibreDwg.create();
    return chain.catch(function () {
      return downloadWasmEngine().then(function (dl) {
        if (!dl) throw new Error('تعذّر تحميل محرك DWG — اتأكد من النت وحاول تاني');
        return createFromBytes(mod, dl);
      });
    });
  }

  function loadLib() {
    if (loadPromise) return loadPromise;
    loadPromise = import('./libredwg/libredwg-web.js').then(function (mod) {
      FileTypeDWG = mod.Dwg_File_Type.DWG;
      return getCachedWasm().then(function (bytes) { return tryCreate(mod, bytes); });
    });
    return loadPromise;
  }

  function rad2deg(r) { return (r * 180) / Math.PI; }
  function num(v, d) {
    var n = parseFloat(v);
    return isNaN(n) ? (d === undefined ? 0 : d) : n;
  }

  // ---- geometry helpers (same math as dxf.js) ----
  function bulgePoints(x1, y1, x2, y2, bulge) {
    var pts = [];
    if (!bulge || Math.abs(bulge) < 1e-6) return pts;
    var dx = x2 - x1, dy = y2 - y1;
    var chord = Math.hypot(dx, dy);
    if (chord < 1e-9) return pts;
    var theta = 4 * Math.atan(bulge);
    // Radius is always positive: a signed r (negative for a negative
    // bulge) reflected the arc through its centre to the far side.
    var r = Math.abs(chord / (2 * Math.sin(theta / 2)));
    if (!isFinite(r) || r <= 0) return pts;
    var mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
    var h = Math.sqrt(Math.max(0, r * r - (chord / 2) * (chord / 2)));
    var px = -dy / chord, py = dx / chord;
    var sign = bulge > 0 ? 1 : -1;
    var cx = mx - sign * h * px;
    var cy = my - sign * h * py;
    var a1 = Math.atan2(y1 - cy, x1 - cx);
    var a2 = Math.atan2(y2 - cy, x2 - cx);
    var sweep = a2 - a1;
    // The arc subtends exactly |theta| at the centre: the minor arc
    // when |theta| <= PI, the major arc (same endpoints, opposite
    // direction) when |theta| > PI. The old code forced the major arc
    // for every bulge (sweep += 2PI), drawing each bulged segment as a
    // giant balloon hundreds of units from its chord.
    if (sweep <= -Math.PI) sweep += Math.PI * 2;
    else if (sweep > Math.PI) sweep -= Math.PI * 2;
    if (Math.abs(theta) > Math.PI) sweep += (sweep > 0 ? -Math.PI * 2 : Math.PI * 2);
    var n = Math.max(4, Math.min(32, Math.ceil(Math.abs(sweep) / (Math.PI / 16))));
    for (var i = 1; i < n; i++) {
      var a = a1 + (sweep * i) / n;
      pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
    return pts;
  }

  function arcPointsRad(cx, cy, r, a1, a2) {
    if (a2 < a1) a2 += Math.PI * 2;
    var sweep = a2 - a1;
    var n = Math.max(8, Math.min(64, Math.ceil(Math.abs(sweep) / (Math.PI / 16))));
    var pts = [];
    for (var i = 0; i <= n; i++) {
      var a = a1 + (sweep * i) / n;
      pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
    return pts;
  }

  function ellipsePoints(cx, cy, mx, my, ratio, t1, t2) {
    var majorLen = Math.hypot(mx, my);
    if (majorLen < 1e-9) return [];
    var ux = mx / majorLen, uy = my / majorLen;
    var vx = -uy, vy = ux;
    var minorLen = majorLen * ratio;
    if (t2 < t1) t2 += Math.PI * 2;
    var sweep = t2 - t1;
    var n = Math.max(8, Math.min(64, Math.ceil(Math.abs(sweep) / (Math.PI / 16))));
    var pts = [];
    for (var i = 0; i <= n; i++) {
      var t = t1 + (sweep * i) / n;
      var x = cx + majorLen * Math.cos(t) * ux + minorLen * Math.sin(t) * vx;
      var y = cy + majorLen * Math.cos(t) * uy + minorLen * Math.sin(t) * vy;
      pts.push([x, y]);
    }
    return pts;
  }

  // de Boor evaluation of a B-spline (used for SPLINE without fit points).
  function deBoor(pts, knots, degree, t, weights) {
    var n = pts.length - 1, p = degree;
    var k = p;
    while (k < n && t >= knots[k + 1]) k++;
    var d = [];
    for (var j = 0; j <= p; j++) {
      var pt = pts[k - p + j];
      var w = weights ? num(weights[k - p + j], 1) : 1;
      d.push([pt.x * w, pt.y * w, w]);
    }
    for (var r = 1; r <= p; r++) {
      for (var jj = p; jj >= r; jj--) {
        var i = k - p + jj;
        var denom = knots[i + p - r + 1] - knots[i];
        var a = denom === 0 ? 0 : (t - knots[i]) / denom;
        d[jj][0] = (1 - a) * d[jj - 1][0] + a * d[jj][0];
        d[jj][1] = (1 - a) * d[jj - 1][1] + a * d[jj][1];
        d[jj][2] = (1 - a) * d[jj - 1][2] + a * d[jj][2];
      }
    }
    var wEnd = d[p][2] || 1;
    return [d[p][0] / wEnd, d[p][1] / wEnd];
  }

  function bsplinePoints(controlPoints, degree, knots, weights) {
    var n = controlPoints.length - 1, p = degree;
    if (n < 1) return [];
    if (n < p || !knots || knots.length < n + p + 2) {
      return controlPoints.map(function (pt) { return [pt.x, pt.y]; });
    }
    var t0 = knots[p], t1 = knots[n + 1];
    if (!(t1 > t0)) return controlPoints.map(function (pt) { return [pt.x, pt.y]; });
    var pts = [];
    var SEG = 32;
    for (var i = 0; i <= SEG; i++) {
      var t = t0 + ((t1 - t0) * i) / SEG;
      if (i === SEG) t = t1 - 1e-9; // stay inside the last span
      pts.push(deBoor(controlPoints, knots, p, t, weights));
    }
    return pts;
  }

  // MTEXT format codes (AutoCAD): \C<n>; colour, \f...; font, \H<n>;
  // height, \W<n>; width, \S...; stacking, \Q<n>; oblique, \P paragraph
  // break, \~ non-breaking space, \{ \} literal braces, and { } group
  // braces. parseMText strips the codes and the group braces and returns
  // the display string plus the FIRST inline colour (if any) — the caller
  // applies it to the leaf, because an inline \C6; is the only colour
  // the label has when the entity itself is BYLAYER: B6's
  // "{\C6;B6-N12-TB001}" rendered white with literal braces before this.
  // cleanMText keeps the old string-only shape for existing callers.
  function parseMText(s) {
    var str = String(s || '');
    var color = null;
    // literal \{ \} and \\ first — protect them with placeholders
    str = str.replace(/\\\{/g, '\u0001').replace(/\\\}/g, '\u0002').replace(/\\\\/g, '\u0003');
    str = str.replace(/\\P/g, '\n').replace(/\\~/g, ' ');
    // colour codes: capture the first, strip all
    str = str.replace(/\\C(\d+);/g, function (m, n) { if (color === null) color = parseInt(n, 10); return ''; });
    // any other \X...; code (font, height, width, stacking, oblique...)
    str = str.replace(/\\[A-Za-z][^;]*;/g, '');
    // remaining single-letter codes (\L \O \l \o ...)
    str = str.replace(/\\([A-Za-z])/g, '$1');
    // group braces (unescaped) are formatting only
    str = str.replace(/[{}]/g, '');
    // restore literals
    str = str.replace(/\u0001/g, '{').replace(/\u0002/g, '}').replace(/\u0003/g, '\\');
    return { str: str, color: color };
  }
  function cleanMText(s) {
    return parseMText(s).str;
  }

  // Arabic SHX fonts (XARB.SHX, JADID.SHX) store Arabic text as Latin
  // codes: each code is the Arabic-keyboard position of the ASCII char
  // (the font draws Arabic glyphs for those codes, so DWG FastView shows
  // real Arabic while LibreDWG hands us Latin gibberish like "lkh'R
  // oqvHu"). Decode back to logical-order Arabic so canvas fillText
  // draws the same words. The two fonts differ on 'u': XARB maps it to
  // ء ("خضراء"), JADID to ع ("العربية") — both proven from this file.
  // Only strings made of keyboard codes are decoded, and only for the
  // two Arabic SHX fonts, so genuine Latin labels are untouched.
  var ARABIC_SHX = {
    q: 'ض', w: 'ص', e: 'ث', r: 'ق', t: 'ف', y: 'غ', i: 'ه', o: 'خ', p: 'ح',
    '[': 'ج', ']': 'د',
    a: 'ش', s: 'س', d: 'ي', f: 'ب', g: 'ل', h: 'ا', j: 'ت', k: 'ن', l: 'م',
    ';': 'ك', "'": 'ط',
    z: 'ئ', x: 'ء', c: 'ؤ', v: 'ر', b: 'لا', n: 'ى', m: 'ة', ',': 'و',
    '.': 'ز', '/': 'ظ', ' ': ' '
  };
  function decodeArabicShx(str, font) {
    if (!str) return str;
    var f = String(font || '').toLowerCase();
    if (f !== 'xarb.shx' && f !== 'jadid.shx') return str;
    // Guard: only decode strings that are entirely keyboard-Arabic codes.
    // Digits, braces and parens pass through untouched (they are not in
    // the map) — a label like "طريق بعرض 32 م" is stored as
    // "'vdR fuvQ 32 l" and must decode, digits included (V187: Cabinet
    // had 4 such labels rendering as Latin gibberish because the guard
    // rejected any digit/brace).
    if (!/^[A-Za-z0-9' ,.;:\[\]\/\\\-{}()]+$/.test(str)) return str;
    if (!/[A-Za-z]/.test(str)) return str;
    var out = '';
    for (var i = 0; i < str.length; i++) {
      var ch = str[i], low = ch.toLowerCase();
      if (low === 'u') { out += (f === 'jadid.shx') ? 'ع' : 'ء'; continue; }
      out += (ARABIC_SHX[low] !== undefined) ? ARABIC_SHX[low] : ch;
    }
    return out;
  }

  // HATCH boundary edges, sampled as point lists. The boundary paths
  // carry the visible shape (a building footprint, a road fill...):
  // hatchToGroup renders them as stroked polylines AND, for solid-filled
  // HATCHes, as one fill leaf (outer loop + holes, evenodd). Edge types
  // come from libredwg-web's DwgBoundaryPathEdgeType enum: 1 = Line,
  // 2 = Circular, 3 = Elliptic, 4 = Spline (the converter assigns the
  // numeric values).
  function hatchEdgePoints(edge) {
    if (!edge) return null;
    var t = edge.type;
    if (t === 1 || t === 'Line') {
      if (!edge.start || !edge.end) return null;
      return [[edge.start.x, edge.start.y], [edge.end.x, edge.end.y]];
    }
    if (t === 2 || t === 'Circular') {
      var r = num(edge.radius, 0);
      if (!edge.center || !(r > 0)) return null;
      var a1 = num(edge.startAngle, 0), a2 = num(edge.endAngle, Math.PI * 2);
      // a clockwise arc has the same point set as the counter-clockwise
      // arc from end to start — stroked outlines do not care about direction
      if (edge.isCCW === false) { var tmp = a1; a1 = a2; a2 = tmp; }
      if (Math.abs(a2 - a1) < 1e-9) a2 = a1 + Math.PI * 2; // full circle
      return arcPointsRad(edge.center.x, edge.center.y, r, a1, a2);
    }
    if (t === 3 || t === 'Elliptic') {
      if (!edge.center || !edge.end) return null;
      var vx = edge.end.x - edge.center.x, vy = edge.end.y - edge.center.y;
      if (Math.hypot(vx, vy) < 1e-9) return null;
      var ea1 = num(edge.startAngle, 0), ea2 = num(edge.endAngle, Math.PI * 2);
      if (edge.isCCW === false) { var tmp2 = ea1; ea1 = ea2; ea2 = tmp2; }
      if (Math.abs(ea2 - ea1) < 1e-9) ea2 = ea1 + Math.PI * 2;
      return ellipsePoints(edge.center.x, edge.center.y, vx, vy,
        num(edge.lengthOfMinorAxis, 1), ea1, ea2);
    }
    if (t === 4 || t === 'Spline') {
      if (edge.fitDatum && edge.fitDatum.length >= 2) {
        return edge.fitDatum.map(function (p) { return [p.x, p.y]; });
      }
      if (edge.controlPoints && edge.controlPoints.length >= 2) {
        return bsplinePoints(edge.controlPoints, num(edge.degree, 3), edge.knots, null);
      }
      return null;
    }
    return null;
  }

  function hatchToGroup(e, base, ctx) {
    var paths = e.boundaryPaths || [];
    var items = [];
    var loops = []; // closed point lists, one per boundary path (the fill)
    paths.forEach(function (p) {
      if (!p) return;
      if (p.vertices && p.vertices.length >= 2) {
        var pl = polylineFromVertices(p.vertices, !!p.isClosed, base);
        if (pl) {
          items.push(pl);
          if (pl.points.length >= 3) loops.push(pl.points);
        }
        return;
      }
      // Edges path: keep one stroked item per edge (as before), and join
      // the edge point lists into one loop for the fill. Edges in a path
      // are ordered, so each edge starts where the previous ended — the
      // shared joint is dropped when it duplicates the loop's last point.
      // A path whose edges cannot all be sampled (unknown edge type)
      // contributes its boundaries but no fill loop.
      var loop = [];
      var loopOk = true;
      (p.edges || []).forEach(function (edge) {
        var pts = hatchEdgePoints(edge);
        if (!pts || pts.length < 2) { loopOk = false; return; }
        items.push({
          type: 'polyline', layer: base.layer, color: base.color,
          points: pts, closed: false
        });
        for (var k = 0; k < pts.length; k++) {
          if (k === 0 && loop.length) {
            var lp = loop[loop.length - 1];
            if (Math.abs(pts[0][0] - lp[0]) < 1e-9 && Math.abs(pts[0][1] - lp[1]) < 1e-9) continue;
          }
          loop.push(pts[k]);
        }
      });
      if (loopOk && loop.length >= 3) {
        // drop a closing point that duplicates the first (a full-circle
        // arc and a closed edge chain both end where they started)
        var f0 = loop[0], l0 = loop[loop.length - 1];
        if (Math.abs(l0[0] - f0[0]) < 1e-9 && Math.abs(l0[1] - f0[1]) < 1e-9) loop.pop();
        if (loop.length >= 3) loops.push(loop);
      }
    });
    if (!items.length) {
      ctx.skipped['HATCH:no-boundary'] = (ctx.skipped['HATCH:no-boundary'] || 0) + 1;
      return null;
    }
    // Solid fill only when the file says so (solidFill 1). The converter
    // always sets solidFill (1 SolidFill / 0 PatternFill); an absent
    // value means the source did not declare a solid fill, so no leaf.
    if (e.solidFill === 1 && loops.length) {
      // Largest loop (by area) is the outer boundary; the rest are holes
      // or islands. With the evenodd rule the classification only decides
      // which loop is `points` — separate loops fill either way.
      var best = 0, bestArea = -1;
      loops.forEach(function (lp, idx) {
        var a = 0;
        for (var k = 0; k < lp.length; k++) {
          var q = lp[(k + 1) % lp.length];
          a += lp[k][0] * q[1] - q[0] * lp[k][1];
        }
        a = Math.abs(a) / 2;
        if (a > bestArea) { bestArea = a; best = idx; }
      });
      var holes = [];
      loops.forEach(function (lp, idx) { if (idx !== best) holes.push(lp); });
      var fillLeaf = {
        type: 'polyline', layer: base.layer, color: base.color,
        points: loops[best], closed: true, fill: true
      };
      if (holes.length) fillLeaf.holes = holes;
      items.push(fillLeaf);
    }
    return { type: 'group', layer: base.layer, color: base.color, items: items };
  }

  function polylineFromVertices(verts, closed, base) {
    if (!verts || verts.length < 2) return null;
    var out = [];
    for (var k = 0; k < verts.length - 1; k++) {
      out.push([verts[k].x, verts[k].y]);
      var b = verts[k].bulge || 0;
      if (b) {
        bulgePoints(verts[k].x, verts[k].y, verts[k + 1].x, verts[k + 1].y, b)
          .forEach(function (p) { out.push(p); });
      }
    }
    out.push([verts[verts.length - 1].x, verts[verts.length - 1].y]);
    return {
      type: 'polyline', layer: base.layer, color: base.color,
      points: out, closed: !!closed
    };
  }

  // Same transform rules as dxf.js transformGeometry, plus text rotation
  // is rotated by the insert rotation (dxf.js leaves it unrotated).
  function transformGeometry(g, fn, sx, sy, rotDeg) {
    if (!g) return null;
    var copy = Object.assign({}, g);
    if (g.type === 'line') {
      var a = fn(g.x1, g.y1), b = fn(g.x2, g.y2);
      copy.x1 = a[0]; copy.y1 = a[1]; copy.x2 = b[0]; copy.y2 = b[1];
      return copy;
    }
    // RAY / XLINE (V189): an infinite construction line is stored as
    // origin + unit direction (resolved to a plain line in mapDatabase
    // once the doc bounds are known). Transform the origin as a point
    // and re-derive the direction from a second transformed point, so
    // rotation and non-uniform scale stay correct.
    if (g.type === 'ray' || g.type === 'xline') {
      var o = fn(g.ox, g.oy), d = fn(g.ox + g.dx, g.oy + g.dy);
      var vx = d[0] - o[0], vy = d[1] - o[1];
      var vl = Math.hypot(vx, vy) || 1;
      copy.ox = o[0]; copy.oy = o[1]; copy.dx = vx / vl; copy.dy = vy / vl;
      return copy;
    }
    if (g.type === 'polyline') {
      copy.points = g.points.map(function (p) { return fn(p[0], p[1]); });
      if (g.holes) copy.holes = g.holes.map(function (h) { return h.map(function (p) { return fn(p[0], p[1]); }); });
      return copy;
    }
    if (g.type === 'circle') {
      if (Math.abs(sx - sy) < 1e-6) {
        var c = fn(g.cx, g.cy);
        copy.cx = c[0]; copy.cy = c[1]; copy.r = g.r * Math.abs(sx);
        return copy;
      }
      var pts = arcPointsRad(g.cx, g.cy, g.r, 0, Math.PI * 2).map(function (p) { return fn(p[0], p[1]); });
      return { type: 'polyline', layer: g.layer, color: g.color, points: pts, closed: true };
    }
    if (g.type === 'text') {
      var p = fn(g.x, g.y);
      copy.x = p[0]; copy.y = p[1];
      copy.h = g.h * Math.abs(sx);
      copy.rot = (g.rot || 0) + (rotDeg || 0);
      return copy;
    }
    if (g.type === 'point') {
      var pp = fn(g.x, g.y);
      copy.x = pp[0]; copy.y = pp[1];
      return copy;
    }
    if (g.type === 'group') {
      copy.items = g.items.map(function (it) { return transformGeometry(it, fn, sx, sy, rotDeg); }).filter(Boolean);
      return copy.items.length ? copy : null;
    }
    return null;
  }

  // ---- entity mapping ----
  function colorIndexOf(e) {
    var c = e.colorIndex;
    if (c === undefined || c === null) return 256; // BYLAYER
    return c;
  }

  function mapEntity(e, ctx, depth, stack, inheritLayer) {
    if (!e || !e.type) return null;
    if (e.isVisible === false) return null;
    if (e.isInPaperSpace) return null;
    var ci = colorIndexOf(e);
    if (ci < 0) return null; // layer turned off
    // Layer 0 inside a block inherits the INSERT's layer (AutoCAD rule:
    // entities drawn on layer 0 take on the layer of the block reference
    // they are inserted on — its visibility and its BYLAYER colour).
    // Without this, a block inserted on an OFF layer still drew: VG5's
    // cone symbols live on layer 0 inside "cone blue type B", inserted
    // on "cone 1 blue" (OFF in the file), so DWG FastView hides them
    // while we drew 341,024 cyan dots as solid triangles.
    var effLayer = (e.layer && e.layer !== '0') ? e.layer : (inheritLayer || e.layer || '0');
    var base = { layer: effLayer, color: ci };
    var g;
    switch (e.type) {
      case 'LINE':
        if (!e.startPoint || !e.endPoint) return null;
        return Object.assign(base, {
          type: 'line',
          x1: e.startPoint.x, y1: e.startPoint.y,
          x2: e.endPoint.x, y2: e.endPoint.y
        });
      case 'LWPOLYLINE':
        return polylineFromVertices(e.vertices, (e.flag & 1) === 1, base);
      case 'POLYLINE2D':
        return polylineFromVertices(e.vertices, (e.flag & 1) === 1, base);
      case 'POLYLINE3D':
        if (e.flag & 64) { ctx.skipped['POLYLINE3D(POLYFACE)'] = (ctx.skipped['POLYLINE3D(POLYFACE)'] || 0) + 1; return null; }
        return polylineFromVertices(e.vertices, (e.flag & 1) === 1, base);
      case 'CIRCLE': {
        var r = num(e.radius, 0);
        if (r <= 0 || !e.center) return null;
        return Object.assign(base, { type: 'circle', cx: e.center.x, cy: e.center.y, r: r });
      }
      case 'ARC': {
        var ar = num(e.radius, 0);
        if (ar <= 0 || !e.center) return null;
        return Object.assign(base, {
          type: 'polyline',
          points: arcPointsRad(e.center.x, e.center.y, ar, num(e.startAngle, 0), num(e.endAngle, Math.PI * 2)),
          closed: false
        });
      }
      case 'ELLIPSE': {
        if (!e.center || !e.majorAxisEndPoint) return null;
        var pts = ellipsePoints(
          e.center.x, e.center.y,
          e.majorAxisEndPoint.x, e.majorAxisEndPoint.y,
          num(e.axisRatio, 1), num(e.startAngle, 0), num(e.endAngle, Math.PI * 2)
        );
        if (!pts.length) return null;
        var sweep = num(e.endAngle, Math.PI * 2) - num(e.startAngle, 0);
        return Object.assign(base, {
          type: 'polyline', points: pts,
          closed: Math.abs(Math.abs(sweep) - Math.PI * 2) < 0.01
        });
      }
      case 'SPLINE': {
        var spts = null;
        if (e.fitPoints && e.fitPoints.length >= 2) {
          spts = e.fitPoints.map(function (p) { return [p.x, p.y]; });
        } else if (e.controlPoints && e.controlPoints.length >= 2) {
          spts = bsplinePoints(e.controlPoints, num(e.degree, 3), e.knots, e.weights);
        }
        if (!spts || spts.length < 2) return null;
        return Object.assign(base, {
          type: 'polyline', points: spts, closed: (e.flag & 1) === 1
        });
      }
      case 'TEXT': {
        if (!e.startPoint) return null;
        return Object.assign(base, {
          type: 'text', x: e.startPoint.x, y: e.startPoint.y,
          h: num(e.textHeight, 1) || 1, rot: rad2deg(num(e.rotation, 0)),
          str: decodeArabicShx(String(e.text || ''), (ctx.styleFonts || {})[e.styleName])
        });
      }
      case 'MTEXT': {
        if (!e.insertionPoint) return null;
        var pm = parseMText(e.text);
        var mleaf = Object.assign(base, {
          type: 'text', x: e.insertionPoint.x, y: e.insertionPoint.y,
          h: num(e.textHeight, 1) || 1, rot: rad2deg(num(e.rotation, 0)),
          str: decodeArabicShx(pm.str, (ctx.styleFonts || {})[e.styleName])
        });
        // An inline \C<n>; is the label's real colour (the entity itself
        // is usually BYLAYER): without this, "{\C6;B6-N12-TB001}" drew
        // white (layer 0) instead of magenta.
        if (pm.color !== null) mleaf.color = pm.color;
        return mleaf;
      }
      case 'POINT':
        if (!e.position) return null;
        return Object.assign(base, { type: 'point', x: e.position.x, y: e.position.y });
      // SOLID / TRACE / 3DFACE are filled quads (or triangles when the
      // 4th corner repeats the 3rd — the DWG convention for a triangle).
      // Stored as a closed fill polyline: the renderer paints it in the
      // fill pre-pass, never as a stroked outline. 3DFACE's invis_flags
      // only mark invisible EDGES; the face itself is still filled.
      case 'SOLID':
      case 'TRACE':
      case '3DFACE': {
        var corners = [e.corner1, e.corner2, e.corner3, e.corner4].filter(Boolean);
        if (corners.length < 3) { ctx.skipped[e.type + ':no-corners'] = (ctx.skipped[e.type + ':no-corners'] || 0) + 1; return null; }
        var pts = corners.map(function (c) { return [c.x, c.y]; });
        if (pts.length === 4 && Math.abs(pts[3][0] - pts[2][0]) < 1e-9 && Math.abs(pts[3][1] - pts[2][1]) < 1e-9) pts.pop();
        return Object.assign(base, { type: 'polyline', points: pts, closed: true, fill: true });
      }
      case 'HATCH':
        return hatchToGroup(e, base, ctx);
      case 'INSERT':
        return expandInsert(e, ctx, depth, stack, effLayer);
      case 'MULTILEADER':
        return mapMLeader(e, base, ctx);
      case 'DIMENSION':
        return mapDimension(e, base, ctx, depth, stack, effLayer);
      case 'LEADER': {
        var lv = (e.vertices || []).map(function (v) { return [v.x, v.y]; });
        if (lv.length < 2) {
          ctx.skipped['LEADER:no-vertices'] = (ctx.skipped['LEADER:no-vertices'] || 0) + 1;
          return null;
        }
        var litems = [];
        // Hookline / landing: a short horizontal segment from the last
        // vertex, length = textWidth along horizontalDirection.
        if (e.isHooklineExists && e.textWidth > 0 && e.horizontalDirection) {
          var hd = e.horizontalDirection, hl = Math.hypot(hd.x || 0, hd.y || 0) || 1;
          var ll = lv[lv.length - 1];
          lv.push([ll[0] + (hd.x / hl) * e.textWidth, ll[1] + (hd.y / hl) * e.textWidth]);
        }
        litems.push({ type: 'polyline', layer: base.layer, color: base.color, points: lv, closed: false });
        // Arrowhead at the first vertex (the pointed end), unless the
        // file says it has none. Size = text height when the file gives
        // one, else 2.5 drawing units.
        if (e.isArrowheadEnabled !== false && lv.length >= 2) {
          var ah = (num(e.textHeight, 0) || 0) > 0 ? num(e.textHeight, 0) : 2.5;
          litems.push(dimArrow(lv[0][0], lv[0][1], lv[1][0] - lv[0][0], lv[1][1] - lv[0][1], ah, base));
        }
        return litems.length === 1 ? litems[0] : { type: 'group', layer: base.layer, color: base.color, items: litems };
      }
      case 'RAY':
      case 'XLINE': {
        if (!e.firstPoint || !e.unitDirection) {
          ctx.skipped[e.type + ':no-point'] = (ctx.skipped[e.type + ':no-point'] || 0) + 1;
          return null;
        }
        var rdx = num(e.unitDirection.x, 0), rdy = num(e.unitDirection.y, 0);
        var rdl = Math.hypot(rdx, rdy);
        if (!(rdl > 0)) {
          ctx.skipped[e.type + ':no-direction'] = (ctx.skipped[e.type + ':no-direction'] || 0) + 1;
          return null;
        }
        // Infinite (RAY: half-infinite) construction lines are kept as
        // origin + unit direction here and resolved to ordinary lines
        // spanning the doc-bounds diagonal in mapDatabase, AFTER the
        // bounds are computed — a far-out origin (Cabinet: -2.4M, 2.9M)
        // must never inflate the opening fit.
        return Object.assign(base, { type: e.type === 'RAY' ? 'ray' : 'xline',
          ox: e.firstPoint.x, oy: e.firstPoint.y, dx: rdx / rdl, dy: rdy / rdl });
      }
      case 'OLE2FRAME': {
        if (!e.leftUpPoint || !e.rightDownPoint) {
          ctx.skipped['OLE2FRAME:no-corners'] = (ctx.skipped['OLE2FRAME:no-corners'] || 0) + 1;
          return null;
        }
        var lx = e.leftUpPoint.x, ly = e.leftUpPoint.y, rx = e.rightDownPoint.x, ry = e.rightDownPoint.y;
        // The embedded OLE object itself is not renderable — the frame
        // is the honest maximum.
        return Object.assign(base, { type: 'polyline',
          points: [[lx, ly], [rx, ly], [rx, ry], [lx, ry]], closed: true });
      }
      case 'WIPEOUT': {
        var wpos = e.position, wu = e.uPixel, wv = e.vPixel;
        if (!wpos || !wu || !wv) {
          ctx.skipped['WIPEOUT:no-frame'] = (ctx.skipped['WIPEOUT:no-frame'] || 0) + 1;
          return null;
        }
        // DXF Reference: group 11/12 are the U/V vectors of a single
        // pixel from the insertion point, and the default clip rect is
        // (-0.5,-0.5)..(size-0.5) — so a clip point maps as
        // P = position + (clipX+0.5)*uPixel + (clipY+0.5)*vPixel, which
        // sends the default rect exactly onto the image rectangle.
        var wpath = e.clippingBoundaryPath || [];
        var wpts = [];
        if (wpath.length >= 3) {
          wpts = wpath.map(function (p) {
            var cx = num(p.x, 0) + 0.5, cy = num(p.y, 0) + 0.5;
            return [wpos.x + cx * wu.x + cy * wv.x, wpos.y + cx * wu.y + cy * wv.y];
          });
        } else {
          // No clip path (or clipping off): the whole image rectangle.
          wpts = [[wpos.x, wpos.y], [wpos.x + wu.x, wpos.y + wu.y],
                  [wpos.x + wu.x + wv.x, wpos.y + wu.y + wv.y], [wpos.x + wv.x, wpos.y + wv.y]];
        }
        if (wpts.length < 3) {
          ctx.skipped['WIPEOUT:no-boundary'] = (ctx.skipped['WIPEOUT:no-boundary'] || 0) + 1;
          return null;
        }
        // A wipeout is a background mask, not a fill: the wipeout flag
        // keeps it out of the fill pre-pass (which draws UNDER strokes)
        // and into the separate wipeout pass (app.js, after strokes).
        return Object.assign(base, { type: 'polyline', points: wpts, closed: true, fill: true, wipeout: true });
      }
      case 'MLINE': {
        var mverts = e.vertices || [];
        var mcount = num(e.numberOfLines, 0) || 0;
        if (mverts.length < 2 || mcount < 1) {
          ctx.skipped['MLINE:no-vertices'] = (ctx.skipped['MLINE:no-vertices'] || 0) + 1;
          return null;
        }
        // One polyline per element: the point for element i at vertex v
        // is vertex + miterDirection * segmentParams[0] — the offset is
        // measured ALONG the miter direction (verified numerically on
        // the corpus: ac1032 offsets ±0.75 constant along the miter;
        // the multiline file's vary per vertex because the miter turns
        // at corners). Scale/justification are already baked in. A
        // vertex with no data for this element is skipped for it.
        var mitems = [];
        for (var li = 0; li < mcount; li++) {
          var mpts = [];
          for (var vi = 0; vi < mverts.length; vi++) {
            var mv = mverts[vi];
            if (!mv || !mv.vertex) continue;
            var ml = (mv.lines || [])[li];
            if (!ml || !ml.segmentParams || !ml.segmentParams.length) continue;
            var moff = num(ml.segmentParams[0], 0) || 0;
            var md = mv.miterDirection;
            if (md && (Math.abs(md.x) > 0 || Math.abs(md.y) > 0)) mpts.push([mv.vertex.x + md.x * moff, mv.vertex.y + md.y * moff]);
            else mpts.push([mv.vertex.x, mv.vertex.y]);
          }
          if (mpts.length >= 2) mitems.push({ type: 'polyline', layer: base.layer, color: base.color, points: mpts, closed: false });
        }
        if (!mitems.length) {
          ctx.skipped['MLINE:no-lines'] = (ctx.skipped['MLINE:no-lines'] || 0) + 1;
          return null;
        }
        return mitems.length === 1 ? mitems[0] : { type: 'group', layer: base.layer, color: base.color, items: mitems };
      }
      case 'ACAD_TABLE': {
        // The table's content lives in its *T block, not in the cell
        // fields (converter exposes rows=0, cols=0, empty arrays on
        // every corpus file probed). The block's entities are the
        // table's rendered grid + cell texts in table-local coords
        // (origin at startPoint, y downward negative), so map it as an
        // INSERT of the *T block at startPoint.
        var tname = e.blockRecordHandle && ctx.blockHandles ? ctx.blockHandles[String(e.blockRecordHandle)] : null;
        if (tname && ctx.blocks[tname] && ctx.blocks[tname].entities && ctx.blocks[tname].entities.length) {
          var tins = { type: 'INSERT', name: tname, layer: e.layer, colorIndex: e.colorIndex,
            insertionPoint: e.startPoint || { x: 0, y: 0 }, xScale: 1, yScale: 1, rotation: 0, columnCount: 1, rowCount: 1 };
          var tg = expandInsert(tins, ctx, depth, stack, effLayer);
          if (tg) return tg;
        }
        // Fallback: draw the grid from the row/column size arrays when
        // the file gives them (rows grow downward from startPoint).
        var rH = e.rowHeightArr || [], cW = e.columnWidthArr || [];
        if (rH.length && cW.length && e.startPoint) {
          var titems = [];
          var tx = e.startPoint.x, ty = e.startPoint.y;
          var tW = cW.reduce(function (a, b) { return a + (num(b, 0) || 0); }, 0);
          var tH = rH.reduce(function (a, b) { return a + (num(b, 0) || 0); }, 0);
          var cx0 = tx;
          cW.forEach(function (w) {
            var cw = num(w, 0) || 0;
            titems.push({ type: 'line', layer: base.layer, color: base.color, x1: cx0, y1: ty, x2: cx0, y2: ty - tH });
            cx0 += cw;
          });
          titems.push({ type: 'line', layer: base.layer, color: base.color, x1: cx0, y1: ty, x2: cx0, y2: ty - tH });
          var cy0 = ty;
          rH.forEach(function (h) {
            var ch = num(h, 0) || 0;
            titems.push({ type: 'line', layer: base.layer, color: base.color, x1: tx, y1: cy0, x2: tx + tW, y2: cy0 });
            cy0 -= ch;
          });
          titems.push({ type: 'line', layer: base.layer, color: base.color, x1: tx, y1: cy0, x2: tx + tW, y2: cy0 });
          return { type: 'group', layer: base.layer, color: base.color, items: titems };
        }
        ctx.skipped['ACAD_TABLE:no-block'] = (ctx.skipped['ACAD_TABLE:no-block'] || 0) + 1;
        return null;
      }
      default:
        ctx.skipped[e.type] = (ctx.skipped[e.type] || 0) + 1;
        return null;
    }
  }

  // Multileader raw colours are 32-bit ints from libredwg
  // (dwgColorToMLeaderRawColor): the top byte is the method — 192
  // BYLAYER, 193 BYBLOCK, 194 RGB, 195 ACI (low byte). Decode to an ACI,
  // falling back to the entity colour for BYLAYER/BYBLOCK and for RGB
  // (leaves have no RGB colour path).
  function mleaderAci(raw, fallback) {
    if (raw === undefined || raw === null) return fallback;
    var m = (raw >>> 24) & 255;
    if (m === 195) return raw & 255;
    return fallback;
  }

  // Filled-triangle arrowhead: tip at (tipX,tipY), base toward
  // (dirX,dirY) (the direction from the tip toward the middle of the
  // dimension / toward the leader's next vertex). Size = arrow length.
  function dimArrow(tipX, tipY, dirX, dirY, size, base) {
    var l = Math.hypot(dirX, dirY) || 1;
    var ux = dirX / l, uy = dirY / l;
    var bx = tipX + ux * size, by = tipY + uy * size;
    var px = -uy * (size / 3), py = ux * (size / 3);
    return { type: 'polyline', layer: base.layer, color: base.color,
      points: [[tipX, tipY], [bx + px, by + py], [bx - px, by - py]], closed: true, fill: true };
  }

  // A measurement formatted the way AutoCAD shows it: 2 decimals,
  // trailing zeros stripped (14.271873 -> "14.27", 20.0 -> "20").
  function fmtMeasurement(m) {
    var r = Math.round(m * 100) / 100;
    return String(r);
  }

  // DIMENSION (V189): PRIMARY — expand the associated *D block. The
  // converter's DIMENSION.name is the block name ("*D497"); the block's
  // entities are in absolute WCS coordinates (extension lines, dimension
  // lines with the text gap, SOLID arrowheads, the MTEXT with the file's
  // own formatting, POINTs on Defpoints), so expanding it via
  // expandInsert gives pixel-faithful geometry for ALL dimension types
  // (angular arcs, radius leaders, ordinate leaders) with no
  // reconstruction. FALLBACK (no *D block): build from the definition
  // points / measurement / textPoint.
  function mapDimension(e, base, ctx, depth, stack, effLayer) {
    var dname = e.name ? String(e.name).trim() : '';
    if (dname && ctx.blocks[dname] && ctx.blocks[dname].entities && ctx.blocks[dname].entities.length) {
      var dins = { type: 'INSERT', name: dname, layer: e.layer, colorIndex: e.colorIndex,
        insertionPoint: e.insertionPoint || { x: 0, y: 0 }, xScale: 1, yScale: 1, rotation: 0, columnCount: 1, rowCount: 1 };
      var dg = expandInsert(dins, ctx, depth, stack, effLayer);
      if (dg) return dg;
    }
    return mapDimensionFallback(e, base, ctx);
  }

  function mapDimensionFallback(e, base, ctx) {
    var items = [];
    var defP = e.definitionPoint, s1 = e.subDefinitionPoint1, s2 = e.subDefinitionPoint2, tp = e.textPoint;
    var meas = num(e.measurement, NaN);
    var str = (e.text !== undefined && e.text !== null && String(e.text) !== '') ? String(e.text) : (isFinite(meas) ? fmtMeasurement(meas) : '');
    var ds = (ctx.dimStyles || {})[String(e.styleName || '')] || null;
    var txtH = (ds && ds.txt > 0) ? ds.txt : 2.5;
    var asz = (ds && ds.asz > 0) ? ds.asz : txtH;
    var exe = (ds && ds.exe > 0) ? ds.exe : txtH * 0.25;
    var dt = (num(e.dimensionType, 0) || 0) & 7;
    function dline(x1, y1, x2, y2) { items.push({ type: 'line', layer: base.layer, color: base.color, x1: x1, y1: y1, x2: x2, y2: y2 }); }
    function dtext() {
      if (!str || !tp) return;
      items.push({ type: 'text', layer: base.layer, color: base.color, x: tp.x, y: tp.y, h: txtH, rot: rad2deg(num(e.textRotation, 0)), str: str });
    }
    if (dt === 0 || dt === 1) {
      // Linear / aligned: dim direction u; E2 = definitionPoint,
      // E1 = E2 - measurement*u; extension lines from the definition
      // points to E1/E2 (extended slightly past E by DIMEXE).
      var ux = 0, uy = 0;
      if (dt === 1 && s1 && s2) {
        var dx = s2.x - s1.x, dy = s2.y - s1.y, dl = Math.hypot(dx, dy);
        if (dl > 0) { ux = dx / dl; uy = dy / dl; }
      }
      if (ux === 0 && uy === 0) {
        var ra = num(e.rotationAngle, 0);
        ux = Math.cos(ra); uy = Math.sin(ra);
      }
      var m = isFinite(meas) ? meas : 0;
      if (m === 0 && s1 && s2) m = Math.hypot(s2.x - s1.x, s2.y - s1.y);
      if (defP && m > 0) {
        var e1x = defP.x - ux * m, e1y = defP.y - uy * m;
        var e2x = defP.x, e2y = defP.y;
        dline(e1x, e1y, e2x, e2y);
        items.push(dimArrow(e1x, e1y, ux, uy, asz, base));
        items.push(dimArrow(e2x, e2y, -ux, -uy, asz, base));
        if (s1) {
          var v1x = e1x - s1.x, v1y = e1y - s1.y, v1l = Math.hypot(v1x, v1y) || 1;
          dline(s1.x, s1.y, e1x + (v1x / v1l) * exe, e1y + (v1y / v1l) * exe);
        }
        if (s2) {
          var v2x = e2x - s2.x, v2y = e2y - s2.y, v2l = Math.hypot(v2x, v2y) || 1;
          dline(s2.x, s2.y, e2x + (v2x / v2l) * exe, e2y + (v2y / v2l) * exe);
        }
      }
      dtext();
    } else if (dt === 2 || dt === 5) {
      // Angular: lines from the vertex (definitionPoint) to both
      // definition points. No arc can be reconstructed reliably when
      // the points coincide — the *D block is the only source then.
      if (defP && s1) dline(defP.x, defP.y, s1.x, s1.y);
      if (defP && s2) dline(defP.x, defP.y, s2.x, s2.y);
      dtext();
    } else if (dt === 3) {
      // Diameter: line through the center (definitionPoint) along
      // textPoint-center, length = measurement, arrowheads at both ends.
      if (defP && tp && isFinite(meas) && meas > 0) {
        var ux3 = tp.x - defP.x, uy3 = tp.y - defP.y, ul3 = Math.hypot(ux3, uy3);
        if (ul3 > 0) {
          ux3 /= ul3; uy3 /= ul3;
          var h3 = meas / 2;
          var a3x = defP.x - ux3 * h3, a3y = defP.y - uy3 * h3;
          var b3x = defP.x + ux3 * h3, b3y = defP.y + uy3 * h3;
          dline(a3x, a3y, b3x, b3y);
          items.push(dimArrow(a3x, a3y, ux3, uy3, asz, base));
          items.push(dimArrow(b3x, b3y, -ux3, -uy3, asz, base));
        }
      }
      dtext();
    } else if (dt === 4) {
      // Radius: line center -> A (at distance = measurement along
      // center->textPoint), then A -> textPoint; arrowhead at A.
      if (defP && tp && isFinite(meas) && meas > 0) {
        var ux4 = tp.x - defP.x, uy4 = tp.y - defP.y, ul4 = Math.hypot(ux4, uy4);
        if (ul4 > 0) {
          ux4 /= ul4; uy4 /= ul4;
          var ax4 = defP.x + ux4 * meas, ay4 = defP.y + uy4 * meas;
          dline(defP.x, defP.y, ax4, ay4);
          dline(ax4, ay4, tp.x, tp.y);
          items.push(dimArrow(ax4, ay4, -ux4, -uy4, asz, base));
        }
      }
      dtext();
    } else if (dt === 6) {
      // Ordinate: line from the feature point to the leader end.
      if (s1 && s2) dline(s1.x, s1.y, s2.x, s2.y);
      dtext();
    } else {
      dtext();
    }
    if (!items.length) {
      ctx.skipped['DIMENSION:no-geometry'] = (ctx.skipped['DIMENSION:no-geometry'] || 0) + 1;
      return null;
    }
    return items.length === 1 ? items[0] : { type: 'group', layer: base.layer, color: base.color, items: items };
  }

  // MULTILEADER: text content (contentType 2 = MTEXT) plus its leader
  // lines. B6's box labels ("N12-TB01-C01", "1x1way 7/3.5") are ALL
  // multileaders — 522 of them on this file — and there was no case for
  // them in mapEntity, so DWG FastView showed 522 labels we dropped.
  // contentType 1 (block content) is not handled: the block is referenced
  // by id, not by name, so it cannot be resolved here — counted skipped.
  // Geometry: the leader polyline runs from the arrow point (the
  // vertices) through lastLeaderLinePoint and then the dogleg (a short
  // horizontal landing) to the text's attachment edge; the text itself
  // starts at contentBasePosition (its baseline origin).
  function mapMLeader(e, base, ctx) {
    if (e.contentType !== 2) {
      ctx.skipped['MULTILEADER:contentType-' + e.contentType] = (ctx.skipped['MULTILEADER:contentType-' + e.contentType] || 0) + 1;
      return null;
    }
    var out = [];
    var tc = String(e.textContent || '');
    // Pre-R2007 byte swap (V189): on R2000/R2004 files the converter
    // returns textContent with the bytes of each UTF-16 code unit
    // swapped ("䕌䑁剅" = the bytes of "LEADER"). Repair by extracting
    // the low byte then the high byte of each code unit — NOT a
    // code-unit swap, which yields non-ASCII. Accept the repair only
    // when the result is entirely printable ASCII (0x20-0x7E),
    // non-empty, and the original was not already all-ASCII; TEXT /
    // MTEXT are unaffected (codepage strings). Applied BEFORE
    // parseMText so \P codes in repaired strings are honoured.
    if (tc && !/^[\x00-\x7F]*$/.test(tc)) {
      var repaired = '';
      for (var ri = 0; ri < tc.length; ri++) {
        var cu = tc.charCodeAt(ri);
        repaired += String.fromCharCode(cu & 0xFF, (cu >> 8) & 0xFF);
      }
      repaired = repaired.replace(/\0+$/, '');
      if (repaired && /^[\x20-\x7E]+$/.test(repaired)) tc = repaired;
    }
    if (tc) {
      var pm = parseMText(tc);
      var anchor = e.contentBasePosition || e.textAnchor;
      if (anchor && pm.str) {
        var tleaf = {
          type: 'text', layer: base.layer,
          color: (pm.color !== null ? pm.color : mleaderAci(e.textColor, base.color)),
          x: anchor.x, y: anchor.y,
          h: num(e.textHeight, 1) || 1, rot: rad2deg(num(e.textRotation, 0)),
          str: decodeArabicShx(pm.str, undefined)
        };
        out.push(tleaf);
      }
    }
    var leaderColor = mleaderAci(e.leaderLineColor, base.color);
    (e.leaderSections || []).forEach(function (sec) {
      (sec.leaderLines || []).forEach(function (ln) {
        var pts = (ln.vertices || []).map(function (v) { return [v.x, v.y]; });
        if (sec.lastLeaderLinePointSet && sec.lastLeaderLinePoint) {
          pts.push([sec.lastLeaderLinePoint.x, sec.lastLeaderLinePoint.y]);
        }
        if (sec.doglegVectorSet && sec.doglegVector && sec.doglegLength) {
          var last = pts[pts.length - 1];
          if (last) {
            pts.push([last[0] + sec.doglegVector.x * sec.doglegLength,
              last[1] + sec.doglegVector.y * sec.doglegLength]);
          }
        }
        if (pts.length >= 2) {
          out.push({ type: 'polyline', layer: base.layer, color: leaderColor, points: pts, closed: false });
        }
      });
    });
    if (!out.length) return null;
    return { type: 'group', layer: base.layer, color: base.color, items: out };
  }

  function expandInsert(ins, ctx, depth, stack, inheritLayer) {
    var name = String(ins.name || '').trim();
    var blk = ctx.blocks[name];
    if (!blk || !blk.entities || !blk.entities.length) {
      ctx.skipped['INSERT:' + (name || '?')] = (ctx.skipped['INSERT:' + (name || '?')] || 0) + 1;
      return null;
    }
    if (depth > 8 || stack.indexOf(name) !== -1) {
      ctx.skipped['INSERT:cycle/depth'] = (ctx.skipped['INSERT:cycle/depth'] || 0) + 1;
      return null;
    }
    // Effective layer of this reference: its own layer, or the layer it
    // inherits from an enclosing INSERT when it sits on layer 0.
    var effLayer = inheritLayer || ins.layer || '0';
    var sx = num(ins.xScale, 1) || 1, sy = num(ins.yScale, 1) || 1;
    var rot = num(ins.rotation, 0); // radians
    var rotDeg = rad2deg(rot);
    var cos = Math.cos(rot), sin = Math.sin(rot);
    var ox = ins.insertionPoint ? ins.insertionPoint.x : 0;
    var oy = ins.insertionPoint ? ins.insertionPoint.y : 0;
    var cols = Math.max(1, Math.round(num(ins.columnCount, 1)) || 1);
    var rows = Math.max(1, Math.round(num(ins.rowCount, 1)) || 1);
    var colSp = num(ins.columnSpacing, 0), rowSp = num(ins.rowSpacing, 0);
    var newStack = stack.concat([name]);
    var out = [];
    for (var r = 0; r < rows; r++) {
      for (var c = 0; c < cols; c++) {
        // array offsets along the (rotated) insert X/Y axes
        var ax = ox + (c * colSp) * cos - (r * rowSp) * sin;
        var ay = oy + (c * colSp) * sin + (r * rowSp) * cos;
        blk.entities.forEach(function (be) {
          var g = mapEntity(be, ctx, depth + 1, newStack, effLayer);
          if (!g) return;
          var t = transformGeometry(g, function (x, y) {
            var X = x * sx, Y = y * sy;
            return [ax + X * cos - Y * sin, ay + X * sin + Y * cos];
          }, sx, sy, rotDeg);
          if (t) out.push(t);
        });
      }
    }
    // Block attributes: the wrapper nests the text fields under at.text
    // (convertTextBase object), so the old guard read at.startPoint
    // (undefined) and dropped EVERY attribute — that hid the F1/H1D
    // smart-pole labels. Their position/rotation/height are already in
    // model (WCS) coordinates in the file, so they are used as-is: the
    // INSERT transform must NOT be applied (it would move them ~1000
    // units away). Rendered once, not per array element.
    (ins.attribs || []).forEach(function (at) {
      var a = at && at.text;
      if (!a || !a.text || !a.startPoint) return;
      out.push({
        type: 'text', layer: (at.layer && at.layer !== '0') ? at.layer : effLayer,
        color: colorIndexOf(at), x: a.startPoint.x, y: a.startPoint.y,
        h: num(a.textHeight, 1) || 1, rot: rad2deg(num(a.rotation, 0)),
        str: decodeArabicShx(String(a.text), ctx.styleFonts[a.styleName])
      });
    });
    if (!out.length) return null;
    return {
      type: 'group', layer: effLayer, color: colorIndexOf(ins),
      items: out
    };
  }

  async function mapDatabase(db, stats, prog) {
    var layers = [];
    var layerMap = {};
    var layerEntries = (db.tables && db.tables.LAYER && db.tables.LAYER.entries) || [];
    layerEntries.forEach(function (l) {
      var layer = {
        name: String(l.name || '0'),
        color: (l.colorIndex === undefined || l.colorIndex === null) ? 7 : l.colorIndex,
        // Frozen/off layers are not drawn by DWG FastView (Axes,
        // V-NODE, Defpoints...). Store the flags so app.js can start
        // them hidden instead of drawing ~5,350 entities the reference
        // viewer hides.
        frozen: !!l.frozen,
        off: !!l.off
      };
      layers.push(layer);
      layerMap[layer.name] = layer;
    });
    if (!layers.length) {
      layers.push({ name: '0', color: 7, frozen: false, off: false });
      layerMap['0'] = layers[0];
    }
    if (!layerMap['0']) layerMap['0'] = { name: '0', color: 7, frozen: false, off: false };

    var blocks = {};
    var blockEntries = (db.tables && db.tables.BLOCK_RECORD && db.tables.BLOCK_RECORD.entries) || [];
    blockEntries.forEach(function (b) {
      blocks[b.name] = { entities: b.entities || [] };
    });

    // Text styles that use an Arabic SHX font (XARB.SHX / JADID.SHX):
    // their strings are keyboard-Arabic codes, decoded in mapEntity.
    var styleFonts = {};
    var styleEntries = (db.tables && db.tables.STYLE && db.tables.STYLE.entries) || [];
    styleEntries.forEach(function (st) {
      if (st && st.name) styleFonts[String(st.name)] = String(st.font || '').toLowerCase();
    });
    // DIMSTYLE table for the DIMENSION fallback (DIMTXT = text height,
    // DIMASZ = arrow size, DIMEXE = extension past the dim line).
    var dimStyles = {};
    var dimStyleEntries = (db.tables && db.tables.DIMSTYLE && db.tables.DIMSTYLE.entries) || [];
    dimStyleEntries.forEach(function (s) {
      if (s && s.name) dimStyles[String(s.name)] = { txt: num(s.DIMTXT, 0) || 0, asz: num(s.DIMASZ, 0) || 0, exe: num(s.DIMEXE, 0) || 0 };
    });
    // BLOCK_RECORD handle -> name, so ACAD_TABLE can resolve its
    // blockRecordHandle to the *T block holding its content.
    var blockHandles = {};
    blockEntries.forEach(function (b) {
      if (b && b.handle) blockHandles[String(b.handle)] = b.name;
    });
    var ctx = { blocks: blocks, skipped: {}, styleFonts: styleFonts, dimStyles: dimStyles, blockHandles: blockHandles };
    var entities = [];
    // Accumulate the bounds in the same pass that maps the entities —
    // a separate bounds walk over hundreds of thousands of entities
    // would be a second full pass we do not need.
    var bminX = Infinity, bminY = Infinity, bmaxX = -Infinity, bmaxY = -Infinity;
    function bpt(x, y) {
      if (!isFinite(x) || !isFinite(y)) return;
      if (x < bminX) bminX = x;
      if (y < bminY) bminY = y;
      if (x > bmaxX) bmaxX = x;
      if (y > bmaxY) bmaxY = y;
    }
    // Walk a mapped entity once: accumulate the document bounds (bpt)
    // AND store the per-entity bounds box (g._box) the viewer caches
    // for culling. The box uses the same math as app.js entityBounds
    // (a text counts as a point, so what isTooSmall/culling decide
    // never changes); doing it here removes the second full walk over
    // millions of leaves that loadDoc used to do after every open
    // (2.6s on the 29MB Cabinet file, measured). Plain for-loops, no
    // closures per node: a closure per leaf would cost seconds on a
    // 2.6M-leaf file.
    function bwalk(g) {
      if (!g) return null;
      var b = null, i, p, ib;
      if (g.type === 'line') {
        bpt(g.x1, g.y1); bpt(g.x2, g.y2);
        b = { minX: Math.min(g.x1, g.x2), maxX: Math.max(g.x1, g.x2), minY: Math.min(g.y1, g.y2), maxY: Math.max(g.y1, g.y2) };
      }
      else if (g.type === 'polyline') {
        for (i = 0; i < g.points.length; i++) {
          p = g.points[i];
          bpt(p[0], p[1]);
          if (!b) b = { minX: p[0], maxX: p[0], minY: p[1], maxY: p[1] };
          else {
            if (p[0] < b.minX) b.minX = p[0];
            if (p[0] > b.maxX) b.maxX = p[0];
            if (p[1] < b.minY) b.minY = p[1];
            if (p[1] > b.maxY) b.maxY = p[1];
          }
        }
        // a fill leaf's holes can extend past its outer loop (separate
        // islands) — they belong to the bounds too, or the leaf is
        // culled wrong and its islands never draw.
        if (g.holes) {
          for (var h = 0; h < g.holes.length; h++) {
            for (var j = 0; j < g.holes[h].length; j++) {
              p = g.holes[h][j];
              bpt(p[0], p[1]);
              if (!b) b = { minX: p[0], maxX: p[0], minY: p[1], maxY: p[1] };
              else {
                if (p[0] < b.minX) b.minX = p[0];
                if (p[0] > b.maxX) b.maxX = p[0];
                if (p[1] < b.minY) b.minY = p[1];
                if (p[1] > b.maxY) b.maxY = p[1];
              }
            }
          }
        }
      }
      else if (g.type === 'circle') {
        bpt(g.cx - g.r, g.cy - g.r); bpt(g.cx + g.r, g.cy + g.r);
        b = { minX: g.cx - g.r, maxX: g.cx + g.r, minY: g.cy - g.r, maxY: g.cy + g.r };
      }
      else if (g.type === 'text') {
        bpt(g.x, g.y); bpt(g.x + g.str.length * g.h * 0.6, g.y + g.h);
        b = { minX: g.x, maxX: g.x, minY: g.y, maxY: g.y };
      }
      else if (g.type === 'point') { bpt(g.x, g.y); b = { minX: g.x, maxX: g.x, minY: g.y, maxY: g.y }; }
      else if (g.type === 'group') {
        for (i = 0; i < g.items.length; i++) {
          ib = bwalk(g.items[i]);
          if (ib) {
            if (!b) b = { minX: ib.minX, maxX: ib.maxX, minY: ib.minY, maxY: ib.maxY };
            else {
              if (ib.minX < b.minX) b.minX = ib.minX;
              if (ib.maxX > b.maxX) b.maxX = ib.maxX;
              if (ib.minY < b.minY) b.minY = ib.minY;
              if (ib.maxY > b.maxY) b.maxY = ib.maxY;
            }
          }
        }
      }
      if (b) g._box = b;
      return b;
    }
    // Map in chunks and yield between them, so the progress bar can
    // paint and the UI stays alive while a huge file converts (one
    // synchronous pass over 3,730 top-level entities would freeze the
    // screen for seconds). ~40 chunks whatever the file size: a chunk
    // is at most ~1/40th of the file, so the bar moves steadily.
    var allEntities = db.entities || [];
    var totalEntities = allEntities.length;
    var chunkSize = Math.max(100, Math.ceil(totalEntities / 40));
    for (var ci = 0; ci < totalEntities; ci += chunkSize) {
      var cend = Math.min(totalEntities, ci + chunkSize);
      for (var cj = ci; cj < cend; cj++) {
        var g = mapEntity(allEntities[cj], ctx, 0, []);
        if (g) { entities.push(g); bwalk(g); }
      }
      if (prog) prog('map', cend, totalEntities);
      if (cend < totalEntities) await new Promise(function (r) { setTimeout(r, 0); });
    }
    if (prog) prog('mapped', totalEntities, totalEntities);
    var bounds = (!isFinite(bminX))
      ? { minX: -10, minY: -10, maxX: 10, maxY: 10 }
      : { minX: bminX, minY: bminY, maxX: bmaxX, maxY: bmaxY };

    // RAY / XLINE resolution (V189): infinite construction lines are
    // mapped as origin + direction and resolved here, AFTER the bounds
    // are computed, to ordinary lines spanning the doc-bounds diagonal.
    // Each converted line's _box is set inline WITHOUT touching the
    // accumulated doc bounds — a far-out ray origin (Cabinet: -2.4M,
    // 2.9M) must not inflate the opening fit. The renderer and the
    // cache codec only know line/polyline/text/circle/point/group, so
    // no ray leaf may leave this function. A resolved ray's box is
    // merged into its parent group's box, or the group would be culled
    // when a ray crosses the viewport but the group box does not.
    (function resolveInfiniteLines(list) {
      var diag = Math.hypot(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY);
      if (!(diag > 0) || !isFinite(diag)) diag = 1;
      var ub = null;
      function ubPt(x, y) {
        if (!ub) ub = { minX: x, maxX: x, minY: y, maxY: y };
        else {
          if (x < ub.minX) ub.minX = x;
          if (x > ub.maxX) ub.maxX = x;
          if (y < ub.minY) ub.minY = y;
          if (y > ub.maxY) ub.maxY = y;
        }
      }
      for (var i = 0; i < list.length; i++) {
        var g = list[i];
        if (!g) continue;
        if (g.type === 'group') {
          var gb = resolveInfiniteLines(g.items || []);
          if (gb) {
            if (!g._box) g._box = { minX: gb.minX, maxX: gb.maxX, minY: gb.minY, maxY: gb.maxY };
            else {
              if (gb.minX < g._box.minX) g._box.minX = gb.minX;
              if (gb.maxX > g._box.maxX) g._box.maxX = gb.maxX;
              if (gb.minY < g._box.minY) g._box.minY = gb.minY;
              if (gb.maxY > g._box.maxY) g._box.maxY = gb.maxY;
            }
            ubPt(gb.minX, gb.minY); ubPt(gb.maxX, gb.maxY);
          }
          continue;
        }
        if (g.type !== 'ray' && g.type !== 'xline') continue;
        var ox = g.ox, oy = g.oy, dx = g.dx, dy = g.dy;
        var x1, y1, x2, y2;
        if (g.type === 'ray') { x1 = ox; y1 = oy; x2 = ox + dx * diag; y2 = oy + dy * diag; }
        else { x1 = ox - dx * diag; y1 = oy - dy * diag; x2 = ox + dx * diag; y2 = oy + dy * diag; }
        g.type = 'line'; g.x1 = x1; g.y1 = y1; g.x2 = x2; g.y2 = y2;
        delete g.ox; delete g.oy; delete g.dx; delete g.dy;
        g._box = { minX: Math.min(x1, x2), maxX: Math.max(x1, x2), minY: Math.min(y1, y2), maxY: Math.max(y1, y2) };
        ubPt(x1, y1); ubPt(x2, y2);
      }
      return ub;
    })(entities);

    var doc = {
      entities: entities,
      layers: layers,
      layerMap: layerMap,
      bounds: bounds
    };
    doc.dwgStats = {
      total: (db.entities || []).length,
      skipped: ctx.skipped,
      unknownEntityCount: stats ? stats.unknownEntityCount || 0 : 0
    };
    // Saved view: the *Active VPORT holds the view AutoCAD had when the file
    // was saved (VIEWCTR + VIEWSIZE). That is the framing the file's author
    // saw — usually the plan filling the screen — while the raw bounds span
    // far-out junk. app.js uses it as the initial view when it is sane.
    try {
      var vports = (db.tables && db.tables.VPORT && db.tables.VPORT.entries) || [];
      var active = null;
      vports.forEach(function (v) {
        if (!active && v.name === '*Active') active = v;
      });
      if (!active && vports.length) active = vports[0];
      if (active && active.center && isFinite(active.center.x) && isFinite(active.center.y)
        && isFinite(active.viewHeight) && active.viewHeight > 0) {
        var aspect = (isFinite(active.aspectRatio) && active.aspectRatio > 0)
          ? active.aspectRatio : 0;
        doc.savedView = {
          cx: active.center.x, cy: active.center.y,
          height: active.viewHeight, aspect: aspect
        };
      }
    } catch (e) { /* no saved view — app.js falls back to the density fit */ }
    return doc;
  }

  // onProgress (optional): called with {stage, done, total} at real
  // stage boundaries — 'engine' (engine ready), 'parse' (LibreDWG
  // convertEx starts), 'parsed' (convertEx done), 'map' (per chunk,
  // done/total top-level entities), 'mapped' (all entities converted).
  // convertEx is one synchronous WASM call with no internal progress,
  // so no event fires inside it — the bar honestly holds at its
  // milestone during that stage instead of faking movement.
  function open(arrayBuffer, onProgress) {
    if (!arrayBuffer || !(arrayBuffer instanceof ArrayBuffer)) {
      return Promise.reject(new Error('DWG.open needs an ArrayBuffer'));
    }
    function prog(stage, done, total) {
      if (typeof onProgress === 'function') {
        try { onProgress({ stage: stage, done: done || 0, total: total || 0 }); } catch (e) { /* ignore */ }
      }
    }
    // DWG magic: every version since R11 starts with "AC1" + 3 digits
    // (AC1009 = R11/R12, AC1015 = R2000, AC1021 = R2004, AC1024 = R2010,
    //  AC1027 = R2013, AC1032 = R2018). The wrapper only warns on a bad
    //  file (error 2048) and still returns an empty database, so reject
    //  non-DWG bytes here instead of showing an empty viewer.
    var head = new Uint8Array(arrayBuffer, 0, Math.min(6, arrayBuffer.byteLength));
    var magic = '';
    for (var i = 0; i < head.length; i++) magic += String.fromCharCode(head[i]);
    if (!/^AC1\d{3}/.test(magic)) {
      return Promise.reject(new Error('الملف ده مش DWG — تأكد إن الملف سليم'));
    }
    return loadLib().then(function (lib) {
      prog('engine');
      var ptr = lib.dwg_read_data(arrayBuffer, FileTypeDWG);
      if (!ptr) throw new Error('ملف DWG غير صالح أو تالف');
      try {
        prog('parse');
        var res = lib.convertEx(ptr);
        prog('parsed');
        return mapDatabase(res.database, res.stats, prog);
      } finally {
        lib.dwg_free(ptr);
      }
    });
  }

  // ---- geometry cache codec (v1.8.11) ----
  // The mapped doc is too big for JSON (the 29MB Cabinet file throws
  // "Invalid string length" in JSON.stringify — 2.6M leaves). This
  // compact binary format is the cache payload instead: ~160MB for the
  // Cabinet file, serialize ~2.5s / deserialize ~3s in Node, exact
  // round-trip (f64 coordinates, no quantization). _box is NOT stored:
  // it is fully determined by the geometry (min/max of the points),
  // so the reader recomputes it with the same math as entityBounds —
  // the load path then finds every _box already present.
  // Layout (little-endian): magic 'SCFV', u32 format, u32 layerCount,
  // layers (name, i32 color, u8 frozen, u8 off), bounds 4xf64,
  // savedView (u8 present + 4xf64), dwgStats (u32 total, u32 unknown,
  // u32 skippedCount + key/value pairs), u32 entityCount, then
  // entities recursively: u8 tag (1 line, 2 polyline, 3 circle,
  // 4 text, 5 point, 6 group), u16 layerIndex, i16 color, then the
  // type payload (polyline: u8 flags (bit 0 closed, bit 1 fill,
  // bit 2 wipeout), u32 pointCount, f64 pairs, u32 holeCount, then
  // per hole u32 pointCount + f64 pairs; text: 4xf64 + u32 byteLen +
  // utf8; group: u32 itemCount + items).
  // Format 2 (v1.8.13): bulge arcs are the true minor/major arc (not
  // the reflected major arc) and layer-0 block entities inherit the
  // INSERT's layer — both change the mapped geometry, so format-1
  // caches must not be reused.
  // Format 3: a polyline carries its fill flag and its holes — without
  // them a cached reopen would lose every SOLID / solid-HATCH fill.
  // Format 4 (V189): a polyline carries its wipeout flag (bit 2), and
  // the mapper now draws DIMENSION / LEADER / RAY / XLINE / OLE2FRAME /
  // WIPEOUT / MLINE / ACAD_TABLE plus the Arabic-SHX digit guard and the
  // MULTILEADER byte-swap repair — format-3 caches hold geometry
  // converted by the old mapper and must be re-converted.
  var CACHE_FORMAT = 4;
  var _TE = (typeof TextEncoder !== 'undefined') ? new TextEncoder() : null;
  var _TD = (typeof TextDecoder !== 'undefined') ? new TextDecoder() : null;
  function serializeDoc(d) {
    if (!_TE) throw new Error('TextEncoder unavailable');
    var layerIdx = new Map((d.layers || []).map(function (l, i) { return [l.name, i]; }));
    function strBytes(s) { return _TE.encode(s || ''); }
    var size = 4 + 4 + 4;
    (d.layers || []).forEach(function (l) { size += 4 + strBytes(l.name || '').length + 4 + 1 + 1; });
    size += 32 + 1 + (d.savedView ? 32 : 0) + 4 + 4 + 4;
    var sk = Object.keys((d.dwgStats && d.dwgStats.skipped) || {});
    sk.forEach(function (k) { size += 4 + strBytes(k).length + 4; });
    size += 4;
    function entSize(g) {
      var n = 1 + 2 + 2;
      if (g.type === 'line') return n + 32;
      if (g.type === 'polyline') {
        var s = n + 1 + 4 + g.points.length * 16 + 4;
        (g.holes || []).forEach(function (h) { s += 4 + h.length * 16; });
        return s;
      }
      if (g.type === 'circle') return n + 24;
      if (g.type === 'text') return n + 32 + 4 + strBytes(g.str || '').length;
      if (g.type === 'point') return n + 16;
      if (g.type === 'group') {
        var s = n + 4;
        g.items.forEach(function (it) { s += entSize(it); });
        return s;
      }
      throw new Error('serializeDoc: unknown type ' + g.type);
    }
    (d.entities || []).forEach(function (g) { size += entSize(g); });
    var buf = new ArrayBuffer(size);
    var v = new DataView(buf);
    var o = 0;
    function wU8(x) { v.setUint8(o, x); o += 1; }
    function wU16(x) { v.setUint16(o, x, true); o += 2; }
    function wI16(x) { v.setInt16(o, x, true); o += 2; }
    function wU32(x) { v.setUint32(o, x >>> 0, true); o += 4; }
    function wF64(x) { v.setFloat64(o, x, true); o += 8; }
    function wStr(s) { var b = strBytes(s); wU32(b.length); new Uint8Array(buf, o, b.length).set(b); o += b.length; }
    v.setUint8(0, 83); v.setUint8(1, 67); v.setUint8(2, 70); v.setUint8(3, 86); o = 4; // 'SCFV'
    wU32(CACHE_FORMAT);
    wU32((d.layers || []).length);
    (d.layers || []).forEach(function (l) {
      wStr(l.name || '');
      v.setInt32(o, l.color || 0, true); o += 4;
      wU8(l.frozen ? 1 : 0); wU8(l.off ? 1 : 0);
    });
    wF64(d.bounds.minX); wF64(d.bounds.minY); wF64(d.bounds.maxX); wF64(d.bounds.maxY);
    if (d.savedView) { wU8(1); wF64(d.savedView.cx); wF64(d.savedView.cy); wF64(d.savedView.height); wF64(d.savedView.aspect || 0); }
    else wU8(0);
    var st = d.dwgStats || {};
    wU32(st.total || 0); wU32(st.unknownEntityCount || 0);
    wU32(sk.length);
    sk.forEach(function (k) { wStr(k); wU32(st.skipped[k] || 0); });
    wU32((d.entities || []).length);
    function wEnt(g) {
      var li = layerIdx.get(g.layer);
      var col = (g.color === undefined || g.color === null) ? 256 : g.color;
      if (g.type === 'line') { wU8(1); wU16(li === undefined ? 0 : li); wI16(col); wF64(g.x1); wF64(g.y1); wF64(g.x2); wF64(g.y2); }
      else if (g.type === 'polyline') {
        wU8(2); wU16(li === undefined ? 0 : li); wI16(col);
        wU8((g.closed ? 1 : 0) | (g.fill ? 2 : 0) | (g.wipeout ? 4 : 0)); wU32(g.points.length);
        for (var i = 0; i < g.points.length; i++) { wF64(g.points[i][0]); wF64(g.points[i][1]); }
        var holes = g.holes || [];
        wU32(holes.length);
        for (var hi = 0; hi < holes.length; hi++) {
          wU32(holes[hi].length);
          for (var hj = 0; hj < holes[hi].length; hj++) { wF64(holes[hi][hj][0]); wF64(holes[hi][hj][1]); }
        }
      }
      else if (g.type === 'circle') { wU8(3); wU16(li === undefined ? 0 : li); wI16(col); wF64(g.cx); wF64(g.cy); wF64(g.r); }
      else if (g.type === 'text') { wU8(4); wU16(li === undefined ? 0 : li); wI16(col); wF64(g.x); wF64(g.y); wF64(g.h); wF64(g.rot || 0); wStr(g.str || ''); }
      else if (g.type === 'point') { wU8(5); wU16(li === undefined ? 0 : li); wI16(col); wF64(g.x); wF64(g.y); }
      else if (g.type === 'group') { wU8(6); wU16(li === undefined ? 0 : li); wI16(col); wU32(g.items.length); for (var j = 0; j < g.items.length; j++) wEnt(g.items[j]); }
      else throw new Error('serializeDoc: unknown type ' + g.type);
    }
    (d.entities || []).forEach(wEnt);
    if (o !== size) throw new Error('serializeDoc: size mismatch ' + o + ' vs ' + size);
    return buf;
  }
  function deserializeDoc(arrayBuffer) {
    if (!_TD) throw new Error('TextDecoder unavailable');
    if (!arrayBuffer || !(arrayBuffer instanceof ArrayBuffer)) throw new Error('deserializeDoc needs an ArrayBuffer');
    var v = new DataView(arrayBuffer);
    var o = 0;
    function rU8() { var x = v.getUint8(o); o += 1; return x; }
    function rU16() { var x = v.getUint16(o, true); o += 2; return x; }
    function rI16() { var x = v.getInt16(o, true); o += 2; return x; }
    function rU32() { var x = v.getUint32(o, true); o += 4; return x; }
    function rF64() { var x = v.getFloat64(o, true); o += 8; return x; }
    function rStr() { var n = rU32(); var s = _TD.decode(new Uint8Array(arrayBuffer, o, n)); o += n; return s; }
    if (arrayBuffer.byteLength < 8 || v.getUint8(0) !== 83 || v.getUint8(1) !== 67 || v.getUint8(2) !== 70 || v.getUint8(3) !== 86) throw new Error('bad cache magic');
    o = 4;
    var version = rU32();
    if (version !== CACHE_FORMAT) throw new Error('unsupported cache format ' + version);
    var nLayers = rU32();
    var layers = [];
    var layerMap = {};
    for (var i = 0; i < nLayers; i++) {
      var name = rStr();
      var color = v.getInt32(o, true); o += 4;
      var l = { name: name, color: color, frozen: !!rU8(), off: !!rU8() };
      layers.push(l); layerMap[name] = l;
    }
    var bounds = { minX: rF64(), minY: rF64(), maxX: rF64(), maxY: rF64() };
    var savedView = null;
    if (rU8()) savedView = { cx: rF64(), cy: rF64(), height: rF64(), aspect: rF64() };
    var total = rU32(), unknown = rU32();
    var nSk = rU32();
    var skipped = {};
    for (var k = 0; k < nSk; k++) skipped[rStr()] = rU32();
    var nEnt = rU32();
    function boxOf(g) {
      if (g.type === 'line') return { minX: Math.min(g.x1, g.x2), maxX: Math.max(g.x1, g.x2), minY: Math.min(g.y1, g.y2), maxY: Math.max(g.y1, g.y2) };
      if (g.type === 'polyline') {
        var b = null;
        for (var q = 0; q < g.points.length; q++) {
          var p = g.points[q];
          if (!b) b = { minX: p[0], maxX: p[0], minY: p[1], maxY: p[1] };
          else {
            if (p[0] < b.minX) b.minX = p[0];
            if (p[0] > b.maxX) b.maxX = p[0];
            if (p[1] < b.minY) b.minY = p[1];
            if (p[1] > b.maxY) b.maxY = p[1];
          }
        }
        // holes can extend past the outer loop (separate islands)
        (g.holes || []).forEach(function (h) {
          h.forEach(function (hp) {
            if (!b) b = { minX: hp[0], maxX: hp[0], minY: hp[1], maxY: hp[1] };
            else {
              if (hp[0] < b.minX) b.minX = hp[0];
              if (hp[0] > b.maxX) b.maxX = hp[0];
              if (hp[1] < b.minY) b.minY = hp[1];
              if (hp[1] > b.maxY) b.maxY = hp[1];
            }
          });
        });
        return b;
      }
      if (g.type === 'circle') return { minX: g.cx - g.r, maxX: g.cx + g.r, minY: g.cy - g.r, maxY: g.cy + g.r };
      if (g.type === 'text' || g.type === 'point') return { minX: g.x, maxX: g.x, minY: g.y, maxY: g.y };
      return null;
    }
    function unionBox(a, b) {
      return { minX: Math.min(a.minX, b.minX), maxX: Math.max(a.maxX, b.maxX), minY: Math.min(a.minY, b.minY), maxY: Math.max(a.maxY, b.maxY) };
    }
    function rEnt() {
      var tag = rU8();
      var li = rU16();
      var layer = (layers[li] || layers[0] || { name: '0' }).name;
      var color = rI16();
      var g;
      if (tag === 1) g = { type: 'line', layer: layer, color: color, x1: rF64(), y1: rF64(), x2: rF64(), y2: rF64() };
      else if (tag === 2) {
        var flags = rU8();
        var n = rU32();
        var pts = new Array(n);
        for (var i = 0; i < n; i++) pts[i] = [rF64(), rF64()];
        var nHoles = rU32();
        var holes = [];
        for (var hi = 0; hi < nHoles; hi++) {
          var hn = rU32();
          var hp = new Array(hn);
          for (var hj = 0; hj < hn; hj++) hp[hj] = [rF64(), rF64()];
          holes.push(hp);
        }
        g = { type: 'polyline', layer: layer, color: color, points: pts, closed: !!(flags & 1) };
        if (flags & 2) g.fill = true;
        if (flags & 4) g.wipeout = true;
        if (holes.length) g.holes = holes;
      }
      else if (tag === 3) g = { type: 'circle', layer: layer, color: color, cx: rF64(), cy: rF64(), r: rF64() };
      else if (tag === 4) g = { type: 'text', layer: layer, color: color, x: rF64(), y: rF64(), h: rF64(), rot: rF64(), str: rStr() };
      else if (tag === 5) g = { type: 'point', layer: layer, color: color, x: rF64(), y: rF64() };
      else if (tag === 6) {
        var m = rU32();
        var items = new Array(m);
        for (var j = 0; j < m; j++) items[j] = rEnt();
        g = { type: 'group', layer: layer, color: color, items: items };
      }
      else throw new Error('deserializeDoc: unknown tag ' + tag);
      var b = boxOf(g);
      if (g.type === 'group') {
        for (var k = 0; k < g.items.length; k++) {
          if (g.items[k]._box) b = b ? unionBox(b, g.items[k]._box) : g.items[k]._box;
        }
      }
      if (b) g._box = b;
      return g;
    }
    var entities = new Array(nEnt);
    for (var e = 0; e < nEnt; e++) entities[e] = rEnt();
    if (o !== arrayBuffer.byteLength) throw new Error('deserializeDoc: trailing bytes');
    var out = { entities: entities, layers: layers, layerMap: layerMap, bounds: bounds };
    if (savedView) out.savedView = savedView;
    out.dwgStats = { total: total, skipped: skipped, unknownEntityCount: unknown };
    return out;
  }

  root.DWG = { open: open, serializeDoc: serializeDoc, deserializeDoc: deserializeDoc, CACHE_FORMAT: CACHE_FORMAT };
  // Test hook (Node harness only): the raw entity mapper and the
  // database mapper, so synthetic entities (HATCH, INSERT, ...) can be
  // verified without a real DWG file.
  root.DWG._test = { mapEntity: mapEntity, mapDatabase: mapDatabase };
})(typeof self !== 'undefined' ? self : globalThis);
