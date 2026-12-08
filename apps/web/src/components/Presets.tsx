"use client";

import { TabPanel, useRevealTab, useShownTab, useTabTail } from "@/components/ListenTabs";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import {
  decodeLink,
  encodeLink,
  exportFile,
  FILE_NAME,
  isPresetsHash,
  isSavedAt,
  mergePresets,
  readFile,
  type Checked,
  type PresetEntry,
} from "@/lib/preset-transfer";
import { isMode, MODE_LABELS, type Mode } from "@/lib/radio-types";
import { serverNow } from "@/lib/server-clock";
import { sitePublic } from "@/lib/site";
import { useTRPC } from "@/lib/trpc";
import { useServerTick } from "@/lib/use-server-tick";
import { savedLabel, savedTitle } from "@/lib/utc-time";

type Props = {
  freqKhz: number;
  mode: Mode;
  onSelect: (p: { freqKhz: number; mode: Mode }) => void;
};

type Item = { id: string; name: string; freqKhz: number; mode: string; savedAt?: number; onDelete?: () => void };

// On a public site (lib/site) each browser keeps its own saved frequencies
// here, and the shared presets are read-only picks.
const LOCAL_KEY = "skywave.presets";
const LOCAL_MAX = 200;
type Local = PresetEntry & { id: string };

const fmtKhz = (khz: number) => khz.toLocaleString("en-US", { maximumFractionDigits: 2 });
// A UUID where the browser has one: an import makes up to 200 ids in the same millisecond.
const newId = () =>
  typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
/** A presets file is a few tens of KB at 200 entries; anything this big isn't one. */
const IMPORT_FILE_MAX_BYTES = 1_000_000;
const UNREAD_LINK = "That presets link couldn't be read. Nothing was added.";
// Copy the link's answer: pressed under any tab, so it shows under any tab, like UNREAD_LINK.
const COPIED_UNREAD = "Copied the link. Try it in another browser.";
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** What an import or a link did, in one line: added, already saved, rejected, didn't fit. */
function importReport(r: { added: number; duplicates: number; overflow: number }, rejected: number): string {
  const parts = [r.added === 0 ? "No presets added" : `Added ${plural(r.added, "preset", "presets")}`];
  if (r.duplicates) parts.push(`${r.duplicates} already saved`);
  if (rejected) parts.push(`${rejected} rejected (not a valid preset)`);
  if (r.overflow) parts.push(`${r.overflow} didn't fit (${LOCAL_MAX} max)`);
  return `${parts.join(" · ")}.`;
}

/**
 * The browser's list, each entry rebuilt from the fields it should have, so a
 * bad `savedAt` is dropped (the entry kept, with no stamp) and not written back.
 * Null when storage can't be read at all (blocked site data, some private modes),
 * which is not the same as an empty list (#97 review).
 */
function readLocal(): Local[] | null {
  let stored: string | null;
  try {
    stored = localStorage.getItem(LOCAL_KEY);
  } catch {
    return null;
  }
  try {
    const raw: unknown = JSON.parse(stored ?? "[]");
    if (!Array.isArray(raw)) return [];
    return raw.flatMap((p: unknown) => {
      if (typeof p !== "object" || p === null) return [];
      const { id, name, freqKhz, mode, savedAt } = p as Record<string, unknown>;
      if (typeof id !== "string" || typeof name !== "string" || typeof freqKhz !== "number") return [];
      if (!Number.isFinite(freqKhz) || !isMode(mode)) return [];
      const entry: Local = { id, name, freqKhz, mode };
      if (isSavedAt(savedAt)) entry.savedAt = savedAt;
      return [entry];
    });
  } catch {
    return [];
  }
}

const loadLocal = (): Local[] => readLocal() ?? [];

