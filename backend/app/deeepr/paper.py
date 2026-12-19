"""Paper trading — virtual USDT account on real prices. State persisted to JSON,
loaded fresh on every call (idempotent, thread-safe, atomic writes)."""
import json
import math
import os
import threading
import time
import uuid
from typing import Optional

STATE_PATH = os.path.join(
    os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))),
    "paper_state.json",
)
START_BALANCE = 10000.0
_LOCK = threading.RLock()


def _finite(val: Optional[float]) -> Optional[float]:
    if val is None:
        return None
    try:
        f = float(val)
        return f if math.isfinite(f) else None
    except (TypeError, ValueError):
        return None


def _compute_rr(side: str, entry: float, sl: Optional[float], tp1: Optional[float]) -> Optional[float]:
    sl_f = _finite(sl)
    tp_f = _finite(tp1)
    if sl_f is None or tp_f is None or entry <= 0:
        return None
    if side == "long":
        risk = entry - sl_f
        reward = tp_f - entry
    else:
        risk = sl_f - entry
        reward = entry - tp_f
    if risk <= 0 or reward <= 0:
        return None
    return round(reward / risk, 2)


def _calc_upnl(side: str, entry: float, price: float, qty: float) -> float:
    if side == "long":
        return (price - entry) * qty
    return (entry - price) * qty


def _load() -> dict:
    with _LOCK:
        try:
            if os.path.exists(STATE_PATH):
                with open(STATE_PATH, "r", encoding="utf-8") as f:
                    st = json.load(f)
                if isinstance(st, dict) and "balance" in st:
                    st.setdefault("start_balance", START_BALANCE)
                    st.setdefault("positions", [])
                    st.setdefault("history", [])
                    st.setdefault("equity_history", [])
                    return st
        except Exception:
            pass
        now = int(time.time())
        return {
            "balance": START_BALANCE,
            "start_balance": START_BALANCE,
            "positions": [],
            "history": [],
            "equity_history": [{"t": now, "equity": START_BALANCE}],
            "created": now,
        }


def _save(st: dict) -> None:
    with _LOCK:
        directory = os.path.dirname(os.path.abspath(STATE_PATH))
        os.makedirs(directory, exist_ok=True)
        tmp = f"{STATE_PATH}.{os.getpid()}.{threading.get_ident()}.tmp"
        try:
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(st, f, indent=1)
                f.flush()
                os.fsync(f.fileno())
            os.replace(tmp, STATE_PATH)
        except Exception:
            try:
                if os.path.exists(tmp):
                    os.remove(tmp)
            except OSError:
                pass


def _price(symbol: str) -> Optional[float]:
    try:
        from app.exchange.aggregator import aggregator
        k = aggregator.get_klines(symbol, timeframe="1m", limit=2)
        if k:
            p = _finite(k[-1].get("close"))
            if p and p > 0:
                return p
        t = aggregator.get_ticker(symbol)
        if t and t.get("last"):
            p = _finite(t["last"])
            if p and p > 0:
                return p
    except Exception:
        pass
    return None


def _record_equity(st: dict, equity: float) -> None:
    hist = st.setdefault("equity_history", [])
    hist.append({"t": int(time.time()), "equity": round(equity, 2)})
    if len(hist) > 500:
        st["equity_history"] = hist[-500:]


def _estimate_equity_locked(st: dict) -> float:
    equity = float(st.get("balance", 0.0))
    for p in st.get("positions", []):
        entry = _finite(p.get("entry")) or 0.0
        qty = _finite(p.get("qty")) or 0.0
        cost = _finite(p.get("cost_usd"))
        if cost is None:
            cost = entry * qty
        price = _price(p["symbol"]) or entry
        upnl = _calc_upnl(p.get("side", "long"), entry, price, qty)
        equity += cost + upnl
    return equity


