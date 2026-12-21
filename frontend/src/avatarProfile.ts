export type Engine = { id: string; label: string; voices: string[] };
export type Profile = {
  engine: string;
  voices: Record<string, string>;
  persona: string;
};

export function conversationId(id: string, fresh = false) {
  const key = "conversation:" + id;
  const old = localStorage.getItem(key);
  if (!fresh && old && /^[a-f0-9]{32}$/.test(old)) return old;
  const token = Array.from(crypto.getRandomValues(new Uint8Array(16)), (x) =>
    x.toString(16).padStart(2, "0"),
  ).join("");
  localStorage.setItem(key, token);
  return token;
}

export function loadProfile(id: string): Profile {
  const fallback: Profile = { engine: "", voices: {}, persona: "" };
  try {
    const p = JSON.parse(localStorage.getItem("avatarProfile:" + id) || "null");
    if (
      p &&
      typeof p.engine === "string" &&
      p.voices &&
      typeof p.voices === "object" &&
      typeof p.persona === "string"
    )
      return { ...p, persona: p.persona.slice(0, 1600) };
  } catch {
    /* Discard malformed preferences, never the conversation. */
  }
  return fallback;
}

export function selection(id: string, engines: Engine[], profile: Profile) {
  const engine = engines.find((e) => e.id === profile.engine) || engines[0];
  if (!engine) return { engine: "", voices: [], voice: "" };
  const wanted =
    profile.voices[engine.id] ??
    (engine === engines[0] ? localStorage.getItem("speaker:" + id) : null);
  const voice =
    wanted && engine.voices.includes(wanted) ? wanted : engine.voices[0];
  return { engine: engine.id, voices: engine.voices, voice };
}