/** Whether the list was kept; false when storage is full or unavailable (the list still shows this visit). */
function saveLocal(list: Local[]): boolean {
  try {
    localStorage.setItem(LOCAL_KEY, JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}

export function Presets({ freqKhz, mode, onSelect }: Props) {
  const isPublic = sitePublic();
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const list = useQuery(trpc.presets.list.queryOptions());
  const invalidate = () => queryClient.invalidateQueries({ queryKey: trpc.presets.list.queryKey() });
  const create = useMutation(trpc.presets.create.mutationOptions({ onSuccess: invalidate }));
  const remove = useMutation(trpc.presets.delete.mutationOptions({ onSuccess: invalidate }));
  const [local, setLocal] = useState<Local[]>([]);
  // Loaded once, then kept in step with other tabs: a save, delete or import in one
  // tab shows in the others, so an older tab never writes its stale list over it.
  useEffect(() => {
    if (!isPublic) return;
    setLocal(loadLocal());
    const onStorage = (e: StorageEvent) => {
      if (e.key !== LOCAL_KEY && e.key !== null) return;
      const stored = readLocal();
      if (stored) setLocal(stored);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [isPublic]);
  // The list now, for work that lands after an await, and the fallback when storage can't be read.
  const localNow = useRef(local);
  localNow.current = local;
  /** The list as stored now, or this tab's own where storage can't be read (it then holds this visit's saves). */
  const currentList = () => readLocal() ?? localNow.current;
  const updateLocal = (next: Local[]) => {
    setLocal(next);
    return saveLocal(next);
  };
  const [name, setName] = useState("");
  const trimmedName = name.trim();
  // Set when a save was refused because the list is full; shown only while it still is.
  const [refusedFull, setRefusedFull] = useState(false);
  const full = local.length >= LOCAL_MAX;

  const save = (e: FormEvent) => {
    e.preventDefault();
    if (!trimmedName) return;
    if (isPublic) {
      // A full list refuses the save and keeps the name, rather than cutting the new one off.
      if (full) {
        setRefusedFull(true);
        return;
      }
      const entry: Local = { id: newId(), name: trimmedName.slice(0, 80), freqKhz, mode };
      // The same check loadLocal applies: a clock reading before the stamps existed gives no stamp.
      const savedAt = serverNow();
      if (isSavedAt(savedAt)) entry.savedAt = savedAt;
      updateLocal([...local, entry].sort((a, b) => a.freqKhz - b.freqKhz).slice(0, LOCAL_MAX));
      setRefusedFull(false);
      setName("");
      return;
    }
    create.mutate({ name: trimmedName, freqKhz, mode }, { onSuccess: () => setName("") });
  };

  // Export, import and share links (#97): the browser's own list only; the shared presets stay read-only.
  // One line saying what the last export, import or link did.
  const [notice, setNotice] = useState<string | null>(null);
  // A link that couldn't be read, kept here (never back in the address bar) so it can be copied and tried elsewhere.
  const [unreadLink, setUnreadLink] = useState<string | null>(null);
  // A share link's entries, waiting on the listener's yes in the dialog; nothing merges before it.
  const [offer, setOffer] = useState<Checked | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // Merged into the list as stored now, not as this tab last loaded it, so a save another
  // tab made meanwhile survives (and shows here). The merge lands after an await anyway.
  const addEntries = (entries: PresetEntry[], rejected: number) => {
    const r = mergePresets(currentList(), entries, LOCAL_MAX, (e) => ({ ...e, id: newId() }));
    const kept = updateLocal(r.list);
    const report = importReport(r, rejected);
    setNotice(
      kept || r.added === 0
        ? report
        : `${report} They couldn't be kept in this browser (its storage is full or blocked), so they'll be gone after a reload.`,
    );
  };

  /** Puts text on the clipboard, or shows it in a prompt to copy by hand where the clipboard refuses. */
  const copyText = (text: string, done: string) => {
    const ask = () => window.prompt("Copy this link:", text);
    if (!navigator.clipboard) ask();
    else navigator.clipboard.writeText(text).then(() => setNotice(done), ask);
  };

  // A share link, on load or pasted into this tab's address bar (only the fragment
  // changes, so no reload): cleared from the address bar straight away, so a reload
  // or a copied address doesn't offer it again, and before analytics load (they mount
  // after the page; SiteAnalytics also strips it), then offered in the dialog. Not on a
  // private site, whose list is the shared one. A StrictMode re-run finds the
  // fragment gone, and the first run's answer still lands. Only the newest link's
  // answer lands: a slower decode of an earlier link never replaces a later one.
  // A link also opens the Saved tab for this visit, not remembered (owner, #242).
  const linkSeq = useRef(0);
  const revealTab = useRevealTab();
  useEffect(() => {
    if (!isPublic) return;
    const takeLink = () => {
      const hash = window.location.hash;
      if (!isPresetsHash(hash)) return;
      revealTab("saved");
      try {
        window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
      } catch {
        /* the fragment stays; the dialog still asks before anything is added */
      }
      const seq = ++linkSeq.current;
      const link = `${window.location.origin}${window.location.pathname}${hash}`;
      setUnreadLink(null);
      void decodeLink(hash).then((r) => {
        if (seq !== linkSeq.current) return;
        if (r && r.entries.length > 0) setOffer(r);
        else {
          setUnreadLink(link);
          setNotice(UNREAD_LINK);
        }
      });
    };
    takeLink();
    window.addEventListener("hashchange", takeLink);
    return () => window.removeEventListener("hashchange", takeLink);
  }, [isPublic, revealTab]);

  // The status line sits outside the panel for a link's result. While another tab is shown it's
  // hidden, not cleared, so it doesn't sit under that tab with nothing saying whose it is, and a
  // warning (an import this browser couldn't keep) is still there back on Saved, as is a message
  // that lands meanwhile (owner, #242 review). A link that couldn't be read shows on any tab, with
  // Copy the link: the address bar no longer holds it (owner).
  const shownTab = useShownTab();
  const noticeShown = shownTab === null || shownTab === "saved" || notice === UNREAD_LINK || notice === COPIED_UNREAD;

  // Modal where the browser has it (Esc cancels); an open dialog where it doesn't.
  useEffect(() => {
    const d = dialogRef.current;
    if (!offer || !d || d.open) return;
    if (typeof d.showModal === "function") d.showModal();
    else d.setAttribute("open", "");
  }, [offer]);

  const closeOffer = (accept: boolean) => {
    if (!offer) return;
    if (accept) addEntries(offer.entries, offer.rejected);
    else setNotice("Nothing was added from the link.");
    setOffer(null);
  };

  // Export and Copy link take the list as stored now, so presets another tab saved are in them.
  const exportPresets = () => {
    const list = currentList();
    const url = URL.createObjectURL(new Blob([exportFile(list)], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = FILE_NAME;
    a.click();
    // Freed a moment later: some browsers drop a download whose URL is freed straight after the click.
    setTimeout(() => URL.revokeObjectURL(url), 1_000);
    setNotice(`Exported ${plural(list.length, "preset", "presets")} to ${FILE_NAME}.`);
  };

  const importPresets = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // Cleared so picking the same file again still fires a change.
    e.target.value = "";
    if (!file) return;
    if (file.size > IMPORT_FILE_MAX_BYTES) {
      setNotice("That file is too big to be a Skywave presets file. Nothing was added.");
      return;
    }
    let text: string;
    try {
      text = await file.text();
    } catch {
      setNotice("Couldn't read that file. Nothing was added.");
      return;
    }
    const r = readFile(text);
    if (r.ok) addEntries(r.entries, r.rejected);
    else setNotice(`${r.error} Nothing was added.`);
  };

  const copyPresetsLink = async () => {
    const list = currentList();
    // undefined: the browser has no CompressionStream; null: more or longer than a link should carry.
    const url = await encodeLink(`${window.location.origin}${window.location.pathname}`, list).catch(() => undefined);
    if (url === undefined) return setNotice("This browser can't make a link. Use Export file instead.");
    if (url === null) return setNotice("Too many presets for one link. Use Export file instead.");
    copyText(url, `Copied a link to ${plural(list.length, "preset", "presets")}.`);
  };

  const mine: Item[] = local.map((p) => ({
    ...p,
    onDelete: () => updateLocal(local.filter((q) => q.id !== p.id)),
  }));
  // Shared presets carry no stamp, public or private: only a save this browser made says when it was heard.
  const shared: Item[] = (list.data ?? []).map((p) => ({
    id: p.id,
    name: p.name,
    freqKhz: p.freqKhz,
    mode: p.mode,
    onDelete: isPublic ? undefined : () => remove.mutate({ id: p.id }),
  }));
  // The stamps' "now", for the weekday-or-date rule: ticks once a minute, so a
  // stamp moves from weekday to date by itself, and render never reads the clock.
  // Null until mounted, which is also when the browser's list loads, and on a
  // private site, where no row is stamped.
  const now = useServerTick(60_000, isPublic);

  const renderList = (items: Item[], label: string) => (
    <ul className="presets-list" aria-label={label}>
      {items.map((p) => {
        const current = Math.abs(p.freqKhz - freqKhz) < 0.005 && p.mode === mode;
        // The stamp is the button's description, not part of its name.
        const stampId = p.savedAt === undefined || now === null ? undefined : `preset-saved-${p.id}`;
        return (
          <li key={p.id} data-current={current || undefined}>
            <button
              type="button"
              className="preset-tune"
              aria-current={current || undefined}
              aria-describedby={stampId}
              onClick={() => onSelect({ freqKhz: p.freqKhz, mode: p.mode as Mode })}
            >
              <span className="preset-freq">{fmtKhz(p.freqKhz)}</span>
              <span className="preset-mode">{MODE_LABELS[p.mode as Mode] ?? p.mode}</span>
              <span className="preset-what">
                <span className="preset-name">{p.name}</span>
                {stampId !== undefined && p.savedAt !== undefined && now !== null && (
                  <span id={stampId} className="preset-saved" aria-hidden="true" title={savedTitle(p.savedAt)}>
                    {savedLabel(p.savedAt, now)}
                  </span>
                )}
              </span>
            </button>
            {p.onDelete && (
              <button type="button" className="preset-delete" aria-label={`Delete ${p.name}`} onClick={p.onDelete}>
                ×
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );

  // For its tab while another is shown (#242): how many frequencies the list holds.
  // No count while the saved list is still loading or couldn't load: "none" would be a guess.
  const savedCount = mine.length + (isPublic ? 0 : shared.length);
  const countKnown = isPublic || (!list.isPending && !list.isError);
  let tabTail: string | null = null;
  if (savedCount > 0) tabTail = `${savedCount} saved`;
  else if (countKnown) tabTail = "none saved yet";
  useTabTail("saved", tabTail);

  return (
    <div className="presets">
      {/* Outside the panel, like the dialog: a link's result shows (and is announced) whichever tab is
          shown. The list's own messages are hidden while another tab is (above). */}
      {isPublic && (
        <p className="presets-note presets-status" role="status" hidden={!noticeShown}>
          {notice}
        </p>
      )}
      {/* Only beside its own message: the link the address bar no longer holds, to try in another browser. */}
      {isPublic && unreadLink && notice === UNREAD_LINK && (
        <div className="presets-tools">
          <button type="button" onClick={() => copyText(unreadLink, COPIED_UNREAD)}>
            Copy the link
          </button>
        </div>
      )}
      <TabPanel id="saved">
        {isPublic && mine.length > 0 && renderList(mine, "Yours")}
        {isPublic && mine.length === 0 && (
          <p className="presets-note">Tune somewhere good and save it below. It stays in this browser.</p>
        )}
        {isPublic && (
          <div className="presets-tools">
            {mine.length > 0 && (
              <>
                <button type="button" onClick={exportPresets}>
                  Export file
                </button>
                <button type="button" onClick={() => void copyPresetsLink()}>
                  Copy link
                </button>
              </>
            )}
            <button type="button" onClick={() => fileRef.current?.click()}>
              Import file
            </button>
            <input
              ref={fileRef}
              type="file"
              accept=".json,application/json"
              hidden
              aria-label="Import presets file"
              onChange={(e) => void importPresets(e)}
            />
          </div>
        )}

        {isPublic && shared.length > 0 && <h3 className="presets-subhead">Worth a listen</h3>}
        {list.isPending && <p className="presets-note">Loading…</p>}
        {list.isError && (
          <p className="presets-note">
            {isPublic
              ? "Couldn't load the suggestions."
              : "Couldn't load saved frequencies. Check DATABASE_URL and that the migration has run."}
          </p>
        )}
        {!isPublic && list.data?.length === 0 && (
          <p className="presets-note">Nothing saved yet. Tune somewhere good and save it below.</p>
        )}
        {shared.length > 0 && renderList(shared, isPublic ? "Worth a listen" : "Saved")}
        {remove.isError && <p className="presets-note">Couldn't delete that. Is the database running?</p>}

        <form className="presets-save" onSubmit={save}>
          <label htmlFor="preset-name">
            Save {fmtKhz(freqKhz)} kHz {MODE_LABELS[mode]} as
          </label>
          <div className="presets-save-row">
            <input
              id="preset-name"
              value={name}
              maxLength={80}
              placeholder="e.g. Radio New Zealand, evenings"
              onChange={(e) => setName(e.target.value)}
            />
            <button type="submit" disabled={!trimmedName || create.isPending}>
              Save
            </button>
          </div>
          {create.isError && <p className="presets-note">Couldn't save that. Is the database running?</p>}
          {refusedFull && full && (
            <p className="presets-note" role="status">
              You have {LOCAL_MAX} saved frequencies. Delete one to save another.
            </p>
          )}
        </form>
      </TabPanel>

      {/* Outside the panel, so it shows whichever tab is shown. */}
      {offer && (
        <dialog
          ref={dialogRef}
          className="presets-dialog"
          aria-labelledby="presets-offer-heading"
          // Esc on a modal dialog: the same as Cancel.
          onCancel={(e) => {
            e.preventDefault();
            closeOffer(false);
          }}
        >
          <h2 id="presets-offer-heading">Add {plural(offer.entries.length, "preset", "presets")}?</h2>
          <p className="presets-note">
            From a shared link. Frequencies you already have are skipped.
            {offer.rejected > 0 && ` ${plural(offer.rejected, "entry", "entries")} in the link can't be read and won't be added.`}
          </p>
          <ul className="presets-list presets-offer-list" aria-label="Presets in the link">
            {offer.entries.map((p, i) => (
              <li key={i}>
                <span className="preset-freq">{fmtKhz(p.freqKhz)}</span>
                <span className="preset-mode">{MODE_LABELS[p.mode]}</span>
                <span className="preset-name">{p.name}</span>
              </li>
            ))}
          </ul>
          <div className="presets-tools">
            <button type="button" onClick={() => closeOffer(true)}>
              Add
            </button>
            <button type="button" onClick={() => closeOffer(false)}>
              Cancel
            </button>
          </div>
        </dialog>
      )}
    </div>
  );
}
