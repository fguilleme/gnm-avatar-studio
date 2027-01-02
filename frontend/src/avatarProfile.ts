import type { Reactions, Temperament } from "./reactions";

export type Engine = { id: string; label: string; voices: string[] };
export type Profile = {
  bust?: import('./playerBust').BustMode;
  engine: string;
  voices: Record<string, string>;
  persona: string;
  temperament: Temperament;
  choice: string;
  web: string;
  head: number;
  angle: number;
  subtitles: boolean;
  fast: boolean;
  expressive: boolean;
  reactions: Reactions["settings"];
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

export function legacyProfile(
  id: string,
  engines: Engine[],
  defaults: Profile,
) {
  const profile = { ...defaults, voices: { ...defaults.voices } };
  const originals = new Map<string, string>();
  const get = (prefix: string) => {
    const key = prefix + ":" + id;
    const value = localStorage.getItem(key);
    if (value !== null) originals.set(key, value);
    return value;
  };
  try {
    const choice = get("llm");
    if (choice && /^(ani|polystrata|ani:[^\x00-\x1f]{1,150})$/.test(choice))
      profile.choice = choice;
    const web = get("web");
    if (web && ["auto", "manual", "off"].includes(web)) profile.web = web;
    // The Lab still owns speaker: and speech: on this device.
    const speaker = localStorage.getItem("speaker:" + id);
    if (speaker && engines[0]?.voices.includes(speaker))
      profile.voices[engines[0].id] = speaker;
    get("reactions");
    const p = JSON.parse(get("avatarProfile") || "null");
    if (typeof p?.persona === "string")
      profile.persona = p.persona.slice(0, 1600);
    for (const key of [
      "qwen",
      "fish",
      "openai",
      "elevenlabs",
      "mistral",
      "remote",
      "default",
    ]) {
      if (p?.engine === key) profile.engine = key;
      const name = p?.voices?.[key];
      if (typeof name === "string" && /^[^\x00-\x1f]{1,128}$/.test(name))
        profile.voices[key] = name;
    }
  } catch {
    // Missing or malformed legacy data must not prevent a server read.
    originals.clear();
  }
  function migrated() {
    try {
      for (const [key, value] of originals)
        if (localStorage.getItem(key) === value) localStorage.removeItem(key);
    } catch {
      /* The server copy is authoritative. */
    }
  }
  return { profile, migrated };
}

export function selection(engines: Engine[], profile: Profile) {
  const engine = engines.find((e) => e.id === profile.engine) || engines[0];
  if (!engine) return { engine: "", voices: [], voice: "" };
  const wanted = profile.voices[engine.id];
  const voice =
    wanted && engine.voices.includes(wanted) ? wanted : engine.voices[0];
  return { engine: engine.id, voices: engine.voices, voice };
}
