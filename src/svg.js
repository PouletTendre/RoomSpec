import {
  CANONICAL_FACE_AVANT,
  getFixedGeometry,
  getFurnitureBoxes,
  getSemiFixedGeometry,
} from './geometry.js';

let _svgIdCounter = 0;

const _svgPalette = {
  paperBg: '#FAFAF8',
  floorBg: '#FFFFFF',
  wall: '#1E293B',
  cotation: '#475569',
  gridMinor: '#ECECE7',
  gridMajor: '#CBD5E1',
  forbiddenFill: '#CBD5E1',
  forbiddenStroke: '#64748B',
  opening: '#2563EB',
  openingFill: 'rgba(37,99,235,0.08)',
  radiator: '#EA580C',
  radiatorFill: 'rgba(234,88,12,0.18)',
  columnFill: '#475569',
  semiFixed: '#7C3AED',
  semiFixedSoft: '#F5F3FF',
  furnitureFill: '#F1EDE4',
  furnitureStroke: '#334155',
  furnitureFront: '#0F766E',
  rugFill: '#F8FAFC',
  rugStroke: '#64748B',
  frontMargin: '#0D9488',
  frontMarginFill: 'rgba(13,148,136,0.10)',
  error: '#DC2626',
  errorFill: 'rgba(220,38,38,0.18)',
  warning: '#D97706',
  warningFill: 'rgba(217,119,6,0.16)',
  selected: '#0284C7',
};

const _svgMonoFont = 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
const _svgSansFont = 'system-ui, -apple-system, Segoe UI, Roboto, sans-serif';

function _svgNextPrefix(customPrefix) {
  if (typeof customPrefix === 'string' && customPrefix.length > 0) {
    return customPrefix;
  }
  _svgIdCounter += 1;
  return `rs${_svgIdCounter}`;
}

function _svgEscapeXml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function _svgResolveLayers(opts = {}) {
  const raw = opts.layers || {};
  const gaugeRequested = (opts.gauge && opts.gauge.enabled === true) || Boolean(opts.ruler);
  return {
    grid: raw.grid !== false,
    dimensions: raw.dimensions !== false,
    clearances: raw.clearances !== false,
    frontMargins: raw.frontMargins !== false,
    semiFixed: raw.semiFixed !== false,
    conflicts: raw.conflicts !== false,
    gauge: raw.gauge !== undefined ? Boolean(raw.gauge) : Boolean(gaugeRequested),
  };
}

function _svgRenderGrid(W, H) {
  const minor = [];
  const major = [];

  for (let x = 10; x < W; x += 10) {
    const line = `<line x1="${x}" y1="0" x2="${x}" y2="${H}" />`;
    if (x % 50 === 0) major.push(line);
    else minor.push(line);
  }
  for (let y = 10; y < H; y += 10) {
    const line = `<line x1="0" y1="${y}" x2="${W}" y2="${y}" />`;
    if (y % 50 === 0) major.push(line);
    else minor.push(line);
  }

  return [
    '<g data-layer="grid" pointer-events="none">',
    `<g stroke="${_svgPalette.gridMinor}" stroke-width="0.4">${minor.join('')}</g>`,
    `<g stroke="${_svgPalette.gridMajor}" stroke-width="0.75">${major.join('')}</g>`,
    '</g>',
  ].join('');
}

function _svgRenderDimensionLine(x1, y1, x2, y2, label, textOffset = -5, verticalText = false) {
  const mx = (x1 + x2) / 2;
  const my = (y1 + y2) / 2;
  const isHoriz = Math.abs(y1 - y2) < 0.001;
  const tick = 3;

  const ticks = isHoriz
    ? `<line x1="${x1}" y1="${y1 - tick}" x2="${x1}" y2="${y1 + tick}" /><line x1="${x2}" y1="${y2 - tick}" x2="${x2}" y2="${y2 + tick}" />`
    : `<line x1="${x1 - tick}" y1="${y1}" x2="${x1 + tick}" y2="${y1}" /><line x1="${x2 - tick}" y1="${y2}" x2="${x2 + tick}" y2="${y2}" />`;

  let textEl;
  if (isHoriz) {
    textEl = `<text x="${mx}" y="${my + textOffset}" text-anchor="middle" dominant-baseline="central" font-family="${_svgMonoFont}" font-size="10" fill="${_svgPalette.cotation}">${_svgEscapeXml(label)}</text>`;
  } else if (verticalText) {
    textEl = `<text x="${mx + textOffset}" y="${my}" text-anchor="middle" dominant-baseline="central" transform="rotate(-90 ${mx + textOffset} ${my})" font-family="${_svgMonoFont}" font-size="10" fill="${_svgPalette.cotation}">${_svgEscapeXml(label)}</text>`;
  } else {
    textEl = `<text x="${mx + textOffset}" y="${my}" text-anchor="middle" dominant-baseline="central" font-family="${_svgMonoFont}" font-size="10" fill="${_svgPalette.cotation}">${_svgEscapeXml(label)}</text>`;
  }

  return `<g stroke="${_svgPalette.cotation}" stroke-width="0.8" fill="none"><line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" />${ticks}</g>${textEl}`;
}

