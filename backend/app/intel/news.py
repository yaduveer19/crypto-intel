"""News & events engine — REAL feeds parsed safely with ElementTree + geo-tagging.

Sources:
- Cointelegraph RSS          -> crypto headlines
- CoinDesk RSS               -> crypto headlines
- ForexFactory calendar JSON -> macro events (CPI/FOMC/NFP)
- alternative.me/fng         -> Fear & Greed index (honest live flag on fallback)

Each headline is enriched with geo-tagging (`lat`, `lng`, `region`, `severity`,
`sentiment_score`) for live Overview Globe pins.
"""
import html as _html
import re
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from typing import Dict, List

from app.intel.fetcher import cached, get_json, get_text

RSS_FEEDS = [
    ("Cointelegraph", "https://cointelegraph.com/rss"),
    ("CoinDesk", "https://www.coindesk.com/arc/outboundfeeds/rss/"),
]
HIGH_IMPACT = ("CPI", "FOMC", "NFP", "Non-Farm", "Interest Rate", "GDP", "PCE", "Unemployment", "Fed")

# Keyword -> (region, lat, lng) for live globe pin placement
GEO_RULES = [
    (("sec", "fomc", "fed ", "federal reserve", "powell", "cftc", "treasury", "wall street", "nasdaq", "nyse", "washington", "u.s.", "us ", "usa", "united states", "blackrock", "coinbase", "kraken", "microstrategy"), "North America", 40.71, -74.01),
    (("ecb", "europe", "eu ", "mica", "frankfurt", "berlin", "paris", "zurich", "switzerland", "germany", "france", "netherlands", "esma"), "Europe", 50.11, 8.68),
    (("uk ", "britain", "london", "fca", "bank of england", "british"), "United Kingdom", 51.51, -0.13),
    (("china", "beijing", "pboc", "hong kong", "shanghai", "shenzhen", "sfc"), "East Asia", 22.32, 114.17),
    (("japan", "tokyo", "boj", "yen", "fsa", "metaplanet"), "Japan", 35.68, 139.65),
    (("korea", "seoul", "upbit", "bithumb", "won"), "South Korea", 37.57, 126.98),
    (("singapore", "mas ", "binance", "sea "), "Southeast Asia", 1.35, 103.82),
    (("india", "mumbai", "delhi", "rbi", "sebi", "rupee"), "South Asia", 19.08, 72.88),
    (("dubai", "uae", "abu dhabi", "vara", "middle east", "saudi", "qatar"), "Middle East", 25.20, 55.27),
    (("brazil", "argentina", "latam", "mexico", "el salvador", "latin america"), "Latin America", -23.55, -46.63),
    (("australia", "sydney", "asic"), "Oceania", -33.87, 151.21),
    (("russia", "moscow", "ukraine", "belarus"), "Eastern Europe", 55.76, 37.62),
    (("nigeria", "africa", "lagos", "kenya", "south africa"), "Africa", 6.52, 3.38),
]

HIGH_SEV_WORDS = ("hack", "exploit", "crash", "fomc", "cpi", "fed ", "sec ", "etf", "ban", "bankrupt", "liquidat", "breach", "record high", "all-time high", "ath", "approval", "approved", "lawsuit", "rate cut", "rate hike", "tariff")
MED_SEV_WORDS = ("rally", "surge", "plunge", "drop", "inflow", "outflow", "whale", "upgrade", "partnership", "regulation", "bill", "stablecoin", "defi", "halving", "cpi", "gdp", "nfp")

BULL_WORDS = ("rally", "rallies", "surge", "surges", "soar", "gains", "approval", "approved", "inflow", "inflows", "adoption", "record high", "all-time high", "breakout", "bull", "bullish", "pump", "partnership", "upgrade", "buyback", "milestone", "recovery", "accumulate", "etf inflow", "rate cut")
BEAR_WORDS = ("hack", "exploit", "ban", "banned", "lawsuit", "crash", "plunge", "drop", "falls", "outflow", "outflows", "liquidat", "bankrupt", "fraud", "selloff", "bear", "bearish", "fine", "halt", "pause", "breach", "stolen", "fear", "slump", "warning", "rate hike")


def _strip(s: str) -> str:
    s = re.sub(r"<[^>]+>", "", s or "")
    return _html.unescape(s).strip()


def _tag_headline(title: str, summary: str = "") -> Dict:
    """Deterministic geo-tagging, severity classification, and sentiment scoring."""
    text = f" {title} {summary} ".lower()

    region, lat, lng = "Global", 20.0, 0.0
    for keywords, r_name, r_lat, r_lng in GEO_RULES:
        if any(kw in text for kw in keywords):
            region, lat, lng = r_name, r_lat, r_lng
            break

    if any(w in text for w in HIGH_SEV_WORDS):
        severity = "high"
    elif any(w in text for w in MED_SEV_WORDS):
        severity = "med"
    else:
        severity = "low"

    bull_hits = sum(1 for w in BULL_WORDS if w in text)
    bear_hits = sum(1 for w in BEAR_WORDS if w in text)
    total = bull_hits + bear_hits
    if total == 0:
        sentiment_score = 0.0
    else:
        raw = (bull_hits - bear_hits) / max(total, 2)
        sentiment_score = round(max(-1.0, min(1.0, raw)), 2)

    return {
        "region": region,
        "lat": lat,
        "lng": lng,
        "severity": severity,
        "sentiment_score": sentiment_score,
    }


