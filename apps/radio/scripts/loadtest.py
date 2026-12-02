"""Measure the radio service's CPU per listening session (issue #153).

    apps/radio/.venv/bin/python apps/radio/scripts/loadtest.py
    apps/radio/.venv/bin/python apps/radio/scripts/loadtest.py --steps 0,1,5,10,15 --seconds 30 --profile 10

Runs the production image (apps/radio/loadtest/compose.yml, one CPU, like the
Droplet) and a fake Kiwi on this machine streaming synthetic I/Q in real time.
For each step N it starts a fresh container, opens N listeners that each tune
in and turn on the waterfall view (as the web app does), waits --warmup
seconds, then reads the container's CPU time from its cgroup at the start and
end of a --seconds window.

Every listener counts the audio and waterfall rows it receives. A window
where any listener's audio ran outside 95-105% of real time, or its waterfall
under 80% of the fake's rate, is marked INVALID: something fell behind or
caught up in a burst, so its CPU figure doesn't describe those listeners.
"Per listener" is the CPU above the 0-listener step, divided by N, so keep 0
in --steps.

--decode rtty|navtex measures a decoder's cost (#215): the fake streams that
mode's FSK instead (mark 1585 Hz above the dial), every listener tunes USB and
turns the decoder on as well, and a step is INVALID unless each listener's
decoder is locked at the window's end and sent text in it. --decode off streams
the RTTY signal in USB with no decoder on: the like-for-like baseline, so a
decoder's cost is its per-listener figure minus off's. Without --decode, the
fake streams make_test_signal's mixed signal in AM, as before.

--profile N also records the radio with py-spy at step N, after its window,
from a throwaway container that shares the radio's process namespace. It
writes flame.svg (open in a browser) and radio.raw (collapsed stacks, for
speedscope.app) under --out, and prints the functions with the most self time.

Needs Docker. Numbers are for comparing runs on the same machine; a laptop
core isn't a Droplet vCPU.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import re
import subprocess
import sys
import time
import urllib.request
from collections import Counter
from dataclasses import dataclass, field, replace
from pathlib import Path

RADIO_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(RADIO_DIR))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from make_test_signal import synth  # noqa: E402
from websockets.asyncio.client import connect  # noqa: E402

from skywave_radio.session import AUDIO_TAG, SPECTRUM_TAG, VIEW_TAG  # noqa: E402
from tests.fakekiwi import FakeKiwi  # noqa: E402

COMPOSE = RADIO_DIR / "loadtest" / "compose.yml"
PROJECT = "skywave-loadtest"
RADIO_URL = "ws://127.0.0.1:18765/ws"
HEALTH_URL = "http://127.0.0.1:18765/healthz"
ORIGIN = "http://localhost:3000"
# How the container reaches the fake Kiwi on this machine (compose.yml).
KIWI_HOST_FROM_CONTAINER = "host.docker.internal"
FREQ_KHZ = 9650
# The web app's middle waterfall width (60 kHz, apps/web/src/lib/wide-view.ts).
VIEW_ZOOM = 9
REALTIME_RANGE = (0.95, 1.05)
# The fake Kiwi sends a waterfall row this often; the radio forwards each one.
VIEW_INTERVAL_S = 0.1
MIN_VIEW_SHARE = 0.8
# --decode: what the fake streams for each choice ("off" is RTTY's signal, not
# decoded), and the mark tone above the dial.
DECODE_CHOICES = ("off", "rtty", "navtex")
MARK_HZ = 1585.0


def decode_signal(mode: str, rate: float = 12000.0):
    """Looped I/Q for --decode: a few seconds of `mode`'s FSK ("off": RTTY's)."""
    if mode == "navtex":
        from skywave_radio.navtex import modulate as navtex_modulate

        return navtex_modulate("ZCZC KE01\nGALE WARNING DOVER\nNNNN\n" * 2, rate, mark_hz=MARK_HZ, phasing_s=1.0)
    from skywave_radio.rtty import modulate as rtty_modulate

    return rtty_modulate("RYRY CQ DE TEST 73 12345 " * 4, rate, mark_hz=MARK_HZ, lead_s=0.1)


@dataclass
class Counts:
    """What one listener has received so far (copy it with dataclasses.replace)."""

    audio_samples: int = 0
    spectrum_rows: int = 0
    view_rows: int = 0
    decoded_chars: int = 0


class Listener:
    """One browser tab: tunes in, turns the view (and a decoder) on, and counts what arrives."""

    def __init__(self, url: str, kiwi_host: str, kiwi_port: int, decode: str | None = None):
        self.url = url
        self.kiwi_host = kiwi_host
        self.kiwi_port = kiwi_port
        # None: AM, no decoder (as before #215); "off": USB, no decoder; else the mode.
        self.decode = decode
        self.decode_state = "off"
        self.counts = Counts()
        self.sample_rate = 0.0
        self.state = "not connected"
        self.listening = asyncio.Event()
        self.error: str | None = None

    async def run(self) -> None:
        try:
            async with connect(self.url, origin=ORIGIN, max_size=None) as ws:
                await ws.send(
                    json.dumps(
                        # No "source": "list", which would refuse the fake's private address.
                        {
                            "type": "tune",
                            "host": self.kiwi_host,
                            "port": self.kiwi_port,
                            "freqKhz": FREQ_KHZ,
                            "mode": "am" if self.decode is None else "usb",
                        }
                    )
                )
                async for msg in ws:
                    if isinstance(msg, str):
                        await self._on_text(ws, json.loads(msg))
                    else:
                        self._on_bytes(msg)
                # Only a close ends the loop (a cancel raises instead).
                self.error = self.error or f"radio closed the socket (code {ws.close_code})"
        except Exception as e:  # noqa: BLE001 - reported, and fails the step
            self.error = self.error or f"{type(e).__name__}: {e}"
        finally:
            self.listening.set()  # never leave a waiter hanging

    async def _on_text(self, ws, payload: dict) -> None:
        if payload.get("type") == "view" and payload.get("state") == "error":
            self.error = f"view error: {payload.get('message')}"
        if payload.get("type") == "decode":
            self.decode_state = payload.get("state")
            if self.decode_state == "error":
                self.error = f"decode error: {payload.get('message')}"
        if payload.get("type") == "decoded":
            self.counts.decoded_chars += len(payload.get("text", ""))
        if payload.get("type") != "status":
            return
        state = self.state = payload.get("state")
        if state == "listening":
            first = not self.listening.is_set()
            self.sample_rate = float(payload["sampleRate"])
            self.listening.set()
            if first:
                await ws.send(json.dumps({"type": "view", "id": 1, "zoom": VIEW_ZOOM, "cfKhz": FREQ_KHZ}))
                if self.decode not in (None, "off"):
                    await ws.send(json.dumps({"type": "decode", "mode": self.decode}))
        elif state in ("error", "stopped"):
            self.error = f"{state}: {payload.get('message') or payload.get('code')}"
            await ws.close()

    def _on_bytes(self, frame: bytes) -> None:
        tag = frame[:1]
        if tag == AUDIO_TAG:
            self.counts.audio_samples += (len(frame) - 1) // 2
        elif tag == SPECTRUM_TAG:
            self.counts.spectrum_rows += 1
        elif tag == VIEW_TAG:
            self.counts.view_rows += 1

    def snapshot(self) -> Counts:
        return replace(self.counts)


@dataclass(frozen=True)
class Step:
    n: int
    wall_s: float
    cpu_s: float
    # Per listener, over the window: audio seconds per wall second, and
    # waterfall rows per second. Empty with no listeners.
    realtime: list[float] = field(default_factory=list)
    view_rows_per_s: list[float] = field(default_factory=list)
    # With a decoder on (--decode rtty|navtex): decoded characters per second,
    # and each decoder's state at the window's end. None without one.
    decoded_per_s: list[float] | None = None
    decode_states: list[str] | None = None

    @property
    def cpu_pct(self) -> float:
        """Share of one core over the window, in percent."""
        return 100.0 * self.cpu_s / self.wall_s

    @property
    def valid(self) -> bool:
        lo, hi = REALTIME_RANGE
        min_view = MIN_VIEW_SHARE / VIEW_INTERVAL_S
        ok = all(lo <= r <= hi for r in self.realtime) and all(v >= min_view for v in self.view_rows_per_s)
        if self.decoded_per_s is not None:
            # A decoder that lost the signal or sent nothing isn't doing a decoder's work.
            ok = ok and all(d > 0 for d in self.decoded_per_s) and all(s == "locked" for s in self.decode_states or [])
        return ok


def summarize(
    n: int,
    wall_s: float,
    cpu_s: float,
    sample_rate: list[float],
    before: list[Counts],
    after: list[Counts],
    decode_states: list[str] | None = None,
) -> Step:
    """One step's result from each listener's counts at the window's start and end.
    `decode_states`, when a decoder is on, is each one's state at the end."""
    realtime, view, decoded = [], [], []
    for rate, a, b in zip(sample_rate, before, after):
        realtime.append((b.audio_samples - a.audio_samples) / rate / wall_s if rate else 0.0)
        view.append((b.view_rows - a.view_rows) / wall_s)
        decoded.append((b.decoded_chars - a.decoded_chars) / wall_s)
    return Step(
        n=n,
        wall_s=wall_s,
        cpu_s=cpu_s,
        realtime=realtime,
        view_rows_per_s=view,
        decoded_per_s=None if decode_states is None else decoded,
        decode_states=decode_states,
    )