function _svgRenderDimensions(plan) {
  const W = plan.piece.largeur;
  const H = plan.piece.profondeur;
  const parts = ['<g data-layer="dimensions" pointer-events="none">'];

  // Opening / wall element cotations packed into non-overlapping tiers
  const tiersByWall = { nord: [], sud: [], ouest: [], est: [] };
  const fixes = [...(plan.fixes || [])].sort((a, b) => {
    const rank = (t) => (t === 'porte' || t === 'fenetre' ? 0 : 1);
    return rank(a.type) - rank(b.type);
  });

  const fixDims = [];
  for (const fix of fixes) {
    const o = fix.offset;
    const L = fix.largeur;
    if (!(L > 0)) continue;
    const mur = fix.mur;
    const wallTiers = tiersByWall[mur];
    if (!wallTiers) continue;

    let tierIdx = 0;
    while (
      wallTiers[tierIdx]
      && wallTiers[tierIdx].some(([s, e]) => Math.min(e, o + L) > Math.max(s, o))
    ) {
      tierIdx += 1;
    }
    if (!wallTiers[tierIdx]) wallTiers[tierIdx] = [];
    wallTiers[tierIdx].push([o, o + L]);
    const tierOffset = 14 + tierIdx * 12;

    if (mur === 'nord') {
      const y = -tierOffset;
      fixDims.push(
        `<g stroke="${_svgPalette.cotation}" stroke-width="0.4" opacity="0.55"><line x1="${o}" y1="0" x2="${o}" y2="${y - 2}" /><line x1="${o + L}" y1="0" x2="${o + L}" y2="${y - 2}" /></g>`,
        _svgRenderDimensionLine(o, y, o + L, y, `${L}`, -6)
      );
    } else if (mur === 'sud') {
      const y = H + tierOffset;
      fixDims.push(
        `<g stroke="${_svgPalette.cotation}" stroke-width="0.4" opacity="0.55"><line x1="${o}" y1="${H}" x2="${o}" y2="${y + 2}" /><line x1="${o + L}" y1="${H}" x2="${o + L}" y2="${y + 2}" /></g>`,
        _svgRenderDimensionLine(o, y, o + L, y, `${L}`, 7)
      );
    } else if (mur === 'ouest') {
      const x = -tierOffset;
      fixDims.push(
        `<g stroke="${_svgPalette.cotation}" stroke-width="0.4" opacity="0.55"><line x1="0" y1="${o}" x2="${x - 2}" y2="${o}" /><line x1="0" y1="${o + L}" x2="${x - 2}" y2="${o + L}" /></g>`,
        _svgRenderDimensionLine(x, o, x, o + L, `${L}`, -7, true)
      );
    } else if (mur === 'est') {
      const x = W + tierOffset;
      fixDims.push(
        `<g stroke="${_svgPalette.cotation}" stroke-width="0.4" opacity="0.55"><line x1="${W}" y1="${o}" x2="${x + 2}" y2="${o}" /><line x1="${W}" y1="${o + L}" x2="${x + 2}" y2="${o + L}" /></g>`,
        _svgRenderDimensionLine(x, o, x, o + L, `${L}`, 8, true)
      );
    }
  }

  const topY = -(14 + Math.max(2, tiersByWall.nord.length) * 12);
  parts.push(
    `<g stroke="${_svgPalette.cotation}" stroke-width="0.5" stroke-dasharray="2 2" opacity="0.7">`,
    `<line x1="0" y1="0" x2="0" y2="${topY - 3}" />`,
    `<line x1="${W}" y1="0" x2="${W}" y2="${topY - 3}" />`,
    '</g>',
    _svgRenderDimensionLine(0, topY, W, topY, `${W} cm`, -7)
  );

  const leftX = -(14 + Math.max(2, tiersByWall.ouest.length) * 12);
  parts.push(
    `<g stroke="${_svgPalette.cotation}" stroke-width="0.5" stroke-dasharray="2 2" opacity="0.7">`,
    `<line x1="0" y1="0" x2="${leftX - 3}" y2="0" />`,
    `<line x1="0" y1="${H}" x2="${leftX - 3}" y2="${H}" />`,
    '</g>',
    _svgRenderDimensionLine(leftX, 0, leftX, H, `${H} cm`, -8, true)
  );

  parts.push(...fixDims, '</g>');
  return parts.join('');
}

function _svgRenderDefs(prefix) {
  return [
    '<defs>',
    `<pattern id="${prefix}-hatch-forbidden" patternUnits="userSpaceOnUse" width="10" height="10" patternTransform="rotate(45)">`,
    `<rect width="10" height="10" fill="${_svgPalette.forbiddenFill}" fill-opacity="0.45" />`,
    `<line x1="0" y1="0" x2="0" y2="10" stroke="${_svgPalette.forbiddenStroke}" stroke-width="1.5" />`,
    '</pattern>',
    `<pattern id="${prefix}-hatch-thermal" patternUnits="userSpaceOnUse" width="8" height="8" patternTransform="rotate(-45)">`,
    `<rect width="8" height="8" fill="${_svgPalette.radiator}" fill-opacity="0.08" />`,
    `<line x1="0" y1="0" x2="0" y2="8" stroke="${_svgPalette.radiator}" stroke-width="1.1" stroke-opacity="0.55" />`,
    '</pattern>',
    '</defs>',
  ].join('');
}

function _svgIsSelected(selected, kind, id) {
  return Boolean(selected && selected.kind === kind && selected.id === id);
}

function _svgRenderForbiddenZones(plan, opts, prefix) {
  const zones = plan.zones_interdites || [];
  if (zones.length === 0) return '';
  const selected = opts.selected || null;

  return zones
    .map((z) => {
      const id = String(z.id ?? '');
      const label = z.nom || id || 'Zone interdite';
      const isSel = _svgIsSelected(selected, 'zone_interdite', id);
      const x = z.x;
      const y = z.y;
      const w = z.largeur;
      const h = z.profondeur;
      const cx = x + w / 2;
      const cy = y + h / 2;
      const handleSize = 10;
      const hx = x + w - handleSize / 2;
      const hy = y + h - handleSize / 2;
      const stroke = isSel ? _svgPalette.selected : _svgPalette.forbiddenStroke;
      const strokeW = isSel ? 2.2 : 1.5;

      const parts = [
        `<g data-entity-kind="zone_interdite" data-entity-id="${_svgEscapeXml(id)}"${isSel ? ' data-selected="true"' : ''} style="cursor:move">`,
        `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="url(#${prefix}-hatch-forbidden)" stroke="${stroke}" stroke-width="${strokeW}" />`,
      ];

      if (w >= 28 && h >= 22) {
        const fontSize = Math.max(7, Math.min(11, Math.floor(Math.min(w / 8, h / 4))));
        const showDims = w >= 45 && h >= 32;
        const labelY = showDims ? cy - fontSize * 0.6 : cy;
        parts.push(
          `<text x="${cx}" y="${labelY}" text-anchor="middle" dominant-baseline="central" font-family="${_svgSansFont}" font-size="${fontSize}" font-weight="600" fill="${_svgPalette.wall}" pointer-events="none">${_svgEscapeXml(label)}</text>`
        );
        if (showDims) {
          parts.push(
            `<text x="${cx}" y="${cy + fontSize * 0.75}" text-anchor="middle" dominant-baseline="central" font-family="${_svgMonoFont}" font-size="${Math.max(7, fontSize - 1.5)}" fill="${_svgPalette.cotation}" pointer-events="none">${w}×${h} cm</text>`
          );
        }
      }

      parts.push(
        `<rect data-entity-kind="zone_interdite_resize" data-entity-id="${_svgEscapeXml(id)}" x="${hx}" y="${hy}" width="${handleSize}" height="${handleSize}" rx="1.5" fill="${isSel ? _svgPalette.selected : '#FFFFFF'}" stroke="${stroke}" stroke-width="1.4" style="cursor:nwse-resize" />`,
        '</g>'
      );

      return parts.join('');
    })
    .join('');
}

function _svgSwingLeafPoints(mur, qd) {
  const { cx, cy, r, box } = qd;
  let wx;
  let wy;
  let ix;
  let iy;
  if (mur === 'nord' || mur === 'sud') {
    wx = cx === box.x ? box.x + r : box.x;
    wy = cy;
    ix = cx;
    iy = cy === box.y ? box.y + r : box.y;
  } else {
    wx = cx;
    wy = cy === box.y ? box.y + r : box.y;
    ix = cx === box.x ? box.x + r : box.x;
    iy = cy;
  }
  const cross = (wx - cx) * (iy - cy) - (wy - cy) * (ix - cx);
  const sweepFlag = cross >= 0 ? 1 : 0;
  return { wx, wy, ix, iy, sweepFlag };
}

