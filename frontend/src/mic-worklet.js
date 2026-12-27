// PCM for hands-free turns and previews. Manual dictation keeps MediaRecorder.
class WhisperPreview extends AudioWorkletProcessor {
  energy = 0;
  phase = 0;
  sum = 0;
  count = 0;
  index = 0;
  constructor(options) {
    super();
    this.size = options?.processorOptions?.frameMs === 40 ? 640 : 3200;
    this.frame = new Int16Array(this.size);
    this.reference = new Int16Array(this.size);
  }
  rendered = 0;
  process(inputs) {
    const audio = inputs[0]?.[0];
    if (!audio) return true;
    const playback = inputs[1]?.[0];
    for (let i = 0; i < audio.length; i++) {
      this.sum += audio[i];
      if (playback) this.rendered += playback[i];
      this.count++;
      this.phase += 16000;
      if (this.phase < sampleRate) continue;
      this.phase -= sampleRate;
      this.frame[this.index++] = Math.round(
        32767 * Math.min(1, Math.max(-1, this.sum / this.count)),
      );
      if (inputs.length > 1) {
        this.reference[this.index - 1] = Math.round(
          32767 * Math.min(1, Math.max(-1, this.rendered / this.count)),
        );
        this.rendered = 0;
      }
      this.sum = this.count = 0;
      this.energy += (this.frame[this.index - 1] / 32768) ** 2;
      if (this.index % 320 === 0) {
        this.port.postMessage({ level: Math.sqrt(this.energy / 320) });
        this.energy = 0;
      }
      if (this.index === this.size) {
        const pcm = this.frame.buffer;
        if (inputs.length > 1) {
          const reference = this.reference.buffer;
          this.port.postMessage({ pcm, reference }, [pcm, reference]);
          this.reference = new Int16Array(this.size);
        } else this.port.postMessage(pcm, [pcm]);
        this.frame = new Int16Array(this.size);
        this.index = 0;
      }
    }
    return true;
  }
}
registerProcessor("whisper-preview", WhisperPreview);
