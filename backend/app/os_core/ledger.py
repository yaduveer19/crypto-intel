"""Thread-safe SQLite (WAL mode) + append-only JSONL ledger for YADUVEER QUANT OS."""

from __future__ import annotations

import json
import sqlite3
import threading
import time
import uuid
from pathlib import Path
from typing import Any

from app.os_core.config import EVENTS_JSONL_PATH, OS_DB_PATH, sanitize_json


class QuantOSLedger:
    """Persistent WAL SQLite ledger for trades, council decisions, snapshots, and events."""

    def __init__(
        self,
        db_path: str | Path = OS_DB_PATH,
        events_path: str | Path = EVENTS_JSONL_PATH,
    ) -> None:
        self.db_path = Path(db_path)
        self.events_path = Path(events_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self.events_path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()
        self._conn = sqlite3.connect(str(self.db_path), check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        self._init_db()

    def _init_db(self) -> None:
        with self._lock:
            cur = self._conn.cursor()
            cur.execute("PRAGMA journal_mode=WAL;")
            cur.execute("PRAGMA synchronous=NORMAL;")
            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS trades (
                    trade_id TEXT PRIMARY KEY,
                    symbol TEXT NOT NULL,
                    venue TEXT NOT NULL DEFAULT 'paper',
                    direction TEXT NOT NULL,
                    strategy TEXT NOT NULL DEFAULT 'council',
                    size_lots REAL NOT NULL DEFAULT 0.0,
                    notional_usd REAL NOT NULL DEFAULT 0.0,
                    margin_usd REAL NOT NULL DEFAULT 0.0,
                    leverage REAL NOT NULL DEFAULT 1.0,
                    entry_price REAL NOT NULL DEFAULT 0.0,
                    exit_price REAL,
                    stop_loss_px REAL,
                    take_profit_px REAL,
                    fees_usd REAL NOT NULL DEFAULT 0.0,
                    slippage_bps REAL NOT NULL DEFAULT 0.0,
                    realized_pnl_usd REAL NOT NULL DEFAULT 0.0,
                    r_multiple REAL NOT NULL DEFAULT 0.0,
                    exit_reason TEXT NOT NULL DEFAULT '',
                    status TEXT NOT NULL DEFAULT 'OPEN',
                    opened_at_ms INTEGER NOT NULL,
                    closed_at_ms INTEGER,
                    metadata_json TEXT NOT NULL DEFAULT '{}'
                )
                """
            )
            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS council_decisions (
                    decision_id TEXT PRIMARY KEY,
                    ts_ms INTEGER NOT NULL,
                    symbol TEXT NOT NULL,
                    action TEXT NOT NULL,
                    entry_price REAL,
                    sl_price REAL,
                    tp1_price REAL,
                    tp2_price REAL,
                    confidence REAL NOT NULL DEFAULT 0.0,
                    rr_ratio REAL NOT NULL DEFAULT 0.0,
                    vetoed INTEGER NOT NULL DEFAULT 0,
                    veto_reason TEXT NOT NULL DEFAULT '',
                    llm_used INTEGER NOT NULL DEFAULT 0,
                    provider TEXT NOT NULL DEFAULT 'deterministic_offline',
                    summary TEXT NOT NULL DEFAULT '',
                    payload_json TEXT NOT NULL DEFAULT '{}'
                )
                """
            )
            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS equity_snapshots (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    ts_ms INTEGER NOT NULL,
                    equity_usd REAL NOT NULL,
                    equity_inr REAL NOT NULL DEFAULT 0.0,
                    vault_usd REAL NOT NULL DEFAULT 0.0,
                    stage_idx INTEGER NOT NULL DEFAULT 0,
                    note TEXT NOT NULL DEFAULT ''
                )
                """
            )
            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS events (
                    event_id TEXT PRIMARY KEY,
                    ts_ms INTEGER NOT NULL,
                    topic TEXT NOT NULL,
                    source TEXT NOT NULL DEFAULT 'os_core',
                    symbol TEXT NOT NULL DEFAULT '',
                    payload_json TEXT NOT NULL DEFAULT '{}'
                )
                """
            )
            cur.execute("CREATE INDEX IF NOT EXISTS idx_os_trades_status ON trades(status);")
            cur.execute("CREATE INDEX IF NOT EXISTS idx_os_trades_ts ON trades(opened_at_ms DESC);")
            cur.execute("CREATE INDEX IF NOT EXISTS idx_os_council_ts ON council_decisions(ts_ms DESC);")
            cur.execute("CREATE INDEX IF NOT EXISTS idx_os_events_ts ON events(ts_ms DESC);")
            self._conn.commit()

    def log_event(
        self,
        topic: str,
        payload: dict[str, Any] | None = None,
        source: str = "os_core",
        symbol: str = "",
        ts_ms: int | None = None,
    ) -> str:
        eid = uuid.uuid4().hex[:16]
        ts = ts_ms if ts_ms is not None else int(time.time() * 1000)
        clean_payload = sanitize_json(payload or {})
        payload_str = json.dumps(clean_payload, default=str)
        line = json.dumps(
            {
                "event_id": eid,
                "ts_ms": ts,
                "topic": topic,
                "source": source,
                "symbol": symbol,
                "payload": clean_payload,
            },
            default=str,
        ) + "\n"
        with self._lock:
            try:
                with self.events_path.open("a", encoding="utf-8") as f:
                    f.write(line)
            except OSError:
                pass
            self._conn.execute(
                "INSERT INTO events (event_id, ts_ms, topic, source, symbol, payload_json) VALUES (?, ?, ?, ?, ?, ?)",
                (eid, ts, str(topic), str(source), str(symbol), payload_str),
            )
            self._conn.commit()
        return eid

    def record_trade_open(
        self,
        trade_id: str,
        symbol: str,
        direction: str,
        entry_price: float,
        notional_usd: float,
        margin_usd: float = 0.0,
        leverage: float = 1.0,
        size_lots: float = 0.0,
        venue: str = "paper",
        strategy: str = "council",
        stop_loss_px: float | None = None,
        take_profit_px: float | None = None,
        fees_usd: float = 0.0,
        slippage_bps: float = 0.0,
        metadata: dict[str, Any] | None = None,
        opened_at_ms: int | None = None,
    ) -> None:
        ts = opened_at_ms if opened_at_ms is not None else int(time.time() * 1000)
        meta_str = json.dumps(sanitize_json(metadata or {}), default=str)
        with self._lock:
            self._conn.execute(
                """
                INSERT OR REPLACE INTO trades (
                    trade_id, symbol, venue, direction, strategy,
                    size_lots, notional_usd, margin_usd, leverage,
                    entry_price, stop_loss_px, take_profit_px,
                    fees_usd, slippage_bps, status, opened_at_ms, metadata_json
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', ?, ?)
                """,
                (
                    str(trade_id),
                    str(symbol),
                    str(venue),
                    str(direction),
                    str(strategy),
                    float(size_lots),
                    float(notional_usd),
                    float(margin_usd),
                    float(leverage),
                    float(entry_price),
                    float(stop_loss_px) if stop_loss_px is not None else None,
                    float(take_profit_px) if take_profit_px is not None else None,
                    float(fees_usd),
                    float(slippage_bps),
                    ts,
                    meta_str,
                ),
            )
            self._conn.commit()

    def record_trade_close(
        self,
        trade_id: str,
        exit_price: float,
        realized_pnl_usd: float,
        r_multiple: float = 0.0,
        exit_reason: str = "closed",
        fees_usd: float = 0.0,
        closed_at_ms: int | None = None,
    ) -> None:
        ts = closed_at_ms if closed_at_ms is not None else int(time.time() * 1000)
        with self._lock:
            self._conn.execute(
                """
                UPDATE trades
                SET exit_price = ?,
                    realized_pnl_usd = ?,
                    r_multiple = ?,
                    exit_reason = ?,
                    fees_usd = fees_usd + ?,
                    status = 'CLOSED',
                    closed_at_ms = ?
                WHERE trade_id = ?
                """,
                (
                    float(exit_price),
                    float(realized_pnl_usd),
                    float(r_multiple),
                    str(exit_reason),
                    float(fees_usd),
                    ts,
                    str(trade_id),
                ),
            )
            self._conn.commit()

    def record_council_decision(self, decision: dict[str, Any]) -> str:
        did = str(decision.get("decision_id") or uuid.uuid4().hex[:16])
        ts = int(decision.get("ts_ms") or time.time() * 1000)
        clean = sanitize_json(decision)
        payload_str = json.dumps(clean, default=str)
        with self._lock:
            self._conn.execute(
                """
                INSERT OR REPLACE INTO council_decisions (
                    decision_id, ts_ms, symbol, action, entry_price, sl_price,
                    tp1_price, tp2_price, confidence, rr_ratio, vetoed, veto_reason,
                    llm_used, provider, summary, payload_json
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    did,
                    ts,
                    str(clean.get("symbol") or ""),
                    str(clean.get("action") or "HOLD"),
                    clean.get("entry"),
                    clean.get("sl"),
                    clean.get("tp1"),
                    clean.get("tp2"),
                    float(clean.get("confidence") or 0.0),
                    float(clean.get("rr_ratio") or 0.0),
                    int(bool(clean.get("vetoed"))),
                    str(clean.get("veto_reason") or ""),
                    int(bool(clean.get("llm_used"))),
                    str(clean.get("provider") or "deterministic_offline"),
                    str(clean.get("summary") or ""),
                    payload_str,
                ),
            )
            self._conn.commit()
        return did

    def record_equity_snapshot(
        self,
        equity_usd: float,
        equity_inr: float = 0.0,
        vault_usd: float = 0.0,
        stage_idx: int = 0,
        note: str = "",
        ts_ms: int | None = None,
    ) -> None:
        ts = ts_ms if ts_ms is not None else int(time.time() * 1000)
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO equity_snapshots (ts_ms, equity_usd, equity_inr, vault_usd, stage_idx, note)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (ts, float(equity_usd), float(equity_inr), float(vault_usd), int(stage_idx), str(note)),
            )
            self._conn.commit()

    def get_trades(self, limit: int = 100) -> list[dict[str, Any]]:
        lim = max(1, min(int(limit), 500))
        with self._lock:
            rows = self._conn.execute(
                "SELECT * FROM trades ORDER BY opened_at_ms DESC LIMIT ?",
                (lim,),
            ).fetchall()
        out: list[dict[str, Any]] = []
        for r in rows:
            d = dict(r)
            try:
                d["metadata"] = json.loads(d.pop("metadata_json", "{}") or "{}")
            except Exception:
                d["metadata"] = {}
            out.append(d)
        return sanitize_json(out)

    def get_council_decisions(self, limit: int = 50) -> list[dict[str, Any]]:
        lim = max(1, min(int(limit), 200))
        with self._lock:
            rows = self._conn.execute(
                "SELECT * FROM council_decisions ORDER BY ts_ms DESC LIMIT ?",
                (lim,),
            ).fetchall()
        out: list[dict[str, Any]] = []
        for r in rows:
            d = dict(r)
            d["vetoed"] = bool(d.get("vetoed"))
            d["llm_used"] = bool(d.get("llm_used"))
            try:
                d["payload"] = json.loads(d.pop("payload_json", "{}") or "{}")
            except Exception:
                d["payload"] = {}
            out.append(d)
        return sanitize_json(out)

    def get_stats(self) -> dict[str, Any]:
        with self._lock:
            row = self._conn.execute(
                """
                SELECT
                    COUNT(*) AS total_closed,
                    SUM(CASE WHEN realized_pnl_usd > 0 THEN 1 ELSE 0 END) AS wins,
                    SUM(CASE WHEN realized_pnl_usd <= 0 THEN 1 ELSE 0 END) AS losses,
                    COALESCE(SUM(realized_pnl_usd), 0.0) AS net_pnl_usd,
                    COALESCE(AVG(r_multiple), 0.0) AS avg_r,
                    COALESCE(SUM(fees_usd), 0.0) AS total_fees_usd
                FROM trades
                WHERE status = 'CLOSED'
                """
            ).fetchone()
            open_cnt = self._conn.execute(
                "SELECT COUNT(*) FROM trades WHERE status = 'OPEN'"
            ).fetchone()[0]
            council_cnt = self._conn.execute(
                "SELECT COUNT(*) FROM council_decisions"
            ).fetchone()[0]

        total = int(row["total_closed"] or 0) if row else 0
        wins = int(row["wins"] or 0) if row else 0
        return sanitize_json(
            {
                "total_closed": total,
                "open_trades": int(open_cnt or 0),
                "wins": wins,
                "losses": int(row["losses"] or 0) if row else 0,
                "win_rate": round((wins / total) * 100.0, 2) if total > 0 else 0.0,
                "net_pnl_usd": round(float(row["net_pnl_usd"] or 0.0), 4) if row else 0.0,
                "avg_r": round(float(row["avg_r"] or 0.0), 3) if row else 0.0,
                "total_fees_usd": round(float(row["total_fees_usd"] or 0.0), 4) if row else 0.0,
                "council_decisions": int(council_cnt or 0),
            }
        )

    def close(self) -> None:
        with self._lock:
            self._conn.close()


ledger = QuantOSLedger()
