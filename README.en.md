# GNM Avatar Studio

[Français](README.md) · **English**

**Player — [adaptive listening and avatar demo](docs/reactions.md#english)**: `/player?talk=1&demo=1` for the microphone-free simulation; `/player?talk=1` for conversation. Local Horizon by default (prepared automatically by the installer), optional MiniLM.

Create a 3D avatar from a portrait, style its hair and makeup, and export it as a GLB file. In the Player, you can talk to your avatar hands-free and watch its lips move in sync with its voice. GNM Avatar Studio is an independent project and is not affiliated with Google.

<p align="center">
  <img src="docs/player-iphone.jpg" width="280" alt="The iPhone Player shows an avatar with curly red hair and the “Your turn” prompt.">
  <br>
  <em>Hands-free conversation on iPhone</em>
</p>

## Video demos

**New Year 2027.** With a minute to go until midnight, Robert suggests making a wish. Choose a thumbnail to open the full conversation with audio and the Player’s on-screen captions (MP4).

<table align="center">
  <tr>
    <td align="center"><a href="docs/videos/Michele-2027-FR.mp4?raw=true"><img src="docs/videos/Michele-2027-FR.jpg" width="210" alt="Watch the French video, 42 seconds"><br><strong>French</strong> · Michèle</a></td>
    <td align="center"><a href="docs/videos/Aurelie-2027-RU.mp4?raw=true"><img src="docs/videos/Aurelie-2027-RU.jpg" width="210" alt="Watch the Russian video, 49 seconds"><br><strong>Russian</strong> · Aurélie</a></td>
  </tr>
  <tr>
    <td align="center"><a href="docs/videos/Michele-2027-EN.mp4?raw=true"><img src="docs/videos/Michele-2027-EN.jpg" width="210" alt="Watch the English video, 59 seconds"><br><strong>English</strong> · Michèle</a></td>
    <td align="center"><a href="docs/videos/Mei-Li-2027-ZH.mp4?raw=true"><img src="docs/videos/Mei-Li-2027-ZH.jpg" width="210" alt="Watch the Mandarin Chinese video, 50 seconds"><br><strong>Mandarin</strong> · Mei Li</a></td>
  </tr>
</table>

Each continuous Chromium recording shows five exchanges in low-latency **Hands-free** mode. Robert’s prerecorded lines play through a virtual microphone. PolyStrata generates the avatar’s replies live. Fish Audio supplies both voices: Robert and Léa. The recordings keep the actual pauses between turns.

The Mandarin Chinese demo uses an experimental configuration not included in the standard installation.

<details>
<summary>Two more conversations recorded on an iPhone</summary>

<details>
<summary>▶ English · Live conversation · 0:49</summary>

https://github.com/user-attachments/assets/02d2cfcd-5dec-40bf-9e12-8b9aff50fa74

</details>

<details>
<summary>▶ French · The avatar tells a story · 0:51</summary>

https://github.com/user-attachments/assets/8b72425e-ec3d-4ccf-80f4-21bcaa36d61b

</details>

</details>

## Install with one command

```sh
curl -fsSL https://raw.githubusercontent.com/fguilleme/gnm-avatar-studio/main/install.sh | sh
```

### Docker

Fresh Linux x86-64 hosts use **Docker by default**. Install Bash, Git and a local Docker Engine accessible to your user. If Docker is unavailable the installer stops without installing host packages. RunPod, existing containers and existing native installations use native mode. To choose explicitly, put `--docker` or `--native` before `--custom` or the Whisper preset. Use a new `GNM_HOME` to change modes; existing installations are never converted.

```sh
# From a local Git checkout instead of cloning the public branch (requires GNU tar)
GNM_SOURCE="$PWD" sh install.sh --docker
cd ~/gnm-avatar-studio
./gnm status
./gnm token
```

Open `http://127.0.0.1:17821/`. Only system dependencies go into the image. The container runs with the installer's UID/GID and mounts the private installation directory at `/gnm`. Settings, token, models, avatars and conversations survive `./gnm stop` and `./gnm start`. Linux host networking keeps local APIs reachable. Keep ports free and leave `GNM_PROXY=0` unless protected by an HTTPS proxy: `GNM_PROXY=1` binds all interfaces. No Docker socket is mounted. Docker administrators can access the data and the setup container's environment.

`GNM_DOCKER_GPU` defaults to `auto`. First-install options: `cpu` (no GPU), `vulkan` (AMD/Intel render devices), `rocm` (AMD with `/dev/kfd`), `cuda` (NVIDIA Container Toolkit). The selection persists. Use container paths for custom models, e.g. `/gnm/gguf/model.gguf`. `./gnm stop && ./gnm install` rebuilds the environment and restarts Studio. `GNM_SOURCE` installs a snapshot without `.git`; the `git -C app pull` instructions below apply only to cloned installations.

### Options

For GPU speech recognition, see [Whisper Large V3 on GPU](#whisper-large-v3-on-gpu) before installing.

**Automatic mode** (`--auto`, optional): on a fresh local installation, Studio selects **PolyStrata · Qwen4 35B A3B · UD-Q4_K_XL** with direct streaming when `nvidia-smi` or `rocminfo` reports at least 15 GiB on a single GPU. This selection threshold does not guarantee free memory. Otherwise, or with `GNM_ACCEL=cpu`, Studio uses llama.cpp with Qwen3 4B. Existing configurations are not migrated.

PolyStrata uses an 8,192-token context in direct mode (`GNM_HERMES=1`: 65,536 with the agent). The separate VRAM reserve for Whisper and speech synthesis defaults to 8,192 MiB and is not a hard cap. To choose another quantization, engine or API, run **custom mode** in an interactive terminal:

```sh
curl -fsSL https://raw.githubusercontent.com/fguilleme/gnm-avatar-studio/main/install.sh | sh -s -- --custom
```

The wizard shows a summary before saving and hides API keys as you type. Choose each component independently:

- **LLM 1–3**: llama.cpp with the bundled Qwen3 4B, a public Hugging Face GGUF (revision pinned and SHA-256 verified), or an existing single GGUF file. **4–5**: OpenRouter or a compatible Chat Completions API.
- **6 PolyStrata, 7 vLLM, 8 SGLang**: `local` installs and supervises the engine on `127.0.0.1:18081` by default, without installing llama.cpp. PolyStrata offers Qwen4 35B A3B on CUDA or HIP (four quantizations, allow 25–37 GB for downloads plus dependencies). vLLM and SGLang each use a separate CUDA Python environment and a pinned public Safetensors repository, defaulting to `Qwen/Qwen3-4B-Instruct-2507`. Reserve GPU memory for Whisper and speech synthesis as well as the LLM.
- **Existing server**: select `existing` in the same menu, including for vLLM or SGLang on ROCm. Enter the base URL including `/v1` and the exact loaded model ID. Studio checks `/models` at startup without starting or stopping that server. Suggested ports are 8081, 8000 and 30000 respectively; adjust to match your server. Non-loopback endpoints require HTTPS.
- **Conversation**: `direct` for text streaming without an agent, or `hermes` for large-context models (65,536 tokens locally vs 8,192 in direct mode).
- **Whisper**: `large-cuda` and `large-vulkan` select full Large v3. `cpu` and `cuda` also allow other public or local CTranslate2 models.
- **Voice**: local Qwen, a remote provider only (skips the local TTS build and weights), or both. Only the selected speech engine receives reply text. Remote synthesis may incur charges. Studio aligns lips locally using the returned audio (45 s maximum per passage).

### Change speech only

In the updated installation directory, without changing your LLM, Whisper or avatars:

```sh
./gnm stop && ./gnm configure tts && ./gnm start
```

If you select **1** or **7** and Qwen TTS is not installed yet, replace `./gnm start` with `bash app/deploy/setup.sh`. If you cancel, run `./gnm start` to resume with your old settings.

| Choice | Service | Suggested model | Voice |
|---|---|---|---|
| 1 | Local Qwen | Bundled model | Select in Player |
| 2 | OpenAI | `gpt-4o-mini-tts` | `coral` or another supported voice |
| 3 | ElevenLabs | `eleven_flash_v2_5` | `voice_id` |
| 4 | Mistral Voxtral | `voxtral-mini-tts-3-0` | `fr_marie_neutral`, another preset or workspace ID |
| 5 | Fish Audio | `s3-pro` (editable, e.g. `s2-pro`) | Names, `Name=ID` or `reference_id` |
| 6 | Compatible API | Provider model ID | Server-supported voice ID |
| 7 | Local Qwen + one remote provider | Qwen + choice 2–6 | Select per avatar in Player |

For Qwen and Fish Audio, select **7 then 5** in `--custom` or `./gnm configure tts`. Selecting **5** directly enables Fish only. In dual mode, Qwen is the default in Player and Lip Sync Lab. In Player, use **Settings → TTS engine → Voice** to choose an engine and voice for each avatar.

For **3, 4 and 5**, enter the provider key without a prefix. At the voice prompt, type `?` to fetch the first page of voices with that key, then `fr` (default), `en` or `*` (all languages). You can also enter an authorized ID directly. Choose `default` (model settings), `calm` or `expressive`: Studio adjusts ElevenLabs stability, Mistral expressiveness or Fish temperature. Results depend on the voice. Stored keys are never carried over to a different URL.

For unattended installs the native base URLs are `https://api.elevenlabs.io/v1`, `https://api.mistral.ai/v1` and `https://api.fish.audio/v1`. OpenAI (`https://api.openai.com/v1`), ElevenLabs and Fish Audio use 24 kHz mono PCM. A custom API must accept `POST /audio/speech` with `model`, `voice`, `input`, `response_format: wav` and return a WAV file.

**Fish Audio voices.** In the voice prompt or `tts_voice`, enter one exact name or a comma-separated list. For example, in the service environment:

```ini
GNM_TTS_VOICE=Selene,Clémence,Manon,Léa,Laura
```

After restart, Player lists these names in order under Fish. The first is the default Fish voice. The server remembers a voice per engine and avatar. Lip Sync Lab lists these voices only in Fish-only mode. On first use, Studio looks for an exact title in Fish Official, then your workspace, then the public catalogue. It caches the ID until restart. For ambiguous names or a custom display name, use `My voice=b347db033a6549378b48d00acb0d06cd` (Selene). A bare ID still works. Use only voices you have permission to use.

**Speech prefetch.** During conversation, Studio runs up to two concurrent remote TTS requests per server process as passages become available. Each passage is received in full, then aligned and played in text order. Studio does not automatically retry remote requests. Interrupting a turn cancels requests on the Studio side, but your provider may still charge for passages already submitted. If your plan only allows one request at a time (HTTP 429), set `"tts_parallel": 1` in `config.json` and restart Studio. Local Qwen stays sequential.

### Low-latency voice chat (experimental)

In Player, select PolyStrata without an agent, then start **Hands-free**. On supported configurations, **Settings → Voice → Low latency · Hands-free** is checked by default for a new avatar. Uncheck it to return to normal mode. It shortens the end-of-turn pause and plays audio before phonetic validation, so errors may be audible. **Stop** cancels the reply and microphone. Manual dictation is unchanged.

In low-latency mode, Player waits for about a second of silence, or less if the sentence sounds complete. For longer pauses, enable **Adaptive reactions** under **Settings → Motion** and select **End silence → 2.1 s · Patient**. This setting takes precedence. When upgrading, rebuild the frontend and restart the backend together.

Experimental server options, off by default:

- With French `large-vulkan` and **Interrupt by speaking** off, set `GNM_SMART_TURN` to the absolute path of `smart-turn-v3.2-cpu.onnx` (Pipecat `pipecat-ai/smart-turn-v3`, revision `f766f81d3cfdf7737ac64aad813d91bbfd56bf93`). This local model helps detect the end of a turn but never decides alone. There is no automatic download. Without a valid model, the usual mode remains available.
- `GNM_VULKAN_SHORT_CONTEXT=1` reduces the processing window for early recognition of utterances up to 10 seconds long, without switching models. Rebuild the `deploy/vulkan` adapter to use it. Older adapters keep the standard window.
- `GNM_ANTICIPATE=1` lets local PolyStrata (`http://127.0.0.1:8081/v1`, configured model, no key or agent) draft a reply without web searches. Add `GNM_ANTICIPATE_QWEN=1` to also prepare the opening with local French Qwen (`http://127.0.0.1:15003`). No audio is sent before the transcript is confirmed. Resuming speech discards the draft.

For the portable launcher, merge this block into `config.json` without replacing other keys. These options are off when omitted. Install or rebuild the adapter with `./gnm whisper large-vulkan` after updating the sources. Place the Smart Turn model named above next to `config.json`, then restart Studio.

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

Select local PolyStrata without an LLM key or agent, then a licensed Fish voice or French Qwen. Configure Fish credentials separately. Use low-latency **Hands-free** with interruption off. Keep `fr` in the Large Vulkan preset; `language_turn` enables automatic language detection at runtime. The gesture menu also works without microphone access.

With `perform` and `guarded_draft`, speculative Qwen synthesis stays off even if requested. A draft stays private until final transcription, a language check and an explicit router pass. Resumed or revised speech can cancel it. `local_turn` enables bounded local decisions and reversible ASR during pauses; uncertain cases retain multilingual handling. Spoken gestures only fire after the final transcript. The fast path can decline an order transcribed as a quotation. Direct server launches use the uppercase option names prefixed with `GNM_` (`1` to enable), except `GNM_SMART_TURN`, which takes a file path.

To interrupt a reply, enable **Settings → Voice → Interrupt by speaking · Hands-free**, then start **Hands-free**. This option is off by default and remembered per avatar on this device. The microphone stays active during playback. The browser compares the microphone with playback locally and retains the beginning of your interruption. Use headphones if speaker echo causes false interruptions. **Stop** closes the microphone.

Local French Qwen starts synthesis on the first usable sentence. Fish receives short single-language replies in one request to avoid gaps between sentences. Fish receives text and may bill you. **Expressive Fish** adds voice cues to captions but is not required for low latency. For a shared Vulkan preview and final decoder, choose [large-vulkan](#whisper-large-v3-on-gpu), not `turbo-vulkan`.

### Whisper Large V3 on GPU

On a fresh installation, automatic mode looks for an NVIDIA GPU (CUDA), then AMD or Intel (Vulkan, French). Both paths use **full Whisper Large v3** for previews and final transcription. If no compatible GPU is detected, automatic mode reports a fallback to `small` on CPU. `GNM_ACCEL` controls the llama.cpp and Qwen TTS builds, not Whisper.

To require GPU inference, choose **one** command:

```sh
# NVIDIA: faster-whisper with cuBLAS 12 and cuDNN 9 in the Studio environment
curl -fsSL https://raw.githubusercontent.com/fguilleme/gnm-avatar-studio/main/install.sh | sh -s -- --large-cuda
# Vulkan: whisper.cpp, French, one shared decoder for previews and final transcription
curl -fsSL https://raw.githubusercontent.com/fguilleme/gnm-avatar-studio/main/install.sh | sh -s -- --large-vulkan
```

Both require a working driver and GPU access. For Vulkan, install CMake ≥ 3.24, `vulkan-tools`, `libvulkan-dev`, `glslc` and `spirv-headers` before upgrading or when using `GNM_SKIP_APT=1`.

**Existing installation:** saved settings are preserved. After updating the sources, run `./gnm stop`, choose `./gnm whisper large-cuda` or `./gnm whisper large-vulkan`, then `./gnm whisper check` and `./gnm start`. The switch is saved after an inference test. The silence probe does not measure recognition accuracy or memory headroom during conversation.

Other choices: `./gnm whisper cpu` or `cuda` keeps the model and language. The legacy `turbo-cuda` and `turbo-vulkan` presets remain available; only the latter uses Vulkan for previews and CPU Turbo for final transcription.

### Full reconfiguration

For both APIs use HTTPS or loopback HTTP. Omit credentials and `/chat/completions` or `/audio/speech` from the URL. LLM and TTS keys are separate. To reconfigure an existing deployment, back up the volume and run from the installation directory:

```sh
./gnm stop && git -C app pull --ff-only origin main && bash app/deploy/setup.sh --custom
```

The wizard keeps your token and library. After confirmation the previous configuration is backed up as `config.json.bak` (private like `config.json`, mode `0600`). To roll back, stop Studio, restore the backup and run `bash app/deploy/setup.sh` without `--custom`. Automatic reruns do not reset your choices.


Use a dedicated **Linux x86-64** server with `curl` and internet access. Native mode requires root or sudo on Ubuntu or Debian. We recommend at least 16 GB of RAM and about 30 GB for builds and caches plus 25–37 GB for PolyStrata model downloads. Review [install.sh](install.sh) and the [deployment scripts](deploy/) before running remote code with elevated privileges.

The installer installs system packages with `apt` inside the image (on the host for `--native`), downloads the source code and model weights, builds the inference engines, installs Hazel mi-long, Michèle and Mai Li in an empty library, and starts Studio. This can take several minutes. You don't need systemd, a hosted LLM account, or a subscription.

**By default, no API key is required.** The local setup pairs the selected LLM (PolyStrata in direct mode or llama.cpp with Hermes) with Whisper Large v3 on a compatible GPU (otherwise `small` on CPU) for speech recognition, and Qwen3-TTS 0.6B for speech synthesis.

**If `OPENROUTER_API_KEY` is already set**, the first installation selects OpenRouter instead of the local LLM. This may incur charges. To keep the LLM local, replace `| sh` with `| GNM_LLM_URL=local sh` in the install command.

## Connect to Studio

### RunPod

1. Choose an Ubuntu **CUDA devel** image with `nvcc` and working NVIDIA drivers for PolyStrata and GPU-accelerated Qwen TTS. Use a private, persistent volume.
2. Add **17821 to the Pod's HTTP ports**, not its public TCP ports. The proxy must support WebSockets and preserve the `Host` header. See [RunPod's port configuration guide](https://docs.runpod.io/pods/configuration/expose-ports).
3. Run the install command. The installer detects `RUNPOD_POD_ID`, installs Studio in `/workspace/gnm-avatar-studio`, and prints the address: `https://<POD_ID>-17821.proxy.runpod.net/`.

**Horizon.** Setup runs `./gnm prepare` to reuse cached files, download missing files for both pinned models, verify seven SHA-256 checksums and warm both models on CPU. `./gnm start` never downloads Horizon models. Check the active engine under **Settings → Diagnostics**.

**Memory on RunPod.** Keep the installation directory on a private persistent volume, including `app/avatars/.conversations/player.sqlite3`. Keep `app/avatars/<id>/profile.json` for each avatar’s settings. The browser stores a separate conversation handle per avatar and origin. If your Pod hostname changes, the database alone will not restore the thread. Use a stable HTTPS address from the first connection.

### Other Linux servers

Studio installs in `$HOME/gnm-avatar-studio` and listens on the loopback interface by default. From your client computer, open an SSH tunnel, replacing `user@server` with your SSH destination:

```sh
ssh -N -L 17821:127.0.0.1:17821 user@server
```

Keep the tunnel open and visit `http://127.0.0.1:17821/`. For phone access, use an HTTPS reverse proxy with WebSocket support, set `GNM_PROXY=1` at installation, and block direct access to the unencrypted port.

### Sign in and start talking

Run `./gnm token` from the installation directory to retrieve your private access token. Enter it in **Studio access token**. Open `/player?talk=1` on your Studio server, select **Hands-free**, and grant microphone access. The microphone requires HTTPS or a trusted local origin.

On a fresh Pod, run the installer in the root terminal without `sudo` to preserve the Pod environment. With PolyStrata, direct streaming is already enabled. To require a CUDA build of Qwen TTS, replace `| sh` with `| GNM_ACCEL=cuda sh`. Whisper GPU detection is independent of `nvcc`.

## Tips · Prepare a studio portrait and side views with ChatGPT

One good front view may be enough. If you have real side photos, prefer them: an image generator has to guess what it cannot see. **ChatGPT is optional** and this step is not local. Only upload a photo with the person’s permission. To keep everything on your server, skip to the Studio import instructions.

### 1. Create the front view

Attach a sharp photo to ChatGPT and paste this prompt:

```text
Use this photo to create a professional studio headshot for 3D reconstruction.
Preserve the person’s identity, age, proportions, asymmetries, skin tone and natural skin texture.
Front view, camera at eye level, head upright, eyes on the lens, neutral expression, lips gently closed.
Include the entire head and upper shoulders, with space above the head and below the chin.
Plain gray background, soft even lighting, no harsh shadows, beauty filters or skin smoothing.
Keep the forehead, eyebrows, temples and ears clear. One image only, no text or collage.
```

**Tip for a clear forehead.** Bangs or their shadow can remain in the forehead texture after you change the hairstyle. If needed, add this instruction **before** creating the other views:

```text
For this series only, give the person a very short haircut with no bangs or stray hair on the forehead.
Keep the natural hairline and skull shape. Leave the eyebrows unchanged.
```

### 2. Get both side views

Use **the same approved front portrait as the reference for each side**. Make two separate requests. Use the prompt below first, then replace “left” with “right”.

```text
Start from the approved front portrait. Create one three-quarter view with the nose pointing about 40° toward the left of the image.
Keep both eyes visible. Change only the head angle: same person, haircut, expression, framing, background and lighting.
Do not mirror the image.
```

Save each image as a separate file. Compare the nose, ears and jawline with the original photo. If a side view no longer looks like the person, leave it out rather than forcing a three-view reconstruction.

### 3. Import into GNM Avatar Studio

1. In **Studio → Library**, select **Refined · GNM** or **High Fidelity · contour** before clicking **Import portrait**. **Fast · GMR** accepts a single photo.
2. Select the files together, **front view first**: `01-front.png`, `02-left.png`, `03-right.png`. Studio accepts 1–4 images of the same person (JPEG, PNG or WebP, up to 12 MB per file). A collage of three portraits does not count as three views.
3. Check the forehead and temples using **Front**, **¾** and **Side**. In **Hair → Hair Studio**, recreate the hairstyle you want, including bangs. Click **Save appearance to avatar** to share it across your devices.

## Demo avatars

An empty library receives [Hazel mi-long](examples/hazel/), [Michèle](examples/michele/) and [Mai Li](examples/mai-li/), including their portraits, reconstruction data, textures, appearance, personas and Player settings. These profiles prefer Fish. If unavailable, the Player uses an available voice. No API keys are bundled. Configuring Fish may incur remote synthesis charges.

After an upgrade, `python3 app/deploy/sample.py --add` adds missing examples without overwriting existing avatars or restoring trashed ones. Set `GNM_DEMO=0` to skip examples on a fresh install.

In **Hair Studio**, use **Estimate from photo** to re-estimate an existing avatar’s haircut. If both ends are visible near the shoulders and hair sweeps across the forehead, Studio may suggest **Soft layered bob**. You can also select this cut manually. Use **Fringe** for **Full bangs**, curtains or a side sweep towards the left or right of the image. **Fringe tuning** adjusts length, coverage and direction. The original GLB is unchanged.

In **Library**, click the pencil to rename an avatar (up to 50 characters). Save with ✓ or Enter, or cancel with × or Escape. Reload Studio or Player on other devices to see the new name. The avatar keeps its ID, appearance and conversations.

To share hair (including cuts and comb strokes), eyes, face shape, skin, mouth, makeup and lighting across devices, open the browser with your edits and click **Save appearance to avatar** in **Export**. This saves the appearance on the server for everyone using that avatar. Reload Studio or Player on other devices. **Player** waits for the save to complete. **Try in conversation**, poses and diagnostics remain temporary. If two devices edit the same appearance, reload after the conflict message and use **Restore local draft** to recover the last local preview before deciding whether to save it.

[Hazel mi-long · Styled GLB with hair and makeup](examples/Hazel.glb)

## Choose a different LLM on first install

### OpenRouter

Add `OPENROUTER_API_KEY` to your Pod secrets and run the standard install command. To select a specific model, use its OpenRouter ID:

```sh
curl -fsSL https://raw.githubusercontent.com/fguilleme/gnm-avatar-studio/main/install.sh | GNM_LLM_MODEL=qwen/qwen3-30b-a3b-instruct-2507 sh
```

### Existing server without the wizard: PolyStrata, vLLM, SGLang or another Chat Completions API

Start the inference server first. Environment variables only connect to a server. Use `--custom` to install a managed engine. Supply the base URL without `/chat/completions` and replace `my-model` with the exact ID of the loaded model. If the server requires authentication, provide `GNM_LLM_KEY` as a secret.

```sh
curl -fsSL https://raw.githubusercontent.com/fguilleme/gnm-avatar-studio/main/install.sh | GNM_LLM_URL=http://127.0.0.1:8081/v1 GNM_LLM_MODEL=my-model sh
```

Remote endpoints must use HTTPS. Hermes requires a context window of at least 64,000 tokens. Set `GNM_HERMES=0` to use a model with a smaller context window or stream responses directly from the provider over SSE.

Hermes runs in isolation without tools, a gateway, or shared memory. It receives only a short conversation history from the active thread. When a turn uses web sources, Studio sends it directly to the configured model without tools.

### Player memory and voices

In **Settings → Voice**, select an avatar, then **Engine**, **Voice** and **Persona** (role, tone and style, up to 1,600 characters). Changes apply to the next typed or spoken message. The persona goes to the model, not to the search engine as an instruction. Do not put secrets in it. The Player remembers one voice per engine. The Lab uses the server default engine.

Open each avatar first in the browser where you configured it. If there is no server profile yet, the Player imports legacy preferences. Once saved, the server copy takes precedence. Open the same avatar or reload the Player on another device to pick up changes.

The server automatically saves the persona, speech engine and one voice per engine, model, web search, captions, low latency, Expressive Fish, angle, head movement and reactions. Anyone with Studio access can read and edit the profile. The conversation ID, Lab settings and personal backgrounds stay in the browser.

The browser stores a random conversation ID per avatar, not the transcript. Reopening or reconnecting on the same origin in the same browser resumes the thread. Another browser or an installed PWA with separate storage starts its own thread. **New conversation** rotates the ID for this avatar without changing its voice or persona or deleting provider archives. Editing the persona does not remove prior messages: start a new thread to change character completely.

The server separates providers. It keeps up to six exchanges for PolyStrata and portable mode, or the Ani session reference, in `avatars/.conversations/player.sqlite3` (set `GNM_CONVERSATION_DIR` to use a private persistent directory). Threads expire after 90 days of inactivity and are cleaned up on the next write. Web search turns are excluded. Ani/Hermes manages its own history separately. Do not use the same thread simultaneously in multiple tabs.

Portable setup option **7** installs and starts Qwen alongside the configured remote provider. For unattended first-time setup, set `GNM_TTS_DEFAULT=qwen` together with `GNM_TTS_URL`, `GNM_TTS_MODEL`, `GNM_TTS_VOICE` and the required key on the server. Existing installations retain their current mode until reconfigured. `GET /api/v1/speech` lists configured engines in `tts_engines` without testing remote synthesis.

### Personal memory

With local PolyStrata running directly, without an agent or API key, open **Player → Settings → Chat → Personal memory → Create personal profile** once. The avatar can then remember facts, preferences and projects in your personal profile, separate from its shared settings.

1. **Automatic memory:** Say “My cat’s name is Pixel.” After the reply, select **Refresh** to see what the avatar remembered.
2. **Explicit priority:** Say “Remember this” immediately after that exchange to prioritize your previous message, or say “Remember that my cat’s name is Pixel” in one go. You can also use **Prioritize** or **Unpin**.
3. **Check recall:** Select **New conversation** with the same avatar and ask “What’s my cat’s name?” The new thread keeps that avatar’s memories without sharing them with other avatars.

Choose **Link another device**, then use **Pairing code → Join profile** on your second device. Keep the single-use code private. **Refresh** shows the latest memories. Up to 32 memories per avatar are stored on your Studio server. Editing, forgetting or pausing clears that avatar’s linked chat histories. Remote speech services can receive remembered facts in the reply. See [privacy and deletion details](docs/memory.md#english).

## Customize your installation

**Multilingual quotes.** The Player can speak Japanese, Chinese, Korean or Russian passages within a reply and return to the selected language. The model is asked to use the original script without a phonetic transcription unless explicitly requested. With subtitles turned on, the full reply stays visible once received, even if lip sync rejects a clip twice locally or once with remote speech. The Player flags the unplayed passage and continues. It cannot reconstruct the original script if the model only returns romanized text. Detection is based on script: Han-only passages are treated as Chinese even in a Japanese context. With local TTS, quotes use the selected voice and the local `qwen-tts` executable, which can add a short pause. Japanese kanji readings use Fugashi and UniDic Lite. This does not change the language selector.

Studio keeps `config.json` and `token` in the installation directory, outside the Git checkout. Both files have permissions `0600`. The installer reads the settings below **only when it creates `config.json`**. After that, edit the JSON file instead of the scripts.

API keys are stored in plain text. Protect the volume, backups, and `services.log`. Never share the Studio token. When switching providers, clear the old `key` before changing the URL.

| Initial environment variable | JSON field | Purpose |
| --- | --- | --- |
| `GNM_LLM_URL` / `GNM_LLM_MODEL` / `GNM_LLM_KEY` | `url`, `model`, `key` | `local` enables automatic engine selection. An explicit local `GNM_LLM_MODEL` is a llama.cpp alias, not a model download. The OpenRouter base URL is `https://openrouter.ai/api/v1`. |
| `GNM_STRATA_VRAM_RESERVE_MIB` | `strata_vram_reserve_mib` | Managed PolyStrata only: non-negative integer in MiB (default `8192`). Applied during engine setup, not by `./gnm start`. |
| `GNM_GGUF` | `gguf` | Absolute local GGUF path with `GNM_LLM_URL=local`. |
| `GNM_TTS_URL` / `GNM_TTS_MODEL` / `GNM_TTS_VOICE` / `GNM_TTS_KEY` | `tts_url`, `tts_model`, `tts_voice`, `tts_key` | Remote speech base URL, model, voice and optional key. Leave all unset for local Qwen. |
| `GNM_TTS_STYLE` | `tts_style` | `default`, `calm`, `expressive` (ElevenLabs, Mistral Voxtral, Fish Audio). |
| `GNM_TTS_DEFAULT` | `tts_default` | `auto`: Qwen only without a URL, remote only with a URL. `qwen` with a URL: both, Qwen by default. |
| `GNM_REACTIONS` | `reactions` | `horizon` (automatic preparation), `off` (disabled) or `minilm` (separate setup). |
| `GNM_TTS_PARALLEL` | `tts_parallel` | Concurrent remote speech requests: `2` (default) or `1`. |
| `GNM_PERSONA` | `persona` | Instructions for the avatar's tone, style, or personality. |
| `GNM_HERMES` | `hermes` | `1` to enable Hermes or `0` to bypass it. Use `true` or `false` in JSON. |
| `GNM_WHISPER_MODEL` / `GNM_WHISPER_LANGUAGE` | `whisper`, `language` | Explicit model and language (auto, `fr`, `en`, `ru`). Vulkan requires `fr`. |
| `GNM_WHISPER_DEVICE` | `whisper_device` | CTranslate2 device: `cpu` (int8) or `cuda`. Use `--large-vulkan` for Vulkan. |
| `GNM_WHISPER_PREVIEW` | `whisper_preview` | `shared` or `vulkan`; with `large-v3`, Vulkan also handles final transcription. |
| `GNM_ACCEL` | `accel` | `auto`, `cuda`, or `cpu` for llama.cpp and Qwen TTS. Without `nvcc` or a visible NVIDIA GPU, `auto` builds those engines for CPU. |
| `GNM_PORT` / `GNM_PROXY` | `port`, `proxy` | Studio port and proxy mode. Proxy mode listens on all interfaces and sets a Secure cookie. Use it only behind a proxy that terminates TLS. |
| `GNM_DEMO` | `demo` | Set to `0` to skip the demo avatars. |

Additional installer options:

- `GNM_HOME`: absolute path to a new, private installation directory.
- `GNM_JOBS`: number of parallel build jobs (default: `4`).
- `GNM_SKIP_APT=1`: skip system package installation only if the prerequisites listed in `install.sh` are already installed.

The internal `llm_port` and `tts_port` listen only on the loopback interface.

## Manage and update Studio

Run these commands from the installation directory, **not** from `app/`:

```sh
./gnm status
./gnm stop
# Edit config.json if needed, then install missing dependencies and restart:
bash app/deploy/setup.sh
```

To start an existing installation after a Pod restart, run `./gnm start`. The installer does not create a system startup service.

Running the original install command again resumes an interrupted setup without replacing your portraits, settings, or access token. It does not update an existing checkout. To update a `main` checkout, back up your volume first, then run from the installation directory (`/workspace/gnm-avatar-studio` on RunPod):

```sh
./gnm stop && git -C app pull --ff-only origin main && bash app/deploy/setup.sh
```

To enable both speech engines during the update, insert `./gnm configure tts &&` before `bash app/deploy/setup.sh`. Setup restarts Studio.

If startup fails, check `services.log`. If the CUDA build fails, set `accel` to `cpu` in `config.json` and rerun `bash app/deploy/setup.sh`.

## Privacy and licenses

Studio is designed for one user. A single token grants access to the entire library. Portraits and GLB files are stored in `app/avatars/`. Drafts and personal backgrounds stay in the browser. **Save appearance to avatar** saves hair (including cuts and comb strokes), eyes, face shape, skin, mouth, makeup and lighting on the server.

Whisper processes microphone audio on your server. Qwen TTS is local by default. Remote TTS receives the text to speak, not microphone audio, and may bill per passage. A remote LLM receives text, conversation history, and, when relevant, search excerpts. **Automatic web search can send search terms to external services even when the LLM is local.** To prevent this, select **Settings → Chat → Web search → Off in GNM**. Initial downloads require internet access.

See [NOTICE](NOTICE) and [LICENSE](LICENSE). Third-party models and dependencies are downloaded separately and remain subject to their own licenses: [GNM](https://github.com/google/GNM), [Hermes](https://github.com/NousResearch/hermes-agent), [llama.cpp](https://github.com/ggml-org/llama.cpp), [Qwen3 GGUF](https://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF), [faster-whisper](https://github.com/SYSTRAN/faster-whisper), [whisper.cpp](https://github.com/ggml-org/whisper.cpp), [qwentts.cpp](https://github.com/ServeurpersoCom/qwentts.cpp), and [Qwen3 TTS GGUF](https://huggingface.co/Serveurperso/Qwen3-TTS-GGUF).