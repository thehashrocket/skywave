import difflib

import numpy as np
import pytest

from skywave_radio import rtty
from skywave_radio.navtex import (
    BITS,
    CODE_FIGS,
    GAP_MARKER,
    PLACEHOLDER,
    Ccir476,
    NavtexDecoder,
    ccir476_encode,
    interleave,
    modulate,
    modulate_bits,
    slot_bits,
)

# A Kiwi's real rate is never a round 12 kHz.
FS = 12001.3
TEXT = (
    "ZCZC KE01\n"
    "NITON WEATHER 011200 UTC DEC 26\n"
    "WIND SOUTHWEST 5 TO 7, OCCASIONALLY GALE 8 LATER. SEA STATE ROUGH.\n"
    "VISIBILITY GOOD, OCCASIONALLY POOR.\n"
    "NNNN"
)
# Dial 516.3 kHz USB puts 518 kHz's tones at 1615 and 1785 Hz; mark is the higher.
MARK = 1785.0


def with_noise(iq: np.ndarray, snr_db: float, seed: int = 0) -> np.ndarray:
    """Add complex white noise so the SNR in a 3 kHz bandwidth is `snr_db`."""
    rng = np.random.default_rng(seed)
    var = np.mean(np.abs(iq) ** 2) / 10 ** (snr_db / 10) * FS / 3000
    noise = np.sqrt(var / 2) * (rng.standard_normal(iq.size) + 1j * rng.standard_normal(iq.size))
    return (iq + noise).astype(np.complex64)


def hiss(seconds: float, seed: int = 1, level: float = 0.003) -> np.ndarray:
    rng = np.random.default_rng(seed)
    n = int(FS * seconds)
    return (level * (rng.standard_normal(n) + 1j * rng.standard_normal(n))).astype(np.complex64)


def decode(iq: np.ndarray, block: int = 512, **kw) -> tuple[str, NavtexDecoder]:
    d = NavtexDecoder(FS, **kw)
    return "".join(d.process(iq[i : i + block]) for i in range(0, iq.size, block)), d


def cer(got: str, want: str) -> float:
    return 1 - difflib.SequenceMatcher(None, got.strip(), want.strip()).ratio()


def only_gaps(got: str, want: str) -> bool:
    """Whether `got` is `want` with some characters missing or shown as
    placeholders or gap markers, and never a wrong one: every run of text
    between them is in `want`, in order."""
    pos = 0
    for run in got.replace(GAP_MARKER, PLACEHOLDER).split(PLACEHOLDER):
        if not run.strip():
            continue
        found = want.find(run, pos)
        if found < 0:
            return False
        pos = found + len(run)
    return True


def message_slots(text: str) -> tuple[list[int], list[int], list[int]]:
    """The slot stream for `text`, and the slot numbers of each message
    character's DX and RX copies."""
    codes = ccir476_encode(text)
    phasing = 22
    slots = interleave(codes, phasing=phasing)
    dx = [2 * (phasing + k) for k in range(len(codes))]
    return slots, dx, [s + 5 for s in dx]


# Value: protects=clean NAVTEX decodes to the exact text with the pair found automatically; fails_when=100 baud timing, phasing sync, the CCIR 476 table or the DX/RX interleave is wrong; why_new=first SITOR-B decoder; seam=none; no_claim=real-world fading or multipath
def test_decodes_clean_signal_exactly():
    got, d = decode(modulate(TEXT, FS, mark_hz=MARK))
    assert got == TEXT
    assert d.mark_hz == pytest.approx(MARK, abs=15)


# Value: protects=a weak NAVTEX signal (10 dB SNR in 3 kHz) reads with under 5% character errors; fails_when=the DPLL loses the 100 baud clock in noise, or the per-copy trust gate throws away good copies; why_new=the issue's sensitivity bar; seam=none; no_claim=QSB, impulse noise or static crashes
@pytest.mark.parametrize("seed", range(3))
def test_decodes_at_10_db_snr(seed):
    got, _ = decode(with_noise(modulate(TEXT, FS, mark_hz=MARK), 10, seed=seed))
    assert cer(got, TEXT) < 0.05


