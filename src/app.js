import {
  CANONICAL_FACE_AVANT,
  computeUsableArea,
  getFixedGeometry,
  getFurnitureBoxes,
  intersectCircleRect,
} from './geometry.js';
import { FURNITURE_PRESETS } from './presets.js';
import { createProjectStore } from './storage.js';
import { renderComparisonSvg, renderPlanSvg, svgToPngBlob } from './svg.js';
import { validateVariant } from './validator.js';
import { parseAiResponse } from './parser.js';
import {
  buildCorrectionPrompt,
  buildInitialPrompt,
  buildRefinementPrompt,
} from './prompt.js';

function _appClientToSvgPoint(svgEl, clientX, clientY) {
  if (!svgEl || !Number.isFinite(clientX) || !Number.isFinite(clientY)) return null;
  if (typeof svgEl.getScreenCTM === 'function' && typeof svgEl.createSVGPoint === 'function') {
    const ctm = svgEl.getScreenCTM();
    if (ctm) {
      const pt = svgEl.createSVGPoint();
      pt.x = clientX;
      pt.y = clientY;
      const transformed = pt.matrixTransform(ctm.inverse());
      return { x: transformed.x, y: transformed.y };
    }
  }
  if (typeof svgEl.getBoundingClientRect === 'function') {
    const rect = svgEl.getBoundingClientRect();
    const vbAttr = svgEl.getAttribute?.('viewBox') || '';
    const nums = vbAttr.trim().split(/[\s,]+/).map(Number);
    if (nums.length === 4 && nums.every(Number.isFinite) && rect.width > 0 && rect.height > 0) {
      const [vbX, vbY, vbW, vbH] = nums;
      const scale = Math.min(rect.width / vbW, rect.height / vbH) || 1;
      const offsetX = rect.left + (rect.width - vbW * scale) / 2;
      const offsetY = rect.top + (rect.height - vbH * scale) / 2;
      return {
        x: (clientX - offsetX) / scale + vbX,
        y: (clientY - offsetY) / scale + vbY,
      };
    }
  }
  return null;
}

const _appWalls = ['nord', 'sud', 'est', 'ouest'];
const _appFixeTypes = [
  { value: 'porte', label: 'Porte' },
  { value: 'fenetre', label: 'Fenêtre' },
  { value: 'radiateur', label: 'Radiateur' },
  { value: 'colonne', label: 'Colonne' },
];
const _appGondsModes = [
  { value: 'debut', label: 'Début (offset)' },
  { value: 'fin', label: 'Fin (offset + largeur)' },
  { value: 'double', label: 'Double battant' },
  { value: 'aucun', label: 'Aucun (coulissant / ext.)' },
];
const _appSemiFixeTypes = [
  { value: 'prise_fibre', label: 'Prise fibre / box' },
  { value: 'prise_antenne', label: 'Prise antenne' },
  { value: 'prise_electrique', label: 'Prise électrique' },
  { value: 'arrivee_eau', label: 'Arrivée d’eau' },
  { value: 'plafonnier', label: 'Plafonnier' },
  { value: 'percage', label: 'Perçage / gaine' },
  { value: 'autre', label: 'Autre' },
];
const _appValidRotations = [0, 90, 180, 270];

function _appClone(value) {
  return JSON.parse(JSON.stringify(value));
}

function _appEscapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function _appEscapeAttr(value) {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r/g, '\\d ')
    .replace(/\n/g, '\\a ');
}

function _appSlugify(text) {
  const cleaned = String(text ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || 'projet';
}

function _appClampInt(value, min, max, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  const rounded = Math.round(num);
  if (max !== null && max !== undefined && rounded > max) return max;
  if (min !== null && min !== undefined && rounded < min) return min;
  return rounded;
}

function _appUniqueId(list, baseSlug) {
  const existing = new Set((list || []).map((item) => item?.id).filter(Boolean));
  const base = _appSlugify(baseSlug);
  if (!existing.has(base)) return base;
  let seq = 2;
  while (existing.has(`${base}_${seq}`)) {
    seq += 1;
  }
  return `${base}_${seq}`;
}

function _appWallLength(piece, mur) {
  return mur === 'nord' || mur === 'sud' ? piece.largeur : piece.profondeur;
}

function _appFormatAreaM2(cm2) {
  return (cm2 / 10000).toFixed(2).replace('.', ',');
}

function _appDefaultFixe(type, piece, existingFixes) {
  const safeType = _appFixeTypes.some((t) => t.value === type) ? type : 'porte';
  if (safeType === 'fenetre') {
    const largeur = Math.min(140, piece.largeur);
    const offset = Math.max(0, Math.min(piece.largeur - largeur, Math.round((piece.largeur - largeur) / 2)));
    return {
      id: _appUniqueId(existingFixes, 'fenetre'),
      type: 'fenetre',
      nom: 'Fenêtre',
      mur: 'sud',
      offset,
      largeur,
      epaisseur: 0,
      gonds: 'double',
      debattement_interieur: Math.round(largeur / 2),
      allege: 90,
    };
  }
  if (safeType === 'radiateur') {
    const wallLen = piece.profondeur;
    const largeur = Math.min(100, wallLen);
    const offset = Math.max(0, Math.min(wallLen - largeur, Math.round((wallLen - largeur) / 2)));
    return {
      id: _appUniqueId(existingFixes, 'radiateur'),
      type: 'radiateur',
      nom: 'Radiateur',
      mur: 'est',
      offset,
      largeur,
      epaisseur: 12,
      marge_thermique: 20,
    };
  }
  if (safeType === 'colonne') {
    const largeur = Math.min(35, piece.largeur);
    return {
      id: _appUniqueId(existingFixes, 'colonne'),
      type: 'colonne',
      nom: 'Colonne technique',
      mur: 'nord',
      offset: 0,
      largeur,
      epaisseur: 35,
    };
  }
  const wallLen = piece.profondeur;
  const largeur = Math.min(83, wallLen);
  const offset = Math.max(0, Math.min(wallLen - largeur, 30));
  return {
    id: _appUniqueId(existingFixes, 'porte'),
    type: 'porte',
    nom: 'Porte',
    mur: 'ouest',
    offset,
    largeur,
    epaisseur: 0,
    gonds: 'debut',
    debattement_interieur: largeur,
    allege: 0,
  };
}

function _appGondsCategory(gonds) {
  if (gonds === 'aucun') return 'none';
  if (gonds === 'double') return 'double';
  return 'single';
}

function _appNormalizeFixe(fix, piece, prevFix = null, patch = null) {
  const mur = _appWalls.includes(fix.mur) ? fix.mur : 'nord';
  const type = _appFixeTypes.some((t) => t.value === fix.type) ? fix.type : 'porte';
  const wallLen = _appWallLength(piece, mur);
  const largeur = _appClampInt(fix.largeur, 1, wallLen, Math.min(80, wallLen));
  const maxOffset = Math.max(0, wallLen - largeur);
  const offset = _appClampInt(fix.offset, 0, maxOffset, 0);
  const base = {
    id: String(fix.id || 'fixe').trim() || 'fixe',
    type,
    nom: typeof fix.nom === 'string' ? fix.nom : '',
    mur,
    offset,
    largeur,
    epaisseur: _appClampInt(
      fix.epaisseur,
      0,
      200,
      type === 'radiateur' ? 12 : type === 'colonne' ? 30 : 0
    ),
  };

  if (type === 'porte' || type === 'fenetre') {
    const typeChanged = Boolean(prevFix && prevFix.type !== type);
    if (typeChanged) {
      base.epaisseur = 0;
    }
    const gonds = _appGondsModes.some((g) => g.value === fix.gonds)
      ? fix.gonds
      : (type === 'fenetre' ? 'double' : 'debut');
    const prevWasOpening = Boolean(prevFix && (prevFix.type === 'porte' || prevFix.type === 'fenetre'));
    const gondsCategoryChanged = prevWasOpening
      && _appGondsCategory(prevFix.gonds) !== _appGondsCategory(gonds);
    const hasExplicitDeb = patch
      ? Object.prototype.hasOwnProperty.call(patch, 'debattement_interieur')
      : false;
    const defaultDeb = gonds === 'aucun'
      ? 0
      : gonds === 'double'
        ? Math.round(largeur / 2)
        : largeur;

    let deb;
    if (gonds === 'aucun') {
      deb = 0;
    } else if (
      (!hasExplicitDeb && (gondsCategoryChanged || (prevFix && !prevWasOpening)))
      || fix.debattement_interieur === undefined
      || fix.debattement_interieur === null
    ) {
      deb = defaultDeb;
    } else {
      deb = _appClampInt(fix.debattement_interieur, 0, 300, defaultDeb);
    }

    const hasExplicitAllege = patch
      ? Object.prototype.hasOwnProperty.call(patch, 'allege')
      : false;
    let allege = 0;
    if (type === 'fenetre') {
      if (prevFix && prevFix.type === 'porte' && !hasExplicitAllege && !(fix.allege > 0)) {
        allege = 90;
      } else {
        allege = _appClampInt(fix.allege, 0, 250, 90);
      }
    }

    return {
      ...base,
      gonds,
      debattement_interieur: deb,
      allege,
    };
  }

  if (type === 'radiateur') {
    const typeChanged = prevFix && prevFix.type !== 'radiateur';
    if (typeChanged && !(base.epaisseur > 0)) {
      base.epaisseur = 12;
    }
    return {
      ...base,
      marge_thermique: _appClampInt(fix.marge_thermique, 0, 200, 20),
    };
  }

  if (prevFix && prevFix.type !== 'colonne' && !(base.epaisseur > 0)) {
    base.epaisseur = 30;
  }
  return base;
}

function _appNormalizeSemiFixe(sf, piece, prevSf = null) {
  const type = typeof sf.type === 'string' && sf.type.trim() ? sf.type.trim() : 'prise_electrique';
  const ancrage = sf.ancrage === 'coordonnees'
    ? 'coordonnees'
    : sf.ancrage === 'mur'
      ? 'mur'
      : (sf.mur ? 'mur' : 'coordonnees');
  const switchedAncrage = prevSf && (prevSf.ancrage || (prevSf.mur ? 'mur' : 'coordonnees')) !== ancrage;

  const out = {
    id: String(sf.id || 'semi').trim() || 'semi',
    type,
    nom: typeof sf.nom === 'string' ? sf.nom : '',
    ancrage,
    deplacable: Boolean(sf.deplacable),
  };
  if (typeof sf.note === 'string' && sf.note.length > 0) {
    out.note = sf.note;
  }

  if (ancrage === 'mur') {
    const mur = _appWalls.includes(sf.mur) ? sf.mur : 'nord';
    const wallLen = _appWallLength(piece, mur);
    const defaultOff = Math.round(wallLen / 2);
    out.mur = mur;
    out.offset = _appClampInt(switchedAncrage && sf.offset === undefined ? defaultOff : sf.offset, 0, wallLen, defaultOff);
  } else {
    const defX = Math.round(piece.largeur / 2);
    const defY = Math.round(piece.profondeur / 2);
    out.x = _appClampInt(switchedAncrage && sf.x === undefined ? defX : sf.x, 0, piece.largeur, defX);
    out.y = _appClampInt(switchedAncrage && sf.y === undefined ? defY : sf.y, 0, piece.profondeur, defY);
  }

  return out;
}

function _appNormalizeZone(zone, piece) {
  const largeur = _appClampInt(zone.largeur, 1, piece.largeur, Math.min(80, piece.largeur));
  const profondeur = _appClampInt(zone.profondeur, 1, piece.profondeur, Math.min(80, piece.profondeur));
  const x = _appClampInt(zone.x, 0, Math.max(0, piece.largeur - largeur), 0);
  const y = _appClampInt(zone.y, 0, Math.max(0, piece.profondeur - profondeur), 0);
  return {
    id: String(zone.id || 'zone').trim() || 'zone',
    nom: typeof zone.nom === 'string' ? zone.nom : '',
    x,
    y,
    largeur,
    profondeur,
  };
}

function _appNormalizeRotations(rots) {
  if (!Array.isArray(rots)) return null;
  const cleaned = _appValidRotations.filter((r) => rots.includes(r));
  return cleaned.length > 0 ? cleaned : null;
}

function _appClampPlanToPiece(plan) {
  const piece = plan.piece;
  plan.zones_interdites = (plan.zones_interdites || []).map((z) => _appNormalizeZone(z, piece));
  plan.fixes = (plan.fixes || []).map((f) => _appNormalizeFixe(f, piece));
  plan.semi_fixes = (plan.semi_fixes || []).map((sf) => _appNormalizeSemiFixe(sf, piece));
}

function _appGetBrowserStorage() {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const testKey = '__roomspec_probe__';
      window.localStorage.setItem(testKey, '1');
      window.localStorage.removeItem(testKey);
      return window.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

function _appDefaultClipboard() {
  return {
    async writeText(text) {
      if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
        return;
      }
      if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
        const ta = document.createElement('textarea');
        ta.value = String(text ?? '');
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand?.('copy');
        document.body.removeChild(ta);
        return;
      }
      throw new Error('Presse-papiers indisponible dans cet environnement.');
    },
  };
}

