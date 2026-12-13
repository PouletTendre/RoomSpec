import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAiResponse } from '../src/parser.js';

test('rejects empty or whitespace-only input with French diagnostic', () => {
  for (const input of ['', '   \n\t  ', '\uFEFF   ']) {
    const res = parseAiResponse(input);
    assert.equal(res.ok, false);
    assert.deepEqual(res.variants, []);
    assert.ok(res.errors.length >= 1);
    assert.match(res.errors[0], /vide/i);
    assert.deepEqual(res.warnings, []);
  }
});

test('parses valid raw JSON with variantes wrapper', () => {
  const raw = JSON.stringify({
    variantes: [
      {
        nom: 'Variante A — Bureau lumineux',
        placements: [
          { id: 'canape', x: 20, y: 30, rotation: 0, face_avant: 'sud' },
          { id: 'tapis', x: 25, y: 120, rotation: 90, face_avant: 'ouest' }
        ],
        points_forts: ['Lumière naturelle', 'Circulation fluide'],
        compromis: ['Tapis proche du canapé']
      }
    ]
  });

  const res = parseAiResponse(raw);
  assert.equal(res.ok, true);
  assert.deepEqual(res.errors, []);
  assert.deepEqual(res.warnings, []);
  assert.equal(res.variants.length, 1);
  assert.equal(res.variants[0].nom, 'Variante A — Bureau lumineux');
  assert.deepEqual(res.variants[0].placements, [
    { id: 'canape', x: 20, y: 30, rotation: 0, face_avant: 'sud' },
    { id: 'tapis', x: 25, y: 120, rotation: 90, face_avant: 'ouest' }
  ]);
  assert.deepEqual(res.variants[0].points_forts, ['Lumière naturelle', 'Circulation fluide']);
  assert.deepEqual(res.variants[0].compromis, ['Tapis proche du canapé']);
});

test('extracts JSON from ```json fenced block with BOM and surrounding prose', () => {
  const payload = JSON.stringify({
    variantes: [
      {
        nom: 'Variante B',
        placements: [{ id: 'bureau', x: 100, y: 10, rotation: 180, face_avant: 'nord' }],
        points_forts: ['Dos au mur'],
        compromis: []
      }
    ]
  }, null, 2);

  const raw = `\uFEFFVoici une proposition optimisée :\n\n\`\`\`text\nRésumé rapide\n\`\`\`\n\n\`\`\`json\n${payload}\n\`\`\`\n\nN'hésitez pas à ajuster !`;
  const res = parseAiResponse(raw);
  assert.equal(res.ok, true);
  assert.equal(res.variants.length, 1);
  assert.equal(res.variants[0].nom, 'Variante B');
  assert.deepEqual(res.variants[0].placements, [
    { id: 'bureau', x: 100, y: 10, rotation: 180, face_avant: 'nord' }
  ]);
});

test('extracts JSON from untagged ``` fenced block', () => {
  const raw = `Proposition :\n\`\`\`\n{"variantes":[{"nom":"Sans tag","placements":[{"id":"lit","x":0,"y":0,"rotation":270,"face_avant":"est"}]}]}\n\`\`\``;
  const res = parseAiResponse(raw);
  assert.equal(res.ok, true);
  assert.equal(res.variants[0].nom, 'Sans tag');
  assert.equal(res.variants[0].placements[0].id, 'lit');
});

test('extracts unfenced JSON wrapped in narrative prose and multiple variants', () => {
  const payload = {
    variantes: [
      {
        nom: 'Option 1',
        placements: [{ id: 'canape', x: 10, y: 20, rotation: 0, face_avant: 'sud' }],
        points_forts: ['Aéré'],
        compromis: ['Proche porte']
      },
      {
        nom: 'Option 2',
        placements: [{ id: 'canape', x: 120, y: 50, rotation: 90, face_avant: 'ouest' }],
        points_forts: ['Face à la fenêtre'],
        compromis: []
      }
    ]
  };
  const raw = `Note [1] — voici mes 2 propositions d'aménagement :\n${JSON.stringify(payload, null, 2)}\nBon aménagement ! {remarque optionnelle}`;
  const res = parseAiResponse(raw);
  assert.equal(res.ok, true);
  assert.equal(res.variants.length, 2);
  assert.equal(res.variants[0].nom, 'Option 1');
  assert.equal(res.variants[1].nom, 'Option 2');
});