# Value: protects=one damaged copy of each character is repaired from the other; fails_when=the FEC picks the wrong copy or ignores the 4-of-7 check, or the slip check mistakes a stream of damaged copies for a slipped clock; why_new=RTTY has no error correction to test; seam=none; no_claim=both copies hit
def test_one_bad_copy_of_every_character_is_repaired():
    slots, dx, rx = message_slots(TEXT)
    # Flip one bit in one copy of every character, DX and RX by turns, so
    # every copy hit fails the 4-of-7 check (3 or 5 marks).
    for k, (a, b) in enumerate(zip(dx, rx)):
        s = a if k % 2 else b
        slots[s] ^= 1 << (k % BITS)
    got, _ = decode(modulate_bits(slot_bits(slots), FS, MARK))
    assert got == TEXT


# Value: protects=a character with both copies bad shows a placeholder and not a guess, and so does one whose two copies both pass 4-of-7 but disagree; and when neither damaged copy is near a shift code, the letters after it still print; fails_when=a failed check prints a letter, a disagreeing pair prints either copy, or every placeholder blanks the text after it; why_new=new behavior; seam=none; no_claim=how the browser shows it
def test_both_copies_bad_print_the_placeholder():
    text = "ZCZC KE01\nGALE WARNING\nNNNN"
    slots, dx, rx = message_slots(text)
    codes = ccir476_encode(text)
    i_g = codes.index(ccir476_encode("G")[1])  # the first G, in GALE
    i_w = codes.index(ccir476_encode("W")[1])
    # Both copies fail the check, each two or more bits from LTRS and FIGS,
    # so the lost character can't have been a shift.
    slots[dx[i_g]] ^= 1 << 6
    slots[rx[i_g]] ^= 1 << 5
    # Both copies pass 4-of-7 but say different letters: W in DX, E in RX.
    slots[rx[i_w]] = ccir476_encode("E")[1]
    got, _ = decode(modulate_bits(slot_bits(slots), FS, MARK))
    assert got == text.replace("GALE WARNING", f"{PLACEHOLDER}ALE {PLACEHOLDER}ARNING")


# Value: protects=when a lost character may have been a shift (a damaged copy is a bit from FIGS or LTRS), what follows prints placeholders until the next shift instead of the wrong column; fails_when=the shift is assumed to have stayed as it was, so 5 prints as T; why_new=code review of #214; seam=none; no_claim=a shift lost with two or more bad bits in each copy (it reads as not-a-shift)
def test_lost_shift_never_prints_the_wrong_column():
    text = "ZCZC KE01\nWIND 5 TO 7\nNNNN"
    slots, dx, rx = message_slots(text)
    codes = ccir476_encode(text)
    i = [k for k, c in enumerate(codes) if c == CODE_FIGS][1]  # the FIGS before 5
    slots[dx[i]] ^= 1  # each copy one bit from FIGS
    slots[rx[i]] ^= 2
    got, _ = decode(modulate_bits(slot_bits(slots), FS, MARK))
    # The lost FIGS, then 5 (T or 5: unknown), then LTRS restores the letters.
    assert got == f"ZCZC KE01\nWIND {PLACEHOLDER}{PLACEHOLDER} TO 7\nNNNN"