function _svgRenderFixes(plan, opts, layers, prefix) {
  const fixes = plan.fixes || [];
  if (fixes.length === 0) return '';
  const selected = opts.selected || null;

  return fixes
    .map((fix) => {
      const id = String(fix.id ?? '');
      const isSel = _svgIsSelected(selected, 'fixe', id);
      const geom = getFixedGeometry(plan.piece, fix);
      const { x1, y1, x2, y2 } = geom.wallSegment;
      const parts = [
        `<g data-entity-kind="fixe" data-entity-id="${_svgEscapeXml(id)}" data-fixe-type="${_svgEscapeXml(fix.type)}"${isSel ? ' data-selected="true"' : ''} style="cursor:grab">`,
      ];

      if (fix.type === 'porte' || fix.type === 'fenetre') {
        const strokeCol = isSel ? _svgPalette.selected : _svgPalette.opening;

        // Clearances (door/window interior swing quarter-disks)
        if (layers.clearances && geom.swingDisks.length > 0) {
          parts.push('<g data-layer="clearances">');
          for (const qd of geom.swingDisks) {
            const { wx, wy, ix, iy, sweepFlag } = _svgSwingLeafPoints(fix.mur, qd);
            const pathD = `M ${qd.cx} ${qd.cy} L ${wx} ${wy} A ${qd.r} ${qd.r} 0 0 ${sweepFlag} ${ix} ${iy} Z`;
            parts.push(
              `<path d="${pathD}" fill="${_svgPalette.openingFill}" stroke="${strokeCol}" stroke-width="1" stroke-dasharray="3 2" />`,
              `<line x1="${qd.cx}" y1="${qd.cy}" x2="${ix}" y2="${iy}" stroke="${strokeCol}" stroke-width="2" stroke-linecap="round" />`
            );
          }
          parts.push('</g>');
        }

        // Wall opening cutout + architectural frame
        parts.push(
          `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${_svgPalette.floorBg}" stroke-width="5" />`
        );

        if (fix.type === 'fenetre') {
          const isHoriz = fix.mur === 'nord' || fix.mur === 'sud';
          const dx = isHoriz ? 0 : 1.5;
          const dy = isHoriz ? 1.5 : 0;
          parts.push(
            `<line x1="${x1 - dx}" y1="${y1 - dy}" x2="${x2 - dx}" y2="${y2 - dy}" stroke="${strokeCol}" stroke-width="1.6" />`,
            `<line x1="${x1 + dx}" y1="${y1 + dy}" x2="${x2 + dx}" y2="${y2 + dy}" stroke="${strokeCol}" stroke-width="1.6" />`
          );
        } else {
          parts.push(
            `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${strokeCol}" stroke-width="2" stroke-dasharray="2 2" />`
          );
        }

        // Sliding / external indicator when gonds === 'aucun'
        if (fix.gonds === 'aucun') {
          const mx = (x1 + x2) / 2;
          const my = (y1 + y2) / 2;
          const isHoriz = fix.mur === 'nord' || fix.mur === 'sud';
          const halfSpan = Math.min(18, fix.largeur * 0.25);
          if (isHoriz) {
            const sy = fix.mur === 'nord' ? 5 : plan.piece.profondeur - 5;
            parts.push(
              `<line x1="${mx - halfSpan}" y1="${sy}" x2="${mx + halfSpan}" y2="${sy}" stroke="${strokeCol}" stroke-width="1.4" />`
            );
          } else {
            const sx = fix.mur === 'ouest' ? 5 : plan.piece.largeur - 5;
            parts.push(
              `<line x1="${sx}" y1="${my - halfSpan}" x2="${sx}" y2="${my + halfSpan}" stroke="${strokeCol}" stroke-width="1.4" />`
            );
          }
        }

        // Subtle label near opening
        const mx = (x1 + x2) / 2;
        const my = (y1 + y2) / 2;
        const inset = 10;
        const lx = fix.mur === 'ouest' ? inset : fix.mur === 'est' ? plan.piece.largeur - inset : mx;
        const ly = fix.mur === 'nord' ? inset : fix.mur === 'sud' ? plan.piece.profondeur - inset : my;
        const anchor = fix.mur === 'ouest' ? 'start' : fix.mur === 'est' ? 'end' : 'middle';
        const tag = fix.type === 'fenetre' && Number.isFinite(fix.allege) && fix.allege > 0
          ? `${fix.nom || 'Fenêtre'} (allège ${fix.allege})`
          : (fix.nom || (fix.type === 'porte' ? 'Porte' : 'Fenêtre'));
        parts.push(
          `<text x="${lx}" y="${ly}" text-anchor="${anchor}" dominant-baseline="central" font-family="${_svgSansFont}" font-size="8" font-weight="600" fill="${strokeCol}" pointer-events="none">${_svgEscapeXml(tag)}</text>`
        );
      } else if (fix.type === 'radiateur') {
        const strokeCol = isSel ? _svgPalette.selected : _svgPalette.radiator;
        if (layers.clearances && geom.thermalRect) {
          const tr = geom.thermalRect;
          parts.push(
            '<g data-layer="clearances">',
            `<rect x="${tr.x}" y="${tr.y}" width="${tr.w}" height="${tr.h}" fill="url(#${prefix}-hatch-thermal)" stroke="${strokeCol}" stroke-width="1" stroke-dasharray="3 2" />`,
            '</g>'
          );
        }
        if (geom.bodyRect) {
          const br = geom.bodyRect;
          parts.push(
            `<rect x="${br.x}" y="${br.y}" width="${br.w}" height="${br.h}" fill="${_svgPalette.radiatorFill}" stroke="${strokeCol}" stroke-width="${isSel ? 2.2 : 1.5}" />`
          );
          const isHoriz = fix.mur === 'nord' || fix.mur === 'sud';
          if (isHoriz) {
            for (let rx = br.x + 8; rx < br.x + br.w - 4; rx += 8) {
              parts.push(`<line x1="${rx}" y1="${br.y + 1}" x2="${rx}" y2="${br.y + br.h - 1}" stroke="${strokeCol}" stroke-width="0.9" />`);
            }
          } else {
            for (let ry = br.y + 8; ry < br.y + br.h - 4; ry += 8) {
              parts.push(`<line x1="${br.x + 1}" y1="${ry}" x2="${br.x + br.w - 1}" y2="${ry}" stroke="${strokeCol}" stroke-width="0.9" />`);
            }
          }
        }
      } else if (fix.type === 'colonne') {
        const strokeCol = isSel ? _svgPalette.selected : _svgPalette.wall;
        if (geom.bodyRect) {
          const br = geom.bodyRect;
          parts.push(
            `<rect x="${br.x}" y="${br.y}" width="${br.w}" height="${br.h}" fill="${_svgPalette.columnFill}" fill-opacity="0.35" stroke="${strokeCol}" stroke-width="${isSel ? 2.2 : 1.6}" />`,
            `<line x1="${br.x}" y1="${br.y}" x2="${br.x + br.w}" y2="${br.y + br.h}" stroke="${strokeCol}" stroke-width="0.9" />`,
            `<line x1="${br.x + br.w}" y1="${br.y}" x2="${br.x}" y2="${br.y + br.h}" stroke="${strokeCol}" stroke-width="0.9" />`
          );
        }
      }

      parts.push('</g>');
      return parts.join('');
    })
    .join('');
}