test('diagnoses text without JSON or empty markdown fence in French', () => {
  const prose = parseAiResponse('Voici quelques conseils généraux pour votre salon.');
  assert.equal(prose.ok, false);
  assert.deepEqual(prose.variants, []);
  assert.ok(prose.errors.length >= 1);
  assert.match(prose.errors[0], /json/i);

  const emptyFence = parseAiResponse('```json\n   \n```');
  assert.equal(emptyFence.ok, false);
  assert.deepEqual(emptyFence.variants, []);
  assert.ok(emptyFence.errors.length >= 1);
  assert.match(emptyFence.errors[0], /vide/i);
});

test('detects truncated JSON (unclosed braces, string, or fence) and suggests asking AI to continue', () => {
  const truncatedBrace = '{"variantes": [{"nom": "A", "placements": [{"id": "canape", "x": 10';
  const res1 = parseAiResponse(truncatedBrace);
  assert.equal(res1.ok, false);
  assert.deepEqual(res1.variants, []);
  assert.match(res1.errors[0], /tronqu/i);
  assert.match(res1.errors[0], /(suite|continuer|concis)/i);

  const truncatedFence = 'Voici :\n```json\n{"variantes": [{"nom": "A", "placements": [{"id": "canape", "x": 10, "y": 20, "rotation": 0}, {"id": "table"';
  const res2 = parseAiResponse(truncatedFence);
  assert.equal(res2.ok, false);
  assert.match(res2.errors[0], /tronqu/i);
  assert.match(res2.errors[0], /(suite|continuer|concis)/i);

  const truncatedString = '{"variantes": [{"nom": "Salon lumineux';
  const res3 = parseAiResponse(truncatedString);
  assert.equal(res3.ok, false);
  assert.match(res3.errors[0], /tronqu/i);
});

test('diagnoses malformed JSON in French', () => {
  const mismatched = parseAiResponse('{"variantes": [{"nom": "A"}}}');
  assert.equal(mismatched.ok, false);
  assert.deepEqual(mismatched.variants, []);
  assert.match(mismatched.errors[0], /(malform|fermant|attendu|inattendu)/i);

  const singleQuotes = parseAiResponse("{'variantes': []}");
  assert.equal(singleQuotes.ok, false);
  assert.match(singleQuotes.errors[0], /(guillemets|malform)/i);

  const unquotedKey = parseAiResponse('{variantes: []}');
  assert.equal(unquotedKey.ok, false);
  assert.match(unquotedKey.errors[0], /malform/i);
});

test('tolerates trailing commas with a clear warning while preserving commas inside strings', () => {
  const raw = `{
    "variantes": [
      {
        "nom": "Salon, ] cosy",
        "placements": [
          { "id": "canape", "x": 20, "y": 30, "rotation": 0, "face_avant": "sud", },
        ],
        "points_forts": ["Vue dégagée, }",],
        "compromis": [],
      },
    ],
  }`;

  const res = parseAiResponse(raw);
  assert.equal(res.ok, true);
  assert.deepEqual(res.errors, []);
  assert.ok(res.warnings.some((w) => /virgule finale/i.test(w)));
  assert.equal(res.variants[0].nom, 'Salon, ] cosy');
  assert.deepEqual(res.variants[0].points_forts, ['Vue dégagée, }']);
});

test('tolerates a direct array of variants with an explicit warning, including with prose', () => {
  const arr = [
    {
      nom: 'Directe 1',
      placements: [{ id: 'canape', x: 10, y: 10, rotation: 0, face_avant: 'sud' }]
    }
  ];
  const raw = `Voici directement le tableau :\n${JSON.stringify(arr)}\nÀ bientôt !`;
  const res = parseAiResponse(raw);
  assert.equal(res.ok, true);
  assert.deepEqual(res.errors, []);
  assert.ok(res.warnings.some((w) => /tableau direct/i.test(w)));
  assert.equal(res.variants.length, 1);
  assert.equal(res.variants[0].nom, 'Directe 1');
});

