import test from 'node:test';
import assert from 'node:assert/strict';
import { initApp } from '../src/app.js';

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, val) {
      map.set(key, String(val));
    },
    _dump(key) {
      return map.get(key);
    },
  };
}

function createTestAdapters(initialStorage = {}) {
  const storage = createMemoryStorage(initialStorage);
  const downloads = [];
  const clipboardWrites = [];
  let printCount = 0;

  return {
    storage,
    downloads,
    clipboardWrites,
    getPrintCount: () => printCount,
    adapters: {
      storage,
      clipboard: {
        async writeText(text) {
          clipboardWrites.push(text);
        },
      },
      download(filename, content, mimeType) {
        downloads.push({ filename, content, mimeType });
      },
      print() {
        printCount += 1;
      },
    },
  };
}

test('initApp initializes with sample project, renders base plan SVG and 3 navigation views, and persists across restarts', () => {
  const rootEl = { innerHTML: '' };
  const harness = createTestAdapters();

  const app = initApp(rootEl, harness.adapters);
  const state = app.getState();

  assert.equal(state.activeView, 'base');
  assert.equal(state.projects.length, 1);
  assert.equal(state.project.id, 'proj_exemple_salon');
  assert.equal(state.project.nom, 'Salon-bureau en L — 460 × 380 cm');
  assert.match(rootEl.innerHTML, /Salon-bureau en L — 460 × 380 cm/);
  assert.match(rootEl.innerHTML, /data-view="base"/);
  assert.match(rootEl.innerHTML, /data-view="ai"/);
  assert.match(rootEl.innerHTML, /data-view="variants"/);
  assert.match(rootEl.innerHTML, /<svg\b[^>]*data-room-width="460"/);

  app.setView('ai');
  assert.equal(app.getState().activeView, 'ai');
  app.setView('variants');
  assert.equal(app.getState().activeView, 'variants');
  app.setView('base');
  assert.equal(app.getState().activeView, 'base');

  app.destroy();
});

test('initApp manages multi-project lifecycle (create, rename, duplicate, switch, delete with last-project guard, export/import .json)', () => {
  const rootEl = { innerHTML: '' };
  const harness = createTestAdapters();
  const app = initApp(rootEl, harness.adapters);

  const sampleId = app.getState().project.id;

  // Guard against deleting the last remaining project
  const delLastRes = app.deleteProject(sampleId);
  assert.equal(delLastRes.ok, false);
  assert.match(delLastRes.error, /dernier projet/i);
  assert.equal(app.getState().projects.length, 1);

  // Create blank project
  const createdRes = app.createProject('Chambre Nord');
  assert.equal(createdRes.ok, true);
  const createdId = createdRes.project.id;
  assert.equal(app.getState().projects.length, 2);
  assert.equal(app.getState().activeProjectId, createdId);
  assert.equal(app.getState().project.nom, 'Chambre Nord');

  // Rename active project
  const renameRes = app.renameProject('Chambre Principale');
  assert.equal(renameRes.ok, true);
  assert.equal(app.getState().project.nom, 'Chambre Principale');

  // Duplicate sample project
  const dupRes = app.duplicateProject(sampleId);
  assert.equal(dupRes.ok, true);
  assert.equal(app.getState().projects.length, 3);
  assert.match(app.getState().project.nom, /copie/i);

  // Switch back to sample project
  const switchRes = app.switchProject(sampleId);
  assert.equal(switchRes.ok, true);
  assert.equal(app.getState().activeProjectId, sampleId);

  // Export project JSON triggers download adapter
  const exportedJson = app.exportProjectJson(createdId);
  assert.equal(JSON.parse(exportedJson).nom, 'Chambre Principale');
  assert.equal(harness.downloads.length, 1);
  assert.match(harness.downloads[0].filename, /\.json$/);
  assert.equal(harness.downloads[0].mimeType, 'application/json');

  // Reject invalid JSON import cleanly
  const badImport = app.importProjectJson('{not valid json');
  assert.equal(badImport.ok, false);
  assert.match(badImport.error, /json/i);

  // Import valid JSON creates a distinct copy and switches to it
  const goodImport = app.importProjectJson(exportedJson);
  assert.equal(goodImport.ok, true);
  assert.notEqual(goodImport.project.id, createdId);
  assert.equal(app.getState().projects.length, 4);
  assert.equal(app.getState().activeProjectId, goodImport.project.id);

  // Delete projects down to 1, then verify guard engages again
  assert.equal(app.deleteProject(goodImport.project.id).ok, true);
  assert.equal(app.deleteProject(dupRes.project.id).ok, true);
  assert.equal(app.deleteProject(createdId).ok, true);
  assert.equal(app.getState().projects.length, 1);
  assert.equal(app.deleteProject(app.getState().activeProjectId).ok, false);

  // Persistence check: fresh initApp with same storage restores renamed/surviving catalog
  app.renameProject('Salon persistant');
  app.destroy();
  const app2 = initApp({ innerHTML: '' }, createTestAdapters({ 'roomspec:v1': harness.storage._dump('roomspec:v1') }).adapters);
  assert.equal(app2.getState().project.nom, 'Salon persistant');
  app2.destroy();
});

test('initApp edits piece dimensions and zones_interdites in real time with clamping and persistence', () => {
  const rootEl = { innerHTML: '' };
  const harness = createTestAdapters();
  const app = initApp(rootEl, harness.adapters);

  // Update piece dimensions
  app.updatePiece({ largeur: 520, profondeur: 410 });
  assert.deepEqual(app.getState().project.plan.piece, { largeur: 520, profondeur: 410 });
  assert.match(app.getRenderedSvg(), /data-room-width="520" data-room-depth="410"/);

  // Minimum clamp >= 50 cm
  app.updatePiece({ largeur: 20, profondeur: 35 });
  assert.deepEqual(app.getState().project.plan.piece, { largeur: 50, profondeur: 50 });

  // Restore comfortable room & test forbidden zones CRUD
  app.updatePiece({ largeur: 460, profondeur: 380 });
  const added = app.addForbiddenZone({ nom: 'Pilier central', x: 120, y: 90, largeur: 45, profondeur: 45 });
  assert.equal(added.ok, true);
  assert.ok(added.item.id);
  assert.match(app.getRenderedSvg(), new RegExp(`data-entity-id="${added.item.id}"`));

  // Update and clamp within room bounds
  app.updateForbiddenZone(added.item.id, { x: 440, y: 360, largeur: 50, profondeur: 40 });
  const updatedZone = app.getState().project.plan.zones_interdites.find((z) => z.id === added.item.id);
  assert.equal(updatedZone.x + updatedZone.largeur <= 460, true);
  assert.equal(updatedZone.y + updatedZone.profondeur <= 380, true);

  // Duplicate & remove
  const dup = app.duplicateForbiddenZone(added.item.id);
  assert.equal(dup.ok, true);
  assert.notEqual(dup.item.id, added.item.id);
  const countAfterDup = app.getState().project.plan.zones_interdites.length;
  app.removeForbiddenZone(dup.item.id);
  assert.equal(app.getState().project.plan.zones_interdites.length, countAfterDup - 1);

  // Persist across restart
  app.destroy();
  const app2 = initApp({ innerHTML: '' }, createTestAdapters({ 'roomspec:v1': harness.storage._dump('roomspec:v1') }).adapters);
  assert.ok(app2.getState().project.plan.zones_interdites.some((z) => z.id === added.item.id));
  app2.destroy();
});

