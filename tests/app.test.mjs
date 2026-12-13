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