function _svgRenderSemiFixed(plan, opts) {
  const items = plan.semi_fixes || [];
  const selected = opts.selected || null;
  const parts = ['<g data-layer="semiFixed">'];

  for (const sf of items) {
    const id = String(sf.id ?? '');
    const isSel = _svgIsSelected(selected, 'semi_fixe', id);
    const deplacable = Boolean(sf.deplacable);
    const geom = getSemiFixedGeometry(plan.piece, sf);
    const strokeCol = isSel ? _svgPalette.selected : _svgPalette.semiFixed;
    const dashAttr = deplacable ? ' stroke-dasharray="3 2"' : '';
    const markerFill = deplacable ? _svgPalette.semiFixedSoft : _svgPalette.semiFixed;
    const innerCol = deplacable ? strokeCol : '#FFFFFF';

    let mx = geom.x;
    let my = geom.y;
    if (geom.ancrage === 'mur' && geom.accessRect) {
      mx = geom.accessRect.x + geom.accessRect.w / 2;
      my = geom.accessRect.y + geom.accessRect.h / 2;
    }

    parts.push(
      `<g data-entity-kind="semi_fixe" data-entity-id="${_svgEscapeXml(id)}" data-deplacable="${deplacable}"${isSel ? ' data-selected="true"' : ''} style="cursor:grab">`
    );

    if (geom.ancrage === 'mur' && geom.accessRect) {
      const ar = geom.accessRect;
      parts.push(
        `<rect x="${ar.x}" y="${ar.y}" width="${ar.w}" height="${ar.h}" fill="${_svgPalette.semiFixedSoft}" fill-opacity="0.7" stroke="${strokeCol}" stroke-width="1"${dashAttr} />`,
        `<circle cx="${mx}" cy="${my}" r="4.5" fill="${markerFill}" stroke="${strokeCol}" stroke-width="1.5"${dashAttr} />`
      );
    } else if (geom.isCeiling) {
      parts.push(
        `<circle cx="${mx}" cy="${my}" r="8" fill="${markerFill}" stroke="${strokeCol}" stroke-width="1.6"${dashAttr} />`,
        `<line x1="${mx - 5}" y1="${my - 5}" x2="${mx + 5}" y2="${my + 5}" stroke="${innerCol}" stroke-width="1.3" />`,
        `<line x1="${mx + 5}" y1="${my - 5}" x2="${mx - 5}" y2="${my + 5}" stroke="${innerCol}" stroke-width="1.3" />`
      );
    } else {
      parts.push(
        `<circle cx="${mx}" cy="${my}" r="6" fill="${markerFill}" stroke="${strokeCol}" stroke-width="1.6"${dashAttr} />`,
        `<circle cx="${mx}" cy="${my}" r="2" fill="${innerCol}" />`
      );
    }

    const label = sf.nom || sf.type || id;
    let lx = mx;
    let ly = my + 14;
    let anchor = 'middle';
    if (geom.ancrage === 'mur') {
      if (sf.mur === 'sud') ly = my - 11;
      else if (sf.mur === 'nord') ly = my + 12;
      else if (sf.mur === 'ouest') {
        lx = mx + 10;
        ly = my;
        anchor = 'start';
      } else if (sf.mur === 'est') {
        lx = mx - 10;
        ly = my;
        anchor = 'end';
      }
    }

    parts.push(
      `<text x="${lx}" y="${ly}" text-anchor="${anchor}" dominant-baseline="central" font-family="${_svgSansFont}" font-size="8" font-weight="600" fill="${strokeCol}" pointer-events="none">${_svgEscapeXml(label)}</text>`,
      '</g>'
    );
  }

  parts.push('</g>');
  return parts.join('');
}

function _svgRenderFaceAvantIndicator(solid, dir, color) {
  const { x, y, w, h } = solid;
  const cx = x + w / 2;
  const cy = y + h / 2;
  const arrowSize = Math.max(4, Math.min(8, Math.min(w, h) * 0.16));
  const halfBase = arrowSize * 0.8;

  if (dir === 'sud') {
    const edgeY = y + h;
    const pts = `${cx - halfBase},${edgeY - arrowSize - 1.5} ${cx + halfBase},${edgeY - arrowSize - 1.5} ${cx},${edgeY - 1.5}`;
    return [
      `<line x1="${x + 2}" y1="${edgeY - 1}" x2="${x + w - 2}" y2="${edgeY - 1}" stroke="${color}" stroke-width="3" stroke-linecap="round" pointer-events="none" />`,
      `<polygon data-face-avant="sud" points="${pts}" fill="${color}" pointer-events="none" />`,
    ].join('');
  }
  if (dir === 'nord') {
    const edgeY = y;
    const pts = `${cx - halfBase},${edgeY + arrowSize + 1.5} ${cx + halfBase},${edgeY + arrowSize + 1.5} ${cx},${edgeY + 1.5}`;
    return [
      `<line x1="${x + 2}" y1="${edgeY + 1}" x2="${x + w - 2}" y2="${edgeY + 1}" stroke="${color}" stroke-width="3" stroke-linecap="round" pointer-events="none" />`,
      `<polygon data-face-avant="nord" points="${pts}" fill="${color}" pointer-events="none" />`,
    ].join('');
  }
  if (dir === 'ouest') {
    const edgeX = x;
    const pts = `${edgeX + arrowSize + 1.5},${cy - halfBase} ${edgeX + arrowSize + 1.5},${cy + halfBase} ${edgeX + 1.5},${cy}`;
    return [
      `<line x1="${edgeX + 1}" y1="${y + 2}" x2="${edgeX + 1}" y2="${y + h - 2}" stroke="${color}" stroke-width="3" stroke-linecap="round" pointer-events="none" />`,
      `<polygon data-face-avant="ouest" points="${pts}" fill="${color}" pointer-events="none" />`,
    ].join('');
  }
  if (dir === 'est') {
    const edgeX = x + w;
    const pts = `${edgeX - arrowSize - 1.5},${cy - halfBase} ${edgeX - arrowSize - 1.5},${cy + halfBase} ${edgeX - 1.5},${cy}`;
    return [
      `<line x1="${edgeX - 1}" y1="${y + 2}" x2="${edgeX - 1}" y2="${y + h - 2}" stroke="${color}" stroke-width="3" stroke-linecap="round" pointer-events="none" />`,
      `<polygon data-face-avant="est" points="${pts}" fill="${color}" pointer-events="none" />`,
    ].join('');
  }
  return '';
}

