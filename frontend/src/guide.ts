import "./guide.css";

const controls =
  "button,input,textarea,select,summary,a[href],label,[role=button],[role=slider],[data-help]";
function target(node: EventTarget | null) {
  const e =
    node instanceof Element ? node.closest<HTMLElement>(controls) : null;
  return e instanceof HTMLLabelElement && !e.dataset.help ? e.control || e : e;
}
function description(e: HTMLElement) {
  const text = e.closest<HTMLElement>("[data-help]")?.dataset.help;
  if (!text) return "";
  const dial = e.closest("[data-param]");
  const action = !dial
    ? ""
    : e.matches('[aria-label^="Decrease "]')
      ? "Diminue d’un cran. "
      : e.matches('[aria-label^="Increase "]')
        ? "Augmente d’un cran. "
        : e.matches("button")
          ? "Réinitialise ce seul réglage. "
          : e.matches("[role=spinbutton]")
            ? "Saisissez une valeur puis validez avec Entrée. "
            : "";
  return (
    action +
    text +
    (e.matches(":disabled") ? " Indisponible dans cet état." : "")
  );
}
export function installGuide() {
  const key = document.createElement("button"),
    tip = document.createElement("div");
  key.type = "button";
  key.id = "gnm-guide";
  key.textContent = "?";
  key.lang = tip.lang = "fr";
  key.setAttribute("aria-label", "Aide : explorer sans activer");
  key.setAttribute("aria-pressed", "false");
  tip.id = "gnm-tip";
  tip.role = "tooltip";
  tip.setAttribute("aria-live", "polite");
  tip.hidden = true;
  let active = false,
    current: HTMLElement | null = null,
    timer = 0,
    frame = 0;
  function clear() {
    clearTimeout(timer);
    tip.hidden = true;
    if (current) {
      const ids = current
        .getAttribute("aria-describedby")
        ?.split(/\s+/)
        .filter((x) => x && x !== tip.id);
      if (ids?.length) current.setAttribute("aria-describedby", ids.join(" "));
      else current.removeAttribute("aria-describedby");
      current = null;
    }
  }
  function show(e: HTMLElement) {
    clear();
    const text =
      e === key
        ? active
          ? "Touchez une commande pour lire son aide sans l’activer. Quittez avec × ou Échap."
          : "Activez l’aide pour explorer les commandes sans modifier leurs valeurs."
        : description(e);
    if (!text || !e.isConnected) return;
    current = e;
    tip.textContent = text;
    tip.hidden = false;
    e.setAttribute(
      "aria-describedby",
      [e.getAttribute("aria-describedby") || "", tip.id].join(" ").trim(),
    );
    const r = e.getBoundingClientRect(),
      w = tip.offsetWidth,
      h = tip.offsetHeight;
    let y = r.bottom + h + 12 < innerHeight ? r.bottom + 8 : r.top - h - 8;
    const k = key.getBoundingClientRect();
    if (
      e !== key &&
      y < k.bottom &&
      y + h > k.top &&
      r.left + (r.width + w) / 2 > k.left
    ) {
      y = k.bottom + h + 12 < innerHeight ? k.bottom + 6 : k.top - h - 6;
    }
    tip.style.top = Math.max(6, Math.min(innerHeight - h - 6, y)) + "px";
    tip.style.left =
      Math.max(6, Math.min(innerWidth - w - 6, r.left + (r.width - w) / 2)) +
      "px";
  }
  function toggle() {
    active = !active;
    key.textContent = active ? "×" : "?";
    key.setAttribute("aria-pressed", String(active));
    key.setAttribute(
      "aria-label",
      active ? "Quitter l’aide" : "Aide : explorer sans activer",
    );
    if (active) show(key);
    else clear();
  }
  key.onclick = toggle;
  // Stay inside the native top layer, including nested modal editors.
  function layout() {
    frame = 0;
    const host =
      Array.from(document.querySelectorAll("dialog[open],:popover-open")).at(
        -1,
      ) ||
      document.fullscreenElement ||
      document.body;
    if (key.parentNode !== host) {
      clear();
      host.append(key, tip);
    }
    if (current && !current.getClientRects().length) clear();
    if (!active) {
      const x = innerWidth - 31;
      for (const y of [0.35, 0.5, 0.65, 0.25, 0.75, 0.15, 0.85]) {
        const cy = Math.round(innerHeight * y);
        if (
          [-18, 0, 18].every((dy) =>
            [-18, 18].every(
              (dx) =>
                !document
                  .elementsFromPoint(x + dx, cy + dy)
                  .some(
                    (el) =>
                      el !== key &&
                      el.matches(controls) &&
                      !el.matches("canvas"),
                  ),
            ),
          )
        ) {
          key.style.top = cy - 23 + "px";
          break;
        }
      }
    }
  }
  function schedule() {
    if (!frame) frame = requestAnimationFrame(layout);
  }
  layout();
  new MutationObserver((records) => {
    if (
      records.some(
        (r) =>
          r.type === "attributes" ||
          [...Array.from(r.addedNodes), ...Array.from(r.removedNodes)].some(
            (n) => n instanceof Element,
          ),
      )
    )
      schedule();
  }).observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["open", "hidden"],
  });
  document.addEventListener("toggle", schedule, true);
  document.addEventListener("fullscreenchange", schedule);
  window.addEventListener("resize", schedule);
  window.addEventListener(
    "scroll",
    () => {
      clear();
      schedule();
    },
    true,
  );
  window.addEventListener(
    "pointerover",
    (ev) => {
      if (ev.pointerType !== "mouse" || ev.buttons || active) return;
      const e = target(ev.target);
      if (!e || e.matches("canvas")) return;
      clear();
      timer = window.setTimeout(() => show(e), 450);
    },
    true,
  );
  window.addEventListener(
    "pointerout",
    (ev) => {
      if (
        !active &&
        ev.pointerType === "mouse" &&
        target(ev.target) !== target(ev.relatedTarget)
      )
        clear();
    },
    true,
  );
  window.addEventListener(
    "focusin",
    (ev) => {
      const e = target(ev.target);
      if (e && (active || e.matches(":focus-visible"))) show(e);
    },
    true,
  );
  window.addEventListener("focusout", clear, true);
  window.addEventListener(
    "keydown",
    (ev) => {
      if (ev.key === "Escape" && (active || current)) {
        if (active) {
          ev.preventDefault();
          ev.stopImmediatePropagation();
        }
        if (active) toggle();
        else clear();
        return;
      }
      if (!active || ev.key === "Tab") return;
      if (ev.target === key && (ev.key === "Enter" || ev.key === " ")) {
        ev.stopImmediatePropagation();
        return;
      }
      if (ev.metaKey || ev.ctrlKey) {
        // Do not forward application shortcuts (undo, redo, save) during inspection.
        ev.stopImmediatePropagation();
        if (["z", "y", "s", "enter"].includes(ev.key.toLowerCase()))
          ev.preventDefault();
        return;
      }
      ev.preventDefault();
      ev.stopImmediatePropagation();
      const e = target(ev.target);
      if (e) show(e);
    },
    true,
  );
  for (const name of [
    "pointerdown",
    "pointermove",
    "pointerup",
    "mousedown",
    "mouseup",
    "touchstart",
    "touchend",
    "click",
    "dblclick",
    "auxclick",
    "contextmenu",
    "wheel",
    "beforeinput",
    "submit",
    "drop",
    "paste",
    "cut",
    "keyup",
  ]) {
    window.addEventListener(
      name,
      (ev) => {
        if (ev.target === key) {
          if (name === "pointerdown") {
            ev.stopImmediatePropagation();
            ev.preventDefault();
          }
          return;
        }
        if (!active) {
          if (name === "pointerdown") clear();
          return;
        }
        ev.stopImmediatePropagation();
        if (name === "wheel" && target(ev.target)?.matches("input,select"))
          ev.preventDefault();
        if (
          !["touchstart", "pointermove", "wheel"].includes(name) ||
          (name === "touchstart" &&
            target(ev.target)?.matches("input,select,textarea,canvas"))
        )
          ev.preventDefault();
        if (name === "pointerdown" || name === "click" || name === "touchend") {
          const e = target(ev.target);
          if (e) show(e);
          else clear();
        }
      },
      { capture: true, passive: false },
    );
  }
}