test('initApp manages fixes (4 types, 4 gonds modes, wall offset clamping) and semi_fixes (mur vs coordonnees)', () => {
  const rootEl = { innerHTML: '' };
  const harness = createTestAdapters();
  const app = initApp(rootEl, harness.adapters);

  // Create blank project for clean base counts
  app.createProject('Test Fixes');
  app.updatePiece({ largeur: 400, profondeur: 300 });

  // Add each fixe type
  const porte = app.addFixe('porte');
  assert.equal(porte.item.type, 'porte');
  assert.equal(porte.item.allege, 0);

  const fenetre = app.addFixe('fenetre');
  assert.equal(fenetre.item.type, 'fenetre');
  assert.ok(fenetre.item.allege > 0);

  const rad = app.addFixe('radiateur');
  assert.equal(rad.item.type, 'radiateur');
  assert.ok(rad.item.epaisseur > 0);
  assert.ok(rad.item.marge_thermique > 0);

  const col = app.addFixe('colonne');
  assert.equal(col.item.type, 'colonne');
  assert.ok(col.item.epaisseur > 0);

  // Clamp offset to [0, wallLen - largeur]
  app.updateFixe(porte.item.id, { mur: 'nord', largeur: 90, offset: 380 });
  let savedPorte = app.getState().project.plan.fixes.find((f) => f.id === porte.item.id);
  assert.equal(savedPorte.offset, 310);

  // Changing gonds adjusts debattement_interieur defaults cleanly
  app.updateFixe(porte.item.id, { gonds: 'double' });
  savedPorte = app.getState().project.plan.fixes.find((f) => f.id === porte.item.id);
  assert.equal(savedPorte.debattement_interieur, 45);

  app.updateFixe(porte.item.id, { gonds: 'aucun' });
  savedPorte = app.getState().project.plan.fixes.find((f) => f.id === porte.item.id);
  assert.equal(savedPorte.debattement_interieur, 0);

  const dupFix = app.duplicateFixe(rad.item.id);
  assert.equal(dupFix.ok, true);
  assert.notEqual(dupFix.item.id, rad.item.id);
  app.removeFixe(dupFix.item.id);
  assert.equal(app.getState().project.plan.fixes.length, 4);

  // Semi-fixes: mur and coordonnees
  const sfMur = app.addSemiFixe({ type: 'prise_fibre', ancrage: 'mur', mur: 'est', offset: 150, deplacable: false });
  assert.equal(sfMur.item.ancrage, 'mur');
  app.updateSemiFixe(sfMur.item.id, { offset: 999 });
  assert.equal(app.getState().project.plan.semi_fixes.find((s) => s.id === sfMur.item.id).offset, 300);

  // Switch ancrage to coordonnees
  app.updateSemiFixe(sfMur.item.id, { ancrage: 'coordonnees', x: 180, y: 120, deplacable: true });
  const switchedSf = app.getState().project.plan.semi_fixes.find((s) => s.id === sfMur.item.id);
  assert.equal(switchedSf.ancrage, 'coordonnees');
  assert.equal(switchedSf.x, 180);
  assert.equal(switchedSf.y, 120);
  assert.equal(switchedSf.deplacable, true);

  const dupSf = app.duplicateSemiFixe(sfMur.item.id);
  assert.equal(dupSf.ok, true);
  app.removeSemiFixe(dupSf.item.id);
  assert.equal(app.getState().project.plan.semi_fixes.length, 1);

  app.destroy();
});

test('initApp manages meubles catalog with FURNITURE_PRESETS picker, unique IDs, non-empty rotations, and variant ID sync', () => {
  const rootEl = { innerHTML: '' };
  const harness = createTestAdapters();
  const app = initApp(rootEl, harness.adapters);

  // Sample project already has a 'bureau'; adding preset 'bureau' should disambiguate ID
  const fromPreset = app.addFurnitureFromPreset('bureau');
  assert.equal(fromPreset.ok, true);
  assert.notEqual(fromPreset.item.id, 'bureau');
  assert.match(fromPreset.item.id, /^bureau_/);
  assert.equal(fromPreset.item.largeur, 140);
  assert.equal(fromPreset.item.profondeur, 70);

  // Custom furniture + non-empty rotations guard
  const custom = app.addCustomFurniture({ nom: 'Console entrée', largeur: 110, profondeur: 35 });
  assert.equal(custom.ok, true);

  const emptyRotRes = app.updateFurniture(custom.item.id, { rotations: [] });
  assert.equal(emptyRotRes.ok, false);
  assert.ok(app.getState().project.plan.meubles.find((m) => m.id === custom.item.id).rotations.length >= 1);

  // Renaming existing furniture ID updates matching placements in project.variantes
  const renameIdRes = app.updateFurniture('canape', { id: 'canape_salon' });
  assert.equal(renameIdRes.ok, true);
  assert.ok(app.getState().project.plan.meubles.some((m) => m.id === 'canape_salon'));
  assert.ok(app.getState().project.variantes[0].placements.some((p) => p.id === 'canape_salon'));
  assert.equal(app.getState().project.variantes[0].placements.some((p) => p.id === 'canape'), false);

  // Duplicate & remove
  const dup = app.duplicateFurniture(custom.item.id);
  assert.equal(dup.ok, true);
  assert.notEqual(dup.item.id, custom.item.id);
  app.removeFurniture(dup.item.id);

  // Verify preset selector rendered in UI HTML
  assert.match(rootEl.innerHTML, /data-action="preset-select"/);
  assert.match(rootEl.innerHTML, /Lit double 140×190/);

  app.destroy();
});

test('initApp toggles SVG layers, selects entities, and handles direct SVG drag & SE-resize with persistence', () => {
  const rootEl = { innerHTML: '' };
  const harness = createTestAdapters();
  const app = initApp(rootEl, harness.adapters);

  // Layer toggles update rendered SVG
  assert.match(app.getRenderedSvg(), /data-layer="grid"/);
  app.setLayer('grid', false);
  assert.doesNotMatch(app.getRenderedSvg(), /data-layer="grid"/);
  app.setLayer('semiFixed', false);
  assert.doesNotMatch(app.getRenderedSvg(), /data-entity-kind="semi_fixe"/);
  app.setLayer('clearances', false);
  assert.doesNotMatch(app.getRenderedSvg(), /data-layer="clearances"/);
  app.setLayer('dimensions', false);
  assert.doesNotMatch(app.getRenderedSvg(), /data-layer="dimensions"/);

  // Restore layers
  app.setLayer('grid', true);
  app.setLayer('semiFixed', true);
  app.setLayer('clearances', true);
  app.setLayer('dimensions', true);

  // Select entity highlights it in SVG
  app.selectEntity({ kind: 'fixe', id: 'porte_entree' });
  assert.match(app.getRenderedSvg(), /data-entity-kind="fixe" data-entity-id="porte_entree"[^>]*data-selected="true"/);

  // 1) Drag fixe along west wall (Y axis) and clamp to [0, 380 - 83 = 297]
  app.startDrag('fixe', 'porte_entree', { x: 10, y: 260 });
  app.moveDrag({ x: 50, y: 160 }); // dy = -100 -> offset 250 - 100 = 150
  assert.equal(app.getState().project.plan.fixes.find((f) => f.id === 'porte_entree').offset, 150);
  app.moveDrag({ x: 50, y: 500 }); // clamped to 297
  assert.equal(app.getState().project.plan.fixes.find((f) => f.id === 'porte_entree').offset, 297);
  app.endDrag();

  // 2) Drag fixe along south wall (X axis)
  app.startDrag('fixe', 'fenetre_sud', { x: 200, y: 375 });
  app.moveDrag({ x: 150, y: 340 }); // dx = -50 -> offset 140 - 50 = 90
  assert.equal(app.getState().project.plan.fixes.find((f) => f.id === 'fenetre_sud').offset, 90);
  app.endDrag();

  // 3) Drag semi_fixe (mur: sud -> X axis) and semi_fixe (coordonnees: plafonnier -> x, y)
  app.startDrag('semi_fixe', 'fibre', { x: 370, y: 375 });
  app.moveDrag({ x: 320, y: 375 }); // dx = -50 -> offset 370 - 50 = 320
  assert.equal(app.getState().project.plan.semi_fixes.find((s) => s.id === 'fibre').offset, 320);
  app.endDrag();

  app.startDrag('semi_fixe', 'plafonnier', { x: 210, y: 190 });
  app.moveDrag({ x: 255, y: 140 }); // dx = +45, dy = -50 -> (255, 140)
  let plaf = app.getState().project.plan.semi_fixes.find((s) => s.id === 'plafonnier');
  assert.equal(plaf.x, 255);
  assert.equal(plaf.y, 140);
  app.endDrag();

  // 4) Move zone_interdite and SE-resize zone_interdite
  app.startDrag('zone_interdite', 'decoupe_l', { x: 360, y: 40 });
  app.moveDrag({ x: 300, y: 90 }); // dx = -60, dy = +50 -> (280, 50)
  let zone = app.getState().project.plan.zones_interdites.find((z) => z.id === 'decoupe_l');
  assert.equal(zone.x, 280);
  assert.equal(zone.y, 50);
  app.endDrag();

  app.startDrag('zone_interdite_resize', 'decoupe_l', { x: 400, y: 160 });
  app.moveDrag({ x: 430, y: 200 }); // dx = +30, dy = +40 -> 150 x 150
  zone = app.getState().project.plan.zones_interdites.find((z) => z.id === 'decoupe_l');
  assert.equal(zone.largeur, 150);
  assert.equal(zone.profondeur, 150);
  // Min size clamp >= 10 cm
  app.moveDrag({ x: 100, y: 0 });
  zone = app.getState().project.plan.zones_interdites.find((z) => z.id === 'decoupe_l');
  assert.equal(zone.largeur, 10);
  assert.equal(zone.profondeur, 10);
  app.endDrag();

  // Persisted to storage on endDrag
  app.destroy();
  const app2 = initApp({ innerHTML: '' }, createTestAdapters({ 'roomspec:v1': harness.storage._dump('roomspec:v1') }).adapters);
  assert.equal(app2.getState().project.plan.fixes.find((f) => f.id === 'porte_entree').offset, 297);
  assert.equal(app2.getState().project.plan.semi_fixes.find((s) => s.id === 'plafonnier').x, 255);
  assert.equal(app2.getState().project.plan.zones_interdites.find((z) => z.id === 'decoupe_l').largeur, 10);
  app2.destroy();
});