function _svgRenderFurniture(plan, opts, layers) {
  const placements = opts.variant?.placements;
  if (!Array.isArray(placements) || placements.length === 0) return '';

  const byId = new Map();
  for (const m of plan.meubles || []) {
    if (m && m.id) byId.set(m.id, m);
  }

  const entries = [];
  for (const placement of placements) {
    if (!placement || !placement.id) continue;
    if (!Number.isFinite(placement.x) || !Number.isFinite(placement.y)) continue;
    const meuble = byId.get(placement.id);
    if (!meuble) continue;
    const boxes = getFurnitureBoxes(meuble, placement);
    const frontDir = boxes.expectedFaceAvant
      || CANONICAL_FACE_AVANT[placement.rotation]
      || placement.face_avant
      || 'sud';
    entries.push({ meuble, placement, boxes, frontDir });
  }

  const parts = [];

  if (layers.frontMargins) {
    parts.push('<g data-layer="frontMargins" pointer-events="none">');
    for (const { meuble, boxes } of entries) {
      if (!boxes.frontMargin) continue;
      const fm = boxes.frontMargin;
      parts.push(
        `<rect data-marge-avant-for="${_svgEscapeXml(meuble.id)}" x="${fm.x}" y="${fm.y}" width="${fm.w}" height="${fm.h}" fill="${_svgPalette.frontMarginFill}" stroke="${_svgPalette.frontMargin}" stroke-width="1.2" stroke-dasharray="4 3" />`
      );
    }
    parts.push('</g>');
  }

  const ordered = [
    ...entries.filter((e) => e.meuble.au_sol === true),
    ...entries.filter((e) => e.meuble.au_sol !== true),
  ];

  const selected = opts.selected || null;
  parts.push('<g data-layer="furniture">');

  for (const { meuble, boxes, frontDir } of ordered) {
    const id = String(meuble.id);
    const isSel = _svgIsSelected(selected, 'meuble', id);
    const isRug = meuble.au_sol === true;
    const { x, y, w, h } = boxes.solid;
    const cx = x + w / 2;
    const cy = y + h / 2;

    const fill = isRug ? _svgPalette.rugFill : _svgPalette.furnitureFill;
    const fillOpacity = isRug ? '0.55' : '0.94';
    const stroke = isSel
      ? _svgPalette.selected
      : isRug
        ? _svgPalette.rugStroke
        : _svgPalette.furnitureStroke;
    const strokeW = isSel ? 2.4 : isRug ? 1.2 : 1.5;
    const dashAttr = isRug ? ' stroke-dasharray="5 3"' : '';
    const frontCol = isSel ? _svgPalette.selected : (isRug ? _svgPalette.rugStroke : _svgPalette.furnitureFront);

    parts.push(
      `<g data-entity-kind="meuble" data-entity-id="${_svgEscapeXml(id)}"${isRug ? ' data-au-sol="true"' : ''}${isSel ? ' data-selected="true"' : ''} style="cursor:move">`,
      `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="2" fill="${fill}" fill-opacity="${fillOpacity}" stroke="${stroke}" stroke-width="${strokeW}"${dashAttr} />`
    );

    if (isSel) {
      parts.push(
        `<rect x="${x - 2.5}" y="${y - 2.5}" width="${w + 5}" height="${h + 5}" rx="3" fill="none" stroke="${_svgPalette.selected}" stroke-width="1.2" stroke-dasharray="3 2" pointer-events="none" />`
      );
    }

    parts.push(_svgRenderFaceAvantIndicator(boxes.solid, frontDir, frontCol));

    const nom = meuble.nom || id;
    const dims = `${w}×${h} cm`;
    const rotateLabel = h > w * 1.35 && w < 60;
    const spanMain = rotateLabel ? h : w;
    const spanCross = rotateLabel ? w : h;
    const fontSize = Math.max(6.5, Math.min(11, Math.floor(Math.min(spanMain / 7.5, spanCross / 3.2))));
    const dimSize = Math.max(6, fontSize - 1.5);
    const showDims = spanCross >= 26 && spanMain >= 42;
    const rotateAttr = rotateLabel ? ` transform="rotate(-90 ${cx} ${cy})"` : '';

    parts.push(`<g pointer-events="none"${rotateAttr}>`);
    parts.push(
      `<text x="${cx}" y="${showDims ? cy - fontSize * 0.55 : cy}" text-anchor="middle" dominant-baseline="central" font-family="${_svgSansFont}" font-size="${fontSize}" font-weight="600" fill="${_svgPalette.wall}">${_svgEscapeXml(nom)}</text>`
    );
    if (showDims) {
      parts.push(
        `<text x="${cx}" y="${cy + fontSize * 0.7}" text-anchor="middle" dominant-baseline="central" font-family="${_svgMonoFont}" font-size="${dimSize}" fill="${_svgPalette.cotation}">${dims}</text>`
      );
    }
    parts.push('</g>');

    parts.push('</g>');
  }

  parts.push('</g>');
  return parts.join('');
}

function _svgFindFurnitureSolidRect(plan, opts, furnitureId) {
  if (!furnitureId || !opts.variant || !Array.isArray(opts.variant.placements)) return null;
  const meuble = (plan.meubles || []).find((m) => m && m.id === furnitureId);
  const placement = opts.variant.placements.find((p) => p && p.id === furnitureId);
  if (!meuble || !placement || !Number.isFinite(placement.x) || !Number.isFinite(placement.y)) return null;
  return getFurnitureBoxes(meuble, placement).solid;
}

function _svgRenderConflicts(plan, opts) {
  const issues = opts.validationReport?.issues;
  if (!Array.isArray(issues) || issues.length === 0) return '';
  const hiIdx = Number.isInteger(opts.highlightedIssueIndex) ? opts.highlightedIssueIndex : null;
  const parts = ['<g data-layer="conflicts">'];

  for (let i = 0; i < issues.length; i += 1) {
    const issue = issues[i];
    if (!issue) continue;
    const isErr = issue.severity === 'error';
    const isHi = hiIdx === i;
    const strokeCol = isErr ? _svgPalette.error : _svgPalette.warning;
    const fillCol = isErr ? _svgPalette.errorFill : _svgPalette.warningFill;
    const strokeW = isHi ? 2.8 : 1.6;

    const inner = [];

    if (issue.segment) {
      const { x1, y1, x2, y2 } = issue.segment;
      const dist = Number.isFinite(issue.distanceCm)
        ? Math.round(issue.distanceCm)
        : Math.round(Math.hypot(x2 - x1, y2 - y1));
      const mx = (x1 + x2) / 2;
      const my = (y1 + y2) / 2;
      const dx = x2 - x1;
      const dy = y2 - y1;
      const len = Math.hypot(dx, dy) || 1;
      const nx = (-dy / len) * 4;
      const ny = (dx / len) * 4;

      if (isHi) {
        inner.push(
          `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${strokeCol}" stroke-width="6" stroke-opacity="0.25" stroke-linecap="round" />`
        );
      }
      inner.push(
        `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${strokeCol}" stroke-width="${isHi ? 2.4 : 1.8}" stroke-dasharray="3 2" />`,
        `<line x1="${x1 - nx}" y1="${y1 - ny}" x2="${x1 + nx}" y2="${y1 + ny}" stroke="${strokeCol}" stroke-width="1.6" />`,
        `<line x1="${x2 - nx}" y1="${y2 - ny}" x2="${x2 + nx}" y2="${y2 + ny}" stroke="${strokeCol}" stroke-width="1.6" />`
      );
      const pillW = 46;
      const pillH = 14;
      inner.push(
        `<rect x="${mx - pillW / 2}" y="${my - pillH / 2}" width="${pillW}" height="${pillH}" rx="3" fill="#FFFBEB" stroke="${strokeCol}" stroke-width="${isHi ? 1.8 : 1.1}" />`,
        `<text x="${mx}" y="${my}" text-anchor="middle" dominant-baseline="central" font-family="${_svgMonoFont}" font-size="8.5" font-weight="700" fill="${strokeCol}">↔ ${dist} cm</text>`
      );
    } else if (issue.rect && issue.rect.w > 0 && issue.rect.h > 0) {
      const { x, y, w, h } = issue.rect;
      if (isHi) {
        inner.push(
          `<rect x="${x - 3}" y="${y - 3}" width="${w + 6}" height="${h + 6}" fill="none" stroke="${strokeCol}" stroke-width="2" stroke-opacity="0.45" />`
        );
      }
      inner.push(
        `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fillCol}" stroke="${strokeCol}" stroke-width="${strokeW}" />`
      );
      if (Number.isFinite(issue.overlapCm) && issue.overlapCm > 0) {
        const label = `-${issue.overlapCm} cm`;
        const mx = x + w / 2;
        const my = y + h / 2;
        inner.push(
          `<rect x="${mx - 19}" y="${my - 7}" width="38" height="14" rx="3" fill="#FFFFFF" fill-opacity="0.92" stroke="${strokeCol}" stroke-width="1" />`,
          `<text x="${mx}" y="${my}" text-anchor="middle" dominant-baseline="central" font-family="${_svgMonoFont}" font-size="8" font-weight="700" fill="${strokeCol}">${_svgEscapeXml(label)}</text>`
        );
      }
    } else {
      const fallbackRect = _svgFindFurnitureSolidRect(plan, opts, issue.furnitureId);
      if (fallbackRect) {
        const { x, y, w, h } = fallbackRect;
        inner.push(
          `<rect x="${x - 1.5}" y="${y - 1.5}" width="${w + 3}" height="${h + 3}" rx="3" fill="${fillCol}" fill-opacity="0.35" stroke="${strokeCol}" stroke-width="${strokeW}" stroke-dasharray="${isErr ? '' : '4 2'}" />`
        );
      }
    }

    if (inner.length > 0) {
      parts.push(
        `<g data-issue-index="${i}" data-issue-code="${_svgEscapeXml(issue.code || '')}" data-severity="${_svgEscapeXml(issue.severity || 'warning')}"${isHi ? ' data-highlighted="true"' : ''} pointer-events="none">`,
        ...inner,
        '</g>'
      );
    }
  }

  parts.push('</g>');
  return parts.join('');
}

