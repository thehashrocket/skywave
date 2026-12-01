import importlib.util
import struct
from pathlib import Path

import numpy as np
import pytest
from scipy import signal

from skywave_radio.dsp import (
    AGC,
    SPECTRUM_FLOOR_MARGIN_DB,
    SPECTRUM_STEP_DB,
    Demodulator,
    Spectrum,
    StatefulFIR,
    complex_bandpass,
    encode_audio,
    encode_spectrum,
    int16_iq_to_complex,
)

from .frames import decode_spectrum

FS = 12000.0
SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"


def tone(freq_hz: float, seconds: float = 1.0, amp: float = 0.2) -> np.ndarray:
    t = np.arange(int(FS * seconds)) / FS
    return (amp * np.exp(2j * np.pi * freq_hz * t)).astype(np.complex64)


def dominant_hz(audio: np.ndarray) -> float:
    spec = np.abs(np.fft.rfft(audio * np.hanning(audio.size)))
    return float(np.fft.rfftfreq(audio.size, 1 / FS)[np.argmax(spec)])


def run(demod: Demodulator, iq: np.ndarray, block: int = 600) -> np.ndarray:
    return np.concatenate([demod.process(iq[i : i + block]) for i in range(0, iq.size, block)])


def power_at(x: np.ndarray, taps: np.ndarray) -> float:
    from scipy.signal import lfilter

    return float(np.mean(np.abs(lfilter(taps, 1.0, x)[500:]) ** 2))


def test_complex_bandpass_keeps_one_side():
    taps = complex_bandpass(FS, 300, 2700)
    assert power_at(tone(1500), taps) > 100 * power_at(tone(-1500), taps)


def test_am_recovers_modulating_tone():
    t = np.arange(int(FS * 2)) / FS
    iq = (0.3 * (1 + 0.5 * np.sin(2 * np.pi * 440 * t))).astype(np.complex64)
    audio = run(Demodulator(FS, "am"), iq)
    assert abs(dominant_hz(audio[int(FS):]) - 440) < 5


@pytest.mark.parametrize("mode,freq,expect_audible", [
    ("usb", 1000, True),
    ("usb", -1000, False),
    ("lsb", -1000, True),
    ("lsb", 1000, False),
])
def test_ssb_sideband_selection(mode, freq, expect_audible):
    # Same input level for both; the AGC would normalize either, so compare
    # pre-AGC energy through the demod's filter instead.
    demod = Demodulator(FS, mode)
    filtered = demod._filter.process(tone(freq))
    energy = float(np.mean(filtered.real[1000:] ** 2))
    assert (energy > 1e-3) is expect_audible


def test_usb_tone_comes_out_at_its_offset():
    audio = run(Demodulator(FS, "usb"), tone(1000, 2))
    assert abs(dominant_hz(audio[int(FS):]) - 1000) < 5


def test_agc_brings_weak_and_strong_signals_to_similar_levels():
    weak = run(Demodulator(FS, "usb"), tone(1000, 2, amp=0.001))
    strong = run(Demodulator(FS, "usb"), tone(1000, 2, amp=0.5))
    rms = lambda x: float(np.sqrt(np.mean(x[int(FS):] ** 2)))
    assert 0.5 < rms(weak) / rms(strong) < 2.0
    assert np.max(np.abs(strong)) <= 1.0


def test_agc_handles_empty_and_odd_blocks():
    agc = AGC(FS)
    assert agc.process(np.zeros(0)).size == 0
    assert agc.process(np.ones(7) * 0.1).size == 7


def test_spectrum_peak_lands_in_right_bin():
    frames = Spectrum(FS, nfft=1024, bins=512, rate_hz=10).process(tone(3000, 1))
    assert len(frames) >= 9
    db = frames[-1].db
    freqs = np.linspace(-FS / 2, FS / 2, db.size, endpoint=False)
    assert abs(freqs[np.argmax(db)] - 3000) < 30


def test_int16_conversion():
    out = int16_iq_to_complex(np.array([16384, -16384, 0, 32767], dtype=np.int16))
    assert out[0] == pytest.approx(0.5 - 0.5j)
    assert out.dtype == np.complex64