test('rejects invalid root schemas with clear French errors', () => {
  const missingKey = parseAiResponse('{"propositions": []}');
  assert.equal(missingKey.ok, false);
  assert.match(missingKey.errors[0], /variantes/i);

  const nonArray = parseAiResponse('{"variantes": {"nom": "A"}}');
  assert.equal(nonArray.ok, false);
  assert.match(nonArray.errors[0], /tableau/i);

  const emptyArray = parseAiResponse('{"variantes": []}');
  assert.equal(emptyArray.ok, false);
  assert.match(emptyArray.errors[0], /vide|aucune variante/i);

  const emptyDirectArray = parseAiResponse('[]');
  assert.equal(emptyDirectArray.ok, false);
  assert.match(emptyDirectArray.errors[0], /vide|aucune variante/i);
});

test('normalizes missing nom to "Variante N" and normalizes points_forts/compromis', () => {
  const raw = JSON.stringify({
    variantes: [
      {
        placements: [{ id: 'canape', x: 10, y: 20, rotation: 0, face_avant: 'sud' }]
      },
      {
        nom: '   ',
        placements: [{ id: 'canape', x: 30, y: 40, rotation: 90, face_avant: 'ouest' }],
        points_forts: 'Bureau face à la fenêtre',
        compromis: ['  Passage réduit  ', '', '  Dos visible  ']
      }
    ]
  });

  const res = parseAiResponse(raw);
  assert.equal(res.ok, true);
  assert.deepEqual(res.errors, []);
  assert.equal(res.variants[0].nom, 'Variante 1');
  assert.deepEqual(res.variants[0].points_forts, []);
  assert.deepEqual(res.variants[0].compromis, []);
  assert.equal(res.variants[1].nom, 'Variante 2');
  assert.deepEqual(res.variants[1].points_forts, ['Bureau face à la fenêtre']);
  assert.deepEqual(res.variants[1].compromis, ['Passage réduit', 'Dos visible']);
  assert.ok(res.warnings.length >= 2);
});

test('rejects variants that are non-objects or have missing/empty placements', () => {
  const badType = parseAiResponse('{"variantes": ["pas un objet"]}');
  assert.equal(badType.ok, false);
  assert.match(badType.errors[0], /objet/i);

  const missingPlacements = parseAiResponse('{"variantes": [{"nom": "Sans placements"}]}');
  assert.equal(missingPlacements.ok, false);
  assert.match(missingPlacements.errors[0], /placements/i);

  const emptyPlacements = parseAiResponse('{"variantes": [{"nom": "Vide", "placements": []}]}');
  assert.equal(emptyPlacements.ok, false);
  assert.match(emptyPlacements.errors[0], /vide/i);
});

test('rounds finite float coordinates and converts clean numeric strings, preserving optional face_avant', () => {
  const raw = JSON.stringify({
    variantes: [
      {
        nom: 'Arrondis',
        placements: [
          { id: '  canape  ', x: 20.6, y: -0, rotation: 90.2, face_avant: ' OUEST ' },
          { id: 'tapis', x: '35', y: '40.4', rotation: 0 }
        ]
      }
    ]
  });

  const res = parseAiResponse(raw);
  assert.equal(res.ok, true);
  assert.deepEqual(res.errors, []);
  assert.deepEqual(res.variants[0].placements, [
    { id: 'canape', x: 21, y: 0, rotation: 90, face_avant: 'ouest' },
    { id: 'tapis', x: 35, y: 40, rotation: 0 }
  ]);
});

test('rejects invalid, non-numeric, or incomplete placements with clear French diagnostics', () => {
  const badPlacements = [
    { label: 'missing id', placement: { x: 10, y: 20, rotation: 0 }, pattern: /id/i },
    { label: 'non-numeric x', placement: { id: 'canape', x: 'abc', y: 20, rotation: 0 }, pattern: /x/i },
    { label: 'unit suffix x', placement: { id: 'canape', x: '10cm', y: 20, rotation: 0 }, pattern: /x/i },
    { label: 'null y', placement: { id: 'canape', x: 10, y: null, rotation: 0 }, pattern: /y/i },
    { label: 'boolean x', placement: { id: 'canape', x: true, y: 20, rotation: 0 }, pattern: /x/i },
    { label: 'missing rotation', placement: { id: 'canape', x: 10, y: 20 }, pattern: /rotation/i },
    { label: 'non-numeric rotation', placement: { id: 'canape', x: 10, y: 20, rotation: 'nord' }, pattern: /rotation/i }
  ];

  for (const { label, placement, pattern } of badPlacements) {
    const res = parseAiResponse(
      JSON.stringify({ variantes: [{ nom: 'Test', placements: [placement] }] })
    );
    assert.equal(res.ok, false, `Expected failure for ${label}`);
    assert.deepEqual(res.variants, []);
    assert.ok(res.errors.length >= 1);
    assert.match(res.errors[0], pattern, `Expected error matching ${pattern} for ${label}, got: ${res.errors[0]}`);
  }

  const nonObjectPlacement = parseAiResponse(
    JSON.stringify({ variantes: [{ nom: 'Test', placements: [null] }] })
  );
  assert.equal(nonObjectPlacement.ok, false);
  assert.match(nonObjectPlacement.errors[0], /objet/i);
});

