# Glossaire — RoomSpec

Vocabulaire canonique du projet **RoomSpec** (planificateur d’aménagement sous contraintes assisté par IA). Ce document fait foi pour l’interface utilisateur, le code source, les prompts IA, le contrat JSON et les tests.

Toutes les dimensions et coordonnées sont exprimées en **centimètres entiers** (`"unite": "cm"`).

---

## 1. Repère et géométrie de la pièce

| Terme | Clé JSON | Définition |
| --- | --- | --- |
| **Repère** | `repere` | Système de coordonnées cartésiennes 2D commun au rendu SVG, au prompt IA et au validateur : origine `(0, 0)` au coin **nord-ouest** (en haut à gauche), axe `x` vers l’**est** (`0 .. piece.largeur`), axe `y` vers le **sud** (`0 .. piece.profondeur`). |
| **Enveloppe** (`Pièce`) | `piece` | Rectangle englobant de la pièce défini par `{ largeur, profondeur }` (en cm). |
| **Mur** | `mur` | L’un des quatre côtés de l’enveloppe : `"nord"` (`y = 0`), `"sud"` (`y = piece.profondeur`), `"ouest"` (`x = 0`), `"est"` (`x = piece.largeur`). |
| **Offset** | `offset` | Distance en cm du bord de début d’un élément mural le long de son mur, toujours mesurée selon l’**axe global unique** : depuis `x = 0` (ouest → est) sur les murs `nord` et `sud`, et depuis `y = 0` (nord → sud) sur les murs `est` et `ouest`. |
| **Zone interdite** | `zones_interdites[]` | Rectangle plein non utilisable représentant la **géométrie du bâti** à l’intérieur de l’enveloppe (découpe en L, pilier structurel, trémie, renfoncement condamné). Format : `{ id, nom?, x, y, largeur, profondeur }`. Ne modélise pas les équipements techniques muraux (voir *Élément fixe*). |

---

## 2. Éléments du plan de base

| Terme | Clé JSON | Définition |
| --- | --- | --- |
| **Élément fixe** | `fixes[]` | Équipement figé ancré sur un mur (`porte`, `fenetre`, `radiateur`, `colonne`). Possède un `mur`, un `offset`, une `largeur` (emprise le long du mur), une éventuelle saillie physique dans la pièce (`epaisseur`, en cm) et une zone de dégagement dédiée (`debattement_interieur` ou `marge_thermique`). |
| **Épaisseur (saillie)** | `epaisseur` | Profondeur physique en cm dont un élément fixe (ex. radiateur, colonne technique) dépasse à l’intérieur de la pièce depuis son mur. Génère une emprise solide infranchissable. Vaut `0` par défaut pour une porte ou une fenêtre affleurante. |
| **Gonds** | `gonds` | Mode d’ouverture d’une porte ou d’une fenêtre : `"debut"` (charnière à `offset`), `"fin"` (charnière à `offset + largeur`), `"double"` (deux battants symétriques de rayon `largeur / 2`), ou `"aucun"` (ouverture coulissante, à galandage ou vers l’extérieur : aucun débattement intérieur). |
| **Débattement intérieur** | `debattement_interieur` | Zone réservée à l’ouverture vers l’intérieur d’une porte ou d’une fenêtre : un quart de disque (ou deux quarts de disque si `gonds: "double"`) de rayon égal au battant (par défaut `largeur`, ou `largeur / 2` en double battant, surchargeable si besoin). |
| **Allège** | `allege` | Hauteur en cm du bas d’une fenêtre par rapport au sol (ex. `90`). Un meuble dont `hauteur <= allege` peut être placé sous une fenêtre — y compris dans son `debattement_interieur` si le battant passe au-dessus. Pour une porte (ou porte-fenêtre), `allege` vaut `0`. |
| **Marge thermique** | `marge_thermique` | Bande rectangulaire en cm devant la face intérieure d’un radiateur (au-delà de son `epaisseur`) dans laquelle aucune emprise solide de meuble ne doit pénétrer. |
| **Élément semi-fixe** | `semi_fixes[]` | Point technique ou contrainte existante (`prise_fibre`, `prise_antenne`, `prise_electrique`, `arrivee_eau`, `plafonnier`, `percage`, etc.), ancré soit sur un mur (`mur` + `offset`), soit à des coordonnées absolues `(x, y)` (ex. éclairage plafonnier). |
| **Déplaçable** | `deplacable` | Booléen sur un `semi_fixe`. `false` : contrainte stricte (l’accès bloqué par un meuble génère un avertissement et l’IA doit le respecter prioritairement) ; `true` : simple préférence / point de confort que l’IA peut choisir d’ignorer si nécessaire. |

---

## 3. Catalogue de meubles et placement

