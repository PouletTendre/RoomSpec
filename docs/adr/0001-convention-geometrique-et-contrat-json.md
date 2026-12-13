# ADR-0001 : Convention géométrique et contrat d’échange JSON

- **Statut** : Accepté
- **Date** : 2026-12-13

## Contexte

RoomSpec délègue la recherche d’agencements à des IA conversationnelles généralistes (sans API dédiée) via copier-coller d’un JSON d’entrée et réimport d’un JSON de sortie. Les modèles de langage commettent fréquemment des erreurs spatiales lorsque les conventions d’axes changent d’un mur à l’autre, lorsque la relation entre rotation et façade est implicite, ou lorsque les éléments du bâti et les équipements techniques sont mélangés.

## Décisions

### 1. Repère et axe global unique pour les éléments muraux (`fixes` et `semi_fixes`)
- Repère 2D en centimètres (`"unite": "cm"`), origine `(0, 0)` au coin **nord-ouest**, `x` vers l’**est**, `y` vers le **sud**.
- Sur tous les murs, `offset` suit l’**axe global unique** :
  - Murs `nord` et `sud` : `offset` mesuré depuis `x = 0` vers l’est.
  - Murs `ouest` et `est` : `offset` mesuré depuis `y = 0` vers le sud.
- Pour les ouvertures (portes, fenêtres), le sens du battant est défini par `gonds` ∈ `{"debut", "fin", "double", "aucun"}` :
  - `"debut"` : charnière placée à `offset`, battant balayant vers l’intérieur sur un quart de disque.
  - `"fin"` : charnière placée à `offset + largeur`, battant balayant vers l’intérieur sur un quart de disque.
  - `"double"` : deux quarts de disque symétriques de rayon `largeur / 2` (un à `offset`, un à `offset + largeur`).
  - `"aucun"` : ouverture coulissante, à galandage ou vers l’extérieur (`debattement_interieur` nul).

### 2. Séparation nette `zones_interdites` vs `fixes`
- `zones_interdites` modélise exclusivement la **géométrie du bâti** (pièce en L, renfoncement condamné, pilier, trémie) sous forme de rectangles `{ id, nom?, x, y, largeur, profondeur }`.
- `fixes` modélise les **équipements muraux** (`porte`, `fenetre`, `radiateur`, `colonne`), chacun pouvant combiner :
  - une saillie physique dans la pièce (`epaisseur`, en cm, `0` par défaut) traitée comme emprise solide ;
  - une zone de dégagement séparée (`debattement_interieur` en quart(s) de disque, ou `marge_thermique` rectangulaire devant la saillie).

### 3. Convention canonique stricte `rotation` ↔ `face_avant`
- À `rotation = 0`, la façade du meuble (le côté de longueur `largeur`) regarde vers le **sud** :
  - `0` → `face_avant = "sud"`, emprise `(largeur, profondeur)`
  - `90` → `face_avant = "ouest"`, emprise `(profondeur, largeur)`
  - `180` → `face_avant = "nord"`, emprise `(largeur, profondeur)`
  - `270` → `face_avant = "est"`, emprise `(profondeur, largeur)`
- `(x, y)` désigne toujours le coin nord-ouest de l’emprise **après rotation**.
- Dans le JSON de sortie de l’IA, les deux champs `rotation` et `face_avant` sont **requis en redondance** pour forcer l’IA à expliciter son raisonnement spatial ; le validateur lève une erreur bloquante en cas de contradiction entre les deux.

### 4. Modèle 2D enrichi de deux règles verticales légères
- **Fenêtres et allèges** : les fenêtres portent une hauteur d’`allege` (en cm, ex. `90` ; `0` pour une porte-fenêtre) et les meubles une `hauteur` (en cm). Un meuble bas (`hauteur <= allege`) est autorisé devant une fenêtre et même dans son `debattement_interieur` (le battant s’ouvrant au-dessus du meuble). Un meuble haut (`hauteur > allege`) déclenche une erreur bloquante s’il empiète sur le débattement, et un avertissement s’il est accolé devant une fenêtre sans battant (obstruction lumineuse).
- **Éléments au sol traversables** : un drapeau booléen optionnel `au_sol: true` (ex. tapis) autorise la superposition d’autres meubles sans déclencher de collision solide↔solide.

## Conséquences

- **Positives** : aucune ambiguïté de repère entre les 4 murs (réduction massive des inversions droite/gauche par les LLM), cohérence auto-vérifiable sur `rotation`/`face_avant`, modélisation réaliste des bureaux sous fenêtre et des tapis sans complexité 3D.
- **Limites assumées (v1)** : pas de meubles muraux suspendus en Z (modèle 2.5D complet hors périmètre v1), pas d’angles hors multiples de 90°.
