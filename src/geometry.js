export const CANONICAL_FACE_AVANT = Object.freeze({
  0: 'sud',
  90: 'ouest',
  180: 'nord',
  270: 'est',
});

export function getFurnitureBoxes(meuble, placement) {
  const x = placement.x;
  const y = placement.y;
  const rot = placement.rotation;
  const m = meuble.marge_avant > 0 ? meuble.marge_avant : 0;

  let w = meuble.largeur;
  let h = meuble.profondeur;
  let frontMargin = null;
  let expectedFaceAvant = null;

  if (rot === 0) {
    expectedFaceAvant = CANONICAL_FACE_AVANT[0];
    if (m > 0) frontMargin = { x, y: y + h, w, h: m };
  } else if (rot === 90) {
    w = meuble.profondeur;
    h = meuble.largeur;
    expectedFaceAvant = CANONICAL_FACE_AVANT[90];
    if (m > 0) frontMargin = { x: x - m, y, w: m, h };
  } else if (rot === 180) {
    expectedFaceAvant = CANONICAL_FACE_AVANT[180];
    if (m > 0) frontMargin = { x, y: y - m, w, h: m };
  } else if (rot === 270) {
    w = meuble.profondeur;
    h = meuble.largeur;
    expectedFaceAvant = CANONICAL_FACE_AVANT[270];
    if (m > 0) frontMargin = { x: x + w, y, w: m, h };
  }

  return {
    solid: { x, y, w, h },
    frontMargin,
    expectedFaceAvant,
  };
}

function _geoWallBandRect(W, H, mur, offset, length, depth, inset = 0) {
  switch (mur) {
    case 'nord':
      return { x: offset, y: inset, w: length, h: depth };
    case 'sud':
      return { x: offset, y: H - inset - depth, w: length, h: depth };
    case 'ouest':
      return { x: inset, y: offset, w: depth, h: length };
    case 'est':
      return { x: W - inset - depth, y: offset, w: depth, h: length };
    default:
      throw new Error(`Mur inconnu: ${mur}`);
  }
}

function _geoMakeQuarterDisk(W, H, mur, hingePos, r, towardEnd) {
  const spanStart = towardEnd ? hingePos : hingePos - r;
  switch (mur) {
    case 'nord':
      return { cx: hingePos, cy: 0, r, box: { x: spanStart, y: 0, w: r, h: r } };
    case 'sud':
      return { cx: hingePos, cy: H, r, box: { x: spanStart, y: H - r, w: r, h: r } };
    case 'ouest':
      return { cx: 0, cy: hingePos, r, box: { x: 0, y: spanStart, w: r, h: r } };
    case 'est':
      return { cx: W, cy: hingePos, r, box: { x: W - r, y: spanStart, w: r, h: r } };
    default:
      throw new Error(`Mur inconnu: ${mur}`);
  }
}

export function getFixedGeometry(piece, fix) {
  const W = piece.largeur;
  const H = piece.profondeur;
  const mur = fix.mur;
  const o = fix.offset;
  const L = fix.largeur;
  const e = fix.epaisseur || 0;
  const mt = fix.marge_thermique || 0;

  let wallSegment;
  if (mur === 'nord') {
    wallSegment = { x1: o, y1: 0, x2: o + L, y2: 0 };
  } else if (mur === 'sud') {
    wallSegment = { x1: o, y1: H, x2: o + L, y2: H };
  } else if (mur === 'ouest') {
    wallSegment = { x1: 0, y1: o, x2: 0, y2: o + L };
  } else if (mur === 'est') {
    wallSegment = { x1: W, y1: o, x2: W, y2: o + L };
  } else {
    throw new Error(`Mur inconnu: ${mur}`);
  }

  const bodyRect = e > 0 ? _geoWallBandRect(W, H, mur, o, L, e, 0) : null;
  const thermalRect = mt > 0 ? _geoWallBandRect(W, H, mur, o, L, mt, e) : null;

  const swingDisks = [];
  const gonds = fix.gonds;
  if (gonds && gonds !== 'aucun') {
    let r = 0;
    if (fix.debattement_interieur != null) {
      r = fix.debattement_interieur;
    } else if (gonds === 'double') {
      r = Math.round(L / 2);
    } else if (gonds === 'debut' || gonds === 'fin') {
      r = L;
    }

    if (r > 0) {
      if (gonds === 'debut' || gonds === 'double') {
        swingDisks.push(_geoMakeQuarterDisk(W, H, mur, o, r, true));
      }
      if (gonds === 'fin' || gonds === 'double') {
        swingDisks.push(_geoMakeQuarterDisk(W, H, mur, o + L, r, false));
      }
    }
  }

  const windowLightRect = fix.type === 'fenetre'
    ? _geoWallBandRect(W, H, mur, o, L, 20, 0)
    : null;

  return {
    wallSegment,
    bodyRect,
    thermalRect,
    swingDisks,
    windowLightRect,
  };
}

export function getSemiFixedGeometry(piece, semiFix) {
  const ancrage = semiFix.ancrage || (semiFix.mur ? 'mur' : 'coordonnees');
  const isCeiling = semiFix.type === 'plafonnier';

  if (ancrage === 'coordonnees') {
    return {
      ancrage: 'coordonnees',
      x: semiFix.x,
      y: semiFix.y,
      accessRect: null,
      isCeiling,
    };
  }

  const W = piece.largeur;
  const H = piece.profondeur;
  const mur = semiFix.mur;
  const o = semiFix.offset || 0;
  const isHorizontalWall = mur === 'nord' || mur === 'sud';
  const wallLen = isHorizontalWall ? W : H;
  const perpLen = isHorizontalWall ? H : W;
  const bandSize = Math.min(10, wallLen);
  const depthSize = Math.min(10, perpLen);
  const spanStart = Math.max(0, Math.min(wallLen - bandSize, o - 5));
  const accessRect = _geoWallBandRect(W, H, mur, spanStart, bandSize, depthSize, 0);

  let x;
  let y;
  if (mur === 'nord') {
    x = o;
    y = 0;
  } else if (mur === 'sud') {
    x = o;
    y = H;
  } else if (mur === 'ouest') {
    x = 0;
    y = o;
  } else if (mur === 'est') {
    x = W;
    y = o;
  } else {
    throw new Error(`Mur inconnu: ${mur}`);
  }

  return {
    ancrage: 'mur',
    x,
    y,
    accessRect,
    isCeiling,
  };
}

