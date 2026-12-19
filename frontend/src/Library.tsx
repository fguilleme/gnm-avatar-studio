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
    const label = `« ${entry.name} » (${key.slice(-8)})`;
    if (
      action === "remove" &&
      !window.confirm(
        `Déplacer ${label} dans la corbeille ?\nL’avatar sera retiré de la bibliothèque partagée et sa copie hors ligne sera retirée de ce navigateur. Vous pourrez le restaurer.`,
      )
    )
      return;
    if (
      action === "purge" &&
      !window.confirm(
        `Effacer définitivement ${label} ?\nLe modèle, ses photos et ses textures seront supprimés du serveur. Cette action est irréversible.`,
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
          "makeup",
          "lighting",
          "decor",
          "speech",
          "speaker",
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
          "Copie hors ligne non effacée : vérifiez le cache de ce navigateur.",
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
              title="Déplacer dans la corbeille"
              aria-label={`Supprimer ${a.name}`}
              onClick={() => change(a, "remove")}
            >
              <Trash2 />
            </button>
          </div>
        ))}
        {error && <p role="alert">{error}</p>}
        <details className="trash">
          <summary>Corbeille ({trash.length})</summary>
          {!trash.length && <p>La corbeille est vide.</p>}
          {trash.map((a) => (
            <div key={a.id} className="trash-row">
              <div>
                {a.name} <small>· {a.id.slice(-8)}</small>
              </div>
              <button
                disabled={locked}
                aria-label={`Restaurer ${a.name}`}
                onClick={() => change(a, "restore")}
              >
                <RotateCcw />
                Restaurer
              </button>
              <button
                disabled={locked}
                className="discard"
                title="Effacer définitivement"
                aria-label={`Effacer définitivement ${a.name}`}
                onClick={() => change(a, "purge")}
              >
                <Trash /> Effacer
              </button>
            </div>
          ))}
        </details>
      </section>
    </>
  );
}