function _svgRenderGaugeAndRuler(plan, opts) {
  const W = plan.piece.largeur;
  const H = plan.piece.profondeur;
  const parts = ['<g data-layer="gauge">'];

  const g = opts.gauge;
  const showGaugeDisk = g ? g.enabled !== false : true;
  if (showGaugeDisk) {
    const gx = Number.isFinite(g?.x) ? g.x : Math.round(W / 2);
    const gy = Number.isFinite(g?.y) ? g.y : Math.round(H / 2);
    const diameter = g?.diameter === 90 ? 90 : 70;
    const r = diameter / 2;
    const collides = Boolean(g?.collides);
    const strokeCol = collides ? _svgPalette.error : _svgPalette.frontMargin;
    const fillCol = collides ? _svgPalette.errorFill : 'rgba(13,148,136,0.14)';

    parts.push(
      `<g data-entity-kind="gauge" data-diameter="${diameter}" data-collides="${collides}" style="cursor:grab">`,
      `<circle cx="${gx}" cy="${gy}" r="${r}" fill="${fillCol}" stroke="${strokeCol}" stroke-width="1.8" stroke-dasharray="5 3" />`,
      `<line x1="${gx - 6}" y1="${gy}" x2="${gx + 6}" y2="${gy}" stroke="${strokeCol}" stroke-width="1.2" pointer-events="none" />`,
      `<line x1="${gx}" y1="${gy - 6}" x2="${gx}" y2="${gy + 6}" stroke="${strokeCol}" stroke-width="1.2" pointer-events="none" />`,
      `<text x="${gx}" y="${gy - 10}" text-anchor="middle" dominant-baseline="central" font-family="${_svgMonoFont}" font-size="9" font-weight="700" fill="${strokeCol}" pointer-events="none">Ø ${diameter} cm</text>`,
      '</g>'
    );
  }

  const ruler = opts.ruler;
  if (
    ruler
    && Number.isFinite(ruler.x1)
    && Number.isFinite(ruler.y1)
    && Number.isFinite(ruler.x2)
    && Number.isFinite(ruler.y2)
  ) {
    const { x1, y1, x2, y2 } = ruler;
    const dist = Math.round(Math.hypot(x2 - x1, y2 - y1));
    const mx = (x1 + x2) / 2;
    const my = (y1 + y2) / 2;
    parts.push(
      '<g data-entity-kind="ruler" pointer-events="none">',
      `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${_svgPalette.selected}" stroke-width="1.8" stroke-dasharray="4 2" />`,
      `<circle cx="${x1}" cy="${y1}" r="3.5" fill="${_svgPalette.selected}" />`,
      `<circle cx="${x2}" cy="${y2}" r="3.5" fill="${_svgPalette.selected}" />`,
      `<rect x="${mx - 22}" y="${my - 8}" width="44" height="16" rx="3" fill="#FFFFFF" fill-opacity="0.94" stroke="${_svgPalette.selected}" stroke-width="1.1" />`,
      `<text x="${mx}" y="${my}" text-anchor="middle" dominant-baseline="central" font-family="${_svgMonoFont}" font-size="9" font-weight="700" fill="${_svgPalette.selected}">${dist} cm</text>`,
      '</g>'
    );
  }

  parts.push('</g>');
  return parts.join('');
}

function _svgRenderRoomContent(plan, opts = {}) {
  const W = plan.piece.largeur;
  const H = plan.piece.profondeur;
  const layers = _svgResolveLayers(opts);
  const prefix = opts.idPrefix || 'rs';

  const parts = [];
  parts.push(`<rect x="0" y="0" width="${W}" height="${H}" fill="${_svgPalette.floorBg}" />`);
  if (layers.grid) {
    parts.push(_svgRenderGrid(W, H));
  }
  parts.push(_svgRenderForbiddenZones(plan, opts, prefix));
  parts.push(
    `<rect x="0" y="0" width="${W}" height="${H}" fill="none" stroke="${_svgPalette.wall}" stroke-width="3" pointer-events="none" />`
  );
  parts.push(_svgRenderFixes(plan, opts, layers, prefix));
  if (layers.semiFixed) {
    parts.push(_svgRenderSemiFixed(plan, opts));
  }
  parts.push(_svgRenderFurniture(plan, opts, layers));
  if (layers.conflicts) {
    parts.push(_svgRenderConflicts(plan, opts));
  }
  if (layers.gauge) {
    parts.push(_svgRenderGaugeAndRuler(plan, opts));
  }
  if (layers.dimensions) {
    parts.push(_svgRenderDimensions(plan));
  }
  return parts.join('');
}

function _svgNormalizePlan(plan) {
  const W = plan?.piece?.largeur ?? 400;
  const H = plan?.piece?.profondeur ?? 350;
  return {
    piece: { largeur: W, profondeur: H },
    zones_interdites: plan?.zones_interdites || [],
    fixes: plan?.fixes || [],
    semi_fixes: plan?.semi_fixes || [],
    meubles: plan?.meubles || [],
  };
}

