import test from 'node:test';
import assert from 'node:assert/strict';
import { validateVariant } from '../src/validator.js';
import { createSampleProject } from '../src/presets.js';

test('validateVariant returns valide, score 100, and accurate metrics for a valid layout', () => {
  const plan = {
    piece: { largeur: 400, profondeur: 300 },
    zones_interdites: [],
    fixes: [],
    semi_fixes: [],
    meubles: [
      {
        id: 'canape',
        nom: 'Canapé',
        largeur: 200,
        profondeur: 100,
        hauteur: 80,
        rotations: [0, 90, 180, 270],
        marge_avant: 50,
        au_sol: false,
      },
      {
        id: 'tapis',
        nom: 'Tapis',
        largeur: 200,
        profondeur: 140,
        hauteur: 1,
        rotations: [0, 90],
        marge_avant: 0,
        au_sol: true,
      },
    ],
  };

  const variant = {
    nom: 'Variante propre',
    placements: [
      { id: 'canape', x: 0, y: 0, rotation: 0, face_avant: 'sud' },
      { id: 'tapis', x: 0, y: 50, rotation: 0, face_avant: 'sud' },
    ],
  };

  const report = validateVariant(plan, variant);

  assert.equal(report.status, 'valide');
  assert.equal(report.score, 100);
  assert.deepEqual(report.scoreBreakdown, []);
  assert.equal(report.errorCount, 0);
  assert.equal(report.warningCount, 0);
  assert.deepEqual(report.issues, []);
  assert.deepEqual(report.metrics, {
    surface_utile_cm2: 120000,
    surface_meubles_cm2: 20000,
    surface_libre_pct: 83,
    plus_petit_goulot_cm: null,
  });
});

test('validateVariant detects missing_furniture, duplicate_furniture, and unknown_furniture with capped score', () => {
  const plan = {
    piece: { largeur: 500, profondeur: 400 },
    meubles: [
      { id: 'canape', largeur: 200, profondeur: 90, rotations: [0, 90, 180, 270] },
      { id: 'bureau', largeur: 140, profondeur: 70, rotations: [0, 90, 180, 270] },
    ],
  };

  const variant = {
    nom: 'Contrat cassé',
    placements: [
      { id: 'canape', x: 0, y: 0, rotation: 0, face_avant: 'sud' },
      { id: 'canape', x: 0, y: 0, rotation: 0, face_avant: 'sud' },
      { id: 'inconnu', x: 250, y: 0, rotation: 0, face_avant: 'sud' },
    ],
  };

  const report = validateVariant(plan, variant);

  assert.equal(report.status, 'invalide');
  assert.equal(report.errorCount, 3);
  assert.equal(report.warningCount, 0);
  // 100 - 25 (duplicate) - 20 (unknown) - 25 (missing) = 30 <= 49
  assert.equal(report.score, 30);

  const codes = report.issues.map((i) => i.code);
  assert.ok(codes.includes('duplicate_furniture'));
  assert.ok(codes.includes('unknown_furniture'));
  assert.ok(codes.includes('missing_furniture'));

  const dupIssue = report.issues.find((i) => i.code === 'duplicate_furniture');
  assert.equal(dupIssue.furnitureId, 'canape');
  assert.equal(dupIssue.severity, 'error');

  const unkIssue = report.issues.find((i) => i.code === 'unknown_furniture');
  assert.equal(unkIssue.furnitureId, 'inconnu');

  const missIssue = report.issues.find((i) => i.code === 'missing_furniture');
  assert.equal(missIssue.furnitureId, 'bureau');

  assert.deepEqual(
    report.scoreBreakdown.map((b) => ({ code: b.code, delta: b.delta, issueIndex: b.issueIndex })),
    report.issues.map((issue, idx) => ({
      code: issue.code,
      delta: issue.code === 'unknown_furniture' ? -20 : -25,
      issueIndex: idx,
    }))
  );
});

