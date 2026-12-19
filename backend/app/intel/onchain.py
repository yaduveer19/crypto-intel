"""On-chain intelligence — REAL free sources.

Sources:
- blockchain.info/stats     -> BTC network stats, fees, tx count, hash rate
- coingecko /global         -> market cap, dominance
- stablecoins.llama.fi      -> stablecoin supply (dry-powder proxy)
- binance /api/v3/trades    -> whale tape (>= $30k prints)

Reports honest `live` boolean (True ONLY when at least one upstream returned real data)
and converts blockchain.info `hash_rate` (GH/s) accurately to TH/s (/ 1e3).
"""
import math
from concurrent.futures import ThreadPoolExecutor, as_completed
from typing import Tuple

from app.intel.fetcher import cached, get_json

WHALE_MIN_USD = 30000


def _finite(val, default: float = 0.0) -> float:
    try:
        f = float(val)
        return f if math.isfinite(f) else default
    except Exception:
        return default


def _btc_network() -> Tuple[dict, bool]:
    d = get_json("https://api.blockchain.info/stats", timeout=3.5)
    ok = isinstance(d, dict) and bool(d)
    d = d if isinstance(d, dict) else {}
    # blockchain.info/stats returns `hash_rate` in GH/s (gigahashes per second).
    # 1 TH/s = 1,000 GH/s -> divide by 1e3 for hash_rate_ths (and 1e9 for EH/s).
    hash_ghs = _finite(d.get("hash_rate"))
    return ({
        "hash_rate_ths": round(hash_ghs / 1e3, 2),
        "hash_rate_ehs": round(hash_ghs / 1e9, 2),
        "tx_24h": int(_finite(d.get("n_tx"))),
        "mempool_tx": int(_finite(d.get("mempool_size"))),
        "avg_block_time_min": round(_finite(d.get("minutes_between_blocks")), 2),
        "btc_sent_24h": round(_finite(d.get("total_btc_sent")) / 1e8, 2),
        "difficulty": _finite(d.get("difficulty")),
        "market_price_usd": _finite(d.get("market_price_usd")),
        "trade_volume_btc": round(_finite(d.get("trade_volume_btc")), 0),
        "live": ok,
    }, ok)


def _global_market() -> Tuple[dict, bool]:
    d = get_json("https://api.coingecko.com/api/v3/global", timeout=3.5)
    data = d.get("data", {}) if isinstance(d, dict) else {}
    ok = isinstance(data, dict) and bool(data)
    return ({
        "total_mcap_usd": _finite((data.get("total_market_cap", {}) or {}).get("usd")),
        "total_vol_usd": _finite((data.get("total_volume", {}) or {}).get("usd")),
        "btc_dominance": round(_finite((data.get("market_cap_percentage", {}) or {}).get("btc")), 2),
        "eth_dominance": round(_finite((data.get("market_cap_percentage", {}) or {}).get("eth")), 2),
        "mcap_change_24h": round(_finite(data.get("market_cap_change_percentage_24h_usd")), 2),
        "active_cryptos": int(_finite(data.get("active_cryptocurrencies"))),
        "live": ok,
    }, ok)


def _stablecoin_supply() -> Tuple[dict, bool]:
    d = get_json("https://stablecoins.llama.fi/stablecoins", params={"includePrices": "false"}, timeout=3.5)
    total = 0.0
    top = []
    ok = isinstance(d, dict) and isinstance(d.get("peggedAssets"), list) and len(d.get("peggedAssets") or []) > 0
    try:
        for s in (d or {}).get("peggedAssets", [])[:200]:
            circ = (s.get("circulating") or {})
            v = _finite(circ.get("peggedUSD"))
            total += v
            top.append({"name": s.get("name"), "supply": v})
    except Exception:
        ok = False
    top.sort(key=lambda x: x["supply"], reverse=True)
    return ({"total_usd": round(total, 0), "top": top[:5], "live": ok}, ok)