test('warns about unknown, missing, or duplicated furniture ids when catalogMeubles is provided', () => {
  const catalog = [
    { id: 'canape', nom: 'Canapé' },
    { id: 'bureau', nom: 'Bureau' }
  ];
  const raw = JSON.stringify({
    variantes: [
      {
        nom: 'Catalogue check',
        placements: [
          { id: 'canape', x: 10, y: 10, rotation: 0, face_avant: 'sud' },
          { id: 'canape', x: 50, y: 50, rotation: 0, face_avant: 'sud' },
          { id: 'extra_inconnu', x: 100, y: 100, rotation: 0, face_avant: 'sud' }
        ]
      }
    ]
  });

  const res = parseAiResponse(raw, catalog);
  assert.equal(res.ok, true);
  assert.deepEqual(res.errors, []);
  assert.ok(res.warnings.some((w) => /plusieurs fois.*canape|canape.*plusieurs fois/i.test(w)));
  assert.ok(res.warnings.some((w) => /extra_inconnu/i.test(w)));
  assert.ok(res.warnings.some((w) => /bureau/i.test(w)));
});

test('fails cleanly with empty variants array if any variant in a multi-variant payload is invalid', () => {
  const raw = JSON.stringify({
    variantes: [
      {
        nom: 'Valide',
        placements: [{ id: 'canape', x: 10, y: 10, rotation: 0, face_avant: 'sud' }]
      },
      {
        nom: 'Cassée',
        placements: [{ id: 'bureau', x: 10, y: 'invalide', rotation: 0 }]
      }
    ]
  });

  const res = parseAiResponse(raw);
  assert.equal(res.ok, false);
  assert.deepEqual(res.variants, []);
  assert.equal(res.errors.length, 1);
  assert.match(res.errors[0], /Cassée/);
  assert.match(res.errors[0], /y/);
});

test('does not let earlier closed non-JSON fence mask subsequent valid or truncated unclosed json fence', () => {
  const validAfterTxt = [
    '```txt',
    'Explication rapide avant le JSON',
    '```',
    '',
    '```json',
    '{"variantes":[{"nom":"Après txt","placements":[{"id":"canape","x":10,"y":20,"rotation":0,"face_avant":"sud"}]}]}',
    '```',
  ].join('\n');
  const res1 = parseAiResponse(validAfterTxt);
  assert.equal(res1.ok, true);
  assert.equal(res1.variants[0].nom, 'Après txt');

  const truncatedAfterTxt = [
    '```txt',
    'Explication rapide avant le JSON',
    '```',
    '',
    '```json',
    '{"variantes":[{"nom":"Tronquée","placements":[{"id":"canape"',
  ].join('\n');
  const res2 = parseAiResponse(truncatedAfterTxt);
  assert.equal(res2.ok, false);
  assert.match(res2.errors[0], /tronqu/i);
  assert.match(res2.errors[0], /(suite|continuer|concis)/i);
});

test('strips language tag cleanly on unclosed ```json fences without capturing "json" as payload', () => {
  for (const emptyUnclosed of ['```json', '```json   ', '```json\n   ']) {
    const res = parseAiResponse(emptyUnclosed);
    assert.equal(res.ok, false);
    assert.match(res.errors[0], /vide/i);
    assert.doesNotMatch(res.errors[0], /Unexpected token.*json/i);
  }

  const tightTruncated = '```json{"variantes":[{"nom":"Sans espace"';
  const resTight = parseAiResponse(tightTruncated);
  assert.equal(resTight.ok, false);
  assert.match(resTight.errors[0], /tronqu/i);
});








