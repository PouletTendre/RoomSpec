import { createBlankProject, createSampleProject } from './presets.js';

const _stoStorageKey = 'roomspec:v1';
const _stoSchemaVersion = 1;
let _stoIdSeq = 0;

function _stoClone(value) {
  return JSON.parse(JSON.stringify(value));
}

function _stoIsPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function _stoCreateMemoryAdapter() {
  const store = new Map();
  return {
    getItem(key) {
      return store.has(key) ? store.get(key) : null;
    },
    setItem(key, value) {
      store.set(key, String(value));
    },
  };
}

function _stoValidateProjectShape(project, opts = {}) {
  if (!_stoIsPlainObject(project)) return null;
  if (project.schema_version !== _stoSchemaVersion) return null;
  const hasId = typeof project.id === 'string' && project.id.trim().length > 0;
  if (!hasId && !opts.allowMissingId) return null;
  if (typeof project.nom !== 'string' || project.nom.trim().length === 0) return null;
  if (!_stoIsPlainObject(project.plan)) return null;

  const piece = project.plan.piece;
  if (!_stoIsPlainObject(piece)) return null;
  if (!Number.isFinite(piece.largeur) || piece.largeur < 50) return null;
  if (!Number.isFinite(piece.profondeur) || piece.profondeur < 50) return null;

  const arrayKeys = ['zones_interdites', 'fixes', 'semi_fixes', 'meubles'];
  for (const key of arrayKeys) {
    const list = project.plan[key];
    if (list !== undefined) {
      if (!Array.isArray(list) || !list.every(_stoIsPlainObject)) {
        return null;
      }
    }
  }
  if (project.variantes !== undefined) {
    if (
      !Array.isArray(project.variantes)
      || !project.variantes.every((v) => _stoIsPlainObject(v) && Array.isArray(v.placements))
    ) {
      return null;
    }
  }

  const variantes = Array.isArray(project.variantes) ? _stoClone(project.variantes) : [];
  const rawIdx = Number.isInteger(project.active_variant_index) ? project.active_variant_index : 0;
  const activeIdx = variantes.length === 0
    ? 0
    : Math.max(0, Math.min(rawIdx, variantes.length - 1));

  return {
    schema_version: _stoSchemaVersion,
    id: hasId ? project.id.trim() : '',
    nom: project.nom.trim(),
    updated_at: typeof project.updated_at === 'string' && project.updated_at
      ? project.updated_at
      : new Date().toISOString(),
    plan: {
      piece: {
        largeur: Math.round(piece.largeur),
        profondeur: Math.round(piece.profondeur),
      },
      zones_interdites: Array.isArray(project.plan.zones_interdites)
        ? _stoClone(project.plan.zones_interdites)
        : [],
      fixes: Array.isArray(project.plan.fixes) ? _stoClone(project.plan.fixes) : [],
      semi_fixes: Array.isArray(project.plan.semi_fixes) ? _stoClone(project.plan.semi_fixes) : [],
      meubles: Array.isArray(project.plan.meubles) ? _stoClone(project.plan.meubles) : [],
    },
    variantes,
    active_variant_index: activeIdx,
  };
}

function _stoCreateDefaultCatalog() {
  const sample = createSampleProject();
  return {
    schema_version: _stoSchemaVersion,
    active_project_id: sample.id,
    projects: [sample],
  };
}

function _stoNextId(prefix = 'proj') {
  _stoIdSeq += 1;
  const rand = Math.random().toString(36).slice(2, 7);
  return `${prefix}_${Date.now().toString(36)}_${_stoIdSeq}_${rand}`;
}

const _stoLayerKeys = Object.freeze([
  'grid',
  'dimensions',
  'clearances',
  'frontMargins',
  'semiFixed',
  'conflicts',
  'gauge',
]);

function _stoNormalizePreferences(raw) {
  if (!_stoIsPlainObject(raw)) return null;
  const out = {};
  if (_stoIsPlainObject(raw.layers)) {
    const layers = {};
    for (const key of _stoLayerKeys) {
      if (typeof raw.layers[key] === 'boolean') {
        layers[key] = raw.layers[key];
      }
    }
    if (Object.keys(layers).length > 0) {
      out.layers = layers;
    }
  }
  return Object.keys(out).length > 0 ? out : null;
}