def _exchange_netflow_proxy() -> Tuple[dict, bool]:
    """Free proxy for exchange flow: Binance spot whale tape signed notional."""
    d = get_json("https://api.binance.com/api/v3/trades", params={"symbol": "BTCUSDT", "limit": 500}, timeout=3.5)
    ok = isinstance(d, list) and len(d) > 0
    buy = sell = 0.0
    whales = []
    if isinstance(d, list):
        for t in d:
            try:
                px = _finite(t["price"])
                qty = _finite(t["qty"])
                notional = px * qty
            except Exception:
                continue
            if notional < WHALE_MIN_USD:
                continue
            is_buyer_maker = bool(t.get("isBuyerMaker"))
            # isBuyerMaker=True -> taker was a SELLER (market sell)
            if is_buyer_maker:
                sell += notional
            else:
                buy += notional
            whales.append({
                "price": px,
                "qty": qty,
                "notional_usd": round(notional, 0),
                "side": "SELL" if is_buyer_maker else "BUY",
            })
    whales.sort(key=lambda w: w["notional_usd"], reverse=True)
    net = buy - sell
    return ({
        "whale_buy_usd": round(buy, 0),
        "whale_sell_usd": round(sell, 0),
        "net_flow_usd": round(net, 0),
        "whale_count": len(whales),
        "top_whales": whales[:10],
        "flow_bias": "ACCUMULATION" if net > 0 else "DISTRIBUTION" if net < 0 else "NEUTRAL",
        "live": ok,
    }, ok)


def get_onchain() -> dict:
    def build():
        net, net_ok = {"live": False}, False
        glob, glob_ok = {"live": False}, False
        stables, stables_ok = {"total_usd": 0.0, "top": [], "live": False}, False
        flow, flow_ok = {"flow_bias": "NEUTRAL", "live": False}, False

        ex = ThreadPoolExecutor(max_workers=4)
        try:
            futs = {
                ex.submit(_btc_network): "net",
                ex.submit(_global_market): "glob",
                ex.submit(_stablecoin_supply): "stables",
                ex.submit(_exchange_netflow_proxy): "flow",
            }
            try:
                for fut in as_completed(futs, timeout=4.2):
                    key = futs[fut]
                    try:
                        data, ok = fut.result()
                    except Exception:
                        continue
                    if key == "net":
                        net, net_ok = data, ok
                    elif key == "glob":
                        glob, glob_ok = data, ok
                    elif key == "stables":
                        stables, stables_ok = data, ok
                    elif key == "flow":
                        flow, flow_ok = data, ok
            except TimeoutError:
                pass
        finally:
            ex.shutdown(wait=False, cancel_futures=True)

        live_sources = []
        if net_ok:
            live_sources.append("blockchain.info")
        if glob_ok:
            live_sources.append("coingecko")
        if stables_ok:
            live_sources.append("defillama")
        if flow_ok:
            live_sources.append("binance")

        score = 50
        if flow_ok:
            score += 12 if flow["flow_bias"] == "ACCUMULATION" else -12 if flow["flow_bias"] == "DISTRIBUTION" else 0
        if glob_ok:
            score += 8 if glob.get("mcap_change_24h", 0) > 0 else -8 if glob.get("mcap_change_24h", 0) < 0 else 0
            score += 6 if glob.get("btc_dominance", 0) > 50 else -4
        return {
            "network": net,
            "global": glob,
            "stablecoins": stables,
            "exchange_flow": flow,
            "onchain_score": max(1, min(99, round(score))),
            "regime": "ACCUMULATION" if score >= 58 else "DISTRIBUTION" if score <= 42 else "NEUTRAL",
            "live": len(live_sources) > 0,
            "live_sources": live_sources,
            "live_count": len(live_sources),
            "sources": ["blockchain.info", "coingecko", "defillama", "binance"],
        }

    return cached("onchain", 90, build, default={"live": False, "live_sources": [], "live_count": 0})


def get_whales_local(trades: list) -> dict:
    """Reuse already-fetched local trades for the whale tape (no extra HTTP)."""
    buy = sell = 0.0
    whales = []
    for t in trades or []:
        try:
            px = _finite(t.get("price"))
            qty = _finite(t.get("qty") or t.get("amount"))
            notional = px * qty
        except Exception:
            continue
        if notional < WHALE_MIN_USD:
            continue
        side = "BUY" if str(t.get("side", "")).lower() == "buy" else "SELL"
        if side == "BUY":
            buy += notional
        else:
            sell += notional
        whales.append({
            "price": px,
            "qty": qty,
            "notional_usd": round(notional, 0),
            "side": side,
        })
    whales.sort(key=lambda w: w["notional_usd"], reverse=True)
    net = buy - sell
    return {
        "whale_buy_usd": round(buy, 0),
        "whale_sell_usd": round(sell, 0),
        "net_flow_usd": round(net, 0),
        "whale_count": len(whales),
        "top_whales": whales[:10],
        "flow_bias": "ACCUMULATION" if net > 0 else "DISTRIBUTION" if net < 0 else "NEUTRAL",
    }
