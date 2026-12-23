"""Minimal async client for a KiwiSDR's audio (SND) stream in I/Q mode.

Protocol notes, cross-checked against jks-prv/kiwiclient:

* WebSocket at ws://host:port/kiwi/<timestamp>/SND (wss:// for Kiwis behind
  HTTPS). Current firmware accepts the bare /<timestamp>/SND upgrade but then
  never sends a frame; /kiwi/ works on old and new firmware alike.
* The timestamp pairs streams: a waterfall (W/F, see waterfall.py) opened
  with the audio's timestamp joins its channel, while one with another
  timestamp from the same listener is refused with badp=5.
* Text commands are "SET ..." strings; the Kiwi answers with binary frames
  whose first three bytes are a tag: "MSG" (key=value status) or "SND" (audio).
* After "SET auth", wait for audio_rate (reply "SET AR OK") and sample_rate,
  then configure mode/frequency/AGC. Send "SET keepalive" about once a second
  or the Kiwi drops you.
* SND body: flags (u8), sequence (u32 LE), S-meter (u16 BE), then data. In
  I/Q mode (stereo flag set) data starts with a 10-byte GPS timestamp header,
  followed by interleaved big-endian int16 I,Q samples. I/Q is never
  compressed, but we also send "SET compression=0" to be explicit.
"""

from __future__ import annotations

import asyncio
import logging
import math
import re
import struct
import time
from collections.abc import AsyncIterator
from dataclasses import dataclass, field
from urllib.parse import quote, unquote, urljoin, urlsplit

import numpy as np
import websockets
from websockets.asyncio.client import ClientConnection
from websockets.asyncio.client import connect as ws_connect
from websockets.exceptions import InvalidStatus
from websockets.uri import parse_uri

from .dsp import int16_iq_to_complex

log = logging.getLogger(__name__)

SND_FLAG_ADC_OVFL = 0x02
SND_FLAG_STEREO = 0x08
SND_FLAG_COMPRESSED = 0x10

GPS_HEADER_BYTES = 10
DEFAULT_PORT = 8073
HTTPS_PORT = 443
# How long close() waits for the Kiwi's half of the closing handshake. When
# we stop reading (a stalled browser stops the pump), the Kiwi's audio fills
# our queue and its close reply sits behind it, so this is how long the
# channel and our listener slot outlive a dead tab. websockets' default is 10 s.
CLOSE_TIMEOUT_S = 2.0
REDIRECT_STATUSES = {300, 301, 302, 303, 307, 308}

# Kiwis run at about 12 kHz (or 20.25 kHz in wideband mode). The receiver
# reports its rate and we size DSP and browser buffers from it, so a hostile
# one could otherwise ask us to allocate gigabytes.
MIN_RATE_HZ = 6_000.0
MAX_RATE_HZ = 48_000.0

# blocks() times out unless this share of each timeout_s window is audio:
# 1 s in 10 s. Catches a receiver trickling 1-sample blocks, and leaves room
# for a slow link that recovers.
MIN_AUDIO_FRACTION = 0.1

# The largest frame we take from a Kiwi: 1 MiB, so at most 2**18 I/Q pairs,
# each sent on as one audio sample. MAX_AUDIO_SAMPLES in the web app's
# use-radio.ts must stay at least that, or it drops audio we sent.
MAX_FRAME_BYTES = 2**20
# MSG values kept in KiwiInfo.extra; a hostile Kiwi could otherwise send
# endless unique keys on a stream that stays open for the whole session.
MAX_EXTRA_KEYS = 64


def ident_param(user: str) -> str:
    """The name for SET ident_user, percent-encoded.

    The Kiwi reads the value with sscanf("%s"), which stops at the first space,
    then URL-decodes it (rx_cmd.cpp, kiwi_str_decode_inplace), so a name with
    spaces must go encoded or the Kiwi keeps only its first word: a listener's
    "skywave N0CALL" (session.listener_ident) goes as "skywave%20N0CALL".
    """
    return quote(user, safe="/")


IDENT_SET = re.compile(r"(SET ident_user=)\S*")


def loggable(msg: str) -> str:
    """A command as the debug log shows it: a listener's name (SET ident_user)
    is a person's call sign or name, so it never goes in the log."""
    return IDENT_SET.sub(r"\1<name>", msg)


