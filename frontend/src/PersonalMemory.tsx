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
    <div className="talk-model">
      <button
        type="button"
        aria-haspopup="dialog"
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
          <button type="button" onClick={() => dialog.current?.close()}>
            Done
          </button>
        </div>
        <fieldset disabled={busy}>
          <p>
            Local PolyStrata remembers facts, preferences and projects
            automatically for each avatar, even after New conversation. Say
            “Remember that…” to give a fact priority.
          </p>
          {!book ? (
            memoryDevice() ? (
              <button type="button" onClick={() => request("read")}>
                Refresh
              </button>
            ) : (
              <>
                <p>
                  Create a profile once, then link your other devices. Use a
                  private browser profile. Anyone with access to it can manage
                  your memories. Remote voices receive spoken replies.
                </p>
                <button type="button" onClick={() => request("create")}>
                  Create personal profile
                </button>
                <h4>Already have a profile?</h4>
                <input
                  aria-label="Pairing code"
                  placeholder="Pairing code"
                  value={code}
                  autoComplete="off"
                  maxLength={32}
                  onChange={(e) => setCode(e.target.value)}
                />
                <button
                  type="button"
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
                <button type="button" onClick={() => request("read")}>
                  Refresh
                </button>
                <button type="button" onClick={() => request("pause")}>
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
                <div className="memory-entry" key={entry.id}>
                  {edit === entry.id ? (
                    <>
                      <textarea
                        aria-label="Correct memory"
                        maxLength={180}
                        value={text}
                        onChange={(e) => setText(e.target.value)}
                      />
                      <div className="memory-actions">
                        <button
                          type="button"
                          disabled={!text.trim()}
                          onClick={() => request("edit", entry.id)}
                        >
                          Save
                        </button>
                        <button type="button" onClick={() => setEdit("")}>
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
                          onClick={() => request("pin", entry.id)}
                        >
                          {entry.priority ? "Unpin" : "Prioritize"}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEdit(entry.id);
                            setText(entry.text);
                          }}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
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
              <button type="button" onClick={() => request("invite")}>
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
