let _preIdSeq = 0;

function _preNextProjectId(prefix = 'proj') {
  _preIdSeq += 1;
  const rand = Math.random().toString(36).slice(2, 7);
  return `${prefix}_${Date.now().toString(36)}_${_preIdSeq}_${rand}`;
}

export const FURNITURE_PRESETS = [
  {
    id: 'lit_140',
    nom: 'Lit double 140×190',
    largeur: 140,
    profondeur: 190,
    hauteur: 45,
    rotations: [0, 90, 180, 270],
    marge_avant: 0,
    au_sol: false,
    preference: 'Tête de lit contre un mur, accès latéral dégagé',
  },
  {
    id: 'lit_160',
    nom: 'Lit queen 160×200',
    largeur: 160,
    profondeur: 200,
    hauteur: 45,
    rotations: [0, 90, 180, 270],
    marge_avant: 0,
    au_sol: false,
    preference: 'Tête de lit contre un mur, accès des deux côtés si possible',
  },
  {
    id: 'bureau',
    nom: 'Bureau 140×70',
    largeur: 140,
    profondeur: 70,
    hauteur: 75,
    rotations: [0, 90, 180, 270],
    marge_avant: 70,
    au_sol: false,
    preference: 'Proche de la fenêtre sans bloquer le passage, recul chaise dégagé',
  },
  {
    id: 'canape',
    nom: 'Canapé 3 places 210×90',
    largeur: 210,
    profondeur: 90,
    hauteur: 82,
    rotations: [0, 90, 180, 270],
    marge_avant: 50,
    au_sol: false,
    preference: 'Dos contre un mur, vue dégagée vers la pièce',
  },
  {
    id: 'fauteuil',
    nom: 'Fauteuil 85×85',
    largeur: 85,
    profondeur: 85,
    hauteur: 80,
    rotations: [0, 90, 180, 270],
    marge_avant: 45,
    au_sol: false,
    preference: 'Coin lecture ou en angle avec le canapé',
  },
  {
    id: 'table_basse',
    nom: 'Table basse 110×60',
    largeur: 110,
    profondeur: 60,
    hauteur: 42,
    rotations: [0, 90, 180, 270],
    marge_avant: 0,
    au_sol: false,
    preference: 'Devant le canapé avec aisance de circulation',
  },
  {
    id: 'table_repas',
    nom: 'Table repas 160×90',
    largeur: 160,
    profondeur: 90,
    hauteur: 75,
    rotations: [0, 90, 180, 270],
    marge_avant: 55,
    au_sol: false,
    preference: 'Accès chaises dégagé sur les grands côtés',
  },
  {
    id: 'armoire',
    nom: 'Armoire 150×60',
    largeur: 150,
    profondeur: 60,
    hauteur: 210,
    rotations: [0, 90, 180, 270],
    marge_avant: 60,
    au_sol: false,
    preference: 'Contre un mur plein, ouverture frontale dégagée',
  },
  {
    id: 'bibliotheque',
    nom: 'Bibliothèque 120×35',
    largeur: 120,
    profondeur: 35,
    hauteur: 195,
    rotations: [0, 90, 180, 270],
    marge_avant: 40,
    au_sol: false,
    preference: 'Contre un mur plein ou retour de découpe',
  },
  {
    id: 'commode',
    nom: 'Commode 100×48',
    largeur: 100,
    profondeur: 48,
    hauteur: 85,
    rotations: [0, 90, 180, 270],
    marge_avant: 45,
    au_sol: false,
    preference: 'Contre un mur, ouverture des tiroirs dégagée',
  },
  {
    id: 'tapis',
    nom: 'Tapis 200×140',
    largeur: 200,
    profondeur: 140,
    hauteur: 1,
    rotations: [0, 90, 180, 270],
    marge_avant: 0,
    au_sol: true,
    preference: 'Sous la zone canapé / table basse',
  },
  {
    id: 'meuble_tv',
    nom: 'Meuble TV 140×42',
    largeur: 140,
    profondeur: 42,
    hauteur: 50,
    rotations: [0, 90, 180, 270],
    marge_avant: 0,
    au_sol: false,
    preference: 'Face au canapé, proche prise antenne ou fibre',
  },
];

export function createBlankProject(name) {
  const cleanName = typeof name === 'string' && name.trim().length > 0
    ? name.trim()
    : 'Nouvelle pièce';

  return {
    schema_version: 1,
    id: _preNextProjectId('proj'),
    nom: cleanName,
    updated_at: new Date().toISOString(),
    plan: {
      piece: { largeur: 400, profondeur: 350 },
      zones_interdites: [],
      fixes: [],
      semi_fixes: [],
      meubles: [],
    },
    variantes: [],
    active_variant_index: 0,
  };
}

