# Réactions du Player · Adaptive reactions

## Français

**Écoute Horizon.** Sur une décision suffisamment forte, le Player distingue par exemple la peur (yeux ouverts), le dégoût (nez et lèvre supérieure) et la gêne (regard détourné) même si le diagnostic général reste `concerned`. Les deux côtés du visage, les paupières, les joues et les lèvres ne démarrent pas tous ensemble. Les étiquettes brutes ne déclenchent pas ces accents sur une hypothèse provisoire. Une nouvelle révision du même signal ne relance pas le mouvement. Aucun fichier de capture ni appel supplémentaire au modèle n’est nécessaire.

Pour tester avec l’avatar sélectionné : `/player?talk=1&demo=1&study=nuances` ou **Preview → Listening · Nine reactions**. Cette boucle de 20 s rejoue des décisions Horizon préenregistrées avec des légendes abrégées, pas des positions de visage. Comparer les yeux à 3,76 s et 5,88 s, le nez à 8,16 s, le regard à 9,52 s et le sourire entre 12,40 et 12,84 s. Le moteur d’animation est celui de l’écoute conversationnelle, sans micro ni transcription dans la simulation.

**De l’écoute à la réponse.** Dans `/player?talk=1&demo=1&study=delivery`, l’avatar écoute le récit d’une audition (0–6 s), réfléchit (6–8 s), puis passe de la réflexion à la surprise, au soulagement, à l’admiration, à l’amusement et à la curiosité (8–20 s). Cette simulation muette utilise des décisions scénarisées et une horloge de lecture, sans micro, synthèse ni articulation inventée. En conversation, jusqu’à six accents suivent les mots alignés. Une ouverture attentive ou réfléchie peut conserver brièvement la tension des sourcils ou la douceur des joues encore visible à la fin de l’écoute. Une correction annule cette trace. Ni les lèvres ni la mâchoire ne sont reprises par ce mécanisme.

**Déception, fierté et tendresse.** `study=connection` (Dialogue · Pride and tenderness) rejoue trois lectures d’Horizon puis une réponse scénarisée, sans son. À 0,96 s, le regard baisse et les lèvres se serrent ; à 3,04 s, la tête se redresse ; à 4,68 s, les yeux s’adoucissent avant le sourire. La réponse reprend ces nuances à 8, 12 et 16 s. En conversation, seul le premier label compatible avec la décision confirmée déclenche ces mouvements. Les indications internes `[disappointed]`, `[proud]`, `[tender]` pilotent le visage, pas le texte prononcé. Pour Fish expressif elles deviennent respectivement `[empathetic]`, `[happy]` ou aucune balise. Avec Qwen, les styles existants sont `sad`, `happy` et `attentive`.

**Surprise, enthousiasme et admiration.** Dans `study=nuances`, la surprise positive commence par les yeux et un léger recul (12,54 s) avant le sourire. Dans `study=delivery`, l’enthousiasme fait au contraire sourire plus tôt et se pencher vers l’interlocuteur (2,94 s). Seule l’étiquette dominante d’une lecture fiable distingue ces deux mouvements. Pour l’admiration, les yeux et un sourcil précèdent les joues et une légère inclinaison, à l’écoute comme dans la réplique « Je suis impressionnée » (14,64 s). La réplique simulée reste silencieuse.

**Réactions en deux temps.** Dans `study=nuances`, les yeux s’ouvrent avant le léger recul de la tête (3,76 s), puis la bouche se referme. Pour l’agacement (16,88 s), le regard se détourne brièvement, revient vers l’interlocuteur, puis les lèvres se desserrent. Dans `study=delivery`, les joues se relèvent au retour du regard (5,20 s) sans élargir le sourire de gratitude. Quand l’avatar remercie à son tour, cette nuance suit le temps de lecture sans toucher à l’articulation.

**Émotions mêlées.** Dans `study=mixed`, comparez le regard qui se dérobe au milieu du rire (3 s), le sourire qui attend la réouverture des yeux après une peur (5 s) et le doute moins sévère après une marque de sollicitude (8,44 s). Le Player retient au plus un indice d’écoute, sans texte, pendant moins de 3,2 s. Seule une hypothèse provisoire compatible peut faire le lien ; une correction, un autre sujet ou la fin du tour coupe ce lien. La réponse simulée commence à 10,4 s. En parole, seules deux intentions voisines et suffisamment marquées du même clip, espacées de 450 ms au maximum, peuvent se nuancer ainsi. Le mouvement suit l’horloge audio et ne commande pas la mâchoire.

**Regard et prise de parole.** Dans `study=nuances`, à 1,36 s le regard baisse brièvement, puis remonte avant que le cou ne s’incline à 1,78 s. Dans `study=delivery`, comparer le regard fuyant à 0,80 s et les lèvres encore tendues à 1,34 s. À 19,60 s, Michèle sollicite une réponse. Ce dernier mouvement suit la fin de la question alignée ou la durée audio validée d’une question isolée, jamais une estimation fondée sur le nombre de caractères.

