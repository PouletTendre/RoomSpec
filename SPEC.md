# Spécification technique — RoomSpec (v1)

Ce document traduit le cadrage du projet ([GLOSSARY.md](GLOSSARY.md), [ADR-0001](docs/adr/0001-convention-geometrique-et-contrat-json.md), [ADR-0002](docs/adr/0002-moteur-validation-passages-score-et-relance-ia.md), [ADR-0003](docs/adr/0003-architecture-sources-modulaires-et-livrable-html-unique.md)) en une spécification directement implémentable et testable.

---

## 1. Objectif et périmètre

### 1.1 Objectif
Fournir une application web autonome livrée sous la forme d’un **unique fichier HTML** (`roomspec.html`, zéro serveur, zéro clé API, zéro dépendance externe) permettant de :
1. Modéliser une pièce au centimètre près (`piece`, `zones_interdites`, `fixes`, `semi_fixes`, `meubles`).
2. Exporter un **paquet IA** (prompt + JSON + aperçu SVG/PNG coté optionnel) vers n’importe quelle IA conversationnelle.
3. Réimporter les `variantes` JSON renvoyées par l’IA et les afficher à l’échelle (onglets ou côte à côte).
4. Valider géométriquement chaque variante, l’ajuster manuellement sur le SVG et copier une relance ciblée vers l’IA.

### 1.2 Hors périmètre v1 (réservé v2+)
- Murs obliques ou pièces non orthogonales.
- Rotations hors multiples de 90°.
- Rendu 3D ou modèle 2.5D complet (meubles muraux suspendus en Z).
- Liaison multi-pièces par portes partagées.
- Meubles composés en L non réversibles.
- Calcul topologique du plus large chemin continu depuis la porte d’entrée (remplacé en v1 par la détection des goulots étroits `5–69 cm` + jauge interactive `70–90 cm`).

---

## 2. Contrats de données JSON

Toutes les longueurs, dimensions et coordonnées sont des **entiers en centimètres** (`unite: "cm"`).

### 2.1 Paquet IA — JSON d’entrée (`RoomSpecInput`)

```json
{
  "unite": "cm",
  "repere": {
    "origine": "nord-ouest",
    "axe_x": "est",
    "axe_y": "sud",
    "offset_mur": "nord/sud depuis x=0 (ouest->est) ; est/ouest depuis y=0 (nord->sud)",
    "rotation_face_avant": {
      "0": "sud",
      "90": "ouest",
      "180": "nord",
      "270": "est"
    }
  },
  "piece": {
    "largeur": 460,
    "profondeur": 380
  },
  "zones_interdites": [
    { "id": "decoupe_l", "nom": "Gaine / découpe en L", "x": 340, "y": 0, "largeur": 120, "profondeur": 110 }
  ],
  "fixes": [
    {
      "id": "porte_entree",
      "type": "porte",
      "nom": "Porte d'entrée",
      "mur": "ouest",
      "offset": 250,
      "largeur": 83,
      "epaisseur": 0,
      "gonds": "fin",
      "debattement_interieur": 83,
      "allege": 0
    },
    {
      "id": "fenetre_sud",
      "type": "fenetre",
      "nom": "Fenêtre jardin",
      "mur": "sud",
      "offset": 120,
      "largeur": 160,
      "epaisseur": 0,
      "gonds": "double",
      "debattement_interieur": 80,
      "allege": 90
    },
    {
      "id": "radiateur_sud",
      "type": "radiateur",
      "nom": "Radiateur",
      "mur": "sud",
      "offset": 140,
      "largeur": 120,
      "epaisseur": 12,
      "marge_thermique": 20
    },
    {
      "id": "colonne_ne",
      "type": "colonne",
      "nom": "Colonne technique",
      "mur": "nord",
      "offset": 0,
      "largeur": 35,
      "epaisseur": 35
    }
  ],
  "semi_fixes": [
    {
      "id": "fibre",
      "type": "prise_fibre",
      "nom": "Prise fibre / box",
      "ancrage": "mur",
      "mur": "nord",
      "offset": 180,
      "deplacable": false,
      "note": "Idéalement proche du bureau ou du meuble TV"
    },
    {
      "id": "plafonnier",
      "type": "plafonnier",
      "nom": "Éclairage central",
      "ancrage": "coordonnees",
      "x": 200,
      "y": 210,
      "deplacable": true
    }
  ],
  "meubles": [
    {
      "id": "canape",
      "nom": "Canapé 3 places",
      "largeur": 210,
      "profondeur": 90,
      "hauteur": 82,
      "rotations": [0, 90, 180, 270],
      "marge_avant": 50,
      "au_sol": false,
      "preference": "Orienté vers la lumière ou le mur nord, dos non exposé à la porte"
    },
    {
      "id": "tapis",
      "nom": "Tapis salon",
      "largeur": 200,
      "profondeur": 140,
      "hauteur": 1,
      "rotations": [0, 90],
      "marge_avant": 0,
      "au_sol": true,
      "preference": "Sous la zone canapé / table basse"
    }
  ]
}
```

