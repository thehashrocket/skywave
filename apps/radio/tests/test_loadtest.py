"""scripts/loadtest.py measures the radio's CPU per listening session (#153).
The Docker parts run by hand; these cover what decides its numbers."""

import asyncio
import importlib.util
import sys
import time
from pathlib import Path

import pytest
import uvicorn
from websockets.asyncio.client import connect
from websockets.asyncio.server import serve

from skywave_radio.kiwi import parse_snd
from skywave_radio.server import create_app

from .fakekiwi import RATE, FakeKiwi
from .test_server import settings

RADIO = Path(__file__).resolve().parents[1]
SCRIPT = RADIO / "scripts/loadtest.py"
_spec = importlib.util.spec_from_file_location("loadtest", SCRIPT)
loadtest = importlib.util.module_from_spec(_spec)
# Registered first: its dataclasses look their module up by name.
sys.modules["loadtest"] = loadtest
_spec.loader.exec_module(loadtest)


async def iq_seconds(kiwi: FakeKiwi, window: float) -> float:
    """Seconds of I/Q a client receives from the fake over `window` wall seconds."""
    async with connect(f"ws://127.0.0.1:{kiwi.port}/kiwi/1/SND", max_size=None) as ws:
        await ws.send("SET auth t=kiwi p=")
        await ws.send("SET mod=iq low_cut=-5000 high_cut=5000 freq=7200")
        while (await ws.recv())[:3] != b"SND":
            pass
        samples, end = 0, time.monotonic() + window
        while time.monotonic() < end:
            frame = await ws.recv()
            if frame[:3] == b"SND":
                samples += parse_snd(frame[3:]).samples.size
        return samples / RATE


# Value: protects=the load test feeds each listener a real Kiwi's frame rate, so its CPU per listener isn't inflated 4x by the tests' fast fake; fails_when=FakeKiwi(realtime=True) streams faster or slower than real time (e.g. the deadline is dropped and sends add up); why_new=the fake only had a fixed 4x pace; seam=FakeKiwi.realtime; no_claim=a real Kiwi's exact block size
async def test_realtime_fake_streams_at_the_real_rate():
    async with FakeKiwi(realtime=True) as kiwi:
        got = await iq_seconds(kiwi, 1.5)
    # gstack-timing-ok: wide on purpose; a loaded CI runner can stall the window's end, and the regression this guards (the 4x default pace) gives ~6.
    assert 1.0 < got < 2.5


def _step(n, cpu_s, audio_s, view_rows, wall_s=10.0, rate=12000.0):
    before = [loadtest.Counts() for _ in range(n)]
    after = [loadtest.Counts(int(rate * a), 100, v) for a, v in zip(audio_s, view_rows)]
    return loadtest.summarize(n, wall_s, cpu_s, [rate] * n, before, after)


# Value: protects=CPU is read from cgroup usage_usec as a share of one core, and "per listener" is the cost above the idle step, not total/N (which made one listener look 2-3x dearer than the fifteenth); a cpu.stat without usage_usec (cgroup v1, the wrong file) stops the run instead of reading as 0% CPU; fails_when=the usec parsing, the share or the idle subtraction is wrong, or a missing usage_usec falls back to a number; why_new=#153 review found total/N in the first table; seam=loadtest.parse_cpu_usec/summarize/table; no_claim=that docker exec's own cat is free (a few ms per window)
def test_cpu_share_and_per_listener_above_idle():
    assert loadtest.parse_cpu_usec("usage_usec 2500000\nuser_usec 2000000\nsystem_usec 500000\n") == 2_500_000
    with pytest.raises(ValueError, match="usage_usec"):
        loadtest.parse_cpu_usec("user_usec 2000000\nsystem_usec 500000\n")
    idle = _step(0, 0.2, [], [])
    two = _step(2, 1.2, [10, 10], [100, 100])
    assert idle.cpu_pct == 2.0 and two.cpu_pct == 12.0
    assert "| 2 | 12.0% | 5.00% |" in loadtest.table([idle, two])
    # Without an idle step there's nothing to subtract, so no per-listener figure.
    assert "| 2 | 12.0% | – |" in loadtest.table([two])


