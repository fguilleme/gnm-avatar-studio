import type { View } from "./Stage";
export const lights = {
  "Soft portrait": {
    rig: "studio",
    tone: "neutral",
    exposure: 108,
    reflection: 15,
  },
  "Neutral light": {
    rig: "diagnostic",
    tone: "linear",
    exposure: 98,
    reflection: 8,
  },
  "Warm film": { rig: "warm", tone: "film", exposure: 115, reflection: 26 },
} satisfies Record<string, View["light"]>;

// Snapshots share immutable groups. Do not retain decoded meshes or preview buffers.
export class Journal<T> {
  private past: T[] = [];
  private future: T[] = [];
  private gesture = false;
  private grouped = false;
  current: T;
  constructor(value: T) {
    this.current = value;
  }
  start() {
    this.gesture = true;
    this.grouped = false;
  }
  end() {
    this.gesture = this.grouped = false;
  }
  get canUndo() {
    return !!this.past.length;
  }
  get canRedo() {
    return !!this.future.length;
  }
  push(value: T) {
    if (!this.grouped) this.past = [...this.past.slice(-49), this.current];
    this.grouped = this.gesture;
    this.future = [];
    this.current = value;
  }
  undo() {
    this.end();
    if (this.canUndo) {
      this.future.push(this.current);
      this.current = this.past.pop()!;
    }
    return this.current;
  }
  redo() {
    this.end();
    if (this.canRedo) {
      this.past.push(this.current);
      this.current = this.future.pop()!;
    }
    return this.current;
  }
}
export function shortcut(e: KeyboardEvent) {
  if (
    e.altKey ||
    e.isComposing ||
    e.defaultPrevented ||
    !(e.metaKey || e.ctrlKey)
  )
    return;
  const k = e.key.toLowerCase();
  if (k === "z") return e.shiftKey ? "redo" : "undo";
  if (k === "y" && e.ctrlKey) return "redo";
}
