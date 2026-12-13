/**
 * Parseur tolérant des réponses IA pour RoomSpec (v1).
 * Module ES pur sans dépendance externe.
 */

function _parStripBomAndTrim(text) {
  return text.replace(/\uFEFF/g, '').trim();
}

function _parExtractFromFences(text) {
  const closedRegex = /```([a-zA-Z0-9_-]*)[ \t]*(?:\r?\n)?([\s\S]*?)```/g;
  const jsonBlocks = [];
  const otherBlocks = [];
  let match;

  while ((match = closedRegex.exec(text)) !== null) {
    const lang = (match[1] || '').toLowerCase();
    const content = _parStripBomAndTrim(match[2] || '');
    if (lang === 'json' || lang === 'jsonc') {
      jsonBlocks.push(content);
    } else {
      otherBlocks.push(content);
    }
  }

  const pickBest = (blocks) => {
    if (blocks.length === 0) return null;
    const jsonLike = blocks.find((b) => b.startsWith('{') || b.startsWith('['));
    return jsonLike !== undefined ? jsonLike : blocks[0];
  };

  if (jsonBlocks.length > 0) {
    return { candidate: pickBest(jsonBlocks), fromFence: true, unclosedFence: false };
  }

  const otherJsonLike = otherBlocks.find((b) => b.startsWith('{') || b.startsWith('['));
  if (otherJsonLike !== undefined) {
    return { candidate: otherJsonLike, fromFence: true, unclosedFence: false };
  }
  if (otherBlocks.length > 0) {
    return { candidate: otherBlocks[0], fromFence: true, unclosedFence: false };
  }

  const unclosedMatch = /```(?:json|jsonc|[a-zA-Z0-9_-]*)?[ \t]*(?:\r?\n)?([\s\S]+)$/i.exec(text);
  if (unclosedMatch) {
    return {
      candidate: _parStripBomAndTrim(unclosedMatch[1] || ''),
      fromFence: true,
      unclosedFence: true
    };
  }

  return null;
}

function _parScanBalancedFrom(text, startIdx) {
  const stack = [];
  let inString = false;
  let escaped = false;
  let mismatch = null;

  for (let i = startIdx; i < text.length; i++) {
    const ch = text[i];

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      continue;
    }

    if (ch === '{') {
      stack.push('}');
    } else if (ch === '[') {
      stack.push(']');
    } else if (ch === '}' || ch === ']') {
      if (stack.length === 0) {
        mismatch = { expected: null, actual: ch, index: i };
        return { balanced: false, endIdx: i, stack, inString, mismatch };
      }
      const expected = stack.pop();
      if (expected !== ch) {
        mismatch = { expected, actual: ch, index: i };
        return { balanced: false, endIdx: i, stack, inString, mismatch };
      }
      if (stack.length === 0) {
        return { balanced: true, endIdx: i, stack, inString, mismatch: null };
      }
    }
  }

  return { balanced: false, endIdx: text.length - 1, stack, inString, mismatch };
}

function _parLooksLikeJsonArrayStart(text, idx) {
  const rest = text.slice(idx);
  return /^\[\s*[\{\[\]]/.test(rest);
}

function _parStripTrailingCommas(text) {
  let out = '';
  let inString = false;
  let escaped = false;
  let hadTrailingComma = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }

    if (ch === ',') {
      let j = i + 1;
      while (j < text.length && /\s/.test(text[j])) {
        j++;
      }
      if (j < text.length && (text[j] === '}' || text[j] === ']')) {
        hadTrailingComma = true;
        continue;
      }
    }

    out += ch;
  }

  return { cleanedText: out, hadTrailingComma };
}

function _parTryQuickParse(text) {
  try {
    JSON.parse(text);
    return true;
  } catch {
    const { cleanedText, hadTrailingComma } = _parStripTrailingCommas(text);
    if (!hadTrailingComma) return false;
    try {
      JSON.parse(cleanedText);
      return true;
    } catch {
      return false;
    }
  }
}

function _parDetectSyntaxHint(text) {
  let inString = false;
  let escaped = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === "'") {
      return 'JSON malformé : guillemets simples détectés. Le format JSON exige des guillemets doubles (").';
    }
    if (ch === '/' && (text[i + 1] === '/' || text[i + 1] === '*')) {
      return 'JSON malformé : les commentaires (// ou /* */) ne sont pas autorisés en JSON.';
    }
  }

  return null;
}

function _parExtractJsonCandidate(cleaned) {
  const fenced = _parExtractFromFences(cleaned);
  if (fenced) {
    return fenced;
  }

  const hasBrace = cleaned.indexOf('{') !== -1;
  let fallbackCandidate = null;
  let i = 0;

  while (i < cleaned.length) {
    const ch = cleaned[i];
    const isBrace = ch === '{';
    const isArrayRoot = ch === '[' && (_parLooksLikeJsonArrayStart(cleaned, i) || !hasBrace);

    if (!isBrace && !isArrayRoot) {
      i++;
      continue;
    }

    const scan = _parScanBalancedFrom(cleaned, i);
    if (scan.balanced) {
      const slice = cleaned.slice(i, scan.endIdx + 1);
      if (_parTryQuickParse(slice)) {
        return { candidate: slice, fromFence: false, unclosedFence: false };
      }
      if (fallbackCandidate === null) {
        fallbackCandidate = slice;
      }
      i = scan.endIdx + 1;
      continue;
    }

    if (scan.mismatch) {
      const slice = cleaned.slice(i, scan.endIdx + 1);
      if (fallbackCandidate === null) {
        fallbackCandidate = slice;
      }
      i = scan.endIdx + 1;
      continue;
    }

    // Reached EOF without closing: truncated JSON
    const truncatedSlice = cleaned.slice(i);
    const useTruncated =
      fallbackCandidate === null || /"variantes"|"placements"/.test(truncatedSlice);
    return {
      candidate: useTruncated ? truncatedSlice : fallbackCandidate,
      fromFence: false,
      unclosedFence: false
    };
  }

  if (fallbackCandidate !== null) {
    return { candidate: fallbackCandidate, fromFence: false, unclosedFence: false };
  }

  return { candidate: null, fromFence: false, unclosedFence: false };
}

function _parParseJsonWithDiagnostics(extracted) {
  const { candidate, fromFence, unclosedFence } = extracted;

  if (candidate === null) {
    return {
      ok: false,
      value: null,
      error: 'Aucun objet JSON détecté dans la réponse (accolade « { » ou crochet « [ » introuvable). Vérifiez que vous avez collé la réponse complète de l’IA.',
      warnings: []
    };
  }

  if (candidate === '') {
    return {
      ok: false,
      value: null,
      error: fromFence
        ? 'Le bloc Markdown JSON détecté est vide.'
        : 'La réponse collée est vide.',
      warnings: []
    };
  }

  try {
    return { ok: true, value: JSON.parse(candidate), error: null, warnings: [] };
  } catch (directError) {
    const { cleanedText, hadTrailingComma } = _parStripTrailingCommas(candidate);
    if (hadTrailingComma) {
      try {
        return {
          ok: true,
          value: JSON.parse(cleanedText),
          error: null,
          warnings: ['Virgule finale (trailing comma) détectée dans le JSON et ignorée par tolérance.']
        };
      } catch {
        // Fall through to detailed syntax diagnostics
      }
    }

    if (candidate[0] === '{' || candidate[0] === '[') {
      const scan = _parScanBalancedFrom(cleanedText, 0);
      if (scan.mismatch) {
        const expectedLabel = scan.mismatch.expected || 'fin de document';
        return {
          ok: false,
          value: null,
          error: `JSON malformé : délimiteur fermant « ${scan.mismatch.actual} » inattendu (attendu « ${expectedLabel} »).`,
          warnings: []
        };
      }
      if (scan.inString) {
        return {
          ok: false,
          value: null,
          error: 'JSON incomplet : chaîne de caractères non refermée. La réponse a probablement été tronquée par l’IA : demandez-lui la suite ou un JSON plus concis.',
          warnings: []
        };
      }
      if (scan.stack.length > 0 || unclosedFence) {
        return {
          ok: false,
          value: null,
          error: 'JSON incomplet : accolades ou crochets non refermés. La réponse a probablement été tronquée par l’IA : demandez-lui de continuer ou de fournir un JSON plus concis.',
          warnings: []
        };
      }
    }

    if (/unexpected end|end of json|end of data/i.test(directError.message)) {
      return {
        ok: false,
        value: null,
        error: 'JSON incomplet : fin inattendue. La réponse a probablement été tronquée par l’IA : demandez-lui la suite ou un JSON plus concis.',
        warnings: []
      };
    }

    const hint = _parDetectSyntaxHint(candidate);
    if (hint) {
      return { ok: false, value: null, error: hint, warnings: [] };
    }

    return {
      ok: false,
      value: null,
      error: `JSON malformé : syntaxe invalide (${directError.message}). Vérifiez les guillemets doubles, les virgules et les deux-points.`,
      warnings: []
    };
  }
}

function _parExtractRawVariants(rootValue, warnings) {
  if (Array.isArray(rootValue)) {
    if (rootValue.length === 0) {
      return {
        ok: false,
        rawVariants: [],
        error: 'Aucune variante trouvée : le tableau JSON est vide.'
      };
    }
    warnings.push(
      'Format toléré : tableau direct de variantes détecté au lieu d’un objet { "variantes": [...] }.'
    );
    return { ok: true, rawVariants: rootValue, error: null };
  }

  if (rootValue === null || typeof rootValue !== 'object') {
    return {
      ok: false,
      rawVariants: [],
      error: 'La racine JSON doit être un objet { "variantes": [...] }.'
    };
  }

  if (!Object.prototype.hasOwnProperty.call(rootValue, 'variantes')) {
    return {
      ok: false,
      rawVariants: [],
      error: 'Propriété « variantes » manquante dans l’objet JSON.'
    };
  }

  if (!Array.isArray(rootValue.variantes)) {
    return {
      ok: false,
      rawVariants: [],
      error: 'La propriété « variantes » doit être un tableau JSON.'
    };
  }

  if (rootValue.variantes.length === 0) {
    return {
      ok: false,
      rawVariants: [],
      error: 'Aucune variante trouvée : le tableau « variantes » est vide.'
    };
  }

  return { ok: true, rawVariants: rootValue.variantes, error: null };
}

function _parNormalizeStringList(value, fieldName, variantLabel, warnings) {
  if (value === undefined || value === null) {
    return [];
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed ? [trimmed] : [];
  }
  if (!Array.isArray(value)) {
    warnings.push(
      `${variantLabel} : champ « ${fieldName} » ignoré car ni chaîne ni tableau.`
    );
    return [];
  }
  const result = [];
  for (const item of value) {
    if (typeof item === 'string') {
      const trimmed = item.trim();
      if (trimmed) result.push(trimmed);
    } else if (typeof item === 'number' || typeof item === 'boolean') {
      result.push(String(item));
    }
  }
  return result;
}

function _parToFiniteInt(value) {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return { ok: false, value: null };
    return { ok: true, value: Math.round(value) || 0 };
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(trimmed)) {
      const parsed = Number(trimmed);
      if (Number.isFinite(parsed)) {
        return { ok: true, value: Math.round(parsed) || 0 };
      }
    }
  }
  return { ok: false, value: null };
}

function _parNormalizePlacement(rawPlacement, index, variantLabel, errors, warnings) {
  const pNum = index + 1;
  if (
    rawPlacement === null ||
    typeof rawPlacement !== 'object' ||
    Array.isArray(rawPlacement)
  ) {
    errors.push(`${variantLabel}, placement #${pNum} : format invalide (objet JSON attendu).`);
    return null;
  }

  let hasError = false;

  let id = '';
  if (typeof rawPlacement.id === 'string' && rawPlacement.id.trim() !== '') {
    id = rawPlacement.id.trim();
  } else {
    errors.push(`${variantLabel}, placement #${pNum} : champ « id » manquant ou vide.`);
    hasError = true;
  }

  const label = id ? `${variantLabel}, meuble « ${id} » (#${pNum})` : `${variantLabel}, placement #${pNum}`;

  const xRes = _parToFiniteInt(rawPlacement.x);
  if (!xRes.ok) {
    errors.push(`${label} : coordonnée « x » manquante ou non numérique.`);
    hasError = true;
  }

  const yRes = _parToFiniteInt(rawPlacement.y);
  if (!yRes.ok) {
    errors.push(`${label} : coordonnée « y » manquante ou non numérique.`);
    hasError = true;
  }

  const rotRes = _parToFiniteInt(rawPlacement.rotation);
  if (!rotRes.ok) {
    errors.push(`${label} : champ « rotation » manquant ou non numérique.`);
    hasError = true;
  }

  if (hasError) {
    return null;
  }

  const normalized = {
    id,
    x: xRes.value,
    y: yRes.value,
    rotation: rotRes.value
  };

  if (typeof rawPlacement.face_avant === 'string' && rawPlacement.face_avant.trim() !== '') {
    normalized.face_avant = rawPlacement.face_avant.trim().toLowerCase();
  } else if (rawPlacement.face_avant !== undefined && rawPlacement.face_avant !== null) {
    warnings.push(`${label} : champ « face_avant » invalide (chaîne attendue).`);
  }

  return normalized;
}