# Value: protects=a step whose numbers don't describe its listeners is marked INVALID: one listener's audio behind, a catch-up burst above real time, or one listener's waterfall stalled while the others' average looks fine; the table's worst-audio column names the listener furthest from real time, behind as well as ahead; fails_when=the 95-105% audio range or the per-listener 80% waterfall floor is dropped or averaged away, or the worst column takes a plain max or min of the ratios (hiding a listener behind real time, or a catch-up burst ahead of it) instead of the one furthest from 1.0; why_new=#153 silent-failure review; seam=loadtest.Step.valid/table; no_claim=why a listener fell behind
def test_a_step_is_invalid_when_any_listener_is_off():
    assert _step(2, 1.0, [10, 10], [100, 100]).valid
    behind = _step(2, 1.0, [10, 9], [100, 100])
    assert not behind.valid
    assert "| 0.900 INVALID |" in loadtest.table([behind])
    burst = _step(2, 1.0, [10, 11], [100, 100])
    assert not burst.valid
    assert "| 1.100 INVALID |" in loadtest.table([burst])
    # Both sides off: the burst is further from real time than the lag, so it's the one shown.
    assert "| 1.100 INVALID |" in loadtest.table([_step(2, 1.0, [9.5, 11], [100, 100])])
    slow_view = _step(2, 1.0, [10, 10], [100, 30])
    assert not slow_view.valid
    assert "INVALID" in loadtest.table([slow_view])
    assert _step(0, 0.1, [], []).valid


# Value: protects=a --decode step is INVALID when any listener's decoder isn't locked at the window's end or sent no text in it, so a decoder that lost the signal isn't reported as a decoder's cost; a step without a decoder, or the 0-listener step of a --decode run, ignores decoding; fails_when=the decode check is dropped, averaged across listeners, applied to steps with no decoder, or fails an idle step with no decoders (every --decode run INVALID); why_new=#215 measures decoder CPU; seam=loadtest.Step.valid/table; no_claim=why a decoder didn't lock
def test_a_decode_step_is_invalid_when_any_decoder_is_idle():
    def step(chars, states):
        before = [loadtest.Counts() for _ in chars]
        after = [loadtest.Counts(120000, 100, 100, c) for c in chars]
        return loadtest.summarize(len(chars), 10.0, 1.0, [12000.0] * len(chars), before, after, states)

    good = step([50, 40], ["locked", "locked"])
    assert good.valid and good.decoded_per_s == [5.0, 4.0]
    assert "| 4.0 |" in loadtest.table([good])
    silent = step([50, 0], ["locked", "locked"])
    assert not silent.valid
    unlocked = step([50, 40], ["locked", "searching"])
    assert not unlocked.valid and "(not locked)" in loadtest.table([unlocked])
    # The 0-listener step a --decode run needs for "above idle": nothing to fail on.
    idle = step([], [])
    assert idle.valid and loadtest.table([idle]).endswith("| – |")
    # No decoder on: no decode figures, and nothing to fail on.
    plain = _step(2, 1.0, [10, 10], [100, 100])
    assert plain.valid and plain.decoded_per_s is None
    assert loadtest.table([plain]).endswith("| 10.0 | – |")


# Value: protects=a listener the radio hangs up on counts as failed instead of as "fell behind" or not at all; fails_when=Listener.run lets a clean close end it with no error; why_new=#153 silent-failure review; seam=a bare websockets server that accepts and closes; no_claim=which close codes the radio uses
async def test_a_clean_close_is_an_error():
    async def hang_up(ws):
        await ws.recv()

    async with serve(hang_up, "127.0.0.1", 0) as server:
        port = server.sockets[0].getsockname()[1]
        li = loadtest.Listener(f"ws://127.0.0.1:{port}/ws", "127.0.0.1", 1)
        await asyncio.wait_for(li.run(), 5)
    assert li.error and "closed" in li.error


