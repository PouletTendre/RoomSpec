import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildRoomSpecInput,
  buildInitialPrompt,
  buildCorrectionPrompt,
  buildRefinementPrompt,
} from '../src/prompt.js';
import { createSampleProject } from '../src/presets.js';
import { validateVariant } from '../src/validator.js';
import { parseAiResponse } from '../src/parser.js';

test('buildRoomSpecInput builds exact SPEC §2.1 RoomSpecInput and strips internal UI fields', () => {
  const sample = createSampleProject();
  const dirtyPlan = {
    piece: { ...sample.plan.piece, _zoom: 1.5, selected: true },
    zones_interdites: sample.plan.zones_interdites.map((z) => ({
      ...z,
      _selected: true,
      uiColor: '#123456',
    })),
    fixes: sample.plan.fixes.map((f) => ({
      ...f,
      _dragging: false,
      panelOpen: true,
    })),
    semi_fixes: sample.plan.semi_fixes.map((sf) => ({
      ...sf,
      _hovered: true,
    })),
    meubles: sample.plan.meubles.map((m) => ({
      ...m,
      _uiOrder: 3,
      selected: false,
      colorHex: '#abcdef',
    })),
    _uiState: { activeTab: 'editor', gaugeEnabled: true },
    history: [{ undo: true }],
  };

  const input = buildRoomSpecInput(dirtyPlan);

  assert.deepEqual(Object.keys(input), [
    'unite',
    'repere',
    'piece',
    'zones_interdites',
    'fixes',
    'semi_fixes',
    'meubles',
  ]);
  assert.equal(input.unite, 'cm');
  assert.deepEqual(input.repere, {
    origine: 'nord-ouest',
    axe_x: 'est',
    axe_y: 'sud',
    offset_mur: 'nord/sud depuis x=0 (ouest->est) ; est/ouest depuis y=0 (nord->sud)',
    rotation_face_avant: {
      0: 'sud',
      90: 'ouest',
      180: 'nord',
      270: 'est',
    },
  });
  assert.deepEqual(input.piece, sample.plan.piece);
  assert.deepEqual(input.zones_interdites, sample.plan.zones_interdites);
  assert.deepEqual(input.fixes, sample.plan.fixes);
  assert.deepEqual(input.semi_fixes, sample.plan.semi_fixes);
  assert.deepEqual(input.meubles, sample.plan.meubles);
});

