#!/usr/bin/env python3
"""Fetch public deal RSS feeds and write data/deals.json for the Deals app.

Runs in GitHub Actions on a schedule. Standard library only.
Only titles, short summaries, prices, stores and links are kept; every deal
links back to the site that posted it.
"""
import html
import json
import os
import re
import sys
import time
import urllib.request
import xml.etree.ElementTree as ET
from email.utils import parsedate_to_datetime
from datetime import datetime, timezone, timedelta

UA = "DealsApp-feed-reader/1.0 (personal coupon app; github.com/ASAV-collab/calendar)"
OUT = os.path.join(os.path.dirname(__file__), "..", "data", "deals.json")

FEEDS = [
    ("DealNews", "Groceries", "https://www.dealnews.com/c214/Home-Garden/Food-Drink/Groceries/?rss=1"),
    ("DealNews", "Popular", "https://www.dealnews.com/?rss=1&sort=hotness"),
    ("DealNews", "Newest", "https://www.dealnews.com/?rss=1&sort=time"),
    ("DealNews", "Staff picks", "https://www.dealnews.com/f1682/Staff-Pick/?rss=1"),
    ("Hip2Save", "Latest", "https://hip2save.com/feed/"),
]
FEEDS.append(("Hip2Save", "Freebies", "https://hip2save.com/category/freebies/feed/"))

STORES = [
    ("H-E-B", r"\bh-?e-?b\b"), ("Walmart", r"walmart"), ("Target", r"\btarget\b"), ("CVS", r"\bcvs\b"),
    ("Walgreens", r"walgreens"), ("Amazon", r"amazon"), ("Dollar General", r"dollar general"),
    ("Costco", r"costco"), ("Sam's Club", r"sam'?s club"), ("Kroger", r"kroger"), ("Aldi", r"\baldi\b"),
    ("Home Depot", r"home depot"), ("Lowe's", r"lowe'?s"), ("Best Buy", r"best buy"), ("Kohl's", r"kohl'?s"),
    ("Macy's", r"macy'?s"), ("Dollar Tree", r"dollar tree"), ("Family Dollar", r"family dollar"),
    ("Publix", r"publix"), ("Whole Foods", r"whole foods"), ("Trader Joe's", r"trader joe"),
    ("Ulta", r"\bulta\b"), ("Sephora", r"sephora"), ("Old Navy", r"old navy"), ("Starbucks", r"starbucks"),
    ("McDonald's", r"mcdonald"), ("Chick-fil-A", r"chick-fil-a"), ("eBay", r"\bebay\b"),
]


def local(tag):
    return tag.rsplit("}", 1)[-1].lower() if "}" in tag else tag.split(":")[-1].lower()


def text_of(el):
    return "".join(el.itertext()).strip() if el is not None else ""


def clean(s, limit=None):
    s = re.sub(r"<[^>]+>", " ", s or "")
    s = html.unescape(s)
    s = re.sub(r"\s+", " ", s).strip()
    if limit and len(s) > limit:
        s = s[:limit].rsplit(" ", 1)[0] + "…"
    return s


SHIP = re.compile(r"free\s*(standard\s*)?(shipping|delivery|ship|store\s*pickup|pickup|returns|trial|w/|with|for prime)|ships?\s*(for\s*)?free|shipping\s*is\s*free|is\s*free\s*w", re.I)


def classify(title, desc=""):
    """Return list of deal types found in the text."""
    t = (title + " " + desc).lower()
    tt = SHIP.sub(" ", title.lower())
    types = []
    if re.search(r"\bbogo\b|buy\s*(one|1),?\s*get\s*(one|1)|\bb1g1\b|2[- ]for[- ]1\b|buy\s*\w+,?\s*get\s*\w+\s*(free|\d+%)", t):
        types.append("bogo")
    if re.search(r"\b\d+\s+for\s+\$\d", t):
        types.append("multi")
    if re.search(r"\d+\s*%\s*off", t):
        types.append("pct")
    if re.search(r"\$\d+(\.\d+)?\s*off\b", t):
        types.append("dollar")
    if re.search(r"\bfree\b|freebie", tt):
        types.append("free")
    if re.search(r"clip(ped)?\s+(the\s+|a\s+)?coupon|digital coupon|e-?coupon|\bcoupons?\b", t):
        types.append("digital")
    if re.search(r"promo code|coupon code|\bcode\s+[A-Z0-9]{4,}", t, re.I) or re.search(r"\bcode\b", t):
        types.append("code")
    if re.search(r"rebate|cash ?back|ibotta|fetch rewards", t):
        types.append("rebate")
    if "bogo" in types:
        if "free" in types:
            types.remove("free")
        if re.search(r"bogo\s*\d+\s*%|get\s*(one|1|\w+)\s*\d+\s*%\s*off", t):
            types[types.index("bogo")] = "bogohalf"
            if "pct" in types:
                types.remove("pct")
    if not types:
        types.append("sale")
    return types


