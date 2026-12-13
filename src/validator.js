import {
  CANONICAL_FACE_AVANT,
  getFurnitureBoxes,
  getFixedGeometry,
  getSemiFixedGeometry,
  intersectRects,
  intersectRectQuarterDisk,
  measureGap,
  computeUsableArea,
} from './geometry.js';

const _valValidRotations = Object.freeze([0, 90, 180, 270]);

const _valRuleMeta = Object.freeze({
  missing_furniture: { severity: 'error', penalty: 25, title: 'Meuble manquant' },
  duplicate_furniture: { severity: 'error', penalty: 25, title: 'Meuble dupliqué' },
  unknown_furniture: { severity: 'error', penalty: 20, title: 'Meuble inconnu' },
  invalid_rotation: { severity: 'error', penalty: 20, title: 'Rotation interdite' },
  face_avant_mismatch: { severity: 'error', penalty: 15, title: 'Face avant incohérente' },
  out_of_bounds: { severity: 'error', penalty: 25, title: 'Sortie de pièce' },
  solid_collision: { severity: 'error', penalty: 25, title: 'Collision solide' },
  forbidden_zone_collision: { severity: 'error', penalty: 25, title: 'Collision zone interdite' },
  fixed_body_collision: { severity: 'error', penalty: 25, title: 'Collision élément fixe' },
  door_swing_collision: { severity: 'error', penalty: 25, title: 'Collision débattement' },
  thermal_margin_collision: { severity: 'error', penalty: 20, title: 'Collision marge thermique' },
  front_margin_blocked: { severity: 'error', penalty: 18, title: 'Marge avant bloquée' },
  front_margin_overlap: { severity: 'warning', penalty: 5, title: 'Chevauchement marges avant' },
  front_margin_swing_overlap: { severity: 'warning', penalty: 6, title: 'Marge avant dans débattement' },
  window_obstruction: { severity: 'warning', penalty: 8, title: 'Obstruction fenêtre' },
  semi_fixed_blocked: { severity: 'warning', penalty: 8, title: 'Élément semi-fixe bloqué' },
  narrow_passage: { severity: 'warning', penalty: 6, title: 'Goulot étroit' },
});

function _valMakeIssue(code, message, extra = {}) {
  const meta = _valRuleMeta[code];
  return {
    code,
    severity: meta.severity,
    message,
    ...extra,
  };
}

function _valFindBestSwingHit(rect, swingDisks) {
  let best = null;
  for (const qd of swingDisks) {
    const hit = intersectRectQuarterDisk(rect, qd);
    if (!hit) continue;
    if (!best || hit.overlapCm > best.overlapCm) {
      const boxHit = intersectRects(rect, qd.box);
      best = {
        overlapCm: hit.overlapCm,
        rect: boxHit ? boxHit.rect : { ...qd.box },
        disk: { cx: qd.cx, cy: qd.cy, r: qd.r },
      };
    }
  }
  return best;
}

function _valCheckRoomBounds(rect, piece) {
  const W = piece.largeur;
  const H = piece.profondeur;
  const sides = [];
  let maxOverflow = 0;

  if (rect.x < 0) {
    sides.push('ouest');
    maxOverflow = Math.max(maxOverflow, -rect.x);
  }
  if (rect.y < 0) {
    sides.push('nord');
    maxOverflow = Math.max(maxOverflow, -rect.y);
  }
  if (rect.x + rect.w > W) {
    sides.push('est');
    maxOverflow = Math.max(maxOverflow, rect.x + rect.w - W);
  }
  if (rect.y + rect.h > H) {
    sides.push('sud');
    maxOverflow = Math.max(maxOverflow, rect.y + rect.h - H);
  }

  if (sides.length === 0) return null;
  return {
    sides,
    overlapCm: Math.max(1, Math.round(maxOverflow)),
    rect: { x: rect.x, y: rect.y, w: rect.w, h: rect.h },
  };
}

function _valLongestUnoccludedSpan(baseStart, baseEnd, occluders) {
  if (baseEnd - baseStart < 10) return null;
  const clipped = [];
  for (const [s, e] of occluders) {
    if (e > baseStart && s < baseEnd) {
      clipped.push([Math.max(baseStart, s), Math.min(baseEnd, e)]);
    }
  }
  clipped.sort((a, b) => a[0] - b[0]);

  let cursor = baseStart;
  let best = null;
  for (const [s, e] of clipped) {
    if (s > cursor && s - cursor >= 10) {
      if (!best || s - cursor > best[1] - best[0]) {
        best = [cursor, s];
      }
    }
    if (e > cursor) cursor = e;
  }
  if (baseEnd - cursor >= 10) {
    if (!best || baseEnd - cursor > best[1] - best[0]) {
      best = [cursor, baseEnd];
    }
  }
  return best;
}