# Value: protects=full-scale audio stays full scale on the wire; fails_when=the encoder scales by 32768 and +1.0 wraps to -32768 (a click); why_new=no test covered frame encoding; seam=none; no_claim=playback in a browser
def test_encode_audio_full_scale_does_not_wrap():
    samples = np.frombuffer(encode_audio(np.array([1.0, -1.0, 0.0, 0.5, 1.5], dtype=np.float32)), dtype="<i2")
    assert samples.tolist() == [32767, -32767, 0, 16384, 32767]


# Value: protects=the waterfall's noise floor survives the uint8 row; fails_when=the base moves to the row max or the clamp is dropped; why_new=Codex reproduced a 47 dB floor shift with a max anchor; seam=none; no_claim=waterfall pixels
def test_encode_spectrum_keeps_the_noise_floor_and_clamps():
    rng = np.random.default_rng(0)
    db = np.full(512, -200.0)  # exact zeros outside the Kiwi's passband
    db[64:448] = rng.uniform(-140, -120, 384)  # noise floor
    db[256] = -20.0  # a strong station, 180 dB above the zeros
    payload = encode_spectrum(db.astype(np.float32))
    assert len(payload) == 4 + 512
    out = decode_spectrum(payload)
    floor = np.percentile(db, 20)  # -200: a quarter of the row is zeros
    assert np.percentile(out, 20) == pytest.approx(floor, abs=SPECTRUM_STEP_DB / 2)
    noise = np.r_[64:256, 257:448]
    assert np.abs(out[noise] - db[noise]).max() <= SPECTRUM_STEP_DB / 2 + 1e-4
    assert out[0] == pytest.approx(-200.0, abs=SPECTRUM_STEP_DB / 2)
    # The station clamps at the top of the window, still far past the 52 dB
    # above the floor where the waterfall is already full white.
    assert out[256] > floor + 100


# Value: protects=a spike far above the floor clamps to 255 without wrapping or dragging its neighbours; fails_when=the clip is dropped so the uint8 cast wraps; why_new=the floor test only clamps a station in a row of zeros; seam=none; no_claim=waterfall pixels
def test_encode_spectrum_clamps_far_above_the_floor():
    db = np.full(512, -130.0)
    db[0] = 0.0  # 130 dB above a floor the window only reaches 107.5 dB over
    payload = encode_spectrum(db)
    out = decode_spectrum(payload)
    assert payload[4] == 255
    assert out[1] == pytest.approx(-130.0, abs=SPECTRUM_STEP_DB / 2)


# Value: protects=bins far under the noise floor (deep nulls, filter skirts) clamp to the base instead of wrapping to the top of the row; fails_when=the lower clip bound is dropped so negative steps wrap through the uint8 cast and draw nulls as strong signals; why_new=the existing tests never put a bin below the base; seam=none; no_claim=waterfall pixels
def test_encode_spectrum_clamps_far_below_the_floor():
    db = np.full(512, -130.0)
    db[:40] = -300.0  # under 20% of the row, so the floor stays at -130
    out = decode_spectrum(encode_spectrum(db))
    base = -130.0 - SPECTRUM_FLOOR_MARGIN_DB
    assert out[:40] == pytest.approx(np.full(40, base), abs=SPECTRUM_STEP_DB / 2)
    assert out[40:] == pytest.approx(np.full(472, -130.0), abs=SPECTRUM_STEP_DB / 2)


# Value: protects=the 0x04 bytes the browser decodes with its own hardcoded 0.5 dB step; fails_when=SPECTRUM_STEP_DB or SPECTRUM_FLOOR_MARGIN_DB changes on the Python side only; why_new=the other tests decode with the module's own constants; seam=none; no_claim=the browser side (use-radio.test.ts pins it)
def test_encode_spectrum_wire_format_golden():
    db = np.full(512, -130.0, dtype=np.float32)
    db[0] = -110.0
    payload = encode_spectrum(db)
    assert payload[:4] == struct.pack("<f", -150.0)
    assert payload[4] == 80
    assert payload[5:] == bytes([40] * 511)