test('validateVariant detects invalid_rotation and face_avant_mismatch and caps raw score > 49 to 49', () => {
  const plan = {
    piece: { largeur: 500, profondeur: 400 },
    meubles: [
      { id: 'lit', largeur: 140, profondeur: 190, rotations: [0, 180] },
      { id: 'bureau', largeur: 140, profondeur: 70, rotations: [0, 90, 180, 270] },
    ],
  };

  // Single face_avant_mismatch (-15 -> raw 85, capped to 49)
  const mismatchOnly = validateVariant(plan, {
    placements: [
      { id: 'lit', x: 0, y: 0, rotation: 0, face_avant: 'nord' },
      { id: 'bureau', x: 250, y: 0, rotation: 0, face_avant: 'sud' },
    ],
  });
  assert.equal(mismatchOnly.status, 'invalide');
  assert.equal(mismatchOnly.errorCount, 1);
  assert.equal(mismatchOnly.issues[0].code, 'face_avant_mismatch');
  assert.equal(mismatchOnly.issues[0].furnitureId, 'lit');
  assert.equal(mismatchOnly.score, 49);
  assert.equal(mismatchOnly.scoreBreakdown[0].delta, -15);

  // Disallowed canonical rotation 90 on lit + non-canonical rotation 45 on bureau
  const badRotations = validateVariant(plan, {
    placements: [
      { id: 'lit', x: 0, y: 0, rotation: 90, face_avant: 'ouest' },
      { id: 'bureau', x: 250, y: 0, rotation: 45, face_avant: 'sud' },
    ],
  });
  assert.equal(badRotations.status, 'invalide');
  assert.equal(badRotations.errorCount, 2);
  assert.deepEqual(
    badRotations.issues.map((i) => ({ code: i.code, furnitureId: i.furnitureId })),
    [
      { code: 'invalid_rotation', furnitureId: 'lit' },
      { code: 'invalid_rotation', furnitureId: 'bureau' },
    ]
  );
  // 100 - 20 - 20 = 60 -> capped to 49
  assert.equal(badRotations.score, 49);
});

test('validateVariant detects out_of_bounds, solid_collision (exempting au_sol), and forbidden_zone_collision (including au_sol)', () => {
  const plan = {
    piece: { largeur: 400, profondeur: 300 },
    zones_interdites: [
      { id: 'decoupe', x: 300, y: 0, largeur: 100, profondeur: 100 },
    ],
    meubles: [
      { id: 'a', largeur: 100, profondeur: 60, rotations: [0], au_sol: false },
      { id: 'b', largeur: 100, profondeur: 60, rotations: [0], au_sol: false },
      { id: 'tapis', largeur: 120, profondeur: 80, rotations: [0], au_sol: true },
    ],
  };

  // Edge-to-edge touching wall & zone & other furniture = valid
  const touching = validateVariant(plan, {
    placements: [
      { id: 'a', x: 0, y: 0, rotation: 0, face_avant: 'sud' },
      { id: 'b', x: 200, y: 0, rotation: 0, face_avant: 'sud' },
      { id: 'tapis', x: 0, y: 0, rotation: 0, face_avant: 'sud' },
    ],
  });
  assert.equal(touching.status, 'valide');
  assert.equal(touching.errorCount, 0);

  // Conflicts:
  // - a overflows west by 12 cm & north by 5 cm -> out_of_bounds (overlapCm 12)
  // - a and b overlap by 10 cm -> solid_collision (overlapCm 10)
  // - tapis inside decoupe by 15 cm -> forbidden_zone_collision (au_sol NOT exempt)
  const report = validateVariant(plan, {
    placements: [
      { id: 'a', x: -12, y: -5, rotation: 0, face_avant: 'sud' },
      { id: 'b', x: 78, y: 0, rotation: 0, face_avant: 'sud' },
      { id: 'tapis', x: 195, y: 15, rotation: 0, face_avant: 'sud' },
    ],
  });

  assert.equal(report.status, 'invalide');
  assert.equal(report.errorCount, 3);
  assert.equal(report.score, 25); // 100 - 25 - 25 - 25

  const oob = report.issues.find((i) => i.code === 'out_of_bounds');
  assert.equal(oob.furnitureId, 'a');
  assert.equal(oob.overlapCm, 12);
  assert.deepEqual(oob.rect, { x: -12, y: -5, w: 100, h: 60 });

  const solidHit = report.issues.find((i) => i.code === 'solid_collision');
  assert.equal(solidHit.furnitureId, 'a');
  assert.equal(solidHit.targetId, 'b');
  assert.equal(solidHit.overlapCm, 10);
  assert.deepEqual(solidHit.rect, { x: 78, y: 0, w: 10, h: 55 });

  const zoneHit = report.issues.find((i) => i.code === 'forbidden_zone_collision');
  assert.equal(zoneHit.furnitureId, 'tapis');
  assert.equal(zoneHit.targetId, 'decoupe');
  assert.equal(zoneHit.overlapCm, 15);
  assert.deepEqual(zoneHit.rect, { x: 300, y: 15, w: 15, h: 80 });
});

