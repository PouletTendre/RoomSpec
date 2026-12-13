import test from 'node:test';
import assert from 'node:assert/strict';

import {
  FURNITURE_PRESETS,
  createBlankProject,
  createSampleProject,
} from '../src/presets.js';
import { createProjectStore } from '../src/storage.js';

const VALID_ROTATIONS = new Set([0, 90, 180, 270]);

test('FURNITURE_PRESETS exposes at least 10 valid standard furniture templates including rug au_sol', () => {
  assert.ok(Array.isArray(FURNITURE_PRESETS), 'FURNITURE_PRESETS doit être un tableau');
  assert.ok(
    FURNITURE_PRESETS.length >= 10,
    `Au moins 10 gabarits attendus, reçu ${FURNITURE_PRESETS.length}`
  );

  const ids = new Set();
  for (const preset of FURNITURE_PRESETS) {
    assert.equal(typeof preset.id, 'string');
    assert.ok(preset.id.length > 0);
    assert.ok(!ids.has(preset.id), `ID dupliqué dans FURNITURE_PRESETS : ${preset.id}`);
    ids.add(preset.id);

    assert.equal(typeof preset.nom, 'string');
    assert.ok(preset.nom.length > 0);
    assert.ok(Number.isInteger(preset.largeur) && preset.largeur > 0);
    assert.ok(Number.isInteger(preset.profondeur) && preset.profondeur > 0);
    assert.ok(Number.isInteger(preset.hauteur) && preset.hauteur >= 0);
    assert.ok(Number.isInteger(preset.marge_avant) && preset.marge_avant >= 0);
    assert.equal(typeof preset.au_sol, 'boolean');
    assert.ok(Array.isArray(preset.rotations) && preset.rotations.length > 0);
    for (const rot of preset.rotations) {
      assert.ok(VALID_ROTATIONS.has(rot), `Rotation invalide : ${rot}`);
    }
  }

  const byDims = (w, d) =>
    FURNITURE_PRESETS.find((p) => p.largeur === w && p.profondeur === d);

  assert.ok(byDims(140, 190), 'Gabarit lit 140x190 manquant');
  assert.ok(byDims(160, 200), 'Gabarit lit 160x200 manquant');
  assert.ok(byDims(140, 70), 'Gabarit bureau 140x70 manquant');
  assert.ok(byDims(210, 90), 'Gabarit canapé 210x90 manquant');

  for (const requiredId of [
    'fauteuil',
    'table_basse',
    'table_repas',
    'armoire',
    'bibliotheque',
    'commode',
    'tapis',
  ]) {
    assert.ok(
      FURNITURE_PRESETS.some((p) => p.id.includes(requiredId) || p.nom.toLowerCase().includes(requiredId.replace('_', ' '))),
      `Gabarit requis manquant : ${requiredId}`
    );
  }

  const tapis = FURNITURE_PRESETS.find((p) => p.au_sol === true);
  assert.ok(tapis, 'Un gabarit tapis avec au_sol: true doit exister');
});

test('createBlankProject creates a valid empty persisted project with unique IDs', () => {
  const projA = createBlankProject('Chambre amis');
  const projB = createBlankProject('Bureau');
  const projDefault = createBlankProject('   ');

  assert.equal(projA.schema_version, 1);
  assert.equal(projA.nom, 'Chambre amis');
  assert.equal(projDefault.nom, 'Nouvelle pièce');
  assert.ok(typeof projA.id === 'string' && projA.id.length > 0);
  assert.notEqual(projA.id, projB.id);
  assert.ok(!Number.isNaN(Date.parse(projA.updated_at)));

  assert.ok(projA.plan.piece.largeur >= 50);
  assert.ok(projA.plan.piece.profondeur >= 50);
  assert.deepEqual(projA.plan.zones_interdites, []);
  assert.deepEqual(projA.plan.fixes, []);
  assert.deepEqual(projA.plan.semi_fixes, []);
  assert.deepEqual(projA.plan.meubles, []);
  assert.deepEqual(projA.variantes, []);
  assert.equal(projA.active_variant_index, 0);
});