**Une même émotion, trois rythmes.** Dans **Preview → Listening · Three takes** (`study=variations`), le même trio de décisions revient à 0,40 s, 7,00 s puis 13,60 s. Comparer les paupières pendant le soulagement, le retour du regard après la gêne et le sourire amusé. Le Player garde en mémoire les rythmes utilisés pour chaque expression, même entre deux tours au micro. Une correction ne consomme pas de variante. La simulation rejoue les mêmes choix quand on revient en arrière ; elle ne sollicite pas Horizon.

**En attendant la suite.** Dans **Preview → Listening · Waiting for news** (`study=continuity`), comparer 4,56 s (phrase suspendue), 5,96 s (soulagement encore inquiet), 6,60 s (sourcils détendus) et 15,60 s (mauvaise nouvelle). Pendant l’écoute, une inquiétude, une peur ou une compassion suffisamment établie laisse une trace dégressive sur les sourcils pendant six secondes au maximum. Elle peut traverser une phrase inachevée et accompagner le début du soulagement. Une correction ou un changement de sujet annule cette mémoire. Elle ne contient pas de texte et ne déclenche pas de sourire.

**Posture d’écoute.** Quand Horizon signale une phrase inachevée après cette inquiétude, le regard dévie brièvement (2,80 s), puis la tête suit (3,20 s). Le cou s’incline et le souffle est suggéré par un léger déplacement vertical. Une hypothèse optimiste ne suffit pas à relâcher la pose. Comparer le recul à 6,24 s après confirmation du soulagement et le regard baissé à 15,60 s si l’inquiétude se confirme. Le mouvement ne se répète pas à chaque transcription partielle. Régler **Gestures** à zéro pour le désactiver.

**Mélange de nuances.** Si deux décisions compatibles se suivent pendant le maintien d'une pose, le Player conserve une nuance de la précédente sur certains muscles, puis la relâche. Le diagnostic indique `dominante + secondaire`. Par exemple, à 12,6 s de la simulation, le sourire garde un peu du soulagement précédent ; à 17,8 s la question en conserve la douceur. Le mélange n'ajoute ni geste ni mouvement de mâchoire. Ce n'est pas une deuxième prédiction du modèle. La durée suit l'horloge de lecture pendant une réplique.

Dans le Player, ouvrez **Conversation → Settings**. Le mode **Natural** est actif par défaut. **Expressive** règle l’écoute à 175 %, la parole à 155 % et la fréquence des gestes à 150 %. Les deux gains du visage peuvent monter à 200 % sans amplifier davantage les rotations de tête. **Discreet** reste à 60 % ; **Listening**, **Speaking** et **Gestures** sont ensuite indépendants. **End silence** : 1,3 s ou 2,1 s en mains libres. La dictée manuelle attend toujours Send. **Reset reactions** rétablit les valeurs naturelles. Le Player sauvegarde ces réglages sur le serveur, par avatar. **Diagnostics** (ou **Debug** dans la simulation) superpose les données à la scène, même après fermeture du panneau. L'affichage distingue décision et intensité demandées, phase, tour/révision, geste, moteur, délai côté serveur et rejets, avec les poids de sourcil et de sourire gauches après composition. Pas de texte ou d'audio enregistré ; activation temporaire. Un délai de décision n'est pas le temps de rendu.

- `/player?talk=1&demo=1` : simulation isolée, sans microphone, modèle ou connexion de dialogue. La simulation utilise l’avatar indiqué par `id`, sinon la sélection courante ou le premier avatar disponible. **Freeze**, curseur de temps et **Historical** pour comparer la même graine. Choisir une pose ou un geste dans **Preview**. Le curseur **Intensity** agit aussi sur le récit **Whisper · story replay**, même en pause : comparer 0 % (sans modulation), 100 % (naturel) et 175 % (écoute expressive) à 8,6 s puis à 12,5 s. Il ne modifie pas les préférences du Player. Les hypothèses et le temps de parole de cette démonstration sont fictifs et ne sont pas importés par la conversation.
- `/player?talk=1` : autoriser le micro, choisir **Hands-free** ou **Microphone**. Sur iPhone, utiliser Safari en HTTPS avec WebSocket et authentification, garder la page visible et toucher **Listen** si la lecture est bloquée. Un vieux cache peut nécessiter `/index.html?player=1&talk=1`. Les premières réactions proviennent du signal local ; une expression liée au contenu exige que Whisper ait transmis assez de mots. Le microphone est coupé pendant la réponse mains libres. Pas de dialogue simultané.
- Pour revenir au comportement initial, décocher **Adaptive reactions** avant le prochain tour, ou démarrer le backend avec `GNM_REACTIONS=off` pour tous les clients. `GNM_PREVIEW_PROFILE=classic` conserve uniquement le rythme d'aperçu historique. Pas de modification du GLB, des 11 presets ou du protocole public.