test('validateVariant detects fixed_body_collision and thermal_margin_collision with exact overlapCm', () => {
  const plan = {
    piece: { largeur: 400, profondeur: 300 },
    fixes: [
      {
        id: 'rad',
        type: 'radiateur',
        mur: 'est',
        offset: 100,
        largeur: 100,
        epaisseur: 12,
        marge_thermique: 80,
      },
      {
        id: 'col',
        type: 'colonne',
        mur: 'nord',
        offset: 150,
        largeur: 30,
        epaisseur: 30,
      },
    ],
    meubles: [
      { id: 'commode', largeur: 80, profondeur: 50, rotations: [0] },
      { id: 'etagere', largeur: 60, profondeur: 40, rotations: [0] },
    ],
  };

  // commode at x=238 (ends 318): radiator thermalRect is x [308, 388] -> 10 cm overlap with thermalRect, 70 cm from bodyRect (no narrow_passage)
  // etagere at x=160, y=0: colonne bodyRect is [150,180]x[0,30] -> 20 cm overlap with bodyRect, flushed to north wall
  const report = validateVariant(plan, {
    placements: [
      { id: 'commode', x: 238, y: 120, rotation: 0, face_avant: 'sud' },
      { id: 'etagere', x: 160, y: 0, rotation: 0, face_avant: 'sud' },
    ],
  });

  assert.equal(report.status, 'invalide');
  assert.equal(report.errorCount, 2);
  assert.equal(report.warningCount, 0);
  // 100 - 20 (thermal) - 25 (fixed_body) = 55 -> capped to 49
  assert.equal(report.score, 49);

  const thermalHit = report.issues.find((i) => i.code === 'thermal_margin_collision');
  assert.equal(thermalHit.furnitureId, 'commode');
  assert.equal(thermalHit.targetId, 'rad');
  assert.equal(thermalHit.overlapCm, 10);
  assert.deepEqual(thermalHit.rect, { x: 308, y: 120, w: 10, h: 50 });

  const bodyHit = report.issues.find((i) => i.code === 'fixed_body_collision');
  assert.equal(bodyHit.furnitureId, 'etagere');
  assert.equal(bodyHit.targetId, 'col');
  assert.equal(bodyHit.overlapCm, 20);
  assert.deepEqual(bodyHit.rect, { x: 160, y: 0, w: 20, h: 30 });
});

test('validateVariant handles door_swing_collision, window allege threshold, and window_obstruction', () => {
  const plan = {
    piece: { largeur: 500, profondeur: 400 },
    fixes: [
      {
        id: 'porte_o',
        type: 'porte',
        mur: 'ouest',
        offset: 200,
        largeur: 80,
        epaisseur: 0,
        gonds: 'fin',
        debattement_interieur: 80,
        allege: 0,
      },
      {
        id: 'fen_double',
        type: 'fenetre',
        mur: 'sud',
        offset: 150,
        largeur: 160,
        epaisseur: 0,
        gonds: 'double',
        debattement_interieur: 80,
        allege: 90,
      },
      {
        id: 'fen_coulissante',
        type: 'fenetre',
        mur: 'nord',
        offset: 150,
        largeur: 140,
        epaisseur: 0,
        gonds: 'aucun',
        debattement_interieur: 0,
        allege: 90,
      },
    ],
    meubles: [
      { id: 'meuble_porte', largeur: 60, profondeur: 60, hauteur: 40, rotations: [0] },
      { id: 'meuble_sous_fen', largeur: 140, profondeur: 70, hauteur: 90, rotations: [0] },
      { id: 'meuble_haut_nord', largeur: 120, profondeur: 40, hauteur: 91, rotations: [0] },
    ],
  };

  // Case 1: Low furniture (hauteur 90 <= allege 90) under double window swing & sliding window light band = valid;
  // Tall furniture (hauteur 91 > allege 90) in sliding window 20 cm light band = window_obstruction warning only
  const obsReport = validateVariant(plan, {
    placements: [
      { id: 'meuble_porte', x: 200, y: 150, rotation: 0, face_avant: 'sud' },
      { id: 'meuble_sous_fen', x: 160, y: 330, rotation: 0, face_avant: 'sud' },
      { id: 'meuble_haut_nord', x: 160, y: 0, rotation: 0, face_avant: 'sud' },
    ],
  });
  assert.equal(obsReport.status, 'avertissements');
  assert.equal(obsReport.errorCount, 0);
  assert.equal(obsReport.warningCount, 1);
  assert.equal(obsReport.score, 92); // 100 - 8
  assert.equal(obsReport.issues[0].code, 'window_obstruction');
  assert.equal(obsReport.issues[0].furnitureId, 'meuble_haut_nord');
  assert.equal(obsReport.issues[0].targetId, 'fen_coulissante');
  assert.deepEqual(obsReport.issues[0].rect, { x: 160, y: 0, w: 120, h: 20 });

  // Case 2: door_swing_collision on porte (at x=20, y=220 -> hinge (0, 280), dist=20, overlap=60)
  // and tall furniture (hauteur 91 > 90) spanning BOTH leaves of fen_double emits 1 door_swing_collision and NO window_obstruction
  const planTall = {
    ...plan,
    meubles: [
      { id: 'meuble_porte', largeur: 60, profondeur: 60, hauteur: 40, rotations: [0] },
      { id: 'meuble_sous_fen', largeur: 140, profondeur: 70, hauteur: 91, rotations: [0] },
      { id: 'meuble_haut_nord', largeur: 120, profondeur: 40, hauteur: 70, rotations: [0] },
    ],
  };
  const swingReport = validateVariant(planTall, {
    placements: [
      { id: 'meuble_porte', x: 20, y: 220, rotation: 0, face_avant: 'sud' },
      { id: 'meuble_sous_fen', x: 160, y: 330, rotation: 0, face_avant: 'sud' },
      { id: 'meuble_haut_nord', x: 160, y: 0, rotation: 0, face_avant: 'sud' },
    ],
  });
  assert.equal(swingReport.status, 'invalide');
  const swingIssues = swingReport.issues.filter((i) => i.code === 'door_swing_collision');
  assert.equal(swingIssues.length, 2);
  assert.equal(swingReport.issues.some((i) => i.code === 'window_obstruction'), false);

  const porteHit = swingIssues.find((i) => i.targetId === 'porte_o');
  assert.equal(porteHit.furnitureId, 'meuble_porte');
  assert.equal(porteHit.overlapCm, 60);
  assert.deepEqual(porteHit.disk, { cx: 0, cy: 280, r: 80 });
  assert.deepEqual(porteHit.rect, { x: 20, y: 220, w: 60, h: 60 });

  const fenHit = swingIssues.find((i) => i.targetId === 'fen_double');
  assert.equal(fenHit.furnitureId, 'meuble_sous_fen');
  assert.equal(fenHit.overlapCm, 70);
});