# Value: protects=a fade that loses a stretch mid-message prints one gap marker where text is missing, nothing after the marker prints a letter until a shift says which column, and noise after the message prints nothing; fails_when=lost sync drops the stretch without a trace, the shift is assumed across the gap, or the end of a transmission prints junk; why_new=user review: a cut-off warning must not look complete; seam=a hand-made fade (the signal cut for 2 s under steady noise); no_claim=slow QSB that never loses sync
def test_mid_message_fade_prints_one_gap_marker():
    first = "ZCZC KA01\nSEARCH AND RESCUE. VESSEL MISSING NEAR DOVER.\n"
    middle = "LOST IN THE FADE " * 3
    rest = "REPORT TO MRCC ON CH 16. KEEP A SHARP LOOKOUT.\nNNNN"
    iq = modulate(first + middle + rest, FS, mark_hz=MARK)
    # modulate's 3 s of phasing is 21 slot pairs; each slot is 7 bits at 100 baud.
    k = len(ccir476_encode(first)) + 5  # a few characters into the middle part
    lost_from = int(2 * (21 + k) * BITS / 100 * FS)
    iq[lost_from : lost_from + int(2.0 * FS)] = 0
    iq = np.concatenate((iq, np.zeros(int(FS * 6), dtype=np.complex64)))
    iq = (iq + hiss(iq.size / FS)[: iq.size]).astype(np.complex64)
    got, _ = decode(iq)
    assert got.count(GAP_MARKER) == 1
    before, after = got.split(GAP_MARKER)
    assert before.startswith(first) and middle.startswith(before[len(first) :])
    unsure, sure = after.split("16", 1)
    assert not unsure.strip(PLACEHOLDER + " \n")
    assert sure == ". KEEP A SHARP LOOKOUT.\nNNNN"


# Value: protects=a one-bit slip of the bit clock mid-message is handled as lost sync: one gap marker where the characters around it were dropped, never a wrong character, and the text reads again from the next shift; fails_when=the slicer keeps the old framing (the rest prints as garbage letters) or prints a guessed character near the slip; why_new=code review of #214 (slip recovery never ran); seam=a bit deleted from or added to the hand-made bit stream, at 14 places across the message; no_claim=slips of more than 3 bits
SLIP_TEXT = "ZCZC KE01\nWIND 5 TO 7 THEN 8 LATER. THE QUICK 1 BROWN FOX 2 JUMPS OVER 3 THE LAZY 4 DOG 5.\nNNNN"


@pytest.mark.parametrize("op", ["drop", "add"])
@pytest.mark.parametrize("where", [0.3 + 0.06 * k for k in range(7)])
def test_bit_slip_costs_only_a_gap(op, where):
    bits = slot_bits(interleave(ccir476_encode(SLIP_TEXT), phasing=22))
    cut = int(len(bits) * where)
    if op == "drop":
        del bits[cut]
    else:
        bits.insert(cut, bits[cut])
    got, _ = decode(with_noise(modulate_bits(bits, FS, MARK), 20, seed=cut))
    assert only_gaps(got, SLIP_TEXT)
    assert got.count(GAP_MARKER) == 1
    assert got.endswith("5.\nNNNN")


# Value: protects=a transmission that stops right after NNNN still prints its last characters when the squelch shuts within the 1.4 s they wait for the slip check; fails_when=held-back characters are dropped when the squelch shuts; why_new=user review of the slip lookahead; seam=the squelch's spectrum average wiped by hand just after the burst (it then shuts at the next search, 1 s on; a real weak signal's can shut that fast); no_claim=how long the browser takes to show them
def test_end_of_transmission_is_not_held_back():
    text = "ZCZC KE01\nGALE WARNING DOVER\nNNNN"
    # Just enough idle after NNNN to carry its RX copies, then nothing.
    burst = modulate_bits(slot_bits(interleave(ccir476_encode(text), phasing=30, idle=3)), FS, MARK)
    iq = np.concatenate((burst, np.zeros(int(FS * 4), dtype=np.complex64)))
    iq = (iq + hiss(iq.size / FS)[: iq.size]).astype(np.complex64)
    d = NavtexDecoder(FS)
    got, shut_at = "", None
    for i in range(0, iq.size, 512):
        if i <= burst.size < i + 512:
            d._spec_avg[:] = 0
        got += d.process(iq[i : i + 512])
        if shut_at is None and i > burst.size and not d.squelch_open:
            shut_at = i
    assert shut_at is not None and (shut_at - burst.size) / FS < 1.4
    assert got == text