### Études d’expressions complexes (simulation seulement)

Dans **Settings → Motion → Simulate reactions**, choisir **Complex** dans la liste. Accès direct : `/player?talk=1&demo=1&study=relief` (ou `tease`, `shy`). Les pistes des yeux, sourcils, nez, joues, lèvres et gestes se chevauchent. À 2,40 s de `relief`, les lèvres commencent à sourire alors que les sourcils restent inquiets. Utiliser **Freeze**, **Half speed** et **Base only** pour isoler l’effet sur le même visage. **Load score** lit un fichier JSON local sans modifier le profil ni le dialogue.

**Après les mots.** Dans `/player?talk=1&demo=1&study=afterglow`, Michèle ou l’avatar sélectionné réagit à trois phrases : rire, inquiétude, soulagement. L’écoute s’arrête à 6,00, 14,40 et 22,80 s. Une confirmation identique arrive 360 ms plus tard. Elle ne relance pas le sourire : à 7,12 s, les lèvres sont détendues, mais les joues restent relevées. À 15,12 s, l’inquiétude se lit encore dans les sourcils. Une correction ou un changement de sens reste pris en compte. La simulation rejoue des décisions Horizon sans ouvrir le micro.

**Nuances opposées.** Dans `/player?talk=1&demo=1&study=contrasts`, comparer le rire franc (menton relevé à 1,70 s, retour vers l’autre à 2,06 s), le regard qui change de direction face à la confusion (5,38–5,74 s) et le rire retenu (9,86 s). Cette simulation muette rejoue les décisions Horizon. En écoute adaptative, le rire franc remplace le hochement de tête quand l’amusement domine et s’accompagne de joie. Une hypothèse provisoire ne suffit pas. Le tempérament **Reserved** garde le rire retenu. Aucun son n’est ajouté.

Les trois études **Complex** `nervous` (sourire nerveux), `mask` (tristesse dissimulée) et `distrust` (surprise puis méfiance) sont chorégraphiées, pas déduites d’une phrase. Les partitions locales acceptent `leftCorner`, `rightCorner`, `leftBrow` et `rightBrow` pour isoler une seule commissure ou un seul sourcil, côté anatomique de l’avatar.

Dans `study=pause` (**A pause, then a point**), observer à 1,10 s le sourire sous les paupières fermées, à 3,80 s la réouverture partielle et à 5,20 s le maintien du regard après le sourire. C’est une interprétation manuelle du rythme visuel, sans articulation ni appel aux modèles.

**Rejouer les mouvements d’une vidéo.** Depuis la racine, avec FFmpeg et les poids GNM V4 HEAD EDGE_XXS en cache, choisir un carré fixe `X Y TAILLE` en pixels où un seul visage reste centré pendant toute la prise (30 s maximum). Exemple pour une vidéo carrée de 840 px :

```sh
GNM_CACHE_DIR="$PWD/models" JAX_PLATFORMS=cpu .venv/bin/python -m scripts.expression_capture portrait.mp4 --crop 0 0 840 > mouvement.json
```

Charger `mouvement.json` avec **Load score** (format `gnm-motion-1`, 25 images/s, 256 Kio maximum). Décocher **Articulation** pour retirer les mouvements de parole de la mâchoire et des lèvres tout en gardant les sourires et les mimiques. Le regard et l’ouverture des lèvres sont estimés à partir de l’image, pas du son. Les poses remplacent les clignements et rotations automatiques. La boucle ajoute 300 ms de raccord. Le fichier ne contient ni image ni audio ; garder ces données de mouvement privées. Cette simulation ne modifie pas les réactions en conversation.

Essai facultatif sur une machine avec les deux modèles Horizon et un seul Qwen servi par PolyStrata sur `127.0.0.1:8081` : depuis la racine, la commande suivante produit le fichier à ouvrir avec **Load score**. Les arguments sont les passages successifs en français. Aucune synthèse, aucun micro et aucun accès à la conversation. La sortie est une proposition à évaluer, pas une mesure d’émotions. Une réponse invalide est refusée.

```sh
PYTHONPATH=.:models/reactions/runtime .venv/bin/python -m scripts.expression_score \
  'Mon chat était gravement malade.' 'Heureusement, il est complètement guéri !' > etude.json
```

