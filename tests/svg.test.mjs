import test from 'node:test';
import assert from 'node:assert/strict';
import { renderPlanSvg, renderComparisonSvg, svgToPngBlob } from '../src/svg.js';
import { createSampleProject } from '../src/presets.js';

test('renderPlanSvg renders empty architectural plan with light palette, grid, envelope cotations, and root data-* attributes', () => {
  const plan = {
    piece: { largeur: 460, profondeur: 380 },
    zones_interdites: [],
    fixes: [],
    semi_fixes: [],
    meubles: [],
  };

  const svg = renderPlanSvg(plan);

  assert.match(svg, /^<svg\b/);
  assert.match(svg, /<\/svg>\s*$/);
  assert.match(svg, /xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.match(svg, /data-room-width="460"/);
  assert.match(svg, /data-room-depth="380"/);
  assert.match(svg, /data-margin="\d+"/);
  assert.match(svg, /viewBox="-?\d+\s+-?\d+\s+\d+\s+\d+"/);

  // Light architect palette from SPEC.md §7.1
  assert.match(svg, /#FAFAF8/i);
  assert.match(svg, /#1E293B/i);
  assert.match(svg, /#475569/i);

  // Layers present by default: grid (10/50 cm) & dimensions (460 cm, 380 cm)
  assert.match(svg, /data-layer="grid"/);
  assert.match(svg, /data-layer="dimensions"/);
  assert.match(svg, /460\s*cm/);
  assert.match(svg, /380\s*cm/);
});

test('renderPlanSvg renders zones_interdites with diagonal hatching, SE resize handle, selection, and XML escaping', () => {
  const plan = {
    piece: { largeur: 460, profondeur: 380 },
    zones_interdites: [
      {
        id: 'decoupe_l',
        nom: 'Gaine <script>alert("1")</script> & L\'angle',
        x: 340,
        y: 0,
        largeur: 120,
        profondeur: 110,
      },
    ],
    fixes: [],
    semi_fixes: [],
    meubles: [],
  };

  const svg = renderPlanSvg(plan, {
    selected: { kind: 'zone_interdite', id: 'decoupe_l' },
  });

  // Diagonal hatch pattern using stone-gray colors from SPEC.md §7.1
  assert.match(svg, /<pattern\b[^>]*>/);
  assert.match(svg, /#CBD5E1/i);
  assert.match(svg, /#64748B/i);
  assert.match(svg, /fill="url\(#[^"]+\)"/);

  // Direct-manipulation data-* attributes and selection
  assert.match(svg, /data-entity-kind="zone_interdite"/);
  assert.match(svg, /data-entity-id="decoupe_l"/);
  assert.match(svg, /data-selected="true"/);
  assert.match(svg, /data-entity-kind="zone_interdite_resize"/);
  assert.match(svg, /120×110|120\s*×\s*110/);

  // XML escaping prevents injection
  assert.doesNotMatch(svg, /<script>/);
  assert.match(svg, /&lt;script&gt;alert\(&quot;1&quot;\)&lt;\/script&gt; &amp; L&#39;angle/);
});

test('renderPlanSvg renders fixes (porte, fenetre, radiateur, colonne) and exact arcs for all 4 gonds modes', () => {
  const plan = {
    piece: { largeur: 460, profondeur: 380 },
    zones_interdites: [],
    fixes: [
      { id: 'p_debut', type: 'porte', nom: 'Porte Nord', mur: 'nord', offset: 60, largeur: 80, gonds: 'debut', debattement_interieur: 80 },
      { id: 'p_fin', type: 'porte', nom: 'Porte Entrée', mur: 'ouest', offset: 250, largeur: 83, gonds: 'fin', debattement_interieur: 83 },
      { id: 'f_double', type: 'fenetre', nom: 'Fenêtre Sud', mur: 'sud', offset: 120, largeur: 160, gonds: 'double', debattement_interieur: 80, allege: 90 },
      { id: 'p_aucun', type: 'porte', nom: 'Porte Coulissante', mur: 'est', offset: 40, largeur: 90, gonds: 'aucun', debattement_interieur: 0 },
      { id: 'rad_est', type: 'radiateur', nom: 'Radiateur', mur: 'est', offset: 220, largeur: 100, epaisseur: 12, marge_thermique: 20 },
      { id: 'col_n', type: 'colonne', nom: 'Colonne', mur: 'nord', offset: 0, largeur: 35, epaisseur: 35 },
    ],
    semi_fixes: [],
    meubles: [],
  };

  const svg = renderPlanSvg(plan);

  assert.match(svg, /data-entity-kind="fixe" data-entity-id="p_debut"/);
  assert.match(svg, /data-entity-kind="fixe" data-entity-id="p_fin"/);
  assert.match(svg, /data-entity-kind="fixe" data-entity-id="f_double"/);
  assert.match(svg, /data-entity-kind="fixe" data-entity-id="p_aucun"/);
  assert.match(svg, /data-entity-kind="fixe" data-entity-id="rad_est"/);
  assert.match(svg, /data-entity-kind="fixe" data-entity-id="col_n"/);

  // Semantic colors from SPEC.md §7.1
  assert.match(svg, /#2563EB/i);
  assert.match(svg, /rgba\(37,\s*99,\s*235,\s*0\.08\)/i);
  assert.match(svg, /#EA580C/i);

  // Exact quarter-disk SVG arcs:
  // 1) debut on nord: hinge (60,0), closed (140,0) -> open (60,80), clockwise sweep=1
  assert.match(svg, /M\s*60\s+0\s+L\s*140\s+0\s+A\s*80\s+80\s+0\s+0\s+1\s+60\s+80\s+Z/);
  // 2) fin on ouest: hinge (0,333), closed (0,250) -> open (83,333), clockwise sweep=1
  assert.match(svg, /M\s*0\s+333\s+L\s*0\s+250\s+A\s*83\s+83\s+0\s+0\s+1\s+83\s+333\s+Z/);
  // 3) double on sud: two 80-cm arcs (hinges at (120,380) and (280,380))
  assert.match(svg, /M\s*120\s+380\s+L\s*200\s+380\s+A\s*80\s+80\s+0\s+0\s+0\s+120\s+300\s+Z/);
  assert.match(svg, /M\s*280\s+380\s+L\s*200\s+380\s+A\s*80\s+80\s+0\s+0\s+1\s+280\s+300\s+Z/);
  // 4) aucun on est: no 90-cm arc
  assert.doesNotMatch(svg, /A\s*90\s+90/);

  // Radiator thermal margin uses hatched pattern & body rect at est (x=448, w=12, thermal x=428, w=20)
  assert.match(svg, /x="448" y="220" width="12" height="100"/);
  assert.match(svg, /x="428" y="220" width="20" height="100"/);

  // Column body rect at nord (x=0, y=0, w=35, h=35)
  assert.match(svg, /x="0" y="0" width="35" height="35"/);

  // Opening cotations visible
  assert.match(svg, />83</);
  assert.match(svg, />160</);
});

test('renderPlanSvg renders semi_fixes with solid vs dashed distinction for deplacable and supports hiding semiFixed layer', () => {
  const plan = {
    piece: { largeur: 460, profondeur: 380 },
    zones_interdites: [],
    fixes: [],
    semi_fixes: [
      {
        id: 'fibre',
        type: 'prise_fibre',
        nom: 'Prise fibre <box>',
        ancrage: 'mur',
        mur: 'sud',
        offset: 370,
        deplacable: false,
      },
      {
        id: 'plafonnier',
        type: 'plafonnier',
        nom: 'Éclairage central',
        ancrage: 'coordonnees',
        x: 210,
        y: 190,
        deplacable: true,
      },
    ],
    meubles: [],
  };

  const svg = renderPlanSvg(plan);

  assert.match(svg, /data-layer="semiFixed"/);
  assert.match(svg, /#7C3AED/i);

  // Extract individual semi_fixe groups to assert solid vs dashed distinction precisely
  const fibreMatch = svg.match(/<g[^>]*data-entity-kind="semi_fixe"[^>]*data-entity-id="fibre"[^>]*>[\s\S]*?<\/g>/);
  const plafMatch = svg.match(/<g[^>]*data-entity-kind="semi_fixe"[^>]*data-entity-id="plafonnier"[^>]*>[\s\S]*?<\/g>/);
  assert.ok(fibreMatch, 'fibre semi_fixe group should exist');
  assert.ok(plafMatch, 'plafonnier semi_fixe group should exist');

  // Non-movable (deplacable: false) renders solid (fill="#7C3AED", no dashed contour on marker)
  assert.match(fibreMatch[0], /data-deplacable="false"/);
  assert.match(fibreMatch[0], /fill="#7C3AED"/i);
  assert.doesNotMatch(fibreMatch[0], /stroke-dasharray/);

  // Movable (deplacable: true) renders dashed contour
  assert.match(plafMatch[0], /data-deplacable="true"/);
  assert.match(plafMatch[0], /stroke-dasharray=/);

  // XML escaping
  assert.match(svg, /Prise fibre &lt;box&gt;/);

  // Layer toggle hides semi_fixes cleanly
  const hiddenSvg = renderPlanSvg(plan, { layers: { semiFixed: false } });
  assert.doesNotMatch(hiddenSvg, /data-entity-kind="semi_fixe"/);
});

test('renderPlanSvg renders furniture placements across 4 rotations with face_avant indicator, marge_avant, au_sol ordering, and XML escaping', () => {
  const plan = {
    piece: { largeur: 460, profondeur: 380 },
    zones_interdites: [],
    fixes: [],
    semi_fixes: [],
    meubles: [
      { id: 'canape', nom: 'Canapé & <Salon>', largeur: 200, profondeur: 90, marge_avant: 50, au_sol: false },
      { id: 'fauteuil', nom: 'Fauteuil', largeur: 80, profondeur: 80, marge_avant: 40, au_sol: false },
      { id: 'bureau', nom: 'Bureau', largeur: 140, profondeur: 70, marge_avant: 60, au_sol: false },
      { id: 'biblio', nom: 'Biblio', largeur: 120, profondeur: 35, marge_avant: 30, au_sol: false },
      { id: 'tapis', nom: 'Tapis', largeur: 200, profondeur: 140, marge_avant: 0, au_sol: true },
    ],
  };

  const variant = {
    nom: 'Variante 1',
    placements: [
      { id: 'canape', x: 20, y: 20, rotation: 0, face_avant: 'sud' },
      { id: 'fauteuil', x: 250, y: 20, rotation: 90, face_avant: 'ouest' },
      { id: 'bureau', x: 20, y: 280, rotation: 180, face_avant: 'nord' },
      { id: 'biblio', x: 380, y: 120, rotation: 270, face_avant: 'est' },
      { id: 'tapis', x: 30, y: 120, rotation: 0, face_avant: 'sud' },
    ],
  };

  const svg = renderPlanSvg(plan, {
    variant,
    selected: { kind: 'meuble', id: 'canape' },
  });

  // Front margins layer with #0D9488 dashed rect
  assert.match(svg, /data-layer="frontMargins"/);
  assert.match(svg, /#0D9488/i);
  assert.match(svg, /x="20" y="110" width="200" height="50"/); // canape rotation 0
  assert.match(svg, /x="210" y="20" width="40" height="80"/); // fauteuil rotation 90
  assert.match(svg, /x="20" y="220" width="140" height="60"/); // bureau rotation 180
  assert.match(svg, /x="415" y="120" width="30" height="120"/); // biblio rotation 270

  // All 5 furniture entities + face_avant direction markers
  assert.match(svg, /data-entity-kind="meuble" data-entity-id="canape"[^>]*data-selected="true"/);
  assert.match(svg, /data-face-avant="sud"/);
  assert.match(svg, /data-face-avant="ouest"/);
  assert.match(svg, /data-face-avant="nord"/);
  assert.match(svg, /data-face-avant="est"/);

  // Rug (au_sol: true) rendered BEFORE solid furniture and with dashed stroke
  const tapisPos = svg.indexOf('data-entity-id="tapis"');
  const canapePos = svg.indexOf('data-entity-id="canape"');
  assert.ok(tapisPos !== -1 && canapePos !== -1 && tapisPos < canapePos, 'au_sol rug should be rendered before non-au_sol furniture');
  const tapisMatch = svg.match(/<g[^>]*data-entity-id="tapis"[^>]*>[\s\S]*?<\/g>/);
  assert.ok(tapisMatch);
  assert.match(tapisMatch[0], /stroke-dasharray=/);

  // XML escaping on furniture name + dimensions shown
  assert.match(svg, /Canapé &amp; &lt;Salon&gt;/);
  assert.match(svg, /200×90|200\s*×\s*90/);

  // frontMargins toggle hides marge_avant layer
  const noMargins = renderPlanSvg(plan, { variant, layers: { frontMargins: false } });
  assert.doesNotMatch(noMargins, /data-layer="frontMargins"/);
});

test('renderPlanSvg renders validation conflicts, narrow passages, highlightedIssueIndex, and respects layer toggles', () => {
  const plan = {
    piece: { largeur: 460, profondeur: 380 },
    zones_interdites: [],
    fixes: [
      { id: 'porte_entree', type: 'porte', mur: 'ouest', offset: 250, largeur: 83, gonds: 'fin', debattement_interieur: 83 },
      { id: 'rad', type: 'radiateur', mur: 'est', offset: 200, largeur: 100, epaisseur: 12, marge_thermique: 20 },
    ],
    semi_fixes: [],
    meubles: [
      { id: 'fauteuil', nom: 'Fauteuil', largeur: 85, profondeur: 85, marge_avant: 0, au_sol: false },
      { id: 'bureau', nom: 'Bureau', largeur: 140, profondeur: 70, marge_avant: 0, au_sol: false },
    ],
  };

  const variant = {
    nom: 'Variante conflits',
    placements: [
      { id: 'fauteuil', x: 20, y: 250, rotation: 270, face_avant: 'est' },
      { id: 'bureau', x: 160, y: 270, rotation: 180, face_avant: 'nord' },
    ],
  };

  const validationReport = {
    status: 'invalide',
    score: 49,
    errorCount: 1,
    warningCount: 2,
    issues: [
      {
        code: 'door_swing_collision',
        severity: 'error',
        message: 'Fauteuil empiète de 14 cm sur porte_entree',
        furnitureId: 'fauteuil',
        targetId: 'porte_entree',
        overlapCm: 14,
        rect: { x: 20, y: 250, w: 63, h: 83 },
        disk: { cx: 0, cy: 333, r: 83 },
      },
      {
        code: 'narrow_passage',
        severity: 'warning',
        message: 'Goulot étroit de 55 cm entre fauteuil et bureau',
        furnitureId: 'fauteuil',
        targetId: 'bureau',
        distanceCm: 55,
        segment: { x1: 105, y1: 300, x2: 160, y2: 300 },
      },
      {
        code: 'face_avant_mismatch',
        severity: 'warning',
        message: 'Incohérence face_avant',
        furnitureId: 'bureau',
      },
    ],
  };

  const svg = renderPlanSvg(plan, {
    variant,
    validationReport,
    highlightedIssueIndex: 1,
  });

  assert.match(svg, /data-layer="conflicts"/);
  assert.match(svg, /#DC2626/i);
  assert.match(svg, /#D97706/i);

  assert.match(svg, /data-issue-index="0"/);
  assert.match(svg, /data-issue-index="1"[^>]*data-highlighted="true"/);
  assert.match(svg, /data-issue-index="2"/);
  assert.match(svg, /↔\s*55\s*cm/);

  // Layer toggles: turning off grid, dimensions, clearances, and conflicts hides all four cleanly
  const minimalSvg = renderPlanSvg(plan, {
    variant,
    validationReport,
    layers: {
      grid: false,
      dimensions: false,
      clearances: false,
      conflicts: false,
    },
  });
  assert.doesNotMatch(minimalSvg, /data-layer="grid"/);
  assert.doesNotMatch(minimalSvg, /data-layer="dimensions"/);
  assert.doesNotMatch(minimalSvg, /data-layer="clearances"/);
  assert.doesNotMatch(minimalSvg, /data-layer="conflicts"/);
  assert.doesNotMatch(minimalSvg, /data-issue-index=/);
});

test('renderPlanSvg renders passage gauge (70/90 cm, collision color) and 2-point ruler when enabled', () => {
  const plan = {
    piece: { largeur: 460, profondeur: 380 },
    zones_interdites: [],
    fixes: [],
    semi_fixes: [],
    meubles: [],
  };

  // Disabled by default
  const defaultSvg = renderPlanSvg(plan);
  assert.doesNotMatch(defaultSvg, /data-entity-kind="gauge"/);

  // Enabled with 90 cm diameter and collision
  const gaugeSvg = renderPlanSvg(plan, {
    gauge: { enabled: true, x: 200, y: 180, diameter: 90, collides: true },
    ruler: { x1: 100, y1: 100, x2: 160, y2: 180 },
  });

  assert.match(gaugeSvg, /data-layer="gauge"/);
  assert.match(gaugeSvg, /data-entity-kind="gauge"/);
  assert.match(gaugeSvg, /cx="200"\s+cy="180"\s+r="45"/);
  assert.match(gaugeSvg, /Ø\s*90\s*cm/);
  assert.match(gaugeSvg, /#DC2626/i);

  // Ruler distance: hypot(60, 80) = 100 cm
  assert.match(gaugeSvg, /data-entity-kind="ruler"/);
  assert.match(gaugeSvg, /100\s*cm/);

  // Explicit layers.gauge: false suppresses gauge even if opts.gauge.enabled is true
  const suppressedSvg = renderPlanSvg(plan, {
    layers: { gauge: false },
    gauge: { enabled: true, x: 200, y: 180, diameter: 70, collides: false },
  });
  assert.doesNotMatch(suppressedSvg, /data-entity-kind="gauge"/);
});

test('renderComparisonSvg renders side-by-side variants at identical synchronized scale with status/score/free-surface banners and XML escaping', () => {
  const project = createSampleProject();
  const variants = [
    project.variantes[0],
    { ...project.variantes[1], nom: 'Variante B & <Conflit>' },
  ];
  const reports = [
    {
      status: 'valide',
      score: 100,
      errorCount: 0,
      warningCount: 0,
      issues: [],
      metrics: { surface_utile_cm2: 160400, surface_meubles_cm2: 43325, surface_libre_pct: 73, plus_petit_goulot_cm: null },
    },
    {
      status: 'invalide',
      score: 49,
      errorCount: 1,
      warningCount: 1,
      issues: [
        {
          code: 'door_swing_collision',
          severity: 'error',
          message: 'Fauteuil empiète sur porte_entree',
          furnitureId: 'fauteuil',
          targetId: 'porte_entree',
          overlapCm: 14,
          rect: { x: 20, y: 250, w: 63, h: 83 },
        },
      ],
      metrics: { surface_utile_cm2: 160400, surface_meubles_cm2: 43325, surface_libre_pct: 73, plus_petit_goulot_cm: 62 },
    },
  ];

  const svg = renderComparisonSvg(project.plan, variants, reports, { activeVariantIndex: 0 });

  assert.match(svg, /^<svg\b[^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.match(svg, /<\/svg>\s*$/);
  assert.match(svg, /data-variant-index="0"/);
  assert.match(svg, /data-variant-index="1"/);

  // Identical scale across both cards: both render exact 460x380 room box without differing scale()
  const roomBoxMatches = svg.match(/<rect x="0" y="0" width="460" height="380" fill="#FFFFFF"/g) || [];
  assert.equal(roomBoxMatches.length, 2);
  assert.doesNotMatch(svg, /scale\(/);

  // Status, score, and free surface % banners + XML escaping
  assert.match(svg, /Valide/);
  assert.match(svg, /100\/100/);
  assert.match(svg, /73%\s*libre/);
  assert.match(svg, /Invalide/);
  assert.match(svg, /49\/100/);
  assert.match(svg, /Variante B &amp; &lt;Conflit&gt;/);

  // Empty variants array still produces valid SVG cleanly
  const emptyCmp = renderComparisonSvg(project.plan, [], []);
  assert.match(emptyCmp, /^<svg\b/);
  assert.match(emptyCmp, /Aucune variante/);
});

test('svgToPngBlob rejects cleanly outside browser DOM and rasterizes at 2x on opaque white canvas in browser DOM', async () => {
  const sampleSvg = renderPlanSvg({ piece: { largeur: 200, profondeur: 100 } });

  await assert.rejects(() => svgToPngBlob(''), /SVG/i);
  await assert.rejects(() => svgToPngBlob(sampleSvg), /navigateur|DOM/i);

  const origDoc = globalThis.document;
  const origImage = globalThis.Image;
  const origCreateObj = URL.createObjectURL;
  const origRevokeObj = URL.revokeObjectURL;

  const ops = [];
  const createdCanvas = { width: 0, height: 0 };
  const fakePngBlob = new Blob(['png-bytes'], { type: 'image/png' });
  let revokedUrl = null;
  let loadedSvgUrl = null;

  globalThis.document = {
    createElement(tag) {
      assert.equal(tag, 'canvas');
      return {
        set width(v) { createdCanvas.width = v; },
        get width() { return createdCanvas.width; },
        set height(v) { createdCanvas.height = v; },
        get height() { return createdCanvas.height; },
        getContext(type) {
          assert.equal(type, '2d');
          const ctx = {
            _fillStyle: null,
            set fillStyle(v) { this._fillStyle = v; },
            get fillStyle() { return this._fillStyle; },
            fillRect(x, y, w, h) {
              ops.push({ op: 'fillRect', fillStyle: this._fillStyle, x, y, w, h });
            },
            drawImage(_img, x, y, w, h) {
              ops.push({ op: 'drawImage', x, y, w, h });
            },
          };
          return ctx;
        },
        toBlob(cb, mimeType) {
          assert.equal(mimeType, 'image/png');
          cb(fakePngBlob);
        },
      };
    },
  };

  globalThis.Image = class FakeImage {
    set src(url) {
      loadedSvgUrl = url;
      queueMicrotask(() => {
        if (typeof this.onload === 'function') this.onload();
      });
    }
  };

  URL.createObjectURL = (blob) => {
    assert.equal(blob.type, 'image/svg+xml;charset=utf-8');
    return 'blob:roomspec-test-1';
  };
  URL.revokeObjectURL = (url) => {
    revokedUrl = url;
  };

  try {
    const out = await svgToPngBlob(sampleSvg);
    assert.equal(out, fakePngBlob);
    assert.equal(out.type, 'image/png');

    // sampleSvg has viewBox="-58 -58 316 216", so 2x = 632 x 432
    assert.equal(createdCanvas.width, 632);
    assert.equal(createdCanvas.height, 432);

    // Opaque white fill before drawImage
    assert.deepEqual(ops, [
      { op: 'fillRect', fillStyle: '#FFFFFF', x: 0, y: 0, w: 632, h: 432 },
      { op: 'drawImage', x: 0, y: 0, w: 632, h: 432 },
    ]);
    assert.equal(loadedSvgUrl, 'blob:roomspec-test-1');
    assert.equal(revokedUrl, 'blob:roomspec-test-1');
  } finally {
    globalThis.document = origDoc;
    globalThis.Image = origImage;
    URL.createObjectURL = origCreateObj;
    URL.revokeObjectURL = origRevokeObj;
  }
});

test('renderPlanSvg staggers tierOffset for 3+ overlapping fixes on the same wall without colliding with envelope dimensions', () => {
  const plan = {
    piece: { largeur: 400, profondeur: 300 },
    fixes: [
      { id: 'fen_1', type: 'fenetre', mur: 'nord', offset: 80, largeur: 200, gonds: 'aucun' },
      { id: 'rad_1', type: 'radiateur', mur: 'nord', offset: 100, largeur: 160, epaisseur: 12, marge_thermique: 20 },
      { id: 'col_1', type: 'colonne', mur: 'nord', offset: 120, largeur: 60, epaisseur: 30 },
    ],
  };

  const svg = renderPlanSvg(plan);

  // Extract dimension lines inside dimensions layer for widths 200, 160, 60, and envelope 400 cm
  const dimLayer = svg.match(/<g data-layer="dimensions"[^>]*>[\s\S]*<\/g>/)?.[0] || '';
  const yPositions = new Set();
  for (const m of dimLayer.matchAll(/<line x1="(?:80|100|120|0)" y1="(-?\d+)" x2="(?:280|260|180|400)" y2="\1"/g)) {
    yPositions.add(Number(m[1]));
  }
  assert.equal(yPositions.size, 4, `Expected 4 distinct dimension tier Y lines (3 fixes + room envelope), got ${[...yPositions]}`);
});

test('renderComparisonSvg prevents freePct from overlapping countsText when cardW < 360', () => {
  const plan = {
    piece: { largeur: 200, profondeur: 180 },
    meubles: [{ id: 'lit', nom: 'Lit', largeur: 140, profondeur: 120, rotations: [0] }],
  };
  const variants = [
    { nom: 'Compact A', placements: [{ id: 'lit', x: 10, y: 10, rotation: 0, face_avant: 'sud' }] },
  ];
  const reports = [
    {
      status: 'avertissements',
      score: 88,
      errorCount: 0,
      warningCount: 2,
      issues: [],
      metrics: { surface_libre_pct: 60 },
    },
  ];

  // cardW = 200 + 2*46 = 292 (< 360)
  const svg = renderComparisonSvg(plan, variants, reports);
  const freeMatch = svg.match(/<text[^>]*\by="([^"]+)"[^>]*>60% libre<\/text>/);
  const countsMatch = svg.match(/<text[^>]*\by="([^"]+)"[^>]*>0 err\. · 2 avert\.<\/text>/);
  const scoreMatch = svg.match(/<text[^>]*\by="([^"]+)"[^>]*>88\/100<\/text>/);
  assert.ok(freeMatch && countsMatch && scoreMatch);

  // In compact mode, freePct + countsText move below score row (so freePct doesn't collide horizontally with countsText)
  assert.notEqual(freeMatch[1], scoreMatch[1], 'freePct should wrap onto its own banner row on narrow cards');
  const freeXMatch = svg.match(/<text x="([^"]+)"[^>]*>60% libre<\/text>/);
  const countsXMatch = svg.match(/<text x="([^"]+)"[^>]*>0 err\. · 2 avert\.<\/text>/);
  assert.ok(freeXMatch && countsXMatch);
  assert.ok(Number(freeXMatch[1]) <= 20);
  assert.ok(Number(countsXMatch[1]) >= 260);
});