test('initApp exports clean base plan SVG and 2x PNG via download adapter', async () => {
  const rootEl = { innerHTML: '' };
  const fakePngBlob = new Blob(['fake-png'], { type: 'image/png' });
  let rasterCalls = [];
  const harness = createTestAdapters();
  harness.adapters.rasterizeSvg = async (svgString, scale) => {
    rasterCalls.push({ svgString, scale });
    return fakePngBlob;
  };

  const app = initApp(rootEl, harness.adapters);
  app.selectEntity({ kind: 'fixe', id: 'porte_entree' });

  const exportedSvg = app.exportBasePlanSvg();
  assert.match(exportedSvg, /^<svg\b/);
  // Exported empty blueprint should NOT bake temporary UI selection highlight
  assert.doesNotMatch(exportedSvg, /data-selected="true"/);
  assert.equal(harness.downloads.length, 1);
  assert.match(harness.downloads[0].filename, /-plan-base\.svg$/);
  assert.equal(harness.downloads[0].mimeType, 'image/svg+xml;charset=utf-8');

  const pngBlob = await app.exportBasePlanPng();
  assert.equal(pngBlob, fakePngBlob);
  assert.equal(rasterCalls.length, 1);
  assert.equal(rasterCalls[0].scale, 2);
  assert.doesNotMatch(rasterCalls[0].svgString, /data-selected="true"/);
  assert.equal(harness.downloads.length, 2);
  assert.match(harness.downloads[1].filename, /-plan-base\.png$/);
  assert.equal(harness.downloads[1].mimeType, 'image/png');

  app.destroy();
});