Pour comparer deux fins sans révéler la suite au modèle, ajouter `--timing 2320,2160,2480,2400` avant quatre passages (1 à 5 durées en millisecondes, minimum 1 000 chacune, maximum 14 000 au total). Horizon délimite les expressions possibles. Qwen choisit les mouvements et leur ordre, un passage à la fois, avec le seul passage précédent comme contexte. Une seule nouvelle tentative locale est autorisée si la forme de la réponse est invalide. Le script calcule les décalages et relâchements par zone. Les durées correspondent à la simulation, pas au temps de calcul. Garder les premières phrases et leurs durées identiques, puis remplacer la fin.

Avec `--timing`, les indices d’Horizon distinguent notamment la peur, le dégoût, la gêne et l’agacement derrière une même tonalité négative. Qwen choisit les zones à combiner. Le nez peut se plisser indépendamment de la lèvre, le regard se déplacer pendant une inclinaison de tête et la surprise retomber avant les autres mouvements. Une hypothèse incertaine ne débloque ni sourire ni réaction forte. Exemple :

```sh
PYTHONPATH=.:models/reactions/runtime .venv/bin/python -m scripts.expression_score \
  --timing 2040,2520,2760 'Tu as entendu ce bruit ?' \
  'J’ai peur, il y a quelqu’un dans la maison !' 'Ouf, c’était le chat, tout va bien !' > bruit.json
```

### Horizon · moteur par défaut

Le regard répond à la voix localement. Le Player publie les sous-titres sans attendre le classifieur ; les masquer n'arrête pas l'analyse. La dernière proposition est révisable : une seule hypothèse positive ne suffit pas à sourire. Une nouvelle fenêtre audio cohérente peut confirmer les mêmes mots, mais pas un duplicata de l'événement. Un changement de sujet coupe le contexte ; une négation inachevée ou une confirmation ambiguë appelle la prudence. Le raccourci de relecture n'est utilisé que pour un fragment dépendant et neutre. Il n'y a pas d'appel supplémentaire à l'agent. Le service de transcription et le TTS restent ceux configurés.

L’installateur portable lance automatiquement `./gnm prepare` pour télécharger les fichiers Horizon manquants, les vérifier et préchauffer les modèles. Pour réparer une installation portable, lancez `./gnm stop && ./gnm prepare && ./gnm start` depuis le dossier d’installation. Avec `HF_HUB_OFFLINE=1`, la préparation Horizon exige que les fichiers soient déjà disponibles localement.

Pour une installation manuelle, depuis la racine du code avec les dépendances Studio et Whisper :

```sh
.venv/bin/python scripts/prepare_horizon.py           # cache HF local ou fichiers préparés
# Seulement si les poids manquent et avec accès au réseau :
HF_HUB_OFFLINE=0 .venv/bin/python scripts/prepare_horizon.py --download
```

Les révisions et SHA-256 des sept fichiers sont dans `backend/horizon.json`. Le script vérifie les empreintes avant installation, puis charge les modèles. Pour un autre compte ou conteneur, définir `GNM_HORIZON_DIR` à la préparation et au démarrage (chemin absolu vers le parent de `sentiment/` et `emotions/`, lisible par le service). Par défaut : `models/horizon`, sinon les snapshots locaux du compte. Préparation distincte du redémarrage : `./gnm stop` puis `./gnm start` depuis le répertoire parent en installation portable. Aucun téléchargement, compte ni clé pour la classification à l'exécution. En l'absence de Sentiment, l'écoute reste attentive ; sans Emotions, seule la polarité reste active.

`Settings → Diagnostics` indique le moteur, le motif, les premières étiquettes actives et les durées (ms) de file, du duo parallèle et de relecture. `&` signale une nuance simultanée ; `+` une transition. Les scores ne pilotent pas directement les muscles. Aucune journalisation de texte ou d'audio par le classifieur. Les mesures détaillées sont réservées aux outils QA. Les modèles ne résolvent pas de manière fiable toutes les ellipses, corrections, citations ni erreurs de transcription.

### Option MiniLM (`GNM_REACTIONS=minilm`)

Depuis la racine du code (`app/` en installation portable), avec les dépendances de Studio et Whisper installées :

```sh
bash scripts/reaction-model.sh
```

Le script vérifie Linux x86-64 AVX2, la révision Hugging Face et les SHA-256 du graphe `onnx/model_quint8_avx2.onnx` et du `tokenizer.json` de `sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2`, puis encode une phrase sur CPU. Il ne modifie pas le venv. `PYTHON` remplace `.venv/bin/python` ; `GNM_REACTION_DIR` remplace `models/reactions`. Les versions figurent dans `scripts/python.lock` (onnxruntime) et `deploy/whisper.lock` (tokenizers). Si seul tokenizers manque, installer la version verrouillée dans l'environnement applicatif choisi ou une cible séparée sur son PYTHONPATH. Redémarrer Studio après préparation ; en installation portable, `./gnm stop` puis `./gnm start` depuis le dossier parent. Aucun téléchargement à l'exécution, même hors ligne. `Local rules · fallback` signifie règles prudentes, pas une inférence réussie. Ni l'absence de poids, ni une erreur ne sélectionnent un service distant.