#### Règles par type d’objet
- **`piece`** : `largeur >= 50`, `profondeur >= 50`.
- **`zones_interdites[]`** (optionnel, tableau vide par défaut) : `{ id, nom?, x, y, largeur, profondeur }` avec `largeur > 0`, `profondeur > 0`.
- **`fixes[]`** :
  - `type` ∈ `{"porte", "fenetre", "radiateur", "colonne"}`.
  - `mur` ∈ `{"nord", "sud", "est", "ouest"}`.
  - `offset >= 0`, `largeur > 0`, `offset + largeur <= longueurMur(mur)`.
  - `epaisseur >= 0` (défaut `0` pour `porte`/`fenetre`, `12` pour `radiateur`, `30` pour `colonne`).
  - Pour `porte` et `fenetre` :
    - `gonds` ∈ `{"debut", "fin", "double", "aucun"}`.
    - `debattement_interieur >= 0` : `0` si `gonds === "aucun"` ; sinon par défaut `largeur` (si `"debut"` / `"fin"`) ou `Math.round(largeur / 2)` (si `"double"`).
    - `allege >= 0` (`0` pour `porte`, ex. `90` pour `fenetre`).
  - Pour `radiateur` : `marge_thermique >= 0` (défaut `20`).
- **`semi_fixes[]`** :
  - `type` : chaîne libre ou preset (`"prise_fibre"`, `"prise_antenne"`, `"prise_electrique"`, `"arrivee_eau"`, `"plafonnier"`, `"percage"`, `"autre"`).
  - `ancrage` ∈ `{"mur", "coordonnees"}` (si absent, déduit automatiquement : présence de `mur` → `"mur"`, sinon `"coordonnees"`).
  - `deplacable` : booléen (défaut `false`).
  - `note` : texte libre optionnel.
- **`meubles[]`** :
  - `id` unique non vide (slug conseillé, ex. `bureau_1`).
  - `largeur > 0`, `profondeur > 0`, `hauteur >= 0` (défaut `75`), `marge_avant >= 0` (défaut `0`).
  - `rotations` : sous-ensemble non vide de `[0, 90, 180, 270]` (défaut `[0, 90, 180, 270]`).
  - `au_sol` : booléen (défaut `false`).
  - `preference` : chaîne libre optionnelle.

### 2.2 Réponse IA — JSON de sortie (`RoomSpecOutput`)

```json
{
  "variantes": [
    {
      "nom": "Variante A — Bureau lumineux sous fenêtre",
      "placements": [
        { "id": "canape", "x": 20, "y": 20, "rotation": 0, "face_avant": "sud" },
        { "id": "tapis", "x": 25, "y": 110, "rotation": 0, "face_avant": "sud" }
      ],
      "points_forts": [
        "Bureau baigné de lumière naturelle sans éblouissement",
        "Circulation fluide de plus de 90 cm depuis l'entrée"
      ],
      "compromis": [
        "Tapis partiellement sous la table basse"
      ]
    }
  ]
}
```

### 2.3 Projet persisté (`.json` et `localStorage`)

```json
{
  "schema_version": 1,
  "id": "proj_exemple_salon",
  "nom": "Salon-bureau en L (exemple)",
  "updated_at": "2026-12-13T18:00:00.000Z",
  "plan": {
    "piece": { "largeur": 460, "profondeur": 380 },
    "zones_interdites": [],
    "fixes": [],
    "semi_fixes": [],
    "meubles": []
  },
  "variantes": [],
  "active_variant_index": 0
}
```

Le catalogue `localStorage` (clé `roomspec:v1`) stocke :
```json
{
  "schema_version": 1,
  "active_project_id": "proj_exemple_salon",
  "projects": [ /* tableau de Projet */ ]
}
```

---

## 3. Spécification mathématique du moteur géométrique (`src/geometry.js`)

