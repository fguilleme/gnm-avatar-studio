import { useEffect, useState } from "react";

const groups = {
  studio: ["Library", "Look", "Motion", "Speech"],
  settings: ["Voice", "Motion", "Chat"],
};

// Move only the settings viewport, keeping the stage and all editors mounted.
export function PanelJumps({ panel }: { panel: keyof typeof groups }) {
  const names = groups[panel];
  const [active, setActive] = useState(names[0]);
  const scroller = `${panel}-scroll`;
  useEffect(() => {
    const box = document.getElementById(scroller)!;
    const anchors = names.map(name => document.getElementById(`${panel}-${name}`)!);
    function update() {
      if (!box.clientHeight) return;
      const top = box.getBoundingClientRect().top;
      const end = box.scrollTop + box.clientHeight >= box.scrollHeight - 1;
      let i = names.length - 1;
      while (!end && i > 0 && anchors[i].getBoundingClientRect().top > top + 2) i--;
      setActive(names[i]);
    }
    const resize = new ResizeObserver(update);
    resize.observe(box);
    box.addEventListener("scroll", update);
    return () => {
      resize.disconnect();
      box.removeEventListener("scroll", update);
    };
  }, [names, panel, scroller]);

  function jump(id: string) {
    const box = document.getElementById(scroller)!;
    const target = document.getElementById(id)!;
    box.scrollTop += target.getBoundingClientRect().top - box.getBoundingClientRect().top;
    target.focus({ preventScroll: true });
  }
  return (
    <div className={`panel-jumps ${panel === "studio" ? "studio-shortcuts" : "settings-jump"}`} role="group" aria-label="Jump to settings">
      {names.map(name => (
        <button data-help={`Fait défiler le panneau jusqu’à la section ${name}.`} key={name} type="button" aria-controls={`${panel}-${name}`}
          aria-current={active === name ? "location" : undefined}
          onClick={() => jump(`${panel}-${name}`)}>
          {name}
        </button>
      ))}
    </div>
  );
}