### Interprétation et limites

Fenêtre glissante de 10 s, minimum 700 ms puis 500 ms (arrondi aux blocs de 200 ms), ralentie si le décodeur sature. Le profil rapide local évite FFmpeg pour les aperçus ; le fichier final conserve sa filière et passe avant les travaux en attente. Un décodage natif déjà commencé peut encore le retarder. `audio_end` est le cumul des octets PCM effectivement envoyés divisé par 32 000, pas une date ni un alignement lexical. Une perte de bloc rend suspecte la fenêtre correspondante. Aucun texte provisoire ne passe à l'agent, au Web ou au TTS. Avec MiniLM, la classification par proximité n'est pas une probabilité ; la marge et les règles visent l'abstention en cas de doute. Les mots mal reconnus, la polysémie, les citations indirectes et l'ironie restent difficiles. La réponse dépend de l'agent et n'est pas imposée par la démonstration.

Chaque plan est lié au tour, segment et `utterance_id`. Le plan disponible au départ du TTS fixe la prosodie. La lecture effective pilote le visage ; la synchronisation reste sur `currentTime`. Si les mots ne correspondent pas, on garde la pose générale et les accents de Phrasing. Les canaux de tête, du menton et la respiration suggèrent un redressement ou une expiration. Pas de véritable déplacement du torse, déglutition, mordillement ou humidification des lèvres, ni haussement d'épaules sans géométrie adaptée. Pas de caméra animée pour les imiter.

## English

**Horizon listening.** On a sufficiently strong decision, the Player can distinguish fear (open eyes), disgust (nose and upper lip) and embarrassment (averted gaze) within the same broad `concerned` diagnosis. Left and right, eyelids, cheeks and lips start at different times. Raw labels do not trigger these accents on tentative hypotheses. Refining the same reading does not restart its motion. No captured motion or extra model call is required.

Try `/player?talk=1&demo=1&study=nuances` or **Preview → Listening · Nine reactions** with the selected avatar. This 20-second loop replays recorded Horizon decisions with shortened captions, not recorded facial poses. Compare the eyes at 3.76 and 5.88 s, the nose at 8.16 s, gaze at 9.52 s and the smile between 12.40 and 12.84 s. It uses the conversational listening animation engine, with no microphone or transcription in the simulation.

**From listening to speaking.** In `/player?talk=1&demo=1&study=delivery`, the avatar listens to an audition story (0–6 s), thinks (6–8 s), then shifts from reflection through surprise, relief, admiration and amusement to curiosity (8–20 s). This silent simulation uses scripted decisions and a playback clock, without a microphone, synthesis or invented visemes. In conversation up to six accents follow aligned words. An attentive or thoughtful opening can briefly retain visible brow tension or cheek warmth from listening. Corrections cancel this trace. It never drives lips or jaw.

**Disappointment, pride and tenderness.** `study=connection` (Dialogue · Pride and tenderness) silently replays three Horizon readings and a scripted reply. At 0.96 s the eyes lower and lips press; at 3.04 s the head straightens; at 4.68 s the eyes soften before the smile. The reply returns to these nuances at 8, 12 and 16 s. In conversation the leading label must match the confirmed decision to trigger these motions. Internal `[disappointed]`, `[proud]`, `[tender]` directions control the face without entering spoken text. Expressive Fish receives `[empathetic]`, `[happy]` or no tag respectively. Qwen uses the existing `sad`, `happy` and `attentive` styles.

**Surprise, excitement and admiration.** In `study=nuances`, positive surprise starts with widened eyes and a slight withdrawal (12.54 s) before the smile. In `study=delivery`, excitement instead brings an earlier smile and a forward lean (2.94 s). Only a trusted reading’s dominant label distinguishes these two movements. For admiration, the eyes and one brow lead the cheeks and a gentle lean, both while listening and in the “Je suis impressionnée” reply (14.64 s). The simulated reply remains silent.

**Two-stage reactions.** In `study=nuances`, the eyes widen before the slight withdrawal (3.76 s), then the mouth closes. For annoyance (16.88 s), the eyes briefly look away and return before the lips relax. In `study=delivery`, the cheeks lift as eye contact returns (5.20 s) without widening the grateful smile. When the avatar gives thanks in return, this detail follows playback time without affecting articulation.

**Mixed feelings.** In `study=mixed`, compare the averted gaze during a laugh (3 s), a smile that waits for the eyes to reopen after a scare (5 s), and a softer look of doubt following a caring remark (8.44 s). The Player retains at most one listening cue, without text, for less than 3.2 s. Only a compatible tentative reading can bridge the gap; a correction, another topic or turn end breaks the link. The simulated reply starts at 10.4 s. In speech, only sufficiently strong neighbouring accents in the same clip, at most 450 ms apart, can colour each other this way. Movement follows the audio clock and never drives the jaw.

