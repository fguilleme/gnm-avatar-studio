#include "ggml-backend.h"
#include "whisper.h"
#include <cstring>
#include <stdint.h>
#include <string>
#include <vector>
static whisper_context *ctx = nullptr;
static std::string text;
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
static const char *decode(const int16_t *pcm, int n, int ac, int beam, bool final) {
  if (!ctx || n < 1 || n > 16000 * (final ? 63 : 30) || ac < 0 || ac > 1500)
    return nullptr;
  std::vector<float> audio(n);
  for (int i = 0; i < n; ++i)
    audio[i] = pcm[i] / 32768.f;
  auto p = whisper_full_default_params(
      beam == 1 ? WHISPER_SAMPLING_GREEDY : WHISPER_SAMPLING_BEAM_SEARCH);
  p.n_threads = 4;
  p.language = "fr";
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
extern "C" void finish() {
  if (ctx) {
    whisper_print_timings(ctx);
    whisper_free(ctx);
    ctx = nullptr;
  }
}