import { useRef, useState } from "react";

const slot = "gnm:memory";

export function memoryDevice() {
  try {
    return localStorage.getItem(slot) || undefined;
  } catch {
    return undefined;
  }
}

type Book = {
  revision: number;
  devices: number;
  paused: boolean;
  items: { id: string; text: string; priority: boolean }[];
};

export function PersonalMemory({
  id,
  interrupt,
}: {
  id: string;
  interrupt: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [book, setBook] = useState<Book>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [invite, setInvite] = useState("");
  const [code, setCode] = useState("");
  const [edit, setEdit] = useState("");
  const [text, setText] = useState("");

  async function request(action: string, item?: string) {
    setBusy(true);
    setError("");
    setInvite("");
    try {
      const device = memoryDevice();
      const response = await fetch("/api/v1/memory", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(device ? { "X-GNM-Device": device } : {}),
        },
        body: JSON.stringify({
          avatar: id,
          action,
          item,
          revision: book?.revision,
          text: action === "edit" ? text : undefined,
          code: action === "join" ? code.trim() : undefined,
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        if (response.status === 401 && data.detail === "Device not linked") {
          localStorage.removeItem(slot);
          setBook(undefined);
        }
        throw new Error(
          typeof data.detail === "string" ? data.detail : "Check your input.",
        );
      }
      if (data.device) {
        localStorage.setItem(slot, data.device);
        setCode("");
        return await request("read");
      }
      if (data.deleted) {
        localStorage.removeItem(slot);
        setBook(undefined);
      } else if (data.code) setInvite(data.code);
      else setBook(data);
      setEdit("");
      setText("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Memory unavailable");
    } finally {
      setBusy(false);
    }
  }

  function confirmChange(action: string, question: string, item?: string) {
    if (window.confirm(question)) void request(action, item);
  }

  return (
    <div
      className="talk-model"
      data-help="Gérez les souvenirs personnels de cet avatar sur vos appareils liés."
    >
      <button
        type="button"
        aria-haspopup="dialog"
        data-help="Ouvrez les souvenirs personnels de cet avatar."
        disabled={busy}
        onClick={() => {
          interrupt();
          setError("");
          setBook(undefined);
          dialog.current?.showModal();
          if (memoryDevice()) void request("read");
        }}
      >
        Personal memory
      </button>
      <span>
        {memoryDevice()
          ? "Personal profile linked"
          : "Optional · private to linked devices"}
      </span>
      <dialog
        className="persona-dialog memory-dialog"
        ref={dialog}
        aria-label="Personal memory"
        data-help="Consultez, corrigez ou supprimez les souvenirs de cet avatar."
        onClose={() => {
          setInvite("");
          setCode("");
          setText("");
          setEdit("");
          setBook(undefined);
        }}
      >
        <div className="persona-title">
          <strong>Personal memory</strong>
          <button
            type="button"
            data-help="Fermez la gestion de la mémoire personnelle."
            onClick={() => dialog.current?.close()}
          >
            Done
          </button>
        </div>
        <fieldset
          disabled={busy}
          data-help="Les actions de mémoire sont désactivées pendant la mise à jour."
        >
          <p>
            Local PolyStrata remembers facts, preferences and projects
            automatically for each avatar, even after New conversation. Say
            “Remember that…” to give a fact priority.
          </p>
          {!book ? (
            memoryDevice() ? (
              <button
                type="button"
                data-help="Rechargez les souvenirs enregistrés pour cet avatar."
                onClick={() => request("read")}
              >
                Refresh
              </button>
            ) : (
              <>
                <p>
                  Create a profile once, then link your other devices. Use a
                  private browser profile. Anyone with access to it can manage
                  your memories. Remote voices receive spoken replies.
                </p>
                <button
                  type="button"
                  data-help="Créez un profil personnel privé pour mémoriser vos faits."
                  onClick={() => request("create")}
                >
                  Create personal profile
                </button>
                <h4>Already have a profile?</h4>
                <input
                  aria-label="Pairing code"
                  placeholder="Pairing code"
                  value={code}
                  autoComplete="off"
                  maxLength={32}
                  data-help="Saisissez le code privé reçu pour associer cet appareil."
                  onChange={(e) => setCode(e.target.value)}
                />
                <button
                  type="button"
                  data-help="Associez cet appareil au profil avec le code saisi."
                  disabled={!code.trim()}
                  onClick={() => request("join")}
                >
                  Join profile
                </button>
              </>
            )
          ) : (
            <>
              <div className="memory-actions">
                <button
                  type="button"
                  data-help="Rechargez les souvenirs enregistrés pour cet avatar."
                  onClick={() => request("read")}
                >
                  Refresh
                </button>
                <button
                  type="button"
                  data-help={
                    book.paused
                      ? "Reprenez l’ajout automatique de souvenirs."
                      : "Mettez en pause l’ajout automatique de souvenirs."
                  }
                  onClick={() => request("pause")}
                >
                  {book.paused ? "Resume memory" : "Pause memory"}
                </button>
              </div>
              <h4>
                This avatar · {book.paused ? "Paused" : "Automatic"} ·{" "}
                {book.items.length}/32
              </h4>
              <p>
                Editing, forgetting or pausing clears this avatar’s linked
                chats. Priority facts stay when the list is full.
              </p>
              {!book.items.length && <p>No memories yet.</p>}
              {book.items.map((entry) => (
                <div
                  className="memory-entry"
                  key={entry.id}
                  data-help="Gérez ce souvenir enregistré pour l’avatar."
                >
                  {edit === entry.id ? (
                    <>
                      <textarea
                        aria-label="Correct memory"
                        maxLength={180}
                        value={text}
                        data-help="Corrigez le texte de ce souvenir avant de l’enregistrer."
                        onChange={(e) => setText(e.target.value)}
                      />
                      <div className="memory-actions">
                        <button
                          type="button"
                          data-help="Enregistrez la correction de ce souvenir."
                          disabled={!text.trim()}
                          onClick={() => request("edit", entry.id)}
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          data-help="Annulez la correction en cours."
                          onClick={() => setEdit("")}
                        >
                          Cancel
                        </button>
                      </div>
                    </>
                  ) : (
                    <>
                      {entry.priority && <b>Priority</b>}
                      <p>{entry.text}</p>
                      <div className="memory-actions">
                        <button
                          type="button"
                          data-help={
                            entry.priority
                              ? "Retirez la priorité de ce souvenir."
                              : "Marquez ce souvenir comme prioritaire."
                          }
                          onClick={() => request("pin", entry.id)}
                        >
                          {entry.priority ? "Unpin" : "Prioritize"}
                        </button>
                        <button
                          type="button"
                          data-help="Ouvrez ce souvenir pour corriger son texte."
                          onClick={() => {
                            setEdit(entry.id);
                            setText(entry.text);
                          }}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          data-help="Oubliez ce souvenir et effacez les conversations liées."
                          onClick={() =>
                            confirmChange(
                              "forget",
                              "Forget this fact and clear this avatar’s linked chats?",
                              entry.id,
                            )
                          }
                        >
                          Forget
                        </button>
                      </div>
                    </>
                  )}
                </div>
              ))}
              {!!book.items.length && (
                <button
                  type="button"
                  data-help="Effacez tous les souvenirs de cet avatar et ses conversations liées."
                  onClick={() =>
                    confirmChange(
                      "clear",
                      "Clear all memories and linked chats for this avatar?",
                    )
                  }
                >
                  Clear avatar memory
                </button>
              )}
              <h4>
                {book.devices} linked{" "}
                {book.devices === 1 ? "device" : "devices"}
              </h4>
              <p>
                Linking gives access to all avatars in this personal profile,
                not to other devices’ chat transcripts.
              </p>
              <button
                type="button"
                data-help="Générez un code temporaire pour lier un autre appareil."
                onClick={() => request("invite")}
              >
                Link another device
              </button>
              {invite && (
                <p>
                  Enter this once within 5 minutes on your other device:{" "}
                  <output>{invite}</output>
                </p>
              )}
              {(book.devices > 1 || invite) && (
                <button
                  type="button"
                  data-help="Révoquez les autres appareils et leurs codes d’association."
                  onClick={() =>
                    confirmChange(
                      "revoke",
                      "Revoke other devices and any pairing code?",
                    )
                  }
                >
                  Revoke other devices
                </button>
              )}
              <button
                type="button"
                data-help="Supprimez le profil personnel et tous ses souvenirs."
                onClick={() =>
                  confirmChange(
                    "delete",
                    "Delete all personal memories and linked chats for every avatar on all devices? This cannot be undone.",
                  )
                }
              >
                Delete personal profile
              </button>
            </>
          )}
        </fieldset>
        <span role="status">{busy ? "Updating…" : error}</span>
      </dialog>
    </div>
  );
}