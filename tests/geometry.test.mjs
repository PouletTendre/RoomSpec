import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CANONICAL_FACE_AVANT,
  getFurnitureBoxes,
  getFixedGeometry,
  getSemiFixedGeometry,
  intersectRects,
  intersectRectQuarterDisk,
  measureGap,
  computeUsableArea,
} from '../src/geometry.js';

test('CANONICAL_FACE_AVANT maps canonical rotations to cardinal directions', () => {
  assert.deepEqual(CANONICAL_FACE_AVANT, {
    0: 'sud',
    90: 'ouest',
    180: 'nord',
    270: 'est',
  });
});

test('getFurnitureBoxes computes solid, frontMargin, and expectedFaceAvant for all 4 canonical rotations', () => {
  const sofa = { id: 'canape', largeur: 210, profondeur: 90, marge_avant: 50 };

  assert.deepEqual(
    getFurnitureBoxes(sofa, { id: 'canape', x: 100, y: 40, rotation: 0, face_avant: 'sud' }),
    {
      solid: { x: 100, y: 40, w: 210, h: 90 },
      frontMargin: { x: 100, y: 130, w: 210, h: 50 },
      expectedFaceAvant: 'sud',
    }
  );

  assert.deepEqual(
    getFurnitureBoxes(sofa, { id: 'canape', x: 100, y: 40, rotation: 90, face_avant: 'ouest' }),
    {
      solid: { x: 100, y: 40, w: 90, h: 210 },
      frontMargin: { x: 50, y: 40, w: 50, h: 210 },
      expectedFaceAvant: 'ouest',
    }
  );

  assert.deepEqual(
    getFurnitureBoxes(sofa, { id: 'canape', x: 100, y: 100, rotation: 180, face_avant: 'nord' }),
    {
      solid: { x: 100, y: 100, w: 210, h: 90 },
      frontMargin: { x: 100, y: 50, w: 210, h: 50 },
      expectedFaceAvant: 'nord',
    }
  );

  assert.deepEqual(
    getFurnitureBoxes(sofa, { id: 'canape', x: 100, y: 40, rotation: 270, face_avant: 'est' }),
    {
      solid: { x: 100, y: 40, w: 90, h: 210 },
      frontMargin: { x: 190, y: 40, w: 50, h: 210 },
      expectedFaceAvant: 'est',
    }
  );
});

test('getFurnitureBoxes returns null frontMargin when marge_avant is 0 or omitted', () => {
  const rug = { id: 'tapis', largeur: 200, profondeur: 140, marge_avant: 0 };
  const shelf = { id: 'etagere', largeur: 120, profondeur: 40 };

  assert.equal(
    getFurnitureBoxes(rug, { id: 'tapis', x: 10, y: 20, rotation: 90, face_avant: 'ouest' }).frontMargin,
    null
  );
  assert.equal(
    getFurnitureBoxes(shelf, { id: 'etagere', x: 10, y: 20, rotation: 0, face_avant: 'sud' }).frontMargin,
    null
  );
});

test('getFurnitureBoxes handles non-canonical rotation safely with null expectedFaceAvant', () => {
  const desk = { id: 'bureau', largeur: 140, profondeur: 70, marge_avant: 60 };
  assert.deepEqual(
    getFurnitureBoxes(desk, { id: 'bureau', x: 20, y: 30, rotation: 45, face_avant: 'sud' }),
    {
      solid: { x: 20, y: 30, w: 140, h: 70 },
      frontMargin: null,
      expectedFaceAvant: null,
    }
  );
});