### 3.1 Primitives de base
- **Rectangle AABB** : `{ x, y, w, h }` avec `x1 = x`, `y1 = y`, `x2 = x + w`, `y2 = y + h`.
- **Intersection AABB ↔ AABB** :
  - `ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)`
  - `oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)`
  - Collision stricte ssi `ox > 0 && oy > 0` (le contact bord à bord `ox === 0` ou `oy === 0` n’est **pas** une collision).
  - Profondeur d’empiètement reportée : `overlap_cm = Math.round(Math.min(ox, oy))` (minimum `1` si `ox > 0 && oy > 0`), rectangle d’intersection `{ x: max(ax1,bx1), y: max(ay1,by1), w: ox, h: oy }`.

### 3.2 Emprise et `marge_avant` d’un meuble placé
Table canonique de correspondance :

| `rotation` | `face_avant` attendue | Emprise solide `(w, h)` | Rectangle `marge_avant` (si `m = meuble.marge_avant > 0`) |
| --- | --- | --- | --- |
| `0` | `"sud"` | `(largeur, profondeur)` | `{ x, y: y + h, w, h: m }` |
| `90` | `"ouest"` | `(profondeur, largeur)` | `{ x: x - m, y, w: m, h }` |
| `180` | `"nord"` | `(largeur, profondeur)` | `{ x, y: y - m, w, h: m }` |
| `270` | `"est"` | `(profondeur, largeur)` | `{ x: x + w, y, w: m, h }` |

### 3.3 Géométrie des éléments `fixes` muraux
Soient `W = piece.largeur`, `H = piece.profondeur`, `o = fix.offset`, `L = fix.largeur`, `e = fix.epaisseur || 0`.

1. **Emprise de saillie physique (`e > 0`)** :
   - `nord` : `{ x: o, y: 0, w: L, h: e }`
   - `sud` : `{ x: o, y: H - e, w: L, h: e }`
   - `ouest` : `{ x: 0, y: o, w: e, h: L }`
   - `est` : `{ x: W - e, y: o, w: e, h: L }`

2. **Zone de `marge_thermique` (`mt = fix.marge_thermique > 0`)** (accolée à l’intérieur de la saillie `e`) :
   - `nord` : `{ x: o, y: e, w: L, h: mt }`
   - `sud` : `{ x: o, y: H - e - mt, w: L, h: mt }`
   - `ouest` : `{ x: e, y: o, w: mt, h: L }`
   - `est` : `{ x: W - e - mt, y: o, w: mt, h: L }`

3. **Quarts de disque de `debattement_interieur`** (`r = fix.debattement_interieur > 0` et `gonds !== "aucun"`) :
   Un quart de disque est représenté par `{ cx, cy, r, box }` où `box` est le carré englobant du quadrant intérieur (de côté `r`).
   - Pour **`gonds: "debut"`** (charnière en `o`) :
     - `nord` : centre `(o, 0)`, quadrant `(x ∈ [o, o+r], y ∈ [0, r])`
     - `sud` : centre `(o, H)`, quadrant `(x ∈ [o, o+r], y ∈ [H-r, H])`
     - `ouest` : centre `(0, o)`, quadrant `(x ∈ [0, r], y ∈ [o, o+r])`
     - `est` : centre `(W, o)`, quadrant `(x ∈ [W-r, W], y ∈ [o, o+r])`
   - Pour **`gonds: "fin"`** (charnière en `o + L`) :
     - `nord` : centre `(o + L, 0)`, quadrant `(x ∈ [o+L-r, o+L], y ∈ [0, r])`
     - `sud` : centre `(o + L, H)`, quadrant `(x ∈ [o+L-r, o+L], y ∈ [H-r, H])`
     - `ouest` : centre `(0, o + L)`, quadrant `(x ∈ [0, r], y ∈ [o+L-r, o+L])`
     - `est` : centre `(W, o + L)`, quadrant `(x ∈ [W-r, W], y ∈ [o+L-r, o+L])`
   - Pour **`gonds: "double"`** : deux quarts de disque simultanés — un en `"debut"` et un en `"fin"` — chacun de rayon `r` (où `r = fix.debattement_interieur` ; valeur par défaut `Math.round(L / 2)`).

