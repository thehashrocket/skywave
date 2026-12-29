"""NAVTEX decoding: SITOR-B (CCIR 476 FEC mode), 100 baud, 170 Hz shift, from
complex baseband I/Q.

The tone search, squelch, replay and mark − space discriminator are the shared
FSK front end (fsk.py). What's NAVTEX's own:

- A synchronous slicer. There are no start or stop bits: bits run back to back
  at 100 baud, and a DPLL keeps the sampling instant halfway between the zero
  crossings of mark − space (where each bit's boxcar has just integrated it whole).
- Character sync. Every CCIR 476 character has exactly 4 of its 7 bits set, so
  the right 7-bit framing is the one where nearly every word passes that check.
- FEC. Each character goes out twice, interleaved: the DX copy, then its RX
  copy 5 character slots later (DX RX DX RX ..., the RX slots lagging). The
  copy that passes the 4-of-7 check is used; when neither does, or both do but
  disagree, PLACEHOLDER prints, never a guessed letter. When a fade loses a
  stretch mid-message altogether, GAP_MARKER prints once where it was, and
  so it does when a transmission ends on text that couldn't be told for sure.
  Near the end of a transmission, with too little clean signal after it to
  rule out a bit slip, a character prints only when its two copies agree.

Messages run `ZCZC B1B2B3B4` ... `NNNN`; everything decoded while in sync is
emitted, headers and all, and the phasing and idle signals print nothing.
"""

from __future__ import annotations

import numpy as np

from .fsk import SHIFT_HZ, FskDecoder

BAUD = 100.0
BITS = 7
# What a character prints as when no copy of it can be trusted.
PLACEHOLDER = "*"
# What prints once where a fade mid-message lost a stretch of characters
# altogether (sync lost, or the squelch shut), when text comes through again.
GAP_MARKER = "[…]"
# How far a tone's power is summed either side of its bin, in Hz: half the
# baud, as RTTY's 25 Hz is about half of 45.45.
TONE_HALF_WIDTH_HZ = 50.0
# A trusted copy needs one tone clearly winning at every bit (fsk.py's gate).
# Looser than RTTY's 0.5: at 100 baud a bit is shorter, so noise moves it more,
# and the 4-of-7 check and the second copy already catch most bad bits.
DECISIVE = 0.3
# How far each tone must stand out for the search to take the pair (fsk.py).
# Looser than RTTY's too: at 100 baud the tones run into each other, so on made
# signals NAVTEX stands out only 3.6 dB or more, and 1.3 with one tone faded
# 6 dB, which still reads. A few wide-shift signals get past this.
STANDS_OUT_DB = 1.0

# How far each zero crossing pulls the bit clock towards it (of the error).
DPLL_GAIN = 0.1
# Character sync: over the last SYNC_WORDS 7-bit words, the framing must pass
# the 4-of-7 check on at least SYNC_VALID of them (noise passes 35/128 of the
# time), and the DX/RX pairing must be confirmed by SYNC_MATCHES copies that agree.
SYNC_WORDS = 20
SYNC_VALID = 0.75
SYNC_MATCHES = 3
# The bit clock can slip a bit (most likely while pulling back in after a
# fade), which frames every word after it wrongly. So each character waits until
# the next SLIP_CHARS characters are in hand (about 1.4 s of delay; when the
# squelch shuts or the file ends, what's held back is let out after the same
# check on what there is of them). If in a framing up to
# 3 bits away at least SLIP_CLEAN of their words pass 4-of-7, at least
# SLIP_MARGIN more than in the framing in use, and SLIP_DECODE of the
# characters decode (a copy passes, and if both do they agree), the slip is
# treated as lost sync: the characters around it are dropped (a gap marker
# shows where), the shift becomes unknown, and decoding goes on in the new
# framing. (A wrong framing can't be told by disagreeing copies: after a slip
# both copies shift alike. Nor by a low 4-of-7 rate alone: every character with
# one damaged copy has that too. What a real slip has is a nearly clean
# framing one bit away.)
SLIP_CHARS = 8
SLIP_CLEAN = 0.85
SLIP_MARGIN = 2
SLIP_DECODE = 7
SLIP_VARIED = 4
# Characters dropped either side of a slip's estimated place, in bits from it:
# the RX copy is 35 bits after its DX, and the place may be a character out.
SLIP_BEFORE = 5 * BITS + 4 * BITS
SLIP_AFTER = 4 * BITS
# At the end of a transmission, the fewest characters the slip check is run
# on; the last ones, after that, print only when their two copies agree.
FLUSH_CHECKED = 3