| Terme | Clé JSON | Définition |
| --- | --- | --- |
| **Meuble** | `meubles[]` | Élément mobile à placer par l’IA ou l’utilisateur. Défini par `id`, `nom`, `largeur` (façade), `profondeur` (côté), `hauteur` (en cm, optionnel — utilisé vis-à-vis des `allege` de fenêtres), `rotations` autorisées (sous-ensemble de `[0, 90, 180, 270]`), `marge_avant` (en cm), `au_sol` (booléen optionnel, `false` par défaut) et `preference` (texte libre pour l’IA). |
| **Élément au sol (traversable)** | `au_sol` | Drapeau booléen sur un meuble (ex. tapis). S’il vaut `true`, d’autres meubles peuvent être posés dessus sans déclencher de collision solide↔solide (il reste néanmoins contraint à l’enveloppe et aux `zones_interdites`). |
| **Emprise solide** | *(calculée)* | Rectangle AABB réellement occupé par un meuble après application de sa `rotation` : `(largeur, profondeur)` pour `rotation` ∈ `{0, 180}`, et `(profondeur, largeur)` pour `rotation` ∈ `{90, 270}`, ancré par son coin nord-ouest `(x, y)`. |
| **Rotation canonique** | `rotation` | Orientation horaire en degrés (`0`, `90`, `180`, `270`). Par convention canonique, à `rotation = 0`, la façade (le côté de longueur `largeur`) regarde vers le **sud** : `0 → sud`, `90 → ouest`, `180 → nord`, `270 → est`. |
| **Face avant** | `face_avant` | Direction cardinale (`"nord"`, `"sud"`, `"est"`, `"ouest"`) vers laquelle s’ouvre ou s’utilise le meuble. Exigée en redondance explicite dans le JSON renvoyé par l’IA ; doit correspondre exactement à la table canonique de `rotation`, sinon une **erreur bloquante** est levée. |
| **Marge avant** | `marge_avant` | Profondeur en cm d’un second rectangle accolé à la `face_avant` de l’emprise solide (recul de chaise, ouverture de tiroirs, dégagement d’assise). Validée distinctement de l’emprise solide. |
| **Placement** | `placements[]` | Positionnement concret d’un meuble dans une variante : `{ id, x, y, rotation, face_avant }`. |

---

## 4. Variantes, validation et boucle IA

| Terme | Clé JSON / UI | Définition |
| --- | --- | --- |
| **Paquet IA (Export)** | *(JSON d’entrée)* | Prompt préconçu + objet JSON `{ unite, repere, piece, zones_interdites, fixes, semi_fixes, meubles }` (accompagné optionnellement d’un aperçu SVG/PNG coté du plan vide) envoyé à une IA conversationnelle. |
| **Variante** | `variantes[]` | Proposition complète d’aménagement renvoyée par l’IA (et éventuellement retouchée manuellement) : `{ nom, placements, points_forts, compromis }`. |
| **Erreur bloquante** | `severity: "error"` | Violation géométrique ou contractuelle rendant une variante **Invalide** : sortie d’enveloppe, collision solide↔solide (hors `au_sol`), solide↔`zone_interdite`, solide↔saillie de `fixe`, solide↔`debattement_interieur` (porte, ou fenêtre si `hauteur > allege`), solide↔`marge_thermique`, `marge_avant` hors pièce ou dans un obstacle solide, `rotation` non autorisée, incohérence `rotation`/`face_avant`, ou `id` manquant/dupliqué. |
| **Avertissement** | `severity: "warning"` | Problème de confort ou d’ergonomie sans impossibilité physique absolue : chevauchement `marge_avant`↔`marge_avant`, `marge_avant`↔`debattement_interieur`, meuble haut (`hauteur > allege`) collé devant une fenêtre (obstruction de lumière), `semi_fixe` non déplaçable couvert par un meuble, ou **goulot étroit** (`5 cm <= distance < 70 cm`). |
| **Goulot étroit** | `narrow_passage` | Espace libre détecté entre deux emprises solides (ou entre un meuble et un mur / une zone interdite) mesurant strictement entre `5 cm` et `70 cm` (en dessous de `5 cm`, le meuble est considéré comme volontairement accolé). |
| **Jauge de passage** | *(outil SVG)* | Outil interactif de mesure (règle et gabarits circulaires `70 cm` / `90 cm`) manipulable sur la scène SVG pour inspecter visuellement les axes de circulation. |
| **Score indicatif** | *(calculé)* | Double indicateur affiché pour chaque variante : un **statut explicite** (`Valide` / `Avertissements` / `Invalide` + compteurs) complété par une note transparente `/100` (détail des pénalités visible) et des métriques objectives (`%` de surface au sol libre). |
| **Relance corrections** | *(action UI)* | Prompt court généré pour la variante active, listant précisément chaque conflit détecté (en cm) et les placements actuels (retouches manuelles incluses) afin de demander une correction chirurgicale à l’IA. |
| **Relance d’affinage** | *(action UI)* | Prompt court généré pour la variante active, exportant l’état courant (y compris les ajustements manuels de l’utilisateur) accompagné d’une consigne libre pour demander à l’IA d’optimiser ou de proposer de nouvelles pistes à partir de cette base. |
| **Projet** | *(stockage local)* | Espace de travail complet pour une pièce (plan de base + variantes importées/retouchées), persisté dans le gestionnaire multi-projets `localStorage` et exportable/importable en fichier `.json`. |