test('validateVariant detects front_margin_blocked across room, zones, fixed bodies, and solid furniture (exempting au_sol)', () => {
  const plan = {
    piece: { largeur: 500, profondeur: 400 },
    zones_interdites: [
      { id: 'pilier', x: 180, y: 120, largeur: 40, profondeur: 40 },
    ],
    fixes: [
      { id: 'col_est', type: 'colonne', mur: 'est', offset: 250, largeur: 40, epaisseur: 30 },
    ],
    meubles: [
      { id: 'm_mur', largeur: 100, profondeur: 50, rotations: [0], marge_avant: 40 },
      { id: 'm_zone', largeur: 100, profondeur: 50, rotations: [0], marge_avant: 40 },
      { id: 'm_col', largeur: 50, profondeur: 60, rotations: [270], marge_avant: 40 },
      { id: 'm_solid_a', largeur: 80, profondeur: 50, rotations: [0], marge_avant: 50 },
      { id: 'm_solid_b', largeur: 80, profondeur: 50, rotations: [0], marge_avant: 0 },
      { id: 'tapis', largeur: 100, profondeur: 80, rotations: [0], marge_avant: 0, au_sol: true },
    ],
  };

  // Place m_mur at y=330 (frontMargin [380, 420] -> 20 cm out of south wall)
  // Place m_zone at x=150, y=60 (frontMargin [110, 150] hits pilier [120, 160] by 30 cm)
  // Place m_col at x=400, y=250 rot 270 -> solid [400..460, 250..300], frontMargin [460..500, 250..300] hits col_est [470..500, 250..290] by 30 cm
  // Place m_solid_a at x=10, y=200 (frontMargin y=[250, 300]) overlapping m_solid_b at x=10, y=280 by 20 cm
  // Place tapis overlapping m_solid_a's frontMargin too -> must NOT emit front_margin_blocked against tapis
  const report = validateVariant(plan, {
    placements: [
      { id: 'm_mur', x: 300, y: 330, rotation: 0, face_avant: 'sud' },
      { id: 'm_zone', x: 150, y: 60, rotation: 0, face_avant: 'sud' },
      { id: 'm_col', x: 400, y: 250, rotation: 270, face_avant: 'est' },
      { id: 'm_solid_a', x: 10, y: 200, rotation: 0, face_avant: 'sud' },
      { id: 'm_solid_b', x: 10, y: 280, rotation: 0, face_avant: 'sud' },
      { id: 'tapis', x: 10, y: 240, rotation: 0, face_avant: 'sud' },
    ],
  });

  assert.equal(report.status, 'invalide');
  const blocked = report.issues.filter((i) => i.code === 'front_margin_blocked');
  assert.equal(blocked.length, 4);
  assert.deepEqual(
    blocked.map((i) => ({ furnitureId: i.furnitureId, targetId: i.targetId, overlapCm: i.overlapCm })),
    [
      { furnitureId: 'm_mur', targetId: 'piece', overlapCm: 20 },
      { furnitureId: 'm_zone', targetId: 'pilier', overlapCm: 30 },
      { furnitureId: 'm_col', targetId: 'col_est', overlapCm: 30 },
      { furnitureId: 'm_solid_a', targetId: 'm_solid_b', overlapCm: 20 },
    ]
  );
  assert.equal(blocked.some((i) => i.targetId === 'tapis'), false);
});