# Value: protects=when DX and RX end up the wrong way round during idle between messages (idle α reads the same either way, so nothing shows it), the decoder swaps back during the next phasing and the next header reads in full; fails_when=the decoder keeps the old pairing until sync is lost (the header prints a stray letter and a gap marker, or is lost); why_new=the live recording printed four headers as Z[…]ZCZC this way; seam=one slot dropped from the idle, as a whole-word slip of the bit clock would; no_claim=a swap in the middle of text
def test_dx_rx_swapped_in_idle_is_put_right_before_the_next_header():
    from skywave_radio.navtex import CODE_ALPHA, CODE_REP

    first, second = "ZCZC SA61\nNCC-HAMBURG\nNNNN", "ZCZC SA62\nNCC-HAMBURG\nNNNN"
    slots = interleave(ccir476_encode(first), phasing=20, idle=0) + [CODE_ALPHA] * 400
    del slots[len(slots) - 150]  # one slot fewer: DX now falls where RX did
    nxt = interleave(ccir476_encode(second), phasing=20)
    assert nxt[0] == CODE_REP
    got, _ = decode(with_noise(modulate_bits(slot_bits(slots + nxt), FS, MARK), 15))
    assert got.endswith(second)
    assert GAP_MARKER not in got


# Value: protects=a long stretch of idle α before a message doesn't lock the decoder onto a framing a few bits off (every framing of repeated α passes 4-of-7, and agrees with itself), so the message's header reads; fails_when=sync both takes the first framing that passes (rather than the one reading idle and phasing signals) and counts a run's self-agreement as DX/RX evidence (either guard alone saves this case); why_new=the live recording lost a header (SB46) this way; seam=none; no_claim=a carrier that stops and restarts between messages
def test_idle_before_a_message_does_not_mislead_sync():
    text = "ZCZC SA67\nNCC-HAMBURG\nNAV. WARN. NO. 643\nNNNN"
    from skywave_radio.navtex import CODE_ALPHA

    slots = [CODE_ALPHA] * 300 + interleave(ccir476_encode(text), phasing=20)
    got, _ = decode(with_noise(modulate_bits(slot_bits(slots), FS, MARK), 15))
    assert got == text


# Value: protects=noise after a transmission, while the squelch is still open, prints nothing (no placeholders, no letters); fails_when=the per-copy trust gate or the sync check lets noise through; why_new=first SITOR-B decoder; seam=none; no_claim=other data modes in the noise
def test_noise_after_a_message_prints_nothing():
    text = "ZCZC KE01\nGALE WARNING DOVER\nNNNN"
    burst = modulate(text, FS, mark_hz=MARK)
    iq = np.concatenate((burst, np.zeros(int(FS * 10), dtype=np.complex64)))
    iq = (iq + hiss(iq.size / FS)[: iq.size]).astype(np.complex64)
    d = NavtexDecoder(FS)
    got, open_s = "", 0.0
    for i in range(0, iq.size, 512):
        got += d.process(iq[i : i + 512])
        if i > burst.size and d.squelch_open:
            open_s += 512 / FS
    assert open_s > 2  # the gates, not the squelch, kept the noise out
    assert got == text


