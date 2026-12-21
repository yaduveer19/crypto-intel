"""Thread-safe in-memory Event Bus with monotonic sequence, drop counter, and EPS."""

from __future__ import annotations

import threading
import time
from collections import deque
from typing import Any, Callable

from app.os_core.config import sanitize_json

EventListener = Callable[[dict[str, Any]], None]


class EventBus:
    """Low-overhead ring-buffer Event Bus for OS telemetry & brain decisions."""

    def __init__(self, max_events: int = 2000, eps_window_sec: float = 60.0) -> None:
        self._max_events = max(100, int(max_events))
        self._eps_window_sec = max(5.0, float(eps_window_sec))
        self._lock = threading.Lock()
        self._buffer: deque[dict[str, Any]] = deque(maxlen=self._max_events)
        self._timestamps: deque[float] = deque()
        self._seq: int = 0
        self._dropped: int = 0
        self._listeners: list[EventListener] = []

    def subscribe(self, fn: EventListener) -> None:
        with self._lock:
            if fn not in self._listeners:
                self._listeners.append(fn)

    def unsubscribe(self, fn: EventListener) -> None:
        with self._lock:
            if fn in self._listeners:
                self._listeners.remove(fn)

    def publish(
        self,
        topic: str,
        payload: dict[str, Any] | None = None,
        source: str = "os_core",
        symbol: str = "",
    ) -> dict[str, Any]:
        """Publish an event to the ring buffer and notify isolated listeners."""
        now = time.time()
        clean_payload = sanitize_json(payload or {})
        with self._lock:
            if len(self._buffer) >= self._max_events:
                self._dropped += 1
            self._seq += 1
            event: dict[str, Any] = {
                "seq": self._seq,
                "ts": round(now, 3),
                "ts_ms": int(now * 1000),
                "topic": str(topic),
                "source": str(source),
                "symbol": str(symbol).upper() if symbol else "",
                "payload": clean_payload,
            }
            self._buffer.append(event)
            self._timestamps.append(now)
            cutoff = now - self._eps_window_sec
            while self._timestamps and self._timestamps[0] < cutoff:
                self._timestamps.popleft()
            listeners = list(self._listeners)

        for fn in listeners:
            try:
                fn(event)
            except Exception:
                # Never let a subscriber crash the bus or caller.
                continue
        return event

    def recent(self, limit: int = 80, topic: str | None = None) -> list[dict[str, Any]]:
        """Return newest-first slice of buffered events, optionally filtered by topic."""
        lim = max(1, min(int(limit), self._max_events))
        topic_filter = (topic or "").strip().lower()
        with self._lock:
            items = list(self._buffer)
        if topic_filter:
            items = [e for e in items if topic_filter in str(e.get("topic", "")).lower()]
        return list(reversed(items[-lim:]))

    def stats(self) -> dict[str, Any]:
        now = time.time()
        with self._lock:
            cutoff = now - self._eps_window_sec
            while self._timestamps and self._timestamps[0] < cutoff:
                self._timestamps.popleft()
            count_in_window = len(self._timestamps)
            eps = round(count_in_window / self._eps_window_sec, 3)
            return {
                "seq": self._seq,
                "dropped": self._dropped,
                "eps": eps,
                "buffer_size": len(self._buffer),
                "max_size": self._max_events,
            }

    def clear(self) -> None:
        with self._lock:
            self._buffer.clear()
            self._timestamps.clear()


event_bus = EventBus()
