export function monoWav(buffers: ArrayBuffer[], size: number, rate: number) {
  const h = new DataView(new ArrayBuffer(44));
  h.setUint32(0, 0x52494646);
  h.setUint32(4, size + 36, true);
  h.setUint32(8, 0x57415645);
  h.setUint32(12, 0x666d7420);
  h.setUint32(16, 16, true);
  h.setUint16(20, 1, true);
  h.setUint16(22, 1, true);
  h.setUint32(24, rate, true);
  h.setUint32(28, rate * 2, true);
  h.setUint16(32, 2, true);
  h.setUint16(34, 16, true);
  h.setUint32(36, 0x64617461);
  h.setUint32(40, size, true);
  return new Blob([h.buffer, ...buffers], { type: "audio/wav" });
}
// Single ordered Qwen stream per turn. Alignment and playback use identical samples.
export class PcmStream {
  private buffers: ArrayBuffer[] = [];
  private size = 0;
  private id = "";
  private segment = 0;
  reset() {
    this.buffers = [];
    this.size = 0;
    this.id = "";
    this.segment = 0;
  }
  discard(id: string, segment: number, skip: boolean) {
    if (!this.id || id !== this.id || segment !== this.segment)
      throw Error("Wrong PCM attempt");
    this.reset();
    this.segment = segment + (skip ? 1 : 0);
  }
  push(m: {
    utterance_id: string;
    segment: number;
    pcm: string;
    offset: number;
    sample_rate: number;
  }) {
    if (
      m.sample_rate !== 24000 ||
      m.segment !== this.segment ||
      !m.utterance_id ||
      (this.id && this.id !== m.utterance_id) ||
      m.offset !== this.size
    )
      throw Error("Out of order PCM");
    const bytes = atob(m.pcm);
    if (!bytes.length || this.size + bytes.length > 48000 * 48)
      throw Error("Invalid PCM length");
    const u = new Uint8Array(bytes.length);
    for (let i = 0; i < bytes.length; i++) u[i] = bytes.charCodeAt(i);
    this.buffers.push(u.buffer);
    this.size += u.length;
    this.id = m.utterance_id;
  }
  wav(id: string, segment: number, duration: number) {
    if (
      !this.id ||
      id !== this.id ||
      segment !== this.segment ||
      this.size % 2 ||
      Math.round(duration * 24000) * 2 !== this.size
    )
      throw Error("Incomplete PCM");
    const blob = monoWav(this.buffers, this.size, 24000);
    this.reset();
    this.segment = segment + 1;
    return blob;
  }
}
