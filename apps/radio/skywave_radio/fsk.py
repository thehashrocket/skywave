"""The front end shared by the FSK text decoders (RTTY, NAVTEX): 170 Hz shift tone
pairs in complex baseband I/Q, found, squelched and turned into mark − space.

Works on the same I/Q the Demodulator gets, so it needs no extra Kiwi channel.
Every frequency here is a baseband offset in Hz (0 Hz = the frequency the Kiwi
is tuned to; positive is above it, which in USB is the audio pitch you hear).

The chain, per block:

    I/Q ──mix tone pair centre to 0 Hz──▶ low-pass ──decimate to ~1.5 kHz──▶
        ┌─ mix mark to 0 ── one-bit boxcar ── |·| ─┐
        └─ mix space to 0 ─ one-bit boxcar ── |·| ─┴─ mark − space ──▶ _slice ──▶ text

The boxcars are the matched filter for a bit. What turns mark − space into
characters (the slicer) and characters into text is the subclass's: RTTY is
start/stop framed ITA2, NAVTEX synchronous CCIR 476 with each character sent twice.

The tone pair is found from the spectrum (the strongest pair 170 Hz apart in
the search range) unless the browser set one. Text only comes out while that
pair stands clear of the noise, so noise doesn't print as random letters.
"""

from __future__ import annotations

import math

import numpy as np
from scipy import signal

SHIFT_HZ = 170.0
# The decimated rate the tone filters run at; the real one is fs / round(fs / this).
WORK_RATE_HZ = 1500.0

# Tone-pair search: power spectrum resolution and how often a pair is chosen.
SEARCH_NFFT = 4096
SEARCH_EVERY_S = 1.0
# Each new spectrum counts this much against the running average (about 4 s of memory).
SEARCH_AVERAGE = 0.25
# Squelch on the weaker tone's power over the search band's median, per bin.
# Opens at OPEN, closes under CLOSE, so text doesn't flicker on and off.
SQUELCH_OPEN_DB = 10.0
SQUELCH_CLOSE_DB = 6.0
# A locked pair is only given up for one this much stronger, or once squelched.
RELOCK_MARGIN_DB = 3.0
# A character (or a copy of one) is only trusted if, at each of its bit samples,
# its tones carry at least LEVEL_SHARE of the signal's recent level
# (LEVEL_PERCENTILE of the tone energy over LEVEL_S) and one tone clearly wins:
# |mark − space| / (mark + space) at least the decoder's DECISIVE. That drops
# what the slicer makes of the noise just before a transmission (replayed) and
# after it ends, while the slower squelch is still open, and of other modes'
# tones that the search took for a pair.
LEVEL_S = 10.0
LEVEL_PERCENTILE = 90
LEVEL_SHARE = 0.4
# I/Q kept so a newly found pair, or a squelch that has just opened, is decoded
# from here back, not just from the moment the search noticed (the search runs
# every SEARCH_EVERY_S on a spectrum averaged over about 4 s, so it can take a
# few seconds of keying to open).
REPLAY_S = 4.0