**Gaze and turn-taking.** In `study=nuances` the eyes dip at 1.36 s, then return before the neck leans in at 1.78 s. In `study=delivery`, compare the averted gaze at 0.80 s with lingering lip tension at 1.34 s. At 19.60 s, the speaker invites a reply. This last motion follows the aligned question ending or the validated audio duration of an isolated question, never an estimate from character counts.

**Three rhythms for one reaction.** In **Preview → Listening · Three takes** (`study=variations`), the same three decisions recur at 0.40, 7.00 and 13.60 s. Compare the eyelids during relief, the return of eye contact after embarrassment and the amused smile. The Player remembers which rhythms it has used for each expression across microphone turns. Corrections do not consume a variation. Seeking backwards reproduces the same choices in the simulation, without calling Horizon.

**Waiting for news.** In **Preview → Listening · Waiting for news** (`study=continuity`), compare 4.56 s (unfinished clause), 5.96 s (relief with lingering worry), 6.60 s (relaxed brows) and 15.60 s (bad news). During listening, sufficiently strong concern, fear or compassion leaves a fading brow trace for up to six seconds. It can bridge an unfinished sentence and accompany the onset of relief. A correction or topic change clears this memory. It contains no text and never triggers a smile.

**Listening posture.** When Horizon detects an unfinished sentence after that concern, the eyes glance away (2.80 s) before the head follows (3.20 s). The neck inclines; a slight vertical shift suggests a breath. Tentative good news does not release the pose. Compare the lean back at 6.24 s after confirmed relief with the lowered gaze at 15.60 s when the concern is confirmed. Repeated partials do not replay the movement. Set **Gestures** to zero to disable it.

**Blending.** Compatible overlapping decisions can retain one fading secondary expression on selected muscles, shown as `primary + secondary` in diagnostics. Try 12.6 and 17.8 seconds in the demo. This is not a second model prediction. No secondary gesture or jaw drive is added, and spoken blends follow the playback clock.

Open `/player?talk=1&demo=1` for the seeded, microphone-free simulation (explicit `id`, current selection, then first available avatar). **Freeze**, scrub and toggle **Historical**, or preview a face or gesture. The demo **Intensity** slider works during the story, even when frozen. Compare 0%, 100% and 175% at 8.6 s and 12.5 s. This does not change the live Player settings. Toggle **Debug** in the demo or **Diagnostics** in Settings to overlay the latest decision, gesture and rendered brow/smile weights on the scene. The panel remains visible with Settings closed and does not store transcripts. The live Player at `/player?talk=1` does not use this script. In **Settings**, choose **Discreet**, **Natural** (default) or **Expressive** (175% listening, 155% speaking, 150% gesture frequency), then tune listening, speaking, gesture frequency and hands-free silence (1.3 or 2.1 s). **Reset reactions** restores the defaults per avatar on the server. Turn off **Adaptive reactions** before the next turn for legacy motion or set `GNM_REACTIONS=off` server-wide. For Safari use a secured HTTPS origin with WebSocket support and tap Listen if autoplay is blocked. Hands-free capture remains half-duplex.

### Complex studies (simulation only)

Under **Settings → Motion → Simulate reactions**, select a **Complex** study or open `/player?talk=1&demo=1&study=relief` (also `tease`, `shy`). Try **Freeze** at 2.40 s: the mouth starts smiling under worried brows. **Half speed** slows playback. **Base only** removes the score at the same instant. **Load score** reads local JSON without saving to the avatar. The optional command above takes successive French clauses, runs both local Horizon models and asks one Qwen model on local PolyStrata (`127.0.0.1:8081`) to direct a proposed reaction. No live chat, microphone or speech synthesis. Invalid output fails rather than falling back to a canned study.

**After the words.** In `/player?talk=1&demo=1&study=afterglow`, the selected avatar reacts to laughter, worry and relief. Listening ends at 6.00, 14.40 and 22.80 s. An identical confirmation arrives 360 ms later without restarting the smile. At 7.12 s the lips have relaxed but the cheeks are still raised. At 15.12 s the brows still show concern. Corrections and changes in meaning still take effect. This simulation replays Horizon decisions without microphone access.

**Contrasting reactions.** `study=contrasts` replays two Horizon examples through the listening engine: watch laughter held back at 1.86 s, then the gaze shift from 5.38 to 5.74 s during confusion. Both motions are also available in adaptive listening on confirmed readings. The three **Complex** studies `nervous`, `mask` and `distrust` are choreographed, not inferred from speech. `leftCorner`, `rightCorner`, `leftBrow` and `rightBrow` isolate a single lip corner or brow on the avatar’s anatomical side.

