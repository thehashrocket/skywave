"""The receiver log (#144): one shaped line per receiver error, refusal of ours
and receiver that starts playing, with the service's load (#146)."""

from __future__ import annotations

import asyncio
import logging

import numpy as np
import pytest

from skywave_radio.hostguard import HostRejected, loggable_host
from skywave_radio.kiwi import IQBlock, KiwiError
from skywave_radio.server import attach_receiver_log, close_receiver_logs
from skywave_radio.session import Slots, receiver_log

from .test_listener_caps import QuietClient, listening, resolver, session, tune

RATE = 12000.0
BLOCK = 1200  # samples: 0.1 s at RATE


@pytest.fixture
def lines(caplog):
    caplog.set_level(logging.INFO, logger=receiver_log.name)

    def read() -> list[str]:
        return [r.getMessage() for r in caplog.records if r.name == receiver_log.name]

    return read


async def until(check, timeout=5.0):
    async with asyncio.timeout(timeout):
        while not check():
            await asyncio.sleep(0.01)


class RefusesAfterAudio(QuietClient):
    """Plays `blocks` blocks of 0.1 s, then refuses the way a full Kiwi does."""

    blocks_before = 10

    async def blocks(self):
        rng = np.random.default_rng(0)
        for seq in range(self.blocks_before):
            samples = (rng.standard_normal(BLOCK) * 0.01).astype(np.complex64)
            yield IQBlock(seq=seq, rssi_dbm=-80.0, samples=samples, adc_overflow=False)
            await asyncio.sleep(0)
        raise KiwiError("busy", "kiwi.example is full (4 listeners max). Try another receiver.", detail="too_busy=4")


# Value: protects=a refusal after audio logs code, raw detail, seconds of audio actually sent and the load, and the play before it logs a listening line (#144 D1/D7, #146); fails_when=either line is missing, detail or audio_s is wrong, or listeners is left out; why_new=the service never logged receiver outcomes; seam=none (stand-in Kiwi client); no_claim=real Kiwi timing
async def test_a_refusal_after_audio_logs_detail_audio_and_load(lines):
    slots = Slots(10, per_receiver=1)
    s, _ = session(slots)
    s._client_factory = RefusesAfterAudio
    await s.handle(tune("Kiwi.Example", ident="N0CALL"))
    await until(lambda: any(line.startswith("event=error") for line in lines()))
    got = lines()
    assert got[0] == "event=listening host=kiwi.example port=8073 code=- detail=- audio_s=0.0 listeners=1"
    assert got[1] == "event=error host=kiwi.example port=8073 code=busy detail=too_busy=4 audio_s=1.0 listeners=1"
    # The listener's name never goes in the log.
    assert not any("N0CALL" in line for line in got)
    await s.close()


# Value: protects=a Stop or switch is not logged as a receiver failure; fails_when=the cancel paths write an error line; why_new=new log; seam=none (stand-in Kiwi client); no_claim=a cancel landing inside a Kiwi call (covered for statuses elsewhere)
async def test_a_stop_logs_no_error(lines):
    slots = Slots(10, per_receiver=1)
    s, _ = session(slots)
    await s.handle(tune("kiwi.example"))
    await listening(s)
    await s.handle({"type": "stop"})
    await until(lambda: slots.active == 0)
    assert [line.split()[0] for line in lines()] == ["event=listening"]
    await s.close()


# Value: protects=a lookup refusal is logged with its code, and the service-side one (no code) as service; fails_when=HostRejected skips the log or logs code=-; why_new=new log; seam=stub resolver; no_claim=real DNS
@pytest.mark.parametrize("code,logged", [("dns", "dns"), (None, "service")])
async def test_a_lookup_refusal_is_logged(lines, code, logged):
    async def refuse(host, port, *, allow_private, owner):
        raise HostRejected(code, "nope")

    s, _ = session(Slots(10, per_receiver=1))
    s._resolver = refuse
    await s.handle(tune("nowhere.example"))
    await until(lambda: bool(lines()))
    # listeners counts this session too: it holds its slot until the pump ends, as /healthz counts it.
    assert lines() == [f"event=error host=nowhere.example port=8073 code={logged} detail=- audio_s=0.0 listeners=1"]
    await s.close()


