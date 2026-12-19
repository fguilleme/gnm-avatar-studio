// PCM for hands-free turns and previews. Manual dictation keeps MediaRecorder.
class WhisperPreview extends AudioWorkletProcessor {
  phase = 0;
  sum = 0;
  count = 0;
  index = 0;
  frame = new Int16Array(3200);
  process(inputs) {
    const audio = inputs[0]?.[0];
    if (!audio) return true;
    for (let i = 0; i < audio.length; i++) {
      this.sum += audio[i];
      this.count++;
      this.phase += 16000;
      if (this.phase < sampleRate) continue;
      this.phase -= sampleRate;
      this.frame[this.index++] = Math.round(
        32767 * Math.min(1, Math.max(-1, this.sum / this.count)),
      );
      this.sum = this.count = 0;
      if (this.index === 3200) {
        this.port.postMessage(this.frame.buffer, [this.frame.buffer]);
        this.frame = new Int16Array(3200);
        this.index = 0;
      }
    }
    return true;
  }
}
registerProcessor("whisper-preview", WhisperPreview);