def parse_cpu_usec(cpu_stat: str) -> int:
    """usage_usec from a cgroup v2 cpu.stat: CPU time the cgroup has used, in µs."""
    for line in cpu_stat.splitlines():
        key, _, value = line.partition(" ")
        if key == "usage_usec":
            return int(value)
    raise ValueError("no usage_usec in cpu.stat (is this cgroup v2?)")


HEADER = (
    "| Listeners | Radio CPU (% of 1 core) | Per listener, above idle | Audio vs real time (worst) | View rows/s (worst)"
    " | Decoded chars/s (worst) |\n"
    "|---:|---:|---:|---:|---:|---:|"
)


def row(step: Step, idle_pct: float | None) -> str:
    """One step as a table row. Per listener needs the 0-listener step's CPU."""
    per = f"{(step.cpu_pct - idle_pct) / step.n:.2f}%" if step.n and idle_pct is not None else "–"
    if step.realtime:
        # The one furthest from real time, either way.
        rt = f"{max(step.realtime, key=lambda r: abs(r - 1.0)):.3f}"
        view = f"{min(step.view_rows_per_s):.1f}"
    else:
        rt = view = "–"
    decoded = "–"
    if step.decoded_per_s:
        decoded = f"{min(step.decoded_per_s):.1f}"
        if any(s != "locked" for s in step.decode_states or []):
            decoded += " (not locked)"
    flag = "" if step.valid else " INVALID"
    return f"| {step.n} | {step.cpu_pct:.1f}% | {per} | {rt}{flag} | {view} | {decoded} |"