# Sync is given up after this many characters in a row with no trusted copy
# (the transmission ended or faded out); the placeholders for them are dropped.
LOST_AFTER = 8

# CCIR 476 (ITU-R M.476 / M.625), the code as a 7-bit number with 1 = mark
# (B), as the published tables write it in hex, then its letters and figures.
# The first bit sent is the least significant: that and mark-is-higher were
# checked on live 518 kHz traffic (La Maddalena, Hamburg and a Dutch station,
# recorded 2026-12-01), where the other three combinations print no text.
# Figures are the ITU (international) set, not US teletype.
CODE_ALPHA = 0x0F  # idle α / phasing signal 1
CODE_BETA = 0x33  # idle β
CODE_REP = 0x66  # RQ / phasing signal 2
CODE_LTRS = 0x5A
CODE_FIGS = 0x36
CODE_SPACE = 0x5C
CODE_CR = 0x78
CODE_LF = 0x6C
CODE_BLANK = 0x6A
_TABLE = {
    0x47: ("A", "-"), 0x72: ("B", "?"), 0x1D: ("C", ":"), 0x53: ("D", ""),
    0x56: ("E", "3"), 0x1B: ("F", "!"), 0x35: ("G", "&"), 0x69: ("H", "£"),
    0x4D: ("I", "8"), 0x17: ("J", ""), 0x1E: ("K", "("), 0x65: ("L", ")"),
    0x39: ("M", "."), 0x59: ("N", ","), 0x71: ("O", "9"), 0x2D: ("P", "0"),
    0x2E: ("Q", "1"), 0x55: ("R", "4"), 0x4B: ("S", "'"), 0x74: ("T", "5"),
    0x4E: ("U", "7"), 0x3C: ("V", "="), 0x27: ("W", "2"), 0x3A: ("X", "/"),
    0x2B: ("Y", "6"), 0x63: ("Z", "+"),
    CODE_SPACE: (" ", " "), CODE_LF: ("\n", "\n"),
    # Print nothing: CR (LF makes the newline), the shifts, phasing, idle, blank.
    CODE_CR: ("", ""), CODE_LTRS: ("", ""), CODE_FIGS: ("", ""), CODE_ALPHA: ("", ""),
    CODE_BETA: ("", ""), CODE_REP: ("", ""), CODE_BLANK: ("", ""),
}  # fmt: skip
assert len(_TABLE) == 35 and all(bin(c).count("1") == 4 for c in _TABLE)
# Phasing and idle signals: not text, so one never outvotes a real character.
_SIGNALS = frozenset({CODE_ALPHA, CODE_BETA, CODE_REP})


def valid(code: int) -> bool:
    """The 4-of-7 check: exactly four of the seven bits are mark."""
    return bin(code).count("1") == 4


def could_be_shift(*copies: int) -> bool:
    """Whether a character none of whose copies could be trusted may have been
    LTRS or FIGS: a copy is one, or a bit away from one. A failed copy is
    nearly always one bad bit off (3 or 5 marks); one bad bit in each of two
    copies of a shift is far likelier than two in both, so ruling a shift out
    when no copy is that close keeps the shift known through most placeholders.
    """
    return any(bin(c ^ shift).count("1") <= 1 for c in copies for shift in (CODE_LTRS, CODE_FIGS))