# Value: protects=our own per-receiver cap answers skywave_cap only to a page that lists that code, busy (as before) to an older open tab, and logs skywave_cap=N either way (#144 D3, D8); fails_when=old tabs get the new code (Pick best would stop) or new ones still get busy, or the refusal isn't logged; why_new=the cap was sent as busy and never logged; seam=none; no_claim=production MAX_SESSIONS_PER_RECEIVER
@pytest.mark.parametrize("extra,code", [({"codes": ["skywave_cap"]}, "skywave_cap"), ({}, "busy"), ({"codes": "skywave_cap"}, "busy")])
async def test_our_cap_is_its_own_code_for_pages_that_know_it(lines, extra, code):
    slots = Slots(10, per_receiver=1)
    first, _ = session(slots)
    second, sent = session(slots)
    await first.handle(tune("kiwi.example"))
    await listening(first)
    await second.handle(tune("kiwi.example", **extra))
    assert (sent[-1]["state"], sent[-1]["code"]) == ("error", code)
    assert lines()[-1] == f"event=refused host=kiwi.example port=8073 code={code} detail=skywave_cap=1 audio_s=0.0 listeners=1"
    await first.close()
    await second.close()


class SameSource(QuietClient):
    """Refuses at connect the way a Kiwi with no_dup_ip turns away a second stream from our address."""

    async def connect(self):
        raise KiwiError("same_source", "kiwi.example turned away a second listener from Skywave's address.", detail="badp=5")


# Value: protects=a Kiwi's badp=5 reaches a page that lists same_source under that code, an older open tab as busy (as before, so its Pick best moves on instead of stopping), and the log keeps same_source either way (#144); fails_when=old tabs get the new code, new ones still get busy, or the log writes the downgraded code; why_new=badp=5 was sent as busy; seam=none (stand-in Kiwi client); no_claim=real Kiwi no_dup_ip
@pytest.mark.parametrize(
    "extra,code",
    [
        ({"codes": ["skywave_cap", "same_source"]}, "same_source"),
        ({"codes": ["skywave_cap"]}, "busy"),
        ({}, "busy"),
        ({"codes": "same_source"}, "busy"),
    ],
)
async def test_same_source_is_its_own_code_for_pages_that_know_it(lines, extra, code):
    s, sent = session(Slots(10, per_receiver=1))
    s._client_factory = SameSource
    await s.handle(tune("kiwi.example", **extra))
    await until(lambda: any(m.get("state") == "error" for m in sent))
    error = next(m for m in sent if m.get("state") == "error")
    assert error["code"] == code
    assert lines()[-1] == "event=error host=kiwi.example port=8073 code=same_source detail=badp=5 audio_s=0.0 listeners=1"
    await s.close()


# Value: protects=Skywave's overall limit (MAX_SESSIONS) answers skywave_full only to a page that lists that code and the old uncoded error to an older open tab, says "full" in plain words, and logs skywave_full either way so the load report counts the refused tunes (#146); fails_when=old tabs get the new code (their Pick best would move on to another receiver), new ones stay uncoded, or the refusal isn't logged; why_new=the overall limit was uncoded and never logged, so analytics mixed it with lost connections; seam=none; no_claim=production MAX_SESSIONS
@pytest.mark.parametrize(
    "extra,code",
    [({"codes": ["skywave_cap", "skywave_full"]}, "skywave_full"), ({"codes": ["skywave_cap"]}, None), ({}, None)],
)
async def test_our_overall_limit_is_its_own_code_for_pages_that_know_it(lines, extra, code):
    slots = Slots(1, per_receiver=1)
    first, _ = session(slots)
    second, sent = session(slots)
    await first.handle(tune("kiwi.example"))
    await listening(first)
    await second.handle(tune("other.example", **extra))
    assert (sent[-1]["state"], sent[-1].get("code")) == ("error", code)
    assert sent[-1]["message"].startswith("Skywave is full right now.")
    assert sent[-1]["message"].endswith("Try again in a few minutes.")
    assert lines()[-1] == (
        "event=refused host=<many> port=- code=skywave_full detail=max_sessions=1 audio_s=0.0 listeners=1"
    )
    assert slots.active == 1
    await first.close()
    await second.close()