test('validateVariant detects front_margin_overlap and front_margin_swing_overlap respecting window allege', () => {
  const plan = {
    piece: { largeur: 600, profondeur: 500 },
    fixes: [
      {
        id: 'porte_n',
        type: 'porte',
        mur: 'nord',
        offset: 100,
        largeur: 80,
        gonds: 'debut',
        debattement_interieur: 80,
        allege: 0,
      },
      {
        id: 'fen_s',
        type: 'fenetre',
        mur: 'sud',
        offset: 250,
        largeur: 120,
        gonds: 'debut',
        debattement_interieur: 80,
        allege: 90,
      },
    ],
    meubles: [
      { id: 'chaise_a', largeur: 80, profondeur: 60, hauteur: 75, rotations: [0], marge_avant: 60 },
      { id: 'chaise_b', largeur: 80, profondeur: 60, hauteur: 75, rotations: [180], marge_avant: 60 },
      { id: 'bureau_porte', largeur: 100, profondeur: 60, hauteur: 75, rotations: [180], marge_avant: 70 },
      { id: 'bureau_fen_bas', largeur: 100, profondeur: 60, hauteur: 75, rotations: [180], marge_avant: 70 },
    ],
  };

  // chaise_a at (380, 100) rot 0 -> frontMargin y=[160, 220]
  // chaise_b at (380, 260) rot 180 -> frontMargin y=[200, 260] -> overlap 20 cm (y=[200, 220])
  // bureau_porte at (100, 130) rot 180 -> solid y=[130, 190], frontMargin y=[60, 130] -> hits porte_n swing (cx=100, cy=0, r=80) by 20 cm!
  // bureau_fen_bas at (250, 440) rot 180 -> solid y=[440, 500], frontMargin y=[370, 440] -> inside fen_s swing (cy=500, r=80),
  //   but hauteur 75 <= allege 90 -> NO front_margin_swing_overlap!
  const report = validateVariant(plan, {
    placements: [
      { id: 'chaise_a', x: 380, y: 100, rotation: 0, face_avant: 'sud' },
      { id: 'chaise_b', x: 380, y: 260, rotation: 180, face_avant: 'nord' },
      { id: 'bureau_porte', x: 100, y: 130, rotation: 180, face_avant: 'nord' },
      { id: 'bureau_fen_bas', x: 250, y: 440, rotation: 180, face_avant: 'nord' },
    ],
  });

  assert.equal(report.status, 'avertissements');
  assert.equal(report.errorCount, 0);
  assert.equal(report.warningCount, 2);
  assert.equal(report.score, 89); // 100 - 5 (overlap) - 6 (swing_overlap)

  const fmOverlap = report.issues.find((i) => i.code === 'front_margin_overlap');
  assert.equal(fmOverlap.furnitureId, 'chaise_a');
  assert.equal(fmOverlap.targetId, 'chaise_b');
  assert.equal(fmOverlap.overlapCm, 20);
  assert.deepEqual(fmOverlap.rect, { x: 380, y: 200, w: 80, h: 20 });

  const swingOverlap = report.issues.find((i) => i.code === 'front_margin_swing_overlap');
  assert.equal(swingOverlap.furnitureId, 'bureau_porte');
  assert.equal(swingOverlap.targetId, 'porte_n');
  assert.equal(swingOverlap.overlapCm, 20);
});

test('validateVariant detects semi_fixed_blocked for non-movable wall and coordinate points while excluding plafonnier and movable', () => {
  const plan = {
    piece: { largeur: 500, profondeur: 400 },
    semi_fixes: [
      { id: 'fibre', type: 'prise_fibre', ancrage: 'mur', mur: 'nord', offset: 150, deplacable: false },
      { id: 'sol_fixe', type: 'prise_electrique', ancrage: 'coordonnees', x: 300, y: 200, deplacable: false },
      { id: 'sol_bord', type: 'prise_electrique', ancrage: 'coordonnees', x: 250, y: 200, deplacable: false },
      { id: 'plaf', type: 'plafonnier', ancrage: 'coordonnees', x: 300, y: 200, deplacable: false },
      { id: 'prise_mobile', type: 'prise_electrique', mur: 'ouest', offset: 200, deplacable: true },
    ],
    meubles: [
      { id: 'buffet', largeur: 120, profondeur: 40, rotations: [0] },
      { id: 'ilot', largeur: 100, profondeur: 80, rotations: [0] },
      { id: 'console', largeur: 40, profondeur: 80, rotations: [0] },
    ],
  };

  // buffet at (100, 0) covers fibre accessRect [145..155, 0..10]
  // ilot at (250, 160) strictly covers sol_fixe (300, 200) and plaf (ignored), and touches sol_bord (250, 200) on edge (NOT blocked!)
  // console at (0, 160) covers prise_mobile (deplacable: true -> ignored!)
  const report = validateVariant(plan, {
    placements: [
      { id: 'buffet', x: 100, y: 0, rotation: 0, face_avant: 'sud' },
      { id: 'ilot', x: 250, y: 160, rotation: 0, face_avant: 'sud' },
      { id: 'console', x: 0, y: 160, rotation: 0, face_avant: 'sud' },
    ],
  });

  assert.equal(report.status, 'avertissements');
  assert.equal(report.errorCount, 0);
  assert.equal(report.warningCount, 2);
  assert.equal(report.score, 84); // 100 - 8 - 8

  assert.deepEqual(
    report.issues.map((i) => ({ code: i.code, furnitureId: i.furnitureId, targetId: i.targetId })),
    [
      { code: 'semi_fixed_blocked', furnitureId: 'buffet', targetId: 'fibre' },
      { code: 'semi_fixed_blocked', furnitureId: 'ilot', targetId: 'sol_fixe' },
    ]
  );
  assert.deepEqual(report.issues[0].rect, { x: 145, y: 0, w: 10, h: 10 });
  assert.ok(report.issues[1].rect && report.issues[1].rect.w > 0);
});

