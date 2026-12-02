"""scripts/decode_navtex_wav.py and decode_rtty_wav.py (through fskwav.py), run
as a user would on a WAV written the way record_iq.py writes one."""

import json
import re
import subprocess
import sys
import wave
from pathlib import Path

import numpy as np

from skywave_radio import navtex, rtty

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
# A Kiwi's real rate is never a round 12 kHz: the WAV header holds it rounded,
# the .json sidecar exactly.
FS = 12001.3


def write_record_iq_wav(path: Path, iq: np.ndarray) -> None:
    """As record_iq.py does: 16-bit stereo I/Q, and a sidecar with the exact rate."""
    interleaved = np.empty(iq.size * 2, dtype="<i2")
    interleaved[0::2] = np.clip(iq.real * 32768, -32768, 32767)
    interleaved[1::2] = np.clip(iq.imag * 32768, -32768, 32767)
    with wave.open(str(path), "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(int(round(FS)))
        w.writeframes(interleaved.tobytes())
    path.with_suffix(path.suffix + ".json").write_text(json.dumps({"sampleRate": FS, "samples": int(iq.size)}))


def run(script: str, *args: str) -> str:
    done = subprocess.run(
        [sys.executable, str(SCRIPTS / script), *args], capture_output=True, text=True, timeout=120, check=True
    )
    return done.stdout


# Value: protects=decode_navtex_wav.py decodes a record_iq.py WAV end to end (finds the tone pair, prints each line, and prints what the decoder still holds back when the file ends mid-signal); fails_when=the script or fskwav.py's shared loop breaks, or the end-of-file flush is dropped so the closing NNNN never prints; why_new=#214 acceptance (the WAV script runs on a record_iq.py WAV) had no test; seam=a synthetic WAV in record_iq.py's format, the scripts run as subprocesses; no_claim=the sidecar's exact rate (the rounded rate decodes too), or real Kiwi recordings (checked by hand on the 2026-12-01 518 kHz captures)
def test_navtex_script_decodes_a_record_iq_wav(tmp_path):
    text = "ZCZC KE01\nGALE WARNING 7\nNNNN"
    # The file ends 0.4 s after the message, squelch still open: the last
    # characters are still held back for the slip check when it ends.
    slots = navtex.interleave(navtex.ccir476_encode(text), phasing=20, idle=3)
    iq = navtex.modulate_bits(navtex.slot_bits(slots), FS, 1785.0, amp=0.3)
    wav = tmp_path / "navtex.wav"
    write_record_iq_wav(wav, iq)
    out = run("decode_navtex_wav.py", str(wav))
    lines = [ln.strip() for ln in out.splitlines() if ln.startswith("  ")]
    assert lines == ["ZCZC KE01", "GALE WARNING 7", "NNNN"]
    mark = float(re.search(r"mark (\d+) Hz", out).group(1))
    assert abs(mark - 1785) < 25  # the tone search finds it to a few FFT bins
    # The other polarity reads as nothing, never as garbage.
    assert not [ln for ln in run("decode_navtex_wav.py", "--reverse", str(wav)).splitlines() if ln.strip() and not ln.startswith("==")]


# Value: protects=decode_rtty_wav.py still decodes a record_iq.py WAV after its loop moved into fskwav.py; fails_when=the move breaks the RTTY wrapper (import, decoder class or arguments); why_new=#214 moved the shared loop out of decode_rtty_wav.py; seam=a synthetic WAV in record_iq.py's format, the script run as a subprocess; no_claim=decoding quality (test_rtty.py covers it)
def test_rtty_script_decodes_a_record_iq_wav(tmp_path):
    iq = rtty.modulate("CQ CQ DE W1AW RYRY", FS, 1000.0)
    wav = tmp_path / "rtty.wav"
    write_record_iq_wav(wav, iq)
    out = run("decode_rtty_wav.py", str(wav))
    assert "CQ CQ DE W1AW RYRY" in out