# Value: protects=the printed hot-spot list ranks functions by self time across lines of the same function; fails_when=leaf parsing keeps line numbers (splitting one function into many rows) or counts inclusive time; why_new=new script; seam=loadtest.top_self; no_claim=py-spy's raw format across major versions
def test_top_self_groups_by_function():
    raw = "\n".join(
        [
            "process 1:uvicorn;run (server.py:10);process (dsp.py:57) 30",
            "process 1:uvicorn;run (server.py:10);process (dsp.py:58) 10",
            "process 1:uvicorn;run (server.py:10);send (session.py:604) 60",
        ]
    )
    assert loadtest.top_self(raw) == [("send (session.py)", 0.6), ("process (dsp.py)", 0.4)]


# Value: protects=a harness listener really exercises audio plus the waterfall view against the radio, end to end; fails_when=the tune or view message drifts from what session.py accepts (e.g. "source":"list" refuses the fake, a renamed field), or frame tags are miscounted; why_new=new script; seam=in-process uvicorn instead of the Docker image; no_claim=CPU figures, real-time pacing on a busy CI runner (the fake's own test covers pace), or the Docker/compose wiring
async def test_listener_gets_audio_and_view():
    app = create_app(settings(max_sessions=4, max_sessions_per_receiver=4))
    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=0, log_level="warning"))
    serving = asyncio.create_task(server.serve())
    try:
        while not server.started:
            await asyncio.sleep(0.01)
        port = server.servers[0].sockets[0].getsockname()[1]
        async with FakeKiwi(realtime=True, wf_interval=0.1) as kiwi:
            li = loadtest.Listener(f"ws://127.0.0.1:{port}/ws", "127.0.0.1", kiwi.port)
            task = asyncio.create_task(li.run())
            await asyncio.wait_for(li.listening.wait(), 10)
            for _ in range(100):
                if li.counts.view_rows and li.counts.spectrum_rows:
                    break
                await asyncio.sleep(0.05)
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)
        assert li.error is None
        assert li.sample_rate == 12000.0
        c = li.counts
        assert c.audio_samples > 0 and c.spectrum_rows > 0 and c.view_rows > 0
    finally:
        server.should_exit = True
        await serving


# Value: protects=a --decode listener tunes USB, turns its decoder on after Listen, and counts the decoded text and the decoder's state, against the real radio; fails_when=the decode request drifts from what session.py accepts (a decode error), it's sent before listening, the fake's FSK isn't what the decoder locks to, or decoded text isn't counted; why_new=#215 measures decoder CPU; seam=in-process uvicorn and FakeKiwi streaming loadtest.decode_signal; no_claim=CPU figures or the Docker wiring
@pytest.mark.timeout(60)
@pytest.mark.parametrize("mode", ["rtty", "navtex"])
async def test_decoding_listener_locks_and_counts_text(mode):
    app = create_app(settings(max_sessions=4, max_sessions_per_receiver=4))
    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=0, log_level="warning"))
    serving = asyncio.create_task(server.serve())
    try:
        while not server.started:
            await asyncio.sleep(0.01)
        port = server.servers[0].sockets[0].getsockname()[1]
        # Not realtime: the fake's faster pace gets to text sooner.
        async with FakeKiwi(iq_source=loadtest.decode_signal(mode), wf_interval=0.1) as kiwi:
            li = loadtest.Listener(f"ws://127.0.0.1:{port}/ws", "127.0.0.1", kiwi.port, mode)
            task = asyncio.create_task(li.run())
            await asyncio.wait_for(li.listening.wait(), 10)
            for _ in range(400):
                if li.counts.decoded_chars and li.decode_state == "locked":
                    break
                await asyncio.sleep(0.05)
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)
        assert li.error is None
        assert li.decode_state == "locked" and li.counts.decoded_chars > 0
    finally:
        server.should_exit = True
        await serving


# Value: protects=the radio doesn't compress frames to the browser, which was ~18% of its CPU at 10 listeners for ~10% fewer bytes (#153); fails_when=the Dockerfile's uvicorn command loses --ws-per-message-deflate false (uvicorn's default is on); why_new=#153 turned it off; seam=the Dockerfile CMD text; no_claim=what a proxy in front negotiates
def test_production_image_does_not_compress_websocket_frames():
    assert '"--ws-per-message-deflate", "false"' in (RADIO / "Dockerfile").read_text()