def _find_child_text(elem: ET.Element, tag_name: str) -> str:
    """Find child element text ignoring XML namespaces."""
    for child in elem:
        local = child.tag.split("}", 1)[-1].lower()
        if local == tag_name.lower():
            return (child.text or "").strip()
    return ""


def _parse_rss_xml(xml_text: str, source: str, limit: int = 12) -> List[dict]:
    """Parse RSS 2.0 or Atom XML safely using xml.etree.ElementTree."""
    if not xml_text:
        return []
    out: List[dict] = []
    try:
        root = ET.fromstring(xml_text.strip())
    except ET.ParseError:
        return []

    items = [el for el in root.iter() if el.tag.split("}", 1)[-1].lower() in ("item", "entry")]
    for it in items[:limit]:
        title_t = _strip(_find_child_text(it, "title"))
        if not title_t:
            continue
        link_t = _find_child_text(it, "link")
        if not link_t:
            for child in it:
                if child.tag.split("}", 1)[-1].lower() == "link":
                    href = (child.attrib.get("href") or "").strip()
                    if href:
                        link_t = href
                        break
        pub_t = _find_child_text(it, "pubDate") or _find_child_text(it, "updated") or _find_child_text(it, "published")
        desc_t = _strip(_find_child_text(it, "description") or _find_child_text(it, "summary"))
        meta = _tag_headline(title_t, desc_t)
        out.append({
            "source": source,
            "title": title_t[:180],
            "link": link_t,
            "summary": desc_t[:220],
            "time": pub_t,
            **meta,
        })
    return out


def _rss(url: str, source: str, limit: int = 12) -> List[dict]:
    xml_text = get_text(url, timeout=3.5)
    if not xml_text:
        return []
    return _parse_rss_xml(xml_text, source, limit=limit)


def _calendar() -> List[dict]:
    data = get_json("https://nfs.faireconomy.media/ff_calendar_thisweek.json", timeout=3.5)
    out = []
    if isinstance(data, list):
        for e in data[:120]:
            title = e.get("title") or ""
            impact = (e.get("impact") or "").lower()
            if impact not in ("high", "medium"):
                continue
            out.append({
                "title": title,
                "country": e.get("country") or "",
                "date": e.get("date") or "",
                "impact": impact,
                "forecast": e.get("forecast") or "",
                "previous": e.get("previous") or "",
                "high_impact": any(k.lower() in title.lower() for k in HIGH_IMPACT),
            })
    out.sort(key=lambda x: (not x["high_impact"], x["date"]))
    return out[:14]


def _fng() -> dict:
    d = get_json("https://api.alternative.me/fng/", timeout=3.5)
    try:
        row = d["data"][0]
        return {
            "value": int(row["value"]),
            "label": row["value_classification"],
            "timestamp": row.get("timestamp"),
            "live": True,
        }
    except Exception:
        return {
            "value": 50,
            "label": "Neutral",
            "timestamp": None,
            "live": False,
        }


def get_news() -> dict:
    def build():
        headlines = []
        cal = []
        fng = {"value": 50, "label": "Neutral", "timestamp": None, "live": False}

        ex = ThreadPoolExecutor(max_workers=4)
        try:
            futs = {ex.submit(_rss, url, src, 10): ("rss", src) for src, url in RSS_FEEDS}
            futs[ex.submit(_calendar)] = ("cal", None)
            futs[ex.submit(_fng)] = ("fng", None)
            try:
                for fut in as_completed(futs, timeout=4.2):
                    kind, _ = futs[fut]
                    try:
                        res = fut.result()
                    except Exception:
                        continue
                    if kind == "rss" and isinstance(res, list):
                        headlines.extend(res)
                    elif kind == "cal" and isinstance(res, list):
                        cal = res
                    elif kind == "fng" and isinstance(res, dict):
                        fng = res
            except TimeoutError:
                pass
        finally:
            ex.shutdown(wait=False, cancel_futures=True)

        # De-dup by normalized title prefix
        seen, uniq = set(), []
        for h in headlines:
            k = h["title"][:60].lower()
            if k in seen:
                continue
            seen.add(k)
            uniq.append(h)
        return {
            "headlines": uniq[:18],
            "calendar": cal,
            "fear_greed": fng,
            "live": len(uniq) > 0,
            "headline_count": len(uniq),
            "high_impact_count": sum(1 for e in cal if e["high_impact"]),
            "sources": [s for s, _ in RSS_FEEDS] + ["ForexFactory", "alternative.me"],
            "updated": datetime.now(timezone.utc).isoformat(),
        }

    return cached(
        "news",
        180,
        build,
        default={
            "headlines": [],
            "calendar": [],
            "fear_greed": {"value": 50, "label": "Neutral", "timestamp": None, "live": False},
            "live": False,
        },
    )