# Value: protects=the decoder reads the published CCIR 476 codes (as the ITU tables write them, 1 = mark) sent least significant bit first, mark on the higher tone, with each RX copy 5 slots after its DX and phasing 2 in the DX slots, checked against a signal built without navtex.py's tables or interleaver; fails_when=the table, bit order, polarity or interleave in navtex.py is wrong (a shared mistake the modulate-based tests can't see); why_new=the RTTY review's lesson; seam=hand-written codes from the published table, and the live 518 kHz recording of 2026-12-01 for bit order, polarity and phasing order; no_claim=stations that send reversed
def test_published_ccir476_independent_of_modulate():
    published = {  # hex as the CCIR 476 table prints it (b6..b0, 1 = mark)
        "ALPHA": 0x0F, "REP": 0x66, "LTRS": 0x5A, "FIGS": 0x36, " ": 0x5C,
        "Z": 0x63, "C": 0x1D, "K": 0x1E, "E": 0x56, "N": 0x59, "O": 0x71,
        "0": 0x2D, "1": 0x2E,  # figures on P and Q
    }  # fmt: skip
    names = ["LTRS", "Z", "C", "Z", "C", " ", "K", "E", "FIGS", "0", "1", "LTRS", " ", "N", "O", "N", "E"]
    # Phasing: RQ in the DX slots, α in the RX slots; then each character's RX
    # copy 5 slots after its DX (slot 2k + 1 carries DX character k − 2).
    dx = ["REP"] * 30 + names + ["ALPHA"] * 12
    slots: list[int] = []
    for k, name in enumerate(dx):
        slots.append(published[name])
        slots.append(published[dx[k - 2]] if k >= 32 else published["ALPHA"])
    bits = [(code >> i) & 1 for code in slots for i in range(7)]  # LSB first
    f = np.repeat(np.where(np.array(bits) > 0, 1785.0, 1615.0), 120)  # 100 baud at 12 kHz
    iq = (0.1 * np.exp(2j * np.pi * np.cumsum(f) / 12000.0)).astype(np.complex64)
    d = NavtexDecoder(12000.0)
    got = "".join(d.process(iq[i : i + 512]) for i in range(0, iq.size, 512)) + d.flush()
    assert got == "ZCZC KE01 NONE"
    assert d.mark_hz == pytest.approx(1785, abs=15)


# The CCIR 476 letters and figures grids (Wikipedia "CCIR 476", from ITU-R
# M.476 and the ARRL Handbook), written out by hand: hex code, letter, figure.
# "_" is a control (ENQ, BEL) that prints nothing.
PUBLISHED_GRID = """
47 A - | 72 B ? | 1D C : | 53 D _ | 56 E 3 | 1B F ! | 35 G & | 69 H £ | 4D I 8
17 J _ | 1E K ( | 65 L ) | 39 M . | 59 N , | 71 O 9 | 2D P 0 | 2E Q 1 | 55 R 4
4B S ' | 74 T 5 | 4E U 7 | 3C V = | 27 W 2 | 3A X / | 2B Y 6 | 63 Z +
"""


# Value: protects=every letter and figure in navtex.py's table is the published one (ITU figures, not US teletype); fails_when=a code in the table is wrong or a figure is the US one; why_new=CCIR 476 is not ITA2 as rtty.py has it; seam=the published grid written out by hand; no_claim=the controls' own meanings
def test_table_matches_published_grid():
    cells = [c.split() for c in PUBLISHED_GRID.replace("\n", "|").split("|") if c.strip()]
    assert len(cells) == 26
    for code, letter, figure in cells:
        dec = Ccir476()
        assert dec.feed(0x5A) + dec.feed(int(code, 16)) == letter
        assert dec.feed(0x36) + dec.feed(int(code, 16)) == ("" if figure == "_" else figure)


# Value: protects=encoding and decoding agree, newlines are CR LF, and the figures shift holds across a space; fails_when=ccir476_encode and Ccir476 drift apart, or a space unshifts; why_new=CCIR 476 has no unshift on space; seam=none; no_claim=the table itself (test_table_matches_published_grid)
def test_ccir476_round_trip_with_figures():
    text = "POSITION 50-30.5N 001-20.0W (APPROX), 12:00 = 1/2 + ?'!&\nNEXT LINE"
    dec = Ccir476()
    assert "".join(dec.feed(c) for c in ccir476_encode(text)) == text


# Value: protects=reverse polarity decodes when asked, and the wrong polarity prints nothing at all; fails_when=reverse is ignored or swaps the wrong tone; why_new=first SITOR-B decoder; seam=none; no_claim=automatic polarity detection (not built)
def test_reverse_polarity():
    # Reversed, mark is the lower tone.
    iq = with_noise(modulate(TEXT, FS, mark_hz=1615, reverse=True), 20)
    got, _ = decode(iq, reverse=True)
    assert got == TEXT
    wrong, _ = decode(iq)
    assert wrong == ""