class Ccir476:
    """Turns CCIR 476 codes into text, tracking the letters/figures shift.

    No unshift on space: NAVTEX senders shift back to letters explicitly.
    `None` (a character no copy of which could be trusted) is the placeholder.
    If it may have been a shift (`maybe_shift`), the shift is unknown until the
    next LTRS or FIGS, and a code that reads differently as a letter and as a
    figure prints the placeholder too, never a guess. So does any such code
    before the first shift, and after `lost()` (text lost to a fade).
    """

    def __init__(self) -> None:
        self.figs: bool | None = None

    def lost(self) -> None:
        self.figs = None

    def feed(self, code: int | None, *, maybe_shift: bool = True) -> str:
        if code is None:
            if maybe_shift:
                self.figs = None
            return PLACEHOLDER
        if code == CODE_LTRS:
            self.figs = False
        elif code == CODE_FIGS:
            self.figs = True
        letter, figure = _TABLE[code]
        if self.figs is None:
            return letter if letter == figure else PLACEHOLDER
        return figure if self.figs else letter


def ccir476_encode(text: str) -> list[int]:
    """Codes for `text`, with the shifts it needs; a newline is CR LF.
    Characters CCIR 476 lacks are dropped."""
    letters = {ltr: c for c, (ltr, _) in _TABLE.items() if ltr.strip()}
    figures = {fig: c for c, (_, fig) in _TABLE.items() if fig.strip()}
    codes = [CODE_LTRS]
    figs = False
    for ch in text.upper():
        if ch == " ":
            codes.append(CODE_SPACE)
        elif ch == "\n":
            codes += [CODE_CR, CODE_LF]
        elif ch in letters or ch in figures:
            want = ch not in letters
            if want != figs:
                codes.append(CODE_FIGS if want else CODE_LTRS)
                figs = want
            codes.append(figures[ch] if want else letters[ch])
    return codes


def interleave(codes: list[int], *, phasing: int = 200, idle: int = 10) -> list[int]:
    """The SITOR-B slot stream for `codes`: each in a DX slot and again in the RX
    slot 5 slots later. Starts with `phasing` slot pairs of phasing signals
    (phasing 2 in DX, phasing 1 in RX, as live 518 kHz stations send them) and
    ends with `idle` pairs of idle α."""
    dx = [CODE_REP] * phasing + codes + [CODE_ALPHA] * idle
    slots: list[int] = []
    for k, code in enumerate(dx):
        slots.append(code)
        # RX slot 2k + 1 repeats the DX character sent in slot 2k − 4, i.e. k − 2.
        slots.append(dx[k - 2] if k - 2 >= phasing else CODE_ALPHA)
    return slots


def slot_bits(slots: list[int]) -> list[int]:
    """Bits in the order they're sent (least significant first), 1 = mark."""
    return [(code >> i) & 1 for code in slots for i in range(BITS)]


def modulate_bits(
    bits: list[int], fs: float, mark_hz: float, *, reverse: bool = False, amp: float = 0.1
) -> np.ndarray:
    """Phase-continuous FSK I/Q for `bits` at 100 baud, mark at `mark_hz`,
    space SHIFT_HZ below (above when `reverse`)."""
    space_hz = mark_hz + (SHIFT_HZ if reverse else -SHIFT_HZ)
    edges = np.round(np.arange(len(bits) + 1) / BAUD * fs).astype(int)
    f = np.repeat(np.where(np.asarray(bits) > 0, mark_hz, space_hz), np.diff(edges))
    return (amp * np.exp(2j * np.pi * np.cumsum(f) / fs)).astype(np.complex64)


def modulate(
    text: str, fs: float, mark_hz: float, *, reverse: bool = False, phasing_s: float = 3.0, amp: float = 0.1
) -> np.ndarray:
    """A whole NAVTEX transmission of `text`, for tests: phasing, the message, idle."""
    pairs = int(phasing_s * BAUD / (2 * BITS))
    slots = interleave(ccir476_encode(text), phasing=pairs)
    return modulate_bits(slot_bits(slots), fs, mark_hz, reverse=reverse, amp=amp)


