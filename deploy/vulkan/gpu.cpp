#include "ggml-backend.h"
#include "whisper.h"
#include <cstring>
#include <stdint.h>
#include <string>
#include <vector>
static whisper_context *ctx = nullptr;
static std::string text;
static std::string requested;
extern "C" const char *detect(const int16_t *pcm, int n, float *confidence) {
  if (!ctx || n < 1 || n > 16000 * 63) return nullptr;
  std::vector<float> audio(n), scores(whisper_lang_max_id()+1);
  for (int i=0; i<n; ++i) audio[i]=pcm[i]/32768.f;
  if (whisper_pcm_to_mel(ctx,audio.data(),n,4)) return nullptr;
  int id=whisper_lang_auto_detect(ctx,0,4,scores.data());
  if (id<0) return nullptr;
  *confidence=scores[id];
  return whisper_lang_str(id);
}
extern "C" void next_language(const char *code) { requested=code; }
extern "C" int start(const char *model, int flash) {
  // Do not accept whisper.cpp's transparent CPU fallback as a Vulkan probe.
  bool found = false;
  for (size_t i = 0; i < ggml_backend_dev_count(); ++i) {
    auto device = ggml_backend_dev_get(i);
    auto type = ggml_backend_dev_type(device);
    if (type != GGML_BACKEND_DEVICE_TYPE_GPU &&
        type != GGML_BACKEND_DEVICE_TYPE_IGPU)
      continue;
    found = std::strncmp(ggml_backend_dev_name(device), "Vulkan", 6) == 0;
    break;
  }
  if (!found)
    return 0;
  auto c = whisper_context_default_params();
  c.use_gpu = true;
  c.gpu_device = 0;
  c.flash_attn = flash;
  ctx = whisper_init_from_file_with_params(model, c);
  return ctx ? 1 : 0;
}
static const char *decode(const int16_t *pcm, int n, int ac, int beam, bool final, bool gesture = false) {
  if (!ctx || n < 1 || n > 16000 * (final ? 63 : 30) || ac < 0 || ac > 1500)
    return nullptr;
  std::vector<float> audio(n);
  for (int i = 0; i < n; ++i)
    audio[i] = pcm[i] / 32768.f;
  auto p = whisper_full_default_params(
      beam == 1 ? WHISPER_SAMPLING_GREEDY : WHISPER_SAMPLING_BEAM_SEARCH);
  p.n_threads = 4;
  std::string lang;
  lang.swap(requested);
  p.language = lang.empty() ? "auto" : lang.c_str();
  // Balanced vocabulary, not a command template or an expected action.
  if (gesture) p.initial_prompt = "Expression du visage, fronce, sourcils, moue, sourire, penche, incline, tourne, tête, gauche, droite, yeux, regard, en haut, en bas, pose pensive, attentive, oui, non.";
  p.translate = false;
  p.no_context = true;
  p.print_progress = false;
  p.print_special = false;
  p.print_realtime = false;
  p.print_timestamps = false;
  // Only short previews are constrained to a single segment. Longer
  // recordings need native timestamp-based advancement across windows.
  p.no_timestamps = !final;
  p.single_segment = !final;
  p.audio_ctx = ac;
  p.temperature = 0.0f;
  p.temperature_inc = 0.0f;
  p.greedy.best_of = 1;
  p.beam_search.beam_size = beam;
  if (whisper_full(ctx, p, audio.data(), n) != 0)
    return nullptr;
  text.clear();
  for (int j = 0; j < whisper_full_n_segments(ctx); ++j)
    text += whisper_full_get_segment_text(ctx, j);
  return text.c_str();
}
extern "C" const char *transcribe(const int16_t *pcm, int n, int ac, int beam) {
  return decode(pcm, n, ac, beam, false);
}
extern "C" const char *transcribe_final(const int16_t *pcm, int n) {
  return decode(pcm, n, 0, 2, true);
}
extern "C" const char *transcribe_final_ctx(const int16_t *pcm, int n, int ac) {
  if (n > 160000 || ac < 256 || ac > 640 || ac % 64 || n > ac * 320)
    return nullptr;
  return decode(pcm, n, ac, 2, true);
}
extern "C" const char *decoded_language() {
  return ctx ? whisper_lang_str(whisper_full_lang_id(ctx)) : nullptr;
}
extern "C" void finish() {
  if (ctx) {
    whisper_print_timings(ctx);
    whisper_free(ctx);
    ctx = nullptr;
  }
}
extern "C" const char *transcribe_gesture(const int16_t *pcm, int n) {
  return decode(pcm, n, 0, 3, true, true);
}