def _drop_late_socket(dial: asyncio.Future[ClientConnection]) -> None:
    # Reads the result or error either way, so neither is left unretrieved.
    if not dial.cancelled() and dial.exception() is None:
        dial.result().transport.abort()


class KiwiError(Exception):
    """A Kiwi refused or dropped us. `code` is machine-readable.

    `detail`, when set, says more for the radio service's receiver log (#144):
    the Kiwi's own refusal value (`badp=5`, `too_busy=4`), the HTTP status or
    exception class of a failed dial, or which of our deadlines fired. It is
    built only from digits, fixed words and class names (never text a Kiwi
    sent), and it never goes to the browser.
    """

    def __init__(self, code: str, message: str, *, detail: str | None = None):
        super().__init__(message)
        self.code = code
        self.detail = detail


# A refusal value kept in `detail`: a Kiwi sends counts and codes as digits.
_DETAIL_NUMBER = re.compile(r"[0-9]{1,6}")


def refusal_detail(name: str, value: str | None) -> str:
    """`name=value` for a refusal MSG, keeping the value only if it is a short
    run of digits (anything else is `name=other`), or just `name` with none."""
    if value is None:
        return name
    return f"{name}={value if _DETAIL_NUMBER.fullmatch(value) else 'other'}"


def _closed_detail(e: websockets.ConnectionClosed) -> str:
    """The WebSocket close code the Kiwi sent, or `close=none`."""
    code = e.rcvd.code if e.rcvd is not None else None
    return f"close={code}" if isinstance(code, int) else "close=none"


def _fresh_broken(broken: KiwiError, closed: BaseException) -> KiwiError:
    """A new error with the given-up connection's code, message and detail, noting the close that followed."""
    error = KiwiError(broken.code, str(broken), detail=broken.detail)
    error.add_note(f"then the connection closed: {closed!r}")
    return error


@dataclass
class IQBlock:
    seq: int
    rssi_dbm: float
    samples: np.ndarray  # complex64, scaled to [-1, 1)
    adc_overflow: bool


@dataclass
class KiwiInfo:
    sample_rate: float | None = None
    audio_rate: int | None = None
    freq_offset_khz: float = 0.0
    version: str | None = None
    extra: dict[str, str | None] = field(default_factory=dict)


def parse_msg(body: bytes) -> dict[str, str | None]:
    """Parse the body of a MSG frame: space-separated name[=urlencoded value]."""
    text = body.decode("utf-8", errors="replace").strip()
    params: dict[str, str | None] = {}
    for part in text.split(" "):
        if not part:
            continue
        if "=" in part:
            name, value = part.split("=", 1)
            params[name] = unquote(value)
        else:
            params[part] = None
    return params


def finite_number(value: str) -> float | None:
    """A finite number from a MSG value, or None: a hostile Kiwi can send anything."""
    try:
        number = float(value)
    except ValueError:
        return None
    return number if math.isfinite(number) else None


def parse_snd(body: bytes) -> IQBlock:
    """Parse the body of a SND frame (everything after the 'SND' tag)."""
    if len(body) < 7:
        raise ValueError("SND frame too short")
    flags, seq = struct.unpack_from("<BI", body, 0)
    (smeter,) = struct.unpack_from(">H", body, 5)
    data = body[7:]
    if not flags & SND_FLAG_STEREO:
        raise ValueError("expected an I/Q (stereo) SND frame; is mode set to iq?")
    if flags & SND_FLAG_COMPRESSED:
        raise ValueError("I/Q frames should never be compressed")
    data = data[GPS_HEADER_BYTES:]
    usable = len(data) - (len(data) % 4)
    raw = np.frombuffer(data[:usable], dtype=">i2")
    return IQBlock(
        seq=seq,
        rssi_dbm=0.1 * smeter - 127.0,
        samples=int16_iq_to_complex(raw),
        adc_overflow=bool(flags & SND_FLAG_ADC_OVFL),
    )


class _connect(ws_connect):
    """websockets.connect that follows no redirects on its own.

    It would follow a same-host one silently, and refuses a cross-origin one
    (we always pass `host`) with a ValueError. KiwiConnection.connect decides
    instead, so the one-hop, same-host, https-only rule holds for all of them.
    """

    def process_redirect(self, exc: Exception) -> Exception:
        return exc