# Value: protects=the base sits at the row's 20th percentile, the floor the waterfall's FLOOR_PERCENTILE levels on; fails_when=SPECTRUM_FLOOR_PERCENTILE moves (15 gives -220, 25 gives -150) without the waterfall; why_new=the golden row is flat, so any percentile gives the same base; seam=none; no_claim=the TypeScript side's constant
def test_encode_spectrum_base_follows_the_20th_percentile():
    db = np.full(512, -130.0, dtype=np.float32)
    db[:92] = -200.0  # 18% of the row
    db[92:113] = -170.0  # bins 18%-22%, where the 20th percentile falls
    payload = encode_spectrum(db)
    assert payload[:4] == struct.pack("<f", -190.0)
    assert payload[4] == 0 and payload[4 + 100] == 40 and payload[4 + 200] == 120


# Value: protects=the base uses the waterfall's order statistic (sorted[floor(n*0.2)]), so a jump at the 20% mark doesn't clip the floor bins; fails_when=encode_spectrum goes back to np.percentile's interpolation (base -198 here, lifting the -200 bins); why_new=Codex found the two definitions disagree on such rows; seam=none; no_claim=the TypeScript side
def test_encode_spectrum_floor_matches_the_waterfalls_order_statistic():
    db = np.full(512, -90.0, dtype=np.float32)
    db[:103] = -200.0  # sorted[102] is -200, sorted[103] is -90
    payload = encode_spectrum(db)
    assert payload[:4] == struct.pack("<f", -220.0)
    assert decode_spectrum(payload)[0] == pytest.approx(-200.0)


def _synth_iq(seconds: float = 3.0) -> np.ndarray:
    """scripts/make_test_signal.py's signal (AM, a tone, keyed CW, noise): the golden input."""
    spec = importlib.util.spec_from_file_location("make_test_signal", SCRIPTS / "make_test_signal.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod.synth(FS, seconds, seed=1)


class _LfilterFIR:
    """The filter as it was before #153: scipy's lfilter, the reference."""

    def __init__(self, taps: np.ndarray):
        self.taps = taps
        self._zi = np.zeros(len(taps) - 1, dtype=np.complex128)

    def process(self, x: np.ndarray) -> np.ndarray:
        y, self._zi = signal.lfilter(self.taps, 1.0, x, zi=self._zi)
        return y


def _blocks(iq: np.ndarray, sizes=(512, 1, 37, 600, 254, 255, 1024)):
    i, k = 0, 0
    while i < iq.size:
        n = sizes[k % len(sizes)]
        yield iq[i : i + n]
        i, k = i + n, k + 1


# Value: protects=the band-pass filter's output across block seams, including blocks shorter than the 255 taps, matches one long filter as lfilter gave it; fails_when=StatefulFIR carries the wrong history (an off-by-one, history from output, or one block too few), which clicks at every seam; why_new=#153 replaced lfilter with np.convolve for CPU; seam=none; no_claim=rounding below complex64 precision
def test_fir_matches_lfilter_across_block_seams():
    iq = _synth_iq()
    taps = complex_bandpass(FS, 300, 2700)
    new, ref = StatefulFIR(taps), _LfilterFIR(taps)
    for block in _blocks(iq):
        assert np.allclose(new.process(block), ref.process(block), rtol=0, atol=2e-6)
    assert new.process(np.zeros(0, np.complex64)).size == 0
    # An empty block leaves the history alone.
    nxt = iq[:512]
    assert np.allclose(new.process(nxt), ref.process(nxt), rtol=0, atol=2e-6)


# Value: protects=listeners hear the same audio after #153's filter change: every mode's int16 wire audio is within one step of the lfilter path's on a synthetic I/Q block at real and odd block sizes; fails_when=the new filter, or the complex64 it now hands the AM detector, DC blocker and AGC, changes audio by more than rounding; why_new=#153 golden-output requirement for a changed DSP stage; seam=Demodulator._filter swapped for the reference; no_claim=perceived quality, which this keeps rather than measures
@pytest.mark.parametrize("mode", ["am", "usb", "lsb", "cw"])
def test_demod_audio_matches_the_lfilter_path(mode):
    iq = _synth_iq()
    new = Demodulator(FS, mode)
    ref = Demodulator(FS, mode)
    ref._filter = _LfilterFIR(ref._filter.taps)
    for block in _blocks(iq):
        a = np.frombuffer(encode_audio(new.process(block)), dtype="<i2").astype(int)
        b = np.frombuffer(encode_audio(ref.process(block)), dtype="<i2").astype(int)
        assert np.abs(a - b).max(initial=0) <= 1
