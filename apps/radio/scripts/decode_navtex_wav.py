"""Decode NAVTEX from a recorded I/Q WAV (record_iq.py / record_window.py output).

    python scripts/decode_navtex_wav.py capture.wav [--reverse] [--mark 1785] [--search -4800 4800]

Runs the radio service's NavtexDecoder over the file as the live session would,
and prints the text with the time into the file and the tone pair it locked on.
By default it searches the whole ±5 kHz the Kiwi sends, so the dial needn't be
set for USB. Run it with and without --reverse to see which polarity a station
uses. A `*` is a character neither of whose two copies came through, and
`[…]` marks text lost to a fade.
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import fskwav  # noqa: E402

from skywave_radio.navtex import NavtexDecoder  # noqa: E402

if __name__ == "__main__":
    fskwav.main(NavtexDecoder, __doc__)