4. **Intersection exacte AABB ↔ Quart de disque `{ cx, cy, r, box }`** :
   - Étape 1 : calculer `clipped = intersectAABB(rect, box)`. Si vide (`w <= 0 || h <= 0`), aucune intersection.
   - Étape 2 : trouver le point `(px, py)` de `clipped` le plus proche de `(cx, cy)` :
     `px = clamp(cx, clipped.x, clipped.x + clipped.w)`, `py = clamp(cy, clipped.y, clipped.y + clipped.h)`.
   - Étape 3 : calculer `dist = Math.hypot(px - cx, py - cy)`.
   - Collision stricte ssi `dist < r - 1e-6`.
   - Profondeur d’empiètement exacte : `overlap_cm = Math.max(1, Math.round(r - dist))`.

5. **Bande lumineuse devant une fenêtre** (pour l’avertissement d’obstruction par meuble haut `hauteur > allege`) :
   - Bande rectangulaire de profondeur `20 cm` collée à l’intérieur du mur sur la largeur de la fenêtre (identique au calcul de saillie avec `e = 20`).

6. **Position et couverture d’un `semi_fixe`** :
   - Si `ancrage === "coordonnees"` : point `(x, y)`. Couvert par une emprise solide `rect` ssi `x > rect.x && x < rect.x + rect.w && y > rect.y && y < rect.y + rect.h` (les plafonniers sont exclus de l’avertissement de couverture au sol puisque situés au plafond).
   - Si `ancrage === "mur"` : petite zone d’accès de `10 cm` de profondeur sur `10 cm` de largeur centrée sur `offset` le long du mur. Couverte si une emprise solide intersecte cette zone (meuble plaqué devant la prise/arrivée d’eau).

### 3.4 Détection des goulots étroits (`narrow_passage`)
Entre deux rectangles solides `A` et `B` (ou un meuble `A` et l’un des 4 murs de l’enveloppe) :
- **Écart horizontal** : si leurs projections sur `Y` se recouvrent d’au moins `10 cm` (`min(ay2, by2) - max(ay1, by1) >= 10`), calculer `dx = max(bx1 - ax2, ax1 - bx2)`. Si `5 <= dx < 70`, goulot étroit de largeur `Math.round(dx)` cm, segment visuel au milieu du recouvrement Y.
- **Écart vertical** : si leurs projections sur `X` se recouvrent d’au moins `10 cm` (`min(ax2, bx2) - max(ax1, bx1) >= 10`), calculer `dy = max(by1 - ay2, ay1 - by2)`. Si `5 <= dy < 70`, goulot étroit de largeur `Math.round(dy)` cm, segment visuel au milieu du recouvrement X.
- Un écart `< 5 cm` signifie que le meuble est accolé au mur ou à un autre meuble et n’est pas signalé.
- Les meubles marqués `au_sol: true` (tapis) sont ignorés par la détection de goulots.

---

## 4. Moteur de validation et scoring (`src/validator.js`)

### 4.1 Catalogue complet des règles

| Code | Sévérité | Condition | Pénalité score | Mesure reportée |
| --- | --- | --- | --- | --- |
| `missing_furniture` | `error` | Meuble du catalogue absent de `placements` | `-25` | `id` manquant |
| `duplicate_furniture` | `error` | Même `id` présent plus d’une fois | `-25` | `id` dupliqué |
| `unknown_furniture` | `error` | `id` inexistant dans le catalogue | `-20` | `id` inconnu |
| `invalid_rotation` | `error` | `rotation` absente de `meuble.rotations` (ou hors `{0,90,180,270}`) | `-20` | rotation reçue vs autorisées |
| `face_avant_mismatch` | `error` | `face_avant` ≠ face canonique de `rotation` | `-15` | reçue vs attendue |
| `out_of_bounds` | `error` | Emprise solide dépasse `0..piece.largeur` ou `0..piece.profondeur` | `-25` | dépassement max en cm + côté(s) |
| `solid_collision` | `error` | Emprise solide ↔ Emprise solide (hors `au_sol: true`) | `-25` | `overlap_cm` + zone d’intersection |
| `forbidden_zone_collision` | `error` | Emprise solide ↔ `zone_interdite` | `-25` | `overlap_cm` + zone |
| `fixed_body_collision` | `error` | Emprise solide ↔ saillie (`epaisseur > 0`) d’un `fixe` | `-25` | `overlap_cm` + zone |
| `door_swing_collision` | `error` | Emprise solide ↔ `debattement_interieur` d’une porte, ou d’une fenêtre si `hauteur > allege` | `-25` | `overlap_cm` exact en cm |
| `thermal_margin_collision` | `error` | Emprise solide ↔ `marge_thermique` d’un radiateur | `-20` | `overlap_cm` exact en cm |
| `front_margin_blocked` | `error` | `marge_avant` sort de la pièce ou intersecte `zone_interdite`, saillie `fixe`, ou emprise solide d’un autre meuble (hors `au_sol: true`) | `-18` | `overlap_cm` + obstacle |
| `front_margin_overlap` | `warning` | `marge_avant` ↔ `marge_avant` d’un autre meuble | `-5` | `overlap_cm` |
| `front_margin_swing_overlap` | `warning` | `marge_avant` ↔ `debattement_interieur` (porte, ou fenêtre si `hauteur > allege`) | `-6` | `overlap_cm` |
| `window_obstruction` | `warning` | Meuble haut (`hauteur > allege`) dans la bande `20 cm` devant une fenêtre (si non déjà en `door_swing_collision` avec cette fenêtre) | `-8` | `hauteur` vs `allege` |
| `semi_fixed_blocked` | `warning` | Emprise solide couvre un `semi_fixe` avec `deplacable: false` (hors `type === "plafonnier"`) | `-8` | `id` du semi-fixe |
| `narrow_passage` | `warning` | Écart libre orthogonal `5 <= d < 70` cm entre deux obstacles solides ou obstacle/mur | `-6` | largeur libre exacte `d` en cm |

