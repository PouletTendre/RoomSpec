# ADR-0003 : Architecture modulaire, livrable HTML unique et ergonomie SVG

- **Statut** : Accepté
- **Date** : 2026-12-13

## Contexte

RoomSpec doit être distribué et utilisable sous la forme d’un **unique fichier `.html` autonome** exécutable hors ligne dans n’importe quel navigateur (sans serveur, sans clé API, sans dépendance externe). En parallèle, le moteur géométrique, le validateur, le parseur tolérant et la génération de prompts doivent rester faciles à maintenir et couverts par des tests automatisés dans le dépôt.

## Décisions

### 1. Sources modulaires sans dépendance + assemblage en fichier unique
- Le code source est structuré en modules ES propres dans `src/` :
  - `src/geometry.js` : primitives AABB, quarts de disque, conversion mur/`offset` → géométrie 2D, calcul d’emprises et `marge_avant`.
  - `src/validator.js` : validation contractuelle et géométrique, détection des goulots étroits, calcul du score et des métriques.
  - `src/parser.js` : nettoyage tolérant des réponses IA (blocs Markdown, texte parasite), validation du schéma et diagnostics d’erreur lisibles.
  - `src/prompt.js` : génération du paquet IA initial, des relances de correction et des relances d’affinage.
  - `src/presets.js` : bibliothèque de gabarits de meubles standards et projet exemple initial réaliste.
  - `src/svg.js` : rendu paramétrique `<svg>` (plan d’architecte clair, calques, cotations, conflits) et export SVG / PNG (via `<canvas>`).
  - `src/storage.js` : persistance multi-projets dans `localStorage` et export/import `.json`.
  - `src/app.js`, `src/styles.css`, `src/template.html` : contrôleur UI, interactions directes SVG, mise en page et impression A4.
- **Zéro dépendance externe** (ni framework, ni bundler tiers, ni CDN).
- Les tests unitaires s’exécutent directement via **`node --test`** sur les modules `src/`.
- Un script Node minimal sans dépendance (`scripts/build.mjs`) assemble les modules CSS/JS/HTML en un **fichier autonome unique** (`roomspec.html`) directement ouvrable en `file://`.

### 2. Manipulation directe SVG sur le plan de base et les variantes
- **Sur les variantes** : glisser-déposer d’un meuble à la souris/pointeur, ajustement clavier par flèches (`1 cm`, ou `5 cm` avec `Shift`), rotation directe via la touche `R` ou bouton dédié (dans la liste des rotations autorisées ou libre avec alerte), aimantation activable sur la grille (`1 cm` / `5 cm`) et sur les murs/bords voisins, ainsi que la jauge de passage `70–90 cm`.
- **Sur le plan de base** : sélection directe par clic (synchronisée avec le panneau d’édition), déplacement d’un `fixe` le long de son mur (`offset`), déplacement d’un `semi_fixe` (le long du mur ou libre `(x, y)`), et déplacement/redimensionnement d’une `zone_interdite`.

### 3. Multi-projets local, gabarits et projet exemple
- Le `localStorage` stocke un catalogue multi-projets permettant de créer, renommer, dupliquer, basculer et supprimer des pièces, complété par l’export/import de projet individuel en fichier `.json`.
- Au premier lancement (stockage vide), un **projet exemple réaliste** (pièce avec découpe en L, porte, fenêtre avec allège, radiateur, semi-fixes, meubles et variantes pré-chargées) est initialisé pour rendre la boucle complète immédiatement démontrable.
- Une bibliothèque de **gabarits de meubles standards** (lit 140×190, bureau 140×70, canapé 220×95, table, armoire, bibliothèque, tapis…) accélère la saisie.

### 4. Identité visuelle « plan d’architecte clair » et exports SVG / PNG
- Palette claire inspirée du dessin technique (fond clair lisible à l’écran, par les modèles multimodaux et à l’impression A4 paysage), traits nets, cotations automatiques et code couleur sémantique distinct pour le bâti, les fixes, les semi-fixes, les meubles, les marges et les conflits.
- **Exports SVG et PNG** disponibles à la fois pour le **plan vide coté** (destiné aux IA vision) et pour **toute variante retenue** ou **vue comparative côte à côte** (même échelle synchronisée entre variantes).

## Conséquences

- **Positives** : tests rapides et fiables (`node --test`), code navigable pour humains et agents, zéro friction de distribution (un seul fichier `roomspec.html` hors ligne), excellente lisibilité des plans exportés pour les LLM vision et l’impression.
- **Contrainte à respecter** : le script d’assemblage `scripts/build.mjs` doit rester déterministe et simple (pas de transpileur), et `roomspec.html` doit être régénéré à chaque modification de `src/`.