def idle_pct(steps: list[Step]) -> float | None:
    return next((s.cpu_pct for s in steps if s.n == 0), None)


def table(steps: list[Step]) -> str:
    """The results as a markdown table, ready to paste into a PR."""
    idle = idle_pct(steps)
    return "\n".join([HEADER, *(row(s, idle) for s in steps)])


_LINE_NO = re.compile(r":\d+\)$")


def top_self(raw: str, k: int = 15) -> list[tuple[str, float]]:
    """Functions with the most self time in py-spy raw output, as (function, share of samples)."""
    leaves: Counter[str] = Counter()
    total = 0
    for line in raw.splitlines():
        stack, _, count = line.rpartition(" ")
        if not stack or not count.isdigit():
            continue
        leaf = _LINE_NO.sub(")", stack.rsplit(";", 1)[-1])
        leaves[leaf] += int(count)
        total += int(count)
    return [(f, c / total) for f, c in leaves.most_common(k)] if total else []


# --- Docker -----------------------------------------------------------------


def compose(*args: str, capture: bool = False) -> str:
    out = subprocess.run(
        ["docker", "compose", "-f", str(COMPOSE), "-p", PROJECT, *args],
        check=True,
        capture_output=capture,
        text=True,
    )
    return out.stdout if capture else ""