const _preSampleTemplate = {
  schema_version: 1,
  id: 'proj_exemple_salon',
  nom: 'Salon-bureau en L — 460 × 380 cm',
  plan: {
    piece: { largeur: 460, profondeur: 380 },
    zones_interdites: [
      {
        id: 'decoupe_l',
        nom: 'Découpe en L',
        x: 340,
        y: 0,
        largeur: 120,
        profondeur: 110,
      },
    ],
    fixes: [
      {
        id: 'porte_entree',
        type: 'porte',
        nom: "Porte d'entrée",
        mur: 'ouest',
        offset: 250,
        largeur: 83,
        epaisseur: 0,
        gonds: 'fin',
        debattement_interieur: 83,
        allege: 0,
      },
      {
        id: 'fenetre_sud',
        type: 'fenetre',
        nom: 'Fenêtre jardin',
        mur: 'sud',
        offset: 140,
        largeur: 160,
        epaisseur: 0,
        gonds: 'double',
        debattement_interieur: 80,
        allege: 90,
      },
      {
        id: 'radiateur_est',
        type: 'radiateur',
        nom: 'Radiateur',
        mur: 'est',
        offset: 250,
        largeur: 100,
        epaisseur: 12,
        marge_thermique: 20,
      },
    ],
    semi_fixes: [
      {
        id: 'fibre',
        type: 'prise_fibre',
        nom: 'Prise fibre / box',
        ancrage: 'mur',
        mur: 'sud',
        offset: 370,
        deplacable: false,
        note: 'Proche du bureau souhaitable',
      },
      {
        id: 'plafonnier',
        type: 'plafonnier',
        nom: 'Éclairage central',
        ancrage: 'coordonnees',
        x: 210,
        y: 190,
        deplacable: true,
      },
    ],
    meubles: [
      {
        id: 'canape',
        nom: 'Canapé 3 places',
        largeur: 210,
        profondeur: 90,
        hauteur: 82,
        rotations: [0, 90, 180, 270],
        marge_avant: 50,
        au_sol: false,
        preference: 'Dos contre un mur, vue dégagée vers la fenêtre',
      },
      {
        id: 'fauteuil',
        nom: 'Fauteuil lecture',
        largeur: 85,
        profondeur: 85,
        hauteur: 80,
        rotations: [0, 90, 180, 270],
        marge_avant: 45,
        au_sol: false,
        preference: 'En angle près du salon, sans gêner la porte',
      },
      {
        id: 'table_basse',
        nom: 'Table basse',
        largeur: 110,
        profondeur: 60,
        hauteur: 42,
        rotations: [0, 90, 180, 270],
        marge_avant: 0,
        au_sol: false,
        preference: 'Au centre de la zone salon, sur le tapis',
      },
      {
        id: 'bibliotheque',
        nom: 'Bibliothèque',
        largeur: 120,
        profondeur: 35,
        hauteur: 195,
        rotations: [0, 90, 180, 270],
        marge_avant: 40,
        au_sol: false,
        preference: 'Contre le retour de la découpe en L',
      },
      {
        id: 'bureau',
        nom: 'Bureau télétravail',
        largeur: 140,
        profondeur: 70,
        hauteur: 75,
        rotations: [0, 90, 180, 270],
        marge_avant: 70,
        au_sol: false,
        preference: 'Sous la fenêtre (allège 90 cm) et proche de la prise fibre',
      },
      {
        id: 'tapis',
        nom: 'Tapis salon',
        largeur: 200,
        profondeur: 140,
        hauteur: 1,
        rotations: [0, 90, 180, 270],
        marge_avant: 0,
        au_sol: true,
        preference: 'Sous la zone canapé / table basse',
      },
    ],
  },
  variantes: [
    {
      nom: 'Variante A — Séjour lumineux & bureau sous fenêtre',
      placements: [
        { id: 'canape', x: 0, y: 0, rotation: 0, face_avant: 'sud' },
        { id: 'fauteuil', x: 0, y: 162, rotation: 270, face_avant: 'est' },
        { id: 'table_basse', x: 160, y: 162, rotation: 0, face_avant: 'sud' },
        { id: 'bibliotheque', x: 340, y: 110, rotation: 0, face_avant: 'sud' },
        { id: 'bureau', x: 150, y: 310, rotation: 180, face_avant: 'nord' },
        { id: 'tapis', x: 105, y: 85, rotation: 0, face_avant: 'sud' },
      ],
      points_forts: [
        'Bureau placé sous la fenêtre (75 cm <= allège 90 cm) avec lumière naturelle directe',
        'Circulation large (>= 70 cm) entre le salon, la porte et le coin bureau',
        'Prise fibre et débattements de porte entièrement préservés',
      ],
      compromis: [
        'Table basse volontairement espacée à 72 cm du canapé pour préserver un passage confortable',
      ],
    },
    {
      nom: 'Variante B — Fauteuil mal placé (conflit porte à corriger)',
      placements: [
        { id: 'canape', x: 110, y: 0, rotation: 0, face_avant: 'sud' },
        { id: 'fauteuil', x: 20, y: 250, rotation: 270, face_avant: 'est' },
        { id: 'table_basse', x: 160, y: 162, rotation: 0, face_avant: 'sud' },
        { id: 'bibliotheque', x: 340, y: 110, rotation: 0, face_avant: 'sud' },
        { id: 'bureau', x: 160, y: 310, rotation: 180, face_avant: 'nord' },
        { id: 'tapis', x: 115, y: 85, rotation: 0, face_avant: 'sud' },
      ],
      points_forts: [
        'Canapé recentré face à la pièce',
      ],
      compromis: [
        'Le fauteuil empiète sur le débattement intérieur de la porte d’entrée (exemple de relance IA)',
      ],
    },
  ],
  active_variant_index: 0,
};

function _preClone(value) {
  return JSON.parse(JSON.stringify(value));
}

export function createSampleProject() {
  const sample = _preClone(_preSampleTemplate);
  sample.updated_at = new Date().toISOString();
  return sample;
}
