import { computeUsableArea } from './geometry.js';
import { FURNITURE_PRESETS } from './presets.js';
import { createProjectStore } from './storage.js';
import { renderPlanSvg, svgToPngBlob } from './svg.js';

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

function _appNormalizeFixe(fix, piece, prevFix = null) {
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
    const typeChanged = prevFix && prevFix.type !== type;
    if (typeChanged) {
      base.epaisseur = 0;
    }
    const gonds = _appGondsModes.some((g) => g.value === fix.gonds)
      ? fix.gonds
      : (type === 'fenetre' ? 'double' : 'debut');
    const gondsChanged = prevFix && prevFix.gonds !== gonds;
    let deb = _appClampInt(
      fix.debattement_interieur,
      0,
      300,
      gonds === 'aucun' ? 0 : gonds === 'double' ? Math.round(largeur / 2) : largeur
    );
    if (gonds === 'aucun') {
      deb = 0;
    } else if (gondsChanged || typeChanged || fix.debattement_interieur === undefined) {
      deb = gonds === 'double' ? Math.round(largeur / 2) : largeur;
    }
    const allege = type === 'porte'
      ? 0
      : _appClampInt(fix.allege, 0, 250, typeChanged ? 90 : 90);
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
  const cards = items.length === 0
    ? '<p class="rs-empty-hint">Aucun élément semi-fixe (prise fibre, électrique, eau, plafonnier).</p>'
    : items
      .map((sf) => {
        const isSel = _appIsSelected(state, 'semi_fixe', sf.id);
        const ancrage = sf.ancrage || (sf.mur ? 'mur' : 'coordonnees');
        const typeOpts = _appSemiFixeTypes
          .map((t) => `<option value="${t.value}"${sf.type === t.value ? ' selected' : ''}>${_appEscapeHtml(t.label)}</option>`)
          .join('');
        const hasKnownType = _appSemiFixeTypes.some((t) => t.value === sf.type);
        const customTypeOpt = !hasKnownType && sf.type
          ? `<option value="${_appEscapeHtml(sf.type)}" selected>${_appEscapeHtml(sf.type)}</option>`
          : '';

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
                <select class="rs-select" data-entity="semi_fixe" data-id="${_appEscapeHtml(sf.id)}" data-prop="type">${typeOpts}${customTypeOpt}</select>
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

function _appBuildAiSlotHtml(state) {
  const plan = state.activeProject.plan;
  return `
    <div class="rs-slot-card" data-slot="ai-view">
      <h2>Export &amp; Import IA</h2>
      <p class="rs-slot-meta">
        Projet actif : <strong>${_appEscapeHtml(state.activeProject.nom)}</strong> —
        ${plan.piece.largeur} × ${plan.piece.profondeur} cm · ${plan.meubles.length} meuble(s) configuré(s).
      </p>
      <p>Cette vue accueillera la génération du paquet prompt + JSON, la copie en un clic et l'import tolérant des variantes IA (tranche #8).</p>
    </div>`;
}

function _appBuildVariantsSlotHtml(state) {
  const variants = state.activeProject.variantes || [];
  const items = variants.length > 0
    ? `<ul class="rs-slot-list">${variants.map((v, idx) => `<li>${_appEscapeHtml(v.nom || `Variante ${idx + 1}`)} (${(v.placements || []).length} placements)</li>`).join('')}</ul>`
    : '<p class="rs-empty-hint">Aucune variante importée pour ce projet.</p>';

  return `
    <div class="rs-slot-card" data-slot="variants-view">
      <h2>Variantes &amp; Validation</h2>
      <p class="rs-slot-meta">
        Projet actif : <strong>${_appEscapeHtml(state.activeProject.nom)}</strong> — ${variants.length} variante(s) enregistrée(s).
      </p>
      ${items}
      <p>La scène interactive des variantes, la validation géométrique en temps réel, la jauge 70/90 cm et les relances IA seront branchées dans la tranche #8.</p>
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

function _appBuildFullHtml(state) {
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
      <section class="rs-view" data-view="variants"${state.activeView === 'variants' ? '' : ' hidden'} data-region="variants-slot">${_appBuildVariantsSlotHtml(state)}</section>
    </main>`;
}

export function initApp(rootEl, adapters = {}) {
  const resolved = _appResolveAdapters(adapters);
  const store = createProjectStore(resolved.storage);

  let catalog = store.loadAll();
  const state = {
    catalog,
    activeProject: catalog.projects.find((p) => p.id === catalog.active_project_id) || catalog.projects[0],
    activeView: 'base',
    layers: {
      grid: true,
      dimensions: true,
      clearances: true,
      frontMargins: true,
      semiFixed: true,
      conflicts: true,
      gauge: false,
    },
    selected: null,
    projectDialog: null,
    feedback: null,
    dragging: null,
  };

  function _syncActiveFromCatalog(nextCatalog) {
    state.catalog = nextCatalog;
    state.activeProject =
      nextCatalog.projects.find((p) => p.id === nextCatalog.active_project_id)
      || nextCatalog.projects[0];
  }

  function _setFeedback(kind, message) {
    state.feedback = message ? { kind, message } : null;
  }

  function _hasRichDom(el) {
    return Boolean(el && typeof el.querySelector === 'function' && typeof el.addEventListener === 'function');
  }

  function _renderAll() {
    if (!rootEl) return;
    rootEl.innerHTML = _appBuildFullHtml(state);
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
        el.innerHTML = `<strong>${_appEscapeHtml(p.nom)}</strong><span>${p.plan.piece.largeur} × ${p.plan.piece.profondeur} cm</span>`;
      }
    }
    if (byTarget.has('slots')) {
      const aiEl = rootEl.querySelector('[data-region="ai-slot"]');
      if (aiEl) aiEl.innerHTML = _appBuildAiSlotHtml(state);
      const varEl = rootEl.querySelector('[data-region="variants-slot"]');
      if (varEl) varEl.innerHTML = _appBuildVariantsSlotHtml(state);
    }
  }

  function _saveActiveProject(targets = ['svg', 'footer', 'metrics', 'nav', 'printHeader', 'slots']) {
    const saved = store.saveProject(state.activeProject);
    const nextCatalog = store.loadAll();
    _syncActiveFromCatalog(nextCatalog);
    state.activeProject = saved;
    const idx = state.catalog.projects.findIndex((p) => p.id === saved.id);
    if (idx >= 0) state.catalog.projects[idx] = saved;
    _renderTargeted(targets);
    return _appClone(saved);
  }

  function setView(view) {
    if (view !== 'base' && view !== 'ai' && view !== 'variants') {
      return state.activeView;
    }
    state.activeView = view;
    _renderTargeted(['nav', 'views', 'slots']);
    return state.activeView;
  }

  function createProject(name) {
    const clean = typeof name === 'string' && name.trim() ? name.trim() : 'Nouvelle pièce';
    const created = store.createProject(clean);
    _syncActiveFromCatalog(store.loadAll());
    state.selected = null;
    state.projectDialog = null;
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
      _syncActiveFromCatalog(store.loadAll());
      state.selected = null;
      state.projectDialog = null;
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
      state.selected = null;
      state.projectDialog = null;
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
      _syncActiveFromCatalog(nextCatalog);
      state.selected = null;
      state.projectDialog = null;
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
      state.selected = null;
      state.projectDialog = null;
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

    const updated = _appNormalizeFixe({ ...current, ...patch, id: nextId }, plan.piece, current);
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
          if (p.id === current.id) p.id = nextId;
        }
      }
    }

    const updated = _normalizeFurnitureItem({ ...current, ...patch, id: nextId }, current);
    plan.meubles[idx] = updated;

    const targets = opts.preserveSidebar
      ? ['nav', 'slots']
      : ['sidebar', 'nav', 'slots'];
    _saveActiveProject(targets);
    return { ok: true, item: _appClone(updated) };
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
    const card = rootEl.querySelector(`[data-card-kind="${entity}"][data-card-id="${id}"]`);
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
    for (const [prop, val] of Object.entries(patch)) {
      const inp = rootEl.querySelector(
        `[data-entity="${entity}"][data-id="${id}"][data-prop="${prop}"]`
      );
      if (inp && String(inp.value) !== String(val)) {
        inp.value = String(val);
      }
    }
  }

  function _revealSelectedCard(sel) {
    if (!_hasRichDom(rootEl) || !sel) return;
    const card = rootEl.querySelector(`[data-card-kind="${sel.kind}"][data-card-id="${sel.id}"]`);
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
    _renderTargeted(['toolbar', 'svg']);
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
    if (drag && drag.moved) {
      _saveActiveProject(['sidebar', 'svg', 'footer', 'metrics', 'slots']);
    }
    return Boolean(drag?.moved);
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

  let _activeDomDragStop = null;

  function _onPointerDown(event) {
    if (event.button !== undefined && event.button !== 0) return;
    const stageEl = event.target?.closest?.('[data-svg-stage="base"]');
    if (!stageEl) return;

    const svgEl = stageEl.querySelector?.('svg')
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

    const dragHost = (typeof window !== 'undefined' && typeof window.addEventListener === 'function')
      ? window
      : (typeof document !== 'undefined' && typeof document.addEventListener === 'function')
        ? document
        : rootEl;

    if (!dragHost || typeof dragHost.addEventListener !== 'function') return;

    const handleMove = (moveEvt) => {
      const curSvg = rootEl.querySelector?.('[data-svg-stage="base"] svg') || svgEl;
      const pt = _appClientToSvgPoint(curSvg, moveEvt.clientX, moveEvt.clientY);
      if (pt) moveDrag(pt);
    };

    const cleanup = () => {
      dragHost.removeEventListener('pointermove', handleMove);
      dragHost.removeEventListener('pointerup', handleUp);
      dragHost.removeEventListener('pointercancel', handleUp);
      _activeDomDragStop = null;
    };

    const handleUp = () => {
      cleanup();
      endDrag();
    };

    if (_activeDomDragStop) _activeDomDragStop();
    _activeDomDragStop = cleanup;
    dragHost.addEventListener('pointermove', handleMove);
    dragHost.addEventListener('pointerup', handleUp);
    dragHost.addEventListener('pointercancel', handleUp);
  }

  function _onClick(event) {
    const actionEl = event.target?.closest?.('[data-action]');
    if (!actionEl) return;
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
    } else if (action === 'print-plan') {
      resolved.print();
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
    if (!el || !el.dataset?.entity) return;
    _applyFormFieldUpdate(el, false);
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
  }

  function destroy() {
    if (_activeDomDragStop) _activeDomDragStop();
    if (_hasRichDom(rootEl) && typeof rootEl.removeEventListener === 'function') {
      rootEl.removeEventListener('click', _onClick);
      rootEl.removeEventListener('input', _onInput);
      rootEl.removeEventListener('change', _onChange);
      rootEl.removeEventListener('submit', _onSubmit);
      rootEl.removeEventListener('pointerdown', _onPointerDown);
    }
  }

  return {
    getState() {
      return _appClone({
        activeProjectId: state.activeProject.id,
        projects: state.catalog.projects,
        project: state.activeProject,
        activeView: state.activeView,
        layers: state.layers,
        selected: state.selected,
        feedback: state.feedback,
        dragging: state.dragging,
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