function _parValidateVariant(rawVariant, index, errors, warnings) {
  const num = index + 1;
  if (rawVariant === null || typeof rawVariant !== 'object' || Array.isArray(rawVariant)) {
    errors.push(`Variante ${num} : chaque variante doit être un objet JSON.`);
    return null;
  }

  let nom;
  if (typeof rawVariant.nom === 'string' && rawVariant.nom.trim() !== '') {
    nom = rawVariant.nom.trim();
  } else {
    nom = `Variante ${num}`;
    warnings.push(`Variante ${num} : nom manquant ou vide, renommée en « ${nom} ».`);
  }

  const variantLabel = `Variante « ${nom} »`;

  if (!Array.isArray(rawVariant.placements)) {
    errors.push(`${variantLabel} : le champ « placements » est manquant ou n’est pas un tableau.`);
    return null;
  }

  if (rawVariant.placements.length === 0) {
    errors.push(`${variantLabel} : le tableau « placements » est vide.`);
    return null;
  }

  const placements = [];
  for (let j = 0; j < rawVariant.placements.length; j++) {
    const normalizedPlacement = _parNormalizePlacement(
      rawVariant.placements[j],
      j,
      variantLabel,
      errors,
      warnings
    );
    if (normalizedPlacement !== null) {
      placements.push(normalizedPlacement);
    }
  }

  const pointsForts = _parNormalizeStringList(
    rawVariant.points_forts,
    'points_forts',
    variantLabel,
    warnings
  );
  const compromis = _parNormalizeStringList(
    rawVariant.compromis,
    'compromis',
    variantLabel,
    warnings
  );

  return {
    nom,
    placements,
    points_forts: pointsForts,
    compromis
  };
}

