import { useEffect, useState, lazy, Suspense, useRef } from "react";
import { installGuide } from "./guide";
import { Reactions } from "./reactions";
import { createRoot } from "react-dom/client";
import { Scenery } from "./Scenery";
import { Image as Picture, Maximize, SlidersHorizontal } from "lucide-react";
import { Stage, defaults, url, type View } from "./Stage";
import { initial, apply, Command } from "./motion";
import "@fontsource/inter/latin-400.css";
import "@fontsource/inter/latin-600.css";
import "./studio.css";

import { trialKey, readTrial, unavailable } from './trial';
import { face, playerLook, chooseLook, type SharedLook } from "./appearance";
import { speech } from "./speech";

const Studio = lazy(() => import("./Studio"));
// Legacy workers cache /player regardless of its query string. A top-level
// /index.html?player=1 entry starts this release without activating Studio.
// Canonicalize in place: navigating again could re-enter the old worker.
if (window.top === window && location.pathname === "/index.html") {
  const entry = new URL(location.href);
  if (entry.searchParams.get("player") === "1") {
    entry.searchParams.delete("player");
    entry.pathname = "/player";
    history.replaceState(history.state, "", entry);
  }
}
const player = location.pathname === "/player";
const Talk=lazy(()=>import('./Talk'));
const playerQuery = new URLSearchParams(location.search);
const talking = player && playerQuery.get('talk') === '1';
function conversationLink(id: string) {
  const query = new URLSearchParams({ talk: '1', id });
  const bust = playerQuery.get('bust');
  if (playerQuery.get('id') === id && bust && ['adaptive', 'classic', 'portrait', 'natural', 'off'].includes(bust))
    query.set('bust', bust);
  return '/player?' + query;
}
const demo=talking&&new URLSearchParams(location.search).get('demo')==='1';
const ReactionDemo=lazy(()=>import('./ReactionDemo'));
export type Avatar = {
  bust?: import('./playerBust').BustMode | null;
  id: string;
  name: string;
  coverage: number;
  fit_seconds: number;
  hair_fit?: { style: string; color: string; settings?: Partial<View["hair"]> };
  makeup?: View["makeup"];
  look?: SharedLook;
  morphology?: Record<string, number>;
  fit_metrics?: { mode: string; views: number };
  diagnostics?: number;
  observed_hair?: number;
  observed_iris?: boolean;
};
export function fullscreen() {
  if (document.fullscreenElement) document.exitFullscreen();
  else if (document.querySelector("main")?.requestFullscreen)
    document.querySelector("main")!.requestFullscreen();
  else document.body.classList.toggle("expand");
}
export async function api(path: string, options?: RequestInit) {
  const r = await fetch("/api/v1/" + path, options);
  const data = await r.json();
  if (!r.ok) throw Error(data.detail || "Request failed");
  return data;
}
function App() {
  const [rx] = useState(()=>new Reactions());
  const [id, select] = useState(""),
    [list, setList] = useState<Avatar[]>([]),
    [auth, setAuth] = useState(false),
    [err, error] = useState(""),
    [pose, setPose] = useState({ ...initial, idle: player }),
    [view, setView] = useState(defaults),
    [names, onNames] = useState<string[]>([]),
    [online, setOnline] = useState(false);
  const selected = useRef(id);
  selected.current = id;
  function choose(i: string, source = list) {
    if (i === id && source === list) return;
    if(i!==id&&talking)rx.configure(i);
    select(i);
    const avatar = source.find((item) => item.id === i);
    const look = player ? playerLook(i, avatar) : chooseLook(i, avatar);
    const { hair, makeup, light } = look;
    const panels = face(i, look, talking && !demo, new URLSearchParams(location.search));
    setView(v => ({
      ...v, hair, makeup, light, ...panels, preview: undefined, bust: avatar?.bust ?? 'default',
      rigRevision: avatar ? avatar.look?.revision ?? 0 : undefined,
    }));
    if (i) localStorage.setItem("current", i);
    else localStorage.removeItem("current");
  }
  function removed(key: string) {
    const remaining = list.filter((a) => a.id !== key);
    setList(remaining);
    if (id === key) choose(remaining[0]?.id || "", remaining);
    const link = new URL(location.href);
    if (link.searchParams.get("id") === key) {
      link.searchParams.delete("id");
      history.replaceState(history.state, "", link);
    }
  }
  async function refresh(next?: string) {
    const params = new URLSearchParams(location.search);
    const handoff = player && trialKey === null && params.has("revision");
    if (!handoff && trialKey===null && player && !navigator.onLine && localStorage.pin) {
      choose(localStorage.pin);
      return;
    }
    try {
      const a: Avatar[] = player
        ? await api("avatars", { signal: AbortSignal.timeout(12000) }).catch(async (e) => {
            if (String(e).includes("Sign in")) throw e;
            await new Promise((resolve) => setTimeout(resolve, 650));
            return api("avatars", { signal: AbortSignal.timeout(12000) });
          })
        : await api("avatars");
      if(trialKey!==null){
        const key=new URLSearchParams(location.search).get('id');
        const avatar=a.find(x=>x.id===key);
        if(!talking||demo||!avatar)throw Error(unavailable);
        const snapshot=await readTrial(avatar.id);
        rx.configure(avatar.id);
        setList([avatar]); select(avatar.id); setView({...defaults,...snapshot});
        setAuth(false); error(''); return;
      }
      if (handoff) {
        const requested = a.find(item => item.id === params.get("id"));
        if (!requested || (requested.look?.revision ?? 0) < Number(params.get("revision")))
          throw Error("Saved revision unavailable. Reconnect and retry.");
      }
      setList(a);
      const current = localStorage.getItem("current");
      const desired = next || new URLSearchParams(location.search).get("id") || current;
      choose(a.find((x) => x.id === desired)?.id ||
        (demo && a.find((x) => x.id === current)?.id) || a[0]?.id || "", a);
      setAuth(false);
      error("");
    } catch (e) {
      if (String(e).includes("Sign in")) setAuth(true);
      else if(trialKey!==null){setAuth(false);error(unavailable)}
      else if (!handoff && player && localStorage.pin) choose(localStorage.pin);
      else error(String(e));
    }
  }
  // An existing Player may outlive several Studio saves. Read a complete
  // server snapshot, never the device draft. Trial tabs own a frozen blob.
  useEffect(() => {
    if (!id || !player || demo || trialKey !== null) return;
    const key = "lookRevision:" + id;
    const controller = new AbortController();
    let newest = view.rigRevision ?? 0;
    async function sync() {
      const revision = Number(localStorage.getItem(key));
      if (revision <= newest || !navigator.onLine) return;
      try {
        const avatars: Avatar[] = await api("avatars", { signal: controller.signal, cache: "no-store" });
        const saved = avatars.find(a => a.id === id)?.look;
        if (controller.signal.aborted || !saved || saved.revision < revision || saved.revision <= newest) return;
        newest = saved.revision;
        setList(avatars);
        choose(id, avatars);
      } catch { /* Leave the current rig intact; retry on focus. */ }
    }
    const changed = (event: StorageEvent) => { if (event.key === key) void sync(); };
    window.addEventListener("storage", changed);
    window.addEventListener("pageshow", sync);
    window.addEventListener("focus", sync);
    void sync();
    return () => {
      controller.abort();
      window.removeEventListener("storage", changed);
      window.removeEventListener("pageshow", sync);
      window.removeEventListener("focus", sync);
    };
  }, [id, view.rigRevision]);
  useEffect(() => {
    const bind = (e: Event) => {
      const { clip, audio } = (e as CustomEvent).detail;
      speech.bind(clip, audio);
    };
    window.addEventListener("gnm-audio", bind);
    refresh();
    if ("serviceWorker" in navigator)
      navigator.serviceWorker.register("/sw.js").catch((e) => error(String(e)));
    return () => window.removeEventListener("gnm-audio", bind);
  }, []);
  useEffect(() => {
    if (auth||demo) return;
    let stopped = false,
      s: WebSocket,
      retry = 0,
      timers: number[] = [];
    function connect() {
      if (stopped) return;
      if (!navigator.onLine) {
        retry = window.setTimeout(connect, 2500);
        return;
      }
      s = new WebSocket(
        (location.protocol === "https:" ? "wss://" : "ws://") +
          location.host +
          "/api/v1/control",
      );
      s.onopen = () => setOnline(true);
      s.onclose = () => {
        setOnline(false);
        if (!stopped) retry = window.setTimeout(connect, 2500);
      };
      s.onmessage = (e) => {
        const msg = JSON.parse(e.data);
        if (msg.type === "visemes") {
          speech.load(msg);
          return;
        }
        const c: Command = msg;
        if (["ack", "error"].includes(c.type)) return;
        timers.forEach(clearTimeout);
        timers = [];
        window.dispatchEvent(new Event("remote-control"));
        const steps = c.type === "sequence" ? c.steps : [c];
        let delay = 0;
        for (const step of steps) {
          timers.push(
            window.setTimeout(() => setPose((p) => apply(p, step)), delay),
          );
          delay += step.transition_ms + (step.duration_ms || 0);
        }
        const last = steps[steps.length - 1];
        if (last.duration_ms)
          timers.push(
            window.setTimeout(
              () =>
                setPose({
                  ...initial,
                  transition: last.transition_ms,
                  idle: player,
                }),
              delay,
            ),
          );
      };
    }
    connect();
    return () => {
      stopped = true;
      s?.close();
      clearTimeout(retry);
      timers.forEach(clearTimeout);
    };
  }, [auth]);
  if (auth)
    return (
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await api("session", {
              method: "POST",
              headers: {
                Authorization:
                  "Bearer " + new FormData(e.currentTarget).get("token"),
              },
            });
            refresh();
          } catch {
            error("Access denied");
          }
        }}
      >
        <h2>GNM Studio</h2>
        <input data-help="Saisissez le jeton du serveur." name="token" type="password" placeholder="Studio access token" />
        <button data-help="Vérifie le jeton pour ouvrir cette session.">Unlock</button>
        {err}
      </form>
    );
  if(trialKey!==null&&!id)return <main className="player"><div className="empty" role={err?'alert':'status'}>{err||'Opening draft…'}</div></main>;
  const stage = (
    <Stage player={player} rx={talking?rx:undefined} {...{ id, pose, view, onNames }}>
      {player && id && <Scenery key={id} id={id} />}
    </Stage>
  );
  return (
    <>
      {err && <div role="alert">{err}
        {player && !id && <button data-help="Recharge la liste des avatars après un échec." onClick={() => { error(""); refresh(); }}>Retry</button>}
      </div>}
      {player ? (
        <main className="player">
          {stage}
          {talking&&id&&<Suspense>{demo?<ReactionDemo rx={rx} id={id} name={list.find(x=>x.id===id)?.name||id}/>:<Talk key={id} rx={rx} {...{id,list,choose,setPose,view}} update={setView}/>}</Suspense>}
          <nav className={talking?'inTalk':''}>
            {!talking&&<a data-help="Passe à la conversation avec cet avatar." href={conversationLink(id)}>Conversation</a>}
            {id && <button data-help="Choisissez le décor derrière le personnage." aria-label="Background" title="Background" popoverTarget="decors"><Picture /></button>}
            {view.trial?<button data-help="Ferme la fenêtre d’essai du brouillon." onClick={()=>window.close()}>Close draft</button>:<a data-help="Revient au Studio pour modifier les avatars." href="/" title="Studio">
              <SlidersHorizontal />
            </a>}
            <button data-help="Active ou quitte le plein écran si le navigateur le permet." onClick={fullscreen}>
              <Maximize />
            </button>
          </nav>
        </main>
      ) : (
        <Suspense>
          <Studio
            {...{
              stage,
              id,
              choose,
              list,
              pose,
              setPose,
              view,
              setView,
              names,
              online,
              removed,
              refresh,
              onBustSaved: (key: string, bust: NonNullable<Avatar['bust']>) =>
                setList(items => items.map(a => a.id === key ? { ...a, bust } : a)),
              onRenamed: ({ id, name }: Pick<Avatar, "id" | "name">) => setList(items =>
                items.map(a => a.id === id ? { ...a, name } : a)),
              onSaved: (key: string, look: SharedLook) => {
                setView(v => selected.current === key ? { ...v, rigRevision: look.revision } : v);
                setList(items => items.map(a => a.id === key && (a.look?.revision ?? 0) < look.revision
                  ? { ...a, look, morphology: look.morphology ?? a.morphology } : a));
              },
            }}
          />
        </Suspense>
      )}
    </>
  );
}
installGuide();
createRoot(document.getElementById("root")!).render(<App />);