# Value: protects=while Skywave is full, a page naming ever-new hosts writes one skywave_full line per throttle window, with the rest counted in suppressed=N, so one client can't fill RECEIVER_LOG or the report with made-up hosts (#146 review D1); fails_when=skywave_full is throttled per host again, or the held-back refusals are dropped instead of counted; why_new=the full refusal comes before any host check, so any string could open a new log key; seam=none; no_claim=stats.sh's own sum (test_stats_script.py)
async def test_full_refusals_share_one_log_key_whatever_the_host(lines):
    slots = Slots(1, per_receiver=1)
    first, _ = session(slots)
    second, sent = session(slots)
    await first.handle(tune("kiwi.example"))
    await listening(first)
    for i in range(5):
        await second.handle(tune(f"made-up-{i}.example", codes=["skywave_full"]))
    assert [m.get("code") for m in sent[-5:]] == ["skywave_full"] * 5
    full = [line for line in lines() if "code=skywave_full" in line]
    assert full == ["event=refused host=<many> port=- code=skywave_full detail=max_sessions=1 audio_s=0.0 listeners=1"]
    await second.close()  # flushes the 4 held back
    full = [line for line in lines() if "code=skywave_full" in line]
    assert full[-1] == "event=refused host=<many> port=- code=skywave_full detail=throttled audio_s=0.0 listeners=1 suppressed=4"
    await first.close()


# Value: protects=refusals that are about the request or the listener's own connection (the per-address limit, an unknown message) write no receiver-log line, so its refused counts hold only receivers and Skywave's own limits (#146 log_code gate); fails_when=BadRequest.log_code defaults to something for uncoded errors, or the gate logs every BadRequest; why_new=log_code replaced the code check that kept uncoded refusals out of the log, and nothing pinned that; seam=none; no_claim=what stats.sh does with the lines
async def test_uncoded_refusals_write_no_receiver_log_line(lines):
    slots = Slots(10, per_receiver=5, per_owner=1)
    first, _ = session(slots, owner="203.0.113.7")
    second, sent = session(slots, owner="203.0.113.7")
    await first.handle(tune("a.example"))
    await listening(first)
    before = lines()
    await second.handle(tune("b.example"))
    await second.handle({"type": "nonsense"})
    assert [(m["state"], m.get("code")) for m in sent[-2:]] == [("error", None), ("error", None)]
    assert lines() == before
    await first.close()
    await second.close()


# Value: protects=a host from the browser reaches the log only as a checked hostname or IP address (#144 D5); fails_when=loggable_host passes free text, newlines (an IPv6 zone included) or non-strings; why_new=new rule; zone rows from the final review (owner D1); seam=none; no_claim=none beyond protects
@pytest.mark.parametrize(
    "host,shown",
    [
        ("Kiwi.Example.", "kiwi.example"),
        ("192.0.2.7", "192.0.2.7"),
        ("2001:DB8::1", "2001:db8::1"),
        ("bad host!", "<invalid>"),
        ("kiwi.example\nevent=fake", "<invalid>"),
        ("fe80::1%x\nevent=listening host=kiwi.example", "fe80::1"),  # an IPv6 zone keeps any text
        ("fe80::1%eth0", "fe80::1"),
        ("192.0.2.7%x", "<invalid>"),
        ("kiwi.example\n.", "<invalid>"),  # `$` matches before a trailing newline
        ("a\n..", "<invalid>"),
        ("alice@example.com", "<invalid>"),
        (None, "<invalid>"),
        (8073, "<invalid>"),
    ],
)
def test_only_checked_hosts_reach_the_log(host, shown):
    assert loggable_host(host) == shown