In `study=pause` (**A pause, then a point**), look for the smile with closed eyes at 1.10 s, a partial reopening at 3.80 s and sustained eye contact after the smile at 5.20 s. This is a hand-timed visual study without speech articulation or model calls.

**Replay motion from a video.** From the project root, with FFmpeg and cached GNM V4 HEAD EDGE_XXS weights, choose a fixed square `X Y SIZE` in pixels that keeps one face centered throughout the take (30 seconds maximum). Example for an 840 px square video:

```sh
GNM_CACHE_DIR="$PWD/models" JAX_PLATFORMS=cpu .venv/bin/python -m scripts.expression_capture portrait.mp4 --crop 0 0 840 > mouvement.json
```

Open `mouvement.json` with **Load score** (`gnm-motion-1`, 25 fps, up to 256 KiB). Uncheck **Articulation** to remove speech-related jaw and lip movements while retaining smiles and expressions. Gaze and lip opening are estimated from images, not sound. Recorded poses replace automatic blinks and head rotations. The loop adds a 300 ms crossfade. The file contains neither images nor audio; keep motion data private. This simulation does not change conversational reactions.

For a blind comparison of alternative endings, add `--timing 2320,2160,2480,2400` before four clauses (1–5 durations in milliseconds, at least 1,000 each, at most 14,000 total). Keep the opening lines and timings unchanged. Horizon constrains the available expressions. Qwen selects and orders cues one clause at a time with only the preceding clause for context. The script staggers onsets and releases by region. This is precomputed simulation time, not measured inference latency. One local format retry is allowed. With `--timing`, Horizon labels can distinguish fear, disgust, embarrassment and irritation even when the broad tone is negative. The nose can move independently of the upper lip; a blink or gaze shift can accompany a head tilt. Surprise fades quickly. Uncertain decisions do not enable smiles or intense reactions. See the `bruit.json` example above.

Score JSON: array of up to 32 tracks, each `[start_ms, name, region, strength, attack_ms, hold_ms, release_ms]`. Use catalogue entries and a matching `brows`, `eyes`, `nose`, `cheeks`, `mouth`, `leftCorner`, `rightCorner`, `leftBrow`, `rightBrow`, `face` or `gesture` region. Integer times, attack and release ≥60 ms, strength in (0, 1], end ≤15 s, file ≤16 KiB. See `frontend/src/expressionStudies.ts` for examples.

Horizon is the default CPU engine. The portable installer runs `./gnm prepare` automatically to fetch missing Horizon files, verify them and warm both models. To repair a portable install, run `./gnm stop && ./gnm prepare && ./gnm start` from the installation directory. With `HF_HUB_OFFLINE=1`, Horizon preparation requires local files.

For manual setup, from the application root run `.venv/bin/python scripts/prepare_horizon.py` using the local Hugging Face cache, or explicitly add `--download` while online to fetch missing pinned files. The revisions and seven hashes are in `backend/horizon.json`. Set `GNM_HORIZON_DIR` consistently for preparation and serving, or use `models/horizon`. Restart the service. In portable mode run `./gnm stop` then `./gnm start` in the parent directory. No model downloads, telemetry or extra agent calls during inference. The configured transcription and TTS paths are unchanged. Missing Emotions leaves polarity available; a failed Sentiment pass leaves an attentive face. A positive first guess waits for confirmation from fresh audio. Diagnostics shows the decision reason, simultaneous nuance (`&`), active labels and queue, pair and optional context times in ms. Hidden captions do not disable listening. Ellipsis, irony and ASR errors can still lead to abstentions or misclassification.

For **optional MiniLM** (`GNM_REACTIONS=minilm`), run `bash scripts/reaction-model.sh` in the application checkout after installing Studio and Whisper dependencies, then restart Studio. This verifies AVX2, pinned model hashes and CPU inference without altering your Python environment. Override `PYTHON` or `GNM_REACTION_DIR` if needed. No model is downloaded at runtime. Missing weights or deadlines use local rules, not cloud inference. Local acoustics do not imply emotion; semantic changes require usable partial transcripts. Similarity is not probability. Aligned accents follow actual clip playback, never character-count estimates. Rig limitations exclude true shoulder motion, swallowing, biting or wetting the lips. The demo script does not dictate live replies.

## Réglages serveur · Server settings

