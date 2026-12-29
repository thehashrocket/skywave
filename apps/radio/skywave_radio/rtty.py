"""RTTY decoding: 45.45 baud, 170 Hz shift, ITA2 (Baudot), from complex baseband I/Q.

The tone search, squelch, replay and mark − space discriminator are the shared
FSK front end (fsk.py). What's RTTY's own is the slicer and the ITA2 text.

The slicer is a UART: it waits for a mark-to-space edge (a start bit), samples
each bit where its boxcar has just integrated a whole bit, and keeps the
character only if the stop bit is mark. That edge is the clock recovery: every
character re-times itself.
"""

from __future__ import annotations

import numpy as np

from .fsk import SHIFT_HZ, FskDecoder

BAUD = 45.45
DATA_BITS = 5
STOP_BITS = 1.5
# How far a tone's power is summed either side of its bin, in Hz (a keyed
# tone spreads about ±baud).
TONE_HALF_WIDTH_HZ = 25.0
# At every one of a character's seven bit samples, one tone must clearly win
# (fsk.py's per-character gate): real FSK sends one tone at a time, so it
# scores near 1. A pair the search took from other signals (MFSK hopping across
# both, two unrelated carriers 170 Hz apart, PSK) doesn't: either energy is on
# neither tone or on both at once.
DECISIVE = 0.5
# How far each tone must stand out for the search to take the pair (fsk.py).
# On made signals, RTTY from 0 to 40 dB SNR stands out 8 dB or more, and the
# sides of a 400 to 850 Hz shift signal's tones under 5.
STANDS_OUT_DB = 5.0

# ITA2 as US teleprinters (and fldigi) use it. None marks LTRS/FIGS shifts and
# codes that print nothing.
_LTRS = "\0E\nA SIU\rDRJNFCKTZLWHYPQOBG\0MXV\0"
_FIGS = "\x003\n- \a87\r$4',!:(5\")2#6019?&\0./;\0"
CODE_LTRS = 0x1F
CODE_FIGS = 0x1B
CODE_SPACE = 0x04
assert len(_LTRS) == len(_FIGS) == 32


class Ita2:
    """Turns 5-bit codes into text, tracking the letters/figures shift."""

    def __init__(self, unshift_on_space: bool = True):
        self.unshift_on_space = unshift_on_space
        self.figs = False

    def feed(self, code: int) -> str:
        if code == CODE_LTRS:
            self.figs = False
            return ""
        if code == CODE_FIGS:
            self.figs = True
            return ""
        ch = (_FIGS if self.figs else _LTRS)[code]
        if code == CODE_SPACE and self.unshift_on_space:
            self.figs = False
        # Bell, NUL and carriage return print nothing; line feed is the newline.
        return "" if ch in "\0\a\r" else ch


def ita2_encode(text: str) -> list[int]:
    """Codes for `text`, with the shifts it needs; characters ITA2 lacks are dropped.

    Shifts are sent whenever the case changes, and again after a space, which
    a receiver that unshifts on space would otherwise read as letters.
    """
    codes: list[int] = []
    figs: bool | None = None
    for ch in text.upper():
        if ch == " ":
            codes.append(CODE_SPACE)
            if figs:
                figs = False
            continue
        if ch in _LTRS and ch not in "\0\r\a":
            want = False
            code = _LTRS.index(ch)
        elif ch in _FIGS and ch not in "\0\r\a":
            want = True
            code = _FIGS.index(ch)
        else:
            continue
        if ch == "\n":
            codes.append(code)
            continue
        if figs is not want:
            codes.append(CODE_FIGS if want else CODE_LTRS)
            figs = want
        codes.append(code)
    return codes