### 4.2 Calcul du statut, du score et des métriques
- **Statut** :
  - `errorCount > 0` → `"invalide"`
  - `errorCount === 0 && warningCount > 0` → `"avertissements"`
  - `errorCount === 0 && warningCount === 0` → `"valide"`
- **Score `/100` transparent** :
  - Base `100`, moins la somme des pénalités listées dans le tableau ci-dessus, bornée dans `[0, 100]`.
  - Si `errorCount > 0`, le score est **plafonné à `49`** (`Math.min(49, rawScore)`) pour garantir qu’une variante invalide soit toujours classée sous toute variante géométriquement valide.
  - Le validateur renvoie `scoreBreakdown: [{ code, label, delta, issueIndex }]` afin que l’interface affiche la décomposition exacte.
- **Métriques objectives** :
  - `surface_utile_cm2` = `piece.largeur * piece.profondeur - union(zones_interdites + saillies fixes)` (calcul exact ou par discrétisation exacte des rectangles).
  - `surface_meubles_cm2` = somme des surfaces des emprises solides (hors `au_sol: true`, plafonnée à `surface_utile_cm2`).
  - `surface_libre_pct` = `Math.round(Math.max(0, 1 - surface_meubles_cm2 / surface_utile_cm2) * 100)`.
  - `plus_petit_goulot_cm` = minimum des `d` des avertissements `narrow_passage` (ou `null` s’il n’y en a aucun).

---

## 5. Parseur tolérant des réponses IA (`src/parser.js`)

Entrée : `(rawText, catalogMeubles)` → Sortie : `{ ok, variants, errors, warnings }`.

Comportement attendu :
1. **Nettoyage** :
   - Suppression des BOM / espaces superflus.
   - Extraction prioritaire du contenu d’un bloc Markdown ```` ```json ... ``` ```` ou ```` ``` ... ``` ```` s’il existe.
   - À défaut, extraction entre le premier `{` et le dernier `}` du texte collé (pour tolérer les phrases d’introduction/conclusion de l’IA).
2. **Diagnostic d’erreurs JSON lisibles en français** :
   - Chaîne vide → message explicite.
   - Accolades/crochets non refermés → message indiquant explicitement une probable **réponse tronquée par l’IA** et suggérant de demander la suite ou un JSON plus concis.
   - Virgule finale (trailing comma) → signalée clairement (ou tolérée avec avertissement).
3. **Validation structurelle** :
   - Accepte `{ variantes: [...] }` (ou, par tolérance avec avertissement, un tableau direct `[ { nom, placements } ]`).
   - Vérifie que chaque variante possède `nom` (fallback `"Variante N"`) et `placements` (tableau non vide).
   - Convertit/arrondit proprement les coordonnées numériques (`Number.isFinite`), signale tout placement non numérique ou incomplet.
   - Les `points_forts` et `compromis` sont normalisés en tableaux de chaînes (tolère une chaîne unique ou l’absence).

---

## 6. Génération des prompts et boucle IA (`src/prompt.js`)

