# Réactions du Player · Adaptive reactions

## Français

**Mélange de nuances.** Si deux décisions compatibles se suivent pendant le maintien d'une pose, le Player conserve une nuance de la précédente sur certains muscles, puis la relâche. Le diagnostic indique `dominante + secondaire`. Par exemple, à 12,6 s de la simulation, le sourire garde un peu du soulagement précédent ; à 17,8 s la question en conserve la douceur. Le mélange n'ajoute ni geste ni mouvement de mâchoire. Ce n'est pas une deuxième prédiction du modèle. La durée suit l'horloge de lecture pendant une réplique.

Dans le Player, ouvrez **Conversation → Settings**. Le mode **Natural** est actif par défaut. **Discreet** et **Expressive** règlent ensemble les gains ; **Listening**, **Speaking** et **Gestures** sont ensuite indépendants. **End silence** : 1,3 s ou 2,1 s en mains libres. La dictée manuelle attend toujours Send. **Reset reactions** rétablit les valeurs naturelles. Réglages locaux au navigateur, par avatar. **Diagnostics** (ou **Debug** dans la simulation) superpose les données à la scène, même après fermeture du panneau. L'affichage distingue décision et intensité demandées, phase, tour/révision, geste, moteur, délai côté serveur et rejets, avec les poids de sourcil et de sourire gauches après composition. Pas de texte ou d'audio enregistré ; activation temporaire. Un délai de décision n'est pas le temps de rendu.

- `/player?talk=1&demo=1` : simulation isolée, sans microphone, modèle ou connexion de dialogue. Hazel est sélectionnée si elle est installée (`.venv/bin/python deploy/sample.py --add`, optionnel). **Freeze**, curseur de temps et **Historical** pour comparer la même graine. Choisir une pose ou un geste dans **Preview**. Le curseur **Intensity** agit aussi sur le récit, même en pause : comparer 0 % (sans modulation), 100 % (naturel) et 130 % (plus marqué) à 8,6 s puis à 12,5 s. Il ne modifie pas les préférences du Player. Les hypothèses et le temps de parole de cette démonstration sont fictifs et ne sont pas importés par la conversation.
- `/player?talk=1` : autoriser le micro, choisir **Hands-free** ou **Microphone**. Sur iPhone, utiliser Safari en HTTPS avec WebSocket et authentification, garder la page visible et toucher **Listen** si la lecture est bloquée. Un vieux cache peut nécessiter `/index.html?player=1&talk=1`. Les premières réactions proviennent du signal local ; une expression liée au contenu exige que Whisper ait transmis assez de mots. Le microphone est coupé pendant la réponse mains libres. Pas de dialogue simultané.
- Pour revenir au comportement initial, décocher **Adaptive reactions** avant le prochain tour, ou démarrer le backend avec `GNM_REACTIONS=off` pour tous les clients. `GNM_PREVIEW_PROFILE=classic` conserve uniquement le rythme d'aperçu historique. Pas de modification du GLB, des 11 presets ou du protocole public.

### Préparer MiniLM une fois

Depuis la racine du code (`app/` en installation portable), avec les dépendances de Studio et Whisper installées :

```sh
bash scripts/reaction-model.sh
```

Le script vérifie Linux x86-64 AVX2, la révision Hugging Face et les SHA-256 du graphe `onnx/model_quint8_avx2.onnx` et du `tokenizer.json` de `sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2`, puis encode une phrase sur CPU. Il ne modifie pas le venv. `PYTHON` remplace `.venv/bin/python` ; `GNM_REACTION_DIR` remplace `models/reactions`. Les versions figurent dans `scripts/python.lock` (onnxruntime) et `deploy/whisper.lock` (tokenizers). Si seul tokenizers manque, installer la version verrouillée dans l'environnement applicatif choisi ou une cible séparée sur son PYTHONPATH. Redémarrer Studio après préparation ; en installation portable, `./gnm stop` puis `./gnm start` depuis le dossier parent. Aucun téléchargement à l'exécution, même hors ligne. `Local rules · fallback` signifie règles prudentes, pas une inférence réussie. Ni l'absence de poids, ni une erreur ne sélectionnent un service distant.

### Interprétation et limites

Fenêtre glissante de 10 s, minimum 700 ms puis 500 ms (arrondi aux blocs de 200 ms), ralentie si le décodeur sature. Le profil rapide local évite FFmpeg pour les aperçus ; le fichier final conserve sa filière et passe avant les travaux en attente. Un décodage natif déjà commencé peut encore le retarder. `audio_end` est le cumul des octets PCM effectivement envoyés divisé par 32 000, pas une date ni un alignement lexical. Une perte de bloc rend suspecte la fenêtre correspondante. Aucun texte provisoire ne passe à l'agent, au Web ou au TTS. La classification par proximité n'est pas une probabilité ; la marge et les règles visent l'abstention en cas de doute. Les mots mal reconnus, la polysémie, les citations indirectes et l'ironie restent difficiles. La réponse dépend de l'agent et n'est pas imposée par la démonstration.