def modulate(
    text: str,
    fs: float,
    mark_hz: float,
    *,
    reverse: bool = False,
    lead_s: float = 0.5,
    amp: float = 0.1,
) -> np.ndarray:
    """Phase-continuous FSK I/Q for `text`, mark at `mark_hz`, space SHIFT_HZ below
    (above when `reverse`). Starts and ends with `lead_s` of idle mark and a
    few LTRS, as real stations do, so a receiver can find the tones first."""
    space_hz = mark_hz + (SHIFT_HZ if reverse else -SHIFT_HZ)
    codes = [CODE_LTRS] * 4 + ita2_encode(text) + [CODE_LTRS] * 2
    bits: list[tuple[int, float]] = [(1, lead_s * BAUD)]
    for code in codes:
        bits.append((0, 1.0))
        bits.extend(((code >> i) & 1, 1.0) for i in range(DATA_BITS))
        bits.append((1, STOP_BITS))
    bits.append((1, lead_s * BAUD))
    freqs: list[np.ndarray] = []
    t_bits = 0.0
    n_done = 0
    for value, length in bits:
        t_bits += length
        n_end = int(round(t_bits / BAUD * fs))
        freqs.append(np.full(n_end - n_done, mark_hz if value else space_hz))
        n_done = n_end
    f = np.concatenate(freqs)
    phase = 2 * np.pi * np.cumsum(f) / fs
    return (amp * np.exp(1j * phase)).astype(np.complex64)


class RttyDecoder(FskDecoder):
    """Streams I/Q in, decoded RTTY text out. Feed blocks of any size, in order.

    `mark_hz` fixes the mark tone (baseband Hz); None finds the pair itself
    within `search` (low, high), the listener's passband. Normal polarity is
    mark on the higher frequency of the two; `reverse` swaps them.
    """

    BAUD = BAUD
    TONE_HALF_WIDTH_HZ = TONE_HALF_WIDTH_HZ
    DECISIVE = DECISIVE
    STANDS_OUT_DB = STANDS_OUT_DB

    def _reset_slicer(self) -> None:
        # mark − space at the work rate, not yet sliced; _pos indexes into it.
        self._d = np.zeros(0, dtype=np.float64)
        self._e = np.zeros(0, dtype=np.float64)
        self._pos = 1
        self._ita2 = Ita2()

    # --- slicing -----------------------------------------------------------

    def _slice(self, d: np.ndarray, e: np.ndarray) -> list[tuple[float, str]]:
        """Characters found, each with its start edge's work-rate position."""
        self._d = np.concatenate((self._d, d))
        self._e = np.concatenate((self._e, e))
        level = self._level(e)
        out: list[tuple[float, str]] = []
        spb = self._spb
        # From a start edge, the stop bit's sample is this far on.
        frame = (DATA_BITS + 1.5) * spb
        while True:
            # The next mark-to-space crossing at or after _pos.
            seg = self._d[self._pos - 1 :]
            if seg.size < 2:
                break
            edges = np.nonzero((seg[:-1] >= 0) & (seg[1:] < 0))[0]
            if edges.size == 0:
                self._pos = max(1, self._d.size)
                break
            edge = self._pos + int(edges[0])
            if int(round(edge + frame)) >= self._d.size:
                # The character isn't all here yet: wait at its edge.
                self._pos = edge
                break
            # The boxcar's crossing lags the real edge by half a bit, so bit k
            # has just been integrated whole at edge + (k + 0.5) bits.
            at = [int(round(edge + (k + 0.5) * spb)) for k in range(DATA_BITS + 2)]
            samples = [self._d[i] for i in at]
            strong = self._trusted(self._d[at], self._e[at], level)
            if samples[0] < 0 and samples[-1] > 0 and not strong:
                # Framed like a character, but not this signal's FSK: skip it whole.
                self._pos = int(edge + frame)
            elif samples[0] < 0 and samples[-1] > 0:
                code = sum(1 << i for i, v in enumerate(samples[1:-1]) if v > 0)
                out.append((self._d_abs0 + edge, self._ita2.feed(code)))
                self._pos = int(edge + frame)
            else:
                # Not a character (noise, or we came in mid-character): look on.
                self._pos = edge + 1
        # Drop what's been read, keeping one sample for the next crossing test.
        drop = max(0, self._pos - 1)
        if drop:
            self._d = self._d[drop:]
            self._d_abs0 += drop
            self._e = self._e[drop:]
            self._pos -= drop
        return out
