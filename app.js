(function () {
  "use strict";
  var KEY = "daily_calendar_v1";
  var BULLET = "\u2022 ", UN = "\u2610 ", CK = "\u2611 ";
  var COLORS = [
    { name: "Yellow", dot: "#FFD84D", body: "#FFF7B2", head: "#F2E274", ink: "#222222" },
    { name: "Blue",   dot: "#60A5FA", body: "#CFE8FF", head: "#9ECDF7", ink: "#1B2A3A" },
    { name: "Green",  dot: "#4ADE80", body: "#D4F5C9", head: "#AEE39E", ink: "#1B2E1B" },
    { name: "Pink",   dot: "#F472B6", body: "#FFD6E7", head: "#F7B0CE", ink: "#3A1B2A" },
    { name: "Purple", dot: "#C084FC", body: "#E5D4FF", head: "#CAAEF7", ink: "#261B3A" },
    { name: "Orange", dot: "#FB923C", body: "#FFE0C2", head: "#FDBA74", ink: "#3A2410" }
  ];
  var MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];
  var MON3 = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  var DAYS = ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];

  // ---------- storage (private to this phone/browser) ----------
  var state = { days: {}, saved: [], resetChecks: true, lastTab: "past" };
  function load() {
    try {
      var raw = localStorage.getItem(KEY);
      if (!raw) return;
      var d = JSON.parse(raw);
      if (d && typeof d === "object") {
        state.days = d.days && typeof d.days === "object" ? d.days : {};
        state.saved = Array.isArray(d.saved) ? d.saved : [];
        if (typeof d.resetChecks === "boolean") state.resetChecks = d.resetChecks;
        if (d.lastTab === "saved" || d.lastTab === "past") state.lastTab = d.lastTab;
      }
    } catch (e) {}
  }
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) {}
    if (window.DailyCalendarSync) { try { window.DailyCalendarSync.onLocalChange(); } catch (e) {} }
  }
  load();

  // ---------- cloud sync hooks (used by sync.js; localStorage stays the offline store) ----------
  var META_KEY = "daily_calendar_v1_meta";
  var metaCache = null;
  function getMeta() {
    if (metaCache) return metaCache;
    var m = {};
    try { m = JSON.parse(localStorage.getItem(META_KEY) || "{}") || {}; } catch (e) { m = {}; }
    m.tombs = m.tombs && typeof m.tombs === "object" ? m.tombs : {};
    m.savedTombs = m.savedTombs && typeof m.savedTombs === "object" ? m.savedTombs : {};
    m.merged = m.merged && typeof m.merged === "object" ? m.merged : {};
    m.stash = m.stash && typeof m.stash === "object" ? m.stash : {};
    metaCache = m;
    return m;
  }
  function saveMeta() { try { localStorage.setItem(META_KEY, JSON.stringify(getMeta())); } catch (e) {} }
  // deletion markers so a note deleted on one device does not come back from another device
  function markDeleted(n, id) {
    if (!id) return;
    var m = getMeta();
    m[n][id] = Date.now();
    var ks = Object.keys(m[n]);
    if (ks.length > 800) {
      ks.sort(function (a, b) { return m[n][a] - m[n][b]; });
      ks.slice(0, ks.length - 800).forEach(function (k) { delete m[n][k]; });
    }
    saveMeta();
  }

  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 9); }
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function keyOf(d) { return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
  function dateOf(k) { var p = k.split("-"); return new Date(+p[0], +p[1] - 1, +p[2]); }
  function todayKey() { return keyOf(new Date()); }
  function colorOf(i) { return COLORS[((i % 6) + 6) % 6]; }
  function dayNotes(k, create) {
    if (!state.days[k] && create) state.days[k] = [];
    return state.days[k] || [];
  }
  function cleanDays() {
    Object.keys(state.days).forEach(function (k) { if (!state.days[k] || !state.days[k].length) delete state.days[k]; });
  }
  function findNote(id) {
    var ks = Object.keys(state.days);
    for (var i = 0; i < ks.length; i++) {
      var l = state.days[ks[i]];
      for (var j = 0; j < l.length; j++) if (l[j].id === id) return { note: l[j], date: ks[i], list: l, index: j };
    }
    return null;
  }
  function savedFor(note) {
    for (var i = 0; i < state.saved.length; i++) {
      var s = state.saved[i];
      if (s.id === note.id || s.sourceId === note.id || (note.savedId && s.id === note.savedId)) return s;
    }
    return null;
  }
  function syncSaved(note, date) {
    var s = savedFor(note);
    if (s) { s.text = note.text; s.colorIndex = note.colorIndex; s.updatedAt = Date.now(); if (date) s.date = date; }
  }

  // ---------- view state ----------
  var now = new Date();
  var view = { y: now.getFullYear(), m: now.getMonth() };
  var selected = todayKey();

  var $ = function (id) { return document.getElementById(id); };
  var grid = $("grid"), notesEl = $("notes"), emptyEl = $("empty");


  // ---------- US holidays (computed for any year) ----------
  var holCache = {};
  function nthWeekday(y, m, wd, n) { var first = new Date(y, m, 1).getDay(); return 1 + ((wd - first + 7) % 7) + (n - 1) * 7; }
  function lastWeekday(y, m, wd) { var last = new Date(y, m + 1, 0); return last.getDate() - ((last.getDay() - wd + 7) % 7); }
  function easterSunday(y) { // Meeus/Jones/Butcher Gregorian algorithm
    var a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
    var f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
    var h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
    var l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
    var month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
    return [month - 1, day];
  }
  function holidaysFor(y) {
    if (holCache[y]) return holCache[y];
    var map = {};
    function add(m, d, name, icon) { var k = y + "-" + pad(m + 1) + "-" + pad(d); (map[k] = map[k] || []).push({ name: name, icon: icon }); }
    add(0, 1, "New Year's Day", "\uD83C\uDF89");
    add(0, nthWeekday(y, 0, 1, 3), "MLK Jr. Day", "\u270A");
    add(1, 14, "Valentine's Day", "\u2764\uFE0F");
    add(1, nthWeekday(y, 1, 1, 3), "Presidents' Day", "\uD83C\uDFDB\uFE0F");
    add(2, 17, "St. Patrick's Day", "\u2618\uFE0F");
    var ea = easterSunday(y); add(ea[0], ea[1], "Easter Sunday", "\uD83D\uDC30");
    add(4, nthWeekday(y, 4, 0, 2), "Mother's Day", "\uD83D\uDC90");
    add(4, lastWeekday(y, 4, 1), "Memorial Day", "\uD83C\uDDFA\uD83C\uDDF8");
    add(5, 19, "Juneteenth", "\u270A");
    add(5, nthWeekday(y, 5, 0, 3), "Father's Day", "\uD83D\uDC54");
    add(6, 4, "Independence Day", "\uD83C\uDF86");
    add(8, nthWeekday(y, 8, 1, 1), "Labor Day", "\uD83D\uDEE0\uFE0F");
    add(9, nthWeekday(y, 9, 1, 2), "Columbus / Indigenous Peoples' Day", "\uD83C\uDF42");
    add(9, 31, "Halloween", "\uD83C\uDF83");
    add(10, 11, "Veterans Day", "\uD83C\uDF96\uFE0F");
    var tg = nthWeekday(y, 10, 4, 4);
    add(10, tg, "Thanksgiving", "\uD83E\uDD83");
    var bf = new Date(y, 10, tg + 1); add(bf.getMonth(), bf.getDate(), "Black Friday", "\uD83D\uDECD\uFE0F");
    add(11, 24, "Christmas Eve", "\uD83C\uDF84");
    add(11, 25, "Christmas Day", "\uD83C\uDF81");
    add(11, 31, "New Year's Eve", "\uD83E\uDD42");
    holCache[y] = map;
    return map;
  }
  function holidaysOn(k) { return holidaysFor(+k.slice(0, 4))[k] || []; }

  // ---------- calendar ----------
  function renderCalendar() {
    $("monthTitle").textContent = MONTHS[view.m] + " " + view.y;
    grid.innerHTML = "";
    var first = new Date(view.y, view.m, 1);
    var start = new Date(view.y, view.m, 1 - first.getDay());
    var tk = todayKey();
    for (var i = 0; i < 42; i++) {
      var d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
      var k = keyOf(d);
      var b = document.createElement("button");
      b.type = "button";
      b.className = "cell" + (d.getMonth() !== view.m ? " other" : "") + (k === tk ? " today" : "") + (k === selected ? " selected" : "");
      b.dataset.date = k;
      b.setAttribute("role", "gridcell");
      b.setAttribute("aria-label", DAYS[d.getDay()] + ", " + MON3[d.getMonth()] + " " + d.getDate());
      if (k === selected) b.setAttribute("aria-selected", "true");
      var n = document.createElement("span");
      n.className = "num";
      n.textContent = d.getDate();
      b.appendChild(n);
      var dots = document.createElement("span");
      dots.className = "dots";
      var list = dayNotes(k);
      var show = list.length > 5 ? 4 : list.length;
      for (var j = 0; j < show; j++) {
        var dot = document.createElement("span");
        dot.className = "dot";
        dot.style.background = colorOf(list[j].colorIndex || 0).dot;
        dots.appendChild(dot);
      }
      if (list.length > 5) {
        var more = document.createElement("span");
        more.className = "more";
        more.textContent = "+" + (list.length - 4);
        dots.appendChild(more);
      }
      b.appendChild(dots);
      var hol = holidaysOn(k);
      if (hol.length) {
        b.classList.add("holiday");
        var hm = document.createElement("span");
        hm.className = "holmark";
        hm.setAttribute("aria-hidden", "true");
        b.appendChild(hm);
        b.setAttribute("aria-label", b.getAttribute("aria-label") + ", " + hol.map(function (h) { return h.name; }).join(", "));
      }
      grid.appendChild(b);
    }
  }
  grid.addEventListener("click", function (e) {
    var c = e.target.closest(".cell");
    if (!c) return;
    selectDate(c.dataset.date);
  });
  function selectDate(k) {
    selected = k;
    var d = dateOf(k);
    view.y = d.getFullYear(); view.m = d.getMonth();
    renderAll();
  }
  $("prevMonth").addEventListener("click", function () { view.m--; if (view.m < 0) { view.m = 11; view.y--; } renderCalendar(); });
  $("nextMonth").addEventListener("click", function () { view.m++; if (view.m > 11) { view.m = 0; view.y++; } renderCalendar(); });
  $("todayBtn").addEventListener("click", function () { selectDate(todayKey()); });

  // ---------- day notes ----------
  function parseLines(text) {
    var arr = String(text || "").split("\n");
    return arr.map(function (ln) {
      if (ln.indexOf(BULLET) === 0 || ln === "\u2022") return { type: "bullet", text: ln.slice(ln === "\u2022" ? 1 : 2) };
      if (ln.indexOf(UN) === 0 || ln === "\u2610") return { type: "un", text: ln.slice(ln === "\u2610" ? 1 : 2) };
      if (ln.indexOf(CK) === 0 || ln === "\u2611") return { type: "ck", text: ln.slice(ln === "\u2611" ? 1 : 2) };
      return { type: "plain", text: ln };
    });
  }
  function serialize(linesEl) {
    var out = [];
    linesEl.querySelectorAll(".line").forEach(function (ln) {
      var t = ln.querySelector(".txt").textContent.replace(/\u00a0/g, " ");
      var ty = ln.dataset.type;
      out.push((ty === "bullet" ? BULLET : ty === "un" ? UN : ty === "ck" ? CK : "") + t);
    });
    var s = out.join("\n");
    return s;
  }

  function makeLine(type, text) {
    var ln = document.createElement("div");
    ln.className = "line" + (type === "bullet" ? " bullet" : (type === "un" || type === "ck") ? " check" : "") + (type === "ck" ? " done" : "");
    ln.dataset.type = type;
    if (type !== "plain") {
      var p = document.createElement("span");
      p.className = "pfx";
      p.contentEditable = "false";
      p.textContent = type === "bullet" ? "\u2022" : type === "ck" ? "\u2611" : "\u2610";
      if (type !== "bullet") { p.setAttribute("role", "checkbox"); p.setAttribute("aria-checked", type === "ck" ? "true" : "false"); p.setAttribute("aria-label", "Toggle checkbox"); }
      ln.appendChild(p);
    }
    var t = document.createElement("div");
    t.className = "txt";
    t.contentEditable = "true";
    t.setAttribute("spellcheck", "true");
    t.textContent = text || "";
    ln.appendChild(t);
    return ln;
  }
  function setLineType(ln, type) {
    var t = ln.querySelector(".txt").textContent;
    var nl = makeLine(type, t);
    ln.replaceWith(nl);
    return nl;
  }
  function updateBlank(linesEl) {
    var ls = linesEl.querySelectorAll(".line");
    var blank = ls.length === 1 && ls[0].dataset.type === "plain" && !ls[0].querySelector(".txt").textContent;
    linesEl.classList.toggle("blank", blank);
  }

  function caretTo(txt, atEnd, offset) {
    txt.focus({ preventScroll: true });
    var sel = window.getSelection();
    var r = document.createRange();
    if (!txt.firstChild) txt.appendChild(document.createTextNode(""));
    var node = txt.firstChild;
    var len = node.nodeType === 3 ? node.length : 0;
    var off = atEnd ? len : Math.min(offset || 0, len);
    if (node.nodeType === 3) r.setStart(node, off); else r.setStart(txt, 0);
    r.collapse(true);
    sel.removeAllRanges(); sel.addRange(r);
  }
  function caretOffset(txt) {
    var sel = window.getSelection();
    if (!sel.rangeCount) return -1;
    var r = sel.getRangeAt(0);
    if (!txt.contains(r.startContainer) && r.startContainer !== txt) return -1;
    var pre = r.cloneRange();
    pre.selectNodeContents(txt);
    pre.setEnd(r.startContainer, r.startOffset);
    return pre.toString().length;
  }

  function renderHolidayPills(k) {
    var box = $("holidayPills");
    if (!box) return;
    box.innerHTML = "";
    var hol = holidaysOn(k);
    hol.forEach(function (h) {
      var p = document.createElement("span");
      p.className = "holpill";
      var ic = document.createElement("span");
      ic.className = "holicon";
      ic.setAttribute("aria-hidden", "true");
      ic.textContent = h.icon;
      p.appendChild(ic);
      p.appendChild(document.createTextNode(h.name));
      box.appendChild(p);
    });
    box.hidden = !hol.length;
  }

  function renderDay() {
    var d = dateOf(selected);
    $("dayTitle").textContent = DAYS[d.getDay()] + ", " + MON3[d.getMonth()] + " " + d.getDate();
    renderHolidayPills(selected);
    notesEl.innerHTML = "";
    var list = dayNotes(selected);
    emptyEl.hidden = list.length > 0;
    list.forEach(function (n) { notesEl.appendChild(buildCard(n)); });
  }

  function applyColor(card, i) {
    var c = colorOf(i);
    card.style.setProperty("--body", c.body);
    card.style.setProperty("--head", c.head);
    card.style.setProperty("--ink", c.ink);
    card.style.setProperty("--dot", c.dot);
    card.dataset.color = ((i % 6) + 6) % 6;
  }

  function buildCard(note) {
    var card = document.createElement("article");
    card.className = "card";
    card.dataset.id = note.id;
    applyColor(card, note.colorIndex || 0);

    var bar = document.createElement("div");
    bar.className = "cardbar";
    bar.innerHTML =
      '<button class="tbtn color" type="button" data-act="color" aria-label="Change color">\u25CF</button>' +
      '<button class="tbtn" type="button" data-act="bullet" aria-label="Bullet list">\u2022</button>' +
      '<button class="tbtn" type="button" data-act="check" aria-label="Checklist">\u2611</button>' +
      '<button class="tbtn star" type="button" data-act="star" aria-label="Saved">\u2606</button>' +
      '<button class="tbtn del" type="button" data-act="del" aria-label="Delete note">\u00D7</button>';
    card.appendChild(bar);
    updateStar(card, note);

    var pal = document.createElement("div");
    pal.className = "palette";
    pal.hidden = true;
    COLORS.forEach(function (c, i) {
      var s = document.createElement("button");
      s.type = "button";
      s.className = "swatch" + (i === (((note.colorIndex || 0) % 6) + 6) % 6 ? " on" : "");
      s.style.setProperty("--sw", c.dot);
      s.dataset.color = i;
      s.setAttribute("aria-label", c.name);
      pal.appendChild(s);
    });
    card.appendChild(pal);

    var conf = document.createElement("div");
    conf.className = "confirm";
    conf.hidden = true;
    conf.innerHTML = '<span>Delete this note?</span><button type="button" data-act="keep">Keep</button><button type="button" class="yes" data-act="delyes">Delete</button>';
    card.appendChild(conf);

    var lines = document.createElement("div");
    lines.className = "lines";
    parseLines(note.text).forEach(function (l) { lines.appendChild(makeLine(l.type, l.text)); });
    card.appendChild(lines);
    updateBlank(lines);
    return card;
  }
  function updateStar(card, note) {
    var b = card.querySelector(".star");
    var on = !!savedFor(note);
    b.textContent = on ? "\u2605" : "\u2606";
    b.classList.toggle("on", on);
    b.setAttribute("aria-pressed", on ? "true" : "false");
    b.title = on ? "Saved" : "Save";
  }

  function commit(card) {
    var f = findNote(card.dataset.id);
    if (!f) return;
    f.note.text = serialize(card.querySelector(".lines"));
    f.note.updatedAt = Date.now();
    syncSaved(f.note, null);
    updateBlank(card.querySelector(".lines"));
    save();
  }

  // remember last focused line per card
  var lastLine = null;
  notesEl.addEventListener("focusin", function (e) {
    var ln = e.target.closest(".line");
    if (ln) lastLine = ln;
  });
  notesEl.addEventListener("input", function (e) {
    var card = e.target.closest(".card");
    if (!card || !e.target.classList.contains("txt")) return;
    // Normalize stray <br>/<div> some browsers insert
    var txt = e.target;
    if (txt.querySelector("br,div")) {
      var t = txt.textContent;
      txt.textContent = t;
      caretTo(txt, true);
    }
    commit(card);
  });

  function activeLine(card) {
    var a = document.activeElement;
    if (a && card.contains(a)) { var ln = a.closest(".line"); if (ln) return ln; }
    if (lastLine && card.contains(lastLine) && lastLine.isConnected) return lastLine;
    var ls = card.querySelectorAll(".line");
    return ls[ls.length - 1];
  }

  // toolbar buttons: keep keyboard focus from jumping away
  notesEl.addEventListener("pointerdown", function (e) {
    var b = e.target.closest(".tbtn, .swatch, .pfx");
    if (b) e.preventDefault();
  });
  notesEl.addEventListener("mousedown", function (e) {
    var b = e.target.closest(".tbtn, .swatch, .pfx");
    if (b) e.preventDefault();
  });

  function togglePrefix(card, kind) {
    var ln = activeLine(card);
    if (!ln) return;
    var ty = ln.dataset.type;
    var next;
    if (kind === "bullet") next = ty === "bullet" ? "plain" : "bullet";
    else next = (ty === "un" || ty === "ck") ? "plain" : "un";
    var focused = document.activeElement === ln.querySelector(".txt");
    var off = focused ? caretOffset(ln.querySelector(".txt")) : -1;
    var nl = setLineType(ln, next);
    lastLine = nl;
    if (focused) caretTo(nl.querySelector(".txt"), off < 0, off);
    commit(card);
  }

  function toggleCheck(pfx) {
    var ln = pfx.closest(".line");
    var card = pfx.closest(".card");
    var ty = ln.dataset.type === "ck" ? "un" : "ck";
    ln.dataset.type = ty;
    ln.classList.toggle("done", ty === "ck");
    pfx.textContent = ty === "ck" ? "\u2611" : "\u2610";
    pfx.setAttribute("aria-checked", ty === "ck" ? "true" : "false");
    commit(card);
  }

  notesEl.addEventListener("click", function (e) {
    var pfx = e.target.closest(".pfx");
    if (pfx) {
      var ln = pfx.closest(".line");
      if (ln.dataset.type === "un" || ln.dataset.type === "ck") toggleCheck(pfx);
      else ln.querySelector(".txt").focus();
      return;
    }
    var card = e.target.closest(".card");
    if (!card) return;
    var sw = e.target.closest(".swatch");
    if (sw) {
      var f = findNote(card.dataset.id);
      if (!f) return;
      f.note.colorIndex = +sw.dataset.color;
      f.note.updatedAt = Date.now();
      applyColor(card, f.note.colorIndex);
      card.querySelectorAll(".swatch").forEach(function (s) { s.classList.toggle("on", s === sw); });
      card.querySelector(".palette").hidden = true;
      syncSaved(f.note, null);
      save();
      renderCalendar();
      return;
    }
    var b = e.target.closest("[data-act]");
    if (b) {
      var act = b.dataset.act;
      if (act === "color") { var p = card.querySelector(".palette"); p.hidden = !p.hidden; }
      else if (act === "bullet") togglePrefix(card, "bullet");
      else if (act === "check") togglePrefix(card, "check");
      else if (act === "star") toggleStar(card);
      else if (act === "del") { card.querySelector(".confirm").hidden = false; }
      else if (act === "keep") { card.querySelector(".confirm").hidden = true; }
      else if (act === "delyes") deleteNote(card);
      return;
    }
    // tapping empty area of the card body focuses the last line
    if (e.target.classList.contains("lines")) {
      var ls = card.querySelectorAll(".txt");
      caretTo(ls[ls.length - 1], true);
    }
  });

  function toggleStar(card) {
    var f = findNote(card.dataset.id);
    if (!f) return;
    var s = savedFor(f.note);
    if (s) {
      state.saved = state.saved.filter(function (x) { return x !== s; });
      markDeleted("savedTombs", s.id);
      if (s.sourceId && s.sourceId !== s.id) markDeleted("savedTombs", "src:" + s.sourceId);
      delete f.note.savedId;
      toast("Removed from Saved Notes");
    } else {
      state.saved.unshift({ id: f.note.id, sourceId: f.note.id, text: f.note.text, colorIndex: f.note.colorIndex || 0, date: f.date, updatedAt: Date.now() });
      f.note.savedId = f.note.id;
      toast("\u2605 Saved to Saved Notes");
    }
    save();
    updateStar(card, f.note);
  }

  function deleteNote(card) {
    var f = findNote(card.dataset.id);
    if (f) {
      f.list.splice(f.index, 1);
      markDeleted("tombs", f.note.id);
      cleanDays();
      save();
    }
    card.remove();
    emptyEl.hidden = dayNotes(selected).length > 0;
    renderCalendar();
  }

  // Enter / Backspace handling inside line editors
  notesEl.addEventListener("keydown", function (e) {
    var txt = e.target.closest && e.target.closest(".txt");
    if (!txt) return;
    var ln = txt.closest(".line");
    var card = txt.closest(".card");
    var lines = card.querySelector(".lines");
    if (e.key === "Enter") {
      e.preventDefault();
      var off = caretOffset(txt); if (off < 0) off = txt.textContent.length;
      var full = txt.textContent;
      var ty = ln.dataset.type;
      if (ty !== "plain" && !full.trim() && off === full.length) {
        var pl = setLineType(ln, "plain");
        lastLine = pl;
        caretTo(pl.querySelector(".txt"), false, 0);
        commit(card);
        return;
      }
      txt.textContent = full.slice(0, off);
      var nt = ty === "bullet" ? "bullet" : (ty === "un" || ty === "ck") ? "un" : "plain";
      var nl = makeLine(nt, full.slice(off));
      ln.after(nl);
      lastLine = nl;
      caretTo(nl.querySelector(".txt"), false, 0);
      commit(card);
    } else if (e.key === "Backspace") {
      var off2 = caretOffset(txt);
      var sel = window.getSelection();
      if (off2 !== 0 || (sel.rangeCount && !sel.getRangeAt(0).collapsed)) return;
      e.preventDefault();
      if (ln.dataset.type !== "plain") {
        var p2 = setLineType(ln, "plain");
        lastLine = p2;
        caretTo(p2.querySelector(".txt"), false, 0);
        commit(card);
        return;
      }
      var prev = ln.previousElementSibling;
      if (!prev) return;
      var pt = prev.querySelector(".txt");
      var plen = pt.textContent.length;
      pt.textContent = pt.textContent + txt.textContent;
      ln.remove();
      lastLine = prev;
      caretTo(pt, false, plen);
      commit(card);
    }
  });

  // Paste plain text (split into lines, keeping list prefixes)
  notesEl.addEventListener("paste", function (e) {
    var txt = e.target.closest && e.target.closest(".txt");
    if (!txt) return;
    e.preventDefault();
    var data = (e.clipboardData || window.clipboardData).getData("text/plain").replace(/\r\n?/g, "\n");
    var ln = txt.closest(".line");
    var card = txt.closest(".card");
    var off = caretOffset(txt); if (off < 0) off = txt.textContent.length;
    var full = txt.textContent;
    var parts = data.split("\n");
    if (parts.length === 1) {
      txt.textContent = full.slice(0, off) + parts[0] + full.slice(off);
      caretTo(txt, false, off + parts[0].length);
    } else {
      txt.textContent = full.slice(0, off) + parts[0];
      var cur = ln;
      for (var i = 1; i < parts.length; i++) {
        var pl = parseLines(parts[i])[0];
        var t = pl.text;
        if (i === parts.length - 1) t += full.slice(off);
        var nl = makeLine(pl.type, t);
        cur.after(nl);
        cur = nl;
      }
      caretTo(cur.querySelector(".txt"), false, parseLines(parts[parts.length - 1])[0].text.length);
      lastLine = cur;
    }
    commit(card);
  });

  $("newNote").addEventListener("click", function () {
    var list = dayNotes(selected, true);
    var n = { id: uid(), text: "", colorIndex: list.length % COLORS.length, createdAt: Date.now(), updatedAt: Date.now() };
    list.push(n);
    save();
    renderDay();
    renderCalendar();
    var card = notesEl.querySelector('.card[data-id="' + n.id + '"]');
    if (card) {
      var t = card.querySelector(".txt");
      caretTo(t, true);
      card.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  });

  // ---------- Open Note sheet ----------
  var scrim = $("scrim"), sheet = $("sheet"), sheetList = $("sheetList");
  var tab = state.lastTab || "past";

  function openSheet() {
    tab = state.lastTab || "past";
    $("resetChecks").checked = state.resetChecks !== false;
    var d = dateOf(selected);
    $("sheetDay").textContent = DAYS[d.getDay()] + ", " + MON3[d.getMonth()] + " " + d.getDate();
    renderSheet();
    scrim.hidden = false; sheet.hidden = false;
    document.body.style.overflow = "hidden";
  }
  function closeSheet() {
    scrim.hidden = true; sheet.hidden = true;
    document.body.style.overflow = "";
  }
  function preview(text) { return String(text || "").replace(/\s+$/, ""); }

  function renderSheet() {
    $("tabPast").classList.toggle("on", tab === "past");
    $("tabSaved").classList.toggle("on", tab === "saved");
    $("tabPast").setAttribute("aria-selected", tab === "past");
    $("tabSaved").setAttribute("aria-selected", tab === "saved");
    sheetList.innerHTML = "";
    var items = [];
    if (tab === "past") {
      Object.keys(state.days).forEach(function (k) {
        if (k === selected) return;
        state.days[k].forEach(function (n, i) { items.push({ kind: "past", date: k, note: n, i: i }); });
      });
      items.sort(function (a, b) {
        if (a.date !== b.date) return a.date < b.date ? 1 : -1;
        return b.i - a.i;
      });
    } else {
      state.saved.slice().sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); }).forEach(function (s) {
        items.push({ kind: "saved", date: s.date, note: s });
      });
    }
    if (!items.length) {
      var em = document.createElement("div");
      em.className = "sheetempty";
      em.textContent = tab === "past" ? "No notes from other days yet." : "No saved notes yet. Tap \u2606 on a note to keep it here for reuse.";
      sheetList.appendChild(em);
      return;
    }
    items.forEach(function (it) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "pick";
      var dot = document.createElement("span");
      dot.className = "pdot";
      dot.style.background = colorOf(it.note.colorIndex || 0).dot;
      b.appendChild(dot);
      var body = document.createElement("span");
      body.className = "pbody";
      if (it.date) {
        var dd = dateOf(it.date);
        var badge = document.createElement("span");
        badge.className = "pdate";
        badge.textContent = (it.kind === "saved" ? "\u2605 " : "") + DAYS[dd.getDay()].slice(0, 3) + ", " + MON3[dd.getMonth()] + " " + dd.getDate() + (dd.getFullYear() !== new Date().getFullYear() ? ", " + dd.getFullYear() : "");
        body.appendChild(badge);
      }
      var tx = document.createElement("span");
      var pv = preview(it.note.text);
      tx.className = "ptext" + (pv ? "" : " blank");
      tx.style.display = "-webkit-box";
      tx.textContent = pv || "(empty note)";
      body.appendChild(tx);
      b.appendChild(body);
      b.addEventListener("click", function () { copyToSelected(it.note); });
      sheetList.appendChild(b);
    });
  }
  function copyToSelected(src) {
    var text = src.text || "";
    if ($("resetChecks").checked) text = text.replace(/\u2611/g, "\u2610");
    var list = dayNotes(selected, true);
    var n = { id: uid(), text: text, colorIndex: src.colorIndex || 0, createdAt: Date.now(), updatedAt: Date.now() };
    if (src.sourceId || src.id) { /* copies are independent; starring later creates its own saved entry */ }
    list.push(n);
    save();
    closeSheet();
    renderDay();
    renderCalendar();
    var card = notesEl.querySelector('.card[data-id="' + n.id + '"]');
    if (card) card.scrollIntoView({ behavior: "smooth", block: "nearest" });
    toast("Added to " + $("dayTitle").textContent);
  }
  $("openNote").addEventListener("click", openSheet);
  $("sheetClose").addEventListener("click", closeSheet);
  scrim.addEventListener("click", closeSheet);
  $("tabPast").addEventListener("click", function () { tab = "past"; state.lastTab = tab; save(); renderSheet(); });
  $("tabSaved").addEventListener("click", function () { tab = "saved"; state.lastTab = tab; save(); renderSheet(); });
  $("resetChecks").addEventListener("change", function () { state.resetChecks = this.checked; save(); });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape" && !sheet.hidden) closeSheet(); });

  var toastTimer = null;
  function toast(msg) {
    var t = $("toast");
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.hidden = true; }, 1600);
  }

  function renderAll() { renderCalendar(); renderDay(); }

  // If the app stays open past midnight, refresh "today" highlight
  var lastToday = todayKey();
  setInterval(function () { var t = todayKey(); if (t !== lastToday) { lastToday = t; renderCalendar(); } }, 60000);
  document.addEventListener("visibilitychange", function () { if (!document.hidden) { lastToday = todayKey(); renderCalendar(); } });

  renderAll();

  window.DailyCalendar = {
    KEY: KEY,
    META_KEY: META_KEY,
    getState: function () { return state; },
    getMeta: getMeta,
    saveMeta: saveMeta,
    // replace local state with synced data (does not trigger an upload by itself)
    applyState: function (next) {
      state.days = next.days && typeof next.days === "object" ? next.days : {};
      state.saved = Array.isArray(next.saved) ? next.saved : [];
      if (typeof next.resetChecks === "boolean") state.resetChecks = next.resetChecks;
      if (next.lastTab === "saved" || next.lastTab === "past") state.lastTab = next.lastTab;
      cleanDays();
      try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) {}
    },
    refresh: function () {
      renderCalendar();
      var ae = document.activeElement;
      var editing = ae && notesEl.contains(ae) && ae.classList && ae.classList.contains("txt");
      if (!editing) { renderDay(); if (!sheet.hidden) renderSheet(); return; }
      // typing: redraw the day's notes but keep the caret in the same spot of the same note
      var card = ae.closest(".card");
      var id = card && card.dataset.id;
      var f = id && findNote(id);
      if (!f) { renderDay(); return; }
      var domText = serialize(card.querySelector(".lines"));
      var ln = ae.closest(".line");
      var lineIdx = Array.prototype.indexOf.call(card.querySelectorAll(".line"), ln);
      var off = caretOffset(ae);
      void domText; // every keystroke is committed to state, so the merged state is the truth
      var palOpen = !card.querySelector(".palette").hidden;
      renderDay();
      var nc = notesEl.querySelector('.card[data-id="' + id + '"]');
      if (!nc) return; // note was deleted elsewhere
      if (palOpen) nc.querySelector(".palette").hidden = false;
      var txts = nc.querySelectorAll(".line .txt");
      var t = txts[Math.min(Math.max(lineIdx, 0), txts.length - 1)];
      if (t) caretTo(t, off < 0, off);
      lastLine = t ? t.closest(".line") : null;
    },
    isEditing: function () {
      var ae = document.activeElement;
      return !!(ae && notesEl.contains(ae) && ae.classList && ae.classList.contains("txt"));
    },
    toast: toast
  };
  if (window.DailyCalendarSync) { try { window.DailyCalendarSync.start(); } catch (e) {} }
})();