def find_store(*texts):
    blob = " ".join(texts).lower()
    for name, pat in STORES:
        if re.search(pat, blob):
            return name
    return ""


def find_price(title):
    t = re.sub(r"(w/|with|over|orders? of|off|spend)\s*\$\d[\d,.]*", " ", title, flags=re.I)
    m = re.search(r"(?:only|just|for|from|now|at|to)\s+\$(\d{1,4}(?:,\d{3})*(?:\.\d{2})?)", t, re.I)
    if m:
        try:
            return float(m.group(1).replace(",", ""))
        except ValueError:
            return None
    return None


def fetch(url):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/rss+xml, application/xml, text/xml"})
    with urllib.request.urlopen(req, timeout=25) as r:
        return r.read()


def parse_date(s):
    if not s:
        return None
    try:
        d = parsedate_to_datetime(s)
        if d.tzinfo is None:
            d = d.replace(tzinfo=timezone.utc)
        return d.astimezone(timezone.utc)
    except Exception:
        pass
    try:
        return datetime.fromisoformat(s.replace("Z", "+00:00")).astimezone(timezone.utc)
    except Exception:
        return None


def main():
    now = datetime.now(timezone.utc)
    cutoff = now - timedelta(days=10)
    deals = {}
    sources = []
    seen_urls = set()
    for site, label, url in FEEDS:
        info = {"site": site, "feed": label, "url": url, "ok": False, "count": 0}
        try:
            raw = fetch(url)
            root = ET.fromstring(raw)
            items = [el for el in root.iter() if local(el.tag) in ("item", "entry")]
            info["ok"] = True
            if items:
                info["fields"] = sorted({local(c.tag) for c in items[0]})
            for it in items:
                f = {}
                cats = []
                img = ""
                for c in it:
                    n = local(c.tag)
                    if n == "category":
                        cats.append(text_of(c))
                    elif n in ("thumbnail-image",):
                        img = text_of(c)
                    elif n in ("content", "thumbnail") and c.get("url"):
                        img = img or c.get("url")
                    elif n == "link" and c.get("href"):
                        f.setdefault("link", c.get("href"))
                    else:
                        f.setdefault(n, text_of(c))
                title = clean(f.get("title", ""), 220)
                link = (f.get("link") or "").strip()
                if not title or not link.startswith("https://"):
                    continue
                key = re.sub(r"[?#].*$", "", link)
                if key in seen_urls:
                    continue
                d = parse_date(f.get("pubdate") or f.get("published") or f.get("updated") or f.get("date"))
                if d and d < cutoff:
                    continue
                desc = clean(f.get("description") or f.get("summary") or "", 260)
                merchant = clean(f.get("retailer") or f.get("merchant") or f.get("store") or f.get("vendor") or "")
                store = find_store(merchant) or find_store(title) or find_store(" ".join(cats)) or merchant
                price = None
                for k in ("price", "saleprice", "dealprice"):
                    if f.get(k):
                        try:
                            price = float(re.sub(r"[^\d.]", "", f[k]) or "x")
                        except ValueError:
                            price = None
                        if price is not None:
                            break
                if price is None:
                    price = find_price(title)
                if d and d < now - timedelta(hours=20) and re.search(r"today only|ends (tonight|today)|one day only|today,? \w+ \d+(st|nd|rd|th)? only", title + " " + desc, re.I):
                    continue
                exp = parse_date(f.get("expires") or f.get("expiration") or "")
                if exp and exp < now:
                    continue
                seen_urls.add(key)
                if img and not img.startswith("https://"):
                    img = ""
                deals[key] = {
                    "id": str(abs(hash(key)) % (10 ** 12)),
                    "title": title,
                    "link": link,
                    "desc": desc,
                    "store": store,
                    "price": price,
                    "types": classify(title, desc),
                    "img": img,
                    "date": d.isoformat() if d else None,
                    "expires": exp.isoformat() if exp else None,
                    "source": site,
                    "cats": [clean(c) for c in cats][:6],
                }
                info["count"] += 1
        except Exception as e:  # keep going on any feed error
            info["error"] = str(e)[:160]
        sources.append(info)
        time.sleep(1.5)
    out = sorted(deals.values(), key=lambda x: x["date"] or "", reverse=True)[:400]
    # stable ids from link text
    import hashlib
    for d in out:
        d["id"] = hashlib.sha1(d["link"].encode()).hexdigest()[:12]
    data = {"updated": now.isoformat(), "count": len(out), "sources": sources, "deals": out}
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w") as fh:
        json.dump(data, fh, ensure_ascii=False, separators=(",", ":"))
    print("wrote", len(out), "deals")
    for s in sources:
        print(s["site"], s["feed"], s["ok"], s["count"], s.get("error", ""), s["url"])
    if not out:
        sys.exit(1)


if __name__ == "__main__":
    main()
