# ADR-0002 : Moteur de validation, repères de passage, score et boucle de relance IA

- **Statut** : Accepté
- **Date** : 2026-12-13

## Contexte

Le navigateur joue le rôle d’arbitre mathématique objectif face aux propositions générées par l’IA. Il doit distinguer une impossibilité physique d’un simple compromis ergonomique, aider à comparer plusieurs variantes en un coup d’œil, et produire des relances ciblées directement exploitables par un LLM (y compris après retouches manuelles de l’utilisateur).

## Décisions

### 1. Hiérarchie des règles à deux niveaux de sévérité
- **Erreurs bloquantes (`error`)** — rendent la variante *Invalide* :
  1. Sortie hors de l’enveloppe `piece` (emprise solide).
  2. Collision solide ↔ solide entre deux meubles (sauf si l’un des deux a `au_sol: true`).
  3. Collision solide ↔ `zone_interdite` ou saillie (`epaisseur > 0`) d’un élément `fixe`.
  4. Empiètement solide ↔ `debattement_interieur` d’une porte, ou d’une fenêtre lorsque `meuble.hauteur > fenetre.allege`.
  5. Empiètement solide ↔ `marge_thermique` d’un radiateur.
  6. `marge_avant` sortant de l’enveloppe ou empiétant sur une `zone_interdite`, une saillie de `fixe` ou l’emprise solide d’un autre meuble (hors `au_sol: true`).
  7. Erreur de contrat : `rotation` non autorisée pour ce meuble, contradiction entre `rotation` et `face_avant`, `id` inconnu, manquant ou dupliqué.
- **Avertissements (`warning`)** — signalent un compromis d’usage sans impossibilité physique :
  1. Chevauchement `marge_avant` ↔ `marge_avant` entre deux meubles.
  2. Chevauchement `marge_avant` ↔ `debattement_interieur`.
  3. Meuble haut (`hauteur > allege`) placé devant une fenêtre (dans une bande proche sans bloquer de battant) — obstruction de lumière naturelle.
  4. Emprise solide couvrant un élément `semi_fixe` marqué `deplacable: false`.
  5. Goulot étroit détecté (voir ci-dessous).

### 2. Repères de passage (70 à 90 cm) en v1
- **Détection automatique des goulots étroits** : pour toute paire d’obstacles solides (meuble↔meuble hors `au_sol`, meuble↔`zone_interdite`, meuble↔mur), lorsque les deux segments se font face (projection orthogonale recouvrante) et que l’écart libre `d` vérifie `5 cm <= d < 70 cm`, le validateur émet un avertissement `narrow_passage` avec la mesure exacte en cm. Un écart `< 5 cm` est interprété comme un meuble volontairement accolé (non signalé).
- **Inspection visuelle interactive** : la scène SVG inclut une **jauge de passage** (règle de mesure entre deux points + gabarits circulaires déplaçables de `70 cm` et `90 cm`).
- Le calcul automatique de plus large chemin connecté depuis la porte d’entrée reste réservé à la v2.

### 3. Double indicateur de comparaison (statut + score transparent)
Chaque variante affiche simultanément :
- Un **statut explicite** (`Valide`, `Avertissements` ou `Invalide`) avec le décompte exact d’erreurs bloquantes et d’avertissements.
- Un **score indicatif `/100`** accompagné de son **détail de calcul transparent** (pénalités détaillées par erreur bloquante et par avertissement, plafonnement visuel en présence d’erreurs bloquantes) et de métriques objectives (notamment le `%` de surface au sol libre hors `zones_interdites` et emprises solides).

### 4. Double boucle de relance vers l’IA
Pour la variante active, deux boutons de copie dédiés sont proposés :
1. **« Copier relance corrections »** : génère un prompt concis ciblant uniquement les conflits détectés (avec l’empiètement exact en cm et les objets impliqués) accompagné du JSON des placements courants (intégrant les éventuelles retouches manuelles).
2. **« Copier relance d’affinage »** : exporte le JSON des placements courants (après retouches manuelles) accompagné d’une consigne libre saisie par l’utilisateur, afin de demander à l’IA d’optimiser ou de proposer de nouvelles variantes à partir de cet état.

## Conséquences

- **Positives** : les faux positifs sont évités (un bureau collé au mur ou deux chaises partageant une zone de recul ne bloquent pas une variante), les messages de relance donnent des chiffres exacts au centimètre aux LLM, et l’utilisateur peut co-concevoir itérativement avec l’IA après des retouches manuelles.
- **Limites assumées (v1)** : l’heuristique de goulot étroit vérifie les écarts locaux entre paires d’obstacles ; l’analyse topologique globale du chemin d’accès viendra en v2.
