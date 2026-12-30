# Coiffage V2 — fonctionnement et validation

**Hair Studio → Scissors / Comb.** Tourner avec Orbit, glisser pour orbiter, molette ou pincement pour zoomer. Front / Side / Back recadrent. Choisir à nouveau l’outil pour dessiner. Les ciseaux suivent la ligne, sans rayon de coupe. Le rayon du peigne est en pixels CSS (8–86). À 8, **Single lock** : le disque accroche une seule mèche au premier contact visible, même en partant du vide. Il reste sur le point de prise pendant que le trait indique le déplacement. Glisser après le contact : la distance parcourue dans le vide ne donne aucune force. À partir de 9, le pinceau collectif balaie la trajectoire avec atténuation. Une mèche désigne une courbe éditable, avec ses rubans et fibres, pas un cheveu individuel ni un numéro de simulation. Vert avec points = centres de sélection des mèches ; orange = aucun impact ici. Sur écran tactile poser le doigt sans le déplacer pour viser. Moins de 3 px : aucune action. Les traits verts pendant le geste indiquent les mèches prises. No cut / No grip ne créent pas d’action. Le nombre dans Undo indique les actions encore annulables. Pas de symétrie automatique : la raie et les mèches ne sont pas appariées.

Before compare à l’entrée du dialogue, After au brouillon. Annuler/rétablir par geste dans le dialogue puis dans le journal après Apply ; Cancel abandonne le dialogue. Reset efface aussi les anciens réglages locaux de frange. Apply reste local. Attendre le rendu puis Try in conversation, laisser Studio ouvert. Le Player ordinaire lit le look enregistré. Ni sauvegarde serveur ni changement de moteur requis. Le serveur V2 antérieur ne connaît pas la clé sculpt ; livrer le validateur et le client ensemble si promotion ultérieure.

## Audit et représentation

Avant : `FringeEditor` et `fringeTools.beginStroke` projetaient uniquement `fringeGuides`, de face, dans 33 cases `fringeTrim/fringeComb`. Ces profils restent lus avant la nouvelle opération. `Stage` est commun à Studio et Player. `hairMode` privilégie la requête puis la préférence enregistrée puis Classic. F et G sont des essais par URL, pas de nouvelles valeurs sauvegardées. Les deux looks de référence chargent E. Dans le dialogue, pose fixe et sway nul : travail au repos. Dans les vues normales, simulation réactivée selon le look.

`pickSurface` rastérise à la demande les triangles de cartes, la peau posée et le vêtement dans un tampon CPU de profondeur et d’ID ; couverture des cartes inférieure à 6 % ignorée. Carte compagnon → parent. Ce n’est pas une lecture des pixels alpha finaux des fibres GPU : un cheveu isolé ou la correction de surface près du col peuvent différer de la cible. Cache par caméra/maillage/taille, figé pendant le geste. Ciseaux : intersection segment par segment avec les axes de mèches après projection de contact E, complétée par les bords visibles du tampon à pas ≤ 0,5 px. La profondeur accepte les couches translucides à 32 mm au plus du premier plan, sans passer derrière les surfaces opaques. Peigne : distance minimale au chemin entier, poids quadratique et direction départ-arrivée dans le repère du groom. Les petites rotations ont une amplitude minimale. Le dernier point de pointerup est inclus. Le sous-poil de fond est protégé. Pas d’édition sur Shaved/Buzz.

`hair.sculpt` : tableau vide ou `[1,compact,signature, id,retenu,x,y,z,pivot, ...]`, entiers triés par ID, fractions en millièmes. Un seul enregistrement par mèche, pas de pixels, de caméra, de sommets ou de trajectoire. ID = numéro de ruban auteur dans la génération déterministe v1, avant ajout des suiveurs. La signature garde la famille, densité, oreille, frange, tempe et flux. Pour une nouvelle topologie incompatible, éditions suspendues (`data-sculpt=paused`, avertissement au pointage), restaurer les paramètres ou Reset. Un nouveau préréglage remplace la coupe. Changement de LOD : conserver le patron de cartes source quand édité, laisser varier résolution des guides et budget des fibres. Cela peut maintenir davantage de cartes sur mobile. Les ponts optionnels de frange ne s’affichent que si le moteur les produit. Versionner le format si l’ordre de génération change.