Trois fonctions pures :
1. **`buildInitialPrompt(plan, options)`** :
   - Préambule concis fixant le rôle (architecte d’intérieur respectant strictement la géométrie).
   - Rappel synthétique des **4 règles non négociables** :
     1. Repère `(0, 0)` nord-ouest, `x` est, `y` sud, unité `cm`.
     2. Table canonique `rotation` → `face_avant` (`0→sud`, `90→ouest`, `180→nord`, `270→est`) et inversion `(largeur, profondeur)` à `90`/`270`.
     3. Respect strict des `zones_interdites`, `debattement_interieur` (sauf `hauteur <= allege`), `marge_thermique`, `marge_avant` libre et passages cibles `70–90 cm`.
     4. Répondre **uniquement** avec un bloc JSON valide conforme au schéma `variantes` (2 à 3 propositions contrastées).
   - JSON formaté du plan (propre, sans champs internes UI).
   - Option `nbVariantes` (défaut `3`) et consigne libre optionnelle de l’utilisateur (ex. « priorité au télétravail »).

2. **`buildCorrectionPrompt(plan, variant, validationResult)`** :
   - Cible la variante active (`variant.nom`).
   - Liste numérotée de chaque erreur bloquante (puis avertissement) avec les **valeurs exactes en cm** (ex. `1. [BLOQUANT] "canape" empiète de 14 cm sur le débattement intérieur de "porte_entree".`).
   - Inclut le JSON des `placements` **actuels** de la variante (incluant toute retouche manuelle effectuée par l’utilisateur).
   - Demande de renvoyer une version corrigée au format JSON `variantes` strict en préservant autant que possible l’intention d’aménagement.

3. **`buildRefinementPrompt(plan, variant, userInstruction, validationResult)`** :
   - Exporte les `placements` actuels de la variante (retouches manuelles incluses) et un résumé bref de son état géométrique.
   - Intègre la consigne libre de l’utilisateur (ex. « garde le bureau à cette place mais propose 2 options pour le coin lecture »).
   - Rappelle le format JSON `variantes` attendu.

---

## 7. Rendu SVG, interactions directes et exports (`src/svg.js`, `src/app.js`, `src/styles.css`)

### 7.1 Identité visuelle (« plan d’architecte clair »)
- Fond de scène blanc cassé / papier technique (`#FAFAF8`), murs trait plein épais (`#1E293B`), cotations fines gris ardoise (`#475569`) avec police monospace pour les mesures.
- Code couleur sémantique constant à l’écran, en export PNG et à l’impression :
  - **Zones interdites** : hachures diagonales gris pierre (`#CBD5E1` / `#64748B`).
  - **Portes / fenêtres & débattements** : arcs bleu technique (`#2563EB`, remplissage translucide `rgba(37,99,235,0.08)`).
  - **Radiateurs & marge thermique** : orange doux (`#EA580C`, remplissage hachuré léger).
  - **Semi-fixes** : icônes/marqueurs violet (`#7C3AED`) avec distinction plein (`deplacable: false`) vs contour pointillé (`deplacable: true`).
  - **Meubles** : remplissage sable/bleu-gris lisible, flèche ou trait épais indiquant clairement la `face_avant`, étiquette nom + dimensions, rendu pointillé léger pour `au_sol: true`.
  - **Marge avant** : rectangle vert d’eau translucide en pointillés (`#0D9488`).
  - **Conflits** : rouge vif (`#DC2626`) pour les erreurs bloquantes, ambre (`#D97706`) pour les avertissements et goulots étroits (segment coté `↔ XX cm`).

### 7.2 Calques activables
Cases à cocher persistantes dans la barre d’outils SVG :
- Grille (`10 cm` fine / `50 cm` majeure)
- Cotations (enveloppe + ouvertures)
- Débattements & marges thermiques
- Marges avant (`marge_avant`)
- Éléments semi-fixes
- Conflits & goulots étroits
- Jauge de passage (`70 cm` / `90 cm` + règle 2 points)

### 7.3 Manipulation directe SVG
- **Mode Plan de base** :
  - Clic sur un `fixe`, `semi_fixe` ou `zone_interdite` → le sélectionne et ouvre/met en évidence son formulaire d’édition.
  - Glisser un `fixe` → modifie son `offset` le long de son mur (borné à `[0, longueurMur - largeur]`).
  - Glisser un `semi_fixe` → modifie son `offset` (si mural) ou `(x, y)` (si libre).
  - Glisser une `zone_interdite` → déplace `(x, y)` ; poignée coin SE pour redimensionner `(largeur, profondeur)`.