Chaque plan est lié au tour, segment et `utterance_id`. Le plan disponible au départ du TTS fixe la prosodie. La lecture effective pilote le visage ; la synchronisation reste sur `currentTime`. Si les mots ne correspondent pas, on garde la pose générale et les accents de Phrasing. Les canaux de tête, du menton et la respiration suggèrent un redressement ou une expiration. Pas de véritable déplacement du torse, déglutition, mordillement ou humidification des lèvres, ni haussement d'épaules sans géométrie adaptée. Pas de caméra animée pour les imiter.

## English

**Blending.** Compatible overlapping decisions can retain one fading secondary expression on selected muscles, shown as `primary + secondary` in diagnostics. Try 12.6 and 17.8 seconds in the demo. This is not a second model prediction. No secondary gesture or jaw drive is added, and spoken blends follow the playback clock.

Open `/player?talk=1&demo=1` for the seeded, microphone-free simulation (Hazel when installed). **Freeze**, scrub and toggle **Historical**, or preview a face or gesture. The demo **Intensity** slider works during the story, even when frozen. Compare 0%, 100% and 130% at 8.6 s and 12.5 s. This does not change the live Player settings. Toggle **Debug** in the demo or **Diagnostics** in Settings to overlay the latest decision, gesture and rendered brow/smile weights on the scene. The panel remains visible with Settings closed and does not store transcripts. The live Player at `/player?talk=1` does not use this script. In **Settings**, choose **Discreet**, **Natural** (default) or **Expressive**, then tune listening, speaking, gesture frequency and hands-free silence (1.3 or 2.1 s). **Reset reactions** restores the defaults per avatar in this browser. Turn off **Adaptive reactions** before the next turn for legacy motion or set `GNM_REACTIONS=off` server-wide. For Safari use a secured HTTPS origin with WebSocket support and tap Listen if autoplay is blocked. Hands-free capture remains half-duplex.

Run `bash scripts/reaction-model.sh` in the application checkout after installing Studio and Whisper dependencies, then restart Studio. This verifies AVX2, pinned model hashes and CPU inference without altering your Python environment. Override `PYTHON` or `GNM_REACTION_DIR` if needed. No model is downloaded at runtime. Missing weights or deadlines use local rules, not cloud inference. Local acoustics do not imply emotion; semantic changes require usable partial transcripts. Similarity is not probability. Aligned accents follow actual clip playback, never character-count estimates. Rig limitations exclude true shoulder motion, swallowing, biting or wetting the lips. The demo script does not dictate live replies.

## Réglages serveur · Server settings

Backend Studio lancé directement : `GNM_PREVIEW_FIRST_MS=700` (600–1500), `GNM_PREVIEW_STEP_MS=500` (400–1500) et `GNM_PREVIEW_RMS=32` (8–2048, unités PCM16). Hors bornes, retour aux valeurs par défaut. Ces minimums s'appliquent aux octets reçus ; le pas limite aussi la fréquence selon le temps réel. Le pas est allongé jusqu'à 1,6 s sous charge ou si les hypothèses stagnent. Le lanceur portable filtre l'environnement ; il conserve ces valeurs par défaut. `GNM_REACTIONS=local` par défaut, `off` pour désactiver.

Si le service de transcription final est externe, on peut accélérer uniquement les aperçus adaptatifs avec `GNM_PREVIEW_WHISPER_MODEL=/chemin/local/vers/whisper-base` (répertoire CTranslate2, dépendances `deploy/whisper.lock`). Laisser `GNM_WHISPER_MODEL` absent pour conserver la transcription définitive et le mode classique sur `/api/stt`. Si les deux variables sont définies, le modèle général reste prioritaire.

### Jev · uniquement sur demande / explicit opt-in

**Confidentialité et coût.** `typesafe` autorise des appels potentiellement payants vers TypeSafe, y compris **avant la fin de votre phrase**. Une requête POST vers `https://api.typesafe.ai/v1/systemone` contient des questions de classification, le modèle, le rôle, la langue, le fragment courant et un contexte court (au plus 150 caractères). Cela concerne aussi le texte tapé et les passages à prononcer, jamais le signal audio, l'historique complet ni les prompts de l'agent. Le filtrage de liens et de formats courants d'identifiants n'est **pas** une anonymisation : gardez `local` pour toute conversation confidentielle. Une clé seule n'active pas Jev.