test('initApp wires DOM pointer drag coordinate transform, form input preservation, layer toggles, and compiled roomspec.html boot', async () => {
  const vm = await import('node:vm');
  const { buildRoomSpec } = await import('../scripts/build.mjs');

  // Minimal DOM node supporting closest/querySelector/events for pointer & form delegation test
  function makeMockNode({ tag = 'div', dataset = {}, attrs = {}, parent = null, rect = null } = {}) {
    const listeners = new Map();
    const children = [];
    const node = {
      tagName: tag.toUpperCase(),
      dataset,
      value: '',
      checked: false,
      hidden: false,
      innerHTML: '',
      parentElement: parent,
      children,
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn);
      },
      dispatchEvent(evt) {
        evt.target = evt.target || node;
        evt.preventDefault = evt.preventDefault || (() => {});
        for (const fn of [...(listeners.get(evt.type) || [])]) {
          fn(evt);
        }
      },
      getAttribute(name) {
        return attrs[name] ?? null;
      },
      getBoundingClientRect() {
        return rect || { left: 0, top: 0, width: 576, height: 496 };
      },
      closest(selector) {
        let cur = node;
        while (cur) {
          if (selector === '[data-svg-stage="base"]' && cur.dataset?.svgStage === 'base') return cur;
          if (selector === '[data-entity-kind][data-entity-id]' && cur.dataset?.entityKind && cur.dataset?.entityId) return cur;
          if (selector === '[data-action]' && cur.dataset?.action) return cur;
          if (selector === '[data-project-dialog]' && cur.dataset?.projectDialog) return cur;
          if (selector === 'svg' && cur.tagName === 'SVG') return cur;
          if (selector === 'details.rs-section') return null;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelector() {
        return null;
      },
    };
    return node;
  }

  const rootEl = makeMockNode({ tag: 'div' });
  const stageEl = makeMockNode({ tag: 'div', dataset: { svgStage: 'base' }, parent: rootEl });
  // viewBox for 460x380 with margin 58 is "-58 -58 576 496"; 1:1 scale on rect 576x496 at (0,0)
  const svgEl = makeMockNode({
    tag: 'svg',
    attrs: { viewBox: '-58 -58 576 496' },
    rect: { left: 0, top: 0, width: 576, height: 496 },
    parent: stageEl,
  });
  stageEl.querySelector = (sel) => (sel === 'svg' ? svgEl : null);
  const zoneGroup = makeMockNode({
    tag: 'g',
    dataset: { entityKind: 'zone_interdite', entityId: 'decoupe_l' },
    parent: svgEl,
  });
  const resizeHandle = makeMockNode({
    tag: 'rect',
    dataset: { entityKind: 'zone_interdite_resize', entityId: 'decoupe_l' },
    parent: zoneGroup,
  });

  const regionNodes = {
    '[data-region="svg-stage"]': stageEl,
    '[data-svg-stage="base"] svg': svgEl,
    '[data-region="footer"]': makeMockNode({ parent: rootEl }),
    '[data-region="stage-footer"]': makeMockNode({ parent: rootEl }),
    '[data-region="sidebar"]': makeMockNode({ parent: rootEl }),
    '[data-region="metrics-strip"]': makeMockNode({ parent: rootEl }),
    '[data-region="toolbar"]': makeMockNode({ parent: rootEl }),
    '[data-region="header"]': makeMockNode({ parent: rootEl }),
    '[data-region="nav"]': makeMockNode({ parent: rootEl }),
    '[data-region="feedback"]': makeMockNode({ parent: rootEl }),
    '[data-region="print-header"]': makeMockNode({ parent: rootEl }),
    '[data-region="ai-slot"]': makeMockNode({ parent: rootEl }),
    '[data-region="variants-slot"]': makeMockNode({ parent: rootEl }),
  };
  rootEl.querySelector = (sel) => regionNodes[sel] || null;

  const harness = createTestAdapters();
  const app = initApp(rootEl, harness.adapters);

  // Simulate pointerdown -> pointermove -> pointerup on SE resize handle via DOM events
  // Start at client (58 + 460, 58 + 110), move by (+0, +30) -> profondeur 110 + 30 = 140
  rootEl.dispatchEvent({ type: 'pointerdown', button: 0, clientX: 518, clientY: 168, target: resizeHandle });
  rootEl.dispatchEvent({ type: 'pointermove', clientX: 518, clientY: 198 });
  rootEl.dispatchEvent({ type: 'pointerup', clientX: 518, clientY: 198 });

  const resizedZone = app.getState().project.plan.zones_interdites.find((z) => z.id === 'decoupe_l');
  assert.equal(resizedZone.profondeur, 140);

  // Layer toggle change event
  const gridToggle = makeMockNode({ tag: 'input', dataset: { layerToggle: 'grid' }, parent: rootEl });
  gridToggle.checked = false;
  rootEl.dispatchEvent({ type: 'change', target: gridToggle });
  assert.equal(app.getState().layers.grid, false);

  // Action button click for SVG export
  const exportBtn = makeMockNode({ tag: 'button', dataset: { action: 'export-base-svg' }, parent: rootEl });
  rootEl.dispatchEvent({ type: 'click', target: exportBtn });
  assert.equal(harness.downloads.length, 1);

  app.destroy();

  // Also verify compiled roomspec.html inline script boots cleanly in isolated VM context
  const built = buildRoomSpec({ write: false });
  const vmRoot = { innerHTML: '' };
  const lsMap = new Map();
  const sandbox = {
    window: {
      localStorage: {
        getItem: (k) => (lsMap.has(k) ? lsMap.get(k) : null),
        setItem: (k, v) => lsMap.set(k, String(v)),
        removeItem: (k) => lsMap.delete(k),
      },
    },
    document: {
      readyState: 'complete',
      addEventListener() {},
      getElementById(id) {
        return id === 'roomspec-app' ? vmRoot : null;
      },
    },
    setTimeout,
    Blob,
    URL,
    JSON,
    Math,
    Number,
    String,
    Array,
    Object,
    Map,
    Set,
    Date,
    Promise,
    Error,
    RegExp,
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(built.js, sandbox);
  assert.match(vmRoot.innerHTML, /Salon-bureau en L — 460 × 380 cm/);
  assert.match(vmRoot.innerHTML, /<svg\b[^>]*data-room-width="460"/);
  assert.ok(lsMap.has('roomspec:v1'));
});

test('initApp AI view generates live prompt with nbVariantes & free instruction, copies AI packet, exports empty plan, and imports fenced AI responses with errors/warnings and initial snapshot', async () => {
  const rootEl = { innerHTML: '' };
  const harness = createTestAdapters();
  const app = initApp(rootEl, harness.adapters);

  app.setView('ai');
  assert.equal(app.getState().activeView, 'ai');
  assert.match(rootEl.innerHTML, /Copier le paquet IA/);
  assert.match(rootEl.innerHTML, /data-ai-field="nbVariantes"/);
  assert.match(rootEl.innerHTML, /data-ai-field="userInstruction"/);
  assert.match(rootEl.innerHTML, /data-ai-field="rawResponse"/);
  assert.match(rootEl.innerHTML, /data-action="export-base-svg"/);
  assert.match(rootEl.innerHTML, /data-action="export-base-png"/);

  // Update nbVariantes and free instruction -> prompt preview updates live
  app.setAiOptions({ nbVariantes: 2, userInstruction: 'Priorité télétravail près de la fenêtre' });
  const prompt = app.getInitialPrompt();
  assert.match(prompt, /\b2\s+variantes?\b/i);
  assert.ok(prompt.includes('Priorité télétravail près de la fenêtre'));
  assert.ok(rootEl.innerHTML.includes('Priorité télétravail près de la fenêtre'));

  // Copy AI packet to clipboard
  const copyRes = await app.copyInitialPrompt();
  assert.equal(copyRes.ok, true);
  assert.equal(harness.clipboardWrites.length, 1);
  assert.equal(harness.clipboardWrites[0], prompt);
  assert.match(app.getState().feedback.message, /paquet ia/i);

  // Reject truncated AI JSON without clobbering existing sample variants
  const beforeCount = app.getState().project.variantes.length;
  const badRes = app.importAiResponse('```json\n{"variantes":[{"nom":"Tronc"');
  assert.equal(badRes.ok, false);
  assert.ok(badRes.errors.length >= 1);
  assert.match(badRes.errors[0], /tronqu/i);
  assert.equal(app.getState().project.variantes.length, beforeCount);
  assert.match(rootEl.innerHTML, /tronqu/i);

  // Import valid Markdown-fenced AI response with trailing comma warning
  const sample = app.getState().project;
  const validFenced = [
    'Voici deux propositions :',
    '```json',
    JSON.stringify({
      variantes: [
        {
          nom: 'Variante IA 1 — Bureau est',
          placements: sample.variantes[0].placements,
          points_forts: ['Passage fluide'],
          compromis: ['Aucun'],
        },
        {
          nom: 'Variante IA 2 — Salon centré',
          placements: sample.variantes[1].placements,
          points_forts: ['Vue ouverte'],
          compromis: ['Fauteuil proche porte'],
        },
      ],
    }, null, 2).replace(/"Aucun"\s+\]/, '"Aucun",\n      ]'),
    '```',
  ].join('\n');

  const importRes = app.importAiResponse(validFenced);
  assert.equal(importRes.ok, true);
  assert.equal(importRes.variants.length, 2);
  assert.ok(importRes.warnings.some((w) => /virgule finale/i.test(w)));
  assert.equal(app.getState().project.variantes.length, 2);
  assert.equal(app.getState().project.variantes[0].nom, 'Variante IA 1 — Bureau est');
  assert.equal(app.getState().project.active_variant_index, 0);
  assert.match(rootEl.innerHTML, /Variante IA 1 — Bureau est/);
  assert.match(rootEl.innerHTML, /virgule finale/i);

  // Snapshot preserved: modifying imported variant then resetting restores exact AI import
  const originalX = app.getState().project.variantes[0].placements.find((p) => p.id === 'canape').x;
  app.moveVariantFurniture('canape', originalX + 25, 10, { snap: false });
  assert.equal(app.getState().project.variantes[0].placements.find((p) => p.id === 'canape').x, originalX + 25);
  app.resetVariantToSnapshot(0);
  assert.equal(app.getState().project.variantes[0].placements.find((p) => p.id === 'canape').x, originalX);

  app.destroy();
});