- **Mode Variantes** :
  - Clic sur un meuble → sélectionne le meuble (panneau inspecteur rapide : `x`, `y`, `rotation`, bouton pivoter, réinitialiser à l’import IA).
  - Glisser-déposer à la souris/pointeur → met à jour `(x, y)` et revalide **en temps réel**.
  - Clavier sur meuble sélectionné :
    - Flèches : `±1 cm` (ou `±5 cm` avec `Shift`).
    - Touche `R` : rotation `+90°` vers la prochaine rotation autorisée (ou `+90°` si `Shift+R` pour forcer).
    - `Ctrl+Z` / `Ctrl+Y` : pile Annuler / Rétablir par variante (jusqu’à 50 étapes).
  - **Aimantation (snap)** activable : grille (`1 cm` / `5 cm`) + magnétisme (`<= 6 cm`) sur les murs, les bords des zones interdites et les bords des meubles voisins.
  - **Jauge de passage** :
    - Cercle gabarit déplaçable à la souris, basculable entre `Ø 70 cm` (passage minimal) et `Ø 90 cm` (passage confortable), passant en rouge s’il chevauche un obstacle solide.
    - Outil règle : cliquer-glisser entre deux points affiche la distance exacte en cm.

### 7.4 Vue comparative et exports
- **Mode Onglets** : grande scène interactive + panneau de validation détaillé + points forts / compromis + boutons de relance IA.
- **Mode Côte à côte** : affiche 2 ou 3 variantes en grille synchronisée à **échelle identique**, avec bandeau de statut/score/métriques sous chaque carte et clic pour basculer en édition détaillée.
- **Exports graphiques** :
  - **Plan vide coté** : boutons « Télécharger SVG » et « Télécharger PNG » (haute résolution 2×, fond blanc opaque pour lisibilité optimale par les LLM vision).
  - **Variante active** (et **planche comparative**) : boutons « Télécharger SVG », « Télécharger PNG » et « Imprimer (A4) » avec règles `@media print` propres masquant les panneaux d’édition.

---

## 8. Architecture en modules profonds, seams et assemblage

Conformément à la discipline *deep modules* (`codebase-design`) et à [ADR-0003](docs/adr/0003-architecture-sources-modulaires-et-livrable-html-unique.md) :

| Module | Rôle & profondeur | Interface principale | Seam / Adapter |
| --- | --- | --- | --- |
| `src/geometry.js` | Toute la géométrie 2D : repères muraux, emprises, quarts de disque, collisions, goulots, surfaces | `getFurnitureBoxes(meuble, placement)`, `getFixedGeometry(piece, fix)`, `intersectRects(a, b)`, `intersectRectQuarterDisk(rect, qd)`, `measureGap(a, b)`, `computeUsableArea(plan)` | Pur (aucun effet de bord) |
| `src/validator.js` | Arbitre mathématique complet : 17 règles, décomposition du score, métriques | `validateVariant(plan, variant)` | Pur (s’appuie sur `geometry.js`) |
| `src/parser.js` | Extraction tolérante et diagnostics en français des réponses IA | `parseAiResponse(rawText, meubles)` | Pur |
| `src/prompt.js` | Génération du paquet IA initial et des 2 modes de relance | `buildInitialPrompt(plan, opts)`, `buildCorrectionPrompt(plan, variant, report)`, `buildRefinementPrompt(plan, variant, note, report)` | Pur |
| `src/presets.js` | Catalogue de gabarits de meubles standards et projet exemple réaliste pré-chargé | `FURNITURE_PRESETS`, `createSampleProject()`, `createBlankProject(name)` | Pur |
| `src/storage.js` | Gestion multi-projets, migrations de schéma, import/export `.json` | `createProjectStore(storageAdapter)` → `{ loadAll, saveProject, createProject, duplicateProject, deleteProject, setActive, exportProjectJson, importProjectJson }` | **Seam `storageAdapter`** (`window.localStorage` en prod, store mémoire en test) |
| `src/svg.js` | Rendu SVG paramétrique (plan vide, variante, comparaison) + conversion PNG | `renderPlanSvg(plan, opts)`, `renderComparisonSvg(plan, variants, reports, opts)`, `svgToPngBlob(svgString, scale)` | `render*` purs (chaîne SVG testable sous Node) ; `svgToPngBlob` utilise le DOM navigateur |
| `src/app.js` | Orchestration UI, formulaires, manipulation directe SVG, raccourcis clavier, historique Undo/Redo, presse-papiers | `initApp(rootEl, adapters)` | **Seam `adapters`** (`storage`, `clipboard`, `download`) |
| `scripts/build.mjs` | Assemble `src/template.html` + `src/styles.css` + modules `src/*.js` (ordre topologique) dans une IIFE unique | `node scripts/build.mjs` → `roomspec.html` | CLI Node zéro dépendance |