function _svgStatusMeta(status) {
  if (status === 'valide') {
    return { label: 'Valide', fg: '#15803D', bg: '#DCFCE7', stroke: '#86EFAC' };
  }
  if (status === 'avertissements') {
    return { label: 'Avertissements', fg: '#B45309', bg: '#FEF3C7', stroke: '#FCD34D' };
  }
  if (status === 'invalide') {
    return { label: 'Invalide', fg: '#B91C1C', bg: '#FEE2E2', stroke: '#FCA5A5' };
  }
  return { label: 'Non évaluée', fg: '#475569', bg: '#F1F5F9', stroke: '#CBD5E1' };
}

export function renderPlanSvg(plan, opts = {}) {
  const normalizedPlan = _svgNormalizePlan(plan);
  const W = normalizedPlan.piece.largeur;
  const H = normalizedPlan.piece.profondeur;
  const margin = Number.isFinite(opts.margin) && opts.margin >= 0 ? opts.margin : 58;
  const vbW = W + margin * 2;
  const vbH = H + margin * 2;
  const prefix = _svgNextPrefix(opts.idPrefix);

  const widthAttr = opts.width !== undefined ? opts.width : vbW;
  const heightAttr = opts.height !== undefined ? opts.height : vbH;

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-margin} ${-margin} ${vbW} ${vbH}" width="${_svgEscapeXml(widthAttr)}" height="${_svgEscapeXml(heightAttr)}" data-room-width="${W}" data-room-depth="${H}" data-margin="${margin}" data-id-prefix="${_svgEscapeXml(prefix)}">`,
    _svgRenderDefs(prefix),
    `<rect x="${-margin}" y="${-margin}" width="${vbW}" height="${vbH}" fill="${_svgPalette.paperBg}" />`,
    _svgRenderRoomContent(normalizedPlan, { ...opts, idPrefix: prefix }),
    '</svg>',
  ].join('');
}

export function renderComparisonSvg(plan, variants = [], reports = [], opts = {}) {
  const normalizedPlan = _svgNormalizePlan(plan);
  const W = normalizedPlan.piece.largeur;
  const H = normalizedPlan.piece.profondeur;
  const prefix = _svgNextPrefix(opts.idPrefix);
  const list = Array.isArray(variants) ? variants : [];

  if (list.length === 0) {
    const emptyW = 560;
    const emptyH = 220;
    return [
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${emptyW} ${emptyH}" width="${opts.width ?? emptyW}" height="${opts.height ?? emptyH}" data-room-width="${W}" data-room-depth="${H}">`,
      `<rect x="0" y="0" width="${emptyW}" height="${emptyH}" fill="${_svgPalette.paperBg}" />`,
      `<text x="${emptyW / 2}" y="${emptyH / 2}" text-anchor="middle" dominant-baseline="central" font-family="${_svgSansFont}" font-size="14" fill="${_svgPalette.cotation}">Aucune variante à comparer</text>`,
      '</svg>',
    ].join('');
  }

  const cardMargin = Number.isFinite(opts.margin) && opts.margin >= 0 ? opts.margin : 46;
  const sceneW = W + cardMargin * 2;
  const sceneH = H + cardMargin * 2;
  const cardW = sceneW;
  const titleSize = Math.max(11, Math.min(15, Math.round(cardW * 0.026)));
  const metaSize = Math.max(10, Math.min(13, Math.round(cardW * 0.022)));
  const badgeH = Math.round(metaSize * 1.65);

  const needsCompactBanner = cardW < 360 || list.some((_v, idx) => {
    const rep = Array.isArray(reports) ? reports[idx] : null;
    const sm = _svgStatusMeta(rep?.status);
    const bw = Math.min(128, Math.max(78, sm.label.length * metaSize * 0.68 + 16));
    const freeStr = Number.isFinite(rep?.metrics?.surface_libre_pct)
      ? `${rep.metrics.surface_libre_pct}% libre`
      : '—% libre';
    const countsStr = rep
      ? `${rep.errorCount ?? 0} err. · ${rep.warningCount ?? 0} avert.`
      : '';
    if (!countsStr) return false;
    const estFreeEnd = 14 + bw + 84 + freeStr.length * metaSize * 0.64;
    const estCountsStart = cardW - 14 - countsStr.length * Math.max(9, metaSize - 1) * 0.62;
    return estFreeEnd + 10 > estCountsStart;
  });

  const bannerH = needsCompactBanner
    ? Math.max(76, Math.round(sceneW * 0.14))
    : Math.max(58, Math.round(sceneW * 0.12));
  const cardH = sceneH + bannerH;

  const cols = Number.isInteger(opts.columns) && opts.columns > 0
    ? opts.columns
    : list.length <= 3
      ? list.length
      : 2;
  const rows = Math.ceil(list.length / cols);
  const pad = 24;
  const gap = 24;

  const totalW = pad * 2 + cols * cardW + (cols - 1) * gap;
  const totalH = pad * 2 + rows * cardH + (rows - 1) * gap;
  const activeIdx = Number.isInteger(opts.activeVariantIndex) ? opts.activeVariantIndex : null;

  const cards = list.map((variant, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const cx = pad + col * (cardW + gap);
    const cy = pad + row * (cardH + gap);
    const report = Array.isArray(reports) ? reports[idx] : null;
    const isActive = activeIdx === idx;
    const borderStroke = isActive ? _svgPalette.opening : '#CBD5E1';
    const borderWidth = isActive ? 2.5 : 1.5;

    const statusMeta = _svgStatusMeta(report?.status);
    const title = variant?.nom || `Variante ${idx + 1}`;
    const scoreText = Number.isFinite(report?.score) ? `${report.score}/100` : '—/100';
    const freePct = Number.isFinite(report?.metrics?.surface_libre_pct)
      ? `${report.metrics.surface_libre_pct}% libre`
      : '—% libre';
    const countsText = report
      ? `${report.errorCount ?? 0} err. · ${report.warningCount ?? 0} avert.`
      : '';

    const bannerY = sceneH;
    const badgeW = Math.min(128, Math.max(78, statusMeta.label.length * metaSize * 0.68 + 16));
    const titleY = bannerY + Math.round(bannerH * (needsCompactBanner ? 0.22 : 0.34));
    const metaY = bannerY + Math.round(bannerH * (needsCompactBanner ? 0.52 : 0.68));
    const row3Y = bannerY + Math.round(bannerH * 0.80);

    const cardParts = [
      `<g data-variant-index="${idx}" transform="translate(${cx}, ${cy})" style="cursor:pointer">`,
      `<rect x="0" y="0" width="${cardW}" height="${cardH}" rx="8" fill="${_svgPalette.paperBg}" stroke="${borderStroke}" stroke-width="${borderWidth}" />`,
      `<g transform="translate(${cardMargin}, ${cardMargin})">`,
      _svgRenderRoomContent(normalizedPlan, {
        ...opts,
        variant,
        validationReport: report,
        selected: null,
        highlightedIssueIndex: null,
        gauge: null,
        ruler: null,
        idPrefix: prefix,
      }),
      '</g>',
      `<rect x="1" y="${bannerY}" width="${cardW - 2}" height="${bannerH - 1}" rx="6" fill="#FFFFFF" />`,
      `<line x1="0" y1="${bannerY}" x2="${cardW}" y2="${bannerY}" stroke="#E2E8F0" stroke-width="1.2" />`,
      `<text x="14" y="${titleY}" dominant-baseline="central" font-family="${_svgSansFont}" font-size="${titleSize}" font-weight="700" fill="${_svgPalette.wall}">${_svgEscapeXml(title)}</text>`,
      `<rect x="14" y="${metaY - badgeH / 2}" width="${badgeW}" height="${badgeH}" rx="4" fill="${statusMeta.bg}" stroke="${statusMeta.stroke}" stroke-width="1" />`,
      `<text x="${14 + badgeW / 2}" y="${metaY}" text-anchor="middle" dominant-baseline="central" font-family="${_svgSansFont}" font-size="${metaSize}" font-weight="700" fill="${statusMeta.fg}">${_svgEscapeXml(statusMeta.label)}</text>`,
      `<text x="${14 + badgeW + 12}" y="${metaY}" dominant-baseline="central" font-family="${_svgMonoFont}" font-size="${metaSize}" font-weight="700" fill="${_svgPalette.wall}">${_svgEscapeXml(scoreText)}</text>`,
    ];

    if (needsCompactBanner) {
      cardParts.push(
        `<text x="14" y="${row3Y}" dominant-baseline="central" font-family="${_svgMonoFont}" font-size="${Math.max(9.5, metaSize - 0.5)}" fill="${_svgPalette.cotation}">${_svgEscapeXml(freePct)}</text>`
      );
      if (countsText) {
        cardParts.push(
          `<text x="${cardW - 14}" y="${row3Y}" text-anchor="end" dominant-baseline="central" font-family="${_svgMonoFont}" font-size="${Math.max(9, metaSize - 1)}" fill="${_svgPalette.cotation}">${_svgEscapeXml(countsText)}</text>`
        );
      }
    } else {
      cardParts.push(
        `<text x="${14 + badgeW + 84}" y="${metaY}" dominant-baseline="central" font-family="${_svgMonoFont}" font-size="${metaSize}" fill="${_svgPalette.cotation}">${_svgEscapeXml(freePct)}</text>`
      );
      if (countsText) {
        cardParts.push(
          `<text x="${cardW - 14}" y="${metaY}" text-anchor="end" dominant-baseline="central" font-family="${_svgMonoFont}" font-size="${Math.max(9, metaSize - 1)}" fill="${_svgPalette.cotation}">${_svgEscapeXml(countsText)}</text>`
        );
      }
    }

    cardParts.push('</g>');
    return cardParts.join('');
  });

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalW} ${totalH}" width="${_svgEscapeXml(opts.width ?? totalW)}" height="${_svgEscapeXml(opts.height ?? totalH)}" data-room-width="${W}" data-room-depth="${H}" data-variant-count="${list.length}" data-id-prefix="${_svgEscapeXml(prefix)}">`,
    _svgRenderDefs(prefix),
    `<rect x="0" y="0" width="${totalW}" height="${totalH}" fill="${_svgPalette.paperBg}" />`,
    cards.join(''),
    '</svg>',
  ].join('');
}

