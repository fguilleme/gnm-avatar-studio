import { useEffect, useState } from "react";
import { Trash2, RotateCcw, Trash } from "lucide-react";
import { api, type Avatar } from "./main";
import { url } from "./Stage";

type Entry = Pick<Avatar, "name" | "id">;

export default function Library({
  list,
  id,
  choose,
  disabled,
  removed,
  refresh,
}: {
  list: Avatar[];
  id: string;
  choose: (key: string) => void;
  disabled: boolean;
  removed: (key: string) => void;
  refresh: (key: string) => Promise<void>;
}) {
  const [trash, setTrash] = useState<Entry[]>([]),
    [pending, setPending] = useState(false),
    [error, setError] = useState("");
  const locked = pending || disabled;
  useEffect(() => {
    const controller = new AbortController();
    api("trash", { signal: controller.signal })
      .then(setTrash)
      .catch((e) => {
        if (!controller.signal.aborted) setError(String(e));
      });
    return () => controller.abort();
  }, [list]);

  async function change(entry: Entry, action: "remove" | "restore" | "purge") {
    if (locked) return;
    const key = entry.id;
    const label = `“${entry.name}” (${key.slice(-8)})`;
    if (
      action === "remove" &&
      !window.confirm(
        `Move ${label} to the trash?\nThis removes the avatar from the shared library and its offline copy from this browser. You can restore the avatar later.`,
      )
    )
      return;
    if (
      action === "purge" &&
      !window.confirm(
        `Permanently delete ${label}?\nThis will delete the model, photos and textures from the server. You cannot undo this action.`,
      )
    )
      return;
    setPending(true);
    setError("");
    try {
      if (action === "restore") {
        await api(`trash/${key}/restore`, { method: "POST" });
        await refresh(key);
        return;
      }
      await api(`${action === "remove" ? "avatars" : "trash"}/${key}`, {
        method: "DELETE",
      });
      if (action === "purge") {
        setTrash((items) => items.filter((a) => a.id !== key));
        for (const prefix of [
          "groom",
          "lookRevision",
          "lookDirty",
          "lookDraft",
          "makeup",
          "lighting",
          "decor",
          "speech",
          "speaker",
          "avatarProfile",
          "conversation",
          "llm",
          "web",
        ])
          localStorage.removeItem(`${prefix}:${key}`);
      }
      if (localStorage.pin === key) localStorage.removeItem("pin");
      try {
        if ("caches" in window)
          await (
            await caches.open("gnm-pinned")
          ).delete(url(key) + "avatar.glb");
      } catch {
        setError(
          "Could not remove the offline copy. Check this browser’s cache.",
        );
      }
      if (action === "remove") removed(key);
    } catch (e) {
      setError(String(e));
    } finally {
      setPending(false);
    }
  }
  return (
    <>
      <h3>
        Library <small>{list.length}</small>
      </h3>
      <section className="library" aria-busy={pending}>
        {list.map((a) => (
          <div key={a.id} className="library-row">
            <button
              aria-label={a.name}
              title={a.name}
              disabled={pending}
              className={"item " + (id === a.id ? "active" : "")}
              onClick={() => choose(a.id)}
            >
              <img alt="" src={url(a.id) + "portrait.png"} />
              <div>
                {a.name}
                <small>V4 · {a.fit_seconds.toFixed(1)} s</small>
              </div>
            </button>
            <button
              className="discard"
              disabled={locked}
              title="Move to trash"
              aria-label={`Remove ${a.name}`}
              onClick={() => change(a, "remove")}
            >
              <Trash2 />
            </button>
          </div>
        ))}
        {error && <p role="alert">{error}</p>}
        <details className="trash">
          <summary>Trash ({trash.length})</summary>
          {!trash.length && <p>The trash is empty.</p>}
          {trash.map((a) => (
            <div key={a.id} className="trash-row">
              <div>
                {a.name} <small>· {a.id.slice(-8)}</small>
              </div>
              <button
                disabled={locked}
                aria-label={`Restore ${a.name}`}
                onClick={() => change(a, "restore")}
              >
                <RotateCcw />
                Restore
              </button>
              <button
                disabled={locked}
                className="discard"
                title="Permanently delete"
                aria-label={`Permanently delete ${a.name}`}
                onClick={() => change(a, "purge")}
              >
                <Trash /> Delete
              </button>
            </div>
          ))}
        </details>
      </section>
    </>
  );
}
