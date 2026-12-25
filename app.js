(function () {
  "use strict";
  var APP_V = 2;
  var KEY = "deals_app_v1";
  var HOME = { lat: 30.4394, lon: -97.62, zip: "78660", name: "Pflugerville" };

  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function safeUrl(u) { return /^https:\/\/[^\s"'<>]+$/i.test(String(u || "")) ? String(u) : ""; }
  function money(n) { return (n == null || isNaN(n)) ? "" : "$" + Number(n).toFixed(2); }
  function num(v) { var n = parseFloat(String(v == null ? "" : v).replace(/[^\d.]/g, "")); return isNaN(n) ? null : n; }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  var toastT;
  function toast(msg) { var t = $("toast"); t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(function () { t.hidden = true; }, 2200); }
  function ago(iso) {
    if (!iso) return "";
    var d = new Date(iso), s = (Date.now() - d.getTime()) / 1000;
    if (isNaN(s)) return "";
    if (s < 3600) return Math.max(1, Math.round(s / 60)) + " min ago";
    if (s < 86400) return Math.round(s / 3600) + " h ago";
    if (s < 86400 * 45) return Math.round(s / 86400) + " d ago";
    return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  }
  function words(q) { return String(q || "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter(function (w) { return w.length > 1; }); }
  function matches(text, ws) { var t = String(text || "").toLowerCase(); return ws.every(function (w) { return t.indexOf(w) >= 0 || (w.length > 3 && w.endsWith("s") && t.indexOf(w.slice(0, -1)) >= 0); }); }

  // ---------- storage (only on this device) ----------
  var state = { saved: [], myPrices: [], recent: [] };
  try { var raw = JSON.parse(localStorage.getItem(KEY) || "{}"); if (raw && typeof raw === "object") { ["saved", "myPrices", "recent"].forEach(function (k) { if (Array.isArray(raw[k])) state[k] = raw[k]; }); } } catch (e) {}
  function save() { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { toast("Couldn't save on this phone"); } }

  // ---------- coupon kinds ----------
  var KINDS = {
    bogo: { label: "Buy 1 get 1 free", short: "BOGO" },
    buyget: { label: "Buy X get Y free", short: "Buy X get Y" },
    bogohalf: { label: "Buy 1 get 1 % off", short: "BOGO % off" },
    multi: { label: "X for $Y (like 2 for $5)", short: "X for $Y" },
    pct: { label: "% off", short: "% off" },
    dollar: { label: "$ off", short: "$ off" },
    free: { label: "Free item", short: "Free" },
    sale: { label: "Sale price", short: "Sale" },
    rebate: { label: "Cash back / rebate", short: "Cash back" }
  };
  var REDEEM = {
    store: { label: "Just buy it (no clipping)", how: "Nothing to clip. Buy it and the price comes off at the register or online." },
    digital: { label: "Digital coupon (clip in app)", how: "Clip it first in the store's app or website while signed in. It comes off when you check out with your account or phone number." },
    code: { label: "Promo code (online)", how: "Type the code at online checkout." },
    printable: { label: "Paper / printable coupon", how: "Bring the paper or printed coupon and hand it over at the register." },
    app: { label: "Show in app at checkout", how: "Open the store's app and show or scan the coupon at checkout." }
  };
  function n2(v, d) { var x = num(v); return x == null ? d : x; }
  function howText(c) {
    var v = n2(c.value, 0), B = n2(c.buy, 1), G = n2(c.get, 1), N = n2(c.buy, 2), Y = n2(c.value, 0), s = "";
    switch (c.kind) {
      case "bogo": s = "<b>Buy 1, get 1 free.</b> Put 2 in your cart; the second one (the cheaper one if prices differ) rings up free, so each costs half. Most stores need you to buy both."; break;
      case "buyget": s = "<b>Buy " + B + ", get " + G + " free.</b> Put " + (B + G) + " in your cart and you only pay for " + B + "."; break;
      case "bogohalf": v = v || 50; s = "<b>Buy 1, get 1 " + v + "% off.</b> The second item is " + v + "% off, so you save " + (v / 2) + "% across the two."; break;
      case "multi": s = "<b>" + N + " for " + money(Y) + ".</b> That works out to " + money(Y / (N || 1)) + " each. Many stores give that price even if you buy fewer, unless the tag says \u201cmust buy " + N + "\u201d."; break;
      case "pct": s = "<b>" + (v || "?") + "% off.</b> You pay " + (100 - v) + "% of the price. Check which sizes or brands it covers."; break;
      case "dollar": s = "<b>" + money(v) + " off" + (c.buy && n2(c.buy, 1) > 1 ? " when you buy " + c.buy : "") + ".</b> Comes off at checkout. Most coupons are one per item, per checkout."; break;
      case "free": s = "<b>Free item.</b> Usually needs a coupon clipped first or a qualifying purchase."; break;
      case "rebate": s = "<b>Cash back.</b> You pay the price, then get " + (v ? money(v) : "money") + " back in the app (like Ibotta or Fetch) after you scan your receipt."; break;
      default: s = "<b>Sale price.</b> No coupon needed. You can often add a coupon on top.";
    }
    var r = REDEEM[c.redeem] || REDEEM.store;
    return s + "<br>" + esc(r.how);
  }
  // total you pay for qty items at regular price p
  function calc(c, p, q) {
    q = Math.max(1, Math.floor(q || 1));
    var v = n2(c.value, 0), total;
    switch (c.kind) {
      case "bogo": case "buyget":
        var B = c.kind === "bogo" ? 1 : n2(c.buy, 1), G = c.kind === "bogo" ? 1 : n2(c.get, 1), g = B + G;
        var groups = Math.floor(q / g), rem = q % g; total = (groups * B + Math.min(rem, B)) * p; break;
      case "bogohalf": v = v || 50; total = Math.floor(q / 2) * p * (2 - v / 100) + (q % 2) * p; break;
      case "multi": var N = n2(c.buy, 2); total = q * (v / (N || 1)); break;
      case "pct": total = q * p * (1 - v / 100); break;
      case "dollar": total = q >= n2(c.buy, 1) ? Math.max(0, q * p - v) : q * p; break;
      case "free": total = Math.max(0, q - 1) * p; break;
      case "rebate": total = Math.max(0, q * p - v); break;
      default: total = q * p;
    }
    return total;
  }

  // ---------- tabs ----------
  var TITLES = { coupons: "Coupons", saved: "Saved coupons", finder: "Item finder" };
  var tab = "coupons";
  function showTab(t) {
    tab = t;
    ["coupons", "saved", "finder"].forEach(function (k) { $("view-" + k).hidden = k !== t; });
    Array.prototype.forEach.call(document.querySelectorAll(".tabbtn"), function (b) { b.classList.toggle("on", b.getAttribute("data-tab") === t); });
    $("title").textContent = TITLES[t];
    $("topSub").textContent = t === "finder" ? "Near " + HOME.name + " " + HOME.zip : "";
    if (t === "saved") renderSaved();
    if (t === "finder") renderRecent();
    try { sessionStorage.setItem("deals_tab", t); } catch (e) {}
    window.scrollTo(0, 0);
  }
  Array.prototype.forEach.call(document.querySelectorAll(".tabbtn"), function (b) { b.addEventListener("click", function () { showTab(b.getAttribute("data-tab")); }); });

  // ---------- deals feed ----------
  var feed = { deals: [], updated: null, sources: [] }, feedLoaded = false;
  var typeFilter = "all", storeFilter = "all";
  var TYPE_CHIPS = [["all", "All"], ["bogo", "BOGO / 2 for 1"], ["multi", "X for $Y"], ["pct", "% off"], ["dollar", "$ off"], ["digital", "Digital coupons"], ["code", "Promo codes"], ["free", "Freebies"], ["rebate", "Cash back"]];
  var KIND_ORDER = ["bogohalf", "bogo", "multi", "pct", "dollar", "free", "rebate"];
  function dealKind(d) {
    var t = d.types || [];
    for (var i = 0; i < KIND_ORDER.length; i++) if (t.indexOf(KIND_ORDER[i]) >= 0) return KIND_ORDER[i];
    return "sale";
  }
  function dealRedeem(d) { var t = d.types || []; return t.indexOf("code") >= 0 ? "code" : t.indexOf("digital") >= 0 ? "digital" : "store"; }
  function dealValues(d) {
    var t = d.title + " " + (d.desc || ""), o = {};
    var m = t.match(/(\d+)\s+for\s+\$(\d+(?:\.\d+)?)/i); if (m) { o.buy = m[1]; o.value = m[2]; }
    var k = dealKind(d);
    if (k === "pct" || k === "bogohalf") { m = t.match(/(\d+)\s*%\s*off/i); if (m) o.value = m[1]; }
    if (k === "dollar") { m = t.match(/\$(\d+(?:\.\d+)?)\s*off/i); if (m) o.value = m[1]; }
    if (k === "rebate") { m = t.match(/\$(\d+(?:\.\d+)?)\s*(?:back|cash ?back|ibotta)/i); if (m) o.value = m[1]; }
    return o;
  }
  function couponFromDeal(d) {
    var v = dealValues(d);
    return { id: "f" + d.id, from: "deal", title: d.title, store: d.store || "", kind: dealKind(d), redeem: dealRedeem(d), value: v.value || "", buy: v.buy || "", get: "", code: "", expires: d.expires ? d.expires.slice(0, 10) : "", notes: d.desc || "", link: safeUrl(d.link), price: d.price, saved: new Date().toISOString(), used: false };
  }
  function isSaved(id) { return state.saved.some(function (c) { return c.id === id; }); }
  function loadFeed() {
    var bucket = Math.floor(Date.now() / 300000);
    fetch("data/deals.json?b=" + bucket, { cache: "no-cache" }).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); }).then(function (j) {
      feed = j && Array.isArray(j.deals) ? j : feed; feedLoaded = true; renderChips(); renderDeals();
    }).catch(function () { feedLoaded = true; $("dealMeta").textContent = "Couldn't load deals right now. Pull down or reopen to try again."; });
  }
  function renderChips() {
    $("typeChips").innerHTML = TYPE_CHIPS.map(function (c) { return '<button class="chip' + (typeFilter === c[0] ? " on" : "") + '" data-type="' + c[0] + '" type="button">' + esc(c[1]) + "</button>"; }).join("");
    var counts = {};
    feed.deals.forEach(function (d) { if (d.store) counts[d.store] = (counts[d.store] || 0) + 1; });
    var stores = Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; }).slice(0, 14);
    $("storeChips").innerHTML = '<button class="chip' + (storeFilter === "all" ? " on" : "") + '" data-store="all" type="button">All stores</button>' + stores.map(function (s) { return '<button class="chip' + (storeFilter === s ? " on" : "") + '" data-store="' + esc(s) + '" type="button">' + esc(s) + " " + counts[s] + "</button>"; }).join("");
  }
  $("typeChips").addEventListener("click", function (e) { var b = e.target.closest("[data-type]"); if (!b) return; typeFilter = b.getAttribute("data-type"); renderChips(); renderDeals(); });
  $("storeChips").addEventListener("click", function (e) { var b = e.target.closest("[data-store]"); if (!b) return; storeFilter = b.getAttribute("data-store"); renderChips(); renderDeals(); });
  $("dealSearch").addEventListener("input", function () { renderDeals(); });
  function tagsHtml(d) {
    var out = [], k = dealKind(d);
    if (k !== "sale") out.push('<span class="tag ' + k + '">' + esc(KINDS[k].short) + "</span>");
    (d.types || []).forEach(function (t) { if (t === "digital") out.push('<span class="tag digital">Digital coupon</span>'); if (t === "code") out.push('<span class="tag code">Promo code</span>'); });
    if (k === "sale" && out.length === 0) out.push('<span class="tag">Sale</span>');
    if (d.store) out.push('<span class="tag store">' + esc(d.store) + "</span>");
    return out.join("");
  }
  function dealCard(d) {
    var img = safeUrl(d.img), link = safeUrl(d.link), saved = isSaved("f" + d.id), c = couponFromDeal(d);
    return '<article class="deal">' + (img ? '<img src="' + esc(img) + '" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">' : "") +
      '<div class="body"><p class="t">' + esc(d.title) + '</p><div class="tags">' + tagsHtml(d) + "</div>" +
      (d.desc ? '<p class="d">' + esc(d.desc) + "</p>" : "") +
      '<details><summary class="small">How this deal works</summary><div class="how">' + howText(c) + "</div></details>" +
      '<div class="row" style="margin-top:8px">' + (d.price != null ? '<span class="price">' + money(d.price) + "</span>" : "") +
      '<span class="small">' + esc(d.source) + (d.date ? " · " + esc(ago(d.date)) : "") + "</span></div>" +
      '<div class="row" style="margin-top:8px">' + (link ? '<a class="btn sm" href="' + esc(link) + '" target="_blank" rel="noopener noreferrer">Open deal ↗</a>' : "") +
      '<button class="btn sm' + (saved ? " on" : "") + '" data-save="' + esc(d.id) + '" type="button">' + (saved ? "★ Saved" : "☆ Save") + "</button></div></div></article>";
  }
  function filteredDeals() {
    var ws = words($("dealSearch").value);
    return feed.deals.filter(function (d) {
      if (typeFilter !== "all" && (d.types || []).indexOf(typeFilter) < 0 && !(typeFilter === "bogo" && (d.types || []).indexOf("bogohalf") >= 0)) return false;
      if (storeFilter !== "all" && d.store !== storeFilter) return false;
      if (ws.length && !matches(d.title + " " + d.desc + " " + d.store, ws)) return false;
      return true;
    });
  }
  var shown = 40;
  function renderDeals() {
    var list = filteredDeals();
    $("dealMeta").textContent = feed.updated ? list.length + " deals · updated " + ago(feed.updated) + " · from DealNews and Hip2Save" : "No deals loaded yet.";
    if (!list.length) { $("dealList").innerHTML = '<div class="empty">No deals match. Try another word or filter, or check your stores\u2019 own coupon pages below.</div>'; return; }
    $("dealList").innerHTML = list.slice(0, shown).map(dealCard).join("") + (list.length > shown ? '<button class="btn wide" id="moreDeals" type="button">Show more (' + (list.length - shown) + ")</button>" : "");
  }
  $("dealList").addEventListener("click", function (e) {
    var b = e.target.closest("[data-save]");
    if (b) {
      var id = b.getAttribute("data-save"), d = feed.deals.filter(function (x) { return x.id === id; })[0];
      if (!d) return;
      if (isSaved("f" + id)) { state.saved = state.saved.filter(function (c) { return c.id !== "f" + id; }); toast("Removed from saved"); }
      else { state.saved.unshift(couponFromDeal(d)); toast("Saved to your coupons"); }
      save(); updateBadge(); renderDeals(); return;
    }
    if (e.target.id === "moreDeals") { shown += 40; renderDeals(); }
  });

  var COUPON_LINKS = [
    ["H-E-B", "Digital coupons", "https://www.heb.com/static-page/digital-coupons"],
    ["Target", "Target Circle deals", "https://www.target.com/circle"],
    ["Walmart", "Deals", "https://www.walmart.com/shop/deals"],
    ["Amazon", "Clip coupons", "https://www.amazon.com/coupons"],
    ["CVS", "ExtraCare deals", "https://www.cvs.com/extracare/home"],
    ["Walgreens", "Digital coupons", "https://www.walgreens.com/offers/offers.jsp"],
    ["Costco", "Member deals", "https://www.costco.com/online-offers.html"],
    ["Dollar General", "Site", "https://www.dollargeneral.com/"],
    ["Coupons.com", "Printable", "https://www.coupons.com/"],
    ["Ibotta", "Cash back", "https://ibotta.com/"]
  ];
  $("couponLinks").innerHTML = COUPON_LINKS.map(function (l) { return '<a href="' + esc(l[2]) + '" target="_blank" rel="noopener noreferrer">' + esc(l[0]) + " <span>" + esc(l[1]) + " ↗</span></a>"; }).join("");

  // ---------- saved coupons ----------
  function daysLeft(c) {
    if (!c.expires) return null;
    var e = new Date(c.expires + "T23:59:59"), now = new Date();
    return Math.ceil((e - now) / 86400000);
  }
  function updateBadge() { var n = state.saved.filter(function (c) { return !c.used && !(daysLeft(c) != null && daysLeft(c) < 0); }).length; $("savedCount").textContent = n; $("savedCount").hidden = !n; }
  function couponCard(c, past) {
    var dl = daysLeft(c), expHtml = "";
    if (dl != null) expHtml = dl < 0 ? '<span class="exp gone">Expired</span>' : dl === 0 ? '<span class="exp soon">Ends today</span>' : '<span class="exp' + (dl <= 3 ? " soon" : "") + '">' + dl + " day" + (dl === 1 ? "" : "s") + " left</span>";
    if (c.used) expHtml = '<span class="exp">Used</span>';
    var link = safeUrl(c.link);
    return '<article class="coupon' + (past ? " past" : dl != null && dl <= 3 ? " soon" : "") + '" data-id="' + esc(c.id) + '">' +
      '<p class="t">' + esc(c.title || c.item || "Coupon") + "</p>" +
      '<div class="tags">' + (KINDS[c.kind] && c.kind !== "sale" ? '<span class="tag ' + esc(c.kind) + '">' + esc(KINDS[c.kind].short) + "</span>" : '<span class="tag">Sale</span>') +
      (c.redeem && c.redeem !== "store" ? '<span class="tag digital">' + esc(REDEEM[c.redeem] ? REDEEM[c.redeem].label.split(" (")[0] : "") + "</span>" : "") +
      (c.store ? '<span class="tag store">' + esc(c.store) + "</span>" : "") + expHtml + "</div>" +
      '<div class="how">' + howText(c) + "</div>" +
      (c.code ? '<div class="row" style="margin-bottom:8px"><span class="code">' + esc(c.code) + '</span><button class="btn sm" data-act="copy" type="button">Copy code</button></div>' : "") +
      (c.notes ? '<p class="small">' + esc(c.notes) + "</p>" : "") +
      (past ? "" : '<div class="calc">Regular price $<input type="text" inputmode="decimal" data-calc="p" placeholder="0.00" value="' + esc(c.price != null && c.kind !== "multi" ? c.price : "") + '"> × <input type="number" min="1" data-calc="q" value="' + (c.kind === "bogo" || c.kind === "bogohalf" ? 2 : c.kind === "buyget" ? n2(c.buy, 1) + n2(c.get, 1) : c.kind === "multi" ? n2(c.buy, 2) : 1) + '" style="width:60px"> <output data-calc="o"></output></div>') +
      '<div class="row">' + (link ? '<a class="btn sm" href="' + esc(link) + '" target="_blank" rel="noopener noreferrer">Open ↗</a>' : "") +
      (past ? '<button class="btn sm" data-act="restore" type="button">Put back</button>' : '<button class="btn sm" data-act="used" type="button">✓ Mark used</button><button class="btn sm" data-act="edit" type="button">Edit</button>') +
      '<button class="btn sm danger" data-act="del" type="button">Delete</button></div></article>';
  }
  function runCalc(card) {
    var c = state.saved.filter(function (x) { return x.id === card.getAttribute("data-id"); })[0];
    var p = card.querySelector('[data-calc="p"]'), q = card.querySelector('[data-calc="q"]'), o = card.querySelector('[data-calc="o"]');
    if (!c || !o) return;
    var price = num(p.value), qty = num(q.value) || 1;
    if (c.kind !== "multi" && price == null) { o.textContent = ""; return; }
    var total = calc(c, price || 0, qty), full = (price || 0) * qty;
    o.textContent = "= you pay " + money(total) + " (" + money(total / qty) + " each)" + (full > total && c.kind !== "multi" ? ", save " + money(full - total) : "");
  }
  function renderSaved() {
    var sort = $("savedSort").value;
    var active = state.saved.filter(function (c) { var d = daysLeft(c); return !c.used && !(d != null && d < 0); });
    var past = state.saved.filter(function (c) { return active.indexOf(c) < 0; });
    active.sort(function (a, b) {
      if (sort === "new") return (b.saved || "").localeCompare(a.saved || "");
      if (sort === "store") return (a.store || "~").localeCompare(b.store || "~");
      var da = daysLeft(a), db = daysLeft(b); return (da == null ? 9999 : da) - (db == null ? 9999 : db);
    });
    $("savedList").innerHTML = active.map(function (c) { return couponCard(c, false); }).join("");
    $("savedEmpty").hidden = active.length > 0;
    $("usedBox").hidden = !past.length;
    $("usedSum").textContent = "Used and expired (" + past.length + ")";
    $("usedList").innerHTML = past.map(function (c) { return couponCard(c, true); }).join("");
    Array.prototype.forEach.call(document.querySelectorAll("#savedList .coupon"), runCalc);
    updateBadge();
  }
  $("savedSort").addEventListener("change", renderSaved);
  function savedClick(e) {
    var card = e.target.closest(".coupon"); if (!card) return;
    var b = e.target.closest("[data-act]"); if (!b) return;
    var id = card.getAttribute("data-id"), c = state.saved.filter(function (x) { return x.id === id; })[0]; if (!c) return;
    var act = b.getAttribute("data-act");
    if (act === "used") { c.used = true; save(); renderSaved(); toast("Marked used"); }
    else if (act === "restore") { c.used = false; if (daysLeft(c) != null && daysLeft(c) < 0) c.expires = ""; save(); renderSaved(); }
    else if (act === "del") { if (confirm("Delete this coupon?")) { state.saved = state.saved.filter(function (x) { return x.id !== id; }); save(); renderSaved(); } }
    else if (act === "edit") openCouponForm(c);
    else if (act === "copy") { if (navigator.clipboard) navigator.clipboard.writeText(c.code).then(function () { toast("Code copied"); }, function () { toast(c.code); }); else toast(c.code); }
  }
  $("savedList").addEventListener("click", savedClick);
  $("usedList").addEventListener("click", savedClick);
  $("savedList").addEventListener("input", function (e) { var card = e.target.closest(".coupon"); if (card && e.target.hasAttribute("data-calc")) runCalc(card); });

  // ---------- bottom sheet ----------
  function openSheet(title, html) { $("sheetTitle").textContent = title; $("sheetBody").innerHTML = html; $("scrim").hidden = false; $("sheet").hidden = false; }
  function closeSheet() { $("scrim").hidden = true; $("sheet").hidden = true; $("sheetBody").innerHTML = ""; }
  $("scrim").addEventListener("click", closeSheet);
  $("sheetClose").addEventListener("click", closeSheet);

  function opt(obj, sel) { return Object.keys(obj).map(function (k) { return '<option value="' + k + '"' + (k === sel ? " selected" : "") + ">" + esc(obj[k].label) + "</option>"; }).join(""); }
  function openCouponForm(c) {
    var isNew = !c; c = c || { kind: "bogo", redeem: "digital" };
    openSheet(isNew ? "Add my coupon" : "Edit coupon",
      '<form id="cForm">' +
      '<label class="fld"><span>Item or deal</span><input name="title" required placeholder="Tide Pods 42 ct" value="' + esc(c.title || "") + '"></label>' +
      '<label class="fld"><span>Store</span><input name="store" list="storeList" placeholder="H-E-B, Walmart, Target…" value="' + esc(c.store || "") + '"></label>' +
      '<datalist id="storeList">' + ["H-E-B", "Walmart", "Target", "Costco", "Sam's Club", "Amazon", "CVS", "Walgreens", "Dollar General", "Aldi", "Kroger", "Any store"].map(function (s) { return '<option value="' + esc(s) + '">'; }).join("") + "</datalist>" +
      '<label class="fld"><span>Type of deal</span><select name="kind" id="cKind">' + opt(KINDS, c.kind) + "</select></label>" +
      '<div class="two"><label class="fld" id="fBuy"><span id="lBuy">Buy</span><input name="buy" inputmode="decimal" value="' + esc(c.buy || "") + '"></label>' +
      '<label class="fld" id="fGet"><span>Get free</span><input name="get" inputmode="decimal" value="' + esc(c.get || "") + '"></label>' +
      '<label class="fld" id="fVal"><span id="lVal">Amount</span><input name="value" inputmode="decimal" value="' + esc(c.value || "") + '"></label></div>' +
      '<label class="fld"><span>How you use it</span><select name="redeem">' + opt(REDEEM, c.redeem) + "</select></label>" +
      '<div class="two"><label class="fld"><span>Code (if any)</span><input name="code" autocapitalize="characters" value="' + esc(c.code || "") + '"></label>' +
      '<label class="fld"><span>Expires</span><input name="expires" type="date" value="' + esc(c.expires || "") + '"></label></div>' +
      '<label class="fld"><span>Notes</span><textarea name="notes" placeholder="Limit 4, must buy 2, etc.">' + esc(c.notes || "") + "</textarea></label>" +
      '<div class="how" id="cHow"></div>' +
      '<button class="btn primary wide" type="submit">' + (isNew ? "Save coupon" : "Save changes") + "</button></form>");
    var f = $("cForm");
    function sync() {
      var k = f.kind.value;
      $("fBuy").hidden = !(k === "buyget" || k === "multi" || k === "dollar");
      $("fGet").hidden = k !== "buyget";
      $("fVal").hidden = !(k === "bogohalf" || k === "multi" || k === "pct" || k === "dollar" || k === "rebate");
      $("lBuy").textContent = k === "multi" ? "How many (X)" : k === "dollar" ? "Min. to buy" : "Buy";
      $("lVal").textContent = k === "multi" ? "For $ (Y)" : k === "pct" || k === "bogohalf" ? "% off" : "$ amount";
      $("cHow").innerHTML = howText({ kind: k, redeem: f.redeem.value, buy: f.buy.value, get: f.get.value, value: f.value.value });
    }
    f.addEventListener("input", sync); f.addEventListener("change", sync); sync();
    f.addEventListener("submit", function (e) {
      e.preventDefault();
      var o = isNew ? { id: "m" + uid(), from: "mine", saved: new Date().toISOString(), used: false } : c;
      ["title", "store", "kind", "redeem", "buy", "get", "value", "code", "expires", "notes"].forEach(function (k) { o[k] = String(f[k].value || "").trim(); });
      if (!o.title) return;
      if (isNew) state.saved.unshift(o);
      save(); closeSheet(); renderSaved(); toast(isNew ? "Coupon saved" : "Coupon updated");
    });
  }
  $("addCoupon").addEventListener("click", function () { openCouponForm(null); });

  // ---------- item finder ----------
  function storeLinks(q) {
    var e = encodeURIComponent(q);
    return [
      ["Google Shopping", "lowest price first", "https://www.google.com/search?tbm=shop&tbs=p_ord:p&q=" + e],
      ["H-E-B", "", "https://www.heb.com/search/?q=" + e],
      ["Walmart", "", "https://www.walmart.com/search?q=" + e],
      ["Target", "", "https://www.target.com/s?searchTerm=" + e],
      ["Costco", "", "https://www.costco.com/CatalogSearch?keyword=" + e],
      ["Sam's Club", "", "https://www.samsclub.com/s/" + e],
      ["Amazon", "", "https://www.amazon.com/s?k=" + e],
      ["Walgreens", "", "https://www.walgreens.com/search/results.jsp?Ntt=" + e],
      ["CVS", "", "https://www.cvs.com/search?searchTerm=" + e]
    ];
  }
  function perItem(d) {
    var m = (d.title || "").match(/(\d+)\s+for\s+\$(\d+(?:\.\d+)?)/i);
    if (m && +m[1] > 1) return { price: +m[2] / +m[1], note: m[1] + " for $" + m[2] };
    return { price: d.price, note: "" };
  }
  function withTimeout(url, ms) {
    var ctl = typeof AbortController !== "undefined" ? new AbortController() : null;
    var t = setTimeout(function () { if (ctl) ctl.abort(); }, ms || 15000);
    return fetch(url, ctl ? { signal: ctl.signal } : {}).then(function (r) { clearTimeout(t); if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); }, function (err) { clearTimeout(t); throw err; });
  }
  var searchId = 0, results = [], status = {};
  function renderRecent() {
    $("recentChips").innerHTML = state.recent.map(function (r) { return '<button class="chip" data-q="' + esc(r) + '" type="button">' + esc(r) + "</button>"; }).join("");
  }
  $("recentChips").addEventListener("click", function (e) { var b = e.target.closest("[data-q]"); if (b) { $("itemQ").value = b.getAttribute("data-q"); runSearch(); } });
  $("finderForm").addEventListener("submit", function (e) { e.preventDefault(); runSearch(); });

  function runSearch() {
    var q = $("itemQ").value.trim(); if (!q) return;
    $("itemQ").blur();
    state.recent = [q].concat(state.recent.filter(function (r) { return r.toLowerCase() !== q.toLowerCase(); })).slice(0, 8); save(); renderRecent();
    var id = ++searchId, ws = words(q);
    results = []; opSeen = {}; status = { deals: "…", mine: "…", op: "Searching…", op2: "Searching…" };
    // 1. deals feed
    var dl = feed.deals.filter(function (d) { return d.price != null && matches(d.title, ws); });
    dl.forEach(function (d) { var pi = perItem(d); results.push({ src: "Deal", store: d.store || d.source, name: d.title, price: pi.price, note: (pi.note ? pi.note + " · " : "") + "deal price · " + ago(d.date), link: safeUrl(d.link) }); });
    status.deals = dl.length;
    // 2. my prices
    var mine = state.myPrices.filter(function (p) { return matches(p.item, ws); });
    mine.forEach(function (p) { results.push({ src: "Mine", store: p.store, name: p.item + (p.size ? " · " + p.size : ""), price: p.price, note: "price you saw · " + ago(p.date), mineId: p.id }); });
    status.mine = mine.length;
    renderResults(q, id);
    // 3. Open Prices (Open Food Facts), by product
    var off = "https://world.openfoodfacts.org/cgi/search.pl?search_terms=" + encodeURIComponent(q) + "&search_simple=1&action=process&json=1&page_size=40&fields=code,product_name,brands,quantity";
    withTimeout(off, 20000).then(function (j) {
      var prods = (j.products || []).filter(function (p) { return p.code; });
      var names = {}; prods.forEach(function (p) { names[p.code] = [p.brands, p.product_name, p.quantity].filter(Boolean).join(" · "); });
      var codes = prods.map(function (p) { return p.code; }).slice(0, 40);
      if (!codes.length) return [];
      return withTimeout("https://prices.openfoodfacts.org/api/v1/prices?currency=USD&size=60&order_by=price&product_code__in=" + codes.join(","), 20000).then(function (pj) { return (pj.items || []).map(function (it) { it._name = names[it.product_code]; return it; }); });
    }).then(function (items) {
      if (id !== searchId) return;
      addOpenPrices(items); status.op = items.length; renderResults(q, id);
    }).catch(function (e) { if (id !== searchId) return; status.op = "unavailable"; renderResults(q, id); });
    // 4. Open Prices near home, filtered by name
    withTimeout("https://prices.openfoodfacts.org/api/v1/prices?currency=USD&size=100&order_by=-date&lat=" + HOME.lat + "&lon=" + HOME.lon + "&radius_km=300", 20000).then(function (pj) {
      if (id !== searchId) return;
      var items = (pj.items || []).filter(function (it) { var p = it.product || {}; return matches([p.product_name, p.brands, it.product_name, it.category_tag].join(" "), ws); });
      addOpenPrices(items); status.op2 = items.length; renderResults(q, id);
    }).catch(function () { if (id !== searchId) return; status.op2 = "unavailable"; renderResults(q, id); });
  }
  var opSeen = {};
  var STATES = { Alabama: "AL", Alaska: "AK", Arizona: "AZ", Arkansas: "AR", California: "CA", Colorado: "CO", Connecticut: "CT", Delaware: "DE", Florida: "FL", Georgia: "GA", Hawaii: "HI", Idaho: "ID", Illinois: "IL", Indiana: "IN", Iowa: "IA", Kansas: "KS", Kentucky: "KY", Louisiana: "LA", Maine: "ME", Maryland: "MD", Massachusetts: "MA", Michigan: "MI", Minnesota: "MN", Mississippi: "MS", Missouri: "MO", Montana: "MT", Nebraska: "NE", Nevada: "NV", "New Hampshire": "NH", "New Jersey": "NJ", "New Mexico": "NM", "New York": "NY", "North Carolina": "NC", "North Dakota": "ND", Ohio: "OH", Oklahoma: "OK", Oregon: "OR", Pennsylvania: "PA", "Rhode Island": "RI", "South Carolina": "SC", "South Dakota": "SD", Tennessee: "TN", Texas: "TX", Utah: "UT", Vermont: "VT", Virginia: "VA", Washington: "WA", "West Virginia": "WV", Wisconsin: "WI", Wyoming: "WY", "District of Columbia": "DC" };
  function stateOf(disp) {
    var parts = String(disp || "").split(/,\s*/);
    for (var i = parts.length - 1; i >= 0; i--) if (STATES[parts[i]]) return STATES[parts[i]];
    return "";
  }
  function addOpenPrices(items) {
    items.forEach(function (it) {
      if (opSeen[it.id]) return; opSeen[it.id] = 1;
      var loc = it.location || {}, p = it.product || {};
      var store = loc.osm_brand || loc.osm_name || (loc.type === "ONLINE" ? loc.website_url : "") || "Store";
      var where = [loc.osm_address_city, stateOf(loc.osm_display_name)].filter(Boolean).join(", ");
      var name = it._name || [p.brands, p.product_name || it.product_name, p.quantity].filter(Boolean).join(" · ") || it.category_tag || "Item";
      var price = num(it.price); if (price == null) return;
      results.push({ src: "Open Prices", store: store + (where ? " (" + where + ")" : ""), name: name, price: price, note: (it.price_is_discounted ? "sale price · " : "") + (it.price_per === "KILOGRAM" ? "per kg · " : "") + "reported " + (it.date || ""), link: it.id ? "https://prices.openfoodfacts.org/prices/" + it.id : "" });
    });
  }
  function renderResults(q, id) {
    if (id !== searchId) return;
    var rows = results.slice().sort(function (a, b) { return a.price - b.price; });
    var pending = [status.op, status.op2].some(function (s) { return s === "Searching…"; });
    var h = "";
    h += '<h3>Prices for \u201c' + esc(q) + '\u201d, cheapest first</h3>';
    if (rows.length) h += '<p class="hint"><span class="src">Open Prices</span>prices shoppers reported, with the store, city and date. Few are from Texas yet. <span class="src">Deal</span>an online deal price from the deals feed. <span class="src">Mine</span>prices you saved.</p>';
    if (rows.length) {
      h += '<div class="results">' + rows.map(function (r, i) {
        var inner = '<span class="rank">' + (i + 1) + '</span><div class="mid"><div class="s">' + esc(r.store) + '</div><div class="n">' + esc(r.name) + '</div><div class="small"><span class="src">' + esc(r.src) + "</span>" + esc(r.note) + '</div></div><div class="p">' + money(r.price) + (r.mineId ? '<br><button class="btn sm danger" data-delprice="' + esc(r.mineId) + '" type="button">Remove</button>' : "") + "</div>";
        return r.link ? '<a class="pr' + (i === 0 ? " best" : "") + '" href="' + esc(r.link) + '" target="_blank" rel="noopener noreferrer">' + inner + "</a>" : '<div class="pr' + (i === 0 ? " best" : "") + '">' + inner + "</div>";
      }).join("") + "</div>";
    } else if (!pending) {
      h += '<div class="empty">No prices found in the free price sources for this item. Use the store buttons below to see live prices, then tap <b>+ Add a price I saw</b> so it shows here next time.</div>';
    }
    if (pending) h += '<p class="loading">Still checking more sources…</p>';
    h += '<p class="small">Sources: deals feed ' + esc(status.deals) + " · your prices " + esc(status.mine) + " · Open Prices " + esc(typeof status.op === "number" ? status.op : status.op) + " + near you " + esc(status.op2) + "</p>";
    h += '<button class="btn wide" id="addPrice" type="button" style="margin-top:10px">+ Add a price I saw</button>';
    // coupons for this item
    var ws = words(q);
    var mineC = state.saved.filter(function (c) { return !c.used && matches((c.title || "") + " " + (c.notes || ""), ws); });
    var dealC = feed.deals.filter(function (d) { return matches(d.title + " " + d.desc, ws) && dealKind(d) !== "sale"; }).slice(0, 6);
    h += "<h3>Coupons for this item</h3>";
    if (mineC.length) h += '<p class="small">Your saved coupons:</p><div class="list">' + mineC.map(function (c) { return '<div class="coupon"><p class="t">' + esc(c.title) + '</p><div class="how">' + howText(c) + "</div></div>"; }).join("") + "</div>";
    if (dealC.length) h += '<div class="list" style="margin-top:8px">' + dealC.map(dealCard).join("") + "</div>";
    if (!mineC.length && !dealC.length) h += '<p class="hint">No coupons for this in your saved list or today\u2019s deals. Check the store coupon pages on the Coupons tab.</p>';
    h += "<h3>Check live prices at stores</h3><div class=\"linkgrid\">" + storeLinks(q).map(function (l) { return '<a href="' + esc(l[2]) + '" target="_blank" rel="noopener noreferrer">' + esc(l[0]) + " <span>" + esc(l[1] || "search") + " ↗</span></a>"; }).join("") + "</div>";
    h += '<p class="hint">Stores don\u2019t share live prices with free apps, so these open each store\u2019s own search. Set your store to ' + HOME.zip + " there for local prices.</p>";
    $("finderOut").innerHTML = h;
  }
  $("finderOut").addEventListener("click", function (e) {
    var b = e.target.closest("[data-delprice]");
    if (b) { e.preventDefault(); e.stopPropagation(); var pid = b.getAttribute("data-delprice"); state.myPrices = state.myPrices.filter(function (p) { return p.id !== pid; }); save(); runSearch(); return; }
    if (e.target.closest("[data-save]")) { var sb = e.target.closest("[data-save]"); var id = sb.getAttribute("data-save"), d = feed.deals.filter(function (x) { return x.id === id; })[0]; if (d && !isSaved("f" + id)) { state.saved.unshift(couponFromDeal(d)); save(); updateBadge(); toast("Saved to your coupons"); sb.textContent = "★ Saved"; sb.classList.add("on"); } return; }
    if (e.target.id === "addPrice") {
      var q = $("itemQ").value.trim();
      openSheet("Add a price I saw",
        '<form id="pForm"><label class="fld"><span>Item</span><input name="item" required value="' + esc(q) + '"></label>' +
        '<div class="two"><label class="fld"><span>Store</span><input name="store" list="storeList2" required placeholder="H-E-B"></label><label class="fld"><span>Price $</span><input name="price" inputmode="decimal" required placeholder="3.48"></label></div>' +
        '<datalist id="storeList2">' + ["H-E-B", "Walmart", "Target", "Costco", "Sam's Club", "Amazon", "CVS", "Walgreens", "Dollar General", "Aldi"].map(function (s) { return '<option value="' + esc(s) + '">'; }).join("") + "</datalist>" +
        '<label class="fld"><span>Size (optional)</span><input name="size" placeholder="1 gal, 42 ct"></label>' +
        '<button class="btn primary wide" type="submit">Save price</button><p class="hint">Saved only on this phone. It shows up in future searches for this item.</p></form>');
      $("pForm").addEventListener("submit", function (ev) {
        ev.preventDefault(); var f = ev.target, p = num(f.price.value);
        if (p == null || !f.store.value.trim() || !f.item.value.trim()) { toast("Add the store and price"); return; }
        state.myPrices.unshift({ id: uid(), item: f.item.value.trim(), store: f.store.value.trim(), price: p, size: f.size.value.trim(), date: new Date().toISOString() });
        state.myPrices = state.myPrices.slice(0, 500); save(); closeSheet(); toast("Price saved"); $("itemQ").value = f.item.value.trim(); runSearch();
      });
    }
  });

  // ---------- self update ----------
  function checkVersion() {
    fetch("version.json?t=" + Date.now(), { cache: "no-store" }).then(function (r) { return r.json(); }).then(function (j) {
      if (j && j.v > APP_V) { var u = location.pathname + "?v=" + j.v; if (location.search !== "?v=" + j.v) location.replace(u); }
    }).catch(function () {});
  }
  document.addEventListener("visibilitychange", function () { if (!document.hidden) { checkVersion(); if (Date.now() - lastFeed > 600000) { lastFeed = Date.now(); loadFeed(); } } });
  var lastFeed = Date.now();

  $("foot").innerHTML = "Version " + APP_V + " · Deals from DealNews and Hip2Save feeds, refreshed every few hours.<br>Prices from Open Prices (Open Food Facts) where shoppers have reported them. Your coupons and prices stay on this phone.";
  renderChips();
  var startTab = "coupons"; try { startTab = sessionStorage.getItem("deals_tab") || "coupons"; } catch (e) {}
  showTab(TITLES[startTab] ? startTab : "coupons");
  updateBadge();
  loadFeed();
  checkVersion();
})();