const CANONICAL_FACE = { 0: 'sud', 90: 'ouest', 180: 'nord', 270: 'est' };

function specBoxes(meuble, placement) {
  const { x, y, rotation } = placement;
  const rot90 = rotation === 90 || rotation === 270;
  const w = rot90 ? meuble.profondeur : meuble.largeur;
  const h = rot90 ? meuble.largeur : meuble.profondeur;
  const solid = { x, y, w, h };
  const m = meuble.marge_avant || 0;
  let frontMargin = null;
  if (m > 0) {
    if (rotation === 0) frontMargin = { x, y: y + h, w, h: m };
    else if (rotation === 90) frontMargin = { x: x - m, y, w: m, h };
    else if (rotation === 180) frontMargin = { x, y: y - m, w, h: m };
    else if (rotation === 270) frontMargin = { x: x + w, y, w: m, h };
  }
  return { solid, frontMargin, expectedFace: CANONICAL_FACE[rotation] };
}

function specFixedGeom(piece, fix) {
  const W = piece.largeur;
  const H = piece.profondeur;
  const o = fix.offset;
  const L = fix.largeur;
  const e = fix.epaisseur || 0;
  const wallBox = (depth) => {
    if (fix.mur === 'nord') return { x: o, y: 0, w: L, h: depth };
    if (fix.mur === 'sud') return { x: o, y: H - depth, w: L, h: depth };
    if (fix.mur === 'ouest') return { x: 0, y: o, w: depth, h: L };
    return { x: W - depth, y: o, w: depth, h: L };
  };
  const bodyRect = e > 0 ? wallBox(e) : null;
  const mt = fix.marge_thermique || 0;
  let thermalRect = null;
  if (fix.type === 'radiateur' && mt > 0) {
    if (fix.mur === 'nord') thermalRect = { x: o, y: e, w: L, h: mt };
    else if (fix.mur === 'sud') thermalRect = { x: o, y: H - e - mt, w: L, h: mt };
    else if (fix.mur === 'ouest') thermalRect = { x: e, y: o, w: mt, h: L };
    else thermalRect = { x: W - e - mt, y: o, w: mt, h: L };
  }
  const swingDisks = [];
  const r = fix.debattement_interieur || 0;
  if ((fix.type === 'porte' || fix.type === 'fenetre') && fix.gonds !== 'aucun' && r > 0) {
    const addDisk = (atEnd) => {
      const pos = atEnd ? o + L : o;
      if (fix.mur === 'nord') {
        swingDisks.push({ cx: pos, cy: 0, r, box: { x: atEnd ? pos - r : pos, y: 0, w: r, h: r } });
      } else if (fix.mur === 'sud') {
        swingDisks.push({ cx: pos, cy: H, r, box: { x: atEnd ? pos - r : pos, y: H - r, w: r, h: r } });
      } else if (fix.mur === 'ouest') {
        swingDisks.push({ cx: 0, cy: pos, r, box: { x: 0, y: atEnd ? pos - r : pos, w: r, h: r } });
      } else {
        swingDisks.push({ cx: W, cy: pos, r, box: { x: W - r, y: atEnd ? pos - r : pos, w: r, h: r } });
      }
    };
    if (fix.gonds === 'debut') addDisk(false);
    else if (fix.gonds === 'fin') addDisk(true);
    else if (fix.gonds === 'double') { addDisk(false); addDisk(true); }
  }
  const windowLightRect = fix.type === 'fenetre' ? wallBox(20) : null;
  return { bodyRect, thermalRect, swingDisks, windowLightRect };
}

function specIntersectRects(a, b) {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const ox = Math.min(a.x + a.w, b.x + b.w) - x;
  const oy = Math.min(a.y + a.h, b.y + b.h) - y;
  if (ox > 0 && oy > 0) return { overlapCm: Math.max(1, Math.round(Math.min(ox, oy))) };
  return null;
}

