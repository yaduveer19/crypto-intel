# Hyperliquid WebSocket Bridge — standalone, no SDK needed.
# Subscribes to Hyperliquid public streams (mids, l2Book, trades, activeAssetCtx)
# and rebroadcasts normalized JSON to any client connected to ws://localhost:8765
#
# Usage:  python hl_bridge.py  (optionally pass port:  python hl_bridge.py 9000)

import asyncio
from collections import deque
import json
import logging
import os
import sys

logging.basicConfig(level=logging.INFO, format="%(asctime)s [bridge] %(message)s")
logger = logging.getLogger("hl_bridge")

try:
    import websockets
except ImportError:
    logger.error("websockets not installed. Run: pip install websockets")
    sys.exit(1)

HL_WS = os.environ.get("HL_WS_URL", "wss://api.hyperliquid.xyz/ws")
DEFAULT_COINS = ["BTC", "ETH", "SOL"]
BRIDGE_PORT = int(os.environ.get("HL_BRIDGE_PORT", "8765"))
MAX_TRADES_PER_COIN = 500

clients = set()
last_state = {"mids": {}, "l2": {}, "trades": {}, "ctx": {}}


def normalize(channel: str, data) -> dict:
    if channel in ("mids", "allMids"):
        return {"type": "hl_mids", "data": data}
    if channel == "l2Book":
        book = data if isinstance(data, dict) else {}
        levels = book.get("levels", [[], []])
        # Hyperliquid l2Book: levels[0] = bids, levels[1] = asks. Guard defensively.
        raw_0 = levels[0] if len(levels) > 0 and isinstance(levels[0], list) else []
        raw_1 = levels[1] if len(levels) > 1 and isinstance(levels[1], list) else []
        side_0 = [[float(x["px"]), float(x["sz"])] for x in raw_0]
        side_1 = [[float(x["px"]), float(x["sz"])] for x in raw_1]
        if side_0 and side_1 and side_0[0][0] > side_1[0][0]:
            bids, asks = side_1, side_0
        else:
            bids, asks = side_0, side_1
        return {
            "type": "hl_orderbook",
            "data": {
                "coin": book.get("coin", ""),
                "time": book.get("time", 0),
                "bids": bids,
                "asks": asks,
            },
        }
    if channel == "trades":
        trades = data if isinstance(data, list) else []
        return {
            "type": "hl_trades",
            "data": [
                {
                    "coin": t.get("coin", ""),
                    "price": float(t["px"]),
                    "size": float(t["sz"]),
                    "side": "BUY" if t.get("side") == "B" else "SELL",
                    "time": t.get("time", 0),
                    "hash": t.get("hash", ""),
                }
                for t in trades
                if "px" in t and "sz" in t
            ],
        }
    if channel == "activeAssetCtx":
        return {"type": "hl_asset_ctx", "data": data}
    return {"type": channel, "data": data}


async def fanout(message: dict):
    global clients
    if not clients:
        return
    payload = json.dumps(message, default=str)
    dead = set()
    for c in list(clients):
        try:
            await c.send(payload)
        except Exception:
            dead.add(c)
    clients -= dead


async def hl_listener():
    coins = os.environ.get("HL_COINS", ",".join(DEFAULT_COINS)).split(",")
    coins = [c.strip().upper() for c in coins if c.strip()]
    subscriptions = [{"type": "allMids"}]
    for coin in coins:
        subscriptions.append({"type": "l2Book", "coin": coin})
        subscriptions.append({"type": "trades", "coin": coin})
        subscriptions.append({"type": "activeAssetCtx", "coin": coin})

    while True:
        try:
            logger.info(f"Connecting to {HL_WS} — {len(subscriptions)} subs")
            async with websockets.connect(HL_WS, ping_interval=20, ping_timeout=20) as ws:
                for sub in subscriptions:
                    await ws.send(json.dumps({"method": "subscribe", "subscription": sub}))
                logger.info("Subscribed. Streaming...")
                async for raw in ws:
                    try:
                        msg = json.loads(raw)
                    except Exception:
                        continue
                    channel = msg.get("channel")
                    data = msg.get("data")
                    if channel == "subscriptionResponse":
                        logger.info(f"Sub ok: {(data or {}).get('subscription')}")
                        continue
                    if not channel or data is None:
                        continue
                    norm = normalize(channel, data)
                    if channel in ("mids", "allMids") and isinstance(data, dict):
                        last_state["mids"].update(data.get("mids") or {})
                        norm["data"] = {"mids": dict(last_state["mids"])}
                    elif channel == "l2Book" and isinstance(data, dict):
                        coin = data.get("coin", "")
                        if coin:
                            last_state["l2"][coin] = norm
                    elif channel == "trades":
                        norm_trades = norm.get("data") or []
                        if norm_trades:
                            coin = norm_trades[0].get("coin", "")
                            if coin:
                                buf = last_state["trades"].setdefault(coin, deque(maxlen=MAX_TRADES_PER_COIN))
                                buf.extend(norm_trades)
                        else:
                            continue
                    elif channel == "activeAssetCtx" and isinstance(data, dict):
                        coin = data.get("coin", "")
                        if coin:
                            last_state["ctx"][coin] = norm
                    await fanout(norm)
        except asyncio.CancelledError:
            raise
        except Exception as e:
            logger.warning(f"HL connection lost: {e} — retry in 5s")
            await asyncio.sleep(5)


async def bridge_server(port: int):
    async def handler(ws):
        logger.info("Client connected to bridge")
        clients.add(ws)
        try:
            if last_state["mids"]:
                await ws.send(json.dumps({"type": "hl_mids", "data": {"mids": last_state["mids"]}}, default=str))
            for entry in list(last_state["l2"].values())[-5:]:
                await ws.send(json.dumps(entry, default=str))
            for entry in list(last_state["ctx"].values())[-5:]:
                await ws.send(json.dumps(entry, default=str))
            async for _ in ws:
                pass
        except Exception:
            pass
        finally:
            clients.discard(ws)

    async with websockets.serve(handler, "localhost", port):
        logger.info(f"Bridge server running on ws://localhost:{port}")
        await asyncio.Future()


async def main():
    await asyncio.gather(hl_listener(), bridge_server(BRIDGE_PORT))


if __name__ == "__main__":
    if len(sys.argv) > 1:
        BRIDGE_PORT = int(sys.argv[1])
    print(f"Hyperliquid bridge -> ws://localhost:{BRIDGE_PORT}")
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        print("\nBridge stopped.")