function _appDefaultDownload(filename, data, mimeType = 'application/octet-stream') {
  if (typeof document === 'undefined' || typeof Blob === 'undefined') {
    throw new Error('Téléchargement navigateur indisponible.');
  }
  const blob = data instanceof Blob ? data : new Blob([data], { type: mimeType });
  const hasUrl = typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function';
  const url = hasUrl ? URL.createObjectURL(blob) : '';
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  if (hasUrl && typeof URL.revokeObjectURL === 'function') {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

function _appResolveAdapters(adapters = {}) {
  let downloadFn = _appDefaultDownload;
  if (typeof adapters.download === 'function') {
    downloadFn = adapters.download;
  } else if (adapters.download && typeof adapters.download.download === 'function') {
    downloadFn = (name, data, mime) => adapters.download.download(name, data, mime);
  } else if (adapters.download && typeof adapters.download.save === 'function') {
    downloadFn = (name, data, mime) => adapters.download.save(name, data, mime);
  }

  return {
    storage: adapters.storage || _appGetBrowserStorage(),
    clipboard: adapters.clipboard || _appDefaultClipboard(),
    download: downloadFn,
    rasterizeSvg: typeof adapters.rasterizeSvg === 'function' ? adapters.rasterizeSvg : svgToPngBlob,
    print: typeof adapters.print === 'function'
      ? adapters.print
      : () => {
        if (typeof window !== 'undefined' && typeof window.print === 'function') {
          window.print();
        }
      },
  };
}

function _appBuildHeaderHtml(state) {
  const { catalog, activeProject, projectDialog } = state;
  const optionsHtml = catalog.projects
    .map((proj) => {
      const sel = proj.id === activeProject.id ? ' selected' : '';
      return `<option value="${_appEscapeHtml(proj.id)}"${sel}>${_appEscapeHtml(proj.nom)}</option>`;
    })
    .join('');

  const canDelete = catalog.projects.length > 1;
  let dialogHtml = '';
  if (projectDialog) {
    if (projectDialog.mode === 'create') {
      dialogHtml = `
        <form class="rs-project-inline-dialog" data-project-dialog="create">
          <label class="rs-field-label" for="rs-proj-create-input">Nom du nouveau projet :</label>
          <input id="rs-proj-create-input" class="rs-input" type="text" data-field="project-dialog-input" value="${_appEscapeHtml(projectDialog.value)}" placeholder="Ex. Chambre invités" style="width:220px" />
          <button type="submit" class="rs-btn rs-btn-primary">Créer</button>
          <button type="button" class="rs-btn" data-action="project-dialog-cancel">Annuler</button>
        </form>`;
    } else if (projectDialog.mode === 'rename') {
      dialogHtml = `
        <form class="rs-project-inline-dialog" data-project-dialog="rename">
          <label class="rs-field-label" for="rs-proj-rename-input">Renommer le projet :</label>
          <input id="rs-proj-rename-input" class="rs-input" type="text" data-field="project-dialog-input" value="${_appEscapeHtml(projectDialog.value)}" style="width:240px" />
          <button type="submit" class="rs-btn rs-btn-primary">Enregistrer</button>
          <button type="button" class="rs-btn" data-action="project-dialog-cancel">Annuler</button>
        </form>`;
    } else if (projectDialog.mode === 'delete') {
      dialogHtml = `
        <div class="rs-project-inline-dialog is-danger" data-project-dialog="delete">
          <span>Supprimer définitivement « <strong>${_appEscapeHtml(activeProject.nom)}</strong> » ?</span>
          <button type="button" class="rs-btn rs-btn-danger" data-action="project-delete-confirm">Confirmer la suppression</button>
          <button type="button" class="rs-btn" data-action="project-dialog-cancel">Annuler</button>
        </div>`;
    }
  }

  return `
    <div class="rs-header-top">
      <div class="rs-brand">
        <span class="rs-brand-mark" aria-hidden="true">RS</span>
        <div>
          <h1 class="rs-brand-title">RoomSpec</h1>
          <div class="rs-brand-sub">Plan d'architecte &amp; contraintes géométriques</div>
        </div>
        <span class="rs-badge-unit">unité : cm</span>
      </div>
      <div class="rs-project-bar">
        <select class="rs-project-select" aria-label="Projet actif" data-action="project-select">${optionsHtml}</select>
        <button type="button" class="rs-btn rs-btn-primary" data-action="project-new-open">+ Nouveau</button>
        <button type="button" class="rs-btn" data-action="project-rename-open">Renommer</button>
        <button type="button" class="rs-btn" data-action="project-duplicate">Dupliquer</button>
        <button type="button" class="rs-btn rs-btn-danger" data-action="project-delete-open"${canDelete ? '' : ' disabled title="Impossible de supprimer le dernier projet"'}>Supprimer</button>
        <button type="button" class="rs-btn" data-action="project-export-json">Exporter .json</button>
        <button type="button" class="rs-btn" data-action="project-import-json">Importer .json</button>
        <input type="file" accept=".json,application/json" class="rs-hidden-input" data-action="project-import-file" />
      </div>
    </div>
    ${dialogHtml}`;
}

function _appBuildNavHtml(state) {
  const { activeView, activeProject } = state;
  const variantCount = activeProject.variantes.length;
  const furnitureCount = activeProject.plan.meubles.length;

  const tabs = [
    { id: 'base', label: 'Plan de base', count: `${furnitureCount} meubles` },
    { id: 'ai', label: 'Export & Import IA', count: null },
    { id: 'variants', label: 'Variantes & Validation', count: `${variantCount}` },
  ];

  const tabsHtml = tabs
    .map((t) => {
      const isActive = activeView === t.id;
      const badge = t.count !== null ? `<span class="rs-tab-count">${_appEscapeHtml(t.count)}</span>` : '';
      return `<button type="button" role="tab" aria-selected="${isActive}" class="rs-tab${isActive ? ' is-active' : ''}" data-action="switch-view" data-view-target="${t.id}">${_appEscapeHtml(t.label)}${badge}</button>`;
    })
    .join('');

  return `<div class="rs-tabs" role="tablist">${tabsHtml}</div>`;
}

function _appBuildFeedbackHtml(state) {
  if (!state.feedback) return '';
  const kind = state.feedback.kind || 'info';
  return `
    <div class="rs-feedback is-${_appEscapeHtml(kind)}" role="status">
      <span>${_appEscapeHtml(state.feedback.message)}</span>
      <button type="button" class="rs-btn rs-btn-sm" data-action="dismiss-feedback" aria-label="Fermer">×</button>
    </div>`;
}

function _appBuildMetricsHtml(plan) {
  const brute = plan.piece.largeur * plan.piece.profondeur;
  const utile = computeUsableArea(plan);
  return `
    <div class="rs-metric">
      <span class="rs-metric-label">Enveloppe</span>
      <span class="rs-metric-value">${plan.piece.largeur} × ${plan.piece.profondeur} cm</span>
    </div>
    <div class="rs-metric">
      <span class="rs-metric-label">Surface brute</span>
      <span class="rs-metric-value">${_appFormatAreaM2(brute)} m²</span>
    </div>
    <div class="rs-metric">
      <span class="rs-metric-label">Surface utile</span>
      <span class="rs-metric-value">${_appFormatAreaM2(utile)} m²</span>
    </div>`;
}

function _appIsSelected(state, kind, id) {
  return Boolean(state.selected && state.selected.kind === kind && state.selected.id === id);
}

function _appBuildZonesHtml(plan, state) {
  const zones = plan.zones_interdites || [];
  const cards = zones.length === 0
    ? '<p class="rs-empty-hint">Aucune zone interdite (découpe en L, pilier, trémie).</p>'
    : zones
      .map((z) => {
        const isSel = _appIsSelected(state, 'zone_interdite', z.id);
        return `
          <div class="rs-item-card${isSel ? ' is-selected' : ''}" data-card-kind="zone_interdite" data-card-id="${_appEscapeHtml(z.id)}">
            <div class="rs-item-head">
              <button type="button" class="rs-item-title-btn" data-action="select-entity" data-kind="zone_interdite" data-id="${_appEscapeHtml(z.id)}">
                <span data-card-title>${_appEscapeHtml(z.nom || z.id)}</span>
                <span class="rs-item-id-tag">${_appEscapeHtml(z.id)}</span>
              </button>
              <div class="rs-item-controls">
                <button type="button" class="rs-btn rs-btn-sm" data-action="dup-zone" data-id="${_appEscapeHtml(z.id)}" title="Dupliquer">Dupl.</button>
                <button type="button" class="rs-btn rs-btn-sm rs-btn-danger" data-action="del-zone" data-id="${_appEscapeHtml(z.id)}" title="Supprimer">Suppr.</button>
              </div>
            </div>
            <div class="rs-grid-2">
              <label class="rs-field">
                <span class="rs-field-label">Identifiant</span>
                <input class="rs-input rs-input-mono" type="text" value="${_appEscapeHtml(z.id)}" data-entity="zone_interdite" data-id="${_appEscapeHtml(z.id)}" data-prop="id" />
              </label>
              <label class="rs-field">
                <span class="rs-field-label">Nom</span>
                <input class="rs-input" type="text" value="${_appEscapeHtml(z.nom || '')}" data-entity="zone_interdite" data-id="${_appEscapeHtml(z.id)}" data-prop="nom" />
              </label>
            </div>
            <div class="rs-grid-2">
              <label class="rs-field">
                <span class="rs-field-label">X (cm)</span>
                <input class="rs-input rs-input-mono" type="number" min="0" max="${plan.piece.largeur}" value="${z.x}" data-entity="zone_interdite" data-id="${_appEscapeHtml(z.id)}" data-prop="x" />
              </label>
              <label class="rs-field">
                <span class="rs-field-label">Y (cm)</span>
                <input class="rs-input rs-input-mono" type="number" min="0" max="${plan.piece.profondeur}" value="${z.y}" data-entity="zone_interdite" data-id="${_appEscapeHtml(z.id)}" data-prop="y" />
              </label>
              <label class="rs-field">
                <span class="rs-field-label">Largeur (cm)</span>
                <input class="rs-input rs-input-mono" type="number" min="1" max="${plan.piece.largeur}" value="${z.largeur}" data-entity="zone_interdite" data-id="${_appEscapeHtml(z.id)}" data-prop="largeur" />
              </label>
              <label class="rs-field">
                <span class="rs-field-label">Profondeur (cm)</span>
                <input class="rs-input rs-input-mono" type="number" min="1" max="${plan.piece.profondeur}" value="${z.profondeur}" data-entity="zone_interdite" data-id="${_appEscapeHtml(z.id)}" data-prop="profondeur" />
              </label>
            </div>
          </div>`;
      })
      .join('');

  return `
    <details class="rs-section" data-section="zones_interdites" open>
      <summary class="rs-section-summary">
        <span>2. Zones interdites (${zones.length})</span>
      </summary>
      <div class="rs-section-body">
        <div class="rs-section-actions">
          <button type="button" class="rs-btn rs-btn-sm" data-action="add-zone">+ Ajouter une zone</button>
        </div>
        <div class="rs-item-list">${cards}</div>
      </div>
    </details>`;
}

function _appBuildFixesHtml(plan, state) {
  const fixes = plan.fixes || [];
  const cards = fixes.length === 0
    ? '<p class="rs-empty-hint">Aucun élément fixe (porte, fenêtre, radiateur, colonne).</p>'
    : fixes
      .map((f) => {
        const isSel = _appIsSelected(state, 'fixe', f.id);
        const wallLen = _appWallLength(plan.piece, f.mur);
        const typeOpts = _appFixeTypes
          .map((t) => `<option value="${t.value}"${f.type === t.value ? ' selected' : ''}>${_appEscapeHtml(t.label)}</option>`)
          .join('');
        const wallOpts = _appWalls
          .map((w) => `<option value="${w}"${f.mur === w ? ' selected' : ''}>${w}</option>`)
          .join('');

        let extraFields = '';
        if (f.type === 'porte' || f.type === 'fenetre') {
          const gondsOpts = _appGondsModes
            .map((g) => `<option value="${g.value}"${f.gonds === g.value ? ' selected' : ''}>${_appEscapeHtml(g.label)}</option>`)
            .join('');
          extraFields = `
            <div class="rs-grid-3">
              <label class="rs-field">
                <span class="rs-field-label">Gonds</span>
                <select class="rs-select" data-entity="fixe" data-id="${_appEscapeHtml(f.id)}" data-prop="gonds">${gondsOpts}</select>
              </label>
              <label class="rs-field">
                <span class="rs-field-label">Débattement (cm)</span>
                <input class="rs-input rs-input-mono" type="number" min="0" max="300" value="${f.debattement_interieur ?? 0}" data-entity="fixe" data-id="${_appEscapeHtml(f.id)}" data-prop="debattement_interieur"${f.gonds === 'aucun' ? ' disabled' : ''} />
              </label>
              <label class="rs-field">
                <span class="rs-field-label">Allège (cm)</span>
                <input class="rs-input rs-input-mono" type="number" min="0" max="250" value="${f.allege ?? 0}" data-entity="fixe" data-id="${_appEscapeHtml(f.id)}" data-prop="allege" />
              </label>
            </div>`;
        } else if (f.type === 'radiateur') {
          extraFields = `
            <div class="rs-grid-2">
              <label class="rs-field">
                <span class="rs-field-label">Marge thermique (cm)</span>
                <input class="rs-input rs-input-mono" type="number" min="0" max="200" value="${f.marge_thermique ?? 20}" data-entity="fixe" data-id="${_appEscapeHtml(f.id)}" data-prop="marge_thermique" />
              </label>
            </div>`;
        }

        return `
          <div class="rs-item-card${isSel ? ' is-selected' : ''}" data-card-kind="fixe" data-card-id="${_appEscapeHtml(f.id)}">
            <div class="rs-item-head">
              <button type="button" class="rs-item-title-btn" data-action="select-entity" data-kind="fixe" data-id="${_appEscapeHtml(f.id)}">
                <span data-card-title>${_appEscapeHtml(f.nom || f.id)}</span>
                <span class="rs-item-id-tag">${_appEscapeHtml(f.type)} · ${_appEscapeHtml(f.id)}</span>
              </button>
              <div class="rs-item-controls">
                <button type="button" class="rs-btn rs-btn-sm" data-action="dup-fixe" data-id="${_appEscapeHtml(f.id)}">Dupl.</button>
                <button type="button" class="rs-btn rs-btn-sm rs-btn-danger" data-action="del-fixe" data-id="${_appEscapeHtml(f.id)}">Suppr.</button>
              </div>
            </div>
            <div class="rs-grid-3">
              <label class="rs-field">
                <span class="rs-field-label">Identifiant</span>
                <input class="rs-input rs-input-mono" type="text" value="${_appEscapeHtml(f.id)}" data-entity="fixe" data-id="${_appEscapeHtml(f.id)}" data-prop="id" />
              </label>
              <label class="rs-field">
                <span class="rs-field-label">Type</span>
                <select class="rs-select" data-entity="fixe" data-id="${_appEscapeHtml(f.id)}" data-prop="type">${typeOpts}</select>
              </label>
              <label class="rs-field">
                <span class="rs-field-label">Mur</span>
                <select class="rs-select" data-entity="fixe" data-id="${_appEscapeHtml(f.id)}" data-prop="mur">${wallOpts}</select>
              </label>
            </div>
            <div class="rs-grid-2">
              <label class="rs-field">
                <span class="rs-field-label">Nom</span>
                <input class="rs-input" type="text" value="${_appEscapeHtml(f.nom || '')}" data-entity="fixe" data-id="${_appEscapeHtml(f.id)}" data-prop="nom" />
              </label>
              <div class="rs-grid-3">
                <label class="rs-field">
                  <span class="rs-field-label">Offset</span>
                  <input class="rs-input rs-input-mono" type="number" min="0" max="${Math.max(0, wallLen - (f.largeur || 1))}" value="${f.offset}" data-entity="fixe" data-id="${_appEscapeHtml(f.id)}" data-prop="offset" />
                </label>
                <label class="rs-field">
                  <span class="rs-field-label">Larg.</span>
                  <input class="rs-input rs-input-mono" type="number" min="1" max="${wallLen}" value="${f.largeur}" data-entity="fixe" data-id="${_appEscapeHtml(f.id)}" data-prop="largeur" />
                </label>
                <label class="rs-field">
                  <span class="rs-field-label">Épaiss.</span>
                  <input class="rs-input rs-input-mono" type="number" min="0" max="200" value="${f.epaisseur ?? 0}" data-entity="fixe" data-id="${_appEscapeHtml(f.id)}" data-prop="epaisseur" />
                </label>
              </div>
            </div>
            ${extraFields}
          </div>`;
      })
      .join('');

  return `
    <details class="rs-section" data-section="fixes" open>
      <summary class="rs-section-summary">
        <span>3. Éléments fixes muraux (${fixes.length})</span>
      </summary>
      <div class="rs-section-body">
        <div class="rs-section-actions">
          <button type="button" class="rs-btn rs-btn-sm" data-action="add-fixe" data-fixe-type="porte">+ Porte</button>
          <button type="button" class="rs-btn rs-btn-sm" data-action="add-fixe" data-fixe-type="fenetre">+ Fenêtre</button>
          <button type="button" class="rs-btn rs-btn-sm" data-action="add-fixe" data-fixe-type="radiateur">+ Radiateur</button>
          <button type="button" class="rs-btn rs-btn-sm" data-action="add-fixe" data-fixe-type="colonne">+ Colonne</button>
        </div>
        <div class="rs-item-list">${cards}</div>
      </div>
    </details>`;
}

function _appBuildSemiFixesHtml(plan, state) {
  const items = plan.semi_fixes || [];
  const datalistId = 'rs-semi-fixe-types';
  const presetOpts = _appSemiFixeTypes
    .map((t) => `<option value="${_appEscapeHtml(t.value)}">${_appEscapeHtml(t.label)}</option>`)
    .join('');

  const cards = items.length === 0
    ? '<p class="rs-empty-hint">Aucun élément semi-fixe (prise fibre, électrique, eau, plafonnier).</p>'
    : items
      .map((sf) => {
        const isSel = _appIsSelected(state, 'semi_fixe', sf.id);
        const ancrage = sf.ancrage || (sf.mur ? 'mur' : 'coordonnees');

        let posFields = '';
        if (ancrage === 'mur') {
          const wallLen = _appWallLength(plan.piece, sf.mur || 'nord');
          const wallOpts = _appWalls
            .map((w) => `<option value="${w}"${(sf.mur || 'nord') === w ? ' selected' : ''}>${w}</option>`)
            .join('');
          posFields = `
            <div class="rs-grid-2">
              <label class="rs-field">
                <span class="rs-field-label">Mur</span>
                <select class="rs-select" data-entity="semi_fixe" data-id="${_appEscapeHtml(sf.id)}" data-prop="mur">${wallOpts}</select>
              </label>
              <label class="rs-field">
                <span class="rs-field-label">Offset (cm)</span>
                <input class="rs-input rs-input-mono" type="number" min="0" max="${wallLen}" value="${sf.offset ?? 0}" data-entity="semi_fixe" data-id="${_appEscapeHtml(sf.id)}" data-prop="offset" />
              </label>
            </div>`;
        } else {
          posFields = `
            <div class="rs-grid-2">
              <label class="rs-field">
                <span class="rs-field-label">X (cm)</span>
                <input class="rs-input rs-input-mono" type="number" min="0" max="${plan.piece.largeur}" value="${sf.x ?? 0}" data-entity="semi_fixe" data-id="${_appEscapeHtml(sf.id)}" data-prop="x" />
              </label>
              <label class="rs-field">
                <span class="rs-field-label">Y (cm)</span>
                <input class="rs-input rs-input-mono" type="number" min="0" max="${plan.piece.profondeur}" value="${sf.y ?? 0}" data-entity="semi_fixe" data-id="${_appEscapeHtml(sf.id)}" data-prop="y" />
              </label>
            </div>`;
        }

        return `
          <div class="rs-item-card${isSel ? ' is-selected' : ''}" data-card-kind="semi_fixe" data-card-id="${_appEscapeHtml(sf.id)}">
            <div class="rs-item-head">
              <button type="button" class="rs-item-title-btn" data-action="select-entity" data-kind="semi_fixe" data-id="${_appEscapeHtml(sf.id)}">
                <span data-card-title>${_appEscapeHtml(sf.nom || sf.id)}</span>
                <span class="rs-item-id-tag">${_appEscapeHtml(sf.id)}</span>
              </button>
              <div class="rs-item-controls">
                <button type="button" class="rs-btn rs-btn-sm" data-action="dup-semi-fixe" data-id="${_appEscapeHtml(sf.id)}">Dupl.</button>
                <button type="button" class="rs-btn rs-btn-sm rs-btn-danger" data-action="del-semi-fixe" data-id="${_appEscapeHtml(sf.id)}">Suppr.</button>
              </div>
            </div>
            <div class="rs-grid-3">
              <label class="rs-field">
                <span class="rs-field-label">Identifiant</span>
                <input class="rs-input rs-input-mono" type="text" value="${_appEscapeHtml(sf.id)}" data-entity="semi_fixe" data-id="${_appEscapeHtml(sf.id)}" data-prop="id" />
              </label>
              <label class="rs-field">
                <span class="rs-field-label">Type</span>
                <input class="rs-input rs-input-mono" type="text" list="${datalistId}" value="${_appEscapeHtml(sf.type || '')}" data-entity="semi_fixe" data-id="${_appEscapeHtml(sf.id)}" data-prop="type" placeholder="Ex. prise_fibre" />
              </label>
              <label class="rs-field">
                <span class="rs-field-label">Ancrage</span>
                <select class="rs-select" data-entity="semi_fixe" data-id="${_appEscapeHtml(sf.id)}" data-prop="ancrage">
                  <option value="mur"${ancrage === 'mur' ? ' selected' : ''}>Sur mur</option>
                  <option value="coordonnees"${ancrage === 'coordonnees' ? ' selected' : ''}>Coordonnées (x, y)</option>
                </select>
              </label>
            </div>
            <div class="rs-grid-2">
              <label class="rs-field">
                <span class="rs-field-label">Nom</span>
                <input class="rs-input" type="text" value="${_appEscapeHtml(sf.nom || '')}" data-entity="semi_fixe" data-id="${_appEscapeHtml(sf.id)}" data-prop="nom" />
              </label>
              <label class="rs-field">
                <span class="rs-field-label">Note</span>
                <input class="rs-input" type="text" value="${_appEscapeHtml(sf.note || '')}" data-entity="semi_fixe" data-id="${_appEscapeHtml(sf.id)}" data-prop="note" placeholder="Optionnel" />
              </label>
            </div>
            ${posFields}
            <div class="rs-check-row">
              <label class="rs-check-label">
                <input type="checkbox" data-entity="semi_fixe" data-id="${_appEscapeHtml(sf.id)}" data-prop="deplacable"${sf.deplacable ? ' checked' : ''} />
                <span>Déplaçable (préférence souple)</span>
              </label>
            </div>
          </div>`;
      })
      .join('');

  return `
    <details class="rs-section" data-section="semi_fixes" open>
      <summary class="rs-section-summary">
        <span>4. Éléments semi-fixes (${items.length})</span>
      </summary>
      <div class="rs-section-body">
        <datalist id="${datalistId}">${presetOpts}</datalist>
        <div class="rs-section-actions">
          <button type="button" class="rs-btn rs-btn-sm" data-action="add-semi-fixe">+ Ajouter un semi-fixe</button>
        </div>
        <div class="rs-item-list">${cards}</div>
      </div>
    </details>`;
}

function _appBuildFurnitureHtml(plan) {
  const meubles = plan.meubles || [];
  const presetOpts = FURNITURE_PRESETS
    .map((p) => `<option value="${_appEscapeHtml(p.id)}">${_appEscapeHtml(p.nom)}</option>`)
    .join('');

  const cards = meubles.length === 0
    ? '<p class="rs-empty-hint">Aucun meuble dans le catalogue. Choisissez un gabarit ou ajoutez un meuble personnalisé.</p>'
    : meubles
      .map((m) => {
        const rots = Array.isArray(m.rotations) ? m.rotations : [0, 90, 180, 270];
        const rotBoxes = _appValidRotations
          .map((deg) => `
            <label class="rs-check-label">
              <input type="checkbox" data-entity="meuble" data-id="${_appEscapeHtml(m.id)}" data-prop="rotations" data-rot="${deg}"${rots.includes(deg) ? ' checked' : ''} />
              <span>${deg}°</span>
            </label>`)
          .join('');

        return `
          <div class="rs-item-card" data-card-kind="meuble" data-card-id="${_appEscapeHtml(m.id)}">
            <div class="rs-item-head">
              <span class="rs-item-title-btn">
                <span data-card-title>${_appEscapeHtml(m.nom || m.id)}</span>
                <span class="rs-item-id-tag">${m.largeur}×${m.profondeur} cm</span>
              </span>
              <div class="rs-item-controls">
                <button type="button" class="rs-btn rs-btn-sm" data-action="dup-meuble" data-id="${_appEscapeHtml(m.id)}">Dupl.</button>
                <button type="button" class="rs-btn rs-btn-sm rs-btn-danger" data-action="del-meuble" data-id="${_appEscapeHtml(m.id)}">Suppr.</button>
              </div>
            </div>
            <div class="rs-grid-2">
              <label class="rs-field">
                <span class="rs-field-label">Identifiant</span>
                <input class="rs-input rs-input-mono" type="text" value="${_appEscapeHtml(m.id)}" data-entity="meuble" data-id="${_appEscapeHtml(m.id)}" data-prop="id" />
              </label>
              <label class="rs-field">
                <span class="rs-field-label">Nom</span>
                <input class="rs-input" type="text" value="${_appEscapeHtml(m.nom || '')}" data-entity="meuble" data-id="${_appEscapeHtml(m.id)}" data-prop="nom" />
              </label>
            </div>
            <div class="rs-grid-3">
              <label class="rs-field">
                <span class="rs-field-label">Largeur</span>
                <input class="rs-input rs-input-mono" type="number" min="1" max="1000" value="${m.largeur}" data-entity="meuble" data-id="${_appEscapeHtml(m.id)}" data-prop="largeur" />
              </label>
              <label class="rs-field">
                <span class="rs-field-label">Profond.</span>
                <input class="rs-input rs-input-mono" type="number" min="1" max="1000" value="${m.profondeur}" data-entity="meuble" data-id="${_appEscapeHtml(m.id)}" data-prop="profondeur" />
              </label>
              <label class="rs-field">
                <span class="rs-field-label">Hauteur</span>
                <input class="rs-input rs-input-mono" type="number" min="0" max="400" value="${m.hauteur ?? 75}" data-entity="meuble" data-id="${_appEscapeHtml(m.id)}" data-prop="hauteur" />
              </label>
            </div>
            <div class="rs-grid-2">
              <label class="rs-field">
                <span class="rs-field-label">Marge avant (cm)</span>
                <input class="rs-input rs-input-mono" type="number" min="0" max="300" value="${m.marge_avant ?? 0}" data-entity="meuble" data-id="${_appEscapeHtml(m.id)}" data-prop="marge_avant" />
              </label>
              <div class="rs-field">
                <span class="rs-field-label">Pose</span>
                <label class="rs-check-label" style="padding-top:5px">
                  <input type="checkbox" data-entity="meuble" data-id="${_appEscapeHtml(m.id)}" data-prop="au_sol"${m.au_sol ? ' checked' : ''} />
                  <span>Au sol (traversable)</span>
                </label>
              </div>
            </div>
            <div class="rs-field">
              <span class="rs-field-label">Rotations autorisées</span>
              <div class="rs-check-row">${rotBoxes}</div>
            </div>
            <label class="rs-field">
              <span class="rs-field-label">Préférence IA</span>
              <input class="rs-input" type="text" value="${_appEscapeHtml(m.preference || '')}" data-entity="meuble" data-id="${_appEscapeHtml(m.id)}" data-prop="preference" placeholder="Ex. Proche fenêtre, dos contre mur..." />
            </label>
          </div>`;
      })
      .join('');

  return `
    <details class="rs-section" data-section="meubles" open>
      <summary class="rs-section-summary">
        <span>5. Catalogue de meubles (${meubles.length})</span>
      </summary>
      <div class="rs-section-body">
        <div class="rs-preset-picker">
          <select class="rs-select" data-action="preset-select" aria-label="Gabarit de meuble">${presetOpts}</select>
          <button type="button" class="rs-btn rs-btn-primary rs-btn-sm" data-action="add-preset-furniture">+ Gabarit</button>
        </div>
        <div class="rs-section-actions">
          <button type="button" class="rs-btn rs-btn-sm" data-action="add-custom-furniture">+ Meuble personnalisé</button>
        </div>
        <div class="rs-item-list">${cards}</div>
      </div>
    </details>`;
}

function _appBuildBaseSidebarHtml(state) {
  const plan = state.activeProject.plan;
  return `
    <div class="rs-metrics-strip" data-region="metrics-strip">
      ${_appBuildMetricsHtml(plan)}
    </div>
    <details class="rs-section" data-section="piece" open>
      <summary class="rs-section-summary">
        <span>1. Pièce (${plan.piece.largeur} × ${plan.piece.profondeur} cm)</span>
      </summary>
      <div class="rs-section-body">
        <div class="rs-grid-2">
          <label class="rs-field">
            <span class="rs-field-label">Largeur X (cm)</span>
            <input class="rs-input rs-input-mono" type="number" min="50" max="5000" value="${plan.piece.largeur}" data-entity="piece" data-prop="largeur" />
          </label>
          <label class="rs-field">
            <span class="rs-field-label">Profondeur Y (cm)</span>
            <input class="rs-input rs-input-mono" type="number" min="50" max="5000" value="${plan.piece.profondeur}" data-entity="piece" data-prop="profondeur" />
          </label>
        </div>
      </div>
    </details>
    ${_appBuildZonesHtml(plan, state)}
    ${_appBuildFixesHtml(plan, state)}
    ${_appBuildSemiFixesHtml(plan, state)}
    ${_appBuildFurnitureHtml(plan)}`;
}

function _appBuildToolbarHtml(state) {
  const layers = state.layers;
  const defs = [
    { key: 'grid', label: 'Grille (10/50 cm)' },
    { key: 'dimensions', label: 'Cotations' },
    { key: 'clearances', label: 'Débattements & thermique' },
    { key: 'semiFixed', label: 'Semi-fixes' },
  ];
  const checkboxes = defs
    .map((d) => `<label class="rs-check-label"><input type="checkbox" data-layer-toggle="${d.key}"${layers[d.key] ? ' checked' : ''} /><span>${_appEscapeHtml(d.label)}</span></label>`)
    .join('');

  return `
    <div class="rs-layers-group">${checkboxes}</div>
    <div class="rs-export-group">
      <button type="button" class="rs-btn" data-action="export-base-svg">Télécharger SVG</button>
      <button type="button" class="rs-btn" data-action="export-base-png">Télécharger PNG</button>
      <button type="button" class="rs-btn" data-action="print-plan">Imprimer (A4)</button>
    </div>`;
}

function _appBuildFooterHtml(state) {
  const sel = state.selected;
  const plan = state.activeProject.plan;
  let selectionText = 'Cliquez sur un élément du plan pour le sélectionner ou faites-le glisser pour ajuster sa position.';
  if (sel) {
    if (sel.kind === 'fixe') {
      const f = plan.fixes.find((item) => item.id === sel.id);
      if (f) {
        selectionText = `Fixe sélectionné : ${f.nom || f.id} — mur ${f.mur}, offset ${f.offset} cm, largeur ${f.largeur} cm`;
      }
    } else if (sel.kind === 'semi_fixe') {
      const sf = plan.semi_fixes.find((item) => item.id === sel.id);
      if (sf) {
        const pos = (sf.ancrage || (sf.mur ? 'mur' : 'coordonnees')) === 'mur'
          ? `mur ${sf.mur}, offset ${sf.offset} cm`
          : `x=${sf.x} cm, y=${sf.y} cm`;
        selectionText = `Semi-fixe sélectionné : ${sf.nom || sf.id} (${pos})`;
      }
    } else if (sel.kind === 'zone_interdite') {
      const z = plan.zones_interdites.find((item) => item.id === sel.id);
      if (z) {
        selectionText = `Zone interdite sélectionnée : ${z.nom || z.id} — x=${z.x}, y=${z.y}, ${z.largeur}×${z.profondeur} cm`;
      }
    }
  }

  return `
    <span data-region="selection-readout">${_appEscapeHtml(selectionText)}</span>
    <div class="rs-legend">
      <span class="rs-legend-item"><i class="rs-swatch rs-swatch-forbidden"></i> Zone interdite</span>
      <span class="rs-legend-item"><i class="rs-swatch rs-swatch-opening"></i> Porte / Fenêtre</span>
      <span class="rs-legend-item"><i class="rs-swatch rs-swatch-radiator"></i> Radiateur</span>
      <span class="rs-legend-item"><i class="rs-swatch rs-swatch-semifixed"></i> Semi-fixe</span>
    </div>`;
}

const _appMaxUndoSteps = 50;

function _appStatusBadgeInfo(status) {
  if (status === 'valide') return { label: 'Valide', cls: 'is-valid' };
  if (status === 'avertissements') return { label: 'Avertissements', cls: 'is-warning' };
  if (status === 'invalide') return { label: 'Invalide', cls: 'is-invalid' };
  return { label: 'Non évaluée', cls: 'is-neutral' };
}

function _appBuildAiImportStatusHtml(state) {
  const res = state.aiExport?.lastImportResult;
  if (!res) {
    return '<p class="rs-empty-hint">Collez la réponse JSON renvoyée par votre IA puis cliquez sur « Importer les variantes ».</p>';
  }

  const blocks = [];
  if (Array.isArray(res.errors) && res.errors.length > 0) {
    const items = res.errors.map((e) => `<li>${_appEscapeHtml(e)}</li>`).join('');
    blocks.push(`
      <div class="rs-alert is-error" role="alert">
        <strong>Erreurs d'import (${res.errors.length})</strong>
        <ul class="rs-alert-list">${items}</ul>
      </div>`);
  }

  if (Array.isArray(res.warnings) && res.warnings.length > 0) {
    const items = res.warnings.map((w) => `<li>${_appEscapeHtml(w)}</li>`).join('');
    blocks.push(`
      <div class="rs-alert is-warning">
        <strong>Avertissements (${res.warnings.length})</strong>
        <ul class="rs-alert-list">${items}</ul>
      </div>`);
  }

  if (res.ok) {
    const plan = state.activeProject.plan;
    const loadedItems = (state.activeProject.variantes || []).map((v, idx) => {
      const report = validateVariant(plan, v);
      const badge = _appStatusBadgeInfo(report.status);
      return `
        <li class="rs-import-variant-item">
          <span><strong>${_appEscapeHtml(v.nom || `Variante ${idx + 1}`)}</strong> (${(v.placements || []).length} meuble(s))</span>
          <span class="rs-status-pill ${badge.cls}">${_appEscapeHtml(badge.label)} · ${report.score}/100</span>
        </li>`;
    }).join('');
    blocks.push(`
      <div class="rs-alert is-success">
        <strong>${res.variants.length} variante(s) importée(s) et enregistrée(s)</strong>
        <ul class="rs-import-variant-list">${loadedItems}</ul>
        <div class="rs-section-actions" style="margin-top:8px">
          <button type="button" class="rs-btn rs-btn-primary rs-btn-sm" data-action="switch-view" data-view-target="variants">Ouvrir Variantes &amp; Validation →</button>
        </div>
      </div>`);
  }

  return blocks.join('');
}

function _appBuildAiSlotHtml(state) {
  const plan = state.activeProject.plan;
  const ai = state.aiExport || { nbVariantes: 3, userInstruction: '', rawResponse: '' };
  const promptText = buildInitialPrompt(plan, {
    nbVariantes: ai.nbVariantes,
    userInstruction: ai.userInstruction,
  });
  const noFurnitureWarn = plan.meubles.length === 0
    ? '<div class="rs-alert is-warning">Votre catalogue de meubles est vide. Ajoutez des meubles dans « Plan de base » avant d\'interroger l\'IA.</div>'
    : '';
  const nbOpts = [1, 2, 3, 4, 5, 6]
    .map((n) => `<option value="${n}"${ai.nbVariantes === n ? ' selected' : ''}>${n} variante${n > 1 ? 's' : ''}</option>`)
    .join('');

  return `
    <div class="rs-ai-layout" data-slot="ai-view">
      <section class="rs-panel">
        <div class="rs-panel-head">
          <div>
            <h2>1. Paquet IA (Export)</h2>
            <p class="rs-panel-sub">
              Projet : <strong>${_appEscapeHtml(state.activeProject.nom)}</strong> —
              ${plan.piece.largeur} × ${plan.piece.profondeur} cm · ${plan.meubles.length} meuble(s)
            </p>
          </div>
          <div class="rs-export-group">
            <button type="button" class="rs-btn rs-btn-sm" data-action="export-base-svg">Télécharger SVG</button>
            <button type="button" class="rs-btn rs-btn-sm" data-action="export-base-png">Télécharger PNG</button>
          </div>
        </div>
        ${noFurnitureWarn}
        <div class="rs-grid-2">
          <label class="rs-field">
            <span class="rs-field-label">Nombre de variantes souhaitées</span>
            <select class="rs-select" data-ai-field="nbVariantes">${nbOpts}</select>
          </label>
          <div class="rs-field" style="justify-content:flex-end">
            <button type="button" class="rs-btn rs-btn-primary" data-action="copy-initial-prompt">Copier le paquet IA</button>
          </div>
        </div>
        <label class="rs-field">
          <span class="rs-field-label">Consigne libre (optionnelle)</span>
          <textarea class="rs-textarea" rows="3" data-ai-field="userInstruction" placeholder="Ex. : priorité au télétravail sous la fenêtre, passage confortable vers le salon...">${_appEscapeHtml(ai.userInstruction || '')}</textarea>
        </label>
        <div class="rs-field">
          <span class="rs-field-label">Aperçu du paquet IA généré (prompt + RoomSpecInput JSON)</span>
          <pre class="rs-prompt-preview" data-region="ai-prompt-preview">${_appEscapeHtml(promptText)}</pre>
        </div>
      </section>
      <section class="rs-panel">
        <div class="rs-panel-head">
          <div>
            <h2>2. Réponse IA (Import JSON)</h2>
            <p class="rs-panel-sub">Collez la réponse complète de l'IA (bloc <code>\`\`\`json</code> ou texte mixte acceptés).</p>
          </div>
        </div>
        <label class="rs-field">
          <span class="rs-field-label">JSON renvoyé par l'IA</span>
          <textarea class="rs-textarea rs-input-mono" rows="12" data-ai-field="rawResponse" placeholder='{"variantes": [{"nom": "Variante A", "placements": [...]}]}'>${_appEscapeHtml(ai.rawResponse || '')}</textarea>
        </label>
        <div class="rs-section-actions">
          <button type="button" class="rs-btn rs-btn-primary" data-action="import-ai-response">Importer les variantes</button>
          <button type="button" class="rs-btn" data-action="clear-ai-response">Effacer</button>
        </div>
        <div class="rs-import-status" data-region="ai-import-status">
          ${_appBuildAiImportStatusHtml(state)}
        </div>
      </section>
    </div>`;
}

function _appDoesGaugeCollide(plan, variant, gauge) {
  if (!plan || !gauge) return false;
  const W = plan.piece.largeur;
  const H = plan.piece.profondeur;
  const gx = Number(gauge.x);
  const gy = Number(gauge.y);
  const r = (gauge.diameter === 90 ? 90 : 70) / 2;
  if (!Number.isFinite(gx) || !Number.isFinite(gy)) return false;

  if (gx < r - 1e-6 || gy < r - 1e-6 || gx > W - r + 1e-6 || gy > H - r + 1e-6) {
    return true;
  }
  const circle = { cx: gx, cy: gy, r };
  for (const z of plan.zones_interdites || []) {
    if (intersectCircleRect(circle, { x: z.x, y: z.y, w: z.largeur, h: z.profondeur })) {
      return true;
    }
  }
  for (const fix of plan.fixes || []) {
    const geom = getFixedGeometry(plan.piece, fix);
    if (geom.bodyRect && intersectCircleRect(circle, geom.bodyRect)) {
      return true;
    }
  }
  const byId = new Map((plan.meubles || []).map((m) => [m.id, m]));
  for (const p of variant?.placements || []) {
    const meuble = byId.get(p.id);
    if (!meuble || meuble.au_sol) continue;
    const solid = getFurnitureBoxes(meuble, p).solid;
    if (intersectCircleRect(circle, solid)) {
      return true;
    }
  }
  return false;
}

function _appGetActiveVariantIndex(project) {
  const list = project?.variantes || [];
  if (list.length === 0) return 0;
  const idx = Number.isInteger(project.active_variant_index) ? project.active_variant_index : 0;
  return Math.max(0, Math.min(idx, list.length - 1));
}

function _appRenderVariantSvg(state, overrideOpts = {}) {
  const plan = state.activeProject.plan;
  const variants = state.activeProject.variantes || [];
  const idx = _appGetActiveVariantIndex(state.activeProject);
  const variant = variants[idx] || null;
  if (!variant) return _appRenderBaseSvg(state);
  const report = overrideOpts.validationReport || validateVariant(plan, variant);
  const vv = state.variantsView;
  const gaugeEnabled = Boolean(state.layers.gauge && vv.gauge.enabled !== false);
  const showGaugeLayer = Boolean(gaugeEnabled || vv.rulerActive || vv.ruler);

  return renderPlanSvg(plan, {
    variant,
    validationReport: report,
    layers: {
      ...state.layers,
      gauge: showGaugeLayer,
    },
    selected: vv.selectedFurnitureId ? { kind: 'meuble', id: vv.selectedFurnitureId } : null,
    highlightedIssueIndex: vv.highlightedIssueIndex,
    gauge: {
      ...vv.gauge,
      enabled: gaugeEnabled,
      collides: _appDoesGaugeCollide(plan, variant, vv.gauge),
    },
    ruler: vv.ruler,
    ...overrideOpts,
  });
}

function _appRenderComparisonSvg(state, overrideOpts = {}) {
  const plan = state.activeProject.plan;
  const variants = state.activeProject.variantes || [];
  const reports = variants.map((v) => validateVariant(plan, v));
  const activeIdx = _appGetActiveVariantIndex(state.activeProject);
  return renderComparisonSvg(plan, variants, reports, {
    activeVariantIndex: activeIdx,
    layers: {
      ...state.layers,
      gauge: false,
    },
    ...overrideOpts,
  });
}

function _appBuildVariantTabsBarHtml(state) {
  const plan = state.activeProject.plan;
  const variants = state.activeProject.variantes || [];
  const activeIdx = _appGetActiveVariantIndex(state.activeProject);
  const mode = state.variantsView.displayMode;

  const variantTabs = variants
    .map((v, idx) => {
      const rep = validateVariant(plan, v);
      const badge = _appStatusBadgeInfo(rep.status);
      const isAct = idx === activeIdx;
      return `
        <button type="button" class="rs-variant-tab${isAct ? ' is-active' : ''}" data-action="select-variant" data-variant-index="${idx}" aria-pressed="${isAct}">
          <span class="rs-variant-tab-name">${_appEscapeHtml(v.nom || `Variante ${idx + 1}`)}</span>
          <span class="rs-status-pill ${badge.cls}">${_appEscapeHtml(badge.label)} · ${rep.score}/100</span>
        </button>`;
    })
    .join('');

  return `
    <div class="rs-variant-tabs-bar no-print" data-region="variant-tabs">
      <div class="rs-variant-tabs-list">${variantTabs}</div>
      <div class="rs-mode-toggle" role="group" aria-label="Mode d'affichage des variantes">
        <button type="button" class="rs-btn rs-btn-sm${mode === 'tabs' ? ' rs-btn-primary' : ''}" data-action="set-variant-mode" data-variant-mode="tabs">Onglets</button>
        <button type="button" class="rs-btn rs-btn-sm${mode === 'comparison' ? ' rs-btn-primary' : ''}" data-action="set-variant-mode" data-variant-mode="comparison">Côte à côte</button>
      </div>
    </div>`;
}

function _appBuildVariantToolbarHtml(state, hist) {
  const mode = state.variantsView.displayMode;
  const layers = state.layers;
  const defs = mode === 'comparison'
    ? [
      { key: 'grid', label: 'Grille' },
      { key: 'dimensions', label: 'Cotations' },
      { key: 'clearances', label: 'Débattements' },
      { key: 'frontMargins', label: 'Marges avant' },
      { key: 'semiFixed', label: 'Semi-fixes' },
      { key: 'conflicts', label: 'Conflits' },
    ]
    : [
      { key: 'grid', label: 'Grille (10/50 cm)' },
      { key: 'dimensions', label: 'Cotations' },
      { key: 'clearances', label: 'Débattements' },
      { key: 'frontMargins', label: 'Marges avant' },
      { key: 'semiFixed', label: 'Semi-fixes' },
      { key: 'conflicts', label: 'Conflits' },
      { key: 'gauge', label: 'Jauge de passage (70/90 cm)' },
    ];
  const checkboxes = defs
    .map((d) => `<label class="rs-check-label"><input type="checkbox" data-layer-toggle="${d.key}"${layers[d.key] ? ' checked' : ''} /><span>${_appEscapeHtml(d.label)}</span></label>`)
    .join('');

  const exportButtons = mode === 'comparison'
    ? `
      <button type="button" class="rs-btn" data-action="export-comparison-svg">Télécharger SVG</button>
      <button type="button" class="rs-btn" data-action="export-comparison-png">Télécharger PNG</button>
      <button type="button" class="rs-btn" data-action="print-plan">Imprimer (A4)</button>`
    : `
      <button type="button" class="rs-btn" data-action="export-variant-svg">Télécharger SVG</button>
      <button type="button" class="rs-btn" data-action="export-variant-png">Télécharger PNG</button>
      <button type="button" class="rs-btn" data-action="print-plan">Imprimer (A4)</button>`;

  let interactiveTools = '';
  if (mode === 'tabs') {
    const vv = state.variantsView;
    const canUndo = Boolean(hist?.undo?.length);
    const canRedo = Boolean(hist?.redo?.length);
    interactiveTools = `
      <div class="rs-variant-controls-row">
        <div class="rs-tool-cluster">
          <button type="button" class="rs-btn rs-btn-sm" data-action="variant-undo"${canUndo ? '' : ' disabled'} title="Annuler (Ctrl+Z)">↶ Annuler</button>
          <button type="button" class="rs-btn rs-btn-sm" data-action="variant-redo"${canRedo ? '' : ' disabled'} title="Rétablir (Ctrl+Y)">↷ Rétablir</button>
          <button type="button" class="rs-btn rs-btn-sm" data-action="variant-reset-snapshot">Réinitialiser à l'import IA</button>
        </div>
        <div class="rs-tool-cluster">
          <label class="rs-check-label">
            <input type="checkbox" data-snap-toggle="enabled"${vv.snap.enabled ? ' checked' : ''} />
            <span>Aimantation (≤ 6 cm)</span>
          </label>
          <select class="rs-select rs-select-compact" aria-label="Pas de grille" data-snap-grid>
            <option value="1"${vv.snap.gridStep === 1 ? ' selected' : ''}>Grille 1 cm</option>
            <option value="5"${vv.snap.gridStep === 5 ? ' selected' : ''}>Grille 5 cm</option>
          </select>
        </div>
        <div class="rs-tool-cluster">
          <button type="button" class="rs-btn rs-btn-sm${vv.gauge.diameter === 70 && state.layers.gauge ? ' rs-btn-primary' : ''}" data-action="set-gauge-diameter" data-diameter="70">Ø 70 cm</button>
          <button type="button" class="rs-btn rs-btn-sm${vv.gauge.diameter === 90 && state.layers.gauge ? ' rs-btn-primary' : ''}" data-action="set-gauge-diameter" data-diameter="90">Ø 90 cm</button>
          <button type="button" class="rs-btn rs-btn-sm${vv.rulerActive ? ' rs-btn-primary' : ''}" data-action="toggle-ruler">Règle 2 pts</button>
          ${vv.ruler ? '<button type="button" class="rs-btn rs-btn-sm" data-action="clear-ruler">Effacer règle</button>' : ''}
        </div>
      </div>`;
  }

  return `
    <div class="rs-toolbar-top">
      <div class="rs-layers-group">${checkboxes}</div>
      <div class="rs-export-group">${exportButtons}</div>
    </div>
    ${interactiveTools}`;
}

const _appHandledKeyEvents = typeof WeakSet !== 'undefined' ? new WeakSet() : null;

function _appComputeSnapPosition(plan, variant, furnitureId, rawX, rawY, snapOpts) {
  const rx = Math.round(Number(rawX));
  const ry = Math.round(Number(rawY));
  if (!snapOpts || !snapOpts.enabled) {
    return { x: rx, y: ry };
  }

  const meuble = (plan.meubles || []).find((m) => m && m.id === furnitureId);
  const placement = (variant?.placements || []).find((p) => p && p.id === furnitureId);
  if (!meuble || !placement) {
    return { x: rx, y: ry };
  }

  const solid = getFurnitureBoxes(meuble, placement).solid;
  const w = solid.w;
  const h = solid.h;
  const W = plan.piece.largeur;
  const H = plan.piece.profondeur;
  const threshold = 6;
  const gridStep = snapOpts.gridStep === 5 ? 5 : 1;

  const xTargets = [0, W - w];
  const yTargets = [0, H - h];

  const pushRectEdges = (rect) => {
    if (!rect) return;
    xTargets.push(rect.x, rect.x + rect.w, rect.x - w, rect.x + rect.w - w);
    yTargets.push(rect.y, rect.y + rect.h, rect.y - h, rect.y + rect.h - h);
  };

  for (const z of plan.zones_interdites || []) {
    pushRectEdges({ x: z.x, y: z.y, w: z.largeur, h: z.profondeur });
  }
  for (const fix of plan.fixes || []) {
    const geom = getFixedGeometry(plan.piece, fix);
    if (geom.bodyRect) pushRectEdges(geom.bodyRect);
  }
  const byId = new Map((plan.meubles || []).map((m) => [m.id, m]));
  for (const other of variant?.placements || []) {
    if (!other || other.id === furnitureId) continue;
    const om = byId.get(other.id);
    if (!om) continue;
    pushRectEdges(getFurnitureBoxes(om, other).solid);
  }

  const snapAxis = (rawVal, targets) => {
    let bestTarget = null;
    let bestDist = Infinity;
    for (const target of targets) {
      const dist = Math.abs(rawVal - target);
      if (dist <= threshold && dist < bestDist) {
        bestDist = dist;
        bestTarget = target;
      }
    }
    if (bestTarget !== null) return Math.round(bestTarget);
    return Math.round(rawVal / gridStep) * gridStep;
  };

  return {
    x: snapAxis(rawX, xTargets),
    y: snapAxis(rawY, yTargets),
  };
}

function _appBuildVariantValidationCardHtml(state) {
  const plan = state.activeProject.plan;
  const variants = state.activeProject.variantes || [];
  const activeIdx = _appGetActiveVariantIndex(state.activeProject);
  const variant = variants[activeIdx];
  if (!variant) return '';

  const report = validateVariant(plan, variant);
  const badge = _appStatusBadgeInfo(report.status);
  const vv = state.variantsView;
  const hiIdx = vv.highlightedIssueIndex;

  const goulotText = report.metrics.plus_petit_goulot_cm !== null
    ? `${report.metrics.plus_petit_goulot_cm} cm`
    : 'Aucun (< 70 cm)';

  const breakdownItems = report.scoreBreakdown.length === 0
    ? '<p class="rs-empty-hint">Aucune pénalité appliquée.</p>'
    : `<ul class="rs-breakdown-list">${report.scoreBreakdown.map((b) => `
      <li class="rs-breakdown-item">
        <span>${_appEscapeHtml(b.label)}</span>
        <strong class="rs-delta">${b.delta}</strong>
      </li>`).join('')}</ul>`;

  const issuesHtml = report.issues.length === 0
    ? '<p class="rs-empty-hint">Aucun conflit ou avertissement géométrique détecté.</p>'
    : `<div class="rs-issue-list">${report.issues.map((issue, idx) => {
      const isErr = issue.severity === 'error';
      const isHi = hiIdx === idx;
      return `
        <button type="button" class="rs-issue-btn ${isErr ? 'is-error' : 'is-warning'}${isHi ? ' is-highlighted' : ''}" data-action="highlight-issue" data-issue-index="${idx}">
          <span class="rs-issue-tag">${isErr ? 'BLOQUANT' : 'AVERT.'}</span>
          <span class="rs-issue-msg">${_appEscapeHtml(issue.message)}</span>
        </button>`;
    }).join('')}</div>`;

  const ceilingHint = report.errorCount > 0
    ? '<div class="rs-score-cap-note">Plafonné à 49/100 tant qu\'une erreur bloquante subsiste.</div>'
    : '';

  return `
    <div class="rs-validation-head">
      <div>
        <span class="rs-status-pill ${badge.cls}">${_appEscapeHtml(badge.label)}</span>
        <div class="rs-validation-counts">${report.errorCount} erreur(s) bloquante(s) · ${report.warningCount} avertissement(s)</div>
      </div>
      <div class="rs-score-box">
        <span class="rs-score-num">${report.score}/100</span>
      </div>
    </div>
    ${ceilingHint}
    <div class="rs-metrics-strip rs-metrics-strip-compact">
      <div class="rs-metric">
        <span class="rs-metric-label">Surface utile</span>
        <span class="rs-metric-value">${_appFormatAreaM2(report.metrics.surface_utile_cm2)} m²</span>
      </div>
      <div class="rs-metric">
        <span class="rs-metric-label">Surface libre</span>
        <span class="rs-metric-value">${report.metrics.surface_libre_pct} %</span>
      </div>
      <div class="rs-metric">
        <span class="rs-metric-label">Plus petit goulot</span>
        <span class="rs-metric-value">${_appEscapeHtml(goulotText)}</span>
      </div>
    </div>
    <details class="rs-subdetails" open>
      <summary class="rs-subdetails-summary">Détail du score (${report.scoreBreakdown.length})</summary>
      ${breakdownItems}
    </details>
    <details class="rs-subdetails" open>
      <summary class="rs-subdetails-summary">Conflits &amp; goulots (${report.issues.length}) — cliquer pour localiser</summary>
      ${issuesHtml}
    </details>`;
}

function _appBuildVariantInspectorHtml(state) {
  const plan = state.activeProject.plan;
  const variants = state.activeProject.variantes || [];
  const variant = variants[_appGetActiveVariantIndex(state.activeProject)];
  const selId = state.variantsView.selectedFurnitureId;

  if (!variant || !selId) {
    return `
      <div class="rs-inspector-head">
        <strong>Inspecteur rapide</strong>
      </div>
      <p class="rs-empty-hint">Cliquez sur un meuble sur le plan pour l'inspecter, le déplacer (flèches ±1 cm / Shift ±5 cm) ou le pivoter (R / Shift+R).</p>`;
  }

  const meuble = (plan.meubles || []).find((m) => m && m.id === selId);
  const placement = (variant.placements || []).find((p) => p && p.id === selId);
  if (!meuble || !placement) {
    return `
      <div class="rs-inspector-head">
        <strong>Inspecteur rapide</strong>
      </div>
      <p class="rs-empty-hint">Ce meuble n'est pas présent dans les placements de cette variante.</p>`;
  }

  const allowedRots = Array.isArray(meuble.rotations) && meuble.rotations.length > 0
    ? meuble.rotations
    : _appValidRotations;
  const rotOpts = _appValidRotations
    .map((deg) => {
      const allowed = allowedRots.includes(deg);
      const tag = allowed ? `${deg}° → ${CANONICAL_FACE_AVANT[deg]}` : `${deg}° (non autorisée)`;
      return `<option value="${deg}"${placement.rotation === deg ? ' selected' : ''}>${_appEscapeHtml(tag)}</option>`;
    })
    .join('');

  return `
    <div class="rs-inspector-head">
      <div>
        <strong>${_appEscapeHtml(meuble.nom || meuble.id)}</strong>
        <div class="rs-item-id-tag">${meuble.largeur}×${meuble.profondeur} cm · h=${meuble.hauteur ?? 75} cm${meuble.au_sol ? ' · au sol' : ''}</div>
      </div>
    </div>
    <div class="rs-grid-2">
      <label class="rs-field">
        <span class="rs-field-label">X (cm)</span>
        <input class="rs-input rs-input-mono" type="number" value="${placement.x}" data-variant-inspector="x" data-id="${_appEscapeHtml(selId)}" />
      </label>
      <label class="rs-field">
        <span class="rs-field-label">Y (cm)</span>
        <input class="rs-input rs-input-mono" type="number" value="${placement.y}" data-variant-inspector="y" data-id="${_appEscapeHtml(selId)}" />
      </label>
    </div>
    <div class="rs-grid-2">
      <label class="rs-field">
        <span class="rs-field-label">Rotation / Face avant</span>
        <select class="rs-select" data-variant-inspector="rotation" data-id="${_appEscapeHtml(selId)}">${rotOpts}</select>
      </label>
      <div class="rs-field" style="justify-content:flex-end">
        <div class="rs-section-actions">
          <button type="button" class="rs-btn rs-btn-sm" data-action="variant-rotate" data-id="${_appEscapeHtml(selId)}" title="Rotation autorisée suivante (R)">Pivoter (R)</button>
          <button type="button" class="rs-btn rs-btn-sm" data-action="variant-rotate-force" data-id="${_appEscapeHtml(selId)}" title="Forcer +90° (Shift+R)">+90° forcé</button>
        </div>
      </div>
    </div>`;
}

function _appBuildVariantRelanceHtml(state) {
  const instr = state.variantsView?.refinementInstruction || '';
  return `
    <div class="rs-relance-box">
      <strong>Boucle de relance IA</strong>
      <p class="rs-panel-sub">Copie les placements actuels (retouches manuelles incluses) avec les mesures exactes en cm.</p>
      <div class="rs-section-actions">
        <button type="button" class="rs-btn rs-btn-primary rs-btn-sm" data-action="copy-correction-prompt">Copier relance corrections</button>
      </div>
      <label class="rs-field" style="margin-top:8px">
        <span class="rs-field-label">Consigne libre pour affinage</span>
        <textarea class="rs-textarea" rows="2" data-variant-field="refinementInstruction" placeholder="Ex. : garde le bureau ici mais propose 2 options pour le coin lecture...">${_appEscapeHtml(instr)}</textarea>
      </label>
      <div class="rs-section-actions">
        <button type="button" class="rs-btn rs-btn-sm" data-action="copy-refinement-prompt">Copier relance d'affinage</button>
      </div>
    </div>`;
}

function _appBuildVariantPanelHtml(state) {
  const variants = state.activeProject.variantes || [];
  const activeIdx = _appGetActiveVariantIndex(state.activeProject);
  const variant = variants[activeIdx];
  if (!variant) return '';

  const strengthsHtml = Array.isArray(variant.points_forts) && variant.points_forts.length > 0
    ? `<ul class="rs-notes-list">${variant.points_forts.map((t) => `<li>${_appEscapeHtml(t)}</li>`).join('')}</ul>`
    : '<p class="rs-empty-hint">Aucun point fort renseigné.</p>';

  const tradeoffsHtml = Array.isArray(variant.compromis) && variant.compromis.length > 0
    ? `<ul class="rs-notes-list">${variant.compromis.map((t) => `<li>${_appEscapeHtml(t)}</li>`).join('')}</ul>`
    : '<p class="rs-empty-hint">Aucun compromis renseigné.</p>';

  return `
    <div class="rs-panel rs-validation-card" data-region="variant-validation">
      ${_appBuildVariantValidationCardHtml(state)}
    </div>

    <div class="rs-panel" data-region="variant-inspector">
      ${_appBuildVariantInspectorHtml(state)}
    </div>

    <div class="rs-panel" data-region="variant-notes">
      <details class="rs-subdetails" open>
        <summary class="rs-subdetails-summary">Points forts (${(variant.points_forts || []).length})</summary>
        ${strengthsHtml}
      </details>
      <details class="rs-subdetails" open>
        <summary class="rs-subdetails-summary">Compromis (${(variant.compromis || []).length})</summary>
        ${tradeoffsHtml}
      </details>
    </div>

    <div class="rs-panel" data-region="variant-relance">
      ${_appBuildVariantRelanceHtml(state)}
    </div>`;
}

function _appBuildVariantFooterHtml(state) {
  const vv = state.variantsView;
  if (vv.displayMode === 'comparison') {
    return '<span>Vue comparative côte à côte à échelle synchronisée. Cliquez sur une carte pour basculer en édition détaillée.</span>';
  }
  const plan = state.activeProject.plan;
  const variant = (state.activeProject.variantes || [])[_appGetActiveVariantIndex(state.activeProject)];
  let text = 'Cliquez sur un meuble pour le déplacer (glisser-déposer ou flèches ±1 cm / Shift ±5 cm) ou pivoter (R / Shift+R).';
  if (vv.ruler) {
    const dist = Math.round(Math.hypot(vv.ruler.x2 - vv.ruler.x1, vv.ruler.y2 - vv.ruler.y1));
    text = `Règle : ${dist} cm — de (${Math.round(vv.ruler.x1)}, ${Math.round(vv.ruler.y1)}) à (${Math.round(vv.ruler.x2)}, ${Math.round(vv.ruler.y2)}).`;
  } else {
    if (vv.selectedFurnitureId && variant) {
      const meuble = (plan.meubles || []).find((m) => m.id === vv.selectedFurnitureId);
      const placement = (variant.placements || []).find((p) => p.id === vv.selectedFurnitureId);
      if (meuble && placement) {
        text = `Meuble sélectionné : ${meuble.nom || meuble.id} — x=${placement.x} cm, y=${placement.y} cm, rot=${placement.rotation}° (${placement.face_avant || CANONICAL_FACE_AVANT[placement.rotation] || '?'})`;
      }
    }
    if (state.layers.gauge && vv.gauge.enabled !== false) {
      const collides = _appDoesGaugeCollide(plan, variant, vv.gauge);
      const gaugeNote = `Jauge Ø ${vv.gauge.diameter} cm (${vv.gauge.x}, ${vv.gauge.y}) : ${collides ? 'collision solide' : 'passage libre'}`;
      text = vv.selectedFurnitureId ? `${text} · ${gaugeNote}` : gaugeNote;
    }
  }
  return `
    <span data-region="variant-selection-readout">${_appEscapeHtml(text)}</span>
    <div class="rs-legend">
      <span class="rs-legend-item"><i class="rs-swatch rs-swatch-front"></i> Marge avant</span>
      <span class="rs-legend-item"><i class="rs-swatch rs-swatch-error"></i> Bloquant</span>
      <span class="rs-legend-item"><i class="rs-swatch rs-swatch-warning"></i> Avert. / Goulot</span>
    </div>`;
}

function _appBuildVariantsSlotHtml(state, hist) {
  const variants = state.activeProject.variantes || [];
  if (variants.length === 0) {
    return `
      <div class="rs-slot-card" data-slot="variants-view">
        <h2>Variantes &amp; Validation</h2>
        <p class="rs-empty-hint">Aucune variante importée pour ce projet. Générez un paquet IA et importez la réponse JSON.</p>
        <div class="rs-section-actions" style="justify-content:center;margin-top:12px">
          <button type="button" class="rs-btn rs-btn-primary" data-action="switch-view" data-view-target="ai">Aller à Export &amp; Import IA</button>
        </div>
      </div>`;
  }

  const mode = state.variantsView.displayMode;
  const tabsBar = _appBuildVariantTabsBarHtml(state);
  const toolbarHtml = _appBuildVariantToolbarHtml(state, hist);
  const footerHtml = _appBuildVariantFooterHtml(state);

  if (mode === 'comparison') {
    const compSvg = _appRenderComparisonSvg(state);
    return `
      <div class="rs-variants-shell" data-slot="variants-view">
        ${tabsBar}
        <div class="rs-stage-toolbar no-print" data-region="variant-toolbar">${toolbarHtml}</div>
        <div class="rs-svg-frame">
          <div class="rs-svg-stage" data-region="variant-stage" data-svg-stage="comparison">${compSvg}</div>
        </div>
        <div class="rs-stage-footer" data-region="variant-footer">${footerHtml}</div>
      </div>`;
  }

  const varSvg = _appRenderVariantSvg(state);
  const panelHtml = _appBuildVariantPanelHtml(state);
  return `
    <div class="rs-variants-shell" data-slot="variants-view">
      ${tabsBar}
      <div class="rs-workspace">
        <aside class="rs-sidebar rs-variants-sidebar no-print" data-region="variant-panel">${panelHtml}</aside>
        <div class="rs-stage-column">
          <div class="rs-stage-toolbar no-print" data-region="variant-toolbar">${toolbarHtml}</div>
          <div class="rs-svg-frame">
            <div class="rs-svg-stage" data-region="variant-stage" data-svg-stage="variants"${state.variantsView.rulerActive ? ' data-ruler-active="true"' : ''}>${varSvg}</div>
          </div>
          <div class="rs-stage-footer" data-region="variant-footer">${footerHtml}</div>
        </div>
      </div>
    </div>`;
}

function _appRenderBaseSvg(state) {
  return renderPlanSvg(state.activeProject.plan, {
    layers: {
      ...state.layers,
      frontMargins: false,
      conflicts: false,
      gauge: false,
    },
    selected: state.selected,
  });
}

function _appBuildFullHtml(state, activeHist = null) {
  const proj = state.activeProject;
  const svgHtml = _appRenderBaseSvg(state);
  const feedbackHtml = _appBuildFeedbackHtml(state);

  return `
    <header class="rs-header no-print" data-region="header">${_appBuildHeaderHtml(state)}</header>
    <nav class="rs-nav-bar no-print" data-region="nav">${_appBuildNavHtml(state)}</nav>
    <div class="rs-toast-region no-print" data-region="feedback">${feedbackHtml}</div>
    <main class="rs-main">
      <div class="rs-print-only" data-region="print-header">
        <strong>${_appEscapeHtml(proj.nom)}</strong>
        <span>${proj.plan.piece.largeur} × ${proj.plan.piece.profondeur} cm</span>
      </div>
      <section class="rs-view" data-view="base"${state.activeView === 'base' ? '' : ' hidden'}>
        <div class="rs-workspace">
          <aside class="rs-sidebar no-print" data-region="sidebar">${_appBuildBaseSidebarHtml(state)}</aside>
          <div class="rs-stage-column">
            <div class="rs-stage-toolbar no-print" data-region="toolbar">${_appBuildToolbarHtml(state)}</div>
            <div class="rs-svg-frame">
              <div class="rs-svg-stage" data-region="svg-stage" data-svg-stage="base">${svgHtml}</div>
            </div>
            <div class="rs-stage-footer" data-region="stage-footer">${_appBuildFooterHtml(state)}</div>
          </div>
        </div>
      </section>
      <section class="rs-view" data-view="ai"${state.activeView === 'ai' ? '' : ' hidden'} data-region="ai-slot">${_appBuildAiSlotHtml(state)}</section>
      <section class="rs-view" data-view="variants"${state.activeView === 'variants' ? '' : ' hidden'} data-region="variants-slot">${_appBuildVariantsSlotHtml(state, activeHist)}</section>
    </main>`;
}

export function initApp(rootEl, adapters = {}) {
  const resolved = _appResolveAdapters(adapters);
  const store = createProjectStore(resolved.storage);

  let catalog = store.loadAll();
  const initialProject = catalog.projects.find((p) => p.id === catalog.active_project_id) || catalog.projects[0];

  const _snapshotStore = _appClone(catalog.snapshots || {});
  const _historyByVariant = new Map();

  function _persistSnapshotsStore() {
    try {
      store.saveSnapshots(_snapshotStore);
    } catch {
      // Ignore storage write errors for auxiliary snapshot store
    }
  }

  function _ensureProjectSnapshots(project, forceReplace = false) {
    if (!project || !project.id) return;
    const list = Array.isArray(project.variantes) ? project.variantes : [];
    if (forceReplace || !Array.isArray(_snapshotStore[project.id])) {
      _snapshotStore[project.id] = list.map((v) => _appClone(v?.placements || []));
      _persistSnapshotsStore();
    } else {
      const arr = _snapshotStore[project.id];
      let changed = false;
      for (let i = 0; i < list.length; i += 1) {
        if (!Array.isArray(arr[i])) {
          arr[i] = _appClone(list[i]?.placements || []);
          changed = true;
        }
      }
      if (arr.length > list.length) {
        arr.length = list.length;
        changed = true;
      }
      if (changed) _persistSnapshotsStore();
    }
  }

  function _clearProjectHistory(projectId) {
    const prefix = `${projectId}:`;
    for (const key of [..._historyByVariant.keys()]) {
      if (key.startsWith(prefix)) _historyByVariant.delete(key);
    }
  }

  function _getVariantHistory(projectId, variantIndex) {
    const key = `${projectId}:${variantIndex}`;
    if (!_historyByVariant.has(key)) {
      _historyByVariant.set(key, { undo: [], redo: [] });
    }
    return _historyByVariant.get(key);
  }

  function _pushUndoSnapshot(projectId, variantIndex, prevPlacements) {
    const hist = _getVariantHistory(projectId, variantIndex);
    hist.undo.push(_appClone(prevPlacements));
    if (hist.undo.length > _appMaxUndoSteps) {
      hist.undo.splice(0, hist.undo.length - _appMaxUndoSteps);
    }
    hist.redo = [];
  }

  _ensureProjectSnapshots(initialProject);

  const initialLayers = {
    grid: true,
    dimensions: true,
    clearances: true,
    frontMargins: true,
    semiFixed: true,
    conflicts: true,
    gauge: false,
    ...(catalog.preferences?.layers || {}),
  };

  const state = {
    catalog,
    activeProject: initialProject,
    activeView: 'base',
    layers: initialLayers,
    selected: null,
    projectDialog: null,
    feedback: null,
    dragging: null,
    aiExport: {
      nbVariantes: 3,
      userInstruction: '',
      rawResponse: '',
      lastImportResult: null,
    },
    variantsView: {
      displayMode: 'tabs',
      selectedFurnitureId: null,
      highlightedIssueIndex: null,
      snap: { enabled: true, gridStep: 5 },
      gauge: {
        enabled: Boolean(initialLayers.gauge),
        x: Math.round(initialProject.plan.piece.largeur / 2),
        y: Math.round(initialProject.plan.piece.profondeur / 2),
        diameter: 70,
      },
      rulerActive: false,
      ruler: null,
      refinementInstruction: '',
    },
  };

  function _syncActiveFromCatalog(nextCatalog) {
    state.catalog = nextCatalog;
    state.activeProject =
      nextCatalog.projects.find((p) => p.id === nextCatalog.active_project_id)
      || nextCatalog.projects[0];
    _ensureProjectSnapshots(state.activeProject);
  }

  function _setFeedback(kind, message) {
    state.feedback = message ? { kind, message } : null;
  }

  function _hasRichDom(el) {
    return Boolean(el && typeof el.querySelector === 'function' && typeof el.addEventListener === 'function');
  }

  function _currentHist() {
    return _getVariantHistory(state.activeProject.id, _appGetActiveVariantIndex(state.activeProject));
  }

  function _renderAll() {
    if (!rootEl) return;
    rootEl.innerHTML = _appBuildFullHtml(state, _currentHist());
  }

  function _renderTargeted(targets = []) {
    if (!rootEl) return;
    if (!_hasRichDom(rootEl) || targets.length === 0) {
      _renderAll();
      return;
    }

    const byTarget = new Set(targets);
    if (byTarget.has('all')) {
      _renderAll();
      return;
    }

    if (byTarget.has('header')) {
      const el = rootEl.querySelector('[data-region="header"]');
      if (el) el.innerHTML = _appBuildHeaderHtml(state);
    }
    if (byTarget.has('nav')) {
      const el = rootEl.querySelector('[data-region="nav"]');
      if (el) el.innerHTML = _appBuildNavHtml(state);
    }
    if (byTarget.has('feedback')) {
      const el = rootEl.querySelector('[data-region="feedback"]');
      if (el) el.innerHTML = _appBuildFeedbackHtml(state);
    }
    if (byTarget.has('views')) {
      for (const v of ['base', 'ai', 'variants']) {
        const viewEl = rootEl.querySelector(`[data-view="${v}"]`);
        if (viewEl) {
          viewEl.hidden = state.activeView !== v;
        }
      }
    }
    if (byTarget.has('sidebar')) {
      const el = rootEl.querySelector('[data-region="sidebar"]');
      if (el) el.innerHTML = _appBuildBaseSidebarHtml(state);
    }
    if (byTarget.has('metrics')) {
      const el = rootEl.querySelector('[data-region="metrics-strip"]');
      if (el) el.innerHTML = _appBuildMetricsHtml(state.activeProject.plan);
    }
    if (byTarget.has('toolbar')) {
      const el = rootEl.querySelector('[data-region="toolbar"]');
      if (el) el.innerHTML = _appBuildToolbarHtml(state);
    }
    if (byTarget.has('svg')) {
      const el = rootEl.querySelector('[data-region="svg-stage"]');
      if (el) el.innerHTML = _appRenderBaseSvg(state);
    }
    if (byTarget.has('footer')) {
      const el = rootEl.querySelector('[data-region="stage-footer"]');
      if (el) el.innerHTML = _appBuildFooterHtml(state);
    }
    if (byTarget.has('printHeader')) {
      const el = rootEl.querySelector('[data-region="print-header"]');
      if (el) {
        const p = state.activeProject;
        let sub = `${p.plan.piece.largeur} × ${p.plan.piece.profondeur} cm`;
        if (state.activeView === 'variants' && (p.variantes || []).length > 0) {
          if (state.variantsView.displayMode === 'comparison') {
            sub = `${sub} — Comparatif (${p.variantes.length} variantes)`;
          } else {
            const v = p.variantes[_appGetActiveVariantIndex(p)];
            const rep = validateVariant(p.plan, v);
            sub = `${sub} — ${v?.nom || 'Variante'} (${rep.score}/100)`;
          }
        }
        el.innerHTML = `<strong>${_appEscapeHtml(p.nom)}</strong><span>${_appEscapeHtml(sub)}</span>`;
      }
    }
    if (byTarget.has('aiPrompt')) {
      const el = rootEl.querySelector('[data-region="ai-prompt-preview"]');
      if (el) {
        el.textContent = buildInitialPrompt(state.activeProject.plan, {
          nbVariantes: state.aiExport.nbVariantes,
          userInstruction: state.aiExport.userInstruction,
        });
      }
    }
    if (byTarget.has('aiImportStatus')) {
      const el = rootEl.querySelector('[data-region="ai-import-status"]');
      if (el) el.innerHTML = _appBuildAiImportStatusHtml(state);
    }
    if (byTarget.has('variantTabs')) {
      const el = rootEl.querySelector('[data-region="variant-tabs"]');
      if (el) {
        const wrapper = _appBuildVariantTabsBarHtml(state);
        el.innerHTML = wrapper.replace(/^<div[^>]*>/, '').replace(/<\/div>$/, '');
      }
    }
    if (byTarget.has('variantToolbar')) {
      const el = rootEl.querySelector('[data-region="variant-toolbar"]');
      if (el) el.innerHTML = _appBuildVariantToolbarHtml(state, _currentHist());
    }
    if (byTarget.has('variantStage')) {
      const el = rootEl.querySelector('[data-region="variant-stage"]');
      if (el) {
        if (typeof el.setAttribute === 'function' && typeof el.removeAttribute === 'function') {
          if (state.variantsView.rulerActive && state.variantsView.displayMode === 'tabs') {
            el.setAttribute('data-ruler-active', 'true');
          } else {
            el.removeAttribute('data-ruler-active');
          }
        }
        el.innerHTML = state.variantsView.displayMode === 'comparison'
          ? _appRenderComparisonSvg(state)
          : _appRenderVariantSvg(state);
      }
    }
    if (byTarget.has('variantPanel')) {
      const el = rootEl.querySelector('[data-region="variant-panel"]');
      if (el) el.innerHTML = _appBuildVariantPanelHtml(state);
    }
    if (byTarget.has('variantValidation')) {
      const el = rootEl.querySelector('[data-region="variant-validation"]');
      if (el) el.innerHTML = _appBuildVariantValidationCardHtml(state);
    }
    if (byTarget.has('variantInspector')) {
      const el = rootEl.querySelector('[data-region="variant-inspector"]');
      if (el) el.innerHTML = _appBuildVariantInspectorHtml(state);
    }
    if (byTarget.has('variantRelance')) {
      const el = rootEl.querySelector('[data-region="variant-relance"]');
      if (el) el.innerHTML = _appBuildVariantRelanceHtml(state);
    }
    if (byTarget.has('variantFooter')) {
      const el = rootEl.querySelector('[data-region="variant-footer"]');
      if (el) el.innerHTML = _appBuildVariantFooterHtml(state);
    }
    if (byTarget.has('slots')) {
      const aiEl = rootEl.querySelector('[data-region="ai-slot"]');
      if (aiEl) aiEl.innerHTML = _appBuildAiSlotHtml(state);
      const varEl = rootEl.querySelector('[data-region="variants-slot"]');
      if (varEl) varEl.innerHTML = _appBuildVariantsSlotHtml(state, _currentHist());
    }
  }

  function _saveActiveProject(targets = ['svg', 'footer', 'metrics', 'nav', 'printHeader', 'slots']) {
    const saved = store.saveProject(state.activeProject);
    state.activeProject = saved;
    const idx = state.catalog.projects.findIndex((p) => p.id === saved.id);
    if (idx >= 0) {
      state.catalog.projects[idx] = saved;
    } else {
      state.catalog.projects.push(saved);
    }
    if (!state.catalog.projects.some((p) => p.id === state.catalog.active_project_id)) {
      state.catalog.active_project_id = saved.id;
    }
    _ensureProjectSnapshots(saved);
    _renderTargeted(targets);
    return _appClone(saved);
  }

  function setView(view) {
    if (view !== 'base' && view !== 'ai' && view !== 'variants') {
      return state.activeView;
    }
    state.activeView = view;
    _renderTargeted(['nav', 'views', 'printHeader', 'slots']);
    return state.activeView;
  }

  function _resetProjectViewContext() {
    const piece = state.activeProject.plan.piece;
    state.selected = null;
    state.projectDialog = null;
    state.dragging = null;
    state.aiExport.lastImportResult = null;
    state.variantsView.selectedFurnitureId = null;
    state.variantsView.highlightedIssueIndex = null;
    state.variantsView.rulerActive = false;
    state.variantsView.ruler = null;
    state.variantsView.gauge = {
      ...state.variantsView.gauge,
      x: Math.round(piece.largeur / 2),
      y: Math.round(piece.profondeur / 2),
    };
  }

  function createProject(name) {
    const clean = typeof name === 'string' && name.trim() ? name.trim() : 'Nouvelle pièce';
    const created = store.createProject(clean);
    _syncActiveFromCatalog(store.loadAll());
    _resetProjectViewContext();
    _setFeedback('success', `Projet « ${created.nom} » créé.`);
    _renderTargeted(['all']);
    return { ok: true, project: _appClone(created) };
  }

  function renameProject(newName, projectId = state.activeProject.id) {
    const clean = typeof newName === 'string' ? newName.trim() : '';
    if (!clean) {
      const errMsg = 'Le nom du projet ne peut pas être vide.';
      _setFeedback('error', errMsg);
      _renderTargeted(['feedback']);
      return { ok: false, error: errMsg };
    }
    const target = state.catalog.projects.find((p) => p.id === projectId);
    if (!target) {
      const errMsg = `Projet introuvable : ${projectId}`;
      _setFeedback('error', errMsg);
      _renderTargeted(['feedback']);
      return { ok: false, error: errMsg };
    }
    const updated = _appClone(target);
    updated.nom = clean;
    const saved = store.saveProject(updated);
    _syncActiveFromCatalog(store.loadAll());
    state.projectDialog = null;
    _setFeedback('success', `Projet renommé en « ${saved.nom} ».`);
    _renderTargeted(['header', 'printHeader', 'slots', 'feedback']);
    return { ok: true, project: _appClone(saved) };
  }

  function duplicateProject(projectId = state.activeProject.id) {
    try {
      const copy = store.duplicateProject(projectId);
      if (Array.isArray(_snapshotStore[projectId])) {
        _snapshotStore[copy.id] = _appClone(_snapshotStore[projectId]);
        _persistSnapshotsStore();
      }
      _syncActiveFromCatalog(store.loadAll());
      _resetProjectViewContext();
      _setFeedback('success', `Projet dupliqué : « ${copy.nom} ».`);
      _renderTargeted(['all']);
      return { ok: true, project: _appClone(copy) };
    } catch (err) {
      _setFeedback('error', err.message);
      _renderTargeted(['feedback']);
      return { ok: false, error: err.message };
    }
  }

  function switchProject(projectId) {
    try {
      const target = store.setActive(projectId);
      _syncActiveFromCatalog(store.loadAll());
      _resetProjectViewContext();
      _setFeedback(null, null);
      _renderTargeted(['all']);
      return { ok: true, project: _appClone(target) };
    } catch (err) {
      _setFeedback('error', err.message);
      _renderTargeted(['feedback']);
      return { ok: false, error: err.message };
    }
  }

  function deleteProject(projectId = state.activeProject.id) {
    try {
      const target = state.catalog.projects.find((p) => p.id === projectId);
      const nextCatalog = store.deleteProject(projectId);
      delete _snapshotStore[projectId];
      _persistSnapshotsStore();
      _clearProjectHistory(projectId);
      _syncActiveFromCatalog(nextCatalog);
      _resetProjectViewContext();
      _setFeedback('info', target ? `Projet « ${target.nom} » supprimé.` : 'Projet supprimé.');
      _renderTargeted(['all']);
      return { ok: true };
    } catch (err) {
      _setFeedback('error', err.message);
      _renderTargeted(['feedback']);
      return { ok: false, error: err.message };
    }
  }

  function exportProjectJson(projectId = state.activeProject.id) {
    const target = state.catalog.projects.find((p) => p.id === projectId) || state.activeProject;
    const jsonText = store.exportProjectJson(target.id);
    const filename = `roomspec-${_appSlugify(target.nom)}.json`;
    resolved.download(filename, jsonText, 'application/json');
    _setFeedback('success', `Projet exporté (${filename}).`);
    _renderTargeted(['feedback']);
    return jsonText;
  }

  function importProjectJson(jsonText) {
    try {
      const imported = store.importProjectJson(jsonText);
      _syncActiveFromCatalog(store.loadAll());
      _resetProjectViewContext();
      _setFeedback('success', `Projet importé : « ${imported.nom} ».`);
      _renderTargeted(['all']);
      return { ok: true, project: _appClone(imported) };
    } catch (err) {
      _setFeedback('error', err.message);
      _renderTargeted(['feedback']);
      return { ok: false, error: err.message };
    }
  }

  function updatePiece(patch, opts = {}) {
    const plan = state.activeProject.plan;
    const nextW = patch.largeur !== undefined
      ? _appClampInt(patch.largeur, 50, 5000, plan.piece.largeur)
      : plan.piece.largeur;
    const nextH = patch.profondeur !== undefined
      ? _appClampInt(patch.profondeur, 50, 5000, plan.piece.profondeur)
      : plan.piece.profondeur;

    plan.piece.largeur = nextW;
    plan.piece.profondeur = nextH;
    _appClampPlanToPiece(plan);

    const targets = opts.preserveSidebar
      ? ['svg', 'footer', 'metrics', 'printHeader', 'slots']
      : ['sidebar', 'svg', 'footer', 'printHeader', 'slots'];
    _saveActiveProject(targets);
    return { ok: true, piece: _appClone(plan.piece) };
  }

  function _renameInCollection(list, oldId, requestedId) {
    const clean = typeof requestedId === 'string' ? requestedId.trim() : '';
    if (!clean) {
      return { ok: false, error: "L'identifiant ne peut pas être vide." };
    }
    if (clean !== oldId && list.some((item) => item.id === clean)) {
      return { ok: false, error: `Identifiant « ${clean} » déjà utilisé.` };
    }
    return { ok: true, id: clean };
  }

  function addForbiddenZone(initial = {}) {
    const plan = state.activeProject.plan;
    const item = _appNormalizeZone({
      id: initial.id && !plan.zones_interdites.some((z) => z.id === initial.id)
        ? initial.id
        : _appUniqueId(plan.zones_interdites, initial.id || 'zone'),
      nom: initial.nom ?? 'Zone interdite',
      x: initial.x ?? 0,
      y: initial.y ?? 0,
      largeur: initial.largeur ?? Math.min(80, plan.piece.largeur),
      profondeur: initial.profondeur ?? Math.min(80, plan.piece.profondeur),
    }, plan.piece);
    plan.zones_interdites.push(item);
    state.selected = { kind: 'zone_interdite', id: item.id };
    _saveActiveProject(['sidebar', 'svg', 'footer', 'slots']);
    return { ok: true, item: _appClone(item) };
  }

  function updateForbiddenZone(id, patch, opts = {}) {
    const plan = state.activeProject.plan;
    const idx = plan.zones_interdites.findIndex((z) => z.id === id);
    if (idx < 0) return { ok: false, error: `Zone introuvable : ${id}` };
    const current = plan.zones_interdites[idx];

    let nextId = current.id;
    if (patch.id !== undefined && patch.id !== current.id) {
      const res = _renameInCollection(plan.zones_interdites, current.id, patch.id);
      if (!res.ok) {
        _setFeedback('error', res.error);
        _renderTargeted(['feedback', ...(opts.preserveSidebar ? [] : ['sidebar'])]);
        return res;
      }
      nextId = res.id;
    }

    const updated = _appNormalizeZone({ ...current, ...patch, id: nextId }, plan.piece);
    plan.zones_interdites[idx] = updated;
    if (state.selected && state.selected.kind === 'zone_interdite' && state.selected.id === id) {
      state.selected = { kind: 'zone_interdite', id: updated.id };
    }

    const targets = opts.preserveSidebar
      ? ['svg', 'footer', 'metrics', 'slots']
      : ['sidebar', 'svg', 'footer', 'slots'];
    _saveActiveProject(targets);
    return { ok: true, item: _appClone(updated) };
  }

  function duplicateForbiddenZone(id) {
    const plan = state.activeProject.plan;
    const source = plan.zones_interdites.find((z) => z.id === id);
    if (!source) return { ok: false, error: `Zone introuvable : ${id}` };
    const copy = _appNormalizeZone({
      ..._appClone(source),
      id: _appUniqueId(plan.zones_interdites, `${source.id}_copie`),
      nom: source.nom ? `${source.nom} (copie)` : 'Zone (copie)',
      x: Math.min(Math.max(0, plan.piece.largeur - source.largeur), source.x + 20),
      y: Math.min(Math.max(0, plan.piece.profondeur - source.profondeur), source.y + 20),
    }, plan.piece);
    plan.zones_interdites.push(copy);
    state.selected = { kind: 'zone_interdite', id: copy.id };
    _saveActiveProject(['sidebar', 'svg', 'footer', 'slots']);
    return { ok: true, item: _appClone(copy) };
  }

  function removeForbiddenZone(id) {
    const plan = state.activeProject.plan;
    const before = plan.zones_interdites.length;
    plan.zones_interdites = plan.zones_interdites.filter((z) => z.id !== id);
    if (plan.zones_interdites.length === before) {
      return { ok: false, error: `Zone introuvable : ${id}` };
    }
    if (state.selected?.kind === 'zone_interdite' && state.selected.id === id) {
      state.selected = null;
    }
    _saveActiveProject(['sidebar', 'svg', 'footer', 'slots']);
    return { ok: true };
  }

  function addFixe(typeOrInitial = 'porte') {
    const plan = state.activeProject.plan;
    const initial = typeof typeOrInitial === 'string'
      ? _appDefaultFixe(typeOrInitial, plan.piece, plan.fixes)
      : {
        ..._appDefaultFixe(typeOrInitial.type || 'porte', plan.piece, plan.fixes),
        ...typeOrInitial,
      };
    if (plan.fixes.some((f) => f.id === initial.id)) {
      initial.id = _appUniqueId(plan.fixes, initial.id);
    }
    const item = _appNormalizeFixe(initial, plan.piece);
    plan.fixes.push(item);
    state.selected = { kind: 'fixe', id: item.id };
    _saveActiveProject(['sidebar', 'svg', 'footer', 'slots']);
    return { ok: true, item: _appClone(item) };
  }

  function updateFixe(id, patch, opts = {}) {
    const plan = state.activeProject.plan;
    const idx = plan.fixes.findIndex((f) => f.id === id);
    if (idx < 0) return { ok: false, error: `Élément fixe introuvable : ${id}` };
    const current = plan.fixes[idx];

    let nextId = current.id;
    if (patch.id !== undefined && patch.id !== current.id) {
      const res = _renameInCollection(plan.fixes, current.id, patch.id);
      if (!res.ok) {
        _setFeedback('error', res.error);
        _renderTargeted(['feedback', ...(opts.preserveSidebar ? [] : ['sidebar'])]);
        return res;
      }
      nextId = res.id;
    }

    const updated = _appNormalizeFixe({ ...current, ...patch, id: nextId }, plan.piece, current, patch);
    plan.fixes[idx] = updated;
    if (state.selected && state.selected.kind === 'fixe' && state.selected.id === id) {
      state.selected = { kind: 'fixe', id: updated.id };
    }

    const targets = opts.preserveSidebar
      ? ['svg', 'footer', 'metrics', 'slots']
      : ['sidebar', 'svg', 'footer', 'slots'];
    _saveActiveProject(targets);
    return { ok: true, item: _appClone(updated) };
  }

  function duplicateFixe(id) {
    const plan = state.activeProject.plan;
    const source = plan.fixes.find((f) => f.id === id);
    if (!source) return { ok: false, error: `Élément fixe introuvable : ${id}` };
    const wallLen = _appWallLength(plan.piece, source.mur);
    const shiftedOffset = Math.min(Math.max(0, wallLen - source.largeur), source.offset + 20);
    const copy = _appNormalizeFixe({
      ..._appClone(source),
      id: _appUniqueId(plan.fixes, `${source.id}_copie`),
      nom: source.nom ? `${source.nom} (copie)` : `${source.type} (copie)`,
      offset: shiftedOffset,
    }, plan.piece);
    plan.fixes.push(copy);
    state.selected = { kind: 'fixe', id: copy.id };
    _saveActiveProject(['sidebar', 'svg', 'footer', 'slots']);
    return { ok: true, item: _appClone(copy) };
  }

  function removeFixe(id) {
    const plan = state.activeProject.plan;
    const before = plan.fixes.length;
    plan.fixes = plan.fixes.filter((f) => f.id !== id);
    if (plan.fixes.length === before) {
      return { ok: false, error: `Élément fixe introuvable : ${id}` };
    }
    if (state.selected?.kind === 'fixe' && state.selected.id === id) {
      state.selected = null;
    }
    _saveActiveProject(['sidebar', 'svg', 'footer', 'slots']);
    return { ok: true };
  }

  function addSemiFixe(initial = {}) {
    const plan = state.activeProject.plan;
    const type = initial.type || 'prise_electrique';
    const ancrage = initial.ancrage || (type === 'plafonnier' ? 'coordonnees' : 'mur');
    const candidate = {
      id: initial.id && !plan.semi_fixes.some((s) => s.id === initial.id)
        ? initial.id
        : _appUniqueId(plan.semi_fixes, initial.id || type),
      type,
      nom: initial.nom ?? (type === 'plafonnier' ? 'Éclairage plafond' : 'Point technique'),
      ancrage,
      mur: initial.mur ?? (ancrage === 'mur' ? 'nord' : undefined),
      offset: initial.offset ?? (ancrage === 'mur' ? Math.round(plan.piece.largeur / 2) : undefined),
      x: initial.x ?? (ancrage === 'coordonnees' ? Math.round(plan.piece.largeur / 2) : undefined),
      y: initial.y ?? (ancrage === 'coordonnees' ? Math.round(plan.piece.profondeur / 2) : undefined),
      deplacable: Boolean(initial.deplacable),
      note: initial.note || '',
    };
    const item = _appNormalizeSemiFixe(candidate, plan.piece);
    plan.semi_fixes.push(item);
    state.selected = { kind: 'semi_fixe', id: item.id };
    _saveActiveProject(['sidebar', 'svg', 'footer', 'slots']);
    return { ok: true, item: _appClone(item) };
  }

  function updateSemiFixe(id, patch, opts = {}) {
    const plan = state.activeProject.plan;
    const idx = plan.semi_fixes.findIndex((s) => s.id === id);
    if (idx < 0) return { ok: false, error: `Semi-fixe introuvable : ${id}` };
    const current = plan.semi_fixes[idx];

    let nextId = current.id;
    if (patch.id !== undefined && patch.id !== current.id) {
      const res = _renameInCollection(plan.semi_fixes, current.id, patch.id);
      if (!res.ok) {
        _setFeedback('error', res.error);
        _renderTargeted(['feedback', ...(opts.preserveSidebar ? [] : ['sidebar'])]);
        return res;
      }
      nextId = res.id;
    }

    const updated = _appNormalizeSemiFixe({ ...current, ...patch, id: nextId }, plan.piece, current);
    plan.semi_fixes[idx] = updated;
    if (state.selected && state.selected.kind === 'semi_fixe' && state.selected.id === id) {
      state.selected = { kind: 'semi_fixe', id: updated.id };
    }

    const targets = opts.preserveSidebar
      ? ['svg', 'footer', 'slots']
      : ['sidebar', 'svg', 'footer', 'slots'];
    _saveActiveProject(targets);
    return { ok: true, item: _appClone(updated) };
  }

  function duplicateSemiFixe(id) {
    const plan = state.activeProject.plan;
    const source = plan.semi_fixes.find((s) => s.id === id);
    if (!source) return { ok: false, error: `Semi-fixe introuvable : ${id}` };
    const copyInput = {
      ..._appClone(source),
      id: _appUniqueId(plan.semi_fixes, `${source.id}_copie`),
      nom: source.nom ? `${source.nom} (copie)` : `${source.type} (copie)`,
    };
    if ((copyInput.ancrage || (copyInput.mur ? 'mur' : 'coordonnees')) === 'mur') {
      copyInput.offset = (copyInput.offset || 0) + 15;
    } else {
      copyInput.x = (copyInput.x || 0) + 15;
      copyInput.y = (copyInput.y || 0) + 15;
    }
    const copy = _appNormalizeSemiFixe(copyInput, plan.piece);
    plan.semi_fixes.push(copy);
    state.selected = { kind: 'semi_fixe', id: copy.id };
    _saveActiveProject(['sidebar', 'svg', 'footer', 'slots']);
    return { ok: true, item: _appClone(copy) };
  }

  function removeSemiFixe(id) {
    const plan = state.activeProject.plan;
    const before = plan.semi_fixes.length;
    plan.semi_fixes = plan.semi_fixes.filter((s) => s.id !== id);
    if (plan.semi_fixes.length === before) {
      return { ok: false, error: `Semi-fixe introuvable : ${id}` };
    }
    if (state.selected?.kind === 'semi_fixe' && state.selected.id === id) {
      state.selected = null;
    }
    _saveActiveProject(['sidebar', 'svg', 'footer', 'slots']);
    return { ok: true };
  }

  function _normalizeFurnitureItem(raw, fallback) {
    const rotations = _appNormalizeRotations(raw.rotations) || fallback.rotations || [0, 90, 180, 270];
    return {
      id: String(raw.id || fallback.id).trim() || fallback.id,
      nom: typeof raw.nom === 'string' ? raw.nom : (fallback.nom || ''),
      largeur: _appClampInt(raw.largeur, 1, 1000, fallback.largeur || 100),
      profondeur: _appClampInt(raw.profondeur, 1, 1000, fallback.profondeur || 60),
      hauteur: _appClampInt(raw.hauteur, 0, 400, fallback.hauteur ?? 75),
      rotations,
      marge_avant: _appClampInt(raw.marge_avant, 0, 300, fallback.marge_avant ?? 0),
      au_sol: Boolean(raw.au_sol),
      preference: typeof raw.preference === 'string' ? raw.preference : '',
    };
  }

  function addFurnitureFromPreset(presetId) {
    const preset = FURNITURE_PRESETS.find((p) => p.id === presetId) || FURNITURE_PRESETS[0];
    if (!preset) return { ok: false, error: 'Aucun gabarit disponible.' };
    const plan = state.activeProject.plan;
    const item = _normalizeFurnitureItem({
      ..._appClone(preset),
      id: _appUniqueId(plan.meubles, preset.id),
    }, preset);
    plan.meubles.push(item);
    _saveActiveProject(['sidebar', 'nav', 'slots']);
    return { ok: true, item: _appClone(item) };
  }

  function addCustomFurniture(initial = {}) {
    const plan = state.activeProject.plan;
    const baseId = initial.id || initial.nom || 'meuble';
    const item = _normalizeFurnitureItem({
      id: initial.id && !plan.meubles.some((m) => m.id === initial.id)
        ? initial.id
        : _appUniqueId(plan.meubles, baseId),
      nom: initial.nom ?? 'Nouveau meuble',
      largeur: initial.largeur ?? 100,
      profondeur: initial.profondeur ?? 60,
      hauteur: initial.hauteur ?? 75,
      rotations: initial.rotations ?? [0, 90, 180, 270],
      marge_avant: initial.marge_avant ?? 0,
      au_sol: Boolean(initial.au_sol),
      preference: initial.preference ?? '',
    }, { id: 'meuble', largeur: 100, profondeur: 60, hauteur: 75, rotations: [0, 90, 180, 270], marge_avant: 0 });
    plan.meubles.push(item);
    _saveActiveProject(['sidebar', 'nav', 'slots']);
    return { ok: true, item: _appClone(item) };
  }

  function updateFurniture(id, patch, opts = {}) {
    const plan = state.activeProject.plan;
    const idx = plan.meubles.findIndex((m) => m.id === id);
    if (idx < 0) return { ok: false, error: `Meuble introuvable : ${id}` };
    const current = plan.meubles[idx];

    if (patch.rotations !== undefined) {
      const validRots = _appNormalizeRotations(patch.rotations);
      if (!validRots) {
        const errMsg = 'Un meuble doit autoriser au moins une rotation (0°, 90°, 180° ou 270°).';
        _setFeedback('error', errMsg);
        _renderTargeted(['feedback', ...(opts.preserveSidebar ? [] : ['sidebar'])]);
        return { ok: false, error: errMsg };
      }
    }

    let nextId = current.id;
    let renamedSnapshots = false;
    if (patch.id !== undefined && patch.id !== current.id) {
      const res = _renameInCollection(plan.meubles, current.id, patch.id);
      if (!res.ok) {
        _setFeedback('error', res.error);
        _renderTargeted(['feedback', ...(opts.preserveSidebar ? [] : ['sidebar'])]);
        return res;
      }
      nextId = res.id;
      for (const variant of state.activeProject.variantes || []) {
        for (const p of variant.placements || []) {
          if (p && p.id === current.id) p.id = nextId;
        }
      }
      const projSnaps = _snapshotStore[state.activeProject.id];
      if (Array.isArray(projSnaps)) {
        for (const snapArr of projSnaps) {
          for (const p of snapArr || []) {
            if (p && p.id === current.id) {
              p.id = nextId;
              renamedSnapshots = true;
            }
          }
        }
      }
      const histPrefix = `${state.activeProject.id}:`;
      for (const [key, hist] of _historyByVariant.entries()) {
        if (!key.startsWith(histPrefix)) continue;
        for (const stack of [hist.undo, hist.redo]) {
          for (const placementsList of stack) {
            for (const p of placementsList || []) {
              if (p && p.id === current.id) p.id = nextId;
            }
          }
        }
      }
      if (state.variantsView.selectedFurnitureId === current.id) {
        state.variantsView.selectedFurnitureId = nextId;
      }
    }

    const updated = _normalizeFurnitureItem({ ...current, ...patch, id: nextId }, current);
    plan.meubles[idx] = updated;

    const targets = opts.preserveSidebar
      ? ['nav', 'slots']
      : ['sidebar', 'nav', 'slots'];
    const saved = _saveActiveProject(targets);
    if (renamedSnapshots) {
      _persistSnapshotsStore();
    }
    return { ok: true, item: _appClone(updated), project: saved };
  }

  function duplicateFurniture(id) {
    const plan = state.activeProject.plan;
    const source = plan.meubles.find((m) => m.id === id);
    if (!source) return { ok: false, error: `Meuble introuvable : ${id}` };
    const copy = _normalizeFurnitureItem({
      ..._appClone(source),
      id: _appUniqueId(plan.meubles, `${source.id}_copie`),
      nom: source.nom ? `${source.nom} (copie)` : `${source.id} (copie)`,
    }, source);
    plan.meubles.push(copy);
    _saveActiveProject(['sidebar', 'nav', 'slots']);
    return { ok: true, item: _appClone(copy) };
  }

  function removeFurniture(id) {
    const plan = state.activeProject.plan;
    const before = plan.meubles.length;
    plan.meubles = plan.meubles.filter((m) => m.id !== id);
    if (plan.meubles.length === before) {
      return { ok: false, error: `Meuble introuvable : ${id}` };
    }
    _saveActiveProject(['sidebar', 'nav', 'slots']);
    return { ok: true };
  }

  function _updateCardLiveLabel(entity, id) {
    if (!_hasRichDom(rootEl)) return;
    const card = rootEl.querySelector(
      `[data-card-kind="${_appEscapeAttr(entity)}"][data-card-id="${_appEscapeAttr(id)}"]`
    );
    if (!card) return;
    const titleEl = card.querySelector('[data-card-title]');
    if (!titleEl) return;
    const plan = state.activeProject.plan;
    const list = entity === 'zone_interdite'
      ? plan.zones_interdites
      : entity === 'fixe'
        ? plan.fixes
        : entity === 'semi_fixe'
          ? plan.semi_fixes
          : plan.meubles;
    const item = list.find((it) => it.id === id);
    if (item) {
      titleEl.textContent = item.nom || item.id;
    }
  }

  function _applyFormFieldUpdate(el, commit) {
    const entity = el.dataset?.entity;
    const prop = el.dataset?.prop;
    if (!entity || !prop) return;
    const id = el.dataset.id;

    if (entity === 'piece') {
      const val = Number(el.value);
      if (!commit && (el.value === '' || !Number.isFinite(val) || val < 50)) return;
      updatePiece({ [prop]: el.value }, { preserveSidebar: !commit });
      return;
    }

    if (entity === 'meuble' && prop === 'rotations') {
      const plan = state.activeProject.plan;
      const item = plan.meubles.find((m) => m.id === id);
      if (!item) return;
      const deg = Number(el.dataset.rot);
      const currentRots = new Set(item.rotations || [0, 90, 180, 270]);
      if (el.checked) currentRots.add(deg);
      else currentRots.delete(deg);
      updateFurniture(id, { rotations: [...currentRots] }, { preserveSidebar: false });
      return;
    }

    if (prop === 'id') {
      if (!commit) return;
      const patch = { id: el.value };
      if (entity === 'zone_interdite') updateForbiddenZone(id, patch);
      else if (entity === 'fixe') updateFixe(id, patch);
      else if (entity === 'semi_fixe') updateSemiFixe(id, patch);
      else if (entity === 'meuble') updateFurniture(id, patch);
      return;
    }

    if (entity === 'semi_fixe' && prop === 'type' && !commit && String(el.value).trim() === '') {
      return;
    }

    const isBool = el.type === 'checkbox';
    const isNum = el.type === 'number';
    let value = isBool ? Boolean(el.checked) : el.value;
    if (isNum) {
      const parsed = Number(el.value);
      if (!commit && (el.value === '' || !Number.isFinite(parsed))) return;
      value = parsed;
    }

    const preserveSidebar = !commit;
    const patch = { [prop]: value };
    if (entity === 'zone_interdite') {
      updateForbiddenZone(id, patch, { preserveSidebar });
    } else if (entity === 'fixe') {
      const structural = prop === 'type' || prop === 'gonds' || prop === 'mur';
      updateFixe(id, patch, { preserveSidebar: preserveSidebar && !structural });
    } else if (entity === 'semi_fixe') {
      const structural = prop === 'ancrage' || prop === 'mur';
      updateSemiFixe(id, patch, { preserveSidebar: preserveSidebar && !structural });
    } else if (entity === 'meuble') {
      updateFurniture(id, patch, { preserveSidebar });
    }

    if (preserveSidebar && prop === 'nom') {
      _updateCardLiveLabel(entity, id);
    }
  }

  function _syncSidebarCardInputs(entity, id, patch) {
    if (!_hasRichDom(rootEl)) return;
    const escEntity = _appEscapeAttr(entity);
    const escId = _appEscapeAttr(id);
    for (const [prop, val] of Object.entries(patch)) {
      const inp = rootEl.querySelector(
        `[data-entity="${escEntity}"][data-id="${escId}"][data-prop="${_appEscapeAttr(prop)}"]`
      );
      if (inp && String(inp.value) !== String(val)) {
        inp.value = String(val);
      }
    }
  }

  function _revealSelectedCard(sel) {
    if (!_hasRichDom(rootEl) || !sel) return;
    const card = rootEl.querySelector(
      `[data-card-kind="${_appEscapeAttr(sel.kind)}"][data-card-id="${_appEscapeAttr(sel.id)}"]`
    );
    if (!card) return;
    const section = card.closest?.('details.rs-section');
    if (section) section.open = true;
    card.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
  }

  function setLayer(layerKey, enabled) {
    if (!Object.prototype.hasOwnProperty.call(state.layers, layerKey)) {
      return state.layers;
    }
    state.layers[layerKey] = Boolean(enabled);
    if (layerKey === 'gauge') {
      state.variantsView.gauge.enabled = Boolean(enabled);
    }
    store.savePreferences({ layers: state.layers });
    _renderTargeted(['toolbar', 'svg', 'variantToolbar', 'variantStage']);
    return _appClone(state.layers);
  }

  function selectEntity(entity) {
    const next = entity && entity.kind && entity.id
      ? { kind: String(entity.kind), id: String(entity.id) }
      : null;
    const changed = JSON.stringify(state.selected) !== JSON.stringify(next);
    state.selected = next;
    if (changed) {
      _renderTargeted(['sidebar', 'svg', 'footer']);
      if (next) _revealSelectedCard(next);
    }
    return _appClone(state.selected);
  }

  function startDrag(kind, id, svgPoint) {
    const plan = state.activeProject.plan;

    if (kind === 'meuble') {
      const variant = _getActiveVariant();
      const vIdx = _appGetActiveVariantIndex(state.activeProject);
      const placement = variant?.placements?.find((p) => p && p.id === id);
      if (!variant || !placement) return false;
      const prevSel = state.variantsView.selectedFurnitureId;
      state.variantsView.selectedFurnitureId = id;
      state.dragging = {
        kind: 'meuble',
        id,
        variantIndex: vIdx,
        startPt: { x: svgPoint.x, y: svgPoint.y },
        startX: placement.x,
        startY: placement.y,
        initialPlacements: _appClone(variant.placements),
        moved: false,
      };
      if (prevSel !== id) {
        _renderTargeted(['variantStage', 'variantInspector', 'variantFooter']);
      }
      return true;
    }

    if (kind === 'gauge') {
      state.dragging = {
        kind: 'gauge',
        id: 'gauge',
        startPt: { x: svgPoint.x, y: svgPoint.y },
        startX: state.variantsView.gauge.x,
        startY: state.variantsView.gauge.y,
        moved: false,
      };
      return true;
    }

    const selKind = kind === 'zone_interdite_resize' ? 'zone_interdite' : kind;
    const prevSel = state.selected;
    state.selected = { kind: selKind, id };
    const selChanged = !prevSel || prevSel.kind !== selKind || prevSel.id !== id;

    let dragState = null;
    if (kind === 'fixe') {
      const item = plan.fixes.find((f) => f.id === id);
      if (item) {
        dragState = {
          kind,
          id,
          startPt: { x: svgPoint.x, y: svgPoint.y },
          startOffset: item.offset,
          moved: false,
        };
      }
    } else if (kind === 'semi_fixe') {
      const item = plan.semi_fixes.find((s) => s.id === id);
      if (item) {
        const ancrage = item.ancrage || (item.mur ? 'mur' : 'coordonnees');
        dragState = {
          kind,
          id,
          ancrage,
          startPt: { x: svgPoint.x, y: svgPoint.y },
          startOffset: item.offset ?? 0,
          startX: item.x ?? 0,
          startY: item.y ?? 0,
          moved: false,
        };
      }
    } else if (kind === 'zone_interdite' || kind === 'zone_interdite_resize') {
      const item = plan.zones_interdites.find((z) => z.id === id);
      if (item) {
        dragState = {
          kind,
          id,
          startPt: { x: svgPoint.x, y: svgPoint.y },
          startX: item.x,
          startY: item.y,
          startW: item.largeur,
          startH: item.profondeur,
          moved: false,
        };
      }
    }

    state.dragging = dragState;
    if (selChanged) {
      _renderTargeted(['sidebar', 'svg', 'footer']);
      _revealSelectedCard(state.selected);
    } else {
      _renderTargeted(['svg', 'footer']);
    }
    return Boolean(dragState);
  }

  function moveDrag(svgPoint) {
    const drag = state.dragging;
    if (!drag || !svgPoint) return false;
    const plan = state.activeProject.plan;
    const dx = svgPoint.x - drag.startPt.x;
    const dy = svgPoint.y - drag.startPt.y;

    if (drag.kind === 'meuble') {
      const variant = (state.activeProject.variantes || [])[drag.variantIndex];
      const placement = variant?.placements?.find((p) => p && p.id === drag.id);
      if (!variant || !placement) return false;
      const snapped = _appComputeSnapPosition(
        plan,
        variant,
        drag.id,
        drag.startX + dx,
        drag.startY + dy,
        state.variantsView.snap
      );
      if (snapped.x !== placement.x || snapped.y !== placement.y || !drag.moved) {
        placement.x = snapped.x;
        placement.y = snapped.y;
        drag.moved = true;
        _renderTargeted(['variantStage', 'variantValidation', 'variantInspector', 'variantFooter', 'variantTabs']);
      }
      return true;
    }

    if (drag.kind === 'gauge') {
      const nextX = _appClampInt(drag.startX + dx, -100, plan.piece.largeur + 100, drag.startX);
      const nextY = _appClampInt(drag.startY + dy, -100, plan.piece.profondeur + 100, drag.startY);
      if (nextX !== state.variantsView.gauge.x || nextY !== state.variantsView.gauge.y || !drag.moved) {
        state.variantsView.gauge.x = nextX;
        state.variantsView.gauge.y = nextY;
        drag.moved = true;
        _renderTargeted(['variantStage', 'variantFooter']);
      }
      return true;
    }

    if (drag.kind === 'fixe') {
      const item = plan.fixes.find((f) => f.id === drag.id);
      if (!item) return false;
      const axisDelta = (item.mur === 'nord' || item.mur === 'sud') ? dx : dy;
      const wallLen = _appWallLength(plan.piece, item.mur);
      const maxOffset = Math.max(0, wallLen - item.largeur);
      const nextOffset = _appClampInt(drag.startOffset + axisDelta, 0, maxOffset, drag.startOffset);
      if (nextOffset !== item.offset || !drag.moved) {
        item.offset = nextOffset;
        drag.moved = true;
        _renderTargeted(['svg', 'footer']);
        _syncSidebarCardInputs('fixe', item.id, { offset: item.offset });
      }
      return true;
    }

    if (drag.kind === 'semi_fixe') {
      const item = plan.semi_fixes.find((s) => s.id === drag.id);
      if (!item) return false;
      if (drag.ancrage === 'mur') {
        const axisDelta = (item.mur === 'nord' || item.mur === 'sud') ? dx : dy;
        const wallLen = _appWallLength(plan.piece, item.mur || 'nord');
        const nextOffset = _appClampInt(drag.startOffset + axisDelta, 0, wallLen, drag.startOffset);
        if (nextOffset !== item.offset || !drag.moved) {
          item.offset = nextOffset;
          drag.moved = true;
          _renderTargeted(['svg', 'footer']);
          _syncSidebarCardInputs('semi_fixe', item.id, { offset: item.offset });
        }
      } else {
        const nextX = _appClampInt(drag.startX + dx, 0, plan.piece.largeur, drag.startX);
        const nextY = _appClampInt(drag.startY + dy, 0, plan.piece.profondeur, drag.startY);
        if (nextX !== item.x || nextY !== item.y || !drag.moved) {
          item.x = nextX;
          item.y = nextY;
          drag.moved = true;
          _renderTargeted(['svg', 'footer']);
          _syncSidebarCardInputs('semi_fixe', item.id, { x: item.x, y: item.y });
        }
      }
      return true;
    }

    if (drag.kind === 'zone_interdite') {
      const item = plan.zones_interdites.find((z) => z.id === drag.id);
      if (!item) return false;
      const maxX = Math.max(0, plan.piece.largeur - item.largeur);
      const maxY = Math.max(0, plan.piece.profondeur - item.profondeur);
      const nextX = _appClampInt(drag.startX + dx, 0, maxX, drag.startX);
      const nextY = _appClampInt(drag.startY + dy, 0, maxY, drag.startY);
      if (nextX !== item.x || nextY !== item.y || !drag.moved) {
        item.x = nextX;
        item.y = nextY;
        drag.moved = true;
        _renderTargeted(['svg', 'footer']);
        _syncSidebarCardInputs('zone_interdite', item.id, { x: item.x, y: item.y });
      }
      return true;
    }

    if (drag.kind === 'zone_interdite_resize') {
      const item = plan.zones_interdites.find((z) => z.id === drag.id);
      if (!item) return false;
      const maxW = Math.max(10, plan.piece.largeur - item.x);
      const maxH = Math.max(10, plan.piece.profondeur - item.y);
      const nextW = _appClampInt(drag.startW + dx, 10, maxW, drag.startW);
      const nextH = _appClampInt(drag.startH + dy, 10, maxH, drag.startH);
      if (nextW !== item.largeur || nextH !== item.profondeur || !drag.moved) {
        item.largeur = nextW;
        item.profondeur = nextH;
        drag.moved = true;
        _renderTargeted(['svg', 'footer', 'metrics']);
        _syncSidebarCardInputs('zone_interdite', item.id, {
          largeur: item.largeur,
          profondeur: item.profondeur,
        });
      }
      return true;
    }

    return false;
  }

  function endDrag() {
    const drag = state.dragging;
    state.dragging = null;
    if (!drag) return false;

    if (drag.kind === 'meuble') {
      const variant = (state.activeProject.variantes || [])[drag.variantIndex];
      const actuallyChanged = Boolean(
        drag.moved
        && variant
        && JSON.stringify(variant.placements) !== JSON.stringify(drag.initialPlacements)
      );
      if (actuallyChanged) {
        _pushUndoSnapshot(state.activeProject.id, drag.variantIndex, drag.initialPlacements);
        _saveActiveProject([
          'variantTabs',
          'variantToolbar',
          'variantStage',
          'variantValidation',
          'variantInspector',
          'variantFooter',
          'printHeader',
        ]);
      } else if (drag.moved) {
        _renderTargeted(['variantStage', 'variantFooter']);
      }
      return actuallyChanged;
    }

    if (drag.kind === 'gauge') {
      return Boolean(drag.moved);
    }

    if (drag.moved) {
      _saveActiveProject(['sidebar', 'svg', 'footer', 'metrics', 'slots']);
    }
    return Boolean(drag.moved);
  }

  function _buildCleanExportBaseSvg() {
    return renderPlanSvg(state.activeProject.plan, {
      layers: {
        ...state.layers,
        frontMargins: false,
        conflicts: false,
        gauge: false,
      },
      selected: null,
    });
  }

  function exportBasePlanSvg() {
    const svgString = _buildCleanExportBaseSvg();
    const filename = `roomspec-${_appSlugify(state.activeProject.nom)}-plan-base.svg`;
    resolved.download(filename, svgString, 'image/svg+xml;charset=utf-8');
    _setFeedback('success', `Plan SVG exporté (${filename}).`);
    _renderTargeted(['feedback']);
    return svgString;
  }

  async function exportBasePlanPng() {
    const svgString = _buildCleanExportBaseSvg();
    const filename = `roomspec-${_appSlugify(state.activeProject.nom)}-plan-base.png`;
    try {
      const blob = await resolved.rasterizeSvg(svgString, 2);
      resolved.download(filename, blob, 'image/png');
      _setFeedback('success', `Plan PNG exporté (${filename}).`);
      _renderTargeted(['feedback']);
      return blob;
    } catch (err) {
      _setFeedback('error', err?.message || 'Erreur lors de la génération du PNG.');
      _renderTargeted(['feedback']);
      return null;
    }
  }

  function _getActiveVariant() {
    const list = state.activeProject.variantes || [];
    if (list.length === 0) return null;
    return list[_appGetActiveVariantIndex(state.activeProject)] || null;
  }

  function setAiOptions(patch = {}, opts = {}) {
    if (patch.nbVariantes !== undefined) {
      state.aiExport.nbVariantes = _appClampInt(patch.nbVariantes, 1, 6, state.aiExport.nbVariantes);
    }
    if (patch.userInstruction !== undefined) {
      state.aiExport.userInstruction = String(patch.userInstruction ?? '');
    }
    if (patch.rawResponse !== undefined) {
      state.aiExport.rawResponse = String(patch.rawResponse ?? '');
    }
    if (opts.preserveInputs) {
      if (patch.nbVariantes !== undefined || patch.userInstruction !== undefined) {
        _renderTargeted(['aiPrompt']);
      }
    } else {
      _renderTargeted(['slots']);
    }
    return _appClone(state.aiExport);
  }

  function getInitialPrompt() {
    return buildInitialPrompt(state.activeProject.plan, {
      nbVariantes: state.aiExport.nbVariantes,
      userInstruction: state.aiExport.userInstruction,
    });
  }

  async function copyInitialPrompt() {
    const promptText = getInitialPrompt();
    try {
      await resolved.clipboard.writeText(promptText);
      _setFeedback('success', 'Paquet IA copié dans le presse-papiers.');
      _renderTargeted(['feedback']);
      return { ok: true, prompt: promptText };
    } catch (err) {
      const msg = err?.message || 'Impossible de copier le paquet IA dans le presse-papiers.';
      _setFeedback('error', msg);
      _renderTargeted(['feedback']);
      return { ok: false, error: msg };
    }
  }

  function importAiResponse(rawText = state.aiExport.rawResponse) {
    state.aiExport.rawResponse = String(rawText ?? '');
    const res = parseAiResponse(state.aiExport.rawResponse, state.activeProject.plan.meubles);
    state.aiExport.lastImportResult = res;

    if (!res.ok) {
      _setFeedback('error', res.errors[0] || "Échec de l'import de la réponse IA.");
      _renderTargeted(['aiImportStatus', 'feedback', 'slots']);
      return _appClone(res);
    }

    state.activeProject.variantes = _appClone(res.variants);
    state.activeProject.active_variant_index = 0;
    state.variantsView.selectedFurnitureId = null;
    state.variantsView.highlightedIssueIndex = null;
    _clearProjectHistory(state.activeProject.id);
    _ensureProjectSnapshots(state.activeProject, true);

    const warnSuffix = res.warnings.length > 0 ? ` (${res.warnings.length} avertissement(s))` : '';
    _setFeedback('success', `${res.variants.length} variante(s) IA importée(s)${warnSuffix}.`);
    _saveActiveProject(['nav', 'printHeader', 'slots', 'feedback']);
    return _appClone(res);
  }

  function _commitVariantMutation(targets = [
    'variantTabs',
    'variantToolbar',
    'variantStage',
    'variantValidation',
    'variantInspector',
    'variantFooter',
    'printHeader',
  ]) {
    _saveActiveProject(targets);
  }

  function selectVariantFurniture(furnitureId) {
    const next = furnitureId ? String(furnitureId) : null;
    const changed = state.variantsView.selectedFurnitureId !== next;
    state.variantsView.selectedFurnitureId = next;
    if (changed) {
      _renderTargeted(['variantStage', 'variantInspector', 'variantFooter']);
    }
    return state.variantsView.selectedFurnitureId;
  }

  function setSnapOptions(patch = {}) {
    if (patch.enabled !== undefined) {
      state.variantsView.snap.enabled = Boolean(patch.enabled);
    }
    if (patch.gridStep !== undefined) {
      const step = Number(patch.gridStep);
      state.variantsView.snap.gridStep = step === 1 ? 1 : 5;
    }
    _renderTargeted(['variantToolbar']);
    return _appClone(state.variantsView.snap);
  }

  function moveVariantFurniture(furnitureId, x, y, opts = {}) {
    const variant = _getActiveVariant();
    const vIdx = _appGetActiveVariantIndex(state.activeProject);
    if (!variant || !Array.isArray(variant.placements)) {
      return { ok: false, error: 'Aucune variante active.' };
    }
    const placement = variant.placements.find((p) => p && p.id === furnitureId);
    if (!placement) {
      return { ok: false, error: `Meuble non placé : ${furnitureId}` };
    }
    const rawX = Number(x);
    const rawY = Number(y);
    if (!Number.isFinite(rawX) || !Number.isFinite(rawY)) {
      return { ok: false, error: 'Coordonnées invalides.' };
    }
    const coords = opts.snap
      ? _appComputeSnapPosition(state.activeProject.plan, variant, furnitureId, rawX, rawY, state.variantsView.snap)
      : { x: Math.round(rawX), y: Math.round(rawY) };

    if (coords.x === placement.x && coords.y === placement.y) {
      return { ok: true, changed: false, placement: _appClone(placement) };
    }
    if (opts.recordHistory !== false) {
      _pushUndoSnapshot(state.activeProject.id, vIdx, variant.placements);
    }
    placement.x = coords.x;
    placement.y = coords.y;
    const targets = opts.preserveInspector
      ? ['variantTabs', 'variantToolbar', 'variantStage', 'variantValidation', 'variantFooter', 'printHeader']
      : ['variantTabs', 'variantToolbar', 'variantStage', 'variantValidation', 'variantInspector', 'variantFooter', 'printHeader'];
    _commitVariantMutation(targets);
    return { ok: true, changed: true, placement: _appClone(placement) };
  }

  function nudgeSelectedFurniture(dx, dy) {
    const id = state.variantsView.selectedFurnitureId;
    if (!id) return { ok: false, error: 'Aucun meuble sélectionné.' };
    const variant = _getActiveVariant();
    const placement = variant?.placements?.find((p) => p && p.id === id);
    if (!placement) return { ok: false, error: `Meuble non placé : ${id}` };
    return moveVariantFurniture(id, placement.x + dx, placement.y + dy, { snap: false, recordHistory: true });
  }

  function rotateVariantFurniture(furnitureId = state.variantsView.selectedFurnitureId, opts = {}) {
    if (!furnitureId) return { ok: false, error: 'Aucun meuble sélectionné.' };
    const variant = _getActiveVariant();
    const vIdx = _appGetActiveVariantIndex(state.activeProject);
    if (!variant || !Array.isArray(variant.placements)) {
      return { ok: false, error: 'Aucune variante active.' };
    }
    const placement = variant.placements.find((p) => p && p.id === furnitureId);
    const meuble = (state.activeProject.plan.meubles || []).find((m) => m && m.id === furnitureId);
    if (!placement || !meuble) {
      return { ok: false, error: `Meuble introuvable : ${furnitureId}` };
    }

    const currentRot = _appValidRotations.includes(placement.rotation) ? placement.rotation : 0;
    let nextRot = currentRot;
    if (opts.rotation !== undefined) {
      const candidate = Number(opts.rotation);
      nextRot = _appValidRotations.includes(candidate) ? candidate : currentRot;
    } else if (opts.force) {
      nextRot = (currentRot + 90) % 360;
    } else {
      const allowed = Array.isArray(meuble.rotations) && meuble.rotations.length > 0
        ? meuble.rotations
        : _appValidRotations;
      const startIdx = _appValidRotations.indexOf(currentRot);
      for (let step = 1; step <= 4; step += 1) {
        const cand = _appValidRotations[(startIdx + step) % 4];
        if (allowed.includes(cand)) {
          nextRot = cand;
          break;
        }
      }
      if (nextRot === currentRot && allowed.length <= 1) {
        _setFeedback('info', `Seule la rotation ${currentRot}° est autorisée pour « ${meuble.nom || meuble.id} » (Shift+R pour forcer).`);
        _renderTargeted(['feedback']);
        return { ok: true, changed: false, placement: _appClone(placement) };
      }
    }

    const nextFace = CANONICAL_FACE_AVANT[nextRot] || placement.face_avant || 'sud';
    if (placement.rotation === nextRot && placement.face_avant === nextFace) {
      return { ok: true, changed: false, placement: _appClone(placement) };
    }

    _pushUndoSnapshot(state.activeProject.id, vIdx, variant.placements);
    placement.rotation = nextRot;
    placement.face_avant = nextFace;
    _commitVariantMutation();
    return { ok: true, changed: true, placement: _appClone(placement) };
  }

  function updateVariantPlacement(furnitureId, patch = {}, opts = {}) {
    const variant = _getActiveVariant();
    const vIdx = _appGetActiveVariantIndex(state.activeProject);
    if (!variant || !Array.isArray(variant.placements)) {
      return { ok: false, error: 'Aucune variante active.' };
    }
    const placement = variant.placements.find((p) => p && p.id === furnitureId);
    if (!placement) {
      return { ok: false, error: `Meuble non placé : ${furnitureId}` };
    }

    const nextX = patch.x !== undefined && Number.isFinite(Number(patch.x))
      ? Math.round(Number(patch.x))
      : placement.x;
    const nextY = patch.y !== undefined && Number.isFinite(Number(patch.y))
      ? Math.round(Number(patch.y))
      : placement.y;
    let nextRot = placement.rotation;
    let nextFace = placement.face_avant;
    if (patch.rotation !== undefined) {
      const r = Number(patch.rotation);
      if (_appValidRotations.includes(r)) {
        nextRot = r;
        nextFace = CANONICAL_FACE_AVANT[r];
      }
    }
    if (patch.face_avant !== undefined) {
      nextFace = String(patch.face_avant);
    }

    if (
      nextX === placement.x
      && nextY === placement.y
      && nextRot === placement.rotation
      && nextFace === placement.face_avant
    ) {
      return { ok: true, changed: false, placement: _appClone(placement) };
    }

    if (opts.recordHistory !== false) {
      _pushUndoSnapshot(state.activeProject.id, vIdx, variant.placements);
    }
    placement.x = nextX;
    placement.y = nextY;
    placement.rotation = nextRot;
    placement.face_avant = nextFace;

    const targets = opts.preserveInspector
      ? ['variantTabs', 'variantToolbar', 'variantStage', 'variantValidation', 'variantFooter', 'printHeader']
      : ['variantTabs', 'variantToolbar', 'variantStage', 'variantValidation', 'variantInspector', 'variantFooter', 'printHeader'];
    _commitVariantMutation(targets);
    return { ok: true, changed: true, placement: _appClone(placement) };
  }

  function undoVariant(variantIndex = _appGetActiveVariantIndex(state.activeProject)) {
    const variants = state.activeProject.variantes || [];
    const variant = variants[variantIndex];
    if (!variant) return { ok: false, error: 'Aucune variante active.' };
    const hist = _getVariantHistory(state.activeProject.id, variantIndex);
    if (hist.undo.length === 0) {
      return { ok: false, error: 'Rien à annuler.' };
    }
    const prev = hist.undo.pop();
    hist.redo.push(_appClone(variant.placements));
    if (hist.redo.length > _appMaxUndoSteps) {
      hist.redo.splice(0, hist.redo.length - _appMaxUndoSteps);
    }
    variant.placements = _appClone(prev);
    state.variantsView.highlightedIssueIndex = null;
    _commitVariantMutation();
    return { ok: true };
  }

  function redoVariant(variantIndex = _appGetActiveVariantIndex(state.activeProject)) {
    const variants = state.activeProject.variantes || [];
    const variant = variants[variantIndex];
    if (!variant) return { ok: false, error: 'Aucune variante active.' };
    const hist = _getVariantHistory(state.activeProject.id, variantIndex);
    if (hist.redo.length === 0) {
      return { ok: false, error: 'Rien à rétablir.' };
    }
    const next = hist.redo.pop();
    hist.undo.push(_appClone(variant.placements));
    if (hist.undo.length > _appMaxUndoSteps) {
      hist.undo.splice(0, hist.undo.length - _appMaxUndoSteps);
    }
    variant.placements = _appClone(next);
    state.variantsView.highlightedIssueIndex = null;
    _commitVariantMutation();
    return { ok: true };
  }

  function resetVariantToSnapshot(variantIndex = _appGetActiveVariantIndex(state.activeProject)) {
    const variants = state.activeProject.variantes || [];
    if (variantIndex < 0 || variantIndex >= variants.length) {
      return { ok: false, error: 'Variante introuvable.' };
    }
    _ensureProjectSnapshots(state.activeProject);
    const snap = _snapshotStore[state.activeProject.id]?.[variantIndex];
    if (!Array.isArray(snap)) {
      return { ok: false, error: "Aucun snapshot d'import IA disponible pour cette variante." };
    }
    const variant = variants[variantIndex];
    if (JSON.stringify(variant.placements) === JSON.stringify(snap)) {
      _setFeedback('info', "La variante correspond déjà à l'import IA.");
      _renderTargeted(['feedback']);
      return { ok: true, changed: false };
    }
    _pushUndoSnapshot(state.activeProject.id, variantIndex, variant.placements);
    variant.placements = _appClone(snap);
    state.variantsView.highlightedIssueIndex = null;
    _setFeedback('info', `Variante « ${variant.nom || `Variante ${variantIndex + 1}`} » réinitialisée à l'import IA.`);
    _saveActiveProject([
      'variantTabs',
      'variantToolbar',
      'variantStage',
      'variantValidation',
      'variantInspector',
      'variantFooter',
      'printHeader',
      'feedback',
    ]);
    return { ok: true, changed: true };
  }

  function getVariantValidation(variantIndex = _appGetActiveVariantIndex(state.activeProject)) {
    const variants = state.activeProject.variantes || [];
    const variant = variants[variantIndex];
    if (!variant) return null;
    return validateVariant(state.activeProject.plan, variant);
  }

  function getRenderedVariantSvg(variantIndex = _appGetActiveVariantIndex(state.activeProject)) {
    const variants = state.activeProject.variantes || [];
    const idx = Math.max(0, Math.min(variantIndex, Math.max(0, variants.length - 1)));
    const variant = variants[idx];
    if (!variant) return _appRenderBaseSvg(state);
    const activeIdx = _appGetActiveVariantIndex(state.activeProject);
    if (idx === activeIdx) {
      return _appRenderVariantSvg(state);
    }
    const report = validateVariant(state.activeProject.plan, variant);
    return renderPlanSvg(state.activeProject.plan, {
      variant,
      validationReport: report,
      layers: { ...state.layers, gauge: false },
    });
  }

  function getRenderedComparisonSvg() {
    return _appRenderComparisonSvg(state);
  }

  function selectVariant(variantIndex) {
    const variants = state.activeProject.variantes || [];
    if (variants.length === 0) return -1;
    const idx = _appClampInt(variantIndex, 0, variants.length - 1, 0);
    state.activeProject.active_variant_index = idx;
    state.variantsView.highlightedIssueIndex = null;
    state.variantsView.selectedFurnitureId = null;
    _saveActiveProject(['slots', 'printHeader']);
    return idx;
  }

  function setVariantDisplayMode(mode) {
    if (mode !== 'tabs' && mode !== 'comparison') {
      return state.variantsView.displayMode;
    }
    state.variantsView.displayMode = mode;
    _renderTargeted(['slots', 'printHeader']);
    return state.variantsView.displayMode;
  }

  function highlightIssue(issueIndex) {
    if (issueIndex === null || issueIndex === undefined) {
      state.variantsView.highlightedIssueIndex = null;
    } else {
      const idx = Number(issueIndex);
      if (!Number.isInteger(idx) || idx < 0) {
        state.variantsView.highlightedIssueIndex = null;
      } else {
        state.variantsView.highlightedIssueIndex =
          state.variantsView.highlightedIssueIndex === idx ? null : idx;
        if (state.variantsView.highlightedIssueIndex !== null) {
          const report = getVariantValidation();
          const issue = report?.issues?.[idx];
          if (issue?.furnitureId && (state.activeProject.plan.meubles || []).some((m) => m.id === issue.furnitureId)) {
            state.variantsView.selectedFurnitureId = issue.furnitureId;
          }
        }
      }
    }
    _renderTargeted(['variantStage', 'variantValidation', 'variantInspector', 'variantFooter']);
    return state.variantsView.highlightedIssueIndex;
  }

  let _activeDomDragStop = null;

  function _attachDragListeners(stageSelector, onMovePt, onFinish) {
    const dragHost = (typeof window !== 'undefined' && typeof window.addEventListener === 'function')
      ? window
      : (typeof document !== 'undefined' && typeof document.addEventListener === 'function')
        ? document
        : rootEl;

    if (!dragHost || typeof dragHost.addEventListener !== 'function') return;

    const handleMove = (moveEvt) => {
      const curSvg = rootEl.querySelector?.(`${stageSelector} svg`);
      const pt = _appClientToSvgPoint(curSvg, moveEvt.clientX, moveEvt.clientY);
      if (pt) onMovePt(pt);
    };

    const cleanup = () => {
      dragHost.removeEventListener('pointermove', handleMove);
      dragHost.removeEventListener('pointerup', handleUp);
      dragHost.removeEventListener('pointercancel', handleUp);
      _activeDomDragStop = null;
    };

    const handleUp = () => {
      cleanup();
      onFinish();
    };

    if (_activeDomDragStop) _activeDomDragStop();
    _activeDomDragStop = cleanup;
    dragHost.addEventListener('pointermove', handleMove);
    dragHost.addEventListener('pointerup', handleUp);
    dragHost.addEventListener('pointercancel', handleUp);
  }

  function _onPointerDown(event) {
    if (event.button !== undefined && event.button !== 0) return;

    const baseStageEl = event.target?.closest?.('[data-svg-stage="base"]');
    if (baseStageEl) {
      const svgEl = baseStageEl.querySelector?.('svg')
        || event.target?.closest?.('svg')
        || rootEl.querySelector?.('[data-svg-stage="base"] svg');
      const entityEl = event.target?.closest?.('[data-entity-kind][data-entity-id]');
      if (!entityEl) {
        selectEntity(null);
        return;
      }

      const kind = entityEl.dataset.entityKind;
      const id = entityEl.dataset.entityId;
      if (
        kind !== 'fixe'
        && kind !== 'semi_fixe'
        && kind !== 'zone_interdite'
        && kind !== 'zone_interdite_resize'
      ) {
        return;
      }

      event.preventDefault?.();
      const startPt = _appClientToSvgPoint(svgEl, event.clientX, event.clientY) || { x: 0, y: 0 };
      startDrag(kind, id, startPt);
      _attachDragListeners(
        '[data-svg-stage="base"]',
        (pt) => moveDrag(pt),
        () => endDrag()
      );
      return;
    }

    const varStageEl = event.target?.closest?.('[data-svg-stage="variants"]');
    if (varStageEl) {
      const svgEl = varStageEl.querySelector?.('svg')
        || event.target?.closest?.('svg')
        || rootEl.querySelector?.('[data-svg-stage="variants"] svg');

      if (state.variantsView.rulerActive) {
        event.preventDefault?.();
        const startPt = _appClientToSvgPoint(svgEl, event.clientX, event.clientY) || { x: 0, y: 0 };
        const rx1 = Math.round(startPt.x);
        const ry1 = Math.round(startPt.y);
        state.variantsView.ruler = { x1: rx1, y1: ry1, x2: rx1, y2: ry1 };
        _renderTargeted(['variantStage', 'variantToolbar', 'variantFooter']);
        _attachDragListeners(
          '[data-svg-stage="variants"]',
          (pt) => {
            if (state.variantsView.ruler) {
              state.variantsView.ruler.x2 = Math.round(pt.x);
              state.variantsView.ruler.y2 = Math.round(pt.y);
              _renderTargeted(['variantStage', 'variantFooter']);
            }
          },
          () => {
            _renderTargeted(['variantStage', 'variantToolbar', 'variantFooter']);
          }
        );
        return;
      }

      const entityEl = event.target?.closest?.('[data-entity-kind]');
      if (!entityEl) {
        selectVariantFurniture(null);
        return;
      }

      const kind = entityEl.dataset.entityKind;
      if (kind === 'gauge') {
        event.preventDefault?.();
        const startPt = _appClientToSvgPoint(svgEl, event.clientX, event.clientY) || { x: 0, y: 0 };
        startDrag('gauge', 'gauge', startPt);
        _attachDragListeners(
          '[data-svg-stage="variants"]',
          (pt) => moveDrag(pt),
          () => endDrag()
        );
        return;
      }

      if (kind === 'meuble' && entityEl.dataset.entityId) {
        event.preventDefault?.();
        const startPt = _appClientToSvgPoint(svgEl, event.clientX, event.clientY) || { x: 0, y: 0 };
        startDrag('meuble', entityEl.dataset.entityId, startPt);
        _attachDragListeners(
          '[data-svg-stage="variants"]',
          (pt) => moveDrag(pt),
          () => endDrag()
        );
      }
    }
  }

  function _onKeyDown(event) {
    if (!event) return;
    if (_appHandledKeyEvents) {
      if (_appHandledKeyEvents.has(event)) return;
      _appHandledKeyEvents.add(event);
    }

    if (state.activeView !== 'variants' || state.variantsView.displayMode !== 'tabs') return;

    const target = event.target;
    const tag = target?.tagName ? String(target.tagName).toUpperCase() : '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
      return;
    }

    const key = String(event.key || '');
    const lower = key.toLowerCase();
    const hasMod = Boolean(event.ctrlKey || event.metaKey);

    if (hasMod && !event.altKey) {
      if (lower === 'z' && !event.shiftKey) {
        event.preventDefault?.();
        undoVariant();
        return;
      }
      if (lower === 'y' || (lower === 'z' && event.shiftKey)) {
        event.preventDefault?.();
        redoVariant();
        return;
      }
    }

    if (hasMod || event.altKey) return;
    if (!state.variantsView.selectedFurnitureId) return;

    const step = event.shiftKey ? 5 : 1;
    if (key === 'ArrowLeft') {
      event.preventDefault?.();
      nudgeSelectedFurniture(-step, 0);
    } else if (key === 'ArrowRight') {
      event.preventDefault?.();
      nudgeSelectedFurniture(step, 0);
    } else if (key === 'ArrowUp') {
      event.preventDefault?.();
      nudgeSelectedFurniture(0, -step);
    } else if (key === 'ArrowDown') {
      event.preventDefault?.();
      nudgeSelectedFurniture(0, step);
    } else if (lower === 'r') {
      event.preventDefault?.();
      rotateVariantFurniture(state.variantsView.selectedFurnitureId, { force: Boolean(event.shiftKey) });
    }
  }

  function setGaugeOptions(patch = {}) {
    if (patch.enabled !== undefined) {
      const en = Boolean(patch.enabled);
      state.layers.gauge = en;
      state.variantsView.gauge.enabled = en;
      store.savePreferences({ layers: state.layers });
    }
    if (patch.diameter !== undefined) {
      state.variantsView.gauge.diameter = Number(patch.diameter) === 90 ? 90 : 70;
    }
    if (patch.x !== undefined && Number.isFinite(Number(patch.x))) {
      state.variantsView.gauge.x = Math.round(Number(patch.x));
    }
    if (patch.y !== undefined && Number.isFinite(Number(patch.y))) {
      state.variantsView.gauge.y = Math.round(Number(patch.y));
    }
    _renderTargeted(['toolbar', 'variantToolbar', 'variantStage', 'variantFooter']);
    const gaugeState = {
      ...state.variantsView.gauge,
      collides: _appDoesGaugeCollide(state.activeProject.plan, _getActiveVariant(), state.variantsView.gauge),
    };
    return _appClone(gaugeState);
  }

  function setRulerActive(enabled) {
    state.variantsView.rulerActive = Boolean(enabled);
    _renderTargeted(['variantToolbar', 'variantStage', 'variantFooter']);
    return state.variantsView.rulerActive;
  }

  function clearRuler() {
    state.variantsView.ruler = null;
    _renderTargeted(['variantToolbar', 'variantStage', 'variantFooter']);
    return null;
  }

  function setRefinementInstruction(text) {
    state.variantsView.refinementInstruction = String(text ?? '');
    return state.variantsView.refinementInstruction;
  }

  function getCorrectionPrompt(variantIndex = _appGetActiveVariantIndex(state.activeProject)) {
    const variant = (state.activeProject.variantes || [])[variantIndex];
    if (!variant) return '';
    const report = validateVariant(state.activeProject.plan, variant);
    return buildCorrectionPrompt(state.activeProject.plan, variant, report);
  }

  async function copyCorrectionPrompt(variantIndex = _appGetActiveVariantIndex(state.activeProject)) {
    const variant = (state.activeProject.variantes || [])[variantIndex];
    if (!variant) {
      const errMsg = 'Aucune variante active à corriger.';
      _setFeedback('error', errMsg);
      _renderTargeted(['feedback']);
      return { ok: false, error: errMsg };
    }
    const promptText = getCorrectionPrompt(variantIndex);
    try {
      await resolved.clipboard.writeText(promptText);
      _setFeedback('success', 'Relance corrections copiée dans le presse-papiers.');
      _renderTargeted(['feedback']);
      return { ok: true, prompt: promptText };
    } catch (err) {
      const msg = err?.message || 'Impossible de copier la relance corrections.';
      _setFeedback('error', msg);
      _renderTargeted(['feedback']);
      return { ok: false, error: msg };
    }
  }

  function getRefinementPrompt(variantIndex = _appGetActiveVariantIndex(state.activeProject)) {
    const variant = (state.activeProject.variantes || [])[variantIndex];
    if (!variant) return '';
    const report = validateVariant(state.activeProject.plan, variant);
    return buildRefinementPrompt(
      state.activeProject.plan,
      variant,
      state.variantsView.refinementInstruction,
      report
    );
  }

  async function copyRefinementPrompt(variantIndex = _appGetActiveVariantIndex(state.activeProject)) {
    const variant = (state.activeProject.variantes || [])[variantIndex];
    if (!variant) {
      const errMsg = 'Aucune variante active à affiner.';
      _setFeedback('error', errMsg);
      _renderTargeted(['feedback']);
      return { ok: false, error: errMsg };
    }
    const promptText = getRefinementPrompt(variantIndex);
    try {
      await resolved.clipboard.writeText(promptText);
      _setFeedback('success', "Relance d'affinage copiée dans le presse-papiers.");
      _renderTargeted(['feedback']);
      return { ok: true, prompt: promptText };
    } catch (err) {
      const msg = err?.message || "Impossible de copier la relance d'affinage.";
      _setFeedback('error', msg);
      _renderTargeted(['feedback']);
      return { ok: false, error: msg };
    }
  }

  function _buildCleanExportVariantSvg(variantIndex = _appGetActiveVariantIndex(state.activeProject)) {
    const variants = state.activeProject.variantes || [];
    const idx = Math.max(0, Math.min(variantIndex, Math.max(0, variants.length - 1)));
    const variant = variants[idx];
    if (!variant) return _buildCleanExportBaseSvg();
    const report = validateVariant(state.activeProject.plan, variant);
    return renderPlanSvg(state.activeProject.plan, {
      variant,
      validationReport: report,
      layers: {
        ...state.layers,
        gauge: false,
      },
      selected: null,
      highlightedIssueIndex: null,
      gauge: null,
      ruler: null,
    });
  }

  function exportVariantSvg(variantIndex = _appGetActiveVariantIndex(state.activeProject)) {
    const variant = (state.activeProject.variantes || [])[variantIndex];
    const svgString = _buildCleanExportVariantSvg(variantIndex);
    const vSlug = _appSlugify(variant?.nom || `variante-${variantIndex + 1}`);
    const filename = `roomspec-${_appSlugify(state.activeProject.nom)}-${vSlug}.svg`;
    resolved.download(filename, svgString, 'image/svg+xml;charset=utf-8');
    _setFeedback('success', `Variante SVG exportée (${filename}).`);
    _renderTargeted(['feedback']);
    return svgString;
  }

  async function exportVariantPng(variantIndex = _appGetActiveVariantIndex(state.activeProject)) {
    const variant = (state.activeProject.variantes || [])[variantIndex];
    const svgString = _buildCleanExportVariantSvg(variantIndex);
    const vSlug = _appSlugify(variant?.nom || `variante-${variantIndex + 1}`);
    const filename = `roomspec-${_appSlugify(state.activeProject.nom)}-${vSlug}.png`;
    try {
      const blob = await resolved.rasterizeSvg(svgString, 2);
      resolved.download(filename, blob, 'image/png');
      _setFeedback('success', `Variante PNG exportée (${filename}).`);
      _renderTargeted(['feedback']);
      return blob;
    } catch (err) {
      _setFeedback('error', err?.message || 'Erreur lors de la génération du PNG.');
      _renderTargeted(['feedback']);
      return null;
    }
  }

  function exportComparisonSvg() {
    const svgString = _appRenderComparisonSvg(state);
    const filename = `roomspec-${_appSlugify(state.activeProject.nom)}-comparatif.svg`;
    resolved.download(filename, svgString, 'image/svg+xml;charset=utf-8');
    _setFeedback('success', `Planche comparative SVG exportée (${filename}).`);
    _renderTargeted(['feedback']);
    return svgString;
  }

  async function exportComparisonPng() {
    const svgString = _appRenderComparisonSvg(state);
    const filename = `roomspec-${_appSlugify(state.activeProject.nom)}-comparatif.png`;
    try {
      const blob = await resolved.rasterizeSvg(svgString, 2);
      resolved.download(filename, blob, 'image/png');
      _setFeedback('success', `Planche comparative PNG exportée (${filename}).`);
      _renderTargeted(['feedback']);
      return blob;
    } catch (err) {
      _setFeedback('error', err?.message || 'Erreur lors de la génération du PNG.');
      _renderTargeted(['feedback']);
      return null;
    }
  }

  function _onClick(event) {
    const actionEl = event.target?.closest?.('[data-action]');
    if (!actionEl) {
      const compCard = event.target?.closest?.('[data-variant-index]');
      if (compCard && state.variantsView.displayMode === 'comparison') {
        const idx = Number(compCard.dataset.variantIndex);
        if (Number.isInteger(idx)) {
          state.variantsView.displayMode = 'tabs';
          selectVariant(idx);
        }
      }
      return;
    }
    const action = actionEl.dataset.action;
    const id = actionEl.dataset.id;

    if (action === 'switch-view') {
      setView(actionEl.dataset.viewTarget);
    } else if (action === 'dismiss-feedback') {
      _setFeedback(null, null);
      _renderTargeted(['feedback']);
    } else if (action === 'project-new-open') {
      state.projectDialog = { mode: 'create', value: '' };
      _renderTargeted(['header']);
      rootEl.querySelector?.('[data-field="project-dialog-input"]')?.focus?.();
    } else if (action === 'project-rename-open') {
      state.projectDialog = { mode: 'rename', value: state.activeProject.nom };
      _renderTargeted(['header']);
      const inp = rootEl.querySelector?.('[data-field="project-dialog-input"]');
      inp?.focus?.();
      inp?.select?.();
    } else if (action === 'project-dialog-cancel') {
      state.projectDialog = null;
      _renderTargeted(['header']);
    } else if (action === 'project-duplicate') {
      duplicateProject();
    } else if (action === 'project-delete-open') {
      if (state.catalog.projects.length <= 1) {
        deleteProject();
      } else {
        state.projectDialog = { mode: 'delete', value: '' };
        _renderTargeted(['header']);
      }
    } else if (action === 'project-delete-confirm') {
      deleteProject();
    } else if (action === 'project-export-json') {
      exportProjectJson();
    } else if (action === 'project-import-json') {
      rootEl.querySelector?.('[data-action="project-import-file"]')?.click?.();
    } else if (action === 'export-base-svg') {
      exportBasePlanSvg();
    } else if (action === 'export-base-png') {
      void exportBasePlanPng();
    } else if (action === 'export-variant-svg') {
      exportVariantSvg();
    } else if (action === 'export-variant-png') {
      void exportVariantPng();
    } else if (action === 'export-comparison-svg') {
      exportComparisonSvg();
    } else if (action === 'export-comparison-png') {
      void exportComparisonPng();
    } else if (action === 'print-plan') {
      resolved.print();
    } else if (action === 'copy-initial-prompt') {
      void copyInitialPrompt();
    } else if (action === 'copy-correction-prompt') {
      void copyCorrectionPrompt();
    } else if (action === 'copy-refinement-prompt') {
      const ta = rootEl.querySelector?.('[data-variant-field="refinementInstruction"]');
      if (ta) state.variantsView.refinementInstruction = String(ta.value ?? '');
      void copyRefinementPrompt();
    } else if (action === 'import-ai-response') {
      const ta = rootEl.querySelector?.('[data-ai-field="rawResponse"]');
      importAiResponse(ta ? ta.value : state.aiExport.rawResponse);
    } else if (action === 'clear-ai-response') {
      state.aiExport.rawResponse = '';
      state.aiExport.lastImportResult = null;
      _renderTargeted(['slots']);
    } else if (action === 'select-variant') {
      selectVariant(Number(actionEl.dataset.variantIndex));
    } else if (action === 'set-variant-mode') {
      setVariantDisplayMode(actionEl.dataset.variantMode);
    } else if (action === 'highlight-issue') {
      highlightIssue(Number(actionEl.dataset.issueIndex));
    } else if (action === 'variant-undo') {
      undoVariant();
    } else if (action === 'variant-redo') {
      redoVariant();
    } else if (action === 'variant-reset-snapshot') {
      resetVariantToSnapshot();
    } else if (action === 'variant-rotate') {
      rotateVariantFurniture(id || state.variantsView.selectedFurnitureId, { force: false });
    } else if (action === 'variant-rotate-force') {
      rotateVariantFurniture(id || state.variantsView.selectedFurnitureId, { force: true });
    } else if (action === 'set-gauge-diameter') {
      const dia = Number(actionEl.dataset.diameter) === 90 ? 90 : 70;
      setGaugeOptions({ enabled: true, diameter: dia });
    } else if (action === 'toggle-ruler') {
      setRulerActive(!state.variantsView.rulerActive);
    } else if (action === 'clear-ruler') {
      clearRuler();
    } else if (action === 'add-zone') {
      addForbiddenZone();
    } else if (action === 'dup-zone') {
      duplicateForbiddenZone(id);
    } else if (action === 'del-zone') {
      removeForbiddenZone(id);
    } else if (action === 'add-fixe') {
      addFixe(actionEl.dataset.fixeType || 'porte');
    } else if (action === 'dup-fixe') {
      duplicateFixe(id);
    } else if (action === 'del-fixe') {
      removeFixe(id);
    } else if (action === 'add-semi-fixe') {
      addSemiFixe();
    } else if (action === 'dup-semi-fixe') {
      duplicateSemiFixe(id);
    } else if (action === 'del-semi-fixe') {
      removeSemiFixe(id);
    } else if (action === 'add-preset-furniture') {
      const sel = rootEl.querySelector?.('[data-action="preset-select"]');
      addFurnitureFromPreset(sel?.value || FURNITURE_PRESETS[0]?.id);
    } else if (action === 'add-custom-furniture') {
      addCustomFurniture();
    } else if (action === 'dup-meuble') {
      duplicateFurniture(id);
    } else if (action === 'del-meuble') {
      removeFurniture(id);
    } else if (action === 'select-entity') {
      selectEntity({ kind: actionEl.dataset.kind, id: actionEl.dataset.id });
    }
  }

  function _onInput(event) {
    const el = event.target;
    if (!el) return;
    if (el.dataset?.aiField) {
      setAiOptions({ [el.dataset.aiField]: el.value }, { preserveInputs: true });
      return;
    }
    if (el.dataset?.variantField === 'refinementInstruction') {
      state.variantsView.refinementInstruction = String(el.value ?? '');
      return;
    }
    if (el.dataset?.variantInspector) {
      const prop = el.dataset.variantInspector;
      const id = el.dataset.id;
      if (prop === 'x' || prop === 'y') {
        const parsed = Number(el.value);
        if (el.value === '' || !Number.isFinite(parsed)) return;
        updateVariantPlacement(id, { [prop]: parsed }, { preserveInspector: true });
      }
      return;
    }
    if (el.dataset?.entity) {
      _applyFormFieldUpdate(el, false);
    }
  }

  function _onChange(event) {
    const el = event.target;
    if (!el) return;
    if (el.dataset?.action === 'project-select') {
      switchProject(el.value);
    } else if (el.dataset?.action === 'project-import-file') {
      const file = el.files?.[0];
      if (!file) return;
      Promise.resolve(file.text()).then((text) => {
        importProjectJson(text);
        el.value = '';
      });
    } else if (el.dataset?.layerToggle) {
      setLayer(el.dataset.layerToggle, Boolean(el.checked));
    } else if (el.dataset?.snapToggle === 'enabled') {
      setSnapOptions({ enabled: Boolean(el.checked) });
    } else if (el.dataset?.snapGrid !== undefined) {
      setSnapOptions({ gridStep: Number(el.value) });
    } else if (el.dataset?.aiField) {
      setAiOptions({ [el.dataset.aiField]: el.value }, { preserveInputs: true });
    } else if (el.dataset?.variantField === 'refinementInstruction') {
      state.variantsView.refinementInstruction = String(el.value ?? '');
    } else if (el.dataset?.variantInspector) {
      const prop = el.dataset.variantInspector;
      const id = el.dataset.id;
      if (prop === 'rotation') {
        updateVariantPlacement(id, { rotation: Number(el.value) });
      } else if (prop === 'x' || prop === 'y') {
        const parsed = Number(el.value);
        if (Number.isFinite(parsed)) {
          updateVariantPlacement(id, { [prop]: parsed });
        }
      }
    } else if (el.dataset?.entity) {
      _applyFormFieldUpdate(el, true);
    }
  }

  function _onSubmit(event) {
    const form = event.target?.closest?.('[data-project-dialog]');
    if (!form) return;
    event.preventDefault();
    const mode = form.dataset.projectDialog;
    const input = form.querySelector('[data-field="project-dialog-input"]');
    const val = input ? input.value : '';
    if (mode === 'create') {
      createProject(val);
    } else if (mode === 'rename') {
      renameProject(val);
    }
  }

  _renderAll();

  if (_hasRichDom(rootEl)) {
    rootEl.addEventListener('click', _onClick);
    rootEl.addEventListener('input', _onInput);
    rootEl.addEventListener('change', _onChange);
    rootEl.addEventListener('submit', _onSubmit);
    rootEl.addEventListener('pointerdown', _onPointerDown);
    rootEl.addEventListener('keydown', _onKeyDown);
  }
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('keydown', _onKeyDown);
  }

  function destroy() {
    if (_activeDomDragStop) _activeDomDragStop();
    if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('keydown', _onKeyDown);
    }
    if (_hasRichDom(rootEl) && typeof rootEl.removeEventListener === 'function') {
      rootEl.removeEventListener('click', _onClick);
      rootEl.removeEventListener('input', _onInput);
      rootEl.removeEventListener('change', _onChange);
      rootEl.removeEventListener('submit', _onSubmit);
      rootEl.removeEventListener('pointerdown', _onPointerDown);
      rootEl.removeEventListener('keydown', _onKeyDown);
    }
  }

  return {
    getState() {
      const activeIdx = _appGetActiveVariantIndex(state.activeProject);
      const hist = _getVariantHistory(state.activeProject.id, activeIdx);
      const activeVar = (state.activeProject.variantes || [])[activeIdx] || null;
      return _appClone({
        activeProjectId: state.activeProject.id,
        projects: state.catalog.projects,
        project: state.activeProject,
        activeView: state.activeView,
        layers: state.layers,
        selected: state.selected,
        feedback: state.feedback,
        dragging: state.dragging,
        aiExport: state.aiExport,
        variantsView: {
          ...state.variantsView,
          activeVariantIndex: activeIdx,
          canUndo: hist.undo.length > 0,
          canRedo: hist.redo.length > 0,
          gauge: {
            ...state.variantsView.gauge,
            collides: _appDoesGaugeCollide(state.activeProject.plan, activeVar, state.variantsView.gauge),
          },
        },
      });
    },
    getRenderedSvg() {
      return _appRenderBaseSvg(state);
    },
    setView,
    setLayer,
    selectEntity,
    createProject,
    renameProject,
    duplicateProject,
    switchProject,
    deleteProject,
    exportProjectJson,
    importProjectJson,
    updatePiece,
    addForbiddenZone,
    updateForbiddenZone,
    duplicateForbiddenZone,
    removeForbiddenZone,
    addFixe,
    updateFixe,
    duplicateFixe,
    removeFixe,
    addSemiFixe,
    updateSemiFixe,
    duplicateSemiFixe,
    removeSemiFixe,
    addFurnitureFromPreset,
    addCustomFurniture,
    updateFurniture,
    duplicateFurniture,
    removeFurniture,
    startDrag,
    moveDrag,
    endDrag,
    exportBasePlanSvg,
    exportBasePlanPng,
    setAiOptions,
    getInitialPrompt,
    copyInitialPrompt,
    importAiResponse,
    getVariantValidation,
    getRenderedVariantSvg,
    getRenderedComparisonSvg,
    selectVariant,
    setVariantDisplayMode,
    highlightIssue,
    selectVariantFurniture,
    setSnapOptions,
    moveVariantFurniture,
    nudgeSelectedFurniture,
    rotateVariantFurniture,
    updateVariantPlacement,
    resetVariantToSnapshot,
    undoVariant,
    redoVariant,
    setGaugeOptions,
    setRulerActive,
    clearRuler,
    setRefinementInstruction,
    getCorrectionPrompt,
    copyCorrectionPrompt,
    getRefinementPrompt,
    copyRefinementPrompt,
    exportVariantSvg,
    exportVariantPng,
    exportComparisonSvg,
    exportComparisonPng,
    destroy,
  };
}

function _appAutoBoot() {
  if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return;
  const rootEl = document.getElementById('roomspec-app');
  if (rootEl) {
    initApp(rootEl);
  }
}

if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', _appAutoBoot);
  } else {
    _appAutoBoot();
  }
}