function specIntersectQuarterDisk(rect, qd) {
  const x1 = Math.max(rect.x, qd.box.x);
  const y1 = Math.max(rect.y, qd.box.y);
  const x2 = Math.min(rect.x + rect.w, qd.box.x + qd.box.w);
  const y2 = Math.min(rect.y + rect.h, qd.box.y + qd.box.h);
  if (x2 <= x1 || y2 <= y1) return null;
  const px = Math.min(Math.max(qd.cx, x1), x2);
  const py = Math.min(Math.max(qd.cy, y1), y2);
  const dist = Math.hypot(px - qd.cx, py - qd.cy);
  if (dist < qd.r - 1e-6) return { overlapCm: Math.max(1, Math.round(qd.r - dist)) };
  return null;
}

function specGapBetween(a, b) {
  const yOv = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  if (yOv >= 10) {
    const dx = Math.max(b.x - (a.x + a.w), a.x - (b.x + b.w));
    if (dx >= 5 && dx < 70) return Math.round(dx);
  }
  const xOv = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  if (xOv >= 10) {
    const dy = Math.max(b.y - (a.y + a.h), a.y - (b.y + b.h));
    if (dy >= 5 && dy < 70) return Math.round(dy);
  }
  return null;
}

function specValidateVariant(plan, variant) {
  const errors = [];
  const warnings = [];
  const { largeur: W, profondeur: H } = plan.piece;
  const catalog = new Map(plan.meubles.map((m) => [m.id, m]));
  const seen = new Set();
  const placed = [];

  for (const p of variant.placements) {
    if (seen.has(p.id)) errors.push({ code: 'duplicate_furniture', id: p.id });
    seen.add(p.id);
    const m = catalog.get(p.id);
    if (!m) {
      errors.push({ code: 'unknown_furniture', id: p.id });
      continue;
    }
    if (!m.rotations.includes(p.rotation) || !VALID_ROTATIONS.has(p.rotation)) {
      errors.push({ code: 'invalid_rotation', id: p.id });
      continue;
    }
    const boxes = specBoxes(m, p);
    if (p.face_avant !== boxes.expectedFace) {
      errors.push({ code: 'face_avant_mismatch', id: p.id });
    }
    placed.push({ m, p, ...boxes });
  }
  for (const m of plan.meubles) {
    if (!seen.has(m.id)) errors.push({ code: 'missing_furniture', id: m.id });
  }

  const fixedGeoms = plan.fixes.map((f) => ({ f, g: specFixedGeom(plan.piece, f) }));
  const zones = plan.zones_interdites.map((z) => ({
    id: z.id,
    rect: { x: z.x, y: z.y, w: z.largeur, h: z.profondeur },
  }));

  for (const item of placed) {
    const { solid, frontMargin, m } = item;
    const h = m.hauteur ?? 75;
    if (solid.x < 0 || solid.y < 0 || solid.x + solid.w > W || solid.y + solid.h > H) {
      errors.push({ code: 'out_of_bounds', id: m.id });
    }
    for (const z of zones) {
      if (specIntersectRects(solid, z.rect)) {
        errors.push({ code: 'forbidden_zone_collision', id: m.id, target: z.id });
      }
    }
    for (const { f, g } of fixedGeoms) {
      if (g.bodyRect && specIntersectRects(solid, g.bodyRect)) {
        errors.push({ code: 'fixed_body_collision', id: m.id, target: f.id });
      }
      if (g.thermalRect && specIntersectRects(solid, g.thermalRect)) {
        errors.push({ code: 'thermal_margin_collision', id: m.id, target: f.id });
      }
      let hitSwing = false;
      const blocksSwing = f.type === 'porte' || (f.type === 'fenetre' && h > (f.allege || 0));
      if (blocksSwing) {
        for (const qd of g.swingDisks) {
          if (specIntersectQuarterDisk(solid, qd)) {
            errors.push({ code: 'door_swing_collision', id: m.id, target: f.id });
            hitSwing = true;
          }
        }
      }
      if (!hitSwing && f.type === 'fenetre' && h > (f.allege || 0) && g.windowLightRect) {
        if (specIntersectRects(solid, g.windowLightRect)) {
          warnings.push({ code: 'window_obstruction', id: m.id, target: f.id });
        }
      }
      if (frontMargin && blocksSwing) {
        for (const qd of g.swingDisks) {
          if (specIntersectQuarterDisk(frontMargin, qd)) {
            warnings.push({ code: 'front_margin_swing_overlap', id: m.id, target: f.id });
          }
        }
      }
    }
    for (const sf of plan.semi_fixes) {
      if (sf.deplacable || sf.type === 'plafonnier') continue;
      if (sf.ancrage === 'mur') {
        const o = sf.offset;
        const r = sf.mur === 'nord'
          ? { x: Math.max(0, o - 5), y: 0, w: 10, h: 10 }
          : sf.mur === 'sud'
            ? { x: Math.max(0, o - 5), y: H - 10, w: 10, h: 10 }
            : sf.mur === 'ouest'
              ? { x: 0, y: Math.max(0, o - 5), w: 10, h: 10 }
              : { x: W - 10, y: Math.max(0, o - 5), w: 10, h: 10 };
        if (specIntersectRects(solid, r)) warnings.push({ code: 'semi_fixed_blocked', id: m.id, target: sf.id });
      } else if (sf.x > solid.x && sf.x < solid.x + solid.w && sf.y > solid.y && sf.y < solid.y + solid.h) {
        warnings.push({ code: 'semi_fixed_blocked', id: m.id, target: sf.id });
      }
    }
    if (frontMargin) {
      if (frontMargin.x < 0 || frontMargin.y < 0 || frontMargin.x + frontMargin.w > W || frontMargin.y + frontMargin.h > H) {
        errors.push({ code: 'front_margin_blocked', id: m.id, target: 'piece' });
      }
      for (const z of zones) {
        if (specIntersectRects(frontMargin, z.rect)) errors.push({ code: 'front_margin_blocked', id: m.id, target: z.id });
      }
      for (const { f, g } of fixedGeoms) {
        if (g.bodyRect && specIntersectRects(frontMargin, g.bodyRect)) {
          errors.push({ code: 'front_margin_blocked', id: m.id, target: f.id });
        }
      }
    }
    if (!m.au_sol) {
      const wallDists = [solid.x, W - (solid.x + solid.w), solid.y, H - (solid.y + solid.h)];
      for (const d of wallDists) {
        if (d >= 5 && d < 70) warnings.push({ code: 'narrow_passage', id: m.id, d });
      }
      for (const z of zones) {
        const d = specGapBetween(solid, z.rect);
        if (d !== null) warnings.push({ code: 'narrow_passage', id: m.id, target: z.id, d });
      }
      for (const { f, g } of fixedGeoms) {
        if (g.bodyRect) {
          const d = specGapBetween(solid, g.bodyRect);
          if (d !== null) warnings.push({ code: 'narrow_passage', id: m.id, target: f.id, d });
        }
      }
    }
  }

  for (let i = 0; i < placed.length; i++) {
    for (let j = i + 1; j < placed.length; j++) {
      const a = placed[i];
      const b = placed[j];
      if (!a.m.au_sol && !b.m.au_sol) {
        if (specIntersectRects(a.solid, b.solid)) {
          errors.push({ code: 'solid_collision', id: a.m.id, target: b.m.id });
        }
        const d = specGapBetween(a.solid, b.solid);
        if (d !== null) warnings.push({ code: 'narrow_passage', id: a.m.id, target: b.m.id, d });
      }
      if (a.frontMargin && !b.m.au_sol && specIntersectRects(a.frontMargin, b.solid)) {
        errors.push({ code: 'front_margin_blocked', id: a.m.id, target: b.m.id });
      }
      if (b.frontMargin && !a.m.au_sol && specIntersectRects(b.frontMargin, a.solid)) {
        errors.push({ code: 'front_margin_blocked', id: b.m.id, target: a.m.id });
      }
      if (a.frontMargin && b.frontMargin && specIntersectRects(a.frontMargin, b.frontMargin)) {
        warnings.push({ code: 'front_margin_overlap', id: a.m.id, target: b.m.id });
      }
    }
  }

  return { errors, warnings };
}