# Value: protects=RECEIVER_LOG sends the lines to a rotating file (once per path), written by a thread other than the caller's so a slow disk can't hold the event loop (owner D4), none when unset, and a path that can't be opened never stops the service (#144); fails_when=no file, a second handler per create_app, the write runs on the caller's thread, or attach raises; why_new=no file logging existed; seam=none; no_claim=Docker volume permissions on the Droplet
def test_the_receiver_log_file(tmp_path, caplog, monkeypatch):
    import threading
    from logging.handlers import RotatingFileHandler

    writers: list[threading.Thread] = []
    real_emit = RotatingFileHandler.emit

    def emit(self, record):
        writers.append(threading.current_thread())
        real_emit(self, record)

    monkeypatch.setattr(RotatingFileHandler, "emit", emit)
    assert attach_receiver_log(None) is None
    path = tmp_path / "receivers.log"
    handler = attach_receiver_log(str(path))
    try:
        assert handler is not None
        assert attach_receiver_log(str(path)) is handler
        # Off stdout while the file takes the lines (owner D1).
        assert receiver_log.propagate is False
        receiver_log.info("event=listening host=kiwi.example")
    finally:
        close_receiver_logs()  # waits for the writer thread to write what's queued
    assert receiver_log.propagate is True
    assert "event=listening host=kiwi.example" in path.read_text()
    assert writers and threading.current_thread() not in writers
    with caplog.at_level(logging.WARNING):
        assert attach_receiver_log(str(tmp_path / "missing" / "receivers.log")) is None
    assert "stdout only" in caplog.text


class FailsWhenCancelled(QuietClient):
    """Plays silence until cancelled, then turns the cancel into a KiwiError, as a send to a closing Kiwi does."""

    async def blocks(self):
        try:
            await asyncio.Event().wait()
        except asyncio.CancelledError:
            raise KiwiError("closed", "kiwi.example closed the connection", detail="close=1000") from None
        yield


# Value: protects=a Stop whose cancel lands inside a Kiwi call (and so arrives as a KiwiError) is not logged as the receiver failing; fails_when=_run writes the error line before checking that the task is being cancelled; why_new=test_a_stop_logs_no_error only covers a plain cancel; seam=none (stand-in Kiwi client); no_claim=which real calls convert cancels
async def test_a_stop_turned_into_a_kiwi_error_logs_no_error(lines):
    slots = Slots(10, per_receiver=1)
    s, _ = session(slots)
    s._client_factory = FailsWhenCancelled
    await s.handle(tune("kiwi.example"))
    await listening(s)
    await s.handle({"type": "stop"})
    await until(lambda: slots.active == 0)
    assert [line.split()[0] for line in lines()] == ["event=listening"]
    await s.close()


# Value: protects=RECEIVER_LOG reaches Settings, create_app attaches the file from it, and production points it at the radio_data volume so a rebuild keeps it (#144 D4); fails_when=the env name drifts, create_app stops calling attach_receiver_log, or compose moves the file off /data; why_new=test_the_receiver_log_file calls attach directly; seam=none; no_claim=Docker volume permissions on the Droplet
def test_receiver_log_setting_reaches_the_file_and_the_volume(tmp_path, monkeypatch):
    from pathlib import Path

    from skywave_radio.config import Settings
    from skywave_radio.server import create_app

    from .test_server import settings

    monkeypatch.setenv("RECEIVER_LOG", "")
    assert Settings.from_env().receiver_log is None
    path = str(tmp_path / "receivers.log")
    monkeypatch.setenv("RECEIVER_LOG", path)
    assert Settings.from_env().receiver_log == path
    create_app(settings(receiver_log=path))
    try:
        receiver_log.info("event=listening host=kiwi.example")
    finally:
        close_receiver_logs()
    assert "event=listening host=kiwi.example" in Path(path).read_text()
    compose = (Path(__file__).resolve().parents[3] / "docker-compose.prod.yml").read_text()
    assert "RECEIVER_LOG: /data/receivers.log" in compose
    assert "- radio_data:/data" in compose


