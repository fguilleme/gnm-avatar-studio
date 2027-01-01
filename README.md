# GNM Avatar Studio

**Français** · [English](README.en.md)

**Player — [écoute expressive et démonstration avec l’avatar sélectionné](docs/reactions.md)** : `/player?talk=1&demo=1` pour la simulation sans micro ; `/player?talk=1` pour parler. Horizon local par défaut (préparé automatiquement par l’installateur), MiniLM en option.

Création d’avatars 3D à partir d’un portrait, édition de la coiffure et du maquillage, export GLB et Player conversationnel avec synchronisation labiale. Application indépendante, non affiliée à Google.

<p align="center">
  <img src="docs/player-iphone.jpg" width="280" alt="Le Player sur iPhone affiche un avatar aux cheveux roux bouclés et indique « Your turn ».">
  <br>
  <em>Conversation mains libres sur iPhone</em>
</p>

## Démonstrations vidéo

**Nouvel An 2027.** À une minute de minuit, Robert propose de faire un vœu. Choisissez une vignette pour ouvrir la conversation complète avec le son et les sous-titres du Player (MP4).

<table align="center">
  <tr>
    <td align="center"><a href="docs/videos/Michele-2027-FR.mp4?raw=true"><img src="docs/videos/Michele-2027-FR.jpg" width="210" alt="Voir la vidéo en français, 42 secondes"><br><strong>Français</strong> · Michèle</a></td>
    <td align="center"><a href="docs/videos/Aurelie-2027-RU.mp4?raw=true"><img src="docs/videos/Aurelie-2027-RU.jpg" width="210" alt="Voir la vidéo en russe, 49 secondes"><br><strong>Russe</strong> · Aurélie</a></td>
  </tr>
  <tr>
    <td align="center"><a href="docs/videos/Michele-2027-EN.mp4?raw=true"><img src="docs/videos/Michele-2027-EN.jpg" width="210" alt="Voir la vidéo en anglais, 59 secondes"><br><strong>Anglais</strong> · Michèle</a></td>
    <td align="center"><a href="docs/videos/Mei-Li-2027-ZH.mp4?raw=true"><img src="docs/videos/Mei-Li-2027-ZH.jpg" width="210" alt="Voir la vidéo en chinois mandarin, 50 secondes"><br><strong>Mandarin</strong> · Mei Li</a></td>
  </tr>
</table>

Chaque capture montre cinq échanges en continu dans Chromium, en mode **Hands-free** à faible latence. Les répliques de Robert, préparées à l’avance, passent par un micro virtuel. PolyStrata génère les réponses de l’avatar en direct. Les deux voix viennent de Fish Audio : Robert et Léa. Les temps de réponse sont conservés.

La version en chinois mandarin utilise une configuration expérimentale, non incluse dans l’installation standard.

<details>
<summary>Deux autres conversations enregistrées sur iPhone</summary>

<details>
<summary>▶ Français · L’avatar raconte une histoire · 0:51</summary>

https://github.com/user-attachments/assets/8b72425e-ec3d-4ccf-80f4-21bcaa36d61b

</details>

<details>
<summary>▶ Anglais · Conversation en direct · 0:49</summary>

https://github.com/user-attachments/assets/02d2cfcd-5dec-40bf-9e12-8b9aff50fa74

</details>

</details>

## Installation en une commande

```sh
curl -fsSL https://raw.githubusercontent.com/fguilleme/gnm-avatar-studio/main/install.sh | sh
```

### Docker

Sur un nouvel hôte Linux x86-64, le script utilise **Docker par défaut**. Prérequis : Bash, Git et un Docker Engine local accessible à votre utilisateur. Si Docker est inaccessible, le script s’arrête sans installer de paquets sur l’hôte. Sur RunPod, dans un conteneur ou pour reprendre une installation native, il utilise le mode natif. Pour forcer le mode, ajoutez `--docker` ou `--native` avant `--custom` ou le préréglage Whisper. Pour changer de mode, choisissez un nouveau `GNM_HOME` : aucune migration implicite.

```sh
# Depuis un dépôt Git local, sans recloner la branche publique (GNU tar requis)
GNM_SOURCE="$PWD" sh install.sh --docker
cd ~/gnm-avatar-studio
./gnm status
./gnm token
```

Ouvrez `http://127.0.0.1:17821/`. L’image ne contient que les dépendances système. Le conteneur monte le dossier privé sous `/gnm` et utilise l’UID/GID de l’installateur. Configuration, jeton, modèles, avatars et conversations survivent à `./gnm stop` puis `./gnm start`. Le réseau est celui de l’hôte Linux pour joindre les API locales. Gardez les ports libres et `GNM_PROXY=0` sauf derrière un proxy HTTPS protégé : `GNM_PROXY=1` écoute sur toutes les interfaces. Aucun socket Docker n’est monté. Les administrateurs Docker ont accès aux données et aux variables du conteneur de préparation.

`GNM_DOCKER_GPU=auto` par défaut. Pour imposer un profil à la première installation : `cpu` sans GPU, `vulkan` pour les périphériques de rendu AMD/Intel, `rocm` pour AMD avec `/dev/kfd`, `cuda` pour NVIDIA avec NVIDIA Container Toolkit. Le profil est mémorisé. Les chemins de modèles personnalisés sont ceux du conteneur, par exemple `/gnm/gguf/model.gguf`. `./gnm stop && ./gnm install` reconstruit l’environnement et relance Studio. Une copie `GNM_SOURCE` est un instantané sans `.git` : les commandes `git -C app pull` ci-dessous concernent uniquement les installations clonées.

