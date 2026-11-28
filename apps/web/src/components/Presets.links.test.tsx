// @vitest-environment jsdom
// Share-link ordering for Presets (#97): decodeLink is mocked here so a test can finish
// two decodes in the order it chooses. Everything else about links is in Presets.test.tsx.
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Checked } from "@/lib/preset-transfer";

vi.mock("@/lib/server-clock", () => ({ serverNow: () => Date.parse("2026-11-23T22:14:00Z"), onServerOffset: () => () => {} }));
vi.mock("@/lib/trpc", () => ({
  useTRPC: () => ({
    presets: {
      list: { queryOptions: () => ({}), queryKey: () => ["presets"] },
      create: { mutationOptions: () => ({}) },
      delete: { mutationOptions: () => ({}) },
    },
  }),
}));
vi.mock("@tanstack/react-query", () => ({
  useQuery: () => ({ data: [], isPending: false, isError: false }),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
  useMutation: () => ({ mutate: vi.fn(), isPending: false, isError: false }),
}));

// Each decode waits until the test resolves it, keyed by the link it was given.
const pending = new Map<string, (r: Checked | null) => void>();
vi.mock("@/lib/preset-transfer", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/preset-transfer")>()),
  decodeLink: (hash: string) => new Promise<Checked | null>((resolve) => pending.set(hash, resolve)),
}));

const { Presets } = await import("./Presets");

afterEach(() => {
  cleanup();
  pending.clear();
  vi.unstubAllEnvs();
  window.history.replaceState(null, "", "/");
});

describe("Presets share links: ordering", () => {
  // Value: protects=when a second link arrives before the first has decoded, only the second is offered, even if the first finishes last (#97 review: Codex outside voice, owner chose fix); fails_when=decode answers land in finish order, so the older link's offer replaces the newer one; why_new=/gstack-ship review finding; seam=decodeLink mocked to finish in a chosen order; no_claim=how long a real decode takes
  it("offers the newest link when an older decode finishes last", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_PUBLIC", "1");
    window.history.replaceState(null, "", "/#presets=1.first");
    render(<Presets freqKhz={9580} mode="am" onSelect={() => {}} />);
    window.history.replaceState(null, "", "/#presets=1.second");
    act(() => {
      window.dispatchEvent(new Event("hashchange"));
    });
    await act(async () => {
      pending.get("#presets=1.second")!({ entries: [{ name: "Second", freqKhz: 7000, mode: "am" }], rejected: 0 });
    });
    await act(async () => {
      pending.get("#presets=1.first")!({ entries: [{ name: "First", freqKhz: 6000, mode: "am" }], rejected: 0 });
    });
    const dialog = screen.getByRole("dialog", { name: "Add 1 preset?" });
    expect(dialog.textContent).toContain("Second");
    expect(dialog.textContent).not.toContain("First");
  });
});