# Value: protects=block size doesn't change the text, in noise too, so Kiwi frame sizes (and tiny or empty blocks) are safe; fails_when=the DPLL or the bit and word buffers lose or misindex samples at block seams (a nudge past the block's end once crashed the decoder); why_new=a crash on the first real recording; seam=none; no_claim=none
@pytest.mark.parametrize("block", [1, 7, 333, 4096])
def test_block_size_does_not_matter(block):
    text = "ZCZC KE01\nTEST 123\nNNNN"
    got, _ = decode(with_noise(modulate(text, FS, mark_hz=MARK), 20), block=block)
    assert got == text
    assert NavtexDecoder(FS).process(np.zeros(0, dtype=np.complex64)) == ""


# Value: protects=noise alone prints nothing and never opens the squelch; fails_when=the squelch opens on noise; why_new=first SITOR-B decoder; seam=none; no_claim=what the sync and trust gates do with noise (test_noise_after_a_message_prints_nothing)
def test_noise_alone_prints_nothing():
    got, d = decode(hiss(15, seed=3, level=0.01))
    assert got == ""
    assert not d.squelch_open


# Value: protects=splitting out the shared front end left RTTY unchanged: a marginal signal (2 dB, with errors, the squelch closing between overs) decodes to exactly the text and mark main's decoder gave before the split; fails_when=the refactor moved RTTY's search, squelch, replay, level gate or slicer; why_new=shared code is new; seam=rtty.py/navtex.py, golden output recorded from main at 7ba85da; no_claim=CPU cost
def test_rtty_decodes_as_before_the_split():
    text = "CQ CQ DE W1AW RYRY 73 THE QUICK BROWN FOX 0123456789 " * 2
    iq = rtty.modulate(text, FS, mark_hz=1585)
    rng = np.random.default_rng(5)
    var = np.mean(np.abs(iq) ** 2) / 10 ** (2 / 10) * FS / 3000
    gap = np.zeros(int(FS * 8), dtype=np.complex64)
    iq = np.concatenate((gap, iq, gap, iq[: iq.size // 2], gap))
    iq = (iq + np.sqrt(var / 2) * (rng.standard_normal(iq.size) + 1j * rng.standard_normal(iq.size))).astype(np.complex64)
    d = rtty.RttyDecoder(FS)
    got = "".join(d.process(iq[i : i + 512]) for i in range(0, iq.size, 512))
    assert got == (
        "CQ CQ DE W1AW RYRY 73 THE QUIC BROWN FOX012345789 CQ CQ DE W1AW RYRY 73 THE QUICK BROW FOX 0123456789 "
        "CQ CQ E W1AWRYRY 73 TE QUICK BROWN FOX 012345678"
    )
    assert d.mark_hz == pytest.approx(1588.062646484375)
    assert not d.squelch_open


# Value: protects=a copy that arrives as a phasing or idle signal (α, β or RQ, all of which pass 4-of-7) never outvotes the real character in the other copy, in either slot; fails_when=_decide drops its DX-is-a-signal or RX-is-a-signal branch, or treats a signal as a disagreeing letter, so the character prints as a placeholder; why_new=modulate-built streams only ever put a signal against a signal (RQ against α), so the text-against-signal branches never ran; seam=hand-made slot stream with single copies overwritten; no_claim=a station that interleaves phasing differently
def test_signal_in_one_copy_does_not_outvote_the_character():
    from skywave_radio.navtex import CODE_ALPHA, CODE_BETA, CODE_REP

    text = "ZCZC KE01\nGALE WARNING DOVER\nNNNN"
    slots, dx, rx = message_slots(text)
    codes = ccir476_encode(text)
    i_g, i_w, i_d = (codes.index(ccir476_encode(c)[1]) for c in "GWD")
    slots[dx[i_g]] = CODE_ALPHA  # signal in the DX slot, the letter in RX
    slots[rx[i_w]] = CODE_BETA  # the letter in DX, signal in the RX slot
    slots[dx[i_d]] = CODE_REP
    got, _ = decode(modulate_bits(slot_bits(slots), FS, MARK))
    assert got == text


# Value: protects=two transmissions with the carrier off (squelch shut) between them print both in full with no gap marker, because the first ended with NNNN; fails_when=the end-of-message (NNNN) check in _show is lost, or the shown-text state is reset wrongly, so every message after the first starts with a false "text lost" marker; why_new=every other test decodes one transmission or back-to-back messages on one carrier; seam=none (two modulate() bursts with hiss between); no_claim=a message without NNNN (cut off, which should show a marker)
def test_separate_transmissions_print_no_gap_marker():
    first, second = "ZCZC KE01\nGALE WARNING DOVER\nNNNN", "ZCZC KE02\nFOG PORTLAND\nNNNN"
    # At this level the squelch takes about 12 s to shut after a carrier stops.
    burst1 = modulate(first, FS, mark_hz=MARK)
    gap = np.zeros(int(FS * 15), dtype=np.complex64)
    iq = np.concatenate((burst1, gap, modulate(second, FS, mark_hz=MARK), gap))
    iq = (iq + hiss(iq.size / FS)[: iq.size]).astype(np.complex64)
    d = NavtexDecoder(FS)
    got, shut = "", False
    for i in range(0, iq.size, 512):
        got += d.process(iq[i : i + 512])
        shut |= burst1.size < i < burst1.size + gap.size and not d.squelch_open
    assert shut  # the squelch really closed between the two
    assert got == first + second


# Value: protects=a fade long enough to shut the squelch mid-message still prints one gap marker where text went missing when the signal returns, and the letters after it wait for a shift; fails_when=the shown-text state (last position, message running) is reset with the slicer on a squelch restart, so a cut-off warning reads as if complete; why_new=test_mid_message_fade_prints_one_gap_marker's 2 s fade never shuts the squelch (it covers lost sync only); seam=a hand-made fade (15 s of the signal cut under steady noise; at this level the squelch takes about 12 s to shut); no_claim=a different station appearing during the fade
def test_fade_that_shuts_the_squelch_still_prints_a_gap_marker():
    first = "ZCZC KA01\nSEARCH AND RESCUE. VESSEL MISSING NEAR DOVER.\n"
    middle = "LOST IN THE FADE " * 14
    rest = "REPORT TO MRCC ON CH 16. KEEP A SHARP LOOKOUT.\nNNNN"
    iq = modulate(first + middle + rest, FS, mark_hz=MARK)
    k = len(ccir476_encode(first)) + 5
    lost_from = int(2 * (21 + k) * BITS / 100 * FS)
    fade = int(15.0 * FS)
    iq[lost_from : lost_from + fade] = 0
    iq = np.concatenate((iq, np.zeros(int(FS * 6), dtype=np.complex64)))
    iq = (iq + hiss(iq.size / FS)[: iq.size]).astype(np.complex64)
    d = NavtexDecoder(FS)
    got, shut = "", False
    for i in range(0, iq.size, 512):
        got += d.process(iq[i : i + 512])
        shut |= lost_from < i < lost_from + fade and not d.squelch_open
    assert shut  # the fade really shut the squelch
    assert got.count(GAP_MARKER) == 1
    before, after = got.split(GAP_MARKER)
    assert before.startswith(first) and middle.startswith(before[len(first) :])
    unsure, sure = after.split("16", 1)
    assert not unsure.strip(PLACEHOLDER + " \n")
    assert sure == ". KEEP A SHARP LOOKOUT.\nNNNN"


def end_transmission(burst: np.ndarray, how: str) -> str:
    """Decode `burst` as a transmission that ends with it: the file ends there
    (`eof`, the script's flush), or hiss follows and the squelch shuts
    (`shut`, its spectrum average wiped by hand as in
    test_end_of_transmission_is_not_held_back)."""
    if how == "eof":
        got, d = decode(burst)
        return got + d.flush()
    iq = np.concatenate((burst, np.zeros(int(FS * 4), dtype=np.complex64)))
    iq = (iq + hiss(iq.size / FS)[: iq.size]).astype(np.complex64)
    d = NavtexDecoder(FS)
    got = ""
    for i in range(0, iq.size, 512):
        if i <= burst.size < i + 512:
            d._spec_avg[:] = 0
        got += d.process(iq[i : i + 512])
    return got


# Value: protects=a bit slip in the last 1.4 s of a transmission (too close to the end for the slip lookahead to see it whole) prints no wrong character, at the end of a file or as the squelch shuts; fails_when=held-back characters are let out unchecked, or a character decided from one copy with little clean signal after it is printed as a guess (it printed NNNM for NNNN, or a K after NNNN); why_new=Codex outside review of #214 (23 of 88 such slips printed wrong text, 6 now: a slip inside NNNN or idle reads the same in every framing); seam=the slip made by hand in the bit stream; no_claim=every slip near the end (the cases picked are ones that printed wrong text before the fix)
@pytest.mark.parametrize("op,back,how", [("add", 52, "eof"), ("add", 66, "eof"), ("add", 10, "shut"), ("add", 24, "shut")])
def test_slip_at_the_end_of_a_transmission_prints_no_wrong_text(op, back, how):
    bits = slot_bits(interleave(ccir476_encode(SLIP_TEXT), phasing=22, idle=3))
    cut = len(bits) - back
    if op == "drop":
        del bits[cut]
    else:
        bits.insert(cut, bits[cut])
    got = end_transmission(with_noise(modulate_bits(bits, FS, MARK), 20, seed=back), how)
    assert only_gaps(got, SLIP_TEXT)
    assert got.startswith(SLIP_TEXT[:60])


# Value: protects=characters with no trusted copy at the very end of a transmission show as a gap marker, not as a clean ending; fails_when=the placeholders held for the next text character are dropped when the file ends, so a damaged tail reads as complete; why_new=Codex outside review of #214; seam=both copies of the last letters damaged by hand; no_claim=how many characters were lost
def test_damaged_end_of_a_transmission_shows_a_gap_marker():
    text = "ZCZC KE01\nGALE WARNING DOVER"
    slots, dx, rx = message_slots(text)
    slots = slots[: rx[-1] + 1]  # the transmission ends with the last RX copy
    for k in (-3, -2, -1):  # VER: both copies fail the check
        slots[dx[k]] ^= 1 << 6
        slots[rx[k]] ^= 1 << 5
    got, d = decode(modulate_bits(slot_bits(slots), FS, MARK))
    got += d.flush()
    assert got == "ZCZC KE01\nGALE WARNING DO" + GAP_MARKER


# Value: protects=text decided in the block where the squelch shuts is shown even when nothing else is held back; fails_when=that block's characters are thrown away whenever _flush has nothing to add; why_new=Claude adversarial and Codex outside reviews of #214 (not reached by 108 synthetic fades, so the case is made by hand); seam=_slice and _flush replaced for the closing block; no_claim=how often a real fade does this
def test_text_decided_as_the_squelch_shuts_is_shown():
    text = "ZCZC KE01\nGALE WARNING DOVER\nNNNN"
    burst = modulate_bits(slot_bits(interleave(ccir476_encode(text), phasing=30, idle=3)), FS, MARK)
    iq = np.concatenate((burst, np.zeros(int(FS * 4), dtype=np.complex64)))
    iq = (iq + hiss(iq.size / FS)[: iq.size]).astype(np.complex64)
    d = NavtexDecoder(FS)
    slice_ = d._slice

    def closing_block(dd, ee):
        chars = slice_(dd, ee)
        return chars + [(d._shown_to + 100 * d._spb, "Q")] if not d.squelch_open else chars

    got = ""
    for i in range(0, iq.size, 512):
        if i <= burst.size < i + 512:
            d._spec_avg[:] = 0
            d._slice = closing_block
            d._flush = lambda: []
        got += d.process(iq[i : i + 512])
    # (The NNNN held back is lost with the replaced _flush.)
    assert got.startswith("ZCZC KE01\nGALE WARNING DOVER") and got.endswith("Q")