function _valCollectWallPassages(solid, piece, staticObstacles) {
  const W = piece.largeur;
  const H = piece.profondeur;
  const results = [];

  if (solid.x >= 5 && solid.x < 70) {
    const occluders = [];
    for (const obs of staticObstacles) {
      if (obs.x < solid.x && obs.x + obs.w > 0) {
        occluders.push([obs.y, obs.y + obs.h]);
      }
    }
    const span = _valLongestUnoccludedSpan(Math.max(0, solid.y), Math.min(H, solid.y + solid.h), occluders);
    if (span) {
      const gap = measureGap(solid, { x: 0, y: span[0], w: 0, h: span[1] - span[0] });
      if (gap) results.push({ targetId: 'mur_ouest', gap });
    }
  }

  const rightDist = W - (solid.x + solid.w);
  if (rightDist >= 5 && rightDist < 70) {
    const occluders = [];
    for (const obs of staticObstacles) {
      if (obs.x < W && obs.x + obs.w > solid.x + solid.w) {
        occluders.push([obs.y, obs.y + obs.h]);
      }
    }
    const span = _valLongestUnoccludedSpan(Math.max(0, solid.y), Math.min(H, solid.y + solid.h), occluders);
    if (span) {
      const gap = measureGap(solid, { x: W, y: span[0], w: 0, h: span[1] - span[0] });
      if (gap) results.push({ targetId: 'mur_est', gap });
    }
  }

  if (solid.y >= 5 && solid.y < 70) {
    const occluders = [];
    for (const obs of staticObstacles) {
      if (obs.y < solid.y && obs.y + obs.h > 0) {
        occluders.push([obs.x, obs.x + obs.w]);
      }
    }
    const span = _valLongestUnoccludedSpan(Math.max(0, solid.x), Math.min(W, solid.x + solid.w), occluders);
    if (span) {
      const gap = measureGap(solid, { x: span[0], y: 0, w: span[1] - span[0], h: 0 });
      if (gap) results.push({ targetId: 'mur_nord', gap });
    }
  }

  const bottomDist = H - (solid.y + solid.h);
  if (bottomDist >= 5 && bottomDist < 70) {
    const occluders = [];
    for (const obs of staticObstacles) {
      if (obs.y < H && obs.y + obs.h > solid.y + solid.h) {
        occluders.push([obs.x, obs.x + obs.w]);
      }
    }
    const span = _valLongestUnoccludedSpan(Math.max(0, solid.x), Math.min(W, solid.x + solid.w), occluders);
    if (span) {
      const gap = measureGap(solid, { x: span[0], y: H, w: span[1] - span[0], h: 0 });
      if (gap) results.push({ targetId: 'mur_sud', gap });
    }
  }

  return results;
}

function _valFinalizeReport(errors, warnings, metrics) {
  const issues = [...errors, ...warnings];
  const scoreBreakdown = [];
  let penaltySum = 0;

  for (let i = 0; i < issues.length; i++) {
    const issue = issues[i];
    const meta = _valRuleMeta[issue.code];
    const penalty = meta ? meta.penalty : 0;
    penaltySum += penalty;
    const context = issue.furnitureId
      ? (issue.targetId ? `${issue.furnitureId} ↔ ${issue.targetId}` : issue.furnitureId)
      : '';
    const label = context ? `${meta.title} (${context})` : meta.title;
    scoreBreakdown.push({
      code: issue.code,
      label,
      delta: -penalty,
      issueIndex: i,
    });
  }

  const errorCount = errors.length;
  const warningCount = warnings.length;
  const rawScore = Math.max(0, Math.min(100, 100 - penaltySum));
  const score = errorCount > 0 ? Math.min(49, rawScore) : rawScore;
  const status = errorCount > 0
    ? 'invalide'
    : (warningCount > 0 ? 'avertissements' : 'valide');

  return {
    status,
    score,
    scoreBreakdown,
    errorCount,
    warningCount,
    issues,
    metrics,
  };
}