### Règle d’assemblage (`scripts/build.mjs`)
- Chaque module `src/*.js` utilise uniquement des `import { ... } from './xxx.js'` et `export function/const ...` standard ES Modules (directement exécutables par `node --test`).
- Le script `scripts/build.mjs` concatène les modules dans l’ordre topologique (`geometry` → `validator` → `parser` → `prompt` → `presets` → `storage` → `svg` → `app`), supprime les lignes `import ... from './...'` et les mots-clés `export `, injecte le CSS et le JS dans `src/template.html` et écrit `roomspec.html` à la racine du dépôt.
- Aucun conflit de nommage global entre modules grâce à des fonctions top-level uniques (vérifié automatiquement par le build).

---

## 9. Stratégie de tests et critères d’acceptation

### 9.1 Tests automatisés (`node --test`, zéro dépendance)
- `tests/geometry.test.mjs` : projections sur les 4 murs (`nord`, `sud`, `est`, `ouest`), 4 modes de `gonds` (`debut`, `fin`, `double`, `aucun`), intersections AABB et quarts de disque (contact bord à bord = 0 collision, empiètement 1 cm = collision), calcul `marge_avant` pour les 4 rotations, détection des goulots (`4 cm` ignoré, `5 cm` et `69 cm` détectés, `70 cm` ignoré).
- `tests/validator.test.mjs` : couverture des 17 codes de règles, cas fenêtre (`hauteur <= allege` autorisé vs `hauteur > allege` bloqué/averti), tapis `au_sol: true`, plafonnement du score à `49` en cas d’erreur bloquante, transparence du `scoreBreakdown`, calcul `surface_libre_pct`.
- `tests/parser.test.mjs` : JSON brut, bloc ```` ```json ````, prose avant/après, JSON tronqué, champs invalides, variante unique vs multiple, absence de `points_forts`/`compromis`.
- `tests/prompt.test.mjs` : présence de toutes les règles canoniques, formatage exact des cm dans les relances de correction, prise en compte des retouches manuelles dans la relance d’affinage.
- `tests/storage.test.mjs` : CRUD multi-projets avec adapter mémoire, récupération sur JSON corrompu, round-trip `exportProjectJson` / `importProjectJson`, initialisation sur projet exemple.
- `tests/svg-and-build.test.mjs` : rendu SVG valide contenant les calques attendus (plan vide, variante avec conflits, comparaison), exécution de `scripts/build.mjs`, vérification que `roomspec.html` est autonome (aucune requête externe, aucun `import`/`export` résiduel, JS syntaxiquement valide via `new Function`).

### 9.2 Vérification visuelle navigateur
- Ouverture directe du livrable `roomspec.html` dans le navigateur : vérification du projet exemple au premier lancement, édition du plan de base, export paquet IA, réimport JSON, manipulation directe d’un meuble, vue côte à côte, jauge de passage `70/90 cm`, et absence totale d’erreur console.

---

## 10. Tranches verticales d’implémentation (ordre de construction)

1. **Socle géométrique & validateur** : `src/geometry.js`, `src/validator.js` + `tests/geometry.test.mjs`, `tests/validator.test.mjs`.
2. **Parseur IA, prompts & persistance** : `src/parser.js`, `src/prompt.js`, `src/presets.js`, `src/storage.js` + tests unitaires dédiés.
3. **Moteur de rendu SVG & chaîne de build fichier unique** : `src/svg.js`, `scripts/build.mjs`, `src/template.html`, `src/styles.css` + `tests/svg-and-build.test.mjs`.
4. **Interface complète & manipulation directe** : `src/app.js` (formulaires plan de base, gabarits, gestion multi-projets, export/import IA, vue onglets & côte à côte, drag/clavier/snap/Undo-Redo, jauge de passage `70–90 cm`, exports SVG/PNG & impression A4) + build final `roomspec.html` + recette visuelle navigateur.