test('initApp Variants view switches tabs vs comparison board, displays validation scoreBreakdown/metrics/points_forts/compromis, and highlights clicked issues', () => {
  const rootEl = { innerHTML: '' };
  const harness = createTestAdapters();
  const app = initApp(rootEl, harness.adapters);

  app.setView('variants');
  assert.equal(app.getState().activeView, 'variants');
  assert.equal(app.getState().variantsView.displayMode, 'tabs');

  // Variant 0 (Valide 100/100)
  const report0 = app.getVariantValidation(0);
  assert.equal(report0.status, 'valide');
  assert.equal(report0.score, 100);
  assert.match(rootEl.innerHTML, /data-svg-stage="variants"/);
  assert.match(rootEl.innerHTML, /100\/100/);
  assert.match(rootEl.innerHTML, /71\s*%/);
  assert.match(rootEl.innerHTML, /Bureau placé sous la fenêtre/);
  assert.match(rootEl.innerHTML, /Table basse volontairement espacée/);

  // Switch to Variant 1 (Invalide, door_swing_collision, narrow_passage 20 cm)
  app.selectVariant(1);
  assert.equal(app.getState().project.active_variant_index, 1);
  const report1 = app.getVariantValidation(1);
  assert.equal(report1.status, 'invalide');
  assert.ok(report1.score <= 49);
  assert.match(rootEl.innerHTML, /Invalide/);
  assert.match(rootEl.innerHTML, new RegExp(`${report1.score}/100`));
  assert.match(rootEl.innerHTML, /20 cm/);
  assert.match(rootEl.innerHTML, /data-action="highlight-issue" data-issue-index="0"/);
  for (const item of report1.scoreBreakdown) {
    assert.ok(rootEl.innerHTML.includes(String(item.delta)));
  }

  // Highlight issue 0 -> SVG shows data-highlighted="true"
  app.highlightIssue(0);
  assert.equal(app.getState().variantsView.highlightedIssueIndex, 0);
  assert.match(app.getRenderedVariantSvg(), /data-issue-index="0"[^>]*data-highlighted="true"/);

  // Toggle same issue again -> clears highlight
  app.highlightIssue(0);
  assert.equal(app.getState().variantsView.highlightedIssueIndex, null);
  assert.doesNotMatch(app.getRenderedVariantSvg(), /data-highlighted="true"/);

  // Switch to comparison mode -> renders synchronized renderComparisonSvg with clickable cards
  app.setVariantDisplayMode('comparison');
  assert.equal(app.getState().variantsView.displayMode, 'comparison');
  assert.match(rootEl.innerHTML, /data-svg-stage="comparison"/);
  const compSvg = app.getRenderedComparisonSvg();
  assert.match(compSvg, /data-variant-count="2"/);
  assert.match(compSvg, /data-variant-index="0"/);
  assert.match(compSvg, /data-variant-index="1"/);

  // Clicking a comparison card selects variant 0 and returns to tabs mode
  const fakeCard = {
    dataset: { variantIndex: '0' },
    closest(sel) {
      if (sel === '[data-action]') return null;
      if (sel === '[data-variant-index]') return this;
      return null;
    },
  };
  app.destroy();

  // Re-test with rich mock DOM supporting click delegation on [data-variant-index]
  const listeners = new Map();
  const richRoot = {
    innerHTML: '',
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    querySelector() {
      return null;
    },
    dispatchEvent(evt) {
      for (const fn of [...(listeners.get(evt.type) || [])]) fn(evt);
    },
  };
  const app2 = initApp(richRoot, createTestAdapters().adapters);
  app2.setView('variants');
  app2.selectVariant(1);
  app2.setVariantDisplayMode('comparison');
  richRoot.dispatchEvent({ type: 'click', target: fakeCard });
  assert.equal(app2.getState().project.active_variant_index, 0);
  assert.equal(app2.getState().variantsView.displayMode, 'tabs');

  app2.destroy();
});

