(function () {
  "use strict";

  // Public Firebase web config (safe to be public; data is protected by Firestore rules)
  var firebaseConfig = {
    apiKey: "AIzaSyD4kd7Et-Fxfcp04BRO28VcH2f-DCwlZ7I",
    authDomain: "daily-calendar-live.firebaseapp.com",
    projectId: "daily-calendar-live",
    storageBucket: "daily-calendar-live.firebasestorage.app",
    messagingSenderId: "210873538796",
    appId: "1:210873538796:web:4e2d639bff893e2f1a2dc9"
  };

  var $ = function (id) { return document.getElementById(id); };
  var app = null;          // window.DailyCalendar
  var auth = null, db = null;
  var user = null;
  var unsub = null;
  var ready = false;       // first snapshot handled for current user
  var applying = false;    // true while applying remote data (ignore local-change hook)
  var pushTimer = null, pushing = false, pushAgain = false;
  var lastPushed = "";
  var pendingRemote = null;
  var started = false;
  var mode = "signin";     // signin | create

  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function num(x) { return typeof x === "number" && isFinite(x) ? x : 0; }

  // ---------------- merge ----------------
  // entries: { days: { "YYYY-MM-DD": [note...] }, saved: [...] }
  // tombs: { noteId: deletedAt }, savedTombs: { savedId: deletedAt, "src:"+sourceId: deletedAt }
  function flattenDays(days) {
    var map = {};
    Object.keys(days || {}).forEach(function (k) {
      var list = Array.isArray(days[k]) ? days[k] : [];
      list.forEach(function (n, i) {
        if (n && n.id) map[n.id] = { date: k, note: n, order: i };
      });
    });
    return map;
  }
  function mergeTombs(a, b) {
    var out = {};
    [a || {}, b || {}].forEach(function (t) {
      Object.keys(t).forEach(function (k) { if (num(t[k]) > num(out[k])) out[k] = t[k]; });
    });
    return out;
  }
  // mode "first": cloud wins when the same note id exists on both sides.
  // mode "live": the copy with the newer updatedAt wins.
  function mergeData(local, cloud, localTombs, localSavedTombs, mode) {
    var L = flattenDays(local.days), C = flattenDays(cloud.days);
    var tombs = mergeTombs(localTombs.tombs, cloud.tombs);
    var stombs = mergeTombs(localTombs.savedTombs, cloud.savedTombs);
    var ids = {};
    Object.keys(L).forEach(function (id) { ids[id] = 1; });
    Object.keys(C).forEach(function (id) { ids[id] = 1; });
    var picked = [];
    Object.keys(ids).forEach(function (id) {
      var l = L[id], c = C[id], win;
      if (l && c) {
        if (mode === "first") win = c;
        else win = num(l.note.updatedAt) > num(c.note.updatedAt) ? l : c;
      } else win = l || c;
      var t = num(tombs[id]);
      if (t && t >= num(win.note.updatedAt || win.note.createdAt)) return; // deleted
      picked.push({ id: id, date: win.date, note: win.note, side: win === l ? 0 : 1, order: win.order });
    });
    // stable order: by date, then local-side notes in their order, then cloud-only notes
    picked.sort(function (a, b) {
      if (a.date !== b.date) return a.date < b.date ? -1 : 1;
      if (a.side !== b.side) return a.side - b.side;
      return a.order - b.order;
    });
    var days = {};
    picked.forEach(function (p) { (days[p.date] = days[p.date] || []).push(p.note); });

    var ls = {}, cs = {};
    (local.saved || []).forEach(function (s, i) { if (s && s.id) ls[s.id] = { s: s, order: i }; });
    (cloud.saved || []).forEach(function (s, i) { if (s && s.id) cs[s.id] = { s: s, order: i }; });
    var sids = {};
    Object.keys(ls).forEach(function (id) { sids[id] = 1; });
    Object.keys(cs).forEach(function (id) { sids[id] = 1; });
    var sp = [];
    Object.keys(sids).forEach(function (id) {
      var l = ls[id], c = cs[id], win;
      if (l && c) {
        if (mode === "first") win = c;
        else win = num(l.s.updatedAt) > num(c.s.updatedAt) ? l : c;
      } else win = l || c;
      var t = Math.max(num(stombs[id]), win.s.sourceId ? num(stombs["src:" + win.s.sourceId]) : 0);
      if (t && t >= num(win.s.updatedAt)) return;
      sp.push({ s: win.s, side: win === l ? 0 : 1, order: win.order });
    });
    sp.sort(function (a, b) { if (a.side !== b.side) return a.side - b.side; return a.order - b.order; });
    var saved = sp.map(function (p) { return p.s; });

    var prefs = mode === "first" ? (cloud.exists ? cloud : local) : local;
    return {
      days: days, saved: saved,
      resetChecks: typeof prefs.resetChecks === "boolean" ? prefs.resetChecks : true,
      lastTab: prefs.lastTab === "saved" ? "saved" : "past",
      tombs: tombs, savedTombs: stombs
    };
  }
  function canon(o) {
    if (Array.isArray(o)) return "[" + o.map(canon).join(",") + "]";
    if (o && typeof o === "object") return "{" + Object.keys(o).sort().map(function (k) { return JSON.stringify(k) + ":" + canon(o[k]); }).join(",") + "}";
    return JSON.stringify(o);
  }
  function localSnapshotForCompare() {
    var st = app.getState(), m = app.getMeta();
    return canon({ days: st.days, saved: st.saved, resetChecks: st.resetChecks !== false, lastTab: st.lastTab === "saved" ? "saved" : "past", tombs: m.tombs, savedTombs: m.savedTombs });
  }
  function cloudToData(doc) {
    if (!doc || !doc.exists) return { exists: false, days: {}, saved: [], tombs: {}, savedTombs: {} };
    var d = doc.data() || {};
    var e = d.entries && typeof d.entries === "object" ? d.entries : {};
    return {
      exists: true,
      days: e.days && typeof e.days === "object" ? e.days : {},
      saved: Array.isArray(e.saved) ? e.saved : [],
      resetChecks: e.resetChecks, lastTab: e.lastTab,
      tombs: d.tombs && typeof d.tombs === "object" ? d.tombs : {},
      savedTombs: d.savedTombs && typeof d.savedTombs === "object" ? d.savedTombs : {}
    };
  }
  function docRef() { return db.collection("users").doc(user.uid); }

  function applyMerged(mg) {
    applying = true;
    try {
      app.applyState({ days: mg.days, saved: mg.saved, resetChecks: mg.resetChecks, lastTab: mg.lastTab });
      var m = app.getMeta();
      m.tombs = mg.tombs; m.savedTombs = mg.savedTombs;
      app.saveMeta();
      app.refresh();
    } finally { applying = false; }
  }

  // ---------------- status pill ----------------
  function setStatus(kind) {
    var pill = $("syncPill");
    if (!pill) return;
    if (!user) { pill.hidden = true; return; }
    pill.hidden = false;
    pill.className = "syncpill " + kind;
    pill.textContent = kind === "synced" ? "Synced" : kind === "saving" ? "Saving\u2026" : kind === "offline" ? "Offline" : "Sync error";
  }

  // ---------------- upload ----------------
  function schedulePush(delay) {
    if (!user || !ready) return;
    clearTimeout(pushTimer);
    setStatus("saving");
    pushTimer = setTimeout(push, delay == null ? 600 : delay);
  }
  function push() {
    if (!user || !ready) return;
    if (pushing) { pushAgain = true; return; }
    var payloadNow = localSnapshotForCompare();
    if (payloadNow === lastPushed) { setStatus(navigator.onLine === false ? "offline" : "synced"); return; }
    pushing = true;
    var ref = docRef();
    var uidAtStart = user.uid;
    db.runTransaction(function (tx) {
      return tx.get(ref).then(function (snap) {
        var cloud = cloudToData(snap);
        var st = app.getState(), m = app.getMeta();
        var mg = mergeData({ days: st.days, saved: st.saved, resetChecks: st.resetChecks, lastTab: st.lastTab }, cloud, m, m, "live");
        var out = {
          email: user.email || "",
          entries: { days: mg.days, saved: mg.saved, resetChecks: mg.resetChecks, lastTab: mg.lastTab },
          tombs: mg.tombs, savedTombs: mg.savedTombs,
          updatedAt: Date.now()
        };
        tx.set(ref, out);
        return mg;
      });
    }).then(function (mg) {
      pushing = false;
      if (!user || user.uid !== uidAtStart) return;
      // bring local in line with what was written (e.g. other device's newer edits)
      var mergedCanon = canon({ days: mg.days, saved: mg.saved, resetChecks: mg.resetChecks, lastTab: mg.lastTab, tombs: mg.tombs, savedTombs: mg.savedTombs });
      if (mergedCanon !== localSnapshotForCompare() && !app.isEditing()) applyMerged(mg);
      lastPushed = mergedCanon;
      setStatus("synced");
      if (pushAgain) { pushAgain = false; schedulePush(300); }
    }).catch(function (err) {
      pushing = false;
      console.warn("Calendar sync upload failed:", err && err.code ? err.code : err);
      setStatus(navigator.onLine === false || (err && err.code === "unavailable") ? "offline" : "error");
    });
  }

  // ---------------- download (realtime) ----------------
  function handleSnapshot(snap) {
    if (!user) return;
    if (snap.metadata && snap.metadata.hasPendingWrites) return; // our own un-acked write
    var cloud = cloudToData(snap);
    var m = app.getMeta();
    if (!ready) {
      var first = !m.merged[user.uid];
      var st = app.getState();
      var mg = mergeData({ days: st.days, saved: st.saved, resetChecks: st.resetChecks, lastTab: st.lastTab }, cloud, m, m, first ? "first" : "live");
      applyMerged(mg);
      m = app.getMeta();
      m.merged[user.uid] = true;
      app.saveMeta();
      ready = true;
      lastPushed = cloud.exists ? canon({ days: cloud.days, saved: cloud.saved, resetChecks: cloud.resetChecks !== false, lastTab: cloud.lastTab === "saved" ? "saved" : "past", tombs: cloud.tombs, savedTombs: cloud.savedTombs }) : "";
      if (localSnapshotForCompare() !== lastPushed) schedulePush(50); else setStatus("synced");
      return;
    }
    // While typing, still apply: refresh() keeps the caret unless the note being edited changed elsewhere.
    if (app.isEditing()) pendingRemote = null;
    var st2 = app.getState();
    // live: newer updatedAt wins, so edits not yet uploaded on this device are kept
    var mg2 = mergeData({ days: st2.days, saved: st2.saved, resetChecks: st2.resetChecks, lastTab: st2.lastTab },
      // prefs: follow the cloud copy on remote updates
      Object.assign({}, cloud), m, m, "live");
    if (cloud.exists) {
      if (typeof cloud.resetChecks === "boolean") mg2.resetChecks = cloud.resetChecks;
      if (cloud.lastTab === "saved" || cloud.lastTab === "past") mg2.lastTab = cloud.lastTab;
    }
    var before = localSnapshotForCompare();
    applyMerged(mg2);
    var after = localSnapshotForCompare();
    if (cloud.exists) lastPushed = canon({ days: cloud.days, saved: cloud.saved, resetChecks: cloud.resetChecks !== false, lastTab: cloud.lastTab === "saved" ? "saved" : "past", tombs: cloud.tombs, savedTombs: cloud.savedTombs });
    if (after !== lastPushed) schedulePush(300);
    else setStatus(snap.metadata && snap.metadata.fromCache && navigator.onLine === false ? "offline" : "synced");
    void before;
  }
  document.addEventListener("focusout", function () {
    setTimeout(function () {
      if (pendingRemote && app && !app.isEditing()) { var s = pendingRemote; pendingRemote = null; handleSnapshot(s); }
    }, 50);
  });

  function listen() {
    stopListen();
    ready = false;
    setStatus("saving");
    unsub = docRef().onSnapshot({ includeMetadataChanges: true }, handleSnapshot, function (err) {
      console.warn("Calendar sync listen failed:", err && err.code ? err.code : err);
      setStatus("error");
    });
  }
  function stopListen() { if (unsub) { try { unsub(); } catch (e) {} unsub = null; } }

  // ---------------- account switching on one device ----------------
  function dataCount(st) {
    var n = (st.saved || []).length;
    Object.keys(st.days || {}).forEach(function (k) { n += (st.days[k] || []).length; });
    return n;
  }
  function prepareForUser(u) {
    var m = app.getMeta();
    if (m.owner && m.owner !== u.uid) {
      // another account used this device: keep its notes aside, never upload them to this account
      var st = app.getState();
      m.stash[m.owner] = { state: clone(st), tombs: clone(m.tombs), savedTombs: clone(m.savedTombs) };
      var mine = m.stash[u.uid];
      m.tombs = {}; m.savedTombs = {};
      if (mine) {
        applying = true;
        app.applyState(mine.state || {});
        applying = false;
        m.tombs = mine.tombs || {}; m.savedTombs = mine.savedTombs || {};
        delete m.stash[u.uid];
      } else {
        applying = true;
        app.applyState({ days: {}, saved: [], resetChecks: st.resetChecks, lastTab: st.lastTab });
        applying = false;
      }
      app.refresh();
    } else if (!m.owner && m.stash[u.uid]) {
      var s2 = m.stash[u.uid];
      if (dataCount(app.getState()) === 0) {
        applying = true; app.applyState(s2.state || {}); applying = false;
        m.tombs = s2.tombs || {}; m.savedTombs = s2.savedTombs || {};
        app.refresh();
      }
      delete m.stash[u.uid];
    }
    m.owner = u.uid;
    app.saveMeta();
  }

  // ---------------- UI ----------------
  function renderAuthUI() {
    var signInBtn = $("syncBtn"), acct = $("acctBtn");
    if (!signInBtn) return;
    signInBtn.hidden = !!user;
    acct.hidden = !user;
    if (!user) $("syncPill").hidden = true;
    if (user) $("acctEmail").textContent = user.email || "";
  }
  function openModal(which) {
    $("authScrim").hidden = false;
    if (which === "account") {
      $("authModal").hidden = true;
      $("acctModal").hidden = false;
    } else {
      setMode(which === "create" ? "create" : "signin");
      $("acctModal").hidden = true;
      $("authModal").hidden = false;
      setTimeout(function () { $("authEmail").focus({ preventScroll: true }); }, 80);
    }
    document.body.style.overflow = "hidden";
  }
  function closeModals() {
    $("authScrim").hidden = true;
    $("authModal").hidden = true;
    $("acctModal").hidden = true;
    document.body.style.overflow = "";
    showErr("");
  }
  function setMode(md) {
    mode = md;
    $("authTitle").textContent = md === "create" ? "Create Account" : "Sign In";
    $("authSub").textContent = md === "create"
      ? "Create an account once, then sign in on your laptop and phone to keep your notes in sync."
      : "Sign in to sync your calendar notes between your laptop and phone.";
    $("authSubmit").textContent = md === "create" ? "Create Account" : "Sign In";
    $("authSwitchText").textContent = md === "create" ? "Already have an account?" : "New here?";
    $("authSwitch").textContent = md === "create" ? "Sign In" : "Create Account";
    $("authPassword").setAttribute("autocomplete", md === "create" ? "new-password" : "current-password");
    showErr("");
  }
  function showErr(msg) {
    var e = $("authErr");
    e.textContent = msg || "";
    e.hidden = !msg;
  }
  function friendly(err) {
    var c = (err && err.code) || "";
    if (c.indexOf("invalid-email") >= 0) return "That email doesn't look right. Please check it and try again.";
    if (c.indexOf("missing-password") >= 0) return "Please enter your password.";
    if (c.indexOf("weak-password") >= 0) return "Please use a password with at least 6 characters.";
    if (c.indexOf("email-already-in-use") >= 0) return "That email already has an account. Tap Sign In instead.";
    if (c.indexOf("invalid-credential") >= 0 || c.indexOf("wrong-password") >= 0 || c.indexOf("user-not-found") >= 0) return "Email or password is incorrect. Please try again.";
    if (c.indexOf("too-many-requests") >= 0) return "Too many tries. Please wait a few minutes and try again.";
    if (c.indexOf("network-request-failed") >= 0) return "No internet connection. Please check your connection and try again.";
    if (c.indexOf("user-disabled") >= 0) return "This account has been disabled.";
    if (c.indexOf("operation-not-allowed") >= 0) return "Email sign-in isn't available right now. Please try again later.";
    return "Something went wrong. Please try again.";
  }

  function bindUI() {
    $("syncBtn").addEventListener("click", function () { if (!auth) { app.toast("Sync is unavailable offline"); return; } openModal("signin"); });
    $("acctBtn").addEventListener("click", function () { openModal("account"); });
    $("authClose").addEventListener("click", closeModals);
    $("acctClose").addEventListener("click", closeModals);
    $("authScrim").addEventListener("click", closeModals);
    $("authSwitch").addEventListener("click", function () { setMode(mode === "create" ? "signin" : "create"); });
    document.addEventListener("keydown", function (e) { if (e.key === "Escape" && (!$("authModal").hidden || !$("acctModal").hidden)) closeModals(); });
    $("authForm").addEventListener("submit", function (e) {
      e.preventDefault();
      if (!auth) return;
      var email = $("authEmail").value.trim();
      var pass = $("authPassword").value;
      if (!email) { showErr("Please enter your email."); return; }
      if (!pass) { showErr("Please enter your password."); return; }
      if (mode === "create" && pass.length < 6) { showErr("Please use a password with at least 6 characters."); return; }
      showErr("");
      var btn = $("authSubmit");
      btn.disabled = true;
      var p = mode === "create" ? auth.createUserWithEmailAndPassword(email, pass) : auth.signInWithEmailAndPassword(email, pass);
      p.then(function () {
        btn.disabled = false;
        $("authPassword").value = "";
        closeModals();
        app.toast(mode === "create" ? "Account created" : "Signed in");
      }).catch(function (err) {
        btn.disabled = false;
        showErr(friendly(err));
      });
    });
    $("signOutBtn").addEventListener("click", function () {
      if (!auth) return;
      // push anything pending first, then sign out (notes stay on this device as a local copy)
      clearTimeout(pushTimer);
      var fin = function () {
        auth.signOut().then(function () { closeModals(); app.toast("Signed out"); });
      };
      if (user && ready && localSnapshotForCompare() !== lastPushed) { push(); setTimeout(fin, 700); } else fin();
    });
    window.addEventListener("online", function () { if (user && ready) schedulePush(200); });
    window.addEventListener("offline", function () { if (user) setStatus("offline"); });
  }

  function start() {
    if (started) return;
    app = window.DailyCalendar;
    if (!app) return;
    started = true;
    bindUI();
    renderAuthUI();
    if (!window.firebase || !firebase.auth || !firebase.firestore) {
      // Firebase SDK didn't load (offline on first visit etc.) - calendar still works locally
      return;
    }
    try {
      if (!firebase.apps.length) firebase.initializeApp(firebaseConfig);
      auth = firebase.auth();
      db = firebase.firestore();
    } catch (e) { console.warn("Firebase init failed", e); return; }
    auth.onAuthStateChanged(function (u) {
      stopListen();
      user = u || null;
      ready = false;
      lastPushed = "";
      pendingRemote = null;
      if (user) {
        prepareForUser(user);
        renderAuthUI();
        listen();
      } else {
        renderAuthUI();
      }
    });
  }

  window.DailyCalendarSync = {
    start: start,
    onLocalChange: function () {
      if (applying) return;
      if (user && ready) schedulePush();
    },
    // for testing
    _state: function () { return { uid: user && user.uid, ready: ready }; }
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", function () { if (window.DailyCalendar) start(); });
  else if (window.DailyCalendar) start();
})();
