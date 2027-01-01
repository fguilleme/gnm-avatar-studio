import { useEffect, useState } from "react";
import { Check, Pencil, Trash2, RotateCcw, Trash, X } from "lucide-react";
import { api, type Avatar } from "./main";
import { url } from "./Stage";

type Entry = Pick<Avatar, "name" | "id">;

export default function Library({
  list,
  id,
  choose,
  disabled,
  removed,
  onRenamed,
  refresh,
}: {
  list: Avatar[];
  id: string;
  choose: (key: string) => void;
  disabled: boolean;
  removed: (key: string) => void;
  onRenamed: (entry: Entry) => void;
  refresh: (key: string) => Promise<void>;
}) {
  const [trash, setTrash] = useState<Entry[]>([]),
    [editing, setEditing] = useState(""),
    [draft, setDraft] = useState(""),
    [pending, setPending] = useState(false),
    [error, setError] = useState("");
  const locked = pending || disabled || !!editing;

  function cancelRename() {
    setEditing("");
    setError("");
  }

  async function rename(entry: Entry) {
    const name = draft.trim();
    if (!name || pending || disabled) return;
    if (name === entry.name) return cancelRename();
    setPending(true);
    setError("");
    try {
      const saved: Entry = await api(`avatars/${entry.id}/name`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, previous_name: entry.name }),
      });
      onRenamed(saved);
      setEditing("");
    } catch (e) {
      setError(String(e));
    } finally {
      setPending(false);
    }
  }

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
        sessionStorage.removeItem("failedLook:"+key);
        for (const prefix of [
          "groom",
          "lookRevision",
          "lookDirty", "eyes", "mouth", "skin", "eyesRevision", "mouthRevision", "skinRevision",
          "lookDraft",
          "savedLook",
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
        <div className="library-list">
          {list.map((a) => (
            <div key={a.id} className="library-row">
              <button
                data-help="Charge ce portrait et son apparence dans le Studio." aria-label={a.name}
                title={a.name}
                disabled={pending || !!editing}
                className={"item " + (id === a.id ? "active" : "")}
                onClick={() => choose(a.id)}
              >
                <img alt="" src={url(a.id) + "portrait.png"} />
                <div>
                  {a.name}
                </div>
              </button>
              <button
                className="rename"
                disabled={locked}
                data-help="Ouvre le champ pour renommer cet avatar." title="Rename"
                aria-label={`Rename ${a.name}`}
                onClick={() => {
                  setError("");
                  setDraft(a.name);
                  setEditing(a.id);
                }}
              >
                <Pencil />
              </button>
              <button
                className="discard"
                disabled={locked}
                data-help="Place cet avatar dans la corbeille. Vous pourrez le restaurer." title="Move to trash"
                aria-label={`Remove ${a.name}`}
                onClick={() => change(a, "remove")}
              >
                <Trash2 />
              </button>
              {editing === a.id && (
                <form
                  className="rename-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void rename(a);
                  }}
                >
                  <input
                    data-help="Saisissez le nouveau nom affiché dans la bibliothèque." aria-label="Avatar name"
                    autoFocus
                    autoComplete="off"
                    enterKeyHint="done"
                    maxLength={50}
                    disabled={pending}
                    value={draft}
                    onFocus={(e) => e.currentTarget.select()}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Escape" && !e.nativeEvent.isComposing)
                        cancelRename();
                    }}
                  />
                  <button
                    type="submit"
                    data-help="Enregistre ce nom sans changer le portrait." title="Save name"
                    aria-label="Save name"
                    disabled={pending || disabled || !draft.trim()}
                  >
                    <Check />
                  </button>
                  <button
                    type="button"
                    data-help="Abandonne le changement de nom." title="Cancel"
                    aria-label="Cancel rename"
                    disabled={pending}
                    onClick={cancelRename}
                  >
                    <X />
                  </button>
                  {error && <p role="alert">{error}</p>}
                </form>
              )}
            </div>
          ))}
        </div>
        {!editing && error && <p role="alert">{error}</p>}
        <details className="trash">
          <summary data-help="Affiche ou masque les avatars retirés pour les restaurer ou les supprimer.">Trash ({trash.length})</summary>
          {!trash.length && <p>The trash is empty.</p>}
          {trash.map((a) => (
            <div key={a.id} className="trash-row">
              <div>
                {a.name} <small>· {a.id.slice(-8)}</small>
              </div>
              <button
                disabled={locked}
                data-help="Replace cet avatar dans la bibliothèque." aria-label={`Restore ${a.name}`}
                onClick={() => change(a, "restore")}
              >
                <RotateCcw />
                Restore
              </button>
              <button
                disabled={locked}
                className="discard"
                data-help="Supprime définitivement cet avatar de la corbeille. Action irréversible." title="Permanently delete"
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