class NavtexDecoder(FskDecoder):
    """Streams I/Q in, decoded NAVTEX text out. Arguments as FskDecoder's."""

    BAUD = BAUD
    TONE_HALF_WIDTH_HZ = TONE_HALF_WIDTH_HZ
    DECISIVE = DECISIVE
    STANDS_OUT_DB = STANDS_OUT_DB
    HOLDS_BACK = True

    def __init__(self, fs: float, **kw) -> None:
        # What was last shown, kept across restarts: where the last character
        # started, whether a message is running (text since the last NNNN), and
        # the last few characters, to see NNNN. Set before the base constructor,
        # which calls _reset_slicer.
        self._last_at: float | None = None
        self._in_message = False
        self._tail = ""
        super().__init__(fs, **kw)

    def _show(self, chars: list[tuple[float, str]]) -> str:
        # Character slots are exactly 2 × 7 bits apart, placeholders and codes
        # that print nothing included, so a wider step between two shown
        # characters is text lost to a fade.
        slot = 2 * BITS * self._spb
        out = []
        for at, ch in chars:
            if ch == GAP_MARKER:
                # Text lost at the end of a transmission (see _flush).
                if self._in_message:
                    out.append(GAP_MARKER)
                    self._in_message = False
                continue
            if self._in_message and self._last_at is not None and at - self._last_at > 1.5 * slot:
                out.append(GAP_MARKER)
                self._in_message = False  # one marker per gap
            self._last_at = at
            out.append(ch)
            if ch:
                self._tail = (self._tail + ch)[-8:]
                if self._tail.rstrip().endswith("NNNN"):
                    self._in_message = False
                elif ch.strip(PLACEHOLDER + " \n"):
                    self._in_message = True  # text again (placeholders don't count)
        return "".join(out)

    def _reset_slicer(self) -> None:
        # mark − space and mark + space at the work rate, not yet sampled.
        self._d = np.zeros(0, dtype=np.float64)
        self._e = np.zeros(0, dtype=np.float64)
        # Next bit sample instant and the one before, as positions in _d.
        self._t = self._spb
        self._t_prev = 0.0
        # Bits sampled: value, trusted (fsk.py's gate), and the work-rate
        # position (on the _d_abs0 clock) where the bit began. _bit0 is the
        # bit number of _bits[0] since the restart.
        self._bits: list[int] = []
        self._trusted_bits: list[bool] = []
        self._bit_at: list[float] = []
        self._bit0 = 0
        # In sync, _next_dx is the bit number of the next DX word to decide.
        self._synced = False
        self._next_dx = 0
        # A slip found ahead: its estimated DX bit number, and the framing move.
        self._slip: tuple[int, int] | None = None
        # Where the last sync was found (end of the bits it saw): decoding starts
        # back before it, at the bits that brought it, and sync isn't given up
        # until decoding has passed it. And the earliest a new sync may start
        # back at (where the last one was lost), so no stretch is decoded twice.
        self._synced_at = 0
        self._floor = 0
        self._bad_run = 0
        # Placeholders waiting for the next character that comes through;
        # None until one has come through since sync, so none print at its start.
        self._pending: list[tuple[float, str]] | None = None
        self._text = Ccir476()

    # --- bits --------------------------------------------------------------

    def _slice(self, d: np.ndarray, e: np.ndarray) -> list[tuple[float, str]]:
        self._d = np.concatenate((self._d, d))
        self._e = np.concatenate((self._e, e))
        level = self._level(e)
        spb = self._spb
        while self._t + 1 < self._d.size:
            # Nudge the clock towards the crossing between the last sample and
            # this one, which should fall halfway between them.
            lo, hi = int(self._t_prev) + 1, int(self._t)
            seg = self._d[lo - 1 : hi + 1]
            cross = np.nonzero(np.signbit(seg[:-1]) != np.signbit(seg[1:]))[0]
            t = self._t
            if cross.size == 1:
                i = lo - 1 + int(cross[0])
                a, b = self._d[i], self._d[i + 1]
                x = i + (a / (a - b) if a != b else 0.5)
                t += DPLL_GAIN * float(np.clip(x - (t - spb / 2), -spb / 2, spb / 2))
            if t + 1 >= self._d.size:
                break  # nudged past what's here: sample it with the next block
            self._t = t
            i = int(self._t)
            frac = self._t - i
            v = (1 - frac) * self._d[i] + frac * self._d[i + 1]
            en = (1 - frac) * self._e[i] + frac * self._e[i + 1]
            self._bits.append(1 if v > 0 else 0)
            self._trusted_bits.append(self._trusted(v, en, level))
            self._bit_at.append(self._d_abs0 + self._t - spb)
            self._t_prev = self._t
            self._t += spb
        # Drop what's been sampled, keeping a bit's worth for the next crossing.
        drop = max(0, int(self._t_prev) - 1)
        if drop:
            self._d = self._d[drop:]
            self._e = self._e[drop:]
            self._d_abs0 += drop
            self._t -= drop
            self._t_prev -= drop
        out = self._characters()
        # Keep enough bits to sync from, or, in sync, from the next DX word
        # (less the most a reframe moves it back).
        end = self._bit0 + len(self._bits)
        first_needed = self._next_dx - BITS // 2 if self._synced else end - 4 * SYNC_WORDS * BITS
        trim = min(len(self._bits), max(0, first_needed - self._bit0))
        if trim:
            del self._bits[:trim], self._trusted_bits[:trim], self._bit_at[:trim]
            self._bit0 += trim
        return out

    def _word(self, start: int) -> tuple[int, bool]:
        """The 7-bit code starting at bit number `start`, and whether every bit is trusted."""
        i = start - self._bit0
        code = 0
        for k, b in enumerate(self._bits[i : i + BITS]):
            code |= b << k  # first bit sent is the least significant
        return code, all(self._trusted_bits[i : i + BITS])

    def _decide(self, dx_at: int) -> tuple[int | None, bool]:
        """The character whose DX word starts at bit number `dx_at` (None: no
        copy can be trusted), and whether its copies decode in this framing."""
        dx, dx_trusted = self._word(dx_at)
        rx, rx_trusted = self._word(dx_at + 5 * BITS)  # the RX copy, 5 slots on
        if valid(dx) and valid(rx) and dx != rx:
            if rx in _SIGNALS:
                # Phasing in the RX slots while the DX slots start the message
                # (or idle against phasing): no conflict.
                return (dx if dx_trusted else None), True
            if dx in _SIGNALS:
                return (rx if rx_trusted else None), True
            return None, False  # one of them is wrong, and nothing says which
        if valid(dx) and dx_trusted:
            return dx, True
        if valid(rx) and rx_trusted:
            return rx, True
        return None, valid(dx) or valid(rx)

    def _decoding(self, dx_at: int, chars: int) -> int:
        """How many of the `chars` characters from bit number `dx_at` decode."""
        return sum(self._decide(dx_at + k * 2 * BITS)[1] for k in range(chars))

    def _agreeing(self, dx_at: int, chars: int) -> int:
        """How many of the `chars` characters from bit number `dx_at` have two
        copies that pass 4-of-7 and agree (or are phasing: RQ, then α as its
        RX copy)."""
        agree = 0
        for k in range(chars):
            dx = self._word(dx_at + k * 2 * BITS)[0]
            rx = self._word(dx_at + k * 2 * BITS + 5 * BITS)[0]
            agree += (valid(dx) and dx == rx) or (dx == CODE_REP and rx == CODE_ALPHA)
        return agree

    def _signals(self, start: int, words: int) -> int:
        """How many of the `words` words from bit number `start` are idle or phasing signals."""
        return sum(self._word(start + k * BITS)[0] in _SIGNALS for k in range(words))

    def _passing(self, start: int, words: int) -> int:
        """How many of the `words` words from bit number `start` pass the 4-of-7 check."""
        return sum(valid(self._word(start + k * BITS)[0]) for k in range(words))

    # --- characters --------------------------------------------------------

    def _flush(self) -> list[tuple[float, str]]:
        # The characters held back for the slip lookahead: decide those whose
        # RX copy is in hand, checking for a slip in what there is of them.
        out = self._characters(lookahead=False)
        end = self._bit0 + len(self._bits)
        undecided = self._synced and self._next_dx + BITS // 2 + 6 * BITS <= end
        if self._pending or undecided:
            # Text that couldn't be told for sure (damaged characters with no
            # text after them, or the last few a slip check can't cover): a
            # gap, not a clean end.
            first = self._pending[0][0] if self._pending else self._bit_at[self._next_dx - self._bit0]
            out.append((first, GAP_MARKER))
        self._pending = None
        return out

    def _characters(self, lookahead: bool = True) -> list[tuple[float, str]]:
        out: list[tuple[float, str]] = []
        end = self._bit0 + len(self._bits)
        while True:
            if not self._synced and not self._sync(end):
                return out
            # Wait for the characters a slip would show in (about 1.4 s).
            need = (2 * SLIP_CHARS + 4) * BITS if lookahead else 6 * BITS
            if self._next_dx + BITS // 2 + need > end:
                return out
            if self._slip is None:
                if lookahead:
                    self._reframe()
                else:
                    # The end of a transmission: check what there is.
                    chars = min(SLIP_CHARS, (end - self._next_dx - 3) // (2 * BITS))
                    if chars >= FLUSH_CHECKED:
                        self._reframe(chars)
                    elif not self._agreeing(self._next_dx, 1):
                        # Too few words after it to tell a slip from damage,
                        # and its copies don't agree: stop here.
                        return out
            if self._slip is not None and self._next_dx >= self._slip[0] - SLIP_BEFORE:
                # At the slip: drop the characters around it, as lost sync
                # would (the jump in position shows as a gap), and go on in the
                # new framing.
                slip_at, delta = self._slip
                self._slip = None
                self._next_dx = slip_at + delta + SLIP_AFTER
                self._pending = None
                self._bad_run = 0
                self._text.lost()
                continue
            dx_at = self._next_dx
            code, _ = self._decide(dx_at)
            if code is not None and not self._agreeing(dx_at, 1) and self._decoding(dx_at, SLIP_CHARS) < SLIP_DECODE:
                # One copy only, with too little clean signal after it to rule
                # out a slip (the end of a transmission): no guess.
                code = None
            at = self._bit_at[dx_at - self._bit0]
            self._next_dx += 2 * BITS
            if code is None:
                self._bad_run += 1
                if self._bad_run >= LOST_AFTER and self._next_dx >= self._synced_at:
                    # Faded out or ended: drop the placeholders, forget the
                    # shift (it may have changed in what was lost) and find
                    # sync again.
                    self._synced = False
                    self._floor = self._next_dx
                    self._text.lost()
                    continue
                copies = (self._word(dx_at)[0], self._word(dx_at + 5 * BITS)[0])
                ch = self._text.feed(None, maybe_shift=could_be_shift(*copies))
                if self._pending is not None:
                    self._pending.append((at, ch))
                continue
            self._bad_run = 0
            # Placeholders print only between text characters that came
            # through: not at the start of a sync, nor next to phasing or idle
            # signals (the start and end of a transmission), which aren't text.
            if code in _SIGNALS:
                self._pending = None
            else:
                out.extend(self._pending or [])
                self._pending = []
            out.append((at, self._text.feed(code)))

    def _reframe(self, chars: int = SLIP_CHARS) -> None:
        """Look for a bit slip in the next `chars` characters: if their words
        pass far better in a framing up to 3 bits away, note where it most
        likely is. Fewer than SLIP_CHARS only at the end of a transmission."""
        words = 2 * chars
        decode = -(-SLIP_DECODE * chars // SLIP_CHARS)
        # DX and RX taken the wrong way round (idle α reads the same either
        # way, so the pairing can go unchecked until text arrives): the words
        # pass, but copies 5 slots apart don't agree until read a slot on.
        # Counted on agreeing copies, not on characters that decode: taken the
        # wrong way round, a character with one damaged copy still decodes,
        # from the other. Half the characters ahead disagreeing is enough (the
        # right way round they agree, bar damage), so it's found while what's
        # being decoded is still idle; every word is framed right, so nothing
        # is lost.
        if (
            self._agreeing(self._next_dx, chars) <= chars // 2
            and self._agreeing(self._next_dx + BITS, chars) >= decode
        ):
            self._next_dx += BITS
            return
        here = self._passing(self._next_dx, words)
        if here > words - SLIP_MARGIN:
            return
        # Nearest first, so a tie goes to the smaller move.
        for delta in (1, -1, 2, -2, 3, -3):
            start = self._next_dx + delta
            there = self._passing(start, words)
            if there < max(SLIP_CLEAN * words, here + SLIP_MARGIN) or self._decoding(start, chars) < decode:
                continue
            # A slipped message reads as text there; a run of idle read a few
            # bits off (all one word, or two taking turns) is no slip.
            if len({self._word(start + k * BITS)[0] for k in range(words)}) < SLIP_VARIED:
                continue
            # The slip most likely came before the character that best splits
            # the window: words passing in the old framing before, the new after.
            old = [self._passing(self._next_dx + k * 2 * BITS, 2) for k in range(chars)]
            new = [self._passing(start + k * 2 * BITS, 2) for k in range(chars)]
            j = max(range(chars), key=lambda j: (sum(old[:j]) + sum(new[j:]), -j))
            self._slip = (self._next_dx + j * 2 * BITS, delta)
            return

    def _sync(self, end: int) -> bool:
        """Find the 7-bit framing and which slots are DX, from the bits in hand."""
        n = SYNC_WORDS * BITS
        if end - self._bit0 < n + BITS:
            return False
        # Idle α is one pattern over and over, so in idle every framing passes
        # 4-of-7 (α read a few bits off is V, say): of framings that pass
        # equally, the one reading idle and phasing signals is the right one.
        good, _, start = max(
            (self._passing(s, SYNC_WORDS), self._signals(s, SYNC_WORDS), s)
            for s in range(end - n - BITS, end - n)
        )
        if good < SYNC_VALID * SYNC_WORDS:
            return False
        # Which parity of slot is DX: the one whose words agree with the word
        # 5 slots on, as the RX copy of a character does, or that carry
        # phasing 2 (RQ) where the RX slots carry phasing 1 (α).
        # A run of one word (idle read a few bits off) agrees with itself in
        # both parities, so a word that's the same as the next slot's is no evidence.
        matches = [0, 0]
        for k in range(SYNC_WORDS - 5):
            a, _ = self._word(start + k * BITS)
            b, _ = self._word(start + (k + 5) * BITS)
            run = a == self._word(start + (k + 1) * BITS)[0]
            if (valid(a) and a == b and a not in _SIGNALS and not run) or (a == CODE_REP and b == CODE_ALPHA):
                matches[k % 2] += 1
        if max(matches) < SYNC_MATCHES or matches[0] == matches[1]:
            return False
        first = start + (0 if matches[0] > matches[1] else BITS)
        # Start from the earliest DX slot still in hand (past where the last
        # sync was lost, and leaving room for a reframe to move back), so the
        # characters that brought sync are decoded too.
        lowest = max(self._bit0 + BITS // 2, self._floor)
        first -= ((first - lowest) // (2 * BITS)) * 2 * BITS
        self._synced = True
        self._synced_at = end
        self._next_dx = first
        self._bad_run = 0
        self._pending = None
        return True
