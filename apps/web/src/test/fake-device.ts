import { act } from "@testing-library/react";
import { vi } from "vitest";

/**
 * Stands in for matchMedia (jsdom has none) as a device set to light or dark,
 * and returns a function that flips the setting the way the OS would, telling
 * every listener. Undo with vi.unstubAllGlobals().
 */
export function fakeDevice(light: boolean): (next: boolean) => void {
  const listeners = new Set<() => void>();
  const state = { light };
  vi.stubGlobal("matchMedia", (query: string) => ({
    media: query,
    get matches() {
      return state.light;
    },
    addEventListener: (_: string, f: () => void) => listeners.add(f),
    removeEventListener: (_: string, f: () => void) => listeners.delete(f),
  }));
  return (next) =>
    act(() => {
      state.light = next;
      for (const f of listeners) f();
    });
}
