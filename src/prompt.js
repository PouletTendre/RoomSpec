import { CANONICAL_FACE_AVANT } from './geometry.js';
import { validateVariant } from './validator.js';

const _prmValidRotations = Object.freeze([0, 90, 180, 270]);

function _prmInt(value, fallback = 0) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const rounded = Math.round(value);
    return rounded === 0 ? 0 : rounded;
  }
  return fallback;
}

function _prmOptionalText(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function _prmUnwrapPlan(planOrProject) {
  if (!planOrProject || typeof planOrProject !== 'object') return {};
  if (!planOrProject.piece && planOrProject.plan && typeof planOrProject.plan === 'object') {
    return planOrProject.plan;
  }
  return planOrProject;
}

function _prmCleanZone(zone) {
  const out = {
    id: String(zone?.id || ''),
  };
  const nom = _prmOptionalText(zone?.nom);
  if (nom) out.nom = nom;
  out.x = _prmInt(zone?.x, 0);
  out.y = _prmInt(zone?.y, 0);
  out.largeur = _prmInt(zone?.largeur, 0);
  out.profondeur = _prmInt(zone?.profondeur, 0);
  return out;
}

function _prmCleanFix(fix) {
  const type = String(fix?.type || '');
  const largeur = _prmInt(fix?.largeur, 0);
  const out = {
    id: String(fix?.id || ''),
    type,
  };
  const nom = _prmOptionalText(fix?.nom);
  if (nom) out.nom = nom;
  out.mur = String(fix?.mur || '');
  out.offset = _prmInt(fix?.offset, 0);
  out.largeur = largeur;

  if (type === 'porte' || type === 'fenetre') {
    out.epaisseur = _prmInt(fix?.epaisseur, 0);
    const gonds = typeof fix?.gonds === 'string' && fix.gonds.length > 0 ? fix.gonds : 'aucun';
    out.gonds = gonds;
    let defaultSwing = 0;
    if (gonds === 'debut' || gonds === 'fin') {
      defaultSwing = largeur;
    } else if (gonds === 'double') {
      defaultSwing = Math.round(largeur / 2);
    }
    out.debattement_interieur = gonds === 'aucun'
      ? 0
      : _prmInt(fix?.debattement_interieur, defaultSwing);
    out.allege = _prmInt(fix?.allege, 0);
  } else if (type === 'radiateur') {
    out.epaisseur = _prmInt(fix?.epaisseur, 12);
    out.marge_thermique = _prmInt(fix?.marge_thermique, 20);
  } else if (type === 'colonne') {
    out.epaisseur = _prmInt(fix?.epaisseur, 30);
  } else {
    out.epaisseur = _prmInt(fix?.epaisseur, 0);
  }

  return out;
}

function _prmCleanSemiFix(semiFix) {
  const ancrage = semiFix?.ancrage === 'coordonnees' || semiFix?.ancrage === 'mur'
    ? semiFix.ancrage
    : (semiFix?.mur ? 'mur' : 'coordonnees');
  const out = {
    id: String(semiFix?.id || ''),
    type: String(semiFix?.type || ''),
  };
  const nom = _prmOptionalText(semiFix?.nom);
  if (nom) out.nom = nom;
  out.ancrage = ancrage;

  if (ancrage === 'mur') {
    out.mur = String(semiFix?.mur || '');
    out.offset = _prmInt(semiFix?.offset, 0);
  } else {
    out.x = _prmInt(semiFix?.x, 0);
    out.y = _prmInt(semiFix?.y, 0);
  }

  out.deplacable = Boolean(semiFix?.deplacable);
  const note = _prmOptionalText(semiFix?.note);
  if (note) out.note = note;
  return out;
}

function _prmCleanMeuble(meuble) {
  const out = {
    id: String(meuble?.id || ''),
  };
  const nom = _prmOptionalText(meuble?.nom);
  if (nom) out.nom = nom;
  out.largeur = _prmInt(meuble?.largeur, 0);
  out.profondeur = _prmInt(meuble?.profondeur, 0);
  out.hauteur = _prmInt(meuble?.hauteur, 75);

  const rawRotations = Array.isArray(meuble?.rotations)
    ? meuble.rotations.filter((r) => _prmValidRotations.includes(r))
    : [];
  out.rotations = rawRotations.length > 0 ? [...new Set(rawRotations)] : [..._prmValidRotations];

  out.marge_avant = _prmInt(meuble?.marge_avant, 0);
  out.au_sol = Boolean(meuble?.au_sol);
  const preference = _prmOptionalText(meuble?.preference);
  if (preference) out.preference = preference;
  return out;
}

export function buildRoomSpecInput(plan) {
  const rawPlan = _prmUnwrapPlan(plan);
  const rawPiece = rawPlan.piece || {};

  return {
    unite: 'cm',
    repere: {
      origine: 'nord-ouest',
      axe_x: 'est',
      axe_y: 'sud',
      offset_mur: 'nord/sud depuis x=0 (ouest->est) ; est/ouest depuis y=0 (nord->sud)',
      rotation_face_avant: {
        0: CANONICAL_FACE_AVANT[0],
        90: CANONICAL_FACE_AVANT[90],
        180: CANONICAL_FACE_AVANT[180],
        270: CANONICAL_FACE_AVANT[270],
      },
    },
    piece: {
      largeur: _prmInt(rawPiece.largeur, 0),
      profondeur: _prmInt(rawPiece.profondeur, 0),
    },
    zones_interdites: Array.isArray(rawPlan.zones_interdites)
      ? rawPlan.zones_interdites.filter(Boolean).map(_prmCleanZone)
      : [],
    fixes: Array.isArray(rawPlan.fixes)
      ? rawPlan.fixes.filter(Boolean).map(_prmCleanFix)
      : [],
    semi_fixes: Array.isArray(rawPlan.semi_fixes)
      ? rawPlan.semi_fixes.filter(Boolean).map(_prmCleanSemiFix)
      : [],
    meubles: Array.isArray(rawPlan.meubles)
      ? rawPlan.meubles.filter(Boolean).map(_prmCleanMeuble)
      : [],
  };
}

const _prmOutputSchemaExample = Object.freeze({
  variantes: [
    {
      nom: 'Variante A — Nom descriptif',
      placements: [
        { id: 'id_meuble', x: 0, y: 0, rotation: 0, face_avant: 'sud' },
      ],
      points_forts: ['Point fort 1', 'Point fort 2'],
      compromis: ['Compromis éventuel'],
    },
  ],
});

function _prmFormatJsonFence(value) {
  return `\`\`\`json\n${JSON.stringify(value, null, 2)}\n\`\`\``;
}

function _prmExtractOptionalNote(opts) {
  if (!opts || typeof opts !== 'object') return '';
  return (
    _prmOptionalText(opts.userInstruction)
    || _prmOptionalText(opts.consigne)
    || _prmOptionalText(opts.instruction)
    || _prmOptionalText(opts.note)
    || ''
  );
}

export function buildInitialPrompt(plan, opts = {}) {
  const input = buildRoomSpecInput(plan);
  const rawNb = opts?.nbVariantes;
  const nbVariantes = typeof rawNb === 'number' && Number.isFinite(rawNb) && rawNb >= 1
    ? Math.round(rawNb)
    : 3;
  const userNote = _prmExtractOptionalNote(opts);

  const sections = [
    'Tu es un architecte d’intérieur spécialisé en agencement 2D sous contraintes géométriques strictes.',
    `Propose ${nbVariantes} variantes contrastées d’aménagement pour la pièce décrite ci-dessous en plaçant chaque meuble du catalogue exactement une fois.`,
    [
      '## 4 règles non négociables',
      `1. **Repère & axe global (\`repere\`, \`offset\`)** : toutes les cotes sont en entiers \`cm\`. Origine \`(0, 0)\` au coin nord-ouest, \`x\` vers l’est (\`0 .. ${input.piece.largeur}\`), \`y\` vers le sud (\`0 .. ${input.piece.profondeur}\`). Sur les \`fixes\` et \`semi_fixes\` muraux, \`offset\` suit toujours l’axe global unique : murs \`nord\`/\`sud\` depuis \`x = 0\` (ouest -> est) ; murs \`est\`/\`ouest\` depuis \`y = 0\` (nord -> sud).`,
      '2. **Table canonique `rotation` ↔ `face_avant` & emprise** : `(x, y)` est le coin nord-ouest du meuble **après rotation**. Emprise `(largeur, profondeur)` à `0°`/`180°`, inversée en `(profondeur, largeur)` à `90°`/`270°`. Redondance obligatoire : 0° → "sud", 90° → "ouest", 180° → "nord", 270° → "est". Respecter les `rotations` autorisées de chaque meuble.',
      '3. **Contraintes géométriques & circulation** : aucun dépassement hors enveloppe, aucune collision avec les `zones_interdites` ni les saillies (`epaisseur`), ni avec le `debattement_interieur` d’une porte ou d’une fenêtre si `hauteur > allege` (un meuble bas avec `hauteur <= allege` peut passer sous la fenêtre), ni avec la `marge_thermique` d’un radiateur. Garder la `marge_avant` libre (hors pièce/obstacles), préserver les `semi_fixes` non déplaçables (`deplacable: false`), n’autoriser le chevauchement solide que sur les éléments `au_sol: true`, et viser des passages de circulation de `70–90 cm`.',
      `4. **Format de sortie JSON strict** : réponds **uniquement** avec un bloc JSON valide (sans texte avant/après ni commentaires) contenant \`"variantes"\` (${nbVariantes} variantes) conforme au schéma ci-dessous.`,
    ].join('\n'),
    `## Schéma JSON attendu (\`variantes\`)\n${_prmFormatJsonFence(_prmOutputSchemaExample)}`,
  ];

  if (userNote) {
    sections.push(`## Consigne prioritaire de l’utilisateur\n${userNote}`);
  }

  sections.push(`## Données du plan (\`RoomSpecInput\`)\n${_prmFormatJsonFence(input)}`);

  return sections.join('\n\n');
}

function _prmCleanPlacements(variant) {
  const raw = Array.isArray(variant?.placements) ? variant.placements : [];
  return raw.filter(Boolean).map((p) => {
    const out = {
      id: String(p.id || ''),
      x: _prmInt(p.x, 0),
      y: _prmInt(p.y, 0),
      rotation: _prmInt(p.rotation, 0),
    };
    const face = _prmOptionalText(p.face_avant);
    if (face) out.face_avant = face;
    return out;
  });
}

function _prmResolveReport(plan, variant, validationResult) {
  if (validationResult && typeof validationResult === 'object') {
    return validationResult;
  }
  return validateVariant(_prmUnwrapPlan(plan), variant || { placements: [] });
}

function _prmFormatStatusLabel(status) {
  if (status === 'valide') return 'Valide';
  if (status === 'avertissements') return 'Avertissements';
  if (status === 'invalide') return 'Invalide';
  return 'Inconnu';
}

function _prmSynthesizeIssueMessage(issue) {
  const code = issue?.code || 'conflit';
  const furniture = issue?.furnitureId ? `« ${issue.furnitureId} »` : 'Un meuble';
  const target = issue?.targetId ? ` ↔ « ${issue.targetId} »` : '';
  return `${code} (${furniture}${target})`;
}

function _prmFormatIssueLine(issue, index) {
  const tag = issue?.severity === 'error' ? '[BLOQUANT]' : '[AVERTISSEMENT]';
  let detail = _prmOptionalText(issue?.message) || _prmSynthesizeIssueMessage(issue);
  const cmValue = typeof issue?.overlapCm === 'number' && Number.isFinite(issue.overlapCm)
    ? Math.round(issue.overlapCm)
    : (typeof issue?.distanceCm === 'number' && Number.isFinite(issue.distanceCm)
      ? Math.round(issue.distanceCm)
      : null);

  if (cmValue !== null && !new RegExp(`\\b${cmValue}\\s*cm\\b`, 'i').test(detail)) {
    detail = `${detail} (${cmValue} cm)`;
  }

  return `${index + 1}. ${tag} ${detail}`;
}

function _prmOrderIssues(report) {
  const issues = Array.isArray(report?.issues) ? report.issues.filter(Boolean) : [];
  const blocking = issues.filter((i) => i.severity === 'error');
  const warnings = issues.filter((i) => i.severity !== 'error');
  return [...blocking, ...warnings];
}

export function buildCorrectionPrompt(plan, variant, validationResult) {
  const rawPlan = _prmUnwrapPlan(plan);
  const piece = rawPlan.piece || {};
  const pieceW = _prmInt(piece.largeur, 0);
  const pieceH = _prmInt(piece.profondeur, 0);
  const variantName = _prmOptionalText(variant?.nom) || 'Variante active';
  const report = _prmResolveReport(rawPlan, variant, validationResult);
  const orderedIssues = _prmOrderIssues(report);
  const score = typeof report?.score === 'number' ? Math.round(report.score) : 0;
  const statusLabel = _prmFormatStatusLabel(report?.status);

  const issueBlock = orderedIssues.length > 0
    ? orderedIssues.map((issue, idx) => _prmFormatIssueLine(issue, idx)).join('\n')
    : 'Aucun conflit géométrique détecté (variante valide).';

  const cleanPlacements = _prmCleanPlacements(variant);

  return [
    `Correction géométrique ciblée pour la variante « ${variantName} » (pièce ${pieceW} × ${pieceH} cm — statut : ${statusLabel}, score : ${score}/100).`,
    `## Conflits à corriger (erreurs bloquantes puis avertissements)\n${issueBlock}`,
    `## Placements actuels (retouches manuelles incluses)\n${_prmFormatJsonFence({ placements: cleanPlacements })}`,
    'Corrige tous les éléments [BLOQUANT] (et réduis les [AVERTISSEMENT] si possible) en préservant autant que possible l’intention d’aménagement d’origine. Réponds uniquement avec un bloc JSON valide au format strict `{"variantes": [{"nom": "...", "placements": [{"id": "...", "x": 0, "y": 0, "rotation": 0, "face_avant": "sud"}], "points_forts": [...], "compromis": [...]}]}` (avec 0°→"sud", 90°→"ouest", 180°→"nord", 270°→"est").',
  ].join('\n\n');
}

function _prmFormatValidationSummary(report) {
  const orderedIssues = _prmOrderIssues(report);
  const blockingCount = typeof report?.errorCount === 'number'
    ? report.errorCount
    : orderedIssues.filter((i) => i.severity === 'error').length;
  const warningCount = typeof report?.warningCount === 'number'
    ? report.warningCount
    : orderedIssues.filter((i) => i.severity !== 'error').length;
  const score = typeof report?.score === 'number' ? Math.round(report.score) : 0;
  const statusLabel = _prmFormatStatusLabel(report?.status);

  const summaryParts = [
    `Statut : ${statusLabel}`,
    `Score : ${score}/100 (${blockingCount} erreur(s) bloquante(s), ${warningCount} avertissement(s))`,
  ];

  const metrics = report?.metrics;
  if (metrics && typeof metrics === 'object') {
    if (typeof metrics.surface_libre_pct === 'number') {
      summaryParts.push(`Surface libre : ${Math.round(metrics.surface_libre_pct)} %`);
    }
    if (typeof metrics.plus_petit_goulot_cm === 'number') {
      summaryParts.push(`Plus petit goulot : ${Math.round(metrics.plus_petit_goulot_cm)} cm`);
    }
  }

  const lines = [summaryParts.join(' | ')];
  if (orderedIssues.length > 0) {
    lines.push(...orderedIssues.map((issue, idx) => _prmFormatIssueLine(issue, idx)));
  } else {
    lines.push('Aucun conflit géométrique détecté.');
  }
  return lines.join('\n');
}

export function buildRefinementPrompt(plan, variant, userInstruction, validationResult) {
  const rawPlan = _prmUnwrapPlan(plan);
  const piece = rawPlan.piece || {};
  const pieceW = _prmInt(piece.largeur, 0);
  const pieceH = _prmInt(piece.profondeur, 0);
  const variantName = _prmOptionalText(variant?.nom) || 'Variante active';
  const report = _prmResolveReport(rawPlan, variant, validationResult);
  const cleanPlacements = _prmCleanPlacements(variant);
  const instruction = _prmOptionalText(userInstruction)
    || 'Optimiser l’aménagement actuel (circulation, lumière naturelle et ergonomie) tout en respectant l’ensemble des contraintes géométriques.';

  return [
    `Affinage et évolution de la variante « ${variantName} » (pièce ${pieceW} × ${pieceH} cm).`,
    `## Consigne de l’utilisateur\n${instruction}`,
    `## Résumé de validation géométrique\n${_prmFormatValidationSummary(report)}`,
    `## Placements actuels (retouches manuelles incluses)\n${_prmFormatJsonFence({ placements: cleanPlacements })}`,
    'À partir de cet état actuel, applique la consigne ci-dessus tout en maintenant ou améliorant la validité géométrique. Réponds uniquement avec un bloc JSON valide au format strict `{"variantes": [{"nom": "...", "placements": [{"id": "...", "x": 0, "y": 0, "rotation": 0, "face_avant": "sud"}], "points_forts": [...], "compromis": [...]}]}` (avec 0° → "sud", 90° → "ouest", 180° → "nord", 270° → "est").',
  ].join('\n\n');
}