function _parCheckCatalogWarnings(variants, catalogMeubles, warnings) {
  if (!Array.isArray(catalogMeubles) || catalogMeubles.length === 0) {
    return;
  }

  const catalogIds = new Set();
  for (const meuble of catalogMeubles) {
    if (meuble && typeof meuble.id === 'string' && meuble.id.trim() !== '') {
      catalogIds.add(meuble.id.trim());
    }
  }
  if (catalogIds.size === 0) {
    return;
  }

  for (const variant of variants) {
    const variantLabel = `Variante « ${variant.nom} »`;
    const seenIds = new Set();

    for (const placement of variant.placements) {
      if (seenIds.has(placement.id)) {
        warnings.push(
          `${variantLabel} : meuble « ${placement.id} » présent plusieurs fois dans les placements.`
        );
      }
      seenIds.add(placement.id);

      if (!catalogIds.has(placement.id)) {
        warnings.push(
          `${variantLabel} : meuble inconnu « ${placement.id} » absent du catalogue.`
        );
      }
    }

    for (const catId of catalogIds) {
      if (!seenIds.has(catId)) {
        warnings.push(
          `${variantLabel} : meuble du catalogue « ${catId} » absent des placements.`
        );
      }
    }
  }
}

/**
 * Analyse et normalise une réponse JSON issue d'une IA conversationnelle.
 * @param {string} rawText
 * @param {Array<object>} [catalogMeubles]
 * @returns {{ ok: boolean, variants: Array<object>, errors: string[], warnings: string[] }}
 */