test('getFixedGeometry handles wallSegment, bodyRect, and thermalRect across all 4 walls', () => {
  const piece = { largeur: 460, profondeur: 380 };

  assert.deepEqual(
    getFixedGeometry(piece, {
      id: 'rad_n', type: 'radiateur', mur: 'nord', offset: 100, largeur: 120, epaisseur: 12, marge_thermique: 20,
    }),
    {
      wallSegment: { x1: 100, y1: 0, x2: 220, y2: 0 },
      bodyRect: { x: 100, y: 0, w: 120, h: 12 },
      thermalRect: { x: 100, y: 12, w: 120, h: 20 },
      swingDisks: [],
      windowLightRect: null,
    }
  );

  assert.deepEqual(
    getFixedGeometry(piece, {
      id: 'rad_s', type: 'radiateur', mur: 'sud', offset: 140, largeur: 120, epaisseur: 12, marge_thermique: 20,
    }),
    {
      wallSegment: { x1: 140, y1: 380, x2: 260, y2: 380 },
      bodyRect: { x: 140, y: 368, w: 120, h: 12 },
      thermalRect: { x: 140, y: 348, w: 120, h: 20 },
      swingDisks: [],
      windowLightRect: null,
    }
  );

  assert.deepEqual(
    getFixedGeometry(piece, {
      id: 'rad_o', type: 'radiateur', mur: 'ouest', offset: 50, largeur: 100, epaisseur: 10, marge_thermique: 25,
    }),
    {
      wallSegment: { x1: 0, y1: 50, x2: 0, y2: 150 },
      bodyRect: { x: 0, y: 50, w: 10, h: 100 },
      thermalRect: { x: 10, y: 50, w: 25, h: 100 },
      swingDisks: [],
      windowLightRect: null,
    }
  );

  assert.deepEqual(
    getFixedGeometry(piece, {
      id: 'col_e', type: 'colonne', mur: 'est', offset: 30, largeur: 40, epaisseur: 35,
    }),
    {
      wallSegment: { x1: 460, y1: 30, x2: 460, y2: 70 },
      bodyRect: { x: 425, y: 30, w: 35, h: 40 },
      thermalRect: null,
      swingDisks: [],
      windowLightRect: null,
    }
  );
});

test('getFixedGeometry handles all 4 gonds modes across all 4 walls and windowLightRect', () => {
  const piece = { largeur: 460, profondeur: 380 };

  // debut on nord (default debattement = largeur)
  assert.deepEqual(
    getFixedGeometry(piece, {
      id: 'p_n', type: 'porte', mur: 'nord', offset: 60, largeur: 80, epaisseur: 0, gonds: 'debut',
    }),
    {
      wallSegment: { x1: 60, y1: 0, x2: 140, y2: 0 },
      bodyRect: null,
      thermalRect: null,
      swingDisks: [{ cx: 60, cy: 0, r: 80, box: { x: 60, y: 0, w: 80, h: 80 } }],
      windowLightRect: null,
    }
  );

  // fin on ouest (SPEC example porte_entree)
  assert.deepEqual(
    getFixedGeometry(piece, {
      id: 'p_o', type: 'porte', mur: 'ouest', offset: 250, largeur: 83, epaisseur: 0, gonds: 'fin', debattement_interieur: 83,
    }),
    {
      wallSegment: { x1: 0, y1: 250, x2: 0, y2: 333 },
      bodyRect: null,
      thermalRect: null,
      swingDisks: [{ cx: 0, cy: 333, r: 83, box: { x: 0, y: 250, w: 83, h: 83 } }],
      windowLightRect: null,
    }
  );

  // fin on est & debut on sud
  assert.deepEqual(
    getFixedGeometry(piece, {
      id: 'p_e', type: 'porte', mur: 'est', offset: 100, largeur: 90, gonds: 'fin', debattement_interieur: 90,
    }).swingDisks,
    [{ cx: 460, cy: 190, r: 90, box: { x: 370, y: 100, w: 90, h: 90 } }]
  );
  assert.deepEqual(
    getFixedGeometry(piece, {
      id: 'p_s', type: 'porte', mur: 'sud', offset: 200, largeur: 80, gonds: 'debut', debattement_interieur: 80,
    }).swingDisks,
    [{ cx: 200, cy: 380, r: 80, box: { x: 200, y: 300, w: 80, h: 80 } }]
  );

  // double on sud (SPEC example fenetre_sud) + windowLightRect
  assert.deepEqual(
    getFixedGeometry(piece, {
      id: 'f_s', type: 'fenetre', mur: 'sud', offset: 120, largeur: 160, epaisseur: 0, gonds: 'double', allege: 90,
    }),
    {
      wallSegment: { x1: 120, y1: 380, x2: 280, y2: 380 },
      bodyRect: null,
      thermalRect: null,
      swingDisks: [
        { cx: 120, cy: 380, r: 80, box: { x: 120, y: 300, w: 80, h: 80 } },
        { cx: 280, cy: 380, r: 80, box: { x: 200, y: 300, w: 80, h: 80 } },
      ],
      windowLightRect: { x: 120, y: 360, w: 160, h: 20 },
    }
  );

  // double on est + windowLightRect on nord/ouest/est
  assert.deepEqual(
    getFixedGeometry(piece, {
      id: 'f_e', type: 'fenetre', mur: 'est', offset: 80, largeur: 121, gonds: 'double',
    }),
    {
      wallSegment: { x1: 460, y1: 80, x2: 460, y2: 201 },
      bodyRect: null,
      thermalRect: null,
      swingDisks: [
        { cx: 460, cy: 80, r: 61, box: { x: 399, y: 80, w: 61, h: 61 } },
        { cx: 460, cy: 201, r: 61, box: { x: 399, y: 140, w: 61, h: 61 } },
      ],
      windowLightRect: { x: 440, y: 80, w: 20, h: 121 },
    }
  );

  // aucun ignores debattement_interieur even if provided; fenetre still has windowLightRect
  assert.deepEqual(
    getFixedGeometry(piece, {
      id: 'f_n', type: 'fenetre', mur: 'nord', offset: 50, largeur: 140, gonds: 'aucun', debattement_interieur: 70,
    }),
    {
      wallSegment: { x1: 50, y1: 0, x2: 190, y2: 0 },
      bodyRect: null,
      thermalRect: null,
      swingDisks: [],
      windowLightRect: { x: 50, y: 0, w: 140, h: 20 },
    }
  );
  assert.deepEqual(
    getFixedGeometry(piece, {
      id: 'f_o', type: 'fenetre', mur: 'ouest', offset: 40, largeur: 100, gonds: 'aucun',
    }).windowLightRect,
    { x: 0, y: 40, w: 20, h: 100 }
  );
});

