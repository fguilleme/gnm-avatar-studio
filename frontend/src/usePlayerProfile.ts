import { useEffect, useRef, useState } from "react";
import { trialKey } from "./trial";
import { legacyProfile, type Engine, type Profile } from "./avatarProfile";
import { natural, type Reactions } from "./reactions";
import { speech } from "./speech";

const defaults: Profile = {
  engine: "",
  voices: {},
  persona: "",
  temperament: "balanced",
  choice: "ani",
  web: "auto",
  head: 1,
  angle: 0,
  subtitles: true,
  fast: true,
  expressive: false,
  reactions: natural,
};
type Snapshot = Profile & { revision: number };
type Status =
  "loading" | "ready" | "saving" | "failed" | "conflict" | "unavailable";

// Talk is keyed by avatar. Finish writes from a previous mount before reading it again.
const writes = new Map<string, Promise<void>>();

export function usePlayerProfile(id: string, engines: Engine[], rx: Reactions) {
  const url = `/api/v1/avatars/${id}/profile`;
  const [profile, set] = useState(defaults);
  const [status, report] = useState<Status>("loading");
  const [attempt, retry] = useState(0);
  const writer = useRef<{
    change: (p: Partial<Profile>) => void;
    flush: () => void;
  } | null>(null);
  const available = engines.length > 0;
  useEffect(() => {
    if (!available) return;
    let mounted = true;
    let version = 0;
    let latest = defaults;
    let dirty = false;
    let conflict = false;
    let timer = 0;
    let inFlight = false;
    const notify = (s: Status) => {
      if (mounted) report(s);
    };
    const read = async (): Promise<Snapshot> => {
      const r = await fetch(url, {
        cache: "no-store",
        signal: AbortSignal.timeout(8000),
      });
      if (!r.ok) throw Error();
      return r.json();
    };
    const put = (value: Profile) =>
      fetch(url, {
        method: "PUT",
        keepalive: true,
        signal: AbortSignal.timeout(10000),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...value, revision: version }),
      });
    async function save() {
      while (dirty) {
        const value = latest;
        try {
          const response = await put(value);
          if (response.status === 409) {
            conflict = true;
            notify("conflict");
            return;
          }
          if (!response.ok) throw Error();
          version = (await response.json()).revision;
          dirty = latest !== value;
        } catch {
          notify("failed");
          return;
        }
      }
      notify("ready");
    }
    function flush() {
      window.clearTimeout(timer);
      if (!dirty || conflict || inFlight) return;
      inFlight = true;
      notify("saving");
      const task = save().finally(() => {
        inFlight = false;
        if (writes.get(id) === task) writes.delete(id);
      });
      writes.set(id, task);
    }
    function change(delta: Partial<Profile>) {
      latest = { ...latest, ...delta };
      set(latest);
      if (trialKey !== null) return;
      dirty = true;
      if (conflict) return;
      notify("saving");
      window.clearTimeout(timer);
      timer = window.setTimeout(flush, 220);
    }
    async function load() {
      notify("loading");
      await writes.get(id);
      let snapshot = await read();
      if (!mounted) return;
      if (trialKey === null && !snapshot.revision) {
        const { profile: local, migrated } = legacyProfile(
          id,
          engines,
          defaults,
        );
        local.reactions = { ...rx.settings };
        const head = speech.settings.head;
        if (Number.isFinite(head) && head >= 0 && head <= 1.75)
          local.head = head;
        // A new browser visiting first must not claim an empty avatar.
        if (JSON.stringify(local) !== JSON.stringify(defaults)) {
          const response = await put(local);
          if (response.status === 409) snapshot = await read();
          else {
            if (!response.ok) throw Error();
            snapshot = await response.json();
            migrated();
          }
        }
      }
      if (!mounted) return;
      const { revision, ...value } = snapshot;
      version = revision;
      latest = value;
      rx.settings = value.reactions;
      speech.settings = { ...speech.settings, head: value.head };
      writer.current = { change, flush };
      set(value);
      notify("ready");
    }
    void load().catch(() => notify("unavailable"));
    const hidden = () => {
      if (document.hidden) flush();
    };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      mounted = false;
      writer.current = null;
      flush();
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", hidden);
    };
    // Reconnecting may refresh the voice catalogue; never reset unsaved edits.
  }, [id, available, rx, attempt, url]);
  return {
    profile,
    status,
    loaded: status !== "loading" && status !== "unavailable",
    updateProfile: (delta: Partial<Profile>) => writer.current?.change(delta),
    flush: () => writer.current?.flush(),
    retry: () =>
      status === "unavailable" ? retry((n) => n + 1) : writer.current?.flush(),
  };
}
