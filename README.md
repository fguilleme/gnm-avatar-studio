# GNM Avatar Studio

**Français** · [English](README.en.md)

Création d’avatars 3D à partir d’un portrait, édition de la coiffure et du maquillage, export GLB et Player conversationnel avec synchronisation labiale. Application indépendante, non affiliée à Google.

<p align="center">
  <img src="docs/player-iphone.jpg" width="280" alt="Le Player sur iPhone affiche un avatar aux cheveux roux bouclés et indique « Your turn ».">
  <br>
  <em>Conversation mains libres sur iPhone</em>
</p>

## Démonstrations vidéo

Deux conversations mains libres enregistrées sur iPhone. Ouvrez une vidéo et activez le son pour entendre la voix de l’avatar.

<details>
<summary>▶ Français · L’avatar raconte une histoire · 0:51</summary>

https://github.com/user-attachments/assets/8b72425e-ec3d-4ccf-80f4-21bcaa36d61b

</details>

<details>
<summary>▶ Anglais · Conversation en direct · 0:49</summary>

https://github.com/user-attachments/assets/02d2cfcd-5dec-40bf-9e12-8b9aff50fa74

</details>

## Installation en une commande

```sh
curl -fsSL https://raw.githubusercontent.com/fguilleme/gnm-avatar-studio/main/install.sh | sh
```

Sur un **serveur dédié Linux x86-64** avec `curl`, Ubuntu 24.04 recommandé, accès Internet et droits root ou sudo. Le script installe des paquets apt, télécharge les sources et les poids, compile les moteurs, installe Hazel dans une bibliothèque vide puis démarre Studio. Aucun Docker, systemd, compte LLM ou abonnement requis. Prévoir une trentaine de Go libres pour la compilation et les caches et de préférence au moins 16 Go de RAM. L’installation peut prendre plusieurs minutes. Inspectez `install.sh` et `deploy/` avant de lancer du code distant avec privilèges.

**Sans clé**, la conversation utilise Hermes, Qwen3 4B Instruct 2507 quantifié via llama.cpp, faster-whisper `small` et Qwen3-TTS 0.6B. Si `OPENROUTER_API_KEY` est déjà exportée, le premier démarrage utilise OpenRouter à la place du LLM local, ce qui peut engendrer des frais. Pour forcer le local, définissez `GNM_LLM_URL=local` sur le `sh` à droite du tube.