test('validateVariant detects narrow_passage in [5, 70) across furniture, zones, fixed bodies, and walls (exempting au_sol)', () => {
  const plan = {
    piece: { largeur: 500, profondeur: 400 },
    zones_interdites: [
      { id: 'decoupe', x: 380, y: 0, largeur: 120, profondeur: 120 },
    ],
    fixes: [
      { id: 'col_e', type: 'colonne', mur: 'est', offset: 200, largeur: 80, epaisseur: 30 },
    ],
    meubles: [
      { id: 'm_mur', largeur: 80, profondeur: 80, rotations: [0] },
      { id: 'm_paire', largeur: 80, profondeur: 80, rotations: [0] },
      { id: 'm_zone', largeur: 80, profondeur: 80, rotations: [0] },
      { id: 'm_col', largeur: 60, profondeur: 80, rotations: [0] },
      { id: 'm_accol', largeur: 80, profondeur: 80, rotations: [0] },
      { id: 'tapis', largeur: 200, profondeur: 120, rotations: [0], au_sol: true },
    ],
  };

  // m_mur at (5, 200): 5 cm from west wall -> narrow_passage 5 cm (mur_ouest)
  // m_paire at (154, 200): 154 - 85 = 69 cm from m_mur -> narrow_passage 69 cm; >= 70 from all walls
  // m_zone at (280, 20): 380 - 360 = 20 cm from decoupe -> narrow_passage 20 cm; 20 cm from north wall -> narrow_passage 20 cm (mur_nord)
  // m_col at (370, 200): 470 - 430 = 40 cm from col_e [470..500, 200..280]; east wall behind col_e is occluded!
  //   Note: m_col is 370 - (154 + 80) = 136 cm from m_paire (>= 70)
  // m_accol at (100, 316): 400 - 396 = 4 cm from south wall -> ignored (< 5 cm);
  //   y=[316, 396] vs m_paire y=[200, 280] -> dy = 36 cm, x-overlap [154, 180] = 26 cm >= 10 -> narrow_passage 36 cm (m_paire ↔ m_accol)
  //   y=[316, 396] vs m_mur y=[200, 280] -> x-overlap [100, 85] <= 0 -> none
  // tapis (au_sol: true) at (10, 10) -> 10 cm from west/north walls & overlaps others -> completely ignored for narrow_passage!
  const report = validateVariant(plan, {
    placements: [
      { id: 'm_mur', x: 5, y: 200, rotation: 0, face_avant: 'sud' },
      { id: 'm_paire', x: 154, y: 200, rotation: 0, face_avant: 'sud' },
      { id: 'm_zone', x: 280, y: 20, rotation: 0, face_avant: 'sud' },
      { id: 'm_col', x: 370, y: 200, rotation: 0, face_avant: 'sud' },
      { id: 'm_accol', x: 100, y: 316, rotation: 0, face_avant: 'sud' },
      { id: 'tapis', x: 10, y: 10, rotation: 0, face_avant: 'sud' },
    ],
  });

  assert.equal(report.status, 'avertissements');
  assert.equal(report.errorCount, 0);

  const passages = report.issues.filter((i) => i.code === 'narrow_passage');
  assert.equal(passages.length, 6);
  assert.equal(report.warningCount, 6);
  assert.equal(report.score, 64); // 100 - 6*6
  assert.equal(report.metrics.plus_petit_goulot_cm, 5);

  const hasPassage = (a, b, dist) => passages.some(
    (p) =>
      ((p.furnitureId === a && p.targetId === b) || (p.furnitureId === b && p.targetId === a)) &&
      p.distanceCm === dist &&
      p.segment &&
      typeof p.segment.x1 === 'number'
  );

  assert.ok(hasPassage('m_mur', 'mur_ouest', 5));
  assert.ok(hasPassage('m_mur', 'm_paire', 69));
  assert.ok(hasPassage('m_zone', 'decoupe', 20));
  assert.ok(hasPassage('m_zone', 'mur_nord', 20));
  assert.ok(hasPassage('m_col', 'col_e', 40));
  assert.ok(hasPassage('m_paire', 'm_accol', 36));
  assert.equal(passages.some((p) => p.furnitureId === 'tapis' || p.targetId === 'tapis'), false);
  assert.equal(passages.some((p) => p.furnitureId === 'm_col' && p.targetId === 'mur_est'), false);
});