function _stoNormalizeSnapshots(raw, validProjectIds = null) {
  if (!_stoIsPlainObject(raw)) return null;
  const out = {};
  for (const [projId, variantsSnap] of Object.entries(raw)) {
    if (validProjectIds && !validProjectIds.has(projId)) continue;
    if (!Array.isArray(variantsSnap)) continue;
    out[projId] = variantsSnap.map((placements) => (
      Array.isArray(placements)
        ? _stoClone(placements.filter((p) => _stoIsPlainObject(p)))
        : []
    ));
  }
  return Object.keys(out).length > 0 ? out : null;
}

export function createProjectStore(storageAdapter) {
  const adapter = storageAdapter
    && typeof storageAdapter.getItem === 'function'
    && typeof storageAdapter.setItem === 'function'
    ? storageAdapter
    : _stoCreateMemoryAdapter();

  function _writeCatalog(catalog) {
    adapter.setItem(_stoStorageKey, JSON.stringify(catalog));
    return _stoClone(catalog);
  }

  function loadAll() {
    const raw = adapter.getItem(_stoStorageKey);
    if (typeof raw !== 'string' || raw.trim().length === 0) {
      return _writeCatalog(_stoCreateDefaultCatalog());
    }

    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return _writeCatalog(_stoCreateDefaultCatalog());
    }

    if (
      !_stoIsPlainObject(parsed)
      || parsed.schema_version !== _stoSchemaVersion
      || !Array.isArray(parsed.projects)
    ) {
      return _writeCatalog(_stoCreateDefaultCatalog());
    }

    const projects = [];
    const seenIds = new Set();
    for (const item of parsed.projects) {
      const normalized = _stoValidateProjectShape(item);
      if (normalized && !seenIds.has(normalized.id)) {
        seenIds.add(normalized.id);
        projects.push(normalized);
      }
    }

    if (projects.length === 0) {
      return _writeCatalog(_stoCreateDefaultCatalog());
    }

    const hasActive = projects.some((p) => p.id === parsed.active_project_id);
    const activeProjectId = hasActive ? parsed.active_project_id : projects[0].id;
    const validIds = new Set(projects.map((p) => p.id));
    const preferences = _stoNormalizePreferences(parsed.preferences);
    const snapshots = _stoNormalizeSnapshots(parsed.snapshots, validIds);
    const catalog = {
      schema_version: _stoSchemaVersion,
      active_project_id: activeProjectId,
      projects,
    };
    if (preferences) catalog.preferences = preferences;
    if (snapshots) catalog.snapshots = snapshots;

    if (!hasActive || projects.length !== parsed.projects.length) {
      return _writeCatalog(catalog);
    }
    return _stoClone(catalog);
  }

  function saveProject(project) {
    const normalized = _stoValidateProjectShape(project);
    if (!normalized) {
      throw new Error('Projet invalide : structure ou dimensions incorrectes.');
    }
    normalized.updated_at = new Date().toISOString();

    const catalog = loadAll();
    const index = catalog.projects.findIndex((p) => p.id === normalized.id);
    if (index >= 0) {
      catalog.projects[index] = normalized;
    } else {
      catalog.projects.push(normalized);
    }
    if (!catalog.projects.some((p) => p.id === catalog.active_project_id)) {
      catalog.active_project_id = normalized.id;
    }
    _writeCatalog(catalog);
    return _stoClone(normalized);
  }

  function createProject(name) {
    const catalog = loadAll();
    const project = createBlankProject(name);
    while (catalog.projects.some((p) => p.id === project.id)) {
      project.id = _stoNextId('proj');
    }
    catalog.projects.push(project);
    catalog.active_project_id = project.id;
    _writeCatalog(catalog);
    return _stoClone(project);
  }

  function duplicateProject(projectId) {
    const catalog = loadAll();
    const source = catalog.projects.find((p) => p.id === projectId);
    if (!source) {
      throw new Error(`Projet introuvable : ${projectId}`);
    }
    const copy = _stoClone(source);
    let newId = _stoNextId('proj');
    while (catalog.projects.some((p) => p.id === newId)) {
      newId = _stoNextId('proj');
    }
    copy.id = newId;
    copy.nom = `${source.nom} (copie)`;
    copy.updated_at = new Date().toISOString();
    catalog.projects.push(copy);
    catalog.active_project_id = copy.id;
    if (catalog.snapshots && Array.isArray(catalog.snapshots[source.id])) {
      catalog.snapshots[copy.id] = _stoClone(catalog.snapshots[source.id]);
    }
    _writeCatalog(catalog);
    return _stoClone(copy);
  }

  function setActive(projectId) {
    const catalog = loadAll();
    const target = catalog.projects.find((p) => p.id === projectId);
    if (!target) {
      throw new Error(`Projet introuvable : ${projectId}`);
    }
    catalog.active_project_id = target.id;
    _writeCatalog(catalog);
    return _stoClone(target);
  }

  function deleteProject(projectId) {
    const catalog = loadAll();
    const index = catalog.projects.findIndex((p) => p.id === projectId);
    if (index < 0) {
      throw new Error(`Projet introuvable : ${projectId}`);
    }
    if (catalog.projects.length <= 1) {
      throw new Error('Impossible de supprimer le dernier projet.');
    }
    catalog.projects.splice(index, 1);
    if (catalog.active_project_id === projectId) {
      catalog.active_project_id = catalog.projects[0].id;
    }
    if (catalog.snapshots && Object.prototype.hasOwnProperty.call(catalog.snapshots, projectId)) {
      delete catalog.snapshots[projectId];
      if (Object.keys(catalog.snapshots).length === 0) {
        delete catalog.snapshots;
      }
    }
    return _writeCatalog(catalog);
  }

  function savePreferences(prefs) {
    const catalog = loadAll();
    const merged = {
      ...(catalog.preferences || {}),
      ...(_stoIsPlainObject(prefs) ? prefs : {}),
    };
    const normalized = _stoNormalizePreferences(merged);
    if (normalized) {
      catalog.preferences = normalized;
    } else {
      delete catalog.preferences;
    }
    _writeCatalog(catalog);
    return _stoClone(catalog.preferences || {});
  }

  function saveSnapshots(snapshots) {
    const catalog = loadAll();
    const validIds = new Set(catalog.projects.map((p) => p.id));
    const normalized = _stoNormalizeSnapshots(snapshots, validIds);
    if (normalized) {
      catalog.snapshots = normalized;
    } else {
      delete catalog.snapshots;
    }
    _writeCatalog(catalog);
    return _stoClone(catalog.snapshots || {});
  }

  function exportProjectJson(projectOrId) {
    let target;
    if (projectOrId === undefined) {
      const catalog = loadAll();
      target = catalog.projects.find((p) => p.id === catalog.active_project_id)
        || catalog.projects[0];
    } else if (typeof projectOrId === 'string') {
      const catalog = loadAll();
      target = catalog.projects.find((p) => p.id === projectOrId);
      if (!target) {
        throw new Error(`Projet introuvable : ${projectOrId}`);
      }
    } else {
      target = _stoValidateProjectShape(projectOrId);
      if (!target) {
        throw new Error('Projet invalide : impossible d’exporter.');
      }
    }
    return JSON.stringify(target, null, 2);
  }

  function importProjectJson(jsonText) {
    if (typeof jsonText !== 'string') {
      throw new Error('Fichier JSON vide ou invalide.');
    }
    const cleanText = jsonText.replace(/^\uFEFF/, '').trim();
    if (cleanText.length === 0) {
      throw new Error('Fichier JSON vide ou invalide.');
    }

    let parsed;
    try {
      parsed = JSON.parse(cleanText);
    } catch {
      throw new Error('Fichier JSON invalide : syntaxe JSON incorrecte.');
    }

    const normalized = _stoValidateProjectShape(parsed, { allowMissingId: true });
    if (!normalized) {
      throw new Error('Format de projet RoomSpec invalide (schema_version: 1, nom et plan.piece requis).');
    }

    const catalog = loadAll();
    if (!normalized.id || catalog.projects.some((p) => p.id === normalized.id)) {
      let uniqueId = _stoNextId('proj');
      while (catalog.projects.some((p) => p.id === uniqueId)) {
        uniqueId = _stoNextId('proj');
      }
      normalized.id = uniqueId;
    }
    normalized.updated_at = new Date().toISOString();

    catalog.projects.push(normalized);
    catalog.active_project_id = normalized.id;
    _writeCatalog(catalog);
    return _stoClone(normalized);
  }

  return {
    loadAll,
    saveProject,
    createProject,
    duplicateProject,
    deleteProject,
    setActive,
    savePreferences,
    saveSnapshots,
    exportProjectJson,
    importProjectJson,
  };
}