Backend Studio lancé directement : `GNM_PREVIEW_FIRST_MS=700` (600–1500), `GNM_PREVIEW_STEP_MS=500` (400–1500) et `GNM_PREVIEW_RMS=32` (8–2048, unités PCM16). Hors bornes, retour aux valeurs par défaut. Ces minimums s'appliquent aux octets reçus ; le pas limite aussi la fréquence selon le temps réel. Le pas est allongé jusqu'à 1,6 s sous charge ou si les hypothèses stagnent. Le lanceur portable filtre l'environnement ; il conserve ces valeurs par défaut. `GNM_REACTIONS=horizon` par défaut (`local` est un alias), `minilm` pour l’ancien moteur local, `off` pour désactiver.

Si le service de transcription final est externe, on peut accélérer uniquement les aperçus adaptatifs avec `GNM_PREVIEW_WHISPER_MODEL=/chemin/local/vers/whisper-base` (répertoire CTranslate2, dépendances `deploy/whisper.lock`). Laisser `GNM_WHISPER_MODEL` absent pour conserver la transcription définitive et le mode classique sur `/api/stt`. Si les deux variables sont définies, le modèle général reste prioritaire.

| Variable | Défaut / default | Plage / range |
|---|---:|---|
| `GNM_HORIZON_CONFIDENCE` | 0.55 | 0.34–0.95 |
| `GNM_HORIZON_CONTEXT` | 0.70 | 0.50–1 (1 = sans relecture / no reread) |
| `GNM_HORIZON_TIMEOUT_MS` | 180 | 60–450 |

Portable : `config.json` → `reactions` = `horizon` (alias `local`), `minilm` ou / or `off`. Export `GNM_HORIZON_*` before starting Studio. These are engineering defaults, not accuracy guarantees. The default engine prewarms one CPU session per model with one intra-op and one inter-op thread; its bounded workers are separate from Whisper. The classifier only sees provisional text for the current turn.

## QA · isolated loopback

Use a disposable checkout with a built frontend, Playwright Chromium and test dependencies. Do not pass production credentials. The ordinary evaluation and HTTP tests are offline. The audio benchmark explicitly needs local Qwen on port 15003, local faster-whisper weights and Studio speech alignment assets. The fixture script saves only its synthetic test files. Never use private recordings as repository fixtures.

```sh
unset GNM_TOKEN GNM_TTS_URL GNM_LLM_URL GNM_HERMES_PYTHON
export PYTHONPATH=.:tests GNM_REACTIONS=horizon GNM_ENABLE_ANI=1 HF_HUB_OFFLINE=1
export QA_OUT="$PWD/evidence/reactions" QA_SPEECH_MODELS="$PWD/models/speech"
python -m pytest tests
(cd frontend && npm test && npm run build)
python scripts/evaluate_horizon.py  # optional --references DIR containing test_gnm.py and test_ecoute_gnm.py
# Optional MiniLM comparison after preparing its assets: python scripts/evaluate_reactions.py
python tests/reactions_browser.py
QA_REAL_ENCODER=1 python tests/reactions_browser.py
python tests/reaction_demo_browser.py
python tests/horizon_browser.py
python tests/reaction_fixture.py
python tests/reaction_clips_browser.py
export QA_STORY="$QA_OUT/story.wav" GNM_WHISPER_LANGUAGE=fr
# Set GNM_WHISPER_MODEL to an existing local CTranslate2 directory first.
python tests/horizon_fixture.py
QA_CAT_WAV=1 python tests/horizon_browser.py
for trial in a b; do
  GNM_REACTIONS=off QA_MODES=000 QA_REPORT=old-$trial.json python tests/reaction_benchmark.py
  QA_MODES=111 QA_REPORT=rx-$trial.json python tests/reaction_benchmark.py
done
python scripts/reaction_stats.py "$QA_OUT"/{old,rx}-{a,b}.json
```

Cold = first trial of a fresh backend process, not a cold host or a Qwen restart. Warm = subsequent trials. The benchmark injects a synthetic recording into the real Web Audio capture path, with a scripted agent response. Attention uses the first 20 ms RMS voice frame and a rendered lid/contact threshold. Semantic latency measures receipt of the corresponding partial to a rendered brow or lip increase > 0.035 during the utterance. Word timing uses CTC alignment of the recording and the receiving worklet's clock. A predicted word may appear before the acoustic endpoint. First audio = browser `playing` after sending end-of-turn, not a physical loudspeaker measurement. CPU is backend/test process time divided by wall time (100% per core), RSS is its high-water mark, excluding the external TTS and browser. Frame timing comes from the post-render canvas probe. QA reports are not production logging.

`capture` = scheduled audio onset to first voiced worklet block. `useful` = first partial with at least three words (not an ASR correctness score). `first_movement` = first semantic change of brow or lip since voice onset. Transport = browser WebSocket start/ack RTT, not a one-way delay. A decision confirmed on fresh audio may take an additional Whisper step; `visible` is measured from the matching caption, or the preceding one for a silent confirmation. Text evaluation counts abstentions separately from neutral decisions and reports changes relative to the raw last-clause polarity.