`hair.cards → ribbon` applique le peignage puis la coupe après le modelage des touffes F et avant la sélection des chutes et les liaisons. Coupe sur l’arc échantillonné, cible minimale 24 % ou 24 mm si plus grand, sans allonger une mèche plus courte. Le peigne réintègre les tangentes normalisées à longueur de segment constante, départ fixé, rampe douce et protection radiale supérieure. Les cartes coupées échantillonnent la partie dense de la texture jusqu’au bord et les fibres E coupées ne subissent plus le raccourcissement aléatoire ni la disparition progressive des pointes naturelles. Les groupes et fibres sont reconstruits, pas déplacés comme une surcouche écran.

| Moteur | Représentation et portée vérifiée |
|---|---|
| Classic | Cartes texturées, mouvement simple, pas de solveur de vêtement avancé. Géométrie testée. |
| Studio | Cartes + guides des chutes éligibles, mouvement classique. Géométrie testée. |
| D | Cartes, rubans compagnons, guides et contacts selon interrupteurs. Géométrie testée. |
| E | Guides XPBD, corrections des suiveurs et fibres instanciées. Interactions et deux Player testés. Les mèches courtes non guidées restent sur le chemin de surface. |
| F | Modelage des touffes avant édition, métriques puis ombrage après. Test Chromium avec F actif sur la copie ondulée. |
| G | Hérite de F, `clusterG` recalcule les bouquets ; ni clés de groupe ni indices d’instance ne servent de clés d’édition. Test Chromium avec G actif. |

Repli : tests Node des mêmes éditions sans détail et avec D/E/F/G, y compris voisin intact et changement compact ; le matériel de test n’a pas forcé l’épuisement des attributs GPU. Les replis de capacité de Stage restent inchangés. Le résultat photométrique entre moteurs n’est pas supposé identique.

## Outils candidats — effort indicatif en jours de développement, hors campagne appareils

| Outil | Geste et données | Bénéfice et compatibilité | Effort |
|---|---|---|---|
| Volume aux racines | Tirer verticalement, normale radiale de l’ancrage, poids et pivot du peigne | Relève localement le sommet sur les mêmes cartes de Classic à G sans nouvel attribut. Prototype **Lift** via `?lift=1` : pivot 22 %, pas un canal de volume indépendant, les pointes suivent aussi. | 1–2 j pour affiner |
| Lisser / boucler | Balayer une zone, courbure, phase, amplitude, repère transporté et renormalisation des segments | Contrôle de texture local. Tous sur courbes ; fréquence limitée par les pas, vérifier les suiveurs E–G. | 3–5 j |
| Raie / séparation | Tracer sur le scalp, assigner côtés, directions de départ et voisinage des racines | Séparer sans trou. Tous mais exige un nouveau patron et migration des clés ; recalcul des bouquets G. | 6–10 j |
| Effilage | Passes brèves aux pointes ; distribution de longueurs par ID, graine stable | Casse une ligne trop droite. Tous au niveau carte, plus fin sur fibres E–G ; préserver couverture et LOD. | 2–3 j |
| Couleur locale | Peindre, teinte et masque longitudinal par mèche | Mèches et reflets. Couleur de sommets Classic/Studio/D, transmission aux fibres E et à l’absorption/pigmentation F/G nécessaire. | 3–6 j |

## Reproduction privée

Utiliser une bibliothèque jetable de deux copies avec looks distincts et un serveur isolé. `QA_OUT` absolu commun aux deux scripts, `STUDIO_URL` de cet aperçu. Ne pas publier captures, GLB ou JSON de gestes.

```sh
(cd frontend && npm run build && npm test)
PYTHONPATH=.:tests HF_HUB_OFFLINE=1 .venv/bin/python -Bm pytest -q -rs --tb=short tests
export QA_OUT="$PWD/evidence/final"
.venv/bin/python -Bu tests/coiffage_browser.py
QA_LONG=1 QA_ONE=1 .venv/bin/python -Bu tests/coiffage_browser.py
(cd frontend && node coiffage-replay.mjs)
for mode in f g; do QA_OUT="$PWD/evidence/$mode" QA_ONE=1 QA_QUERY="&hair=$mode" .venv/bin/python -Bu tests/coiffage_browser.py; done
```