test('getSemiFixedGeometry handles wall-anchored semi_fixes on all 4 walls and corner clamping', () => {
  const piece = { largeur: 460, profondeur: 380 };

  assert.deepEqual(
    getSemiFixedGeometry(piece, { id: 'fibre', type: 'prise_fibre', mur: 'nord', offset: 180 }),
    {
      ancrage: 'mur',
      x: 180,
      y: 0,
      accessRect: { x: 175, y: 0, w: 10, h: 10 },
      isCeiling: false,
    }
  );

  assert.deepEqual(
    getSemiFixedGeometry(piece, { id: 'elec_s', type: 'prise_electrique', ancrage: 'mur', mur: 'sud', offset: 100 }),
    {
      ancrage: 'mur',
      x: 100,
      y: 380,
      accessRect: { x: 95, y: 370, w: 10, h: 10 },
      isCeiling: false,
    }
  );

  assert.deepEqual(
    getSemiFixedGeometry(piece, { id: 'eau_o', type: 'arrivee_eau', ancrage: 'mur', mur: 'ouest', offset: 2 }),
    {
      ancrage: 'mur',
      x: 0,
      y: 2,
      accessRect: { x: 0, y: 0, w: 10, h: 10 },
      isCeiling: false,
    }
  );

  assert.deepEqual(
    getSemiFixedGeometry(piece, { id: 'elec_e', type: 'prise_electrique', ancrage: 'mur', mur: 'est', offset: 379 }),
    {
      ancrage: 'mur',
      x: 460,
      y: 379,
      accessRect: { x: 450, y: 370, w: 10, h: 10 },
      isCeiling: false,
    }
  );
});

test('getSemiFixedGeometry handles coordinate-anchored semi_fixes including plafonnier', () => {
  const piece = { largeur: 460, profondeur: 380 };

  assert.deepEqual(
    getSemiFixedGeometry(piece, { id: 'plaf', type: 'plafonnier', ancrage: 'coordonnees', x: 200, y: 210 }),
    {
      ancrage: 'coordonnees',
      x: 200,
      y: 210,
      accessRect: null,
      isCeiling: true,
    }
  );

  assert.deepEqual(
    getSemiFixedGeometry(piece, { id: 'sol', type: 'prise_electrique', x: 120, y: 150 }),
    {
      ancrage: 'coordonnees',
      x: 120,
      y: 150,
      accessRect: null,
      isCeiling: false,
    }
  );
});