def hostport(host: str, port: int) -> str:
    # An IPv6 literal needs brackets, or its colons read as the port.
    return f"[{host}]:{port}" if ":" in host else f"{host}:{port}"


class KiwiConnection:
    """One WebSocket stream to one KiwiSDR: dialing, refusals, keepalive, close.

    Subclasses name the stream and do its handshake. Dialing rules (the
    address hostguard checked, no proxy, one same-host https upgrade) are
    the same for every stream.
    """

    STREAM = ""
    # What the handshake is still waiting for when it times out after the Kiwi answered.
    HANDSHAKE_WANTS = "its setup"
    # Whether a handshake that times out closes the stream. A paired waterfall
    # must not: once its socket is open, closing it ends the listener's audio.
    CLOSE_ON_HANDSHAKE_TIMEOUT = True
    # The last generated URL timestamp, shared by every connection in the process.
    _last_timestamp = 0

    def __init__(
        self,
        host: str,
        port: int = DEFAULT_PORT,
        *,
        connect_host: str | None = None,
        secure: bool = False,
        user: str = "skywave",
        timeout_s: float = 10.0,
        timestamp: int | None = None,
    ):
        self.host = host
        self.port = port
        # wss://, with the certificate checked against `host` even though we
        # dial `connect_host`.
        self.secure = secure
        # Resolved address to actually dial (prevents DNS rebinding between
        # validation and connect). The URL still carries the real hostname.
        self.connect_host = connect_host or host
        self.user = user
        self.timeout_s = timeout_s
        # In the URL; streams sharing it share a channel on the Kiwi. Unique
        # within the service: every listener reaches a Kiwi from our one
        # address, so two connections in the same second would otherwise pair
        # one listener's scan with another listener's audio. (Per process: run
        # one worker per egress address, as the Dockerfile does.)
        if timestamp is None:
            timestamp = max(int(time.time()), KiwiConnection._last_timestamp + 1)
            KiwiConnection._last_timestamp = timestamp
        self.timestamp = timestamp
        self.info = KiwiInfo()
        self._ws: ClientConnection | None = None
        # A socket whose close() is still waiting: abort() can reach it, and a
        # second close() waits on it.
        self._closing: ClientConnection | None = None
        # Set by abort(): no dial starts after it, and one in progress is cancelled.
        self._aborted = False
        # The dial in progress, so abort() can cancel it before any handshake.
        self._dialing: asyncio.Future[ClientConnection] | None = None
        self._last_keepalive = 0.0
        # Whether the Kiwi has sent anything since we sent auth.
        self._answered = False
        # Whether the handshake has sent SET ident_user: rename() sends a new
        # name only after it (before, the handshake sends the stored one).
        self._ident_sent = False
        # Why this connection was given up while still open (a retune the Kiwi
        # stopped reading): what any read or send raises once the socket is dropped.
        self._broken: KiwiError | None = None

    @property
    def hostport(self) -> str:
        return hostport(self.host, self.port)

    @property
    def url(self) -> str:
        scheme = "wss" if self.secure else "ws"
        return f"{scheme}://{self.hostport}/kiwi/{self.timestamp}/{self.STREAM}"

    async def connect(self) -> KiwiInfo:
        try:
            await self._dial()
        except InvalidStatus as e:
            upgrade = self._https_upgrade(e)
            if upgrade is None:
                raise self._unreachable(e) from e
            # The same host on https: dial the address we already checked.
            self.secure, self.port = True, upgrade
            try:
                await self._dial()
            except InvalidStatus as e2:
                # Only one hop: a second redirect is refused like any other.
                raise self._unreachable(e2) from e2

        await self._send("SET auth t=kiwi p=")
        try:
            await asyncio.wait_for(self._handshake(), timeout=self.timeout_s)
        except asyncio.TimeoutError as e:
            if self.CLOSE_ON_HANDSHAKE_TIMEOUT:
                await self.close()
            if not self._answered:
                raise KiwiError("timeout", f"{self.host} connected but never answered", detail="no_answer") from e
            raise KiwiError("timeout", f"{self.host} never sent {self.HANDSHAKE_WANTS}", detail="no_setup") from e
        return self.info

    def _dropped(self) -> KiwiError:
        return KiwiError("closed", f"{self.host} was dropped while connecting")

    async def _dial(self) -> None:
        """Open the WebSocket, or raise KiwiError (InvalidStatus for a redirect)."""
        if self._aborted:
            # abort() already ran (the https redial after it, too): dial nothing.
            raise self._dropped()
        url = self.url
        try:
            parse_uri(url)
        except (websockets.InvalidURI, ValueError) as e:
            raise KiwiError("invalid", f"{self.hostport} isn't an address we can dial.") from e
        dial: asyncio.Future[ClientConnection] | None = None
        try:
            dial = asyncio.ensure_future(
                asyncio.wait_for(
                    _connect(
                        url,
                        host=self.connect_host,
                        port=self.port,
                        # Never via a proxy from the environment: that would dial
                        # the name, not the address hostguard checked.
                        proxy=None,
                        max_size=MAX_FRAME_BYTES,
                        compression=None,
                        open_timeout=self.timeout_s,
                        close_timeout=CLOSE_TIMEOUT_S,
                        ping_interval=None,  # the Kiwi has its own keepalive
                        user_agent_header="skywave",
                    ),
                    timeout=self.timeout_s,
                )
            )
            self._dialing = dial
            self._ws = await dial
        except asyncio.CancelledError:
            if dial is not None and dial.done() and not dial.cancelled():
                # The dial had already finished when our caller's cancel arrived
                # in its place: drop the socket it opened, which nothing else
                # holds, or it stays open on the Kiwi after the slot frees.
                if dial.exception() is None:
                    dial.result().transport.abort()
                raise
            if dial is not None and not dial.done():
                # Can't happen with asyncio's own tasks (a cancelled awaiter
                # resumes only once the dial is done), but if the dial ever
                # outlives us, drop whatever socket it opens when it lands.
                dial.add_done_callback(_drop_late_socket)
                dial.cancel()  # and stop it now: abort() can't reach it once _dialing clears (owner D9)
            current = asyncio.current_task()
            if (
                self._aborted
                and dial is not None
                and dial.cancelled()
                and not (current is not None and current.cancelling())
            ):
                # abort() cancelled the dial, not our caller: no handshake happened.
                raise self._dropped() from None
            raise
        except InvalidStatus as e:
            if e.response.status_code in REDIRECT_STATUSES:
                raise
            raise self._unreachable(e) from e
        except (OSError, asyncio.TimeoutError, websockets.InvalidHandshake) as e:
            raise self._unreachable(e) from e
        finally:
            self._dialing = None
        if self._aborted:
            # abort() ran while we dialed: drop the socket we just got.
            ws, self._ws = self._ws, None
            ws.transport.abort()
            raise self._dropped()

    def _https_upgrade(self, e: InvalidStatus) -> int | None:
        """The port to redial over https, if `e` is a redirect we follow.

        Only the same host moving from ws to https, on 443 or the port it
        already uses; any other redirect could point us anywhere.
        """
        location = e.response.headers.get("Location")
        if self.secure or e.response.status_code not in REDIRECT_STATUSES or not location:
            return None
        target = urlsplit(urljoin(f"http://{self.hostport}/", location))
        try:
            port = target.port or HTTPS_PORT
        except ValueError:
            return None
        if target.scheme not in ("https", "wss") or (target.hostname or "") != self.host.lower():
            return None
        return port if port in (HTTPS_PORT, self.port) else None

    def _unreachable(self, e: BaseException) -> KiwiError:
        if isinstance(e, asyncio.TimeoutError):
            # A timeout's message is empty, which left the browser showing "()".
            reason = "no answer; check the port"
        elif isinstance(e, InvalidStatus) and e.response.status_code in REDIRECT_STATUSES:
            reason = f"it redirects to {e.response.headers.get('Location', 'somewhere else')}"
        else:
            reason = str(e) or type(e).__name__
        if isinstance(e, InvalidStatus):
            status = e.response.status_code
            detail = f"http={status}" if isinstance(status, int) and 100 <= status <= 599 else "http=other"
        else:
            detail = type(e).__name__
        return KiwiError("unreachable", f"Couldn't connect to {self.hostport} ({reason})", detail=detail)

    async def _handshake(self) -> None:
        raise NotImplementedError

    def _check_refusal(self, name: str, value: str | None) -> None:
        """Raise the KiwiError a refusal MSG means; any stream can get these."""
        if name == "too_busy":
            # The value is the receiver's channel count. 0 is how a Kiwi
            # whose owner allows no connections but its own web page
            # (ext_api=0 in the public list) turns us away, about 10 s in.
            if value == "0":
                raise KiwiError(
                    "no_apps",
                    f"{self.host} only lets listeners in through its own web page, "
                    "not apps like this one. Try another receiver.",
                    detail=refusal_detail(name, value),
                )
            most = f" ({value} listeners max)" if value else ""
            raise KiwiError("busy", f"{self.host} is full{most}. Try another receiver.", detail=refusal_detail(name, value))
        # badp values, from the KiwiSDR firmware (rx/rx_cmd.h, rx_cmd.cpp
        # CMD_AUTH). A listener without a password only ever gets 0, 1 or 5;
        # 2-4, 6 and 7 are for admin connections (#144).
        if name == "badp" and value == "1":
            # BADP_TRY_AGAIN: a wrong password, or every free channel needs
            # one. We send none, so the receiver is full for the public.
            raise KiwiError(
                "busy",
                f"{self.host} has no free channels without a password. Try another receiver.",
                detail=refusal_detail(name, value),
            )
        if name == "badp" and value == "5":
            # BADP_NO_MULTIPLE_CONNS: the owner allows one connection per IP
            # address (no_dup_ip), and every Skywave listener shares ours. The
            # receiver may have room; it just won't take a second one from us.
            raise KiwiError(
                "same_source",
                f"{self.host} turned away a second listener from Skywave's address. Try another receiver.",
                detail=refusal_detail(name, value),
            )
        if name == "badp" and value not in (None, "0"):
            # Admin-only values, or ones the firmware doesn't define.
            raise KiwiError("password", f"{self.host} requires a password.", detail=refusal_detail(name, value))
        if name == "down":
            raise KiwiError("down", f"{self.host} is down right now.")
        if name == "redirect":
            raise KiwiError("redirect", f"{self.host} redirected to {value}; use that address instead.")

    async def _recv(self) -> bytes:
        assert self._ws is not None
        try:
            msg = await self._ws.recv()
        except websockets.ConnectionClosed as e:
            if self._broken is not None:
                # A fresh error each time (re-raising the stored one would grow
                # its traceback on every raise), chained to it so a log shows why
                # the connection was given up, with the close that followed noted
                # (normally our own abort).
                raise _fresh_broken(self._broken, e) from self._broken
            raise KiwiError("closed", f"{self.host} closed the connection", detail=_closed_detail(e)) from e
        return msg if isinstance(msg, bytes) else msg.encode()

    async def _keepalive(self, force: bool = False) -> None:
        now = time.monotonic()
        if force or now - self._last_keepalive >= 1.0:
            self._last_keepalive = now
            await self._send("SET keepalive")

    async def _send(self, msg: str) -> None:
        if self._ws is None:
            return
        if msg != "SET keepalive":
            log.debug("-> %s: %s", self.host, loggable(msg))
        try:
            # A Kiwi that stops reading would block this forever once the
            # socket buffers fill, and no deadline in blocks() runs meanwhile.
            await asyncio.wait_for(self._ws.send(msg), timeout=self.timeout_s)
        except asyncio.TimeoutError as e:
            raise KiwiError("timeout", f"{self.host} stopped reading", detail="send_stalled") from e
        except websockets.ConnectionClosed as e:
            if self._broken is not None:
                # A fresh error each time (re-raising the stored one would grow
                # its traceback on every raise), chained to it so a log shows why
                # the connection was given up, with the close that followed noted
                # (normally our own abort).
                raise _fresh_broken(self._broken, e) from self._broken
            raise KiwiError("closed", f"{self.host} closed the connection", detail=_closed_detail(e)) from e

    async def _send_ident(self) -> None:
        # The flag goes up before self.user is read, with no await between: a
        # rename() during this send's wait then sends its own name after it.
        self._ident_sent = True
        await self._send(f"SET ident_user={ident_param(self.user)}")

    async def rename(self, user: str) -> None:
        """Change the name the receiver's user list shows for this connection.
        Before the handshake has sent a name, only stored: the handshake sends it."""
        self.user = user
        if self._ident_sent:
            await self._send(f"SET ident_user={ident_param(user)}")

    def abort(self) -> None:
        """Drop the socket at once: an open one, or one a close() is still
        waiting on. A dial still in progress is cancelled (one whose handshake
        already finished drops its socket on arrival), and none starts after."""
        self._aborted = True
        if self._dialing is not None:
            self._dialing.cancel()
        for ws in (self._ws, self._closing):
            if ws is not None:
                ws.transport.abort()

    async def close(self) -> None:
        if self._ws is None and self._closing is not None:
            # Another close() is still saying goodbye: wait for it, so a return
            # always means the socket is gone. Its timeout or abort should end
            # this; if the socket still isn't gone by then, drop it ourselves.
            closing = self._closing
            try:
                await asyncio.wait_for(closing.wait_closed(), timeout=CLOSE_TIMEOUT_S)
            except asyncio.TimeoutError:
                closing.transport.abort()
            except asyncio.CancelledError:
                closing.transport.abort()
                raise
            return
        if self._ws is not None:
            ws, self._ws = self._ws, None
            self._closing = ws
            # ws.close() first waits, with no timeout, for our send buffer to
            # drain, so a Kiwi that stopped reading would hang it and keep the
            # listener slot. Give up after CLOSE_TIMEOUT_S and drop the socket.
            try:
                await asyncio.wait_for(ws.close(), timeout=CLOSE_TIMEOUT_S)
            except asyncio.TimeoutError:
                ws.transport.abort()
            except asyncio.CancelledError:
                # Drop the socket, or the listener slot can free while the
                # channel stays open.
                ws.transport.abort()
                raise
            except Exception as e:
                # Dropped either way. A failed goodbye isn't the caller's
                # problem: raising it would turn a normal ending into a crash.
                ws.transport.abort()
                log.warning("closing %s failed: %s", self.host, e, exc_info=True)
            finally:
                self._closing = None