function _svgParsePositiveLength(attrVal) {
  if (!attrVal || String(attrVal).includes('%')) return null;
  const num = Number.parseFloat(String(attrVal).replace(/px$/i, '').trim());
  return Number.isFinite(num) && num > 0 ? num : null;
}

function _svgExtractDimensions(svgString) {
  const openTagMatch = svgString.match(/<svg\b([^>]*)>/i);
  const attrs = openTagMatch ? openTagMatch[1] : '';

  const widthMatch = attrs.match(/\bwidth\s*=\s*"([^"]+)"/i) || attrs.match(/\bwidth\s*=\s*'([^']+)'/i);
  const heightMatch = attrs.match(/\bheight\s*=\s*"([^"]+)"/i) || attrs.match(/\bheight\s*=\s*'([^']+)'/i);
  const wAttr = _svgParsePositiveLength(widthMatch?.[1]);
  const hAttr = _svgParsePositiveLength(heightMatch?.[1]);
  if (wAttr && hAttr) {
    return { width: wAttr, height: hAttr };
  }

  const vbMatch = attrs.match(/\bviewBox\s*=\s*"([^"]+)"/i) || attrs.match(/\bviewBox\s*=\s*'([^']+)'/i);
  if (vbMatch) {
    const nums = vbMatch[1].trim().split(/[\s,]+/).map(Number);
    if (nums.length === 4 && Number.isFinite(nums[2]) && nums[2] > 0 && Number.isFinite(nums[3]) && nums[3] > 0) {
      return { width: nums[2], height: nums[3] };
    }
  }

  return { width: 800, height: 600 };
}

function _svgPrepareForRaster(svgString, targetW, targetH) {
  return svgString.replace(/<svg\b([^>]*)>/i, (_full, attrs) => {
    let cleaned = attrs
      .replace(/\s+\bwidth\s*=\s*(?:"[^"]*"|'[^']*')/gi, '')
      .replace(/\s+\bheight\s*=\s*(?:"[^"]*"|'[^']*')/gi, '');
    if (!/\bxmlns\s*=/i.test(cleaned)) {
      cleaned = ` xmlns="http://www.w3.org/2000/svg"${cleaned}`;
    }
    return `<svg${cleaned} width="${targetW}" height="${targetH}">`;
  });
}

export function svgToPngBlob(svgString, scale = 2) {
  if (typeof svgString !== 'string' || !/<svg\b/i.test(svgString)) {
    return Promise.reject(new Error('Chaîne SVG invalide pour export PNG.'));
  }
  if (typeof document === 'undefined' || typeof Image === 'undefined' || typeof Blob === 'undefined') {
    return Promise.reject(new Error('svgToPngBlob nécessite un environnement navigateur avec DOM/Canvas.'));
  }

  const safeScale = Number.isFinite(scale) && scale > 0 ? scale : 2;
  const { width, height } = _svgExtractDimensions(svgString);
  const targetW = Math.max(1, Math.round(width * safeScale));
  const targetH = Math.max(1, Math.round(height * safeScale));
  const sizedSvg = _svgPrepareForRaster(svgString, targetW, targetH);

  const svgBlob = new Blob([sizedSvg], { type: 'image/svg+xml;charset=utf-8' });
  const hasObjectUrl = typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function';
  const url = hasObjectUrl
    ? URL.createObjectURL(svgBlob)
    : `data:image/svg+xml;charset=utf-8,${encodeURIComponent(sizedSvg)}`;

  const revoke = () => {
    if (hasObjectUrl && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(url);
    }
  };

  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          revoke();
          reject(new Error('Contexte Canvas 2D indisponible pour export PNG.'));
          return;
        }
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, targetW, targetH);
        ctx.drawImage(img, 0, 0, targetW, targetH);
        canvas.toBlob((blob) => {
          revoke();
          if (!blob) {
            reject(new Error('Échec de génération du Blob PNG.'));
            return;
          }
          resolve(blob);
        }, 'image/png');
      } catch (err) {
        revoke();
        reject(err);
      }
    };
    img.onerror = () => {
      revoke();
      reject(new Error('Échec du chargement SVG pour export PNG.'));
    };
    img.src = url;
  });
}