test('intersectRects treats edge-to-edge and corner contact as null and 1 cm penetration as collision', () => {
  const a = { x: 10, y: 20, w: 100, h: 50 };

  // Edge-to-edge contact on X and Y
  assert.equal(intersectRects(a, { x: 110, y: 20, w: 40, h: 50 }), null);
  assert.equal(intersectRects(a, { x: 10, y: 70, w: 100, h: 30 }), null);
  // Corner touch
  assert.equal(intersectRects(a, { x: 110, y: 70, w: 20, h: 20 }), null);
  // Disjoint
  assert.equal(intersectRects(a, { x: 200, y: 200, w: 10, h: 10 }), null);

  // 1 cm penetration on X
  assert.deepEqual(
    intersectRects(a, { x: 109, y: 30, w: 40, h: 20 }),
    {
      rect: { x: 109, y: 30, w: 1, h: 20 },
      overlapCm: 1,
    }
  );

  // 1 cm penetration on Y
  assert.deepEqual(
    intersectRects(a, { x: 20, y: 69, w: 30, h: 40 }),
    {
      rect: { x: 20, y: 69, w: 30, h: 1 },
      overlapCm: 1,
    }
  );

  // Full containment
  assert.deepEqual(
    intersectRects(a, { x: 30, y: 25, w: 20, h: 15 }),
    {
      rect: { x: 30, y: 25, w: 20, h: 15 },
      overlapCm: 15,
    }
  );
});

test('intersectRectQuarterDisk distinguishes arc contact, bounding-box outside disk, and 1 cm penetration', () => {
  const qd = { cx: 0, cy: 0, r: 100, box: { x: 0, y: 0, w: 100, h: 100 } };

  // Edge contact with bounding box
  assert.equal(intersectRectQuarterDisk({ x: 100, y: 0, w: 40, h: 40 }, qd), null);
  // Inside bounding box corner, outside circle (hypot(80, 80) = 113.14 > 100)
  assert.equal(intersectRectQuarterDisk({ x: 80, y: 80, w: 40, h: 40 }, qd), null);
  // Tangent contact at (60, 80) where 60^2 + 80^2 = 100^2
  assert.equal(intersectRectQuarterDisk({ x: 60, y: 80, w: 40, h: 40 }, qd), null);

  // 1 cm axial penetration
  assert.deepEqual(
    intersectRectQuarterDisk({ x: 0, y: 99, w: 30, h: 40 }, qd),
    { overlapCm: 1 }
  );

  // Diagonal 1 cm penetration (hypot(59, 80) = 99.403 -> overlap = max(1, round(0.597)) = 1)
  assert.deepEqual(
    intersectRectQuarterDisk({ x: 59, y: 80, w: 30, h: 30 }, qd),
    { overlapCm: 1 }
  );

  // Deeper penetration at (0, 86) -> overlapCm = 14
  assert.deepEqual(
    intersectRectQuarterDisk({ x: 0, y: 86, w: 50, h: 50 }, qd),
    { overlapCm: 14 }
  );

  // Covering hinge center (0, 0) -> overlapCm = 100
  assert.deepEqual(
    intersectRectQuarterDisk({ x: 0, y: 0, w: 20, h: 20 }, qd),
    { overlapCm: 100 }
  );
});

test('measureGap detects horizontal and vertical narrow passages in [5, 70) with >= 10 cm orthogonal overlap', () => {
  const a = { x: 100, y: 100, w: 80, h: 60 }; // x: [100, 180], y: [100, 160]

  // Horizontal thresholds: 4 ignored, 5 detected, 69 detected, 70 ignored
  assert.equal(measureGap(a, { x: 184, y: 110, w: 50, h: 40 }), null);
  assert.deepEqual(
    measureGap(a, { x: 185, y: 110, w: 50, h: 40 }),
    {
      orientation: 'horizontal',
      distanceCm: 5,
      segment: { x1: 180, y1: 130, x2: 185, y2: 130 },
    }
  );
  assert.deepEqual(
    measureGap(a, { x: 249, y: 120, w: 50, h: 60 }),
    {
      orientation: 'horizontal',
      distanceCm: 69,
      segment: { x1: 180, y1: 140, x2: 249, y2: 140 },
    }
  );
  assert.equal(measureGap(a, { x: 250, y: 110, w: 50, h: 40 }), null);

  // Symmetry: b left of a
  assert.deepEqual(
    measureGap({ x: 249, y: 120, w: 50, h: 60 }, a),
    {
      orientation: 'horizontal',
      distanceCm: 69,
      segment: { x1: 180, y1: 140, x2: 249, y2: 140 },
    }
  );

  // Orthogonal overlap threshold: 9 ignored, 10 detected
  assert.equal(measureGap(a, { x: 200, y: 151, w: 40, h: 40 }), null);
  assert.deepEqual(
    measureGap(a, { x: 200, y: 150, w: 40, h: 40 }),
    {
      orientation: 'horizontal',
      distanceCm: 20,
      segment: { x1: 180, y1: 155, x2: 200, y2: 155 },
    }
  );

  // Vertical gap + zero-thickness north wall
  assert.deepEqual(
    measureGap(a, { x: 120, y: 200, w: 60, h: 50 }),
    {
      orientation: 'vertical',
      distanceCm: 40,
      segment: { x1: 150, y1: 160, x2: 150, y2: 200 },
    }
  );
  assert.deepEqual(
    measureGap({ x: 50, y: 35, w: 100, h: 80 }, { x: 0, y: 0, w: 460, h: 0 }),
    {
      orientation: 'vertical',
      distanceCm: 35,
      segment: { x1: 100, y1: 0, x2: 100, y2: 35 },
    }
  );

  // Overlapping rects return null
  assert.equal(measureGap(a, { x: 120, y: 120, w: 50, h: 50 }), null);
});