export function validateVariant(plan, variant) {
  const safePlan = plan || {};
  const piece = safePlan.piece || { largeur: 0, profondeur: 0 };
  const zonesList = Array.isArray(safePlan.zones_interdites) ? safePlan.zones_interdites : [];
  const fixesList = Array.isArray(safePlan.fixes) ? safePlan.fixes : [];
  const semiFixesList = Array.isArray(safePlan.semi_fixes) ? safePlan.semi_fixes : [];
  const catalogList = Array.isArray(safePlan.meubles) ? safePlan.meubles : [];
  const placements = Array.isArray(variant?.placements) ? variant.placements : [];

  const errors = [];
  const warnings = [];

  const catalogById = new Map();
  for (const meuble of catalogList) {
    if (meuble && meuble.id) {
      catalogById.set(meuble.id, meuble);
    }
  }

  const seenIds = new Set();
  const placed = [];

  for (let pIdx = 0; pIdx < placements.length; pIdx += 1) {
    const placement = placements[pIdx];
    if (
      !placement
      || typeof placement !== 'object'
      || Array.isArray(placement)
      || typeof placement.id !== 'string'
      || placement.id.trim() === ''
    ) {
      const rawId = placement && typeof placement === 'object' && !Array.isArray(placement) && placement.id != null
        ? String(placement.id).trim()
        : '';
      errors.push(
        _valMakeIssue(
          'unknown_furniture',
          rawId
            ? `Placement #${pIdx + 1} : identifiant de meuble invalide « ${rawId} ».`
            : `Placement #${pIdx + 1} invalide : identifiant « id » manquant ou vide.`,
          rawId ? { furnitureId: rawId } : {}
        )
      );
      continue;
    }
    const id = placement.id;

    if (seenIds.has(id)) {
      errors.push(
        _valMakeIssue(
          'duplicate_furniture',
          `Meuble « ${id} » présent plusieurs fois dans les placements.`,
          { furnitureId: id }
        )
      );
      continue;
    }
    seenIds.add(id);

    const meuble = catalogById.get(id);
    if (!meuble) {
      errors.push(
        _valMakeIssue(
          'unknown_furniture',
          `Meuble inconnu « ${id} » absent du catalogue.`,
          { furnitureId: id }
        )
      );
      continue;
    }

    const allowedRotations = Array.isArray(meuble.rotations) && meuble.rotations.length > 0
      ? meuble.rotations
      : _valValidRotations;
    const isCanonicalRotation = Object.prototype.hasOwnProperty.call(
      CANONICAL_FACE_AVANT,
      placement.rotation
    );
    const isAllowedRotation = isCanonicalRotation && allowedRotations.includes(placement.rotation);

    if (!isAllowedRotation) {
      errors.push(
        _valMakeIssue(
          'invalid_rotation',
          `Rotation ${placement.rotation}° non autorisée pour « ${id} » (autorisées : ${allowedRotations.join(', ')}°).`,
          { furnitureId: id }
        )
      );
    }

    if (isCanonicalRotation) {
      const expectedFaceAvant = CANONICAL_FACE_AVANT[placement.rotation];
      if (placement.face_avant !== expectedFaceAvant) {
        errors.push(
          _valMakeIssue(
            'face_avant_mismatch',
            `Incohérence face_avant pour « ${id} » : reçu « ${placement.face_avant ?? 'aucune'} », attendu « ${expectedFaceAvant} » pour rotation ${placement.rotation}°.`,
            { furnitureId: id }
          )
        );
      }
    }

    const hasValidCoords = typeof placement.x === 'number'
      && Number.isFinite(placement.x)
      && typeof placement.y === 'number'
      && Number.isFinite(placement.y);
    if (!hasValidCoords) {
      errors.push(
        _valMakeIssue(
          'out_of_bounds',
          `Coordonnées (x, y) invalides ou non finies pour « ${id} » (x=${placement.x}, y=${placement.y}).`,
          { furnitureId: id }
        )
      );
    }

    if (!isCanonicalRotation || !hasValidCoords) {
      continue;
    }

    const boxes = getFurnitureBoxes(meuble, placement);
    placed.push({ meuble, placement, ...boxes });
  }

  for (const [id] of catalogById) {
    if (!seenIds.has(id)) {
      errors.push(
        _valMakeIssue(
          'missing_furniture',
          `Meuble du catalogue « ${id} » manquant dans les placements.`,
          { furnitureId: id }
        )
      );
    }
  }

  const zones = zonesList.map((z) => ({
    zone: z,
    rect: { x: z.x, y: z.y, w: z.largeur, h: z.profondeur },
  }));
  const fixedItems = fixesList.map((fix) => ({
    fix,
    geom: getFixedGeometry(piece, fix),
  }));
  const semiFixedItems = semiFixesList
    .filter((sf) => sf && !sf.deplacable && sf.type !== 'plafonnier')
    .map((sf) => ({
      sf,
      geom: getSemiFixedGeometry(piece, sf),
    }))
    .filter(({ geom }) => !geom.isCeiling);

  const staticObstacles = [];
  for (const { rect } of zones) {
    staticObstacles.push(rect);
  }
  for (const { geom } of fixedItems) {
    if (geom.bodyRect) {
      staticObstacles.push(geom.bodyRect);
    }
  }

  let minGapCm = null;
  const recordPassage = (furnitureId, targetId, targetLabel, gap) => {
    minGapCm = minGapCm === null ? gap.distanceCm : Math.min(minGapCm, gap.distanceCm);
    warnings.push(
      _valMakeIssue(
        'narrow_passage',
        `Goulot étroit de ${gap.distanceCm} cm entre « ${furnitureId} » et ${targetLabel} (< 70 cm).`,
        {
          furnitureId,
          targetId,
          distanceCm: gap.distanceCm,
          segment: gap.segment,
        }
      )
    );
  };

  for (const item of placed) {
    const { meuble, solid, frontMargin } = item;
    const id = meuble.id;
    const hauteur = typeof meuble.hauteur === 'number' && Number.isFinite(meuble.hauteur)
      ? meuble.hauteur
      : 75;

    const boundsErr = _valCheckRoomBounds(solid, piece);
    if (boundsErr) {
      errors.push(
        _valMakeIssue(
          'out_of_bounds',
          `« ${id} » dépasse de ${boundsErr.overlapCm} cm hors de la pièce (côté ${boundsErr.sides.join(', ')}).`,
          { furnitureId: id, overlapCm: boundsErr.overlapCm, rect: boundsErr.rect }
        )
      );
    }

    if (frontMargin) {
      const fmBounds = _valCheckRoomBounds(frontMargin, piece);
      if (fmBounds) {
        errors.push(
          _valMakeIssue(
            'front_margin_blocked',
            `La marge avant de « ${id} » sort de la pièce de ${fmBounds.overlapCm} cm (côté ${fmBounds.sides.join(', ')}).`,
            { furnitureId: id, targetId: 'piece', overlapCm: fmBounds.overlapCm, rect: fmBounds.rect }
          )
        );
      }
    }

    for (const { zone, rect } of zones) {
      const hit = intersectRects(solid, rect);
      if (hit) {
        errors.push(
          _valMakeIssue(
            'forbidden_zone_collision',
            `« ${id} » empiète de ${hit.overlapCm} cm sur la zone interdite « ${zone.id} ».`,
            { furnitureId: id, targetId: zone.id, overlapCm: hit.overlapCm, rect: hit.rect }
          )
        );
      }

      if (frontMargin) {
        const fmHit = intersectRects(frontMargin, rect);
        if (fmHit) {
          errors.push(
            _valMakeIssue(
              'front_margin_blocked',
              `La marge avant de « ${id} » est bloquée de ${fmHit.overlapCm} cm par la zone interdite « ${zone.id} ».`,
              { furnitureId: id, targetId: zone.id, overlapCm: fmHit.overlapCm, rect: fmHit.rect }
            )
          );
        }
      }

      if (!meuble.au_sol) {
        const gap = measureGap(solid, rect);
        if (gap) {
          recordPassage(id, zone.id, `« ${zone.id} »`, gap);
        }
      }
    }

    for (const { fix, geom } of fixedItems) {
      if (geom.bodyRect) {
        const hit = intersectRects(solid, geom.bodyRect);
        if (hit) {
          errors.push(
            _valMakeIssue(
              'fixed_body_collision',
              `« ${id} » empiète de ${hit.overlapCm} cm sur l’élément fixe « ${fix.id} ».`,
              { furnitureId: id, targetId: fix.id, overlapCm: hit.overlapCm, rect: hit.rect }
            )
          );
        }

        if (frontMargin) {
          const fmHit = intersectRects(frontMargin, geom.bodyRect);
          if (fmHit) {
            errors.push(
              _valMakeIssue(
                'front_margin_blocked',
                `La marge avant de « ${id} » est bloquée de ${fmHit.overlapCm} cm par l’élément fixe « ${fix.id} ».`,
                { furnitureId: id, targetId: fix.id, overlapCm: fmHit.overlapCm, rect: fmHit.rect }
              )
            );
          }
        }

        if (!meuble.au_sol) {
          const gap = measureGap(solid, geom.bodyRect);
          if (gap) {
            recordPassage(id, fix.id, `« ${fix.id} »`, gap);
          }
        }
      }

      if (fix.type === 'radiateur' && geom.thermalRect) {
        const hit = intersectRects(solid, geom.thermalRect);
        if (hit) {
          errors.push(
            _valMakeIssue(
              'thermal_margin_collision',
              `« ${id} » empiète de ${hit.overlapCm} cm sur la marge thermique de « ${fix.id} ».`,
              { furnitureId: id, targetId: fix.id, overlapCm: hit.overlapCm, rect: hit.rect }
            )
          );
        }
      }

      const allege = typeof fix.allege === 'number' && Number.isFinite(fix.allege)
        ? fix.allege
        : 0;
      const blocksSwing = fix.type === 'porte' || (fix.type === 'fenetre' && hauteur > allege);

      let hitSwing = false;
      if (blocksSwing && geom.swingDisks.length > 0) {
        const swingHit = _valFindBestSwingHit(solid, geom.swingDisks);
        if (swingHit) {
          hitSwing = true;
          errors.push(
            _valMakeIssue(
              'door_swing_collision',
              `« ${id} » empiète de ${swingHit.overlapCm} cm sur le débattement intérieur de « ${fix.id} ».`,
              {
                furnitureId: id,
                targetId: fix.id,
                overlapCm: swingHit.overlapCm,
                rect: swingHit.rect,
                disk: swingHit.disk,
              }
            )
          );
        }

        if (frontMargin) {
          const fmSwingHit = _valFindBestSwingHit(frontMargin, geom.swingDisks);
          if (fmSwingHit) {
            warnings.push(
              _valMakeIssue(
                'front_margin_swing_overlap',
                `La marge avant de « ${id} » chevauche de ${fmSwingHit.overlapCm} cm le débattement intérieur de « ${fix.id} ».`,
                {
                  furnitureId: id,
                  targetId: fix.id,
                  overlapCm: fmSwingHit.overlapCm,
                  rect: fmSwingHit.rect,
                  disk: fmSwingHit.disk,
                }
              )
            );
          }
        }
      }

      if (!hitSwing && fix.type === 'fenetre' && hauteur > allege && geom.windowLightRect) {
        const lightHit = intersectRects(solid, geom.windowLightRect);
        if (lightHit) {
          warnings.push(
            _valMakeIssue(
              'window_obstruction',
              `« ${id} » (hauteur ${hauteur} cm > allège ${allege} cm) obstrue la lumière devant la fenêtre « ${fix.id} » (${lightHit.overlapCm} cm).`,
              {
                furnitureId: id,
                targetId: fix.id,
                overlapCm: lightHit.overlapCm,
                rect: lightHit.rect,
              }
            )
          );
        }
      }
    }

    if (!meuble.au_sol) {
      const wallOccluders = [...staticObstacles];
      for (const other of placed) {
        if (other !== item && !other.meuble.au_sol) {
          wallOccluders.push(other.solid);
        }
      }
      const wallPassages = _valCollectWallPassages(solid, piece, wallOccluders);
      for (const { targetId, gap } of wallPassages) {
        recordPassage(id, targetId, targetId, gap);
      }
    }

    for (const { sf, geom } of semiFixedItems) {
      if (geom.ancrage === 'mur' && geom.accessRect) {
        const hit = intersectRects(solid, geom.accessRect);
        if (hit) {
          warnings.push(
            _valMakeIssue(
              'semi_fixed_blocked',
              `« ${id} » bloque l’accès à l’élément semi-fixe non déplaçable « ${sf.id} ».`,
              {
                furnitureId: id,
                targetId: sf.id,
                overlapCm: hit.overlapCm,
                rect: hit.rect,
              }
            )
          );
        }
      } else if (
        geom.ancrage === 'coordonnees' &&
        geom.x > solid.x &&
        geom.x < solid.x + solid.w &&
        geom.y > solid.y &&
        geom.y < solid.y + solid.h
      ) {
        warnings.push(
          _valMakeIssue(
            'semi_fixed_blocked',
            `« ${id} » recouvre l’élément semi-fixe non déplaçable « ${sf.id} ».`,
            {
              furnitureId: id,
              targetId: sf.id,
              rect: {
                x: Math.max(solid.x, geom.x - 5),
                y: Math.max(solid.y, geom.y - 5),
                w: Math.min(10, solid.x + solid.w - Math.max(solid.x, geom.x - 5)),
                h: Math.min(10, solid.y + solid.h - Math.max(solid.y, geom.y - 5)),
              },
            }
          )
        );
      }
    }
  }

  for (let i = 0; i < placed.length; i++) {
    for (let j = i + 1; j < placed.length; j++) {
      const a = placed[i];
      const b = placed[j];
      if (!a.meuble.au_sol && !b.meuble.au_sol) {
        const hit = intersectRects(a.solid, b.solid);
        if (hit) {
          errors.push(
            _valMakeIssue(
              'solid_collision',
              `« ${a.meuble.id} » et « ${b.meuble.id} » se chevauchent de ${hit.overlapCm} cm.`,
              {
                furnitureId: a.meuble.id,
                targetId: b.meuble.id,
                overlapCm: hit.overlapCm,
                rect: hit.rect,
              }
            )
          );
        }

        const gap = measureGap(a.solid, b.solid);
        if (gap) {
          recordPassage(a.meuble.id, b.meuble.id, `« ${b.meuble.id} »`, gap);
        }
      }

      if (a.frontMargin && !b.meuble.au_sol) {
        const fmHit = intersectRects(a.frontMargin, b.solid);
        if (fmHit) {
          errors.push(
            _valMakeIssue(
              'front_margin_blocked',
              `La marge avant de « ${a.meuble.id} » est bloquée de ${fmHit.overlapCm} cm par « ${b.meuble.id} ».`,
              {
                furnitureId: a.meuble.id,
                targetId: b.meuble.id,
                overlapCm: fmHit.overlapCm,
                rect: fmHit.rect,
              }
            )
          );
        }
      }

      if (b.frontMargin && !a.meuble.au_sol) {
        const fmHit = intersectRects(b.frontMargin, a.solid);
        if (fmHit) {
          errors.push(
            _valMakeIssue(
              'front_margin_blocked',
              `La marge avant de « ${b.meuble.id} » est bloquée de ${fmHit.overlapCm} cm par « ${a.meuble.id} ».`,
              {
                furnitureId: b.meuble.id,
                targetId: a.meuble.id,
                overlapCm: fmHit.overlapCm,
                rect: fmHit.rect,
              }
            )
          );
        }
      }

      if (a.frontMargin && b.frontMargin) {
        const overlapHit = intersectRects(a.frontMargin, b.frontMargin);
        if (overlapHit) {
          warnings.push(
            _valMakeIssue(
              'front_margin_overlap',
              `Les marges avant de « ${a.meuble.id} » et « ${b.meuble.id} » se chevauchent de ${overlapHit.overlapCm} cm.`,
              {
                furnitureId: a.meuble.id,
                targetId: b.meuble.id,
                overlapCm: overlapHit.overlapCm,
                rect: overlapHit.rect,
              }
            )
          );
        }
      }
    }
  }

  const surface_utile_cm2 = computeUsableArea({
    piece,
    zones_interdites: zonesList,
    fixes: fixesList,
  });

  let rawFurnitureArea = 0;
  for (const item of placed) {
    if (!item.meuble.au_sol) {
      rawFurnitureArea += item.solid.w * item.solid.h;
    }
  }
  const surface_meubles_cm2 = Math.min(surface_utile_cm2, Math.round(rawFurnitureArea));
  const surface_libre_pct = surface_utile_cm2 > 0
    ? Math.round(Math.max(0, 1 - surface_meubles_cm2 / surface_utile_cm2) * 100)
    : 0;

  return _valFinalizeReport(errors, warnings, {
    surface_utile_cm2,
    surface_meubles_cm2,
    surface_libre_pct,
    plus_petit_goulot_cm: minGapCm,
  });
}