### Options

Pour la reconnaissance vocale sur GPU, voir [Whisper Large V3 sur GPU](#whisper-large-v3-sur-gpu) avant de lancer l’installation.

**Mode automatique** (`--auto`, facultatif) : pour une nouvelle installation locale, Studio sélectionne **PolyStrata · Qwen4 35B A3B · UD-Q4_K_XL** en conversation directe si `nvidia-smi` ou `rocminfo` détecte au moins 15 Gio sur un même GPU. Ce seuil de sélection ne garantit pas la mémoire libre. Sinon, ou avec `GNM_ACCEL=cpu`, Studio garde llama.cpp et Qwen3 4B. Une configuration existante n’est pas migrée.

PolyStrata utilise un contexte de 8 192 tokens en direct (`GNM_HERMES=1` : 65 536 avec agent). La réserve de VRAM pour Whisper et la synthèse vocale est un réglage indépendant : 8 192 Mio par défaut, pas un plafond strict. Pour choisir une autre quantification, un moteur ou une API, lancez le **mode personnalisé** dans un terminal interactif :

```sh
curl -fsSL https://raw.githubusercontent.com/fguilleme/gnm-avatar-studio/main/install.sh | sh -s -- --custom
```

L’assistant affiche un récapitulatif avant confirmation. Les clés sont saisies sans écho. Les choix sont indépendants :

- **LLM 1–3** : llama.cpp avec Qwen3 4B fourni, un GGUF public sur Hugging Face (révision et SHA-256 vérifiés) ou un fichier GGUF unique existant. **4–5** : OpenRouter ou API compatible Chat Completions.
- **6 PolyStrata, 7 vLLM, 8 SGLang** : `local` installe et supervise le moteur sur `127.0.0.1:18081` par défaut, sans installer llama.cpp. PolyStrata propose Qwen4 35B A3B sur CUDA ou HIP (quatre quantifications, prévoir 25–37 Go de téléchargement hors dépendances). vLLM et SGLang ont chacun leur environnement Python CUDA distinct de Studio et utilisent un dépôt public Safetensors épinglé, par défaut `Qwen/Qwen3-4B-Instruct-2507`. Prévoir de la mémoire GPU pour Whisper et la voix en plus du LLM.
- **Serveur existant** : choisissez `existing` dans le même menu, notamment pour vLLM ou SGLang sous ROCm. Saisissez l’URL de base avec `/v1` et l’identifiant exact du modèle chargé. Studio vérifie `/models` au démarrage sans lancer ni arrêter ce serveur. Les URL proposées utilisent les ports 8081, 8000 et 30000 respectivement ; adaptez-les au serveur. Hors boucle locale, HTTPS est obligatoire.
- **Conversation** : `direct` pour le flux texte sans agent ou `hermes` pour les modèles adaptés à un grand contexte (65 536 jetons en local, contre 8 192 en direct).
- **Whisper** : `large-cuda` ou `large-vulkan` impose Large v3 complet. `cpu` et `cuda` permettent aussi de choisir un autre modèle CTranslate2, public ou local.
- **Voix** : Qwen local, un fournisseur distant seul (sans installation de Qwen TTS) ou les deux. Seul le moteur vocal sélectionné reçoit le texte à lire. Une synthèse distante peut être facturée. Studio synchronise les lèvres localement sur le son reçu (45 s maximum par passage).

### Changer uniquement la voix

Depuis le dossier d’installation à jour, sans modifier le LLM, Whisper ni les avatars :

```sh
./gnm stop && ./gnm configure tts && ./gnm start
```

Si vous choisissez **1** ou **7** et que Qwen TTS n’est pas encore installé, remplacez `./gnm start` par `bash app/deploy/setup.sh`. En cas d’annulation, `./gnm start` relance l’ancienne configuration.

| Choix | Service | Modèle proposé | Voix |
|---|---|---|---|
| 1 | Qwen local | Modèle fourni | Choix dans le Player |
| 2 | OpenAI | `gpt-4o-mini-tts` | `coral` ou autre voix du modèle |
| 3 | ElevenLabs | `eleven_flash_v2_5` | `voice_id` |
| 4 | Mistral Voxtral | `voxtral-mini-tts-3-0` | `fr_marie_neutral`, autre voix prédéfinie ou ID personnel |
| 5 | Fish Audio | `s3-pro` (modifiable, par exemple `s2-pro`) | Noms, `Nom=ID` ou `reference_id` |
| 6 | API compatible | ID du fournisseur | ID accepté par le serveur |
| 7 | Qwen local + un fournisseur distant | Qwen + choix 2 à 6 | Réglage par avatar dans le Player |

Pour proposer Qwen et Fish Audio, choisissez **7 puis 5** dans `--custom` ou `./gnm configure tts`. Le choix **5** active uniquement Fish. En mode double, Qwen est le moteur par défaut du Player et du Lip Sync Lab. Dans le Player, choisissez le moteur et la voix de chaque avatar dans **Settings → TTS engine → Voice**.

Pour **3, 4 et 5**, entrez la clé du fournisseur sans préfixe. Au choix de la voix, tapez `?` pour demander la première page du catalogue avec cette clé, puis `fr` (défaut) ou `*` (toutes langues). Vous pouvez aussi saisir directement un ID autorisé. Choisissez `default` (réglages du modèle), `calm` ou `expressive` : Studio règle respectivement la stabilité chez ElevenLabs, l’expressivité chez Mistral et la température chez Fish. Le résultat varie selon la voix. La clé précédente n’est jamais reprise en cas de changement d’URL.

En mode non interactif, les URL de base natives sont `https://api.elevenlabs.io/v1`, `https://api.mistral.ai/v1` et `https://api.fish.audio/v1`. OpenAI (`https://api.openai.com/v1`), ElevenLabs et Fish Audio utilisent du PCM mono 24 kHz. Une API personnalisée doit accepter `POST /audio/speech` avec `model`, `voice`, `input`, `response_format: wav` et fournir un WAV.

**Voix Fish Audio.** Dans l’assistant ou dans `tts_voice`, indiquez un nom exact ou plusieurs noms séparés par des virgules. Exemple dans l’environnement du service :

```ini
GNM_TTS_VOICE=Selene,Clémence,Manon,Léa,Laura
```

Après redémarrage, le Player affiche ces noms dans l’ordre pour Fish. La première voix est la voix Fish par défaut. Le Lip Sync Lab affiche ces voix uniquement en mode Fish seul. Le serveur mémorise la voix du Player par moteur et par avatar. Le Lab conserve son propre choix dans le navigateur. À la première utilisation, Studio cherche le titre exact dans Fish Official, puis dans votre espace, puis dans le catalogue public. Il conserve l’ID jusqu’au redémarrage. Pour lever une ambiguïté ou choisir un libellé personnalisé, utilisez `Ma voix=b347db033a6549378b48d00acb0d06cd` (Selene). Un ID seul reste valide. Utilisez uniquement des voix que vous avez le droit d’utiliser.

**Préchargement vocal.** En conversation, Studio lance jusqu’à deux requêtes TTS distantes simultanées par processus, dès que les passages sont disponibles. Chaque passage est reçu en entier, puis synchronisé et lu dans l’ordre du texte. Il n’y a pas de nouvelle tentative automatique pour une requête distante. Interrompre la conversation annule les requêtes côté Studio, mais le fournisseur peut facturer les passages déjà envoyés. Si votre abonnement impose une seule requête à la fois (erreur 429), ajoutez `"tts_parallel": 1` dans `config.json` puis redémarrez Studio. Qwen local reste séquentiel.

### Dialogue à faible latence (facultatif)

Avec PolyStrata sans agent et une voix Qwen française ou Fish, **Player → Settings → Voice → Low latency · Hands-free** est cochée par défaut. Démarrez **Hands-free** pour ouvrir le microphone. La lecture précède la validation phonétique. Les balises Fish sont facultatives et la voix distante reste facturable. Aucune modification du moteur installé n’est nécessaire. L’anticipation de Whisper pendant le silence exige en plus le [profil Vulkan partagé](#whisper-large-v3-sur-gpu) : choisissez `large-vulkan`, pas `turbo-vulkan`.

En mode rapide, le Player attend environ une seconde de silence, ou moins si la phrase semble terminée. Pour des pauses plus longues, activez **Adaptive reactions** dans **Settings → Motion** puis choisissez **End silence → 2.1 s · Patient**. Ce réglage reste prioritaire. Pour mettre à jour une installation, reconstruisez le frontend et redémarrez le backend ensemble.

Options expérimentales du serveur, désactivées par défaut :

- Avec `large-vulkan` en français et **Interrupt by speaking** désactivé, définissez `GNM_SMART_TURN` sur le chemin absolu de `smart-turn-v3.2-cpu.onnx` (Pipecat `pipecat-ai/smart-turn-v3`, révision `f766f81d3cfdf7737ac64aad813d91bbfd56bf93`). Le modèle local aide à repérer la fin de phrase sans la décider seul. Aucun téléchargement automatique. Sans modèle valide, le mode habituel reste disponible.
- `GNM_VULKAN_SHORT_CONTEXT=1` limite la fenêtre de calcul pour les prises anticipées de 10 s maximum, sans changer de modèle. Recompilez l’adaptateur `deploy/vulkan` pour en bénéficier. Une ancienne version conserve la fenêtre standard.
- `GNM_ANTICIPATE=1` permet à PolyStrata local (`http://127.0.0.1:8081/v1`, modèle configuré, sans clé ni agent) de préparer une réponse sans recherche en ligne. Ajoutez `GNM_ANTICIPATE_QWEN=1` pour préparer aussi le premier segment avec Qwen français local (`http://127.0.0.1:15003`). Aucun son n’est envoyé avant confirmation de la transcription. Une reprise de parole annule le brouillon.

Avec le lanceur portable, ajoutez ce bloc à `config.json` (conservez les autres clés). Les options sont désactivées si le bloc est absent. Installez ou recompilez l’adaptateur via `./gnm whisper large-vulkan` après mise à jour des sources. Placez le modèle Smart Turn indiqué ci-dessus à côté de `config.json`, puis redémarrez Studio.

```json
{
  "voice_options": {
    "language_turn": true,
    "perform": true,
    "anticipate": true,
    "guarded_draft": true,
    "local_turn": true,
    "smart_turn": true,
    "vulkan_short_context": true,
    "anticipate_qwen": true
  }
}
```

Sélectionnez PolyStrata local, sans clé LLM ni agent, puis une voix Fish autorisée ou Qwen français. Les identifiants Fish se configurent séparément. Utilisez **Hands-free** avec la latence réduite et sans interruption. Le préréglage Large Vulkan reste `fr` dans la configuration ; `language_turn` passe le moteur en détection automatique. Le menu de gestes fonctionne indépendamment du microphone.

Avec `perform` et `guarded_draft`, la synthèse anticipée Qwen reste désactivée même si elle est demandée. Un brouillon reste privé jusqu’à la transcription finale, à la vérification de la langue et au feu vert explicite du routeur. Une reprise ou une correction peut l’annuler. `local_turn` active les décisions locales bornées et les validations ASR pendant les pauses ; les cas incertains gardent le traitement multilingue. Les gestes vocaux ne partent qu’après la finale. Le mode rapide peut refuser une commande transcrite comme une citation. Les clés booléennes correspondent aux variables `GNM_` suivies du nom en majuscules (`1` pour activer), sauf `GNM_SMART_TURN` qui attend un chemin.

Pour couper la parole à l’avatar, cochez **Settings → Voice → Interrupt by speaking · Hands-free**, puis démarrez **Hands-free**. Cette option est désactivée par défaut et mémorisée par avatar sur cet appareil. Le micro reste actif pendant la réponse. Le navigateur compare localement le micro à la voix diffusée et conserve le début de votre intervention. Si le haut-parleur déclenche de fausses interruptions, utilisez des écouteurs. **Stop** ferme le micro.

### Whisper Large V3 sur GPU

À la première installation, le mode automatique cherche un GPU NVIDIA (CUDA), puis un GPU AMD ou Intel (Vulkan, français). Sur ces parcours, **Whisper Large v3 complet** traite les aperçus et la transcription finale. Sans GPU compatible détecté, le mode automatique signale le passage à `small` sur CPU. `GNM_ACCEL` règle la compilation de llama.cpp et de Qwen TTS, pas Whisper.

Pour exiger le GPU dès l’installation, choisissez **une** commande :

```sh
# NVIDIA : faster-whisper, cuBLAS 12 et cuDNN 9 dans l’environnement Studio
curl -fsSL https://raw.githubusercontent.com/fguilleme/gnm-avatar-studio/main/install.sh | sh -s -- --large-cuda
# Vulkan : whisper.cpp, français, décodeur partagé entre aperçu et résultat final
curl -fsSL https://raw.githubusercontent.com/fguilleme/gnm-avatar-studio/main/install.sh | sh -s -- --large-vulkan
```

Un pilote fonctionnel et l’accès au GPU sont nécessaires. Pour Vulkan, prévoir CMake ≥ 3.24, `vulkan-tools`, `libvulkan-dev`, `glslc` et `spirv-headers` avant une mise à niveau ou avec `GNM_SKIP_APT=1`.

**Installation existante** : la configuration est conservée. Après mise à jour des sources, arrêtez Studio avec `./gnm stop`, choisissez `./gnm whisper large-cuda` ou `./gnm whisper large-vulkan`, puis `./gnm whisper check` et `./gnm start`. Le changement est enregistré après un test d’inférence. Le test sur silence ne mesure ni la précision ni la mémoire disponible en conversation.

Autres choix : `./gnm whisper cpu` ou `cuda` garde le modèle et la langue. Les anciens préréglages `turbo-cuda` et `turbo-vulkan` restent disponibles ; seul ce dernier réserve Vulkan à l’aperçu et utilise Turbo sur CPU pour le résultat final.

### Reconfiguration complète

Pour les deux API, utilisez HTTPS ou HTTP sur la boucle locale, sans clé dans l’URL ni suffixe `/chat/completions` ou `/audio/speech`. Les clés LLM et TTS sont distinctes. Sur une installation existante, sauvegardez le volume, placez-vous dans le dossier d’installation puis lancez :

```sh
./gnm stop && git -C app pull --ff-only origin main && bash app/deploy/setup.sh --custom
```

L’assistant conserve le jeton et la bibliothèque. Après confirmation, l’ancienne configuration est sauvegardée dans `config.json.bak` (privé comme `config.json`, mode `0600`). Pour revenir en arrière, arrêtez Studio, restaurez cette copie et relancez `bash app/deploy/setup.sh` sans `--custom`. Une relance automatique ne réinitialise pas vos choix.


Sur un **serveur dédié Linux x86-64** avec `curl` et accès Internet, le script installe les paquets apt dans l’image Docker ou, en mode `--native`, sur l’hôte Ubuntu/Debian avec les droits root ou sudo. Il télécharge les sources et les poids, compile les moteurs, installe Hazel mi-long, Michèle et Mai Li dans une bibliothèque vide puis démarre Studio. Aucun systemd, compte LLM ou abonnement requis. Prévoir une trentaine de Go pour la compilation et les caches, plus 25–37 Go pour les poids PolyStrata et de préférence au moins 16 Go de RAM. L’installation peut prendre plusieurs minutes. Inspectez `install.sh` et `deploy/` avant de lancer du code distant avec privilèges.

**Sans clé**, la conversation associe le LLM sélectionné (PolyStrata en direct ou llama.cpp avec Hermes), Whisper Large v3 sur GPU compatible (sinon `small` sur CPU) et Qwen3-TTS 0.6B. Si `OPENROUTER_API_KEY` est déjà exportée, le premier démarrage utilise OpenRouter à la place du LLM local, ce qui peut engendrer des frais. Pour forcer le local, définissez `GNM_LLM_URL=local` sur le `sh` à droite du tube.

- **RunPod** : choisissez une image Ubuntu **CUDA devel** avec `nvcc` et pilotes fonctionnels pour PolyStrata et la compilation de Qwen TTS sur GPU. Ajoutez **17821 aux ports HTTP** du Pod, pas aux ports TCP publics. Le script détecte `RUNPOD_POD_ID`, installe dans `/workspace/gnm-avatar-studio` et affiche l’URL `https://<POD_ID>-17821.proxy.runpod.net/`. Utilisez un volume privé persistant. Le proxy doit transmettre WebSocket et conserver le Host. [Documentation RunPod](https://docs.runpod.io/pods/configuration/expose-ports).
- **Autre serveur** : installation dans `$HOME/gnm-avatar-studio`, écoute sur la boucle locale. Depuis le poste client : `ssh -N -L 17821:127.0.0.1:17821 utilisateur@serveur`. Ouvrez ensuite `http://127.0.0.1:17821/`. Pour un téléphone, utilisez un reverse proxy HTTPS avec WebSocket et `GNM_PROXY=1`, et bloquez les accès directs au port en clair.
- **Accès** : lancez `./gnm token` dans le dossier d’installation. Saisissez le jeton dans **Studio access token**. `/player?talk=1` ouvre la conversation ; activez **Hands-free** (mains libres) et autorisez le micro. HTTPS ou une origine locale sûre est nécessaire pour le micro.

Sur un Pod neuf, utilisez le terminal root sans `sudo` pour conserver les variables du Pod. Avec PolyStrata, la conversation directe est déjà activée. Pour imposer la compilation CUDA de Qwen TTS, remplacez `| sh` par `| GNM_ACCEL=cuda sh`. La détection du GPU pour Whisper est indépendante de `nvcc`.

**Horizon.** L’installation lance `./gnm prepare` : elle réutilise le cache, télécharge les fichiers manquants des deux modèles épinglés, vérifie les sept empreintes SHA-256 et préchauffe les modèles sur CPU. `./gnm start` ne télécharge aucun modèle Horizon. Vérifiez le moteur actif dans **Settings → Diagnostics**.

**Mémoire sur RunPod.** Gardez le dossier d’installation sur un volume privé persistant, y compris `app/avatars/.conversations/player.sqlite3`. Sauvegardez également `app/avatars/<id>/profile.json` : il contient le persona, les voix et les réglages du Player, partagés entre tous les utilisateurs du Studio. Pour migrer, ouvrez chaque avatar depuis son navigateur d’origine avant de le configurer ailleurs. Le navigateur conserve l’identifiant du fil par avatar pour une origine précise. Si le nom d’hôte du Pod change, la base seule ne suffit pas à reprendre le fil. Utilisez une adresse HTTPS stable dès la première connexion.

## Tips · Préparer un portrait studio et des vues de côté avec ChatGPT

Une bonne photo de face peut suffire. Si vous avez aussi de vraies photos de côté, privilégiez-les : une IA doit imaginer les parties du visage qu’elle ne voit pas. **ChatGPT est facultatif** et cette étape n’est pas locale. N’envoyez une photo qu’avec l’accord de la personne. Pour tout garder sur votre serveur, passez directement à l’import dans Studio.

### 1. Créer le portrait de face

Joignez une photo nette à ChatGPT et copiez cette consigne :

```text
À partir de cette photo, crée un portrait photo professionnel en studio pour une reconstruction 3D.
Conserve l’identité, l’âge, les proportions, les asymétries, le teint et la texture naturelle de la peau.
Vue de face, appareil à hauteur des yeux, tête droite, regard vers l’objectif, expression neutre, lèvres jointes sans tension.
Cadre la tête entière et le haut des épaules, avec une marge au-dessus du crâne et sous le menton.
Fond gris uni, lumière douce et uniforme, sans ombre marquée, filtre beauté ni lissage.
Dégage le front, les sourcils, les tempes et les oreilles. Une seule image, sans texte ni collage.
```

**Astuce pour un front dégagé.** Une frange ou son ombre peut rester visible dans la texture du front, même après un changement de coiffure. Si nécessaire, ajoutez cette consigne **avant** de créer les autres vues :

```text
Pour cette série uniquement, donne à la personne une coupe très courte, sans frange ni mèche sur le front.
Garde l’implantation naturelle des cheveux et la forme du crâne. Ne modifie pas les sourcils.
```

### 2. Obtenir les deux côtés

Une fois le portrait validé, utilisez **la même vue de face comme référence pour chaque côté**. Faites deux demandes séparées : la première ci-dessous, puis la même en remplaçant « gauche » par « droite ».

```text
Repars du portrait de face validé. Crée une seule vue de trois quarts, le nez orienté à environ 40° vers la gauche de l’image.
Les deux yeux restent visibles. Ne change que l’angle de la tête : même personne, même coupe, même expression,
même cadrage, même fond et même lumière. Ne retourne pas l’image en miroir.
```

Enregistrez chaque image dans un fichier distinct. Comparez le nez, les oreilles et la mâchoire à la photo d’origine. Si un côté ne ressemble plus à la personne, écartez-le plutôt que de forcer une reconstruction à trois vues.

### 3. Importer dans GNM Avatar Studio

1. Dans **Studio → Library**, choisissez **Refined · GNM** ou **High Fidelity · contour** avant de cliquer sur **Import portrait**. **Fast · GMR** accepte une seule photo.
2. Sélectionnez les fichiers ensemble, **la face en premier** : `01-face.png`, `02-gauche.png`, `03-droite.png`. Studio accepte de 1 à 4 images de la même personne (JPEG, PNG ou WebP, 12 Mo maximum par fichier). Une planche de trois portraits ne compte pas comme trois vues.
3. Vérifiez le front et les tempes avec **Front**, **¾** et **Side**. Dans **Hair → Hair Studio**, recréez la coiffure souhaitée, frange comprise. Cliquez sur **Save appearance to avatar** pour la retrouver sur vos autres appareils.

## Avatars de démonstration

[Hazel mi-long](examples/hazel/), [Michèle](examples/michele/) et [Mai Li](examples/mai-li/) sont installées dans une bibliothèque vide avec leurs portraits, données de reconstruction, textures, apparences, personas et réglages du Player. Les profils privilégient Fish ; si ce moteur est absent, le Player utilise une voix disponible. Aucune clé n’est incluse. Si Fish est configuré, la synthèse distante peut être facturée.

Après mise à jour, `python3 app/deploy/sample.py --add` ajoute les exemples manquants sans écraser les avatars existants ni restaurer ceux de la corbeille. Pour une installation sans exemples, définir `GNM_DEMO=0`.

Dans **Hair Studio**, utilisez **Estimate from photo** pour réestimer la coupe d’un avatar existant. Si les deux pointes sont visibles près des épaules et qu’une mèche traverse le front, Studio peut proposer **Soft layered bob**. Vous pouvez aussi choisir ce carré manuellement. **Fringe** propose une frange droite (**Full bangs**), rideau ou balayée à gauche ou à droite de l’image. **Fringe tuning** ajuste longueur, couverture et direction. Le GLB d’origine reste intact.

Dans **Library**, cliquez sur le crayon pour renommer un avatar (50 caractères maximum). Validez avec ✓ ou Entrée, annulez avec × ou Échap. Le nouveau nom apparaît dans Studio et le Player sur les autres appareils après rechargement. L’identifiant, l’apparence et les conversations sont conservés.

Pour retrouver la coiffure (coupe et peigne compris), les yeux, la morphologie, la peau, la bouche, le maquillage et l’éclairage sur vos autres appareils, ouvrez le navigateur contenant vos réglages puis cliquez sur **Save appearance to avatar**, dans **Export**. Cette action enregistre l’apparence sur le serveur pour tous les utilisateurs de cet avatar. Rechargez Studio ou le Player sur les autres appareils. Le bouton **Player** attend la confirmation de la sauvegarde. **Try in conversation** reste temporaire, comme les poses et les diagnostics. Si deux appareils ont modifié l’apparence, rechargez après le message de conflit et utilisez **Restore local draft** pour retrouver le dernier essai local avant de choisir de le sauvegarder ou non.

[Hazel mi-long · GLB avec coiffure et maquillage](examples/Hazel.glb)

## Choisir un autre modèle au premier lancement

### OpenRouter

Placez `OPENROUTER_API_KEY` dans les secrets du Pod, puis utilisez la commande normale. Pour choisir le modèle :

```sh
curl -fsSL https://raw.githubusercontent.com/fguilleme/gnm-avatar-studio/main/install.sh | GNM_LLM_MODEL=qwen/qwen3-30b-a3b-instruct-2507 sh
```

### Serveur existant sans assistant : PolyStrata, vLLM, SGLang ou autre API Chat Completions

Fournissez un serveur **déjà démarré**, son URL de base (sans `/chat/completions`) et l’identifiant exact du modèle chargé. Injectez `GNM_LLM_KEY` comme secret si nécessaire. Ces variables ne lancent pas d’installation du moteur. Pour une installation gérée par Studio, utilisez `--custom`.

```sh
curl -fsSL https://raw.githubusercontent.com/fguilleme/gnm-avatar-studio/main/install.sh | GNM_LLM_URL=http://127.0.0.1:8081/v1 GNM_LLM_MODEL=mon-modele sh
```

Les API non locales doivent utiliser HTTPS. Hermes attend une fenêtre d’au moins 64 000 tokens. Pour un modèle plus petit ou pour recevoir directement le flux SSE du fournisseur, définissez `GNM_HERMES=0`. Les tours avec des sources Web passent directement au modèle configuré, sans outils. Le mode Hermes exécute un agent isolé sans outils, passerelle ni mémoire partagée ; seul l’historique court du fil actif est transmis.

### Mémoire et voix du Player

Dans **Settings → Voice**, choisissez l’avatar, puis **Engine**, **Voice** et **Persona** (rôle, ton, style, 1 600 caractères maximum). Le changement s’applique au prochain message écrit ou vocal. Le persona est envoyé au modèle, jamais au moteur de recherche comme instruction. N’y mettez pas de secret. Le Player mémorise une voix par moteur. Le Lab conserve le moteur par défaut du serveur.

Ouvrez d’abord chaque avatar dans le navigateur où vous l’avez configuré. Si le serveur n’a pas encore de profil, le Player importe les anciennes préférences. Une fois le profil créé, c’est la version du serveur qui fait foi. Sur un autre appareil, ouvrez le même avatar ou rechargez le Player pour retrouver les réglages.

Le serveur enregistre automatiquement le persona, le moteur et une voix par moteur, le modèle, la recherche Web, les sous-titres, la faible latence, le mode expressif Fish, l’angle, les mouvements de tête et les réactions. Toute personne ayant accès au Studio peut lire et modifier ce profil. L’identifiant du fil de conversation, les réglages du Lab et les fonds personnels restent propres au navigateur.

Le navigateur conserve un identifiant aléatoire par avatar, pas la transcription. Le même navigateur et la même origine reprennent la conversation après reconnexion ou fermeture. Un autre navigateur ou une PWA avec stockage séparé démarre son propre fil. **New conversation** change l’identifiant pour cet avatar, sans modifier la voix ni le persona et sans effacer les archives du fournisseur. Changer de persona ne retire pas les anciens messages : démarrez un nouveau fil pour changer complètement de personnage.

Le serveur sépare les fournisseurs. Il conserve jusqu’à six échanges pour PolyStrata et le mode portable, ou la référence de session pour Ani, dans `avatars/.conversations/player.sqlite3` (`GNM_CONVERSATION_DIR` pour choisir un répertoire privé persistant). Expiration après 90 jours d’inactivité, nettoyage à l’écriture suivante. Les tours de recherche Web sont exclus. L’historique Ani/Hermes reste géré séparément. N’utilisez pas le même fil simultanément dans plusieurs onglets.

En installation portable, le choix **7** installe et démarre Qwen en plus du fournisseur distant. Pour une première installation non interactive, définissez `GNM_TTS_DEFAULT=qwen` avec `GNM_TTS_URL`, `GNM_TTS_MODEL`, `GNM_TTS_VOICE` et la clé requise côté serveur. Les installations existantes conservent leur mode tant que vous ne le modifiez pas. `GET /api/v1/speech` annonce les moteurs configurés dans `tts_engines`, sans tester la synthèse distante.

### Mémoire personnelle

Avec PolyStrata local sans agent ni clé, ouvrez **Player → Settings → Chat → Personal memory → Create personal profile** une seule fois. L’avatar peut alors retenir des faits, des préférences et des projets dans votre profil personnel, distinct de ses réglages partagés.

1. **Mémorisation automatique** : dites « Mon chat s’appelle Pixel. » Après la réponse, cliquez sur **Refresh** pour vérifier ce que l’avatar a retenu.
2. **Renforcement explicite** : dites « Retiens ça » juste après cet échange pour donner la priorité à votre phrase précédente, ou directement « Retiens bien que mon chat s’appelle Pixel. » Vous pouvez aussi utiliser **Prioritize** ou **Unpin**.
3. **Vérification** : choisissez **New conversation** avec le même avatar et demandez « Comment s’appelle mon chat ? » Le nouveau fil conserve les souvenirs de cet avatar, sans les partager avec les autres.

Pour un autre appareil, choisissez **Link another device**, puis saisissez le code dans **Pairing code → Join profile** sur le second appareil. Gardez ce code à usage unique confidentiel. Le serveur stocke jusqu’à 32 souvenirs par avatar et par profil. Modifier ou effacer un souvenir ou mettre la mémoire en pause réinitialise les fils liés à cet avatar. Un service de synthèse distant peut recevoir les souvenirs mentionnés dans une réponse. Voir [limites, confidentialité et suppression](docs/memory.md#français).

## Personnalisation et exploitation

**Citations multilingues.** Le Player peut lire un passage japonais, chinois, coréen ou russe au milieu d’une réponse, puis revenir à la langue choisie. Le modèle reçoit la consigne de privilégier l’écriture d’origine, sans transcription phonétique sauf demande explicite. Avec les sous-titres activés, la réponse complète reste visible une fois reçue, même si la synchronisation labiale refuse un extrait audio après deux essais en local ou un seul avec le TTS distant. Le Player signale alors le passage non lu et continue. Il ne peut pas retrouver les caractères d’origine si le modèle fournit uniquement une romanisation. La détection repose sur l’écriture : un passage en idéogrammes seuls est traité comme du chinois, même si le contexte est japonais. Avec le TTS local, les citations utilisent la voix sélectionnée et le moteur local `qwen-tts` ; une courte pause est possible. La lecture des kanjis utilise Fugashi et UniDic Lite. Cela ne change pas les langues proposées dans les réglages.

`config.json` et `token` sont privés (0600), hors du dépôt, dans le dossier d’installation. Les variables de configuration initialisent ce fichier **une seule fois**. Ensuite, modifiez le JSON, pas les scripts. Les clés y sont stockées en clair : protégez le volume, les sauvegardes et `services.log`. Ne partagez pas le jeton. Lors d’un changement de fournisseur, effacez l’ancienne `key` avant de définir la nouvelle URL.

| Variable initiale | Champ JSON | Fonction |
| --- | --- | --- |
| `GNM_LLM_URL` / `GNM_LLM_MODEL` / `GNM_LLM_KEY` | `url`, `model`, `key` | `local` active la sélection automatique du moteur. En local, un `GNM_LLM_MODEL` explicite est un alias pour llama.cpp, pas un modèle à télécharger. OpenRouter utilise `https://openrouter.ai/api/v1`. |
| `GNM_STRATA_VRAM_RESERVE_MIB` | `strata_vram_reserve_mib` | PolyStrata géré uniquement : entier positif ou nul en Mio (`8192` par défaut). Appliqué à l’installation du moteur, pas au simple `./gnm start`. |
| `GNM_GGUF` | `gguf` | Chemin absolu du GGUF avec `GNM_LLM_URL=local`. |
| `GNM_TTS_URL` / `GNM_TTS_MODEL` / `GNM_TTS_VOICE` / `GNM_TTS_KEY` | `tts_url`, `tts_model`, `tts_voice`, `tts_key` | URL de base du TTS distant, modèle, voix et clé facultative. Ne rien définir pour Qwen local. |
| `GNM_TTS_STYLE` | `tts_style` | `default`, `calm`, `expressive` (ElevenLabs, Mistral Voxtral, Fish Audio). |
| `GNM_TTS_DEFAULT` | `tts_default` | `auto` : Qwen seul sans URL, fournisseur distant seul avec URL. `qwen` avec URL : les deux, Qwen par défaut. |
| `GNM_REACTIONS` | `reactions` | `horizon` (préparation automatique), `off` (désactivé) ou `minilm` (préparation séparée). |
| `GNM_TTS_PARALLEL` | `tts_parallel` | Requêtes vocales distantes simultanées : `2` (défaut) ou `1`. |
| `GNM_PERSONA` | `persona` | Consigne de ton, de style ou de personnalité |
| `GNM_HERMES` | `hermes` | `1` ou `0` (booléen dans le JSON) |
| `GNM_WHISPER_MODEL` / `GNM_WHISPER_LANGUAGE` | `whisper`, `language` | Modèle et langue explicites (automatique, `fr`, `en`, `ru`). Vulkan exige `fr`. |
| `GNM_WHISPER_DEVICE` | `whisper_device` | Moteur CTranslate2 : `cpu` (int8) ou `cuda`. Pour Vulkan, utilisez le préréglage `--large-vulkan`. |
| `GNM_WHISPER_PREVIEW` | `whisper_preview` | `shared` ou `vulkan` ; avec `large-v3`, Vulkan traite aussi le résultat final. |
| `GNM_ACCEL` | `accel` | `auto`, `cuda` ou `cpu` pour llama.cpp et Qwen TTS. Sans `nvcc` ou GPU NVIDIA visible, `auto` compile ces moteurs en CPU. |
| `GNM_PORT` / `GNM_PROXY` | `port`, `proxy` | Port Studio et écoute toutes interfaces derrière terminaison TLS (cookie Secure) |
| `GNM_DEMO` | `demo` | `0` pour ne pas installer les exemples |

`GNM_HOME` : chemin absolu d’installation neuf et privé. `GNM_JOBS` : parallélisme de compilation (4 par défaut). `GNM_SKIP_APT=1` : uniquement si les prérequis listés dans `install.sh` sont déjà installés. Les ports internes `llm_port` et `tts_port` restent sur la boucle locale.

```sh
# Dans le dossier d’installation, pas dans app/
./gnm status
./gnm stop
# modifier config.json si nécessaire
bash app/deploy/setup.sh  # réinstalle les dépendances manquantes et redémarre
# Pour un simple redémarrage du Pod, utilisez uniquement ./gnm start
```

Relancer l’installeur reprend une installation interrompue sans remplacer les portraits, la configuration ou le jeton, mais ne met pas à jour le code déjà cloné. Pour mettre à jour une installation sur `main`, sauvegardez le volume, puis lancez depuis le dossier d’installation (`/workspace/gnm-avatar-studio` sur RunPod) :

```sh
./gnm stop && git -C app pull --ff-only origin main && bash app/deploy/setup.sh
```

Pour activer les deux moteurs lors de cette mise à jour, insérez `./gnm configure tts &&` avant `bash app/deploy/setup.sh`. Le script redémarre Studio. Aucun service de démarrage système n’est créé. En cas d’échec, consultez `services.log`. Si la compilation CUDA échoue, passez `accel` à `cpu` et relancez la préparation.

## Confidentialité et licences

Usage mono-utilisateur : un jeton donne accès à toute la bibliothèque. Les portraits et GLB résident dans `app/avatars/`. Les brouillons et les fonds personnels restent dans le navigateur. **Save appearance to avatar** enregistre la coiffure (coupe et peigne compris), les yeux, la morphologie, la peau, la bouche, le maquillage et l’éclairage sur le serveur. Whisper traite le microphone sur le serveur. Par défaut, Qwen TTS est local. Un TTS distant reçoit le texte à prononcer, pas le microphone ; chaque passage peut être facturé. Un LLM distant reçoit le texte, l’historique et, selon la question, des extraits de recherche. La recherche Web automatique peut envoyer des termes à des services externes, même en mode LLM local : choisissez **Settings → Chat → Web search → Off in GNM** pour l’éviter. Les téléchargements initiaux nécessitent un accès réseau.

Voir [NOTICE](NOTICE) et [LICENSE](LICENSE). Les modèles et dépendances tiers sont téléchargés séparément et restent soumis à leurs propres licences : [GNM](https://github.com/google/GNM), [Hermes](https://github.com/NousResearch/hermes-agent), [llama.cpp](https://github.com/ggml-org/llama.cpp), [Qwen3 GGUF](https://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF), [faster-whisper](https://github.com/SYSTRAN/faster-whisper), [whisper.cpp](https://github.com/ggml-org/whisper.cpp), [qwentts.cpp](https://github.com/ServeurpersoCom/qwentts.cpp) et [Qwen3 TTS GGUF](https://huggingface.co/Serveurperso/Qwen3-TTS-GGUF).