class FskDecoder:
    """Streams I/Q in, decoded text out. Feed blocks of any size, in order.

    `mark_hz` fixes the mark tone (baseband Hz); None finds the pair itself
    within `search` (low, high), the listener's passband. Normal polarity is
    mark on the higher frequency of the two; `reverse` swaps them.

    A subclass sets BAUD, TONE_HALF_WIDTH_HZ, DECISIVE and STANDS_OUT_DB and supplies `_slice` (mark −
    space and mark + space at the work rate in, characters out, each with the
    work-rate position it started at, counted on the `_d_abs0` clock) and
    `_reset_slicer` (start the slicer and text state afresh). It may override
    `_show`, which turns the characters about to be shown into text, and
    `_flush`, which gives up characters it holds back waiting for more input.
    """

    BAUD: float
    # How far a tone's power is summed either side of its bin, in Hz (a keyed
    # tone spreads about ±baud).
    TONE_HALF_WIDTH_HZ: float
    DECISIVE: float
    # A pair the search finds must be two tones, not two places on the sides of a
    # louder one: a wide-shift signal (850 Hz, as the US Navy sends) is so strong
    # that its keying sidebands 170 Hz apart pass the squelch. So the power must
    # fall by this much, in dB, on both sides of each tone within half the shift.
    STANDS_OUT_DB: float
    # Whether the slicer holds characters back (see _flush), so that what it
    # decides as the squelch shuts is the end of a transmission and shown.
    HOLDS_BACK = False

    def __init__(
        self,
        fs: float,
        *,
        mark_hz: float | None = None,
        reverse: bool = False,
        search: tuple[float, float] = (300.0, 2700.0),
    ):
        if not fs > 0:
            raise ValueError("fs must be positive")
        self.fs = fs
        self.reverse = reverse
        self.fixed = mark_hz is not None
        self.search = search
        self._decim = max(1, int(round(fs / WORK_RATE_HZ)))
        self.work_fs = fs / self._decim
        self._spb = self.work_fs / self.BAUD

        # Mixer to the pair's centre, then a low-pass wide enough for both
        # tones plus their keying sidebands, and decimation.
        self._lowpass = signal.firwin(129, SHIFT_HZ / 2 + 3 * self.BAUD, fs=fs).astype(np.float32)
        self._lp_zi = np.zeros(len(self._lowpass) - 1, dtype=np.complex128)
        self._mix_phase = 0.0
        self._decim_offset = 0  # index in the next block of its first kept sample
        # Tone mixers at the work rate, and their one-bit boxcars.
        self._boxcar_len = max(1, int(round(self._spb)))
        self._box = np.ones(self._boxcar_len) / self._boxcar_len
        self._tone_phase = 0.0
        self._mark_zi = np.zeros(self._boxcar_len - 1, dtype=np.complex128)
        self._space_zi = np.zeros(self._boxcar_len - 1, dtype=np.complex128)

        self._recent: list[np.ndarray] = []
        self._recent_n = 0
        # Input samples seen so far, and the work-rate position of the slicer's
        # first unread sample on the same clock, so a replayed character can be
        # told from one already shown.
        self._n_in = 0
        self._d_abs0 = 0.0
        # Work-rate position of the start of the last character shown.
        self._shown_to = -math.inf
        self._level_buf = np.zeros(0, dtype=np.float64)
        self._reset_slicer()

        # Tone-pair search state.
        self._spec_buf = np.zeros(0, dtype=np.complex64)
        self._spec_avg: np.ndarray | None = None
        self._spec_window = signal.windows.hann(SEARCH_NFFT).astype(np.float32)
        self._since_search = 0
        self.snr_db: float | None = None
        self.squelch_open = False

        self.mark_hz: float | None = None
        self._relocked = False
        if mark_hz is not None:
            self._set_mark(float(mark_hz))

    # --- subclass hooks ----------------------------------------------------

    def _reset_slicer(self) -> None:
        raise NotImplementedError

    def _slice(self, d: np.ndarray, e: np.ndarray) -> list[tuple[float, str]]:
        raise NotImplementedError

    # -----------------------------------------------------------------------

    @property
    def space_hz(self) -> float | None:
        if self.mark_hz is None:
            return None
        return self.mark_hz + (SHIFT_HZ if self.reverse else -SHIFT_HZ)

    def _set_mark(self, mark_hz: float) -> None:
        self.mark_hz = mark_hz
        self._restart()

    def _restart(self) -> None:
        """Start decoding afresh from the last REPLAY_S of I/Q, on the next block.

        On a new pair, what's in flight belongs to the old one. When the
        squelch opens again on the same pair (the next over on a net), what
        the slicer made meanwhile was thrown away, so it is decoded again;
        and the text state (a letters/figures shift) starts clean, not
        wherever junk read while the squelch was shut left it.
        """
        self._reset_slicer()
        self._level_buf = np.zeros(0, dtype=np.float64)
        self._lp_zi[:] = 0
        self._mark_zi[:] = 0
        self._space_zi[:] = 0
        self._decim_offset = 0
        self._relocked = True

    def process(self, iq: np.ndarray) -> str:
        if iq.size == 0:
            return ""
        self._recent.append(iq)
        self._recent_n += iq.size
        self._n_in += iq.size
        while self._recent_n - self._recent[0].size >= REPLAY_S * self.fs:
            self._recent_n -= self._recent.pop(0).size
        was_open = self.squelch_open
        self._relocked = False
        self._search(iq)
        if self.mark_hz is None:
            return ""
        if self.squelch_open and not was_open and not self._relocked:
            self._restart()
        # Just locked, or the squelch just opened: decode the last REPLAY_S,
        # which ends with this block.
        if self._relocked:
            feed = np.concatenate(self._recent)
            self._d_abs0 = (self._n_in - feed.size) / self._decim
        else:
            feed = iq
        d, e = self._discriminate(feed)
        chars = self._slice(d, e)
        if was_open and not self.squelch_open:
            # Just shut: what a slicer still holds back is the end of the
            # transmission, so let it out before the squelch hides it.
            if not self.HOLDS_BACK:
                return ""
            # Text decided this block too, not only what was held back.
            return self._new_text(chars + self._flush())
        if not self.squelch_open:
            return ""
        return self._new_text(chars)

    def flush(self) -> str:
        """Text for characters still held back, say at the end of a recording."""
        return self._new_text(self._flush()) if self.squelch_open else ""

    def _flush(self) -> list[tuple[float, str]]:
        """Characters the slicer is holding back for more input (none here)."""
        return []

    def _new_text(self, chars: list[tuple[float, str]]) -> str:
        # A replay goes back over up to REPLAY_S, which may hold characters
        # already shown before a fade closed the squelch: show only newer ones.
        # (Half a bit of slack: the same character's start lands within a
        # sample or two when decoded again.)
        new = [(at, ch) for at, ch in chars if at > self._shown_to + self._spb / 2]
        if new:
            self._shown_to = new[-1][0]
        return self._show(new)

    def _show(self, chars: list[tuple[float, str]]) -> str:
        """The text for characters about to be shown (none of them shown before)."""
        return "".join(ch for _, ch in chars)

    # --- the per-character gate -----------------------------------------------

    def _level(self, e: np.ndarray) -> float:
        """Take in a block's tone energy; the signal's recent level."""
        keep = int(LEVEL_S * self.work_fs)
        self._level_buf = np.concatenate((self._level_buf, e))[-keep:]
        return float(np.percentile(self._level_buf, LEVEL_PERCENTILE)) if self._level_buf.size else 0.0

    def _trusted(self, d: np.ndarray | float, e: np.ndarray | float, level: float) -> bool:
        """Whether bit samples (mark − space `d`, mark + space `e`) are this signal's FSK."""
        return bool(
            np.all(e >= LEVEL_SHARE * level) and np.all(np.abs(d) >= self.DECISIVE * np.maximum(e, 1e-30))
        )

    # --- tone pair ---------------------------------------------------------

    def _search(self, iq: np.ndarray) -> None:
        self._spec_buf = np.concatenate((self._spec_buf, iq.astype(np.complex64)))
        while self._spec_buf.size >= SEARCH_NFFT:
            seg = self._spec_buf[:SEARCH_NFFT]
            self._spec_buf = self._spec_buf[SEARCH_NFFT:]
            power = np.abs(np.fft.fftshift(np.fft.fft(seg * self._spec_window))) ** 2
            if self._spec_avg is None:
                self._spec_avg = power
            else:
                self._spec_avg += SEARCH_AVERAGE * (power - self._spec_avg)
            self._since_search += SEARCH_NFFT
        if self._spec_avg is not None and self._since_search >= SEARCH_EVERY_S * self.fs:
            self._since_search = 0
            self._choose_pair(self._spec_avg)

    def _choose_pair(self, power: np.ndarray) -> None:
        bin_hz = self.fs / SEARCH_NFFT
        freqs = (np.arange(SEARCH_NFFT) - SEARCH_NFFT // 2) * bin_hz
        low, high = self.search
        band = (freqs >= low) & (freqs <= high)
        if band.sum() < 8:
            return
        noise = float(np.median(power[band])) + 1e-30
        half = max(1, int(round(self.TONE_HALF_WIDTH_HZ / bin_hz)))
        # Each bin's power summed over ±half bins, as the energy of a tone
        # centred there, against what noise alone would sum to.
        tone = np.convolve(power, np.ones(2 * half + 1), mode="same") / ((2 * half + 1) * noise)

        def pair_db(mark: float) -> float:
            space = mark + (SHIFT_HZ if self.reverse else -SHIFT_HZ)
            i, j = (int(round(f / bin_hz)) + SEARCH_NFFT // 2 for f in (mark, space))
            if not (0 <= i < SEARCH_NFFT and 0 <= j < SEARCH_NFFT):
                return -math.inf
            return 10 * math.log10(max(min(tone[i], tone[j]), 1e-30))

        # Which bins hold a tone that stands out from both its sides (STANDS_OUT_DB).
        reach = int(round(SHIFT_HZ / 2 / bin_hz))
        lowest = np.lib.stride_tricks.sliding_window_view(np.pad(tone, reach), reach + 1).min(axis=1)
        sides = np.maximum(lowest[:-reach], lowest[reach:])
        stands_out = tone >= sides * 10 ** (self.STANDS_OUT_DB / 10)

        def is_pair(mark: float) -> bool:
            space = mark + (SHIFT_HZ if self.reverse else -SHIFT_HZ)
            at = [int(round(f / bin_hz)) + SEARCH_NFFT // 2 for f in (mark, space)]
            return all(0 <= i < SEARCH_NFFT and stands_out[i] for i in at)

        if not self.fixed:
            shift_bins = SHIFT_HZ / bin_hz
            # Mark and space both inside the search band.
            idx = np.nonzero(band)[0]
            lo_f, hi_f = freqs[idx[0]], freqs[idx[-1]]
            sign = -1 if self.reverse else 1
            cand = idx[(freqs[idx] + sign * -SHIFT_HZ >= lo_f) & (freqs[idx] + sign * -SHIFT_HZ <= hi_f)]
            if cand.size:
                other = np.clip(np.round(cand - sign * shift_bins).astype(int), 0, SEARCH_NFFT - 1)
                score = np.minimum(tone[cand], tone[other]) * (stands_out[cand] & stands_out[other])
                best = int(cand[int(np.argmax(score))])
                best_mark = float(freqs[best])
                best_db = pair_db(best_mark)
                current_db = pair_db(self.mark_hz) if self.mark_hz is not None else -math.inf
                moved = self.mark_hz is None or abs(best_mark - self.mark_hz) > 2 * bin_hz
                if (
                    moved
                    and best_db >= SQUELCH_OPEN_DB
                    and (current_db < SQUELCH_CLOSE_DB or best_db >= current_db + RELOCK_MARGIN_DB)
                ):
                    self._set_mark(best_mark)
        if self.mark_hz is None:
            self.snr_db = None
            self.squelch_open = False
            return
        self.snr_db = pair_db(self.mark_hz)
        if self.squelch_open:
            self.squelch_open = self.snr_db >= SQUELCH_CLOSE_DB
        else:
            # A mark the browser set is taken as given, a little off the tone or not.
            self.squelch_open = self.snr_db >= SQUELCH_OPEN_DB and (self.fixed or is_pair(self.mark_hz))

    # --- demodulation ------------------------------------------------------

    def _discriminate(self, iq: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        """mark − space, and mark + space (the tones' energy), at the work rate."""
        assert self.mark_hz is not None and self.space_hz is not None
        centre = (self.mark_hz + self.space_hz) / 2
        n = np.arange(iq.size)
        step = -2 * np.pi * centre / self.fs
        mixed = iq * np.exp(1j * (self._mix_phase + step * n))
        self._mix_phase = float((self._mix_phase + step * iq.size) % (2 * np.pi))
        filtered, self._lp_zi = signal.lfilter(self._lowpass, 1.0, mixed, zi=self._lp_zi)
        kept = filtered[self._decim_offset :: self._decim]
        # Where the next block's first kept sample falls.
        self._decim_offset = (self._decim_offset - iq.size) % self._decim
        if kept.size == 0:
            return kept.real, kept.real

        # Mark sits +shift/2 from the centre in normal polarity, space −shift/2.
        offset = (self.mark_hz - centre) / self.work_fs
        k = np.arange(kept.size)
        rot = np.exp(-2j * np.pi * offset * k + -1j * self._tone_phase)
        self._tone_phase = float((self._tone_phase + 2 * np.pi * offset * kept.size) % (2 * np.pi))
        mark, self._mark_zi = signal.lfilter(self._box, 1.0, kept * rot, zi=self._mark_zi)
        space, self._space_zi = signal.lfilter(self._box, 1.0, kept * np.conj(rot), zi=self._space_zi)
        m, sp = np.abs(mark), np.abs(space)
        return m - sp, m + sp