test('createSampleProject provides realistic L-room with 1 zero-issue valid variant and 1 invalid conflict variant', () => {
  const sample = createSampleProject();
  const sample2 = createSampleProject();

  assert.equal(sample.schema_version, 1);
  assert.equal(sample.nom, 'Salon-bureau en L — 460 × 380 cm');
  assert.deepEqual(sample.plan.piece, { largeur: 460, profondeur: 380 });
  assert.ok(sample.plan.zones_interdites.length >= 1, 'Découpe en L attendue');
  assert.ok(sample.plan.fixes.some((f) => f.type === 'porte'), 'Porte attendue');
  assert.ok(
    sample.plan.fixes.some((f) => f.type === 'fenetre' && f.allege === 90),
    'Fenêtre allege: 90 attendue'
  );
  assert.ok(sample.plan.fixes.some((f) => f.type === 'radiateur'), 'Radiateur attendu');
  assert.ok(sample.plan.semi_fixes.length >= 2, 'Au moins 2 semi-fixes attendus');
  assert.ok(
    sample.plan.semi_fixes.some((sf) => sf.deplacable === false),
    'Au moins un semi-fixe non déplaçable attendu'
  );
  assert.ok(
    sample.plan.meubles.length >= 5 && sample.plan.meubles.length <= 6,
    `5 à 6 meubles attendus, reçu ${sample.plan.meubles.length}`
  );
  assert.ok(
    sample.plan.meubles.some((m) => m.au_sol === true),
    'Un tapis au_sol: true attendu'
  );
  assert.equal(sample.variantes.length, 2, '2 variantes pré-chargées attendues');

  const v1 = specValidateVariant(sample.plan, sample.variantes[0]);
  assert.deepEqual(v1.errors, [], `Variante 1 ne doit avoir aucune erreur : ${JSON.stringify(v1.errors)}`);
  assert.deepEqual(v1.warnings, [], `Variante 1 ne doit avoir aucun avertissement : ${JSON.stringify(v1.warnings)}`);

  const v2 = specValidateVariant(sample.plan, sample.variantes[1]);
  assert.ok(
    v2.errors.length >= 1,
    'Variante 2 doit comporter au moins une erreur bloquante volontaire'
  );
  assert.ok(
    v2.errors.some((e) => e.code === 'door_swing_collision'),
    'Variante 2 doit déclencher une collision de débattement (door_swing_collision)'
  );

  // Independence of clones
  sample.plan.piece.largeur = 999;
  assert.equal(sample2.plan.piece.largeur, 460);
});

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