test('validateVariant clamps score to [0, 100] when penalties exceed 100', () => {
  const plan = {
    piece: { largeur: 200, profondeur: 200 },
    meubles: [
      { id: 'm1', largeur: 100, profondeur: 50 },
      { id: 'm2', largeur: 100, profondeur: 50 },
      { id: 'm3', largeur: 100, profondeur: 50 },
      { id: 'm4', largeur: 100, profondeur: 50 },
      { id: 'm5', largeur: 100, profondeur: 50 },
    ],
  };

  // 5 missing_furniture (-25 * 5 = -125 -> clamped to 0)
  const report = validateVariant(plan, { placements: [] });
  assert.equal(report.status, 'invalide');
  assert.equal(report.errorCount, 5);
  assert.equal(report.score, 0);
});

test('validateVariant validates createSampleProject variants as valide (variant 0) and invalide (variant 1)', () => {
  const sample = createSampleProject();

  const report0 = validateVariant(sample.plan, sample.variantes[0]);
  assert.equal(report0.status, 'valide');
  assert.equal(report0.score, 100);
  assert.equal(report0.errorCount, 0);
  assert.equal(report0.warningCount, 0);
  assert.deepEqual(report0.issues, []);
  assert.deepEqual(report0.scoreBreakdown, []);
  assert.deepEqual(report0.metrics, {
    surface_utile_cm2: 160400,
    surface_meubles_cm2: 46725,
    surface_libre_pct: 71,
    plus_petit_goulot_cm: null,
  });

  const report1 = validateVariant(sample.plan, sample.variantes[1]);
  assert.equal(report1.status, 'invalide');
  assert.ok(report1.score <= 49);
  assert.ok(report1.errorCount >= 1);
  assert.ok(report1.issues.some((i) => i.code === 'door_swing_collision' && i.furnitureId === 'fauteuil' && i.targetId === 'porte_entree'));
  assert.equal(report1.scoreBreakdown.length, report1.issues.length);
  assert.equal(report1.metrics.plus_petit_goulot_cm, 20);
});

test('validateVariant clamps surface_meubles_cm2 to surface_utile_cm2 and respects hauteur: 0 under allege: 0 window', () => {
  const plan = {
    piece: { largeur: 200, profondeur: 100 },
    fixes: [
      { id: 'porte_fen', type: 'fenetre', mur: 'sud', offset: 20, largeur: 100, gonds: 'debut', debattement_interieur: 100, allege: 0 },
    ],
    meubles: [
      { id: 'paillasson_haut', largeur: 150, profondeur: 80, hauteur: 0, rotations: [0] },
      { id: 'autre', largeur: 150, profondeur: 80, hauteur: 0, rotations: [0] },
    ],
  };

  const report = validateVariant(plan, {
    placements: [
      { id: 'paillasson_haut', x: 10, y: 10, rotation: 0, face_avant: 'sud' },
      { id: 'autre', x: 10, y: 10, rotation: 0, face_avant: 'sud' },
    ],
  });

  // hauteur 0 <= allege 0 -> no door_swing_collision and no window_obstruction
  assert.equal(report.issues.some((i) => i.code === 'door_swing_collision'), false);
  assert.equal(report.issues.some((i) => i.code === 'window_obstruction'), false);
  // 2 * 12000 = 24000 capped to usable 20000
  assert.equal(report.metrics.surface_utile_cm2, 20000);
  assert.equal(report.metrics.surface_meubles_cm2, 20000);
  assert.equal(report.metrics.surface_libre_pct, 0);
});

test('validateVariant uses canonical Goulot étroit wording in issues and scoreBreakdown', () => {
  const plan = {
    piece: { largeur: 300, profondeur: 200 },
    meubles: [{ id: 'table', largeur: 100, profondeur: 80, rotations: [0] }],
  };
  const report = validateVariant(plan, {
    placements: [{ id: 'table', x: 30, y: 80, rotation: 0, face_avant: 'sud' }],
  });

  const np = report.issues.find((i) => i.code === 'narrow_passage');
  assert.ok(np);
  assert.match(np.message, /^Goulot étroit de 30 cm\b/);
  assert.doesNotMatch(np.message, /Passage étroit/i);
  const bd = report.scoreBreakdown.find((b) => b.code === 'narrow_passage');
  assert.ok(bd);
  assert.match(bd.label, /^Goulot étroit\b/);
  assert.doesNotMatch(bd.label, /Passage étroit/i);
});

