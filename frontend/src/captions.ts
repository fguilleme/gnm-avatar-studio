import type { Track } from "./Lab";

// A response can contain several audio clips. Keep the original text (including
// punctuation and untranslated quotes) and move only its scroll viewport.
export function followCaption(
  el: HTMLParagraphElement,
  audio: HTMLAudioElement,
  active: () => Track | undefined,
  synthesizing: () => boolean,
) {
  const text = el.textContent || "";
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  let finished = false,
    manual = false,
    cursor = 0,
    target = 0;
  let clip: Track | undefined;
  let cues: { time: number; offset: number }[] = [];
  function scroll(top: number) {
    if (manual) return;
    const next = Math.min(el.scrollHeight - el.clientHeight, Math.max(0, top));
    if (next === target) return;
    target = next;
    el.scrollTo({
      top: next,
      behavior: reduced.matches ? "instant" : "smooth",
    });
  }
  function stop() {
    manual = true;
    window.clearTimeout(timer);
  }
  // Text-only replies have no playback clock. Leave time to read the first
  // lines, then advance one whole line at a time until audio takes over.
  function readLine() {
    if (manual || clip || active()) return;
    if (synthesizing()) {
      timer = window.setTimeout(readLine, 500);
      return;
    }
    scroll(target + parseFloat(getComputedStyle(el).lineHeight));
    finished = target + el.clientHeight >= el.scrollHeight;
    if (!finished) timer = window.setTimeout(readLine, 2100);
  }
  let timer = window.setTimeout(readLine, 2800);
  function follow() {
    const d = active();
    if (!d || manual || !el.firstChild) return;
    if (clip !== d) {
      window.clearTimeout(timer);
      finished = false;
      if (!clip) scroll(0);
      clip = d;
      const part = d.text || d.spoken_text || text;
      const start = text.indexOf(part, cursor);
      const base = start < 0 ? cursor : start;
      const words = d.words?.length
        ? d.words
        : Array.from(part.matchAll(/\S+/g), (match) => ({
            text: match[0],
            start: (match.index * d.duration) / part.length,
          }));
      // Match in order so repeated phrases don't jump back to the start.
      // For normalized speech (e.g. numbers), distribute word starts over
      // the original segment instead of replacing its displayed text.
      let from = 0;
      cues = words.map((word, i) => {
        const at = part.indexOf(word.text, from);
        if (at >= 0) from = at + word.text.length;
        return {
          time: word.start,
          offset:
            base +
            (at >= 0 ? at : Math.floor((i * part.length) / words.length)),
        };
      });
      cursor = base + part.length;
    }
    let offset = 0;
    for (const cue of cues) {
      if (cue.time > audio.currentTime) break;
      offset = cue.offset;
    }
    if (!offset || offset >= text.length || el.clientHeight >= el.scrollHeight)
      return;
    const range = document.createRange();
    range.setStart(el.firstChild, offset);
    range.setEnd(el.firstChild, offset + 1);
    const line = parseFloat(getComputedStyle(el).lineHeight);
    const y =
      range.getBoundingClientRect().top -
      el.getBoundingClientRect().top +
      el.scrollTop;
    const row = Math.round(y / line);
    const above = Math.floor((el.clientHeight / line - 1) / 2);
    scroll(Math.max(target, (row - above) * line));
  }
  // Rotation and browser chrome rewrap a finished caption without changing
  // its text. Follow the new bottom unless the reader has taken control.
  const resize = new ResizeObserver(() => {
    if (manual) return;
    if (finished) {
      el.scrollTop = el.scrollHeight;
      target = el.scrollTop;
    } else if (clip) {
      target = 0;
      follow();
    }
  });
  resize.observe(el);
  audio.addEventListener("playing", follow);
  audio.addEventListener("timeupdate", follow);
  el.addEventListener("touchmove", stop, { passive: true });
  el.addEventListener("wheel", stop, { passive: true });
  follow();
  return {
    finish() {
      if (clip) {
        finished = true;
        scroll(el.scrollHeight);
      }
    },
    dispose() {
      stop();
      resize.disconnect();
      audio.removeEventListener("playing", follow);
      audio.removeEventListener("timeupdate", follow);
      el.removeEventListener("touchmove", stop);
      el.removeEventListener("wheel", stop);
    },
  };
}