def fresh_radio() -> str:
    """A new radio container with a new /data volume; returns its id."""
    compose("up", "-d", "--force-recreate", "--renew-anon-volumes", "--wait", "radio")
    cid = compose("ps", "-q", "radio", capture=True).strip()
    deadline = time.monotonic() + 60
    while time.monotonic() < deadline:
        try:
            with urllib.request.urlopen(HEALTH_URL, timeout=2) as r:
                if json.load(r).get("ok"):
                    return cid
        except OSError:
            pass
        time.sleep(0.5)
    raise RuntimeError("radio never answered /healthz")


def cpu_usec(cid: str) -> int:
    out = subprocess.run(
        ["docker", "exec", cid, "cat", "/sys/fs/cgroup/cpu.stat"], check=True, capture_output=True, text=True
    )
    return parse_cpu_usec(out.stdout)


def profile(cid: str, seconds: int, out: Path) -> None:
    """py-spy the radio (pid 1 in its container) from a sidecar sharing its pid namespace."""
    out.mkdir(parents=True, exist_ok=True)
    record = f"py-spy record --pid 1 --duration {seconds} --rate 100"
    subprocess.run(
        [
            "docker", "run", "--rm", "--pid", f"container:{cid}", "--cap-add", "SYS_PTRACE",
            "-v", f"{out.resolve()}:/out", "python:3.13-slim", "sh", "-c",
            f"pip install -q --root-user-action=ignore py-spy"
            f" && {record} --output /out/flame.svg"
            f" && {record} --format raw --output /out/radio.raw",
        ],
        check=True,
    )  # fmt: skip


# --- Run --------------------------------------------------------------------


def check(listeners: list[Listener], when: str) -> None:
    """Fail the step if any listener has an error (a closed socket counts)."""
    failed = [li.error for li in listeners if li.error]
    if failed:
        raise RuntimeError(f"{len(failed)} of {len(listeners)} listeners failed {when}: {failed[0]}")


async def run_step(
    n: int,
    kiwi_port: int,
    warmup: float,
    seconds: float,
    profile_to: Path | None,
    profile_s: int,
    decode: str | None = None,
) -> Step:
    cid = fresh_radio()
    listeners = [Listener(RADIO_URL, KIWI_HOST_FROM_CONTAINER, kiwi_port, decode) for _ in range(n)]
    tasks = []
    try:
        for li in listeners:
            tasks.append(asyncio.create_task(li.run()))
            await asyncio.sleep(0.2)  # a ramp, not a thundering herd
        try:
            await asyncio.wait_for(asyncio.gather(*(li.listening.wait() for li in listeners)), 30)
        except TimeoutError:
            waiting = [li.state for li in listeners if not li.listening.is_set()]
            raise RuntimeError(f"{len(waiting)} of {n} listeners never started; states: {sorted(set(waiting))}") from None
        check(listeners, "starting")
        await asyncio.sleep(warmup)

        before, cpu0, t0 = [li.snapshot() for li in listeners], await asyncio.to_thread(cpu_usec, cid), time.monotonic()
        await asyncio.sleep(seconds)
        after, cpu1, t1 = [li.snapshot() for li in listeners], await asyncio.to_thread(cpu_usec, cid), time.monotonic()
        check(listeners, "in the window")
        states = [li.decode_state for li in listeners] if decode not in (None, "off") else None
        rates = [li.sample_rate for li in listeners]
        step = summarize(n, t1 - t0, (cpu1 - cpu0) / 1e6, rates, before, after, states)

        if profile_to is not None:
            audio = [li.snapshot().audio_samples for li in listeners]
            await asyncio.to_thread(profile, cid, profile_s, profile_to)
            # The flame graph is only worth reading if they were all still listening.
            check(listeners, "while profiling")
            stuck = sum(li.counts.audio_samples == a for li, a in zip(listeners, audio))
            if stuck:
                raise RuntimeError(f"{stuck} of {n} listeners got no audio while profiling")
        return step
    finally:
        for t in tasks:
            t.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)