class CrashesAfterAudio(QuietClient):
    """Plays 0.1 s, then fails in a way that isn't a KiwiError (a bug in our own code)."""

    async def blocks(self):
        rng = np.random.default_rng(0)
        samples = (rng.standard_normal(BLOCK) * 0.01).astype(np.complex64)
        yield IQBlock(seq=0, rssi_dbm=-80.0, samples=samples, adc_overflow=False)
        await asyncio.sleep(0)
        raise RuntimeError("boom")


# Value: protects=a pump that crashes mid-play still writes an error line (code=service, the exception class only), so it doesn't count as a session that played cleanly (#144, red-team #2); fails_when=the crash path skips the receiver log or writes the exception text; why_new=only KiwiError and HostRejected endings were logged; seam=none (stand-in Kiwi client); no_claim=which real bugs crash the pump
async def test_a_crash_after_audio_is_logged_as_service(lines):
    s, _ = session(Slots(10, per_receiver=1))
    s._client_factory = CrashesAfterAudio
    await s.handle(tune("kiwi.example"))
    await until(lambda: any(line.startswith("event=error") for line in lines()))
    assert lines()[-1] == "event=error host=kiwi.example port=8073 code=service detail=RuntimeError audio_s=0.1 listeners=1"
    assert not any("boom" in line for line in lines())
    await s.close()


# Value: protects=a page looping refused tunes on one socket writes one refusal line per receiver and code per interval, and the next one counts what was dropped, so a loop can't rotate #144's history out (red-team #1, owner D2); fails_when=every refusal writes a line, the count is lost, or other receivers are throttled too; why_new=refusal lines were unthrottled; seam=none (interval shortened via the module constant); no_claim=throttling across sockets or addresses
async def test_repeated_refusals_are_throttled_per_receiver(lines, monkeypatch):
    import skywave_radio.session as session_module

    monkeypatch.setattr(session_module, "REFUSED_LOG_INTERVAL_S", 0.3)
    slots = Slots(10, per_receiver=1)
    first, _ = session(slots)
    other, _ = session(slots)
    second, sent = session(slots)
    await first.handle(tune("kiwi.example"))
    await other.handle(tune("other.example"))
    await listening(first)
    await listening(other)
    for _ in range(5):
        await second.handle(tune("kiwi.example", codes=["skywave_cap"]))
    # Another receiver at its cap: its own line, not throttled by kiwi.example's.
    await second.handle(tune("other.example", codes=["skywave_cap"]))
    refused = [line for line in lines() if line.startswith("event=refused")]
    assert [line.split()[1] for line in refused] == ["host=kiwi.example", "host=other.example"]
    errors = [p for p in sent if p.get("state") == "error"]
    assert len(errors) == 6 and all(p["code"] == "skywave_cap" for p in errors)
    await asyncio.sleep(0.35)
    await second.handle(tune("kiwi.example", codes=["skywave_cap"]))
    refused = [line for line in lines() if line.startswith("event=refused")]
    assert refused[-1].startswith("event=refused host=kiwi.example") and refused[-1].endswith("suppressed=4")
    await first.close()
    await other.close()
    await second.close()