* Installation portable existante : dans le `config.json` **privé** à côté de `gnm`, modifier seulement `reactions` en `typesafe`, `jev_model` en `jev-1.16.0` et `typesafe_key` avec votre clé. `chmod 600 config.json`, puis `./gnm stop` et `./gnm start`. Pour annuler, remettre `reactions` à `local` ou `off`, vider `typesafe_key`, redémarrer. Les anciennes installations sans ces champs restent locales.
* Lancement direct : définir `GNM_REACTIONS=typesafe`, `GNM_JEV_MODEL=jev-1.16.0` et `TYPESAFE_API_KEY` **uniquement dans l'environnement privé du backend Studio**. Ne pas les exporter dans un profil de shell, un fichier Vite ou un dépôt.
* Délai HTTP maximal 350 ms, aucun nouvel essai automatique, 30 requêtes au plus par minute glissante et par instance partagée. Suspension de 5 s sur quota ou 10 s après trois échecs consécutifs. Repli sur règles locales. Le score de force est divisé par deux, séparément de la confiance et de l'incertitude. Contrat : [OpenAPI TypeSafe](https://api.typesafe.ai/openapi.json).
* Comparaison facultative : `PYTHONPATH=. python scripts/evaluate_reactions.py --typesafe` dans un environnement isolé avec la clé. Cette option envoie le lot synthétique au fournisseur et peut être facturée. Sans ce drapeau l'évaluation reste locale. Contrôler `engines` pour repérer les replis.

**English.** Leave `reactions` at `local` for private use. To opt in to potentially billable processing of partial transcripts, typed messages and spoken response text with short context (not audio), set `reactions` to `typesafe`, `jev_model` to `jev-1.16.0` and `typesafe_key` in private portable `config.json` (mode 0600), then restart with `./gnm stop` and `./gnm start`. For direct startup use the three Studio-only variables above. No automatic cloud fallback; a key alone does not enable sending. The external evaluation also requires explicit `--typesafe`. Text filtering is not anonymization. To undo, remove the key and restart in `local` or `off` mode.

## QA · isolated loopback

Use a disposable checkout with a built frontend, Playwright Chromium and test dependencies. Do not pass production credentials. The ordinary evaluation and HTTP tests are offline. The audio benchmark explicitly needs local Qwen on port 15003, local faster-whisper weights and Studio speech alignment assets. The fixture script saves only its synthetic test files. Never use private recordings as repository fixtures.

```sh
unset GNM_TOKEN GNM_TTS_URL GNM_LLM_URL GNM_HERMES_PYTHON TYPESAFE_API_KEY
export PYTHONPATH=.:tests GNM_REACTIONS=local GNM_ENABLE_ANI=1 HF_HUB_OFFLINE=1
export QA_OUT="$PWD/evidence/reactions" QA_SPEECH_MODELS="$PWD/models/speech"
python -m pytest tests
(cd frontend && npm test && npm run build)
python scripts/evaluate_reactions.py
python tests/reactions_browser.py
QA_REAL_ENCODER=1 python tests/reactions_browser.py
python tests/reaction_demo_browser.py
python tests/reaction_fixture.py
python tests/reaction_clips_browser.py
export QA_STORY="$QA_OUT/story.wav" GNM_WHISPER_LANGUAGE=fr
# Set GNM_WHISPER_MODEL to an existing local CTranslate2 directory first.
for trial in a b; do
  GNM_REACTIONS=off QA_MODES=000 QA_REPORT=old-$trial.json python tests/reaction_benchmark.py
  QA_MODES=111 QA_REPORT=rx-$trial.json python tests/reaction_benchmark.py
done
python scripts/reaction_stats.py "$QA_OUT"/{old,rx}-{a,b}.json
```

Cold = first trial of a fresh backend process, not a cold host or a Qwen restart. Warm = subsequent trials. The benchmark injects a synthetic recording into the real Web Audio capture path, with a scripted agent response. Attention uses the first 20 ms RMS voice frame and a rendered lid/contact threshold. Semantic latency measures receipt of the corresponding partial to a rendered brow or lip increase > 0.035 during the utterance. Word timing uses CTC alignment of the recording and the receiving worklet's clock. A predicted word may appear before the acoustic endpoint. First audio = browser `playing` after sending end-of-turn, not a physical loudspeaker measurement. CPU is backend/test process time divided by wall time (100% per core), RSS is its high-water mark, excluding the external TTS and browser. Frame timing comes from the post-render canvas probe. QA reports are not production logging.
