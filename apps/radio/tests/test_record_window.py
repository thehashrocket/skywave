"""scripts/record_window.py gives up on a receiver whose owner won't take us,
and redials one that is only full right now (#200)."""

import asyncio
import importlib.util
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pytest

from skywave_radio.kiwi import KiwiError

REPO = Path(__file__).resolve().parents[3]
SCRIPT = REPO / "apps/radio/scripts/record_window.py"
_spec = importlib.util.spec_from_file_location("record_window", SCRIPT)
record_window = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(record_window)


@pytest.fixture
def dial(monkeypatch, tmp_path):
    """Run record_receiver over a 10-minute window against a receiver that
    always refuses with `error`, on a fake clock. With `connect_first`, the
    first dial is taken and then drops. Returns (dials, sleeps)."""

    async def run(error: KiwiError, *, connect_first: bool = False) -> tuple[int, list[float]]:
        clock = SimpleNamespace(now=0.0)
        dials = 0
        sleeps: list[float] = []

        async def refuse(host, port, secure, freq, end, out_dir, on_connect):
            nonlocal dials
            dials += 1
            if connect_first and dials == 1:
                on_connect()
                raise KiwiError("audio_stalled", "dropped")
            raise error

        async def sleep(s):
            sleeps.append(s)
            clock.now += s

        monkeypatch.setattr(record_window, "record_segment", refuse)
        monkeypatch.setattr(record_window, "time", SimpleNamespace(time=lambda: clock.now))
        monkeypatch.setattr(record_window, "asyncio", SimpleNamespace(sleep=sleep, TimeoutError=asyncio.TimeoutError))
        await record_window.record_receiver("kiwi.example", 7107, 0.0, 600.0, tmp_path)
        return dials, sleeps

    return run


# Value: protects=#144 follow-up: record_window gives up on receivers whose owner won't take us (badp=1, same_source) instead of redialing every RETRY_S; fails_when=the give-up check misses same_source or busy/badp=1, or starts giving up on a too_busy busy; why_new=the badp remap moved badp=1 out of password and badp=5 into same_source; seam=record_segment stubbed to raise KiwiError, sleep and clock faked; no_claim=a live Kiwi's refusal values
@pytest.mark.parametrize(
    "code,detail",
    [("same_source", "badp=5"), ("busy", "badp=1"), ("no_apps", None), ("password", None)],
)
async def test_a_refusal_is_dialed_once(dial, capsys, code, detail):
    dials, sleeps = await dial(KiwiError(code, "refused", detail=detail))
    assert (dials, sleeps) == (1, [])
    assert "giving up on this receiver" in capsys.readouterr().out


# Value: protects=a receiver that is only full right now (too_busy=N) is still redialed every RETRY_S until the window ends; fails_when=the give-up check treats every busy as a refusal; why_new=#200 splits busy by its detail; seam=record_segment stubbed to raise KiwiError, sleep and clock faked; no_claim=a live Kiwi's refusal values
async def test_a_full_receiver_is_retried(dial, capsys):
    dials, sleeps = await dial(KiwiError("busy", "full", detail="too_busy=4"))
    assert dials > 1
    assert sleeps == [record_window.RETRY_S] * (dials - 1)
    assert "giving up" not in capsys.readouterr().out


# Value: protects=a same_source (badp=5) after the receiver has already taken us is redialed every RETRY_S, since it is most likely our own dropped connection the Kiwi still holds; fails_when=refused() gives up on same_source regardless of an earlier connection; why_new=#200 review: give up only on a receiver that never took us; seam=record_segment stubbed (first dial connects then drops), sleep and clock faked; no_claim=how long a live Kiwi holds a dead socket
async def test_same_source_after_connecting_is_retried(dial, capsys):
    dials, sleeps = await dial(KiwiError("same_source", "second listener", detail="badp=5"), connect_first=True)
    assert dials > 2
    assert sleeps == [record_window.RETRY_S] * (dials - 1)
    assert "giving up" not in capsys.readouterr().out


class FakeClient:
    """Stands in for KiwiClient after a good handshake: `stream` is what
    blocks() yields, and an exception in it is raised there."""

    def __init__(self, stream):
        self.stream = stream
        self.closed = False

    async def tune(self, freq):
        pass

    async def connect(self):
        return SimpleNamespace(sample_rate=12000.0)

    async def blocks(self):
        for item in self.stream:
            if isinstance(item, BaseException):
                raise item
            yield item

    async def close(self):
        self.closed = True


def block(n=64):
    return SimpleNamespace(samples=np.full(n, 0.1 + 0.1j, dtype=np.complex64), rssi_dbm=-80.0)


@pytest.fixture
def segment(monkeypatch):
    """Run record_segment once against a FakeClient. Returns (client, connects, error)."""

    async def run(stream, out_dir):
        client = FakeClient(stream)
        connects = []

        async def resolve(host, port, *, allow_private):
            return "203.0.113.5"

        monkeypatch.setattr(record_window, "resolve_receiver", resolve)
        monkeypatch.setattr(record_window, "KiwiClient", lambda *a, **k: client)
        try:
            await record_window.record_segment("kiwi.example", 8073, False, 7107, float("inf"), out_dir, lambda: connects.append(1))
        except Exception as e:
            # The caller asserts on what was raised.
            return client, len(connects), e
        return client, len(connects), None

    return run


# Value: protects=a refusal that arrives after the handshake but before any audio does not count as the receiver having taken us, so same_source from a receiver that never took us is still given up on; fails_when=on_connect fires when connect() returns instead of on the first audio block; why_new=#200 pass 2: a Kiwi may send sample_rate before its badp=5 answer; seam=KiwiClient and resolve_receiver stubbed; no_claim=a live Kiwi's message order
async def test_a_refusal_before_audio_is_not_a_connection(segment, tmp_path):
    client, connects, error = await segment([KiwiError("same_source", "second listener", detail="badp=5")], tmp_path)
    assert connects == 0
    assert isinstance(error, KiwiError) and error.code == "same_source"
    assert client.closed


# Value: protects=the first audio block marks the receiver as having taken us, exactly once; fails_when=the on_connect call is dropped or fires per block; why_new=#200 pass 2 moved it into the stream loop; seam=KiwiClient and resolve_receiver stubbed; no_claim=a live Kiwi's message order
async def test_the_first_audio_marks_a_connection_once(segment, tmp_path):
    client, connects, error = await segment([block(), block(), KiwiError("audio_stalled", "dropped")], tmp_path)
    assert connects == 1
    assert error.code == "audio_stalled"
    assert client.closed


# Value: protects=a failed write after the handshake (full disk, bad --out-dir) still closes our channel on the volunteer's receiver; fails_when=the sidecar or WAV is written outside the try/finally that closes the client; why_new=#200 pass 2 red team: the close only covered the stream loop; seam=KiwiClient and resolve_receiver stubbed; no_claim=a real full disk
async def test_a_failed_write_still_closes_the_connection(segment, tmp_path):
    client, connects, error = await segment([block()], tmp_path / "missing")
    assert isinstance(error, OSError)
    assert client.closed
    assert connects == 0