test('buildRoomSpecInput applies SPEC §2.1 defaults, rounds floats to integer cm, and unwraps project objects cleanly', () => {
  const project = {
    schema_version: 1,
    id: 'proj_123',
    nom: 'Mon projet UI',
    updated_at: '2026-12-13T18:00:00.000Z',
    active_variant_index: 0,
    variantes: [{ nom: 'V1', placements: [] }],
    plan: {
      piece: { largeur: 420.4, profondeur: 360.6 },
      zones_interdites: [
        { id: 'z1', x: 300.2, y: -0, largeur: 120, profondeur: 100, nom: '   ' },
      ],
      fixes: [
        { id: 'p1', type: 'porte', mur: 'nord', offset: 20, largeur: 90, gonds: 'double' },
        { id: 'f1', type: 'fenetre', mur: 'est', offset: 50, largeur: 140, gonds: 'aucun', allege: 85 },
        { id: 'r1', type: 'radiateur', mur: 'sud', offset: 100, largeur: 110 },
        { id: 'c1', type: 'colonne', mur: 'ouest', offset: 0, largeur: 35 },
      ],
      semi_fixes: [
        { id: 'sf_mur', type: 'prise_fibre', mur: 'nord', offset: 150.4 },
        { id: 'sf_xy', type: 'plafonnier', x: 210.7, y: 180.2, deplacable: true },
      ],
      meubles: [
        { id: 'm1', largeur: 140.4, profondeur: 70.6 },
      ],
    },
  };

  const input = buildRoomSpecInput(project);

  assert.equal('variantes' in input, false);
  assert.equal('schema_version' in input, false);
  assert.deepEqual(input.piece, { largeur: 420, profondeur: 361 });
  assert.deepEqual(input.zones_interdites, [
    { id: 'z1', x: 300, y: 0, largeur: 120, profondeur: 100 },
  ]);
  assert.deepEqual(input.fixes, [
    {
      id: 'p1',
      type: 'porte',
      mur: 'nord',
      offset: 20,
      largeur: 90,
      epaisseur: 0,
      gonds: 'double',
      debattement_interieur: 45,
      allege: 0,
    },
    {
      id: 'f1',
      type: 'fenetre',
      mur: 'est',
      offset: 50,
      largeur: 140,
      epaisseur: 0,
      gonds: 'aucun',
      debattement_interieur: 0,
      allege: 85,
    },
    {
      id: 'r1',
      type: 'radiateur',
      mur: 'sud',
      offset: 100,
      largeur: 110,
      epaisseur: 12,
      marge_thermique: 20,
    },
    {
      id: 'c1',
      type: 'colonne',
      mur: 'ouest',
      offset: 0,
      largeur: 35,
      epaisseur: 30,
    },
  ]);
  assert.deepEqual(input.semi_fixes, [
    {
      id: 'sf_mur',
      type: 'prise_fibre',
      ancrage: 'mur',
      mur: 'nord',
      offset: 150,
      deplacable: false,
    },
    {
      id: 'sf_xy',
      type: 'plafonnier',
      ancrage: 'coordonnees',
      x: 211,
      y: 180,
      deplacable: true,
    },
  ]);
  assert.deepEqual(input.meubles, [
    {
      id: 'm1',
      largeur: 140,
      profondeur: 71,
      hauteur: 75,
      rotations: [0, 90, 180, 270],
      marge_avant: 0,
      au_sol: false,
    },
  ]);
});