- **RunPod** : choisissez une image Ubuntu **CUDA devel** avec `nvcc` et pilotes fonctionnels pour accélérer llama.cpp et Qwen TTS. Ajoutez **17821 aux ports HTTP** du Pod, pas aux ports TCP publics. Le script détecte `RUNPOD_POD_ID`, installe dans `/workspace/gnm-avatar-studio` et affiche l’URL `https://<POD_ID>-17821.proxy.runpod.net/`. Utilisez un volume privé persistant. Le proxy doit transmettre WebSocket et conserver le Host. [Documentation RunPod](https://docs.runpod.io/pods/configuration/expose-ports).
- **Autre serveur** : installation dans `$HOME/gnm-avatar-studio`, écoute sur la boucle locale. Depuis le poste client : `ssh -N -L 17821:127.0.0.1:17821 utilisateur@serveur`. Ouvrez ensuite `http://127.0.0.1:17821/`. Pour un téléphone, utilisez un reverse proxy HTTPS avec WebSocket et `GNM_PROXY=1`, et bloquez les accès directs au port en clair.
- **Accès** : le jeton privé s’affiche en terminal interactif. Sinon, lancez `./gnm token` dans le dossier d’installation. Saisissez-le dans **Studio access token**. `/player?talk=1` ouvre la conversation ; activez **Hands-free** (mains libres) et autorisez le micro. HTTPS ou une origine locale sûre est nécessaire pour le micro.

Sur un Pod neuf, utilisez le terminal root sans `sudo` pour conserver les variables du Pod. Pour tester la conversation directe en flux continu, remplacez `| sh` par `| GNM_ACCEL=cuda GNM_HERMES=0 sh`. Cette option demande une compilation CUDA pour llama.cpp et Qwen TTS et contourne Hermes. Whisper reste sur CPU par défaut.

## Hazel · Avatar de démonstration

Sur une bibliothèque vide, Hazel est prête à parler dès la première ouverture. Sa coupe courte rousse et son maquillage restent modifiables dans **Hair Studio** et **Makeup**. Les avatars existants ne sont pas remplacés. Pour l’ajouter après une mise à jour, depuis le dossier d’installation : `python3 app/deploy/sample.py --add`. Si Hazel est dans la corbeille, restaurez-la depuis Studio.

[Avatar éditable et portrait](examples/hazel/) · [GLB avec coiffure et maquillage](examples/Hazel.glb)

![Hazel : portrait source et deux vues de l’avatar 3D](docs/hazel.jpg)

## Choisir un autre modèle au premier lancement

### OpenRouter

Placez `OPENROUTER_API_KEY` dans les secrets du Pod, puis utilisez la commande normale. Pour choisir le modèle :

```sh
curl -fsSL https://raw.githubusercontent.com/fguilleme/gnm-avatar-studio/main/install.sh | GNM_LLM_MODEL=qwen/qwen3-30b-a3b-instruct-2507 sh
```

### PolyStrata, vLLM ou autre API compatible Chat Completions

Fournissez un serveur **déjà démarré**, son URL de base (sans `/chat/completions`) et l’identifiant exact du modèle chargé. Injectez `GNM_LLM_KEY` comme secret si nécessaire. L’installateur ne déploie pas PolyStrata lui-même.

```sh
curl -fsSL https://raw.githubusercontent.com/fguilleme/gnm-avatar-studio/main/install.sh | GNM_LLM_URL=http://127.0.0.1:8081/v1 GNM_LLM_MODEL=mon-modele sh
```

Les API non locales doivent utiliser HTTPS. Hermes attend une fenêtre d’au moins 64 000 tokens. Pour un modèle plus petit ou pour recevoir directement le flux SSE du fournisseur, définissez `GNM_HERMES=0`. Les tours avec des sources Web passent directement au modèle configuré, sans outils. Le mode Hermes exécute un agent isolé sans outils, passerelle ni mémoire partagée ; seul l’historique court du WebSocket est transmis.

## Personnalisation et exploitation

**Citations multilingues.** Le Player peut lire un passage japonais, chinois, coréen ou russe au milieu d’une réponse, puis revenir à la langue choisie. Le modèle reçoit la consigne de privilégier l’écriture d’origine, sans transcription phonétique sauf demande explicite. Avec les sous-titres activés, la réponse complète reste visible une fois reçue, même si la synchronisation labiale refuse un extrait audio après deux essais. Le Player signale alors le passage non lu et continue. Il ne peut pas retrouver les caractères d’origine si le modèle fournit uniquement une romanisation. La détection repose sur l’écriture : un passage en idéogrammes seuls est traité comme du chinois, même si le contexte est japonais. Les citations utilisent la voix sélectionnée et le moteur local `qwen-tts` ; une courte pause est possible. La lecture des kanjis utilise Fugashi et UniDic Lite. Cela ne change pas les langues proposées dans les réglages.

`config.json` et `token` sont privés (0600), hors du dépôt, dans le dossier d’installation. Les variables de configuration initialisent ce fichier **une seule fois**. Ensuite, modifiez le JSON, pas les scripts. Les clés y sont stockées en clair : protégez le volume, les sauvegardes et `services.log`. Ne partagez pas le jeton. Lors d’un changement de fournisseur, effacez l’ancienne `key` avant de définir la nouvelle URL.

| Variable initiale | Champ JSON | Fonction |
| --- | --- | --- |
| `GNM_LLM_URL` / `GNM_LLM_MODEL` / `GNM_LLM_KEY` | `url`, `model`, `key` | `local` installe le GGUF prévu ; dans ce mode `model` est son alias, pas un téléchargement arbitraire. OpenRouter utilise `https://openrouter.ai/api/v1`. |
| `GNM_PERSONA` | `persona` | Consigne de ton, de style ou de personnalité |
| `GNM_HERMES` | `hermes` | `1` ou `0` (booléen dans le JSON) |
| `GNM_WHISPER_MODEL` / `GNM_WHISPER_LANGUAGE` | `whisper`, `language` | `small` ; langue automatique par défaut, ou `fr`, `en`, `ru` |
| `GNM_WHISPER_DEVICE` | `whisper_device` | `cpu` int8 par défaut ; `cuda` nécessite les bibliothèques CUDA/cuDNN compatibles avec CTranslate2 |
| `GNM_ACCEL` | `accel` | `auto`, `cuda` ou `cpu` pour les moteurs natifs. Sans `nvcc` ou GPU NVIDIA visible, `auto` compile en CPU. Pas de ROCm automatique. |
| `GNM_PORT` / `GNM_PROXY` | `port`, `proxy` | Port Studio et écoute toutes interfaces derrière terminaison TLS (cookie Secure) |
| `GNM_DEMO` | `demo` | `0` pour ne pas installer Hazel |

`GNM_HOME` : chemin absolu d’installation neuf et privé. `GNM_JOBS` : parallélisme de compilation (4 par défaut). `GNM_SKIP_APT=1` : uniquement si les prérequis listés dans `install.sh` sont déjà installés. Les ports internes `llm_port` et `tts_port` restent sur la boucle locale.

```sh
# Dans le dossier d’installation, pas dans app/
./gnm status
./gnm stop
# modifier config.json si nécessaire
bash app/deploy/setup.sh  # réinstalle les dépendances manquantes et redémarre
./gnm start              # démarrage simple, par exemple après redémarrage du Pod
```

Une relance de l’installeur reprend une installation interrompue sans remplacer les portraits, la configuration ou le jeton. Elle ne met pas à jour le code déjà cloné. Pour mettre à jour : sauvegardez le volume, arrêtez les services, exécutez `git -C app pull --ff-only` puis `bash app/deploy/setup.sh`. Aucun service de démarrage système n’est créé. En cas d’échec, consultez `services.log`. Si la compilation CUDA échoue, passez `accel` à `cpu` et relancez la préparation.

## Confidentialité et licences

Usage mono-utilisateur : un jeton donne accès à toute la bibliothèque. Les portraits et GLB résident dans `app/avatars/`. Les réglages visuels par avatar et les fonds personnels sont conservés dans le navigateur. Whisper et Qwen TTS traitent l’audio sur le serveur. Un LLM distant reçoit le texte, l’historique et, selon la question, des extraits de recherche. La recherche Web automatique peut envoyer des termes à des services externes, même en mode LLM local : choisissez **Settings → Web search → Off in GNM** pour l’éviter. Les téléchargements initiaux nécessitent un accès réseau.

Voir [NOTICE](NOTICE) et [LICENSE](LICENSE). Les modèles et dépendances tiers sont téléchargés séparément et restent soumis à leurs propres licences : [GNM](https://github.com/google/GNM), [Hermes](https://github.com/NousResearch/hermes-agent), [llama.cpp](https://github.com/ggml-org/llama.cpp), [Qwen3 GGUF](https://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF), [faster-whisper](https://github.com/SYSTRAN/faster-whisper), [qwentts.cpp](https://github.com/ServeurpersoCom/qwentts.cpp) et [Qwen3 TTS GGUF](https://huggingface.co/Serveurperso/Qwen3-TTS-GGUF).