test('computeUsableArea computes exact area excluding zones_interdites and fixes bodyRect', () => {
  // Empty room
  assert.equal(computeUsableArea({ piece: { largeur: 400, profondeur: 300 } }), 120000);

  // SPEC 2.1 room example (thermalRect and swingDisks are NOT subtracted from usable area)
  const specPlan = {
    piece: { largeur: 460, profondeur: 380 },
    zones_interdites: [
      { id: 'decoupe_l', x: 340, y: 0, largeur: 120, profondeur: 110 },
    ],
    fixes: [
      { id: 'porte_entree', type: 'porte', mur: 'ouest', offset: 250, largeur: 83, epaisseur: 0, gonds: 'fin', debattement_interieur: 83 },
      { id: 'fenetre_sud', type: 'fenetre', mur: 'sud', offset: 120, largeur: 160, epaisseur: 0, gonds: 'double', debattement_interieur: 80 },
      { id: 'radiateur_sud', type: 'radiateur', mur: 'sud', offset: 140, largeur: 120, epaisseur: 12, marge_thermique: 20 },
      { id: 'colonne_ne', type: 'colonne', mur: 'nord', offset: 0, largeur: 35, epaisseur: 35 },
    ],
  };
  // 460*380 - (120*110 + 120*12 + 35*35) = 174800 - (13200 + 1440 + 1225) = 158935
  assert.equal(computeUsableArea(specPlan), 158935);
});

test('computeUsableArea computes exact union when zones_interdites and fixes overlap or extend outside room', () => {
  const plan = {
    piece: { largeur: 400, profondeur: 300 },
    zones_interdites: [
      { id: 'z1', x: 0, y: 0, largeur: 100, profondeur: 100 }, // 10000
      { id: 'z2', x: 50, y: 50, largeur: 100, profondeur: 100 }, // +7500 (2500 overlap)
      { id: 'z3', x: 80, y: 80, largeur: 40, profondeur: 40 }, // contained in z2 -> +0
      { id: 'z_out', x: -20, y: 270, largeur: 50, profondeur: 50 }, // clipped to [0,30]x[270,300] -> +900
    ],
    fixes: [
      { id: 'col_in_z1', type: 'colonne', mur: 'nord', offset: 10, largeur: 40, epaisseur: 40 }, // inside z1 -> +0
      { id: 'rad', type: 'radiateur', mur: 'nord', offset: 120, largeur: 60, epaisseur: 20, marge_thermique: 20 }, // +1200
    ],
  };
  // Total excluded = 17500 + 900 + 1200 = 19600 => usable = 120000 - 19600 = 100400
  assert.equal(computeUsableArea(plan), 100400);
});

test('intersectCircleRect detects full circle vs AABB collisions accurately', async () => {
  const { intersectCircleRect } = await import('../src/geometry.js');
  const rect = { x: 100, y: 100, w: 80, h: 60 };

  // Tangent contact (distance = 35 = r) -> null
  assert.equal(intersectCircleRect({ cx: 65, cy: 130, r: 35 }, rect), null);
  // Disjoint -> null
  assert.equal(intersectCircleRect({ cx: 40, cy: 130, r: 35 }, rect), null);
  // 1 cm penetration -> overlapCm: 1
  assert.deepEqual(intersectCircleRect({ cx: 66, cy: 130, r: 35 }, rect), { overlapCm: 1 });
  // Circle center inside rect -> overlapCm: r
  assert.deepEqual(intersectCircleRect({ cx: 140, cy: 130, r: 45 }, rect), { overlapCm: 45 });
  // Degenerate inputs -> null
  assert.equal(intersectCircleRect({ cx: 140, cy: 130, r: 0 }, rect), null);
  assert.equal(intersectCircleRect({ cx: 140, cy: 130, r: 35 }, { x: 0, y: 0, w: 0, h: 10 }), null);
});