test('buildInitialPrompt includes role, 4 canonical rules, variantes schema, clean plan JSON, default/custom nbVariantes, and optional instruction', () => {
  const sample = createSampleProject();
  const dirtyPlan = {
    ...sample.plan,
    _internalUiFlag: 'SHOULD_NOT_LEAK',
  };

  const defaultPrompt = buildInitialPrompt(dirtyPlan);
  assert.equal(typeof defaultPrompt, 'string');
  assert.match(defaultPrompt, /architecte d[’']intérieur/i);

  // Rule 1: repere + offset global axis
  assert.match(defaultPrompt, /\(0,\s*0\)/);
  assert.match(defaultPrompt, /nord-ouest/i);
  assert.match(defaultPrompt, /offset/i);
  assert.match(defaultPrompt, /nord\/sud.*x\s*=\s*0|x\s*=\s*0.*nord/i);
  assert.match(defaultPrompt, /est\/ouest.*y\s*=\s*0|y\s*=\s*0.*est/i);

  // Rule 2: rotation <-> face_avant + (largeur, profondeur) swap
  assert.match(defaultPrompt, /0\s*(?:°|deg)?\s*(?:→|->|:)\s*"?sud"?/i);
  assert.match(defaultPrompt, /90\s*(?:°|deg)?\s*(?:→|->|:)\s*"?ouest"?/i);
  assert.match(defaultPrompt, /180\s*(?:°|deg)?\s*(?:→|->|:)\s*"?nord"?/i);
  assert.match(defaultPrompt, /270\s*(?:°|deg)?\s*(?:→|->|:)\s*"?est"?/i);
  assert.match(defaultPrompt, /face_avant/);
  assert.match(defaultPrompt, /\(profondeur,\s*largeur\)/i);

  // Rule 3: geometric constraints & passages
  assert.match(defaultPrompt, /zones_interdites/);
  assert.match(defaultPrompt, /debattement_interieur/);
  assert.match(defaultPrompt, /allege/);
  assert.match(defaultPrompt, /marge_thermique/);
  assert.match(defaultPrompt, /marge_avant/);
  assert.match(defaultPrompt, /70[–-]90\s*cm/);

  // Rule 4: strict JSON variantes schema + default nbVariantes = 3
  assert.match(defaultPrompt, /"variantes"/);
  assert.match(defaultPrompt, /"placements"/);
  assert.match(defaultPrompt, /"points_forts"/);
  assert.match(defaultPrompt, /"compromis"/);
  assert.match(defaultPrompt, /\b3\s+variantes?\b/i);

  // Embedded RoomSpecInput JSON matches buildRoomSpecInput without UI leaks
  assert.equal(defaultPrompt.includes('SHOULD_NOT_LEAK'), false);
  const jsonBlocks = [...defaultPrompt.matchAll(/```json\s*([\s\S]*?)```/g)].map((m) => m[1]);
  assert.ok(jsonBlocks.length >= 2, 'Expected schema JSON block and RoomSpecInput JSON block');
  const embeddedPlan = JSON.parse(jsonBlocks[jsonBlocks.length - 1]);
  assert.deepEqual(embeddedPlan, buildRoomSpecInput(sample.plan));

  // Custom nbVariantes + userInstruction
  const customPrompt = buildInitialPrompt(sample.plan, {
    nbVariantes: 2,
    userInstruction: 'Priorité absolue au coin télétravail face à la lumière.',
  });
  assert.match(customPrompt, /\b2\s+variantes?\b/i);
  assert.ok(customPrompt.includes('Priorité absolue au coin télétravail face à la lumière.'));
});

test('buildCorrectionPrompt lists blocking errors before warnings with exact cm from real validateVariant and current manual placements', () => {
  const sample = createSampleProject();
  const tweakedVariant = {
    ...sample.variantes[1],
    placements: sample.variantes[1].placements.map((p) => (
      p.id === 'fauteuil'
        ? { ...p, x: 42, y: 265, _selected: true }
        : p
    )),
  };

  const report = validateVariant(sample.plan, tweakedVariant);
  assert.equal(report.status, 'invalide');
  assert.ok(report.errorCount >= 1);
  assert.ok(report.warningCount >= 1);

  const blockingErr = report.issues.find((i) => i.severity === 'error');
  const firstWarning = report.issues.find((i) => i.severity === 'warning');
  assert.ok(blockingErr);
  assert.ok(firstWarning);

  const prompt = buildCorrectionPrompt(sample.plan, tweakedVariant, report);

  assert.ok(prompt.includes(tweakedVariant.nom));
  assert.match(prompt, /1\.\s+\[BLOQUANT\].*fauteuil/i);
  assert.ok(prompt.includes(`${blockingErr.overlapCm} cm`));
  assert.match(prompt, /\[AVERTISSEMENT\]/);
  if (firstWarning.distanceCm != null) {
    assert.ok(prompt.includes(`${firstWarning.distanceCm} cm`));
  }

  // Blocking errors must appear before warnings
  assert.ok(
    prompt.indexOf('[BLOQUANT]') < prompt.indexOf('[AVERTISSEMENT]'),
    'Blocking errors must be listed before warnings'
  );

  // Current manual placements JSON must be embedded cleanly without UI fields
  assert.equal(prompt.includes('_selected'), false);
  const jsonMatch = prompt.match(/```json\s*([\s\S]*?)```/);
  assert.ok(jsonMatch, 'Expected current placements JSON block');
  const embedded = JSON.parse(jsonMatch[1]);
  const placements = Array.isArray(embedded) ? embedded : embedded.placements;
  const fauteuilPlacement = placements.find((p) => p.id === 'fauteuil');
  assert.deepEqual(fauteuilPlacement, {
    id: 'fauteuil',
    x: 42,
    y: 265,
    rotation: 270,
    face_avant: 'est',
  });

  // Strict variantes format instruction + intent preservation
  assert.match(prompt, /variantes/i);
  assert.match(prompt, /intention|conserver|préserver/i);
});

test('buildCorrectionPrompt reorders unsorted issues, appends missing cm values, and computes validation when omitted', () => {
  const sample = createSampleProject();
  const customReport = {
    status: 'invalide',
    score: 49,
    errorCount: 1,
    warningCount: 1,
    issues: [
      {
        code: 'semi_fixed_blocked',
        severity: 'warning',
        furnitureId: 'bureau',
        targetId: 'fibre',
        overlapCm: 9,
        message: '« bureau » bloque l’accès à « fibre ».',
      },
      {
        code: 'solid_collision',
        severity: 'error',
        furnitureId: 'canape',
        targetId: 'table_basse',
        overlapCm: 14,
        message: 'Collision solide détectée.',
      },
    ],
  };

  const reorderedPrompt = buildCorrectionPrompt(sample.plan, sample.variantes[0], customReport);
  assert.match(reorderedPrompt, /1\.\s+\[BLOQUANT\] Collision solide détectée\. \(14 cm\)/);
  assert.match(reorderedPrompt, /2\.\s+\[AVERTISSEMENT\] « bureau » bloque l’accès à « fibre »\. \(9 cm\)/);

  // Fallback validation when validationResult is omitted
  const autoComputed = buildCorrectionPrompt(sample.plan, sample.variantes[1]);
  assert.match(autoComputed, /1\.\s+\[BLOQUANT\].*63 cm/);

  // Valid variant case
  const validPrompt = buildCorrectionPrompt(sample.plan, sample.variantes[0]);
  assert.match(validPrompt, /Aucun conflit/i);
});

test('buildRefinementPrompt integrates manual placements, validation summary, user instruction, and variantes format', () => {
  const sample = createSampleProject();
  const manuallyEdited = {
    nom: 'Variante A retouchée',
    placements: sample.variantes[0].placements.map((p) => (
      p.id === 'bureau'
        ? { ...p, x: 145, y: 305, _editedManually: true }
        : p
    )),
  };
  const report = validateVariant(sample.plan, manuallyEdited);
  const instruction = 'Garde le bureau exactement à cette place mais propose 2 options pour le coin lecture.';

  const prompt = buildRefinementPrompt(sample.plan, manuallyEdited, instruction, report);

  assert.ok(prompt.includes('Variante A retouchée'));
  assert.ok(prompt.includes(instruction));
  assert.match(prompt, /score/i);
  assert.ok(prompt.includes(`${report.score}/100`));
  assert.match(prompt, /surface libre/i);
  assert.ok(prompt.includes(`${report.metrics.surface_libre_pct} %`) || prompt.includes(`${report.metrics.surface_libre_pct}%`));

  // Manual placement coordinates preserved, internal UI flag stripped
  assert.equal(prompt.includes('_editedManually'), false);
  const jsonMatch = prompt.match(/```json\s*([\s\S]*?)```/);
  assert.ok(jsonMatch, 'Expected current placements JSON block');
  const embedded = JSON.parse(jsonMatch[1]);
  const placements = Array.isArray(embedded) ? embedded : embedded.placements;
  assert.deepEqual(placements.find((p) => p.id === 'bureau'), {
    id: 'bureau',
    x: 145,
    y: 305,
    rotation: 180,
    face_avant: 'nord',
  });

  // Format reminder for variantes JSON
  assert.match(prompt, /"variantes"/);
  assert.match(prompt, /0\s*°?\s*(?:→|->)\s*"?sud"?/i);
});

test('buildRefinementPrompt computes validation summary when omitted and keeps initial schema example parseable', () => {
  const sample = createSampleProject();
  const prompt = buildRefinementPrompt(sample.plan, sample.variantes[1], '   ');

  assert.match(prompt, /Invalide/i);
  assert.match(prompt, /63 cm/);
  assert.match(prompt, /Optimiser/i);

  // Also confirm schema example in buildInitialPrompt is valid RoomSpecOutput JSON per parser.js
  const initialPrompt = buildInitialPrompt(sample.plan);
  const firstFence = initialPrompt.match(/```json\s*([\s\S]*?)```/);
  assert.ok(firstFence);
  const parsedSchema = parseAiResponse(firstFence[1]);
  assert.equal(parsedSchema.ok, true);
  assert.equal(parsedSchema.variants.length, 1);
});