export function parseAiResponse(rawText, catalogMeubles = []) {
  if (typeof rawText !== 'string') {
    return {
      ok: false,
      variants: [],
      errors: ['La réponse collée est vide ou invalide. Collez le JSON renvoyé par l’IA.'],
      warnings: []
    };
  }

  const cleaned = _parStripBomAndTrim(rawText);
  if (!cleaned) {
    return {
      ok: false,
      variants: [],
      errors: ['La réponse collée est vide. Collez le JSON renvoyé par l’IA.'],
      warnings: []
    };
  }

  const extracted = _parExtractJsonCandidate(cleaned);
  const parsedResult = _parParseJsonWithDiagnostics(extracted);
  if (!parsedResult.ok) {
    return {
      ok: false,
      variants: [],
      errors: [parsedResult.error],
      warnings: []
    };
  }

  const warnings = [...parsedResult.warnings];
  const rootCheck = _parExtractRawVariants(parsedResult.value, warnings);
  if (!rootCheck.ok) {
    return {
      ok: false,
      variants: [],
      errors: [rootCheck.error],
      warnings
    };
  }

  const errors = [];
  const variants = [];
  for (let i = 0; i < rootCheck.rawVariants.length; i++) {
    const normalized = _parValidateVariant(rootCheck.rawVariants[i], i, errors, warnings);
    if (normalized !== null) {
      variants.push(normalized);
    }
  }

  const ok = errors.length === 0 && variants.length > 0;
  if (ok) {
    _parCheckCatalogWarnings(variants, catalogMeubles, warnings);
  }

  return {
    ok,
    variants: ok ? variants : [],
    errors,
    warnings
  };
}
