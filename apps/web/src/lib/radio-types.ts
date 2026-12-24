export const MODES = ["am", "usb", "lsb", "cw"] as const;
export type Mode = (typeof MODES)[number];

export function isMode(value: unknown): value is Mode {
  return (MODES as readonly unknown[]).includes(value);
}

export const MODE_LABELS: Record<Mode, string> = { am: "AM", usb: "USB", lsb: "LSB", cw: "CW" };

/** A frequency as the readout shows it: kHz with thousands separators and two decimals ("9,420.00"). */
export function formatKhz(khz: number): string {
  return khz.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** Audio passband relative to the tuned frequency, in Hz. Mirrors apps/radio/skywave_radio/dsp.py. */
export const PASSBANDS: Record<Mode, [number, number]> = {
  am: [-4500, 4500],
  usb: [300, 2700],
  lsb: [-2700, -300],
  cw: [450, 950],
};

/** Sensible default mode for a frequency: hams use LSB below 10 MHz, USB above; broadcasters are AM. */
export function guessMode(freqKhz: number): Mode {
  const inHamVoice = HAM_BANDS.some((b) => freqKhz >= b.startKhz && freqKhz <= b.endKhz);
  if (!inHamVoice) return "am";
  return freqKhz < 10_000 ? "lsb" : "usb";
}

/**
 * An RTTY frequency is read as the mark tone, as a radio's RTTY preset shows it
 * (owner D8, #91): the USB dial sits 2.125 kHz below, so the mark lands at 2125 Hz
 * and a 170 Hz space at 1955 Hz, inside the 300-2700 Hz passband (dsp.py
 * PASSBANDS) and where #92's decoder looks. Used for GhostNet's RTTY row and
 * Priyom's RTTY slots (#148). Unconfirmed on the air; see TODOS.md "GhostNet and
 * F06: confirm the RTTY dial on a live slot".
 */
export const RTTY_MARK_OFFSET_KHZ = 2.125;

export type Band = { name: string; startKhz: number; endKhz: number };

/** HF broadcast bands (ITU, approximate edges). */
export const BROADCAST_BANDS: Band[] = [
  { name: "120m", startKhz: 2300, endKhz: 2495 },
  { name: "90m", startKhz: 3200, endKhz: 3400 },
  { name: "75m", startKhz: 3900, endKhz: 4000 },
  { name: "60m", startKhz: 4750, endKhz: 5060 },
  { name: "49m", startKhz: 5900, endKhz: 6200 },
  { name: "41m", startKhz: 7200, endKhz: 7450 },
  { name: "31m", startKhz: 9400, endKhz: 9900 },
  { name: "25m", startKhz: 11600, endKhz: 12100 },
  { name: "22m", startKhz: 13570, endKhz: 13870 },
  { name: "19m", startKhz: 15100, endKhz: 15800 },
  { name: "16m", startKhz: 17480, endKhz: 17900 },
  { name: "15m", startKhz: 18900, endKhz: 19020 },
  { name: "13m", startKhz: 21450, endKhz: 21850 },
  { name: "11m", startKhz: 25670, endKhz: 26100 },
];

/** US amateur HF allocations. */
export const HAM_BANDS: Band[] = [
  { name: "160m", startKhz: 1800, endKhz: 2000 },
  { name: "80m", startKhz: 3500, endKhz: 4000 },
  { name: "40m", startKhz: 7000, endKhz: 7300 },
  { name: "30m", startKhz: 10100, endKhz: 10150 },
  { name: "20m", startKhz: 14000, endKhz: 14350 },
  { name: "17m", startKhz: 18068, endKhz: 18168 },
  { name: "15m", startKhz: 21000, endKhz: 21450 },
  { name: "12m", startKhz: 24890, endKhz: 24990 },
  { name: "10m", startKhz: 28000, endKhz: 29700 },
];

export const DIAL_MIN_KHZ = 0;
export const DIAL_MAX_KHZ = 30_000;
/** The lowest frequency anything tunes to; the dial's scale starts lower. */
export const TUNE_MIN_KHZ = 10;

/** Whether a frequency is one skywave tunes to. */
export function inTuneRange(khz: number): boolean {
  return khz >= TUNE_MIN_KHZ && khz <= DIAL_MAX_KHZ;
}

/** A frequency moved into the tunable range. */
export function clampKhz(khz: number): number {
  return Math.min(DIAL_MAX_KHZ, Math.max(TUNE_MIN_KHZ, khz));
}

/** Medium wave's edges. Its AM channels are 9 or 10 kHz apart (long wave's 9); shortwave's 5. */
export const MW_MIN_KHZ = 520;
export const MW_MAX_KHZ = 1_710;

/**
 * A frequency's band as a listener says it: "LW", "MW", or "SW" with the meter
 * band where there is one ("SW 31 m"). Everything under medium wave is long
 * wave here, as on a portable's dial, though the lowest of it has other names.
 * Many shortwave stations sit outside the listed meter bands; those are "SW".
 */
export function bandLabel(khz: number): string {
  if (khz < MW_MIN_KHZ) return "LW";
  if (khz <= MW_MAX_KHZ) return "MW";
  const band = BROADCAST_BANDS.find((b) => khz >= b.startKhz && khz <= b.endKhz);
  return band ? `SW ${band.name.replace("m", " m")}` : "SW";
}

/** Whether a longitude is in the Americas (ITU Region 2), where medium wave channels are 10 kHz apart. Unknown is no. */
export function inAmericas(lon: number | undefined): boolean {
  return lon !== undefined && lon >= -170 && lon <= -25;
}

/**
 * One notch of fine tuning (the readout's wheel), in kHz: an AM channel (10 kHz
 * on medium wave in the Americas, 9 elsewhere and on long wave, 5 on shortwave),
 * 100 Hz for SSB, 10 Hz for CW.
 */
export function tuningStepKhz(freqKhz: number, mode: Mode, americas: boolean): number {
  if (mode === "cw") return 0.01;
  if (mode !== "am") return 0.1;
  if (freqKhz > MW_MAX_KHZ) return 5;
  return americas && freqKhz >= MW_MIN_KHZ ? 10 : 9;
}

/**
 * The next frequency on a grid of `size` kHz in direction `dir` (+1 or -1): off
 * the grid, the nearest channel that way; on it, the next one. Works in 10 Hz
 * units, so 0.1 and 0.01 kHz steps don't drift.
 */
export function stepKhz(freqKhz: number, size: number, dir: 1 | -1): number {
  const at = Math.round(freqKhz * 100);
  const unit = Math.round(size * 100);
  const next = at % unit === 0 ? at + dir * unit : (dir > 0 ? Math.ceil(at / unit) : Math.floor(at / unit)) * unit;
  return clampKhz(next / 100);
}

/** The nearest frequency on a grid of `size` kHz (a click on the waterfall lands on a channel). */
export function nearestKhz(freqKhz: number, size: number): number {
  const unit = Math.round(size * 100);
  return clampKhz((Math.round(Math.round(freqKhz * 100) / unit) * unit) / 100);
}
