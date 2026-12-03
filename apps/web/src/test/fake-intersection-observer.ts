import { act } from "@testing-library/react";
import { vi } from "vitest";

/**
 * Stands in for IntersectionObserver (jsdom has none) and returns a function
 * that reports whether the observed targets are in view, as scrolling would.
 * Every live observer hears it (the tuning bar's sentinel and the World map's
 * latch both observe; the latch only acts on "in view"). Undo with vi.unstubAllGlobals().
 */
export function fakeIntersectionObserver(): (intersecting: boolean | boolean[]) => void {
  type Callback = (entries: { isIntersecting: boolean }[]) => void;
  const callbacks = new Set<Callback>();
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      #cb: Callback;
      constructor(cb: Callback) {
        this.#cb = cb;
      }
      observe() {
        callbacks.add(this.#cb);
      }
      disconnect() {
        callbacks.delete(this.#cb);
      }
    },
  );
  // An array is several entries in one callback, oldest first, as a fast scroll can deliver them.
  return (intersecting) => {
    if (callbacks.size === 0) throw new Error("no IntersectionObserver was made");
    const entries = (Array.isArray(intersecting) ? intersecting : [intersecting]).map((i) => ({ isIntersecting: i }));
    act(() => {
      for (const cb of [...callbacks]) cb(entries);
    });
  };
}