export function intersectRects(a, b) {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w);
  const y2 = Math.min(a.y + a.h, b.y + b.h);
  const ox = x2 - x1;
  const oy = y2 - y1;
  if (ox <= 0 || oy <= 0) return null;
  return {
    rect: { x: x1, y: y1, w: ox, h: oy },
    overlapCm: Math.max(1, Math.round(Math.min(ox, oy))),
  };
}

export function intersectRectQuarterDisk(rect, qd) {
  const clipped = intersectRects(rect, qd.box);
  if (!clipped) return null;
  const c = clipped.rect;
  const px = Math.max(c.x, Math.min(qd.cx, c.x + c.w));
  const py = Math.max(c.y, Math.min(qd.cy, c.y + c.h));
  const dist = Math.hypot(px - qd.cx, py - qd.cy);
  if (!(dist < qd.r - 1e-6)) return null;
  return {
    overlapCm: Math.max(1, Math.round(qd.r - dist)),
  };
}

export function measureGap(a, b) {
  const ax1 = a.x;
  const ay1 = a.y;
  const ax2 = a.x + a.w;
  const ay2 = a.y + a.h;
  const bx1 = b.x;
  const by1 = b.y;
  const bx2 = b.x + b.w;
  const by2 = b.y + b.h;

  const yTop = Math.max(ay1, by1);
  const yBot = Math.min(ay2, by2);
  if (yBot - yTop >= 10) {
    const dx = Math.max(bx1 - ax2, ax1 - bx2);
    if (dx >= 5 && dx < 70) {
      const midY = (yTop + yBot) / 2;
      const x1 = bx1 >= ax2 ? ax2 : bx2;
      const x2 = bx1 >= ax2 ? bx1 : ax1;
      return {
        orientation: 'horizontal',
        distanceCm: Math.round(dx),
        segment: { x1, y1: midY, x2, y2: midY },
      };
    }
  }

  const xLeft = Math.max(ax1, bx1);
  const xRight = Math.min(ax2, bx2);
  if (xRight - xLeft >= 10) {
    const dy = Math.max(by1 - ay2, ay1 - by2);
    if (dy >= 5 && dy < 70) {
      const midX = (xLeft + xRight) / 2;
      const y1 = by1 >= ay2 ? ay2 : by2;
      const y2 = by1 >= ay2 ? by1 : ay1;
      return {
        orientation: 'vertical',
        distanceCm: Math.round(dy),
        segment: { x1: midX, y1, x2: midX, y2 },
      };
    }
  }

  return null;
}

function _geoClipRectToRoom(rect, W, H) {
  const x1 = Math.max(0, rect.x);
  const y1 = Math.max(0, rect.y);
  const x2 = Math.min(W, rect.x + rect.w);
  const y2 = Math.min(H, rect.y + rect.h);
  if (x2 <= x1 || y2 <= y1) return null;
  return { x1, y1, x2, y2 };
}

function _geoRectUnionArea(rects) {
  if (rects.length === 0) return 0;
  const xs = [...new Set(rects.flatMap((r) => [r.x1, r.x2]))].sort((a, b) => a - b);
  let totalArea = 0;

  for (let i = 0; i < xs.length - 1; i++) {
    const sliceW = xs[i + 1] - xs[i];
    if (sliceW <= 0) continue;

    const intervals = [];
    for (const r of rects) {
      if (r.x1 <= xs[i] && r.x2 >= xs[i + 1]) {
        intervals.push([r.y1, r.y2]);
      }
    }
    if (intervals.length === 0) continue;

    intervals.sort((a, b) => a[0] - b[0]);
    let coveredY = 0;
    let curStart = intervals[0][0];
    let curEnd = intervals[0][1];
    for (let j = 1; j < intervals.length; j++) {
      const [s, e] = intervals[j];
      if (s <= curEnd) {
        if (e > curEnd) curEnd = e;
      } else {
        coveredY += curEnd - curStart;
        curStart = s;
        curEnd = e;
      }
    }
    coveredY += curEnd - curStart;
    totalArea += sliceW * coveredY;
  }

  return totalArea;
}

export function computeUsableArea(plan) {
  const W = plan.piece.largeur;
  const H = plan.piece.profondeur;
  if (!(W > 0 && H > 0)) return 0;

  const obstacles = [];
  for (const z of plan.zones_interdites || []) {
    const clipped = _geoClipRectToRoom(
      { x: z.x, y: z.y, w: z.largeur, h: z.profondeur },
      W,
      H
    );
    if (clipped) obstacles.push(clipped);
  }
  for (const fix of plan.fixes || []) {
    const geom = getFixedGeometry(plan.piece, fix);
    if (geom.bodyRect) {
      const clipped = _geoClipRectToRoom(geom.bodyRect, W, H);
      if (clipped) obstacles.push(clipped);
    }
  }

  const excludedArea = _geoRectUnionArea(obstacles);
  return Math.max(0, Math.round(W * H - excludedArea));
}