test('createProjectStore initializes with sample project when storage is empty under roomspec:v1', () => {
  const adapter = createMemoryStorage();
  const store = createProjectStore(adapter);

  const catalog = store.loadAll();
  assert.equal(catalog.schema_version, 1);
  assert.equal(catalog.projects.length, 1);
  assert.equal(catalog.projects[0].nom, 'Salon-bureau en L — 460 × 380 cm');
  assert.equal(catalog.active_project_id, catalog.projects[0].id);

  const persisted = JSON.parse(adapter._dump('roomspec:v1'));
  assert.equal(persisted.schema_version, 1);
  assert.equal(persisted.projects.length, 1);
  assert.equal(persisted.active_project_id, catalog.active_project_id);
});

test('createProjectStore recovers cleanly to sample project when stored JSON is corrupted or malformed', () => {
  for (const badPayload of [
    '{corrupted json',
    '',
    'null',
    '{}',
    JSON.stringify({ schema_version: 99, active_project_id: 'x', projects: [] }),
    JSON.stringify({ schema_version: 1, active_project_id: 'x', projects: [] }),
  ]) {
    const adapter = createMemoryStorage({ 'roomspec:v1': badPayload });
    const store = createProjectStore(adapter);
    const catalog = store.loadAll();

    assert.equal(catalog.schema_version, 1);
    assert.equal(catalog.projects.length, 1);
    assert.equal(catalog.projects[0].id, 'proj_exemple_salon');
    assert.equal(catalog.active_project_id, 'proj_exemple_salon');

    const repaired = JSON.parse(adapter._dump('roomspec:v1'));
    assert.equal(repaired.projects.length, 1);
  }
});