# Value: protects=a stalled receiver-log disk can't grow memory: past the queue's size lines are dropped and counted, and the next line that fits says how many (owner D2); fails_when=the queue is unbounded, a full queue raises into the caller, or the dropped count is lost; why_new=the queue was unbounded; seam=none (the handler's own queue, no writer thread); no_claim=the real queue size or disk behaviour
def test_a_full_receiver_log_queue_drops_and_counts():
    import queue as queue_module

    from skywave_radio.server import _DroppingQueueHandler

    lines: queue_module.Queue = queue_module.Queue(maxsize=2)
    handler = _DroppingQueueHandler(lines)
    record = lambda n: logging.makeLogRecord({"name": receiver_log.name, "msg": f"event=listening n={n}"})  # noqa: E731
    for n in range(5):
        handler.handle(record(n))
    assert handler.dropped == 3
    assert [lines.get_nowait().getMessage() for _ in range(2)] == ["event=listening n=0", "event=listening n=1"]
    handler.handle(record(5))
    assert [lines.get_nowait().getMessage() for _ in range(2)] == ["event=dropped lines=3", "event=listening n=5"]
    assert handler.dropped == 0


# Value: protects=lookup refusals (no Kiwi dialed) are throttled like our own refusals, and counts held back are written when the session closes, so a page looping dead names can't flood the log and nothing is silently lost (#144 review); fails_when=each lookup refusal writes a line, or close drops the held-back count; why_new=lookup errors were unthrottled and counts were lost at close; seam=none (stub resolver); no_claim=real DNS
async def test_lookup_refusals_are_throttled_and_flushed_at_close(lines):
    async def refuse(host, port, *, allow_private, owner):
        raise HostRejected("dns", "nope")

    s, _ = session(Slots(10, per_receiver=1))
    s._resolver = refuse
    for _ in range(5):
        await s.handle(tune("nowhere.example"))
        await until(lambda: s._pump is None or s._pump.done())
    await until(lambda: bool(lines()))
    assert len([line for line in lines() if line.startswith("event=error")]) == 1
    await s.close()
    assert lines()[-1] == "event=error host=nowhere.example port=8073 code=dns detail=throttled audio_s=0.0 listeners=0 suppressed=4"


# Value: protects=settings the service refuses to start with never start the receiver-log writer or attach a handler (#144 review); fails_when=create_app attaches the log before check_settings; why_new=it attached first; seam=none; no_claim=none beyond protects
def test_rejected_settings_attach_no_receiver_log(tmp_path):
    from skywave_radio.server import _receiver_files, create_app

    from .test_server import settings

    path = str(tmp_path / "receivers.log")
    with pytest.raises(Exception):
        create_app(settings(allowed_origins=("https://skywave.example",), token=None, receiver_log=path))
    assert path not in _receiver_files


# Value: protects=a page tuning ever-new dead names on one socket can't grow the throttle without limit: past the cap, refusals share one host=<many> key that is logged and counted like any other (owner D4, run 2); fails_when=every new host or port adds a key, or overflow refusals go unlogged or uncounted; why_new=the throttle keyed on browser-chosen hosts with no cap; seam=none (cap lowered via the module constant; stub resolver); no_claim=real DNS timing
async def test_the_refusal_throttle_is_capped_per_session(lines, monkeypatch):
    import skywave_radio.session as session_module

    monkeypatch.setattr(session_module, "REFUSED_LOG_KEYS", 3)

    async def refuse(host, port, *, allow_private, owner):
        raise HostRejected("dns", "nope")

    s, _ = session(Slots(10, per_receiver=1))
    s._resolver = refuse
    for name in ["a", "b", "c", "d", "e"]:
        await s.handle(tune(f"{name}.example"))
        await until(lambda: s._pump is None or s._pump.done())
    assert len(s._refused_logged) == 4  # three receivers and the shared key
    hosts = [line.split()[1] for line in lines() if line.startswith("event=error")]
    assert hosts == ["host=a.example", "host=b.example", "host=c.example", "host=<many>"]
    await s.close()
    assert lines()[-1].startswith("event=error host=<many> port=- code=dns detail=throttled")
    assert lines()[-1].endswith("suppressed=1")