Le rejeu lit les centres sur les GLB locaux et les edits du navigateur en mode E. Contrôle caché = carte entièrement dans le demi-espace opposé au-delà de 5 mm ; ce n’est pas une comparaison des pixels ombrés. Les contacts comptent des points-guides par image, pas des collisions uniques. La catégorie basse utilise y inférieur à 25 mm dans le repère cou et inclut le col. Pas de certification de non-pénétration continue de chaque bord ou fibre. Les tests tactiles utilisent Chromium émulé et non un téléphone physique.

### Peigne fin sur une copie de bob (E)

Définir `QA_AVATAR` (identifiant du dossier de la copie, jamais l’original) et `STUDIO_URL` (serveur de test isolé, sans barre finale). Les coordonnées visent un bob avec frange ; les ajuster si le cadrage ou le modèle change. Pour les contrôles de précision et de pointes, `QA_NAME` désigne le nom de cette même copie.

```sh
export QA_OUT="$PWD/evidence/fine"
.venv/bin/python -Bu tests/fine_browser.py
(cd frontend && node fine-replay.mjs)
```

Le test reproduit cinq gestes fins et quatre collectifs. Pour la souris, recommencer avec `DESKTOP=1` et un autre dossier de sortie.

## Précision sur le bob de référence (E)

Avec le même environnement et la copie locale correspondant au GLB de test :

```sh
export QA_OUT="$PWD/evidence/precision/run"
DPR=2 .venv/bin/python -Bu tests/precision_browser.py
(cd frontend && node precision-replay.mjs)
```

Refaire à DPR=1 dans un autre dossier. Le parcours vérifie les rectangles CSS du canvas et du SVG, le centre du curseur, les deux profils et le dos à deux distances, 1 et 8 événements de déplacement, la fin de geste envoyée uniquement au relâchement, les annulations et les refus. Ciseaux : 18/165 px ; peigne : 6/64 px. Les gestes de la matrice vont vers la droite. Comparer les ID pendant le geste, les paramètres du look rendu et les centres des cartes reconstruites ; utiliser les images, pas seulement la géométrie. Le contrôle pixel mesure les colonnes ayant au moins un changement >12/255 sur un canal dans les 40 px sous le tracé. Il ne prouve pas qu’une fibre donnée a été tranchée.

La référence géométrique indépendante retient les axes qui traversent la ligne vers le bas, alpha >0,15, devant la tête et sans autre croisement plus de 8 mm devant dans un voisinage de 7 px, hors occultation cutanée. Contrôler leur couverture, la distance verticale pointe/trait au repos et l’intégrité des cartes du demi-espace opposé. Ce sous-ensemble ne dénombre ni tous les bords transparents ni les fibres décalées dans le shader. Les répétitions aux deux vitesses sont des observations, pas des identifiants uniques. Le peignage est vérifié sur le déplacement projeté des pointes, l’ancrage et la longueur de la ligne médiane du ruban.
## Effilage optique des pointes coupées

Le masque ne change pas les UV de liaison, les longueurs ou la sélection. `cutEdge` code la graine stable, la distance à la pointe en mm et le côté. Les fibres lisent un texel supplémentaire par ligne dans l’atlas GPU seulement ; une longueur d’instance arrondie à 1 n’est pas une preuve de coupe. Le bord de carte s’atténue plus tôt que le centre, sans bruit temporel. Pas de changement sur une coiffure non coupée.

Exécuter `DPR=1 QA_OUT=... STUDIO_URL=... python tests/tips_browser.py` sur les deux versions de la même copie, puis `python tests/tips_compare.py dossier_avant dossier_apres`. Refaire avec DPR=2. Garder la pose et le budget de fibres fixes si la charge provoque un changement de LOD. Le script compare le seuil de demi-contraste sur les colonnes lisibles du trait (projection verticale en px CSS, y positif vers le bas). Les colonnes de départ ambiguës ou à plus de 2,5 px sont exclues. Ce contrôle optique complète et ne remplace pas le rejeu géométrique `precision-replay.mjs`.