test('createProjectStore supports multi-project CRUD and guards against deleting the last project', () => {
  const adapter = createMemoryStorage();
  const store = createProjectStore(adapter);

  const initial = store.loadAll();
  assert.equal(initial.projects.length, 1);
  const sampleId = initial.projects[0].id;

  // Guard on last project
  assert.throws(() => store.deleteProject(sampleId), /dernier projet/i);
  assert.equal(store.loadAll().projects.length, 1);

  // Create
  const created = store.createProject('Studio Paris');
  assert.equal(created.nom, 'Studio Paris');
  assert.notEqual(created.id, sampleId);
  assert.equal(store.loadAll().projects.length, 2);
  assert.equal(store.loadAll().active_project_id, created.id);

  // Rename / update & save
  created.nom = 'Studio Paris — Rénové';
  created.plan.piece.largeur = 520;
  const saved = store.saveProject(created);
  assert.equal(saved.nom, 'Studio Paris — Rénové');
  assert.equal(saved.plan.piece.largeur, 520);

  // Reload from fresh store instance sharing same adapter
  const reloadedStore = createProjectStore(adapter);
  const afterSave = reloadedStore.loadAll();
  const foundSaved = afterSave.projects.find((p) => p.id === created.id);
  assert.equal(foundSaved.nom, 'Studio Paris — Rénové');
  assert.equal(foundSaved.plan.piece.largeur, 520);

  // Duplicate
  const dup = reloadedStore.duplicateProject(sampleId);
  assert.notEqual(dup.id, sampleId);
  assert.match(dup.nom, /copie/i);
  assert.deepEqual(dup.plan, initial.projects[0].plan);
  assert.equal(reloadedStore.loadAll().projects.length, 3);
  assert.equal(reloadedStore.loadAll().active_project_id, dup.id);

  // Mutating duplicate does not affect original
  dup.plan.piece.largeur = 610;
  reloadedStore.saveProject(dup);
  assert.equal(
    reloadedStore.loadAll().projects.find((p) => p.id === sampleId).plan.piece.largeur,
    460
  );

  // Switch active project
  const switched = reloadedStore.setActive(sampleId);
  assert.equal(switched.id, sampleId);
  assert.equal(reloadedStore.loadAll().active_project_id, sampleId);
  assert.throws(() => reloadedStore.setActive('inexistant'), /introuvable/i);

  // Delete active project falls back active_project_id to remaining project
  const afterDelActive = reloadedStore.deleteProject(sampleId);
  assert.equal(afterDelActive.projects.length, 2);
  assert.ok(afterDelActive.projects.some((p) => p.id === afterDelActive.active_project_id));
  assert.equal(afterDelActive.projects.some((p) => p.id === sampleId), false);

  // Delete down to 1, then guard triggers again
  reloadedStore.deleteProject(dup.id);
  const finalCatalog = reloadedStore.loadAll();
  assert.equal(finalCatalog.projects.length, 1);
  assert.equal(finalCatalog.projects[0].id, created.id);
  assert.throws(() => reloadedStore.deleteProject(created.id), /dernier projet/i);
});