class KiwiClient(KiwiConnection):
    """One I/Q listening channel on one KiwiSDR.

    Usage:
        client = KiwiClient("kiwi.example.org")
        await client.connect()
        await client.tune(9535.0)
        async for block in client.blocks():
            ...
        await client.close()
    """

    STREAM = "SND"
    HANDSHAKE_WANTS = "its sample rate"

    def __init__(
        self,
        host: str,
        port: int = DEFAULT_PORT,
        *,
        kiwi_agc: bool = True,
        passband_hz: tuple[int, int] = (-5000, 5000),
        **kwargs,
    ):
        super().__init__(host, port, **kwargs)
        self.kiwi_agc = kiwi_agc
        self.passband_hz = passband_hz
        self.freq_khz: float | None = None

    async def _handshake(self) -> None:
        assert self._ws is not None
        while self.info.sample_rate is None:
            frame = await self._recv()
            self._answered = True
            if frame[:3] == b"MSG":
                await self._handle_msg(parse_msg(frame[4:]))

        # Setup sequence mirrors kiwiclient: squelch off, generator off,
        # name, mode, AGC, compression off, then keepalive.
        await self._send("SET squelch=0 max=0")
        await self._send("SET genattn=0")
        await self._send("SET gen=0 mix=-1")
        await self._send_ident()
        if self.freq_khz is not None:
            await self._send_mod()
        if self.kiwi_agc:
            await self._send("SET agc=1 hang=0 thresh=-100 slope=6 decay=1000 manGain=50")
        else:
            await self._send("SET agc=0 hang=0 thresh=-100 slope=6 decay=1000 manGain=50")
        await self._send("SET compression=0")
        await self._keepalive(force=True)

    async def _handle_msg(self, params: dict[str, str | None]) -> None:
        for name, value in params.items():
            self._check_refusal(name, value)
            if name == "audio_rate" and value:
                self.info.audio_rate = int(self._checked_rate(value))
                await self._send(f"SET AR OK in={self.info.audio_rate} out=44100")
            elif name == "sample_rate" and value:
                self.info.sample_rate = self._checked_rate(value)
            elif name == "freq_offset" and value:
                offset = finite_number(value)
                if offset is None:
                    # A wrong offset tunes the wrong frequency, so it isn't
                    # skipped; coded, so the page tries another receiver.
                    raise KiwiError(
                        "bad_rate", f"{self.host} sent settings we can't use.", detail="bad_freq_offset"
                    )
                self.info.freq_offset_khz = offset
            elif name == "version_maj":
                self.info.version = value
            elif len(self.info.extra) < MAX_EXTRA_KEYS:
                self.info.extra[name] = value

    def _checked_rate(self, value: str) -> float:
        try:
            rate = float(value)
        except ValueError:
            rate = float("nan")
        # Written so NaN fails too: every comparison with NaN is False.
        if not MIN_RATE_HZ <= rate <= MAX_RATE_HZ:
            raise KiwiError("bad_rate", f"{self.host} reported an unsupported sample rate ({value}).")
        return rate

    async def tune(self, freq_khz: float) -> None:
        old, self.freq_khz = self.freq_khz, freq_khz
        if self._ws is not None and self.info.sample_rate is not None:
            try:
                await self._send_mod()
            except KiwiError as e:
                if e.code != "timeout":
                    # The send surely failed: keep the frequency it's still on.
                    self.freq_khz = old
                    raise
                # The Kiwi stopped reading, but the frame may already be queued
                # and taken later, so its tuning is unknown. Give the connection
                # up: the reader then ends the session with this error, rather
                # than decoding a mode the Kiwi may or may not be on.
                self._broken = e
                self.abort()
                raise
            except BaseException:
                self.freq_khz = old
                raise

    async def _send_mod(self) -> None:
        assert self.freq_khz is not None
        low, high = self.passband_hz
        baseband = self.freq_khz - self.info.freq_offset_khz
        await self._send(f"SET mod=iq low_cut={low} high_cut={high} freq={baseband:.3f}")

    async def blocks(self) -> AsyncIterator[IQBlock]:
        """SND blocks as they arrive, empty ones included.

        Raises a timeout unless MIN_AUDIO_FRACTION of each timeout_s window
        is real audio. MSG frames and short or empty SND blocks don't count,
        or a broken receiver could hold a listener slot while sending none.
        The time the caller spends on a block doesn't count either, so a
        stalled browser isn't blamed on the receiver.
        """
        if self._ws is None:
            raise RuntimeError("connect() first")
        assert self.info.sample_rate is not None
        needed = self.info.sample_rate * self.timeout_s * MIN_AUDIO_FRACTION
        got = 0
        deadline = time.monotonic() + self.timeout_s
        while True:
            # Our own work (a keepalive send, parsing) can use up the window
            # while the Kiwi's next frame is already queued. That frame still
            # gets read, but past the deadline it is the receiver's last
            # chance: unless it brings the window up to the floor, we time out.
            # wait_for(..., 0) would raise without reading it at all.
            remaining = deadline - time.monotonic()
            overdue = remaining <= 0
            try:
                async with asyncio.timeout(max(0.0, remaining)):
                    frame = await self._recv()
            except asyncio.TimeoutError as e:
                raise self._stopped() from e
            tag = frame[:3]
            if tag == b"SND":
                try:
                    block = parse_snd(frame[3:])
                except ValueError as e:
                    # The receiver's fault, not ours: coded, so the page tries
                    # another receiver instead of blaming the service.
                    raise KiwiError(
                        "bad_rate", f"{self.host} sent audio we can't play.", detail="bad_snd_frame"
                    ) from e
                got += block.samples.size
                if got < needed and overdue:
                    raise self._stopped()
                await self._keepalive()
                if got >= needed:
                    # After the keepalive, so our own send time isn't taken
                    # out of the receiver's next window.
                    got = 0
                    deadline = time.monotonic() + self.timeout_s
                yielded_at = time.monotonic()
                yield block
                # Push the deadline out by however long the caller sat on the block.
                deadline += time.monotonic() - yielded_at
            elif overdue:
                # Not before handling it: an audio_rate MSG makes us send, and
                # a Kiwi that stopped reading would hold the slot through that.
                raise self._stopped()
            elif tag == b"MSG":
                await self._handle_msg(parse_msg(frame[4:]))

    def _stopped(self) -> KiwiError:
        return KiwiError("timeout", f"{self.host} stopped sending audio", detail="audio_stalled")