test('initApp Variants direct manipulation supports SVG drag with live revalidation, 1/5 cm + <=6 cm snap, keyboard arrows/R/Shift+R, quick inspector, and 50-step per-variant Undo/Redo', () => {
  function makeVariantDomNode({ tag = 'div', dataset = {}, attrs = {}, parent = null, rect = null } = {}) {
    const listeners = new Map();
    const node = {
      tagName: tag.toUpperCase(),
      dataset,
      value: '',
      checked: false,
      hidden: false,
      innerHTML: '',
      parentElement: parent,
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn);
      },
      dispatchEvent(evt) {
        evt.target = evt.target || node;
        evt.preventDefault = evt.preventDefault || (() => {});
        for (const fn of [...(listeners.get(evt.type) || [])]) fn(evt);
      },
      getAttribute(name) {
        return attrs[name] ?? null;
      },
      getBoundingClientRect() {
        return rect || { left: 0, top: 0, width: 576, height: 496 };
      },
      closest(selector) {
        let cur = node;
        while (cur) {
          if (selector === '[data-svg-stage="base"]' && cur.dataset?.svgStage === 'base') return cur;
          if (selector === '[data-svg-stage="variants"]' && cur.dataset?.svgStage === 'variants') return cur;
          if (selector === '[data-entity-kind]' && cur.dataset?.entityKind) return cur;
          if (selector === '[data-entity-kind][data-entity-id]' && cur.dataset?.entityKind && cur.dataset?.entityId) return cur;
          if (selector === '[data-action]' && cur.dataset?.action) return cur;
          if (selector === '[data-variant-index]' && cur.dataset?.variantIndex !== undefined) return cur;
          if (selector === 'svg' && cur.tagName === 'SVG') return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelector() {
        return null;
      },
    };
    return node;
  }

  const rootEl = makeVariantDomNode({ tag: 'div' });
  const stageEl = makeVariantDomNode({ tag: 'div', dataset: { svgStage: 'variants' }, parent: rootEl });
  const svgEl = makeVariantDomNode({
    tag: 'svg',
    attrs: { viewBox: '-58 -58 576 496' },
    rect: { left: 0, top: 0, width: 576, height: 496 },
    parent: stageEl,
  });
  stageEl.querySelector = (sel) => (sel === 'svg' ? svgEl : null);
  const fauteuilEl = makeVariantDomNode({
    tag: 'g',
    dataset: { entityKind: 'meuble', entityId: 'fauteuil' },
    parent: svgEl,
  });
  const panelEl = makeVariantDomNode({ parent: rootEl });
  const inspectorEl = makeVariantDomNode({ parent: rootEl });
  const toolbarEl = makeVariantDomNode({ parent: rootEl });
  const footerEl = makeVariantDomNode({ parent: rootEl });
  const tabsEl = makeVariantDomNode({ parent: rootEl });

  const regions = {
    '[data-region="variant-stage"]': stageEl,
    '[data-svg-stage="variants"] svg': svgEl,
    '[data-region="variant-panel"]': panelEl,
    '[data-region="variant-inspector-slot"]': inspectorEl,
    '[data-region="variant-toolbar"]': toolbarEl,
    '[data-region="variant-footer"]': footerEl,
    '[data-region="variant-tabs"]': tabsEl,
    '[data-region="nav"]': makeVariantDomNode({ parent: rootEl }),
    '[data-region="feedback"]': makeVariantDomNode({ parent: rootEl }),
    '[data-region="print-header"]': makeVariantDomNode({ parent: rootEl }),
    '[data-region="variants-slot"]': makeVariantDomNode({ parent: rootEl }),
    '[data-region="ai-slot"]': makeVariantDomNode({ parent: rootEl }),
  };
  rootEl.querySelector = (sel) => regions[sel] || null;

  const harness = createTestAdapters();
  const app = initApp(rootEl, harness.adapters);

  app.setView('variants');
  app.selectVariant(1); // Variante B: fauteuil at (20, 250) -> invalide
  assert.equal(app.getVariantValidation(1).status, 'invalide');

  // 1) DOM pointer drag fauteuil from (20, 250) to (4, 162) with snap enabled ->
  // X=4 is <= 6 cm from west wall (0), so edge snap pulls X to 0!
  // Moving fauteuil to (0, 162) fixes Variante B in real time -> status becomes 'valide' (100/100)
  rootEl.dispatchEvent({ type: 'pointerdown', button: 0, clientX: 58 + 30, clientY: 58 + 260, target: fauteuilEl });
  assert.equal(app.getState().variantsView.selectedFurnitureId, 'fauteuil');
  rootEl.dispatchEvent({ type: 'pointermove', clientX: 58 + 14, clientY: 58 + 172 }); // dx=-16 -> rawX=4 (snaps to 0), dy=-88 -> rawY=162
  const liveMoved = app.getState().project.variantes[1].placements.find((p) => p.id === 'fauteuil');
  assert.equal(liveMoved.x, 0);
  assert.equal(liveMoved.y, 162);
  const fixedRep = app.getVariantValidation(1);
  assert.equal(fixedRep.errorCount, 0);
  assert.equal(fixedRep.status, 'avertissements');
  assert.equal(fixedRep.score, 94);
  rootEl.dispatchEvent({ type: 'pointerup', clientX: 58 + 14, clientY: 58 + 172 });
  assert.equal(app.getState().variantsView.canUndo, true);

  // Verify snap grid 5cm vs magnetic edge <= 6 cm on forbidden zone decoupe_l (x=340)
  // Using startDrag/moveDrag directly with fauteuil (85x85): rawX=250 -> right edge 335 (5 cm from 340) -> snaps to 255!
  app.startDrag('meuble', 'fauteuil', { x: 40, y: 200 });
  app.moveDrag({ x: 290, y: 200 }); // dx=+250, rawX=250 -> snaps to 255 (255 + 85 = 340)
  assert.equal(app.getState().project.variantes[1].placements.find((p) => p.id === 'fauteuil').x, 255);
  // Turn snap off -> exact integer rawX = 251
  app.endDrag();
  app.setSnapOptions({ enabled: false });
  app.startDrag('meuble', 'fauteuil', { x: 260, y: 200 });
  app.moveDrag({ x: 256, y: 200 }); // dx=-4 -> 255 - 4 = 251
  assert.equal(app.getState().project.variantes[1].placements.find((p) => p.id === 'fauteuil').x, 251);
  app.endDrag();

  // Undo back to (0, 162) then (20, 250)
  app.undoVariant();
  assert.equal(app.getState().project.variantes[1].placements.find((p) => p.id === 'fauteuil').x, 255);
  app.undoVariant();
  assert.equal(app.getState().project.variantes[1].placements.find((p) => p.id === 'fauteuil').x, 0);

  // 2) Keyboard arrows (±1 cm and Shift ±5 cm), even when snap is ON
  app.setSnapOptions({ enabled: true, gridStep: 5 });
  app.selectVariantFurniture('fauteuil');
  rootEl.dispatchEvent({ type: 'keydown', key: 'ArrowRight', shiftKey: false, target: rootEl });
  assert.equal(app.getState().project.variantes[1].placements.find((p) => p.id === 'fauteuil').x, 1);
  rootEl.dispatchEvent({ type: 'keydown', key: 'ArrowRight', shiftKey: true, target: rootEl });
  assert.equal(app.getState().project.variantes[1].placements.find((p) => p.id === 'fauteuil').x, 6);
  rootEl.dispatchEvent({ type: 'keydown', key: 'ArrowUp', shiftKey: true, target: rootEl });
  assert.equal(app.getState().project.variantes[1].placements.find((p) => p.id === 'fauteuil').y, 157);

  // Typing inside an <input> must NOT move/rotate furniture
  const textInput = makeVariantDomNode({ tag: 'input', parent: rootEl });
  rootEl.dispatchEvent({ type: 'keydown', key: 'ArrowLeft', target: textInput });
  assert.equal(app.getState().project.variantes[1].placements.find((p) => p.id === 'fauteuil').x, 6);

  // 3) Rotation R (next allowed) and Shift+R (force disallowed -> triggers invalid_rotation)
  app.updateFurniture('fauteuil', { rotations: [0, 270] });
  app.selectVariantFurniture('fauteuil');
  // Current rot is 270; next allowed in [0, 270] is 0 -> face_avant becomes 'sud'
  rootEl.dispatchEvent({ type: 'keydown', key: 'r', shiftKey: false, target: rootEl });
  let rotated = app.getState().project.variantes[1].placements.find((p) => p.id === 'fauteuil');
  assert.equal(rotated.rotation, 0);
  assert.equal(rotated.face_avant, 'sud');

  // Shift+R forces 90 even though only [0, 270] are allowed -> invalid_rotation error!
  rootEl.dispatchEvent({ type: 'keydown', key: 'R', shiftKey: true, target: rootEl });
  rotated = app.getState().project.variantes[1].placements.find((p) => p.id === 'fauteuil');
  assert.equal(rotated.rotation, 90);
  assert.equal(rotated.face_avant, 'ouest');
  assert.ok(app.getVariantValidation(1).issues.some((i) => i.code === 'invalid_rotation' && i.furnitureId === 'fauteuil'));

  // Quick inspector update + Ctrl+Z / Ctrl+Y
  app.updateVariantPlacement('fauteuil', { x: 10, y: 162, rotation: 270 });
  assert.equal(app.getState().project.variantes[1].placements.find((p) => p.id === 'fauteuil').x, 10);
  rootEl.dispatchEvent({ type: 'keydown', key: 'z', ctrlKey: true, target: rootEl });
  assert.equal(app.getState().project.variantes[1].placements.find((p) => p.id === 'fauteuil').rotation, 90);
  rootEl.dispatchEvent({ type: 'keydown', key: 'y', ctrlKey: true, target: rootEl });
  assert.equal(app.getState().project.variantes[1].placements.find((p) => p.id === 'fauteuil').x, 10);

  // 4) Per-variant Undo history capped at 50 steps & independent across variants
  app.selectVariant(0);
  for (let step = 1; step <= 55; step += 1) {
    app.moveVariantFurniture('canape', step, 0, { snap: false });
  }
  let undoCount = 0;
  while (app.getState().variantsView.canUndo) {
    app.undoVariant();
    undoCount += 1;
  }
  assert.equal(undoCount, 50);
  assert.equal(app.getState().project.variantes[0].placements.find((p) => p.id === 'canape').x, 5);

  // Variant 1 still has its own independent Undo stack!
  app.selectVariant(1);
  assert.equal(app.getState().variantsView.canUndo, true);

  // Reset to AI snapshot can also be undone!
  app.resetVariantToSnapshot(1);
  assert.equal(app.getState().project.variantes[1].placements.find((p) => p.id === 'fauteuil').x, 20);
  app.undoVariant();
  assert.equal(app.getState().project.variantes[1].placements.find((p) => p.id === 'fauteuil').x, 10);

  app.destroy();
});