test('validateVariant emits explicit errors for invalid/missing placement id and non-finite x/y coordinates', () => {
  const plan = {
    piece: { largeur: 400, profondeur: 300 },
    meubles: [{ id: 'canape', largeur: 200, profondeur: 90, rotations: [0] }],
  };

  // Extra invalid placement entries (null, missing id, non-string id) must emit unknown_furniture errors
  const badIdReport = validateVariant(plan, {
    placements: [
      { id: 'canape', x: 0, y: 0, rotation: 0, face_avant: 'sud' },
      null,
      { id: '', x: 10, y: 10, rotation: 0, face_avant: 'sud' },
      { id: 42, x: 10, y: 10, rotation: 0, face_avant: 'sud' },
    ],
  });
  assert.equal(badIdReport.status, 'invalide');
  assert.ok(badIdReport.score <= 49);
  assert.equal(badIdReport.issues.filter((i) => i.code === 'unknown_furniture').length, 3);

  // Non-finite x/y must emit explicit error (cannot bypass bounds/collision checks)
  for (const badPlacement of [
    { id: 'canape', x: Number.NaN, y: 10, rotation: 0, face_avant: 'sud' },
    { id: 'canape', x: 10, y: Number.POSITIVE_INFINITY, rotation: 0, face_avant: 'sud' },
    { id: 'canape', rotation: 0, face_avant: 'sud' },
    { id: 'canape', x: '10', y: 10, rotation: 0, face_avant: 'sud' },
  ]) {
    const rep = validateVariant(plan, { placements: [badPlacement] });
    assert.equal(rep.status, 'invalide');
    assert.ok(rep.errorCount >= 1);
    assert.ok(rep.score <= 49);
    assert.ok(Number.isFinite(rep.metrics.surface_meubles_cm2));
  }
});

test('validateVariant wall occlusion: wall-flush sofa between coffee table and wall prevents false wall narrow_passage', () => {
  const plan = {
    piece: { largeur: 400, profondeur: 300 },
    meubles: [
      { id: 'canape', largeur: 200, profondeur: 45, rotations: [0] },
      { id: 'table_basse', largeur: 120, profondeur: 50, rotations: [0] },
      { id: 'tapis', largeur: 200, profondeur: 140, rotations: [0], au_sol: true },
    ],
  };

  // canape flush against north wall (y=0..45, x=100..300)
  // table_basse at (140, 65): 20 cm from canape, 65 cm from mur_nord (occluded by canape!)
  // tapis (au_sol: true) at (100, 140) near south/west/east walls (> 70 cm except north? irrelevant)
  const report = validateVariant(plan, {
    placements: [
      { id: 'canape', x: 100, y: 0, rotation: 0, face_avant: 'sud' },
      { id: 'table_basse', x: 140, y: 65, rotation: 0, face_avant: 'sud' },
      { id: 'tapis', x: 100, y: 140, rotation: 0, face_avant: 'sud' },
    ],
  });

  const passages = report.issues.filter((i) => i.code === 'narrow_passage');
  assert.equal(passages.length, 1);
  assert.equal(passages[0].distanceCm, 20);
  assert.ok(
    (passages[0].furnitureId === 'canape' && passages[0].targetId === 'table_basse')
    || (passages[0].furnitureId === 'table_basse' && passages[0].targetId === 'canape')
  );
  assert.equal(
    passages.some((p) => p.furnitureId === 'table_basse' && p.targetId === 'mur_nord'),
    false
  );

  // An au_sol rug flush against a wall must NOT occlude the wall behind another furniture piece
  const rugPlan = {
    piece: { largeur: 400, profondeur: 300 },
    meubles: [
      { id: 'tapis', largeur: 200, profondeur: 45, rotations: [0], au_sol: true },
      { id: 'table_basse', largeur: 120, profondeur: 50, rotations: [0] },
    ],
  };
  const rugReport = validateVariant(rugPlan, {
    placements: [
      { id: 'tapis', x: 100, y: 0, rotation: 0, face_avant: 'sud' },
      { id: 'table_basse', x: 140, y: 65, rotation: 0, face_avant: 'sud' },
    ],
  });
  assert.ok(
    rugReport.issues.some((i) => i.code === 'narrow_passage' && i.furnitureId === 'table_basse' && i.targetId === 'mur_nord' && i.distanceCm === 65)
  );
});