test('exportProjectJson and importProjectJson round-trip projects and reject invalid JSON cleanly', () => {
  const adapterA = createMemoryStorage();
  const storeA = createProjectStore(adapterA);
  const sample = storeA.loadAll().projects[0];

  const jsonText = storeA.exportProjectJson(sample.id);
  const parsedExport = JSON.parse(jsonText);
  assert.equal(parsedExport.schema_version, 1);
  assert.equal(parsedExport.id, sample.id);
  assert.equal(parsedExport.nom, sample.nom);
  assert.deepEqual(parsedExport.plan, sample.plan);
  assert.deepEqual(parsedExport.variantes, sample.variantes);

  // Import into a clean second store (cross-store round-trip)
  const adapterB = createMemoryStorage();
  const storeB = createProjectStore(adapterB);
  storeB.createProject('Autre pièce');
  const importedB = storeB.importProjectJson(jsonText);

  assert.equal(importedB.nom, sample.nom);
  assert.deepEqual(importedB.plan, sample.plan);
  assert.deepEqual(importedB.variantes, sample.variantes);
  assert.equal(storeB.loadAll().active_project_id, importedB.id);

  // Import duplicate ID into same store A assigns new unique ID without overwriting
  const importedIntoSame = storeA.importProjectJson(jsonText);
  assert.notEqual(importedIntoSame.id, sample.id);
  assert.equal(storeA.loadAll().projects.length, 2);
  assert.deepEqual(importedIntoSame.plan, sample.plan);

  // Export directly by project object or default active project
  const jsonActive = storeA.exportProjectJson();
  assert.equal(JSON.parse(jsonActive).id, importedIntoSame.id);
  const jsonFromObj = storeA.exportProjectJson(sample);
  assert.equal(JSON.parse(jsonFromObj).id, sample.id);

  // Reject invalid files cleanly without altering store state
  const beforeInvalid = storeA.loadAll();
  for (const invalidInput of [
    '',
    '   ',
    '{bad json',
    'null',
    '[]',
    JSON.stringify({}),
    JSON.stringify({ variantes: [{ nom: 'AI output only', placements: [] }] }),
    JSON.stringify({ schema_version: 2, id: 'p1', nom: 'Future', plan: { piece: { largeur: 400, profondeur: 300 } } }),
    JSON.stringify({ schema_version: 1, id: 'p1', nom: '', plan: { piece: { largeur: 400, profondeur: 300 } } }),
    JSON.stringify({ schema_version: 1, id: 'p1', nom: 'Trop petit', plan: { piece: { largeur: 20, profondeur: 300 } } }),
    JSON.stringify({ schema_version: 1, id: 'p1', nom: 'Meubles invalides', plan: { piece: { largeur: 400, profondeur: 300 }, meubles: 'pas-un-tableau' } }),
    JSON.stringify({ schema_version: 1, id: 'p1', nom: 'Meuble null', plan: { piece: { largeur: 400, profondeur: 300 }, meubles: [null] } }),
    JSON.stringify({ schema_version: 1, id: 'p1', nom: 'Variante invalide', plan: { piece: { largeur: 400, profondeur: 300 } }, variantes: [{ nom: 'X' }] }),
  ]) {
    assert.throws(() => storeA.importProjectJson(invalidInput), Error);
  }
  assert.deepEqual(storeA.loadAll(), beforeInvalid);
  assert.throws(() => storeA.exportProjectJson('id_inconnu'), /introuvable/i);

  // BOM-prefixed exported JSON imports cleanly
  const bomImported = storeA.importProjectJson('\uFEFF' + jsonText);
  assert.equal(bomImported.nom, sample.nom);
});

test('createProjectStore persists preferences and snapshots inside roomspec:v1 without polluting exported project JSON', () => {
  const adapter = createMemoryStorage();
  const store = createProjectStore(adapter);
  const initial = store.loadAll();
  const sampleId = initial.projects[0].id;

  const savedPrefs = store.savePreferences({
    layers: { grid: false, dimensions: true, gauge: true },
  });
  assert.deepEqual(savedPrefs.layers, { grid: false, dimensions: true, gauge: true });

  const savedSnaps = store.saveSnapshots({
    [sampleId]: [[{ id: 'canape', x: 5, y: 5, rotation: 0, face_avant: 'sud' }]],
  });
  assert.equal(savedSnaps[sampleId].length, 1);

  // Saving project preserves preferences and snapshots in single roomspec:v1 key
  const proj = store.loadAll().projects[0];
  proj.nom = 'Salon modifié';
  store.saveProject(proj);

  const reloaded = store.loadAll();
  assert.deepEqual(reloaded.preferences.layers, { grid: false, dimensions: true, gauge: true });
  assert.equal(reloaded.snapshots[sampleId][0][0].x, 5);

  // Duplicating copies snapshots; deleting removes deleted project snapshots
  const dup = store.duplicateProject(sampleId);
  assert.equal(store.loadAll().snapshots[dup.id][0][0].x, 5);
  store.deleteProject(dup.id);
  assert.equal(store.loadAll().snapshots[dup.id], undefined);

  // Exported project JSON stays strictly clean per SPEC §2.3
  const exported = JSON.parse(store.exportProjectJson(sampleId));
  assert.equal('preferences' in exported, false);
  assert.equal('snapshots' in exported, false);
});