test('initApp supports Ø 70/90 cm passage gauge collision & drag, 2-point ruler tool, double AI prompt loops with manual edits, and SVG/PNG/Print exports', async () => {
  const vm = await import('node:vm');
  const { buildRoomSpec } = await import('../scripts/build.mjs');

  function makeDomNode({ tag = 'div', dataset = {}, attrs = {}, parent = null, rect = null } = {}) {
    const listeners = new Map();
    const node = {
      tagName: tag.toUpperCase(),
      dataset,
      value: '',
      checked: false,
      hidden: false,
      innerHTML: '',
      parentElement: parent,
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn);
      },
      dispatchEvent(evt) {
        evt.target = evt.target || node;
        evt.preventDefault = evt.preventDefault || (() => {});
        for (const fn of [...(listeners.get(evt.type) || [])]) fn(evt);
      },
      getAttribute(name) {
        return attrs[name] ?? null;
      },
      getBoundingClientRect() {
        return rect || { left: 0, top: 0, width: 576, height: 496 };
      },
      closest(selector) {
        let cur = node;
        while (cur) {
          if (selector === '[data-svg-stage="variants"]' && cur.dataset?.svgStage === 'variants') return cur;
          if (selector === '[data-entity-kind]' && cur.dataset?.entityKind) return cur;
          if (selector === '[data-action]' && cur.dataset?.action) return cur;
          if (selector === 'svg' && cur.tagName === 'SVG') return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelector() {
        return null;
      },
    };
    return node;
  }

  const rootEl = makeDomNode({ tag: 'div' });
  const stageEl = makeDomNode({ tag: 'div', dataset: { svgStage: 'variants' }, parent: rootEl });
  const svgEl = makeDomNode({
    tag: 'svg',
    attrs: { viewBox: '-58 -58 576 496' },
    rect: { left: 0, top: 0, width: 576, height: 496 },
    parent: stageEl,
  });
  stageEl.querySelector = (sel) => (sel === 'svg' ? svgEl : null);
  const gaugeEl = makeDomNode({ tag: 'g', dataset: { entityKind: 'gauge' }, parent: svgEl });

  const regions = {
    '[data-region="variant-stage"]': stageEl,
    '[data-svg-stage="variants"] svg': svgEl,
    '[data-region="variant-toolbar"]': makeDomNode({ parent: rootEl }),
    '[data-region="variant-footer"]': makeDomNode({ parent: rootEl }),
    '[data-region="variant-validation"]': makeDomNode({ parent: rootEl }),
    '[data-region="variant-inspector"]': makeDomNode({ parent: rootEl }),
    '[data-region="variant-relance"]': makeDomNode({ parent: rootEl }),
    '[data-region="variant-tabs"]': makeDomNode({ parent: rootEl }),
    '[data-region="feedback"]': makeDomNode({ parent: rootEl }),
    '[data-region="variants-slot"]': makeDomNode({ parent: rootEl }),
    '[data-region="ai-slot"]': makeDomNode({ parent: rootEl }),
    '[data-region="nav"]': makeDomNode({ parent: rootEl }),
    '[data-region="print-header"]': makeDomNode({ parent: rootEl }),
  };
  rootEl.querySelector = (sel) => regions[sel] || null;

  const fakePngBlob = new Blob(['png-bytes'], { type: 'image/png' });
  const rasterCalls = [];
  const harness = createTestAdapters();
  harness.adapters.rasterizeSvg = async (svgStr, scale) => {
    rasterCalls.push({ svgStr, scale });
    return fakePngBlob;
  };

  const app = initApp(rootEl, harness.adapters);
  app.setView('variants');
  app.selectVariant(0); // Variante A

  // 1) Passage gauge Ø 70 / 90 cm: open corridor over tapis (au_sol: true) is clear at (125, 195),
  // whereas overlapping solid canape at (50, 50) turns collides=true!
  app.setGaugeOptions({ enabled: true, diameter: 70, x: 125, y: 195 });
  assert.equal(app.getState().layers.gauge, true);
  assert.equal(app.getState().variantsView.gauge.diameter, 70);
  assert.equal(app.getState().variantsView.gauge.collides, false);
  assert.match(app.getRenderedVariantSvg(), /data-entity-kind="gauge" data-diameter="70" data-collides="false"/);

  // Switch to Ø 90 cm at same (125, 195): table_basse starts at x=160 (dist 35 < 45) -> collides=true!
  app.setGaugeOptions({ diameter: 90 });
  assert.equal(app.getState().variantsView.gauge.diameter, 90);
  assert.equal(app.getState().variantsView.gauge.collides, true);
  assert.match(app.getRenderedVariantSvg(), /data-entity-kind="gauge" data-diameter="90" data-collides="true"/);

  // Drag gauge via DOM pointer events into open area (130, 265) -> clears fauteuil/table_basse/bureau (collides=false)
  rootEl.dispatchEvent({ type: 'pointerdown', button: 0, clientX: 58 + 125, clientY: 58 + 195, target: gaugeEl });
  rootEl.dispatchEvent({ type: 'pointermove', clientX: 58 + 130, clientY: 58 + 265 });
  rootEl.dispatchEvent({ type: 'pointerup', clientX: 58 + 130, clientY: 58 + 265 });
  assert.equal(app.getState().variantsView.gauge.x, 130);
  assert.equal(app.getState().variantsView.gauge.y, 265);
  assert.equal(app.getState().variantsView.gauge.collides, false);

  // 2) 2-point ruler tool via DOM pointer drag (from (100, 100) to (180, 160) -> dist 100 cm)
  app.setRulerActive(true);
  assert.equal(app.getState().variantsView.rulerActive, true);
  rootEl.dispatchEvent({ type: 'pointerdown', button: 0, clientX: 58 + 100, clientY: 58 + 100, target: svgEl });
  rootEl.dispatchEvent({ type: 'pointermove', clientX: 58 + 180, clientY: 58 + 160 });
  rootEl.dispatchEvent({ type: 'pointerup', clientX: 58 + 180, clientY: 58 + 160 });
  assert.deepEqual(app.getState().variantsView.ruler, { x1: 100, y1: 100, x2: 180, y2: 160 });
  const svgWithRuler = app.getRenderedVariantSvg();
  assert.match(svgWithRuler, /data-entity-kind="ruler"/);
  assert.match(svgWithRuler, /100 cm/);
  app.clearRuler();
  assert.equal(app.getState().variantsView.ruler, null);

  // 3) Double AI prompt loop after manual edit on Variant 1
  app.selectVariant(1);
  app.moveVariantFurniture('fauteuil', 25, 255, { snap: false });
  const corrRes = await app.copyCorrectionPrompt();
  assert.equal(corrRes.ok, true);
  assert.match(harness.clipboardWrites.at(-1), /\[BLOQUANT\]/);
  assert.match(harness.clipboardWrites.at(-1), /"x": 25/);
  assert.match(harness.clipboardWrites.at(-1), /"y": 255/);

  app.setRefinementInstruction('Garde le canapé en haut et libère 90 cm devant la porte');
  const refRes = await app.copyRefinementPrompt();
  assert.equal(refRes.ok, true);
  assert.match(harness.clipboardWrites.at(-1), /Garde le canapé en haut et libère 90 cm devant la porte/);
  assert.match(harness.clipboardWrites.at(-1), /"x": 25/);

  // 4) Exports: active variant SVG/PNG, comparison SVG/PNG, and Print A4
  app.selectVariantFurniture('fauteuil');
  const varSvg = app.exportVariantSvg();
  assert.match(varSvg, /^<svg\b/);
  assert.doesNotMatch(varSvg, /data-selected="true"/);
  assert.match(harness.downloads.at(-1).filename, /\.svg$/);

  const varPng = await app.exportVariantPng();
  assert.equal(varPng, fakePngBlob);
  assert.equal(rasterCalls.at(-1).scale, 2);
  assert.match(harness.downloads.at(-1).filename, /\.png$/);

  const compSvg = app.exportComparisonSvg();
  assert.match(compSvg, /data-variant-count="2"/);
  assert.match(harness.downloads.at(-1).filename, /-comparatif\.svg$/);

  const compPng = await app.exportComparisonPng();
  assert.equal(compPng, fakePngBlob);
  assert.match(harness.downloads.at(-1).filename, /-comparatif\.png$/);

  const printBtn = makeDomNode({ tag: 'button', dataset: { action: 'print-plan' }, parent: rootEl });
  rootEl.dispatchEvent({ type: 'click', target: printBtn });
  assert.equal(harness.getPrintCount(), 1);

  app.destroy();

  // 5) Rebuild and verify single-file roomspec.html boots and renders AI & Variants cleanly
  const built = buildRoomSpec({ write: true });
  assert.doesNotThrow(() => new Function(built.js));
  const vmRoot = { innerHTML: '' };
  const lsMap = new Map();
  const sandbox = {
    window: {
      localStorage: {
        getItem: (k) => (lsMap.has(k) ? lsMap.get(k) : null),
        setItem: (k, v) => lsMap.set(k, String(v)),
        removeItem: (k) => lsMap.delete(k),
      },
    },
    document: {
      readyState: 'complete',
      addEventListener() {},
      removeEventListener() {},
      getElementById: (id) => (id === 'roomspec-app' ? vmRoot : null),
    },
    setTimeout,
    Blob,
    URL,
    JSON,
    Math,
    Number,
    String,
    Array,
    Object,
    Map,
    Set,
    WeakSet,
    Date,
    Promise,
    Error,
    RegExp,
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(built.js, sandbox);
  assert.match(vmRoot.innerHTML, /Copier le paquet IA/);
  assert.match(vmRoot.innerHTML, /Copier relance corrections/);
  assert.match(vmRoot.innerHTML, /Côte à côte/);
});

test('initApp uses single roomspec:v1 key, persists layers & snapshots across reload, supports free-form semi_fixes.type, fixes type/gonds/rename/printHeader bugs, and escapes IDs', () => {
  const harness = createTestAdapters();
  const rootEl = { innerHTML: '' };
  const app = initApp(rootEl, harness.adapters);

  // 1) No separate 'roomspec:v1:snapshots' key in storage
  assert.equal(harness.storage._dump('roomspec:v1:snapshots'), undefined);
  assert.ok(harness.storage._dump('roomspec:v1'));

  // 2) Layer persistence across page reload (via roomspec:v1 only)
  app.setLayer('grid', false);
  app.setLayer('dimensions', false);
  app.setLayer('gauge', true);
  assert.equal(harness.storage._dump('roomspec:v1:snapshots'), undefined);

  // 3) Free-form semi_fixes.type with datalist of presets
  assert.match(rootEl.innerHTML, /<datalist\s+id="rs-semi-fixe-types"/);
  assert.match(rootEl.innerHTML, /<input[^>]*list="rs-semi-fixe-types"[^>]*data-prop="type"/);
  const customSf = app.addSemiFixe({ type: 'thermostat_salon', ancrage: 'mur', mur: 'nord', offset: 120 });
  assert.equal(customSf.item.type, 'thermostat_salon');
  app.updateSemiFixe(customSf.item.id, { type: 'tableau_elec' });
  assert.equal(app.getState().project.plan.semi_fixes.find((s) => s.id === customSf.item.id).type, 'tableau_elec');

  // 4) Fix type-change & gonds rules
  const p = app.addFixe({ type: 'porte', mur: 'nord', offset: 20, largeur: 90, gonds: 'debut', debattement_interieur: 75, allege: 0 });
  // Switching single -> single ('debut' -> 'fin') preserves custom debattement_interieur (75)
  app.updateFixe(p.item.id, { gonds: 'fin' });
  assert.equal(app.getState().project.plan.fixes.find((f) => f.id === p.item.id).debattement_interieur, 75);
  // Explicit debattement_interieur on gonds change is not clobbered
  app.updateFixe(p.item.id, { gonds: 'double', debattement_interieur: 40 });
  assert.equal(app.getState().project.plan.fixes.find((f) => f.id === p.item.id).debattement_interieur, 40);
  // Changing porte -> fenetre defaults allege to 90 if it was 0
  app.updateFixe(p.item.id, { type: 'fenetre' });
  assert.equal(app.getState().project.plan.fixes.find((f) => f.id === p.item.id).allege, 90);
  // Changing fenetre -> porte resets allege to 0
  app.updateFixe(p.item.id, { type: 'porte' });
  assert.equal(app.getState().project.plan.fixes.find((f) => f.id === p.item.id).allege, 0);

  // 5) Canonical glossary label for gauge and no unused 'Réinit. meuble' button
  app.setView('variants');
  app.selectVariantFurniture('canape');
  assert.match(rootEl.innerHTML, /Jauge de passage \(70\/90 cm\)/);
  assert.doesNotMatch(rootEl.innerHTML, /Réinit\.\s*meuble/);

  // 6) updateFurniture ID rename propagates to stored AI snapshots AND Undo/Redo history
  const origCanapeX = app.getState().project.variantes[0].placements.find((pl) => pl.id === 'canape').x;
  app.moveVariantFurniture('canape', origCanapeX + 20, 0, { snap: false });
  app.moveVariantFurniture('canape', origCanapeX + 40, 0, { snap: false });
  app.undoVariant(); // moves back to +20, puts +40 in redo stack
  const renamed = app.updateFurniture('canape', { id: 'canape_principal' });
  assert.equal(renamed.ok, true);
  // Redo should use renamed ID 'canape_principal'
  app.redoVariant();
  assert.ok(app.getState().project.variantes[0].placements.some((pl) => pl.id === 'canape_principal' && pl.x === origCanapeX + 40));
  assert.equal(app.getState().project.variantes[0].placements.some((pl) => pl.id === 'canape'), false);
  // Undo should also use renamed ID 'canape_principal'
  app.undoVariant();
  assert.ok(app.getState().project.variantes[0].placements.some((pl) => pl.id === 'canape_principal' && pl.x === origCanapeX + 20));
  // Reset to AI snapshot should restore origCanapeX with renamed ID 'canape_principal'
  const resetRes = app.resetVariantToSnapshot(0);
  assert.equal(resetRes.ok, true);
  assert.ok(app.getState().project.variantes[0].placements.some((pl) => pl.id === 'canape_principal' && pl.x === origCanapeX));
  assert.equal(app.getState().project.variantes[0].placements.some((pl) => pl.id === 'canape'), false);

  // 7) Print header updates on setView (with DOM mock tracking print-header)
  app.destroy();
  let printHeaderHtml = '';
  const queriedSelectors = [];
  const listeners = new Map();
  const printRoot = {
    innerHTML: '',
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent(evt) {
      evt.target = evt.target || printRoot;
      evt.preventDefault = evt.preventDefault || (() => {});
      for (const fn of [...(listeners.get(evt.type) || [])]) fn(evt);
    },
    querySelector(sel) {
      queriedSelectors.push(sel);
      if (sel === '[data-region="print-header"]') {
        return {
          get innerHTML() { return printHeaderHtml; },
          set innerHTML(v) { printHeaderHtml = v; },
        };
      }
      if (/\[data-(?:card-)?id="(?:[^"\\]|\\.)*[^\\]"/.test(sel) === false && sel.includes('quote')) {
        throw new Error(`Unescaped selector: ${sel}`);
      }
      if (sel.includes('data-card-id="zone"quote"') || sel.includes('data-card-id="meuble"quote"')) {
        throw new Error(`Unescaped quote in selector: ${sel}`);
      }
      return null;
    },
  };

  // Reload from ONLY 'roomspec:v1' and verify persisted layers & snapshots survived!
  const reloadedApp = initApp(printRoot, createTestAdapters({ 'roomspec:v1': harness.storage._dump('roomspec:v1') }).adapters);
  assert.equal(reloadedApp.getState().layers.grid, false);
  assert.equal(reloadedApp.getState().layers.dimensions, false);
  assert.equal(reloadedApp.getState().layers.gauge, true);
  assert.equal(reloadedApp.getState().variantsView.gauge.enabled, true);

  // Move canape_principal, then resetVariantToSnapshot after reload -> snapshot survived in roomspec:v1!
  reloadedApp.moveVariantFurniture('canape_principal', origCanapeX + 33, 0, { snap: false });
  reloadedApp.resetVariantToSnapshot(0);
  assert.equal(
    reloadedApp.getState().project.variantes[0].placements.find((pl) => pl.id === 'canape_principal').x,
    origCanapeX
  );

  // Print header updates when switching views
  reloadedApp.setView('variants');
  assert.match(printHeaderHtml, /Variante A/);
  reloadedApp.setView('base');
  assert.doesNotMatch(printHeaderHtml, /Variante A/);

  // 8) Special chars / quotes in IDs do not break querySelector escaping
  const quoted = reloadedApp.addCustomFurniture({ id: 'meuble"quote', nom: 'Test' });
  printRoot.dispatchEvent({
    type: 'input',
    target: { type: 'text', value: 'Renommé', dataset: { entity: 'meuble', id: quoted.item.id, prop: 'nom' } },
  });
  assert.ok(queriedSelectors.some((s) => s.includes('data-card-id="meuble\\"quote"')));

  const quotedZone = reloadedApp.addForbiddenZone({ id: 'zone"quote', nom: 'Z' });
  reloadedApp.selectEntity(null);
  reloadedApp.selectEntity({ kind: 'zone_interdite', id: quotedZone.item.id });
  assert.ok(queriedSelectors.some((s) => s.includes('data-card-id="zone\\"quote"')));
  reloadedApp.startDrag('zone_interdite', quotedZone.item.id, { x: 10, y: 10 });
  reloadedApp.moveDrag({ x: 25, y: 20 });
  reloadedApp.endDrag();
  assert.ok(queriedSelectors.some((s) => s.includes('data-id="zone\\"quote"')));

  reloadedApp.destroy();
});