async def main_async(a: argparse.Namespace) -> int:
    print("Building the radio image…", file=sys.stderr)
    compose("build", "radio")
    # Ten seconds of make_test_signal's synthetic signal, or --decode's FSK, looped.
    iq = synth(seconds=10) if a.decode is None else decode_signal(a.decode)
    fake = FakeKiwi(host="0.0.0.0", realtime=True, iq_source=iq, wf_interval=VIEW_INTERVAL_S)
    async with fake as kiwi:
        steps: list[Step] = []
        try:
            for n in a.steps:
                print(f"Step: {n} listener(s)…", file=sys.stderr)
                prof = a.out / f"profile-n{n}" if a.profile == n else None
                step = await run_step(n, kiwi.port, a.warmup, a.seconds, prof, a.profile_seconds, a.decode)
                steps.append(step)
                print(row(step, idle_pct(steps)), file=sys.stderr)
                if prof is not None:
                    top = top_self((prof / "radio.raw").read_text())
                    if not top:
                        raise RuntimeError(f"py-spy recorded no samples ({prof / 'radio.raw'})")
                    print(f"\nTop self time at N={n} (py-spy, {prof}):")
                    for fn, share in top:
                        print(f"  {share:6.1%}  {fn}")
        finally:
            compose("down", "--volumes")
    print()
    print(table(steps))
    if not all(s.valid for s in steps):
        lo, hi = REALTIME_RANGE
        print(
            f"\nINVALID: some listener's audio ran outside {lo:.0%}-{hi:.0%} of real time, or its waterfall"
            f" under {MIN_VIEW_SHARE:.0%} of {1 / VIEW_INTERVAL_S:g} rows/s, or its decoder wasn't locked"
            " or sent no text, in its window."
        )
        return 1
    return 0


def parse_steps(text: str) -> list[int]:
    steps = [int(s) for s in text.split(",") if s.strip()]
    if not steps or any(n < 0 for n in steps):
        raise argparse.ArgumentTypeError("steps are listener counts, e.g. 0,1,5,10,15")
    return steps


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--steps", type=parse_steps, default=[0, 1, 5, 10, 15], help="listener counts (default 0,1,5,10,15)")
    p.add_argument("--seconds", type=float, default=30, help="measured window per step (default 30)")
    p.add_argument("--warmup", type=float, default=10, help="seconds between the last listener joining and the window")
    p.add_argument("--profile", type=int, default=None, metavar="N", help="also py-spy the radio at step N")
    p.add_argument("--profile-seconds", type=int, default=30, help="length of each py-spy recording (default 30)")
    p.add_argument("--out", type=Path, default=Path("loadtest-out"), help="where profiles go (default ./loadtest-out)")
    p.add_argument(
        "--decode",
        choices=DECODE_CHOICES,
        default=None,
        help="stream FSK in USB and turn this decoder on for every listener (off: the same signal, no decoder)",
    )
    a = p.parse_args()
    if a.profile is not None and a.profile not in a.steps:
        p.error("--profile N must be one of --steps")
    sys.exit(asyncio.run(main_async(a)))


if __name__ == "__main__":
    main()