def get_state() -> dict:
    with _LOCK:
        st = _load()
        positions = []
        equity = float(st.get("balance", 0.0))
        start_balance = _finite(st.get("start_balance")) or START_BALANCE
        for p in st.get("positions", []):
            entry = _finite(p.get("entry")) or 0.0
            qty = _finite(p.get("qty")) or 0.0
            cost_usd = _finite(p.get("cost_usd"))
            if cost_usd is None:
                cost_usd = entry * qty
            price = _price(p["symbol"]) or entry
            if entry <= 0 or price <= 0:
                upnl = 0.0
                notional = 0.0
                pnl_pct = 0.0
            else:
                upnl = _calc_upnl(p.get("side", "long"), entry, price, qty)
                notional = price * qty
                pnl_pct = (upnl / cost_usd * 100.0) if cost_usd > 0 else 0.0
            equity += cost_usd + upnl
            tp1 = p.get("tp1") if p.get("tp1") is not None else p.get("tp")
            tp2 = p.get("tp2")
            rr = p.get("rr_ratio")
            if rr is None:
                rr = _compute_rr(p.get("side", "long"), entry, p.get("sl"), tp1)
            positions.append({
                **p,
                "tp": tp1,
                "tp1": tp1,
                "tp2": tp2,
                "rr_ratio": rr,
                "mark": round(price, 8 if price < 10 else 2),
                "upnl": round(upnl, 2),
                "notional": round(notional, 2),
                "pnl_pct": round(pnl_pct, 2),
            })
        total_pnl = equity - start_balance
        total_pnl_pct = ((equity / start_balance) - 1.0) * 100.0 if start_balance > 0 else 0.0
        return {
            "balance": round(float(st.get("balance", 0.0)), 2),
            "equity": round(equity, 2),
            "start_balance": start_balance,
            "positions": positions,
            "history": st.get("history", [])[-40:][::-1],
            "equity_history": st.get("equity_history", [])[-200:],
            "open_count": len(positions),
            "total_pnl": round(total_pnl, 2),
            "total_pnl_pct": round(total_pnl_pct, 2),
        }


def open_position(
    symbol: str,
    side: str,
    usd: float,
    sl: Optional[float] = None,
    tp: Optional[float] = None,
    tp1: Optional[float] = None,
    tp2: Optional[float] = None,
) -> dict:
    with _LOCK:
        st = _load()
        symbol = symbol.upper().strip()
        if "USDT" not in symbol:
            symbol += "USDT"
        side_norm = "long" if str(side).lower().startswith("l") else "short"
        usd_f = _finite(usd)
        if usd_f is None or usd_f <= 0:
            return {"error": "usd must be positive"}
        price = _price(symbol)
        if price is None or price <= 0:
            return {"error": f"No price for {symbol}"}
        balance = float(st.get("balance", 0.0))
        if usd_f > balance:
            return {"error": f"Insufficient balance ({balance:.2f} USDT available)"}
        sl_f = _finite(sl)
        tp1_f = _finite(tp1) if tp1 is not None else _finite(tp)
        tp2_f = _finite(tp2)
        rr_ratio = _compute_rr(side_norm, price, sl_f, tp1_f)
        qty = usd_f / price
        pos = {
            "id": uuid.uuid4().hex[:10],
            "symbol": symbol,
            "side": side_norm,
            "qty": qty,
            "entry": price,
            "sl": sl_f,
            "tp": tp1_f,
            "tp1": tp1_f,
            "tp2": tp2_f,
            "rr_ratio": rr_ratio,
            "opened_at": int(time.time()),
            "cost_usd": round(usd_f, 2),
        }
        st["balance"] = balance - usd_f
        st["positions"].append(pos)
        _record_equity(st, _estimate_equity_locked(st))
        _save(st)
        return {"status": "opened", "position": pos, "balance": round(st["balance"], 2)}


def close_position(position_id: str, reason: str = "manual") -> dict:
    with _LOCK:
        st = _load()
        pos = next((p for p in st.get("positions", []) if p["id"] == position_id), None)
        if not pos:
            return {"error": "Position not found"}
        entry = _finite(pos.get("entry")) or 0.0
        qty = _finite(pos.get("qty")) or 0.0
        cost_usd = _finite(pos.get("cost_usd"))
        if cost_usd is None:
            cost_usd = entry * qty
        price = _price(pos["symbol"]) or entry
        if entry <= 0 or price <= 0:
            upnl = 0.0
            pnl_pct = 0.0
        else:
            upnl = _calc_upnl(pos.get("side", "long"), entry, price, qty)
            pnl_pct = (upnl / cost_usd * 100.0) if cost_usd > 0 else 0.0
        proceeds = cost_usd + upnl
        st["balance"] = float(st.get("balance", 0.0)) + proceeds
        st["positions"] = [p for p in st.get("positions", []) if p["id"] != position_id]
        rec = {
            **pos,
            "closed_at": int(time.time()),
            "exit": price,
            "pnl": round(upnl, 2),
            "pnl_pct": round(pnl_pct, 2),
            "reason": reason,
        }
        st.setdefault("history", []).append(rec)
        st["history"] = st["history"][-100:]
        _record_equity(st, _estimate_equity_locked(st))
        _save(st)
        return {
            "status": "closed",
            "pnl": rec["pnl"],
            "pnl_pct": rec["pnl_pct"],
            "exit": price,
            "balance": round(st["balance"], 2),
        }


def reset() -> dict:
    with _LOCK:
        now = int(time.time())
        st = {
            "balance": START_BALANCE,
            "start_balance": START_BALANCE,
            "positions": [],
            "history": [],
            "equity_history": [{"t": now, "equity": START_BALANCE}],
            "created": now,
        }
        _save(st)
        return {"status": "reset", "balance": START_BALANCE}
