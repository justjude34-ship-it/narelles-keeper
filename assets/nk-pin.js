/* Narelle's Keeper — PIN lock (self-contained; no network needed).
   Loaded from <head> so the lock is up before any medicine/appointment content shows.
   PIN is never stored: only PBKDF2-SHA256 {salt,hash,iter} in localStorage "nk.pin.v1". */
(function () {
  "use strict";
  var KEY = "nk.pin.v1", TRY = "nk.pin.try.v1";
  var ITER = 150000, RELOCK_MS = 5 * 60 * 1000, LONG_MS = 1500;
  var de = document.documentElement;

  // ---- storage helpers (never throw) ----
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } }
  function lsDel(k) { try { localStorage.removeItem(k); } catch (e) {} }
  function storageOk() { try { var t = "nk.pin.t"; localStorage.setItem(t, "1"); localStorage.removeItem(t); return true; } catch (e) { return false; } }
  function readRec() {
    try {
      var r = JSON.parse(lsGet(KEY));
      if (r && typeof r.salt === "string" && typeof r.hash === "string" && r.iter > 0) return r;
    } catch (e) {}
    return null;
  }

  // If we can't persist anything the lock can't work; stay out of the way rather than break the app.
  if (!storageOk()) return;

  // Hide everything except the lock until she has unlocked (runs before <body> exists).
  de.classList.add("nk-locked");
  var crit = document.createElement("style");
  crit.id = "nk-pin-critical";
  crit.textContent = "html.nk-locked,html.nk-locked body{background:#05060a}html.nk-locked body>*:not(#nk-pin-lock):not(#nk-pin-sheet){visibility:hidden!important}";
  (document.head || de).appendChild(crit);

  // ---- hashing: PBKDF2-SHA256 via WebCrypto, with a pure-JS fallback (same output) ----
  function b64(buf) { var b = new Uint8Array(buf), s = ""; for (var i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return btoa(s); }
  function unb64(s) { var d = atob(s), b = new Uint8Array(d.length); for (var i = 0; i < d.length; i++) b[i] = d.charCodeAt(i); return b; }
  function utf8(s) { var out = []; s = unescape(encodeURIComponent(s)); for (var i = 0; i < s.length; i++) out.push(s.charCodeAt(i)); return new Uint8Array(out); }

  var K = new Uint32Array(64), IV = new Uint32Array(8);
  (function () {
    var primes = [], n = 2;
    while (primes.length < 64) { var ok = true; for (var i = 0; i < primes.length; i++) if (n % primes[i] === 0) { ok = false; break; } if (ok) primes.push(n); n++; }
    for (var j = 0; j < 64; j++) K[j] = Math.floor((Math.pow(primes[j], 1 / 3) % 1) * 4294967296);
    for (var k = 0; k < 8; k++) IV[k] = Math.floor((Math.sqrt(primes[k]) % 1) * 4294967296);
  })();
  function rotr(x, n) { return (x >>> n) | (x << (32 - n)); }
  var Wbuf = new Uint32Array(64);
  function comp(h, w) {
    var W = Wbuf, i;
    for (i = 0; i < 16; i++) W[i] = w[i];
    for (i = 16; i < 64; i++) {
      var s0 = rotr(W[i - 15], 7) ^ rotr(W[i - 15], 18) ^ (W[i - 15] >>> 3);
      var s1 = rotr(W[i - 2], 17) ^ rotr(W[i - 2], 19) ^ (W[i - 2] >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) | 0;
    }
    var a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
    for (i = 0; i < 64; i++) {
      var S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25), ch = (e & f) ^ (~e & g);
      var t1 = (hh + S1 + ch + K[i] + W[i]) | 0;
      var S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22), mj = (a & b) ^ (a & c) ^ (b & c);
      var t2 = (S0 + mj) | 0;
      hh = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    return new Uint32Array([h[0] + a, h[1] + b, h[2] + c, h[3] + d, h[4] + e, h[5] + f, h[6] + g, h[7] + hh]);
  }
  // hash `bytes` continuing from `state`, where `prefix` bytes were already consumed
  function shaFrom(state, bytes, prefix) {
    var len = bytes.length, total = Math.ceil((len + 9) / 64) * 64, buf = new Uint8Array(total), i;
    buf.set(bytes); buf[len] = 0x80;
    var bits = (len + prefix) * 8;
    buf[total - 4] = (bits >>> 24) & 255; buf[total - 3] = (bits >>> 16) & 255; buf[total - 2] = (bits >>> 8) & 255; buf[total - 1] = bits & 255;
    var h = state, w = new Uint32Array(16);
    for (var o = 0; o < total; o += 64) {
      for (i = 0; i < 16; i++) w[i] = (buf[o + 4 * i] << 24) | (buf[o + 4 * i + 1] << 16) | (buf[o + 4 * i + 2] << 8) | buf[o + 4 * i + 3];
      h = comp(h, w);
    }
    return h;
  }
  function pbkdf2js(pw, salt, iter) {
    var key = new Uint8Array(64); key.set(pw); // PIN is 4 bytes, always < 64
    var ip = new Uint32Array(16), op = new Uint32Array(16), i;
    for (i = 0; i < 16; i++) {
      ip[i] = ((key[4 * i] ^ 0x36) << 24) | ((key[4 * i + 1] ^ 0x36) << 16) | ((key[4 * i + 2] ^ 0x36) << 8) | (key[4 * i + 3] ^ 0x36);
      op[i] = ((key[4 * i] ^ 0x5c) << 24) | ((key[4 * i + 1] ^ 0x5c) << 16) | ((key[4 * i + 2] ^ 0x5c) << 8) | (key[4 * i + 3] ^ 0x5c);
    }
    var is = comp(IV, ip), os = comp(IV, op);
    var msg = new Uint8Array(salt.length + 4); msg.set(salt); msg[salt.length + 3] = 1;
    var inner = shaFrom(is, msg, 64), u = outerBlock(os, inner), t = new Uint32Array(u), w = new Uint32Array(16);
    for (var n = 1; n < iter; n++) {
      for (i = 0; i < 8; i++) w[i] = u[i];
      w[8] = 0x80000000; for (i = 9; i < 15; i++) w[i] = 0; w[15] = (64 + 32) * 8;
      var inr = comp(is, w);
      for (i = 0; i < 8; i++) w[i] = inr[i];
      u = comp(os, w);
      for (i = 0; i < 8; i++) t[i] ^= u[i];
    }
    var out = new Uint8Array(32);
    for (i = 0; i < 8; i++) { out[4 * i] = t[i] >>> 24; out[4 * i + 1] = (t[i] >>> 16) & 255; out[4 * i + 2] = (t[i] >>> 8) & 255; out[4 * i + 3] = t[i] & 255; }
    return out;
    function outerBlock(ostate, ihash) {
      var ww = new Uint32Array(16); for (var q = 0; q < 8; q++) ww[q] = ihash[q];
      ww[8] = 0x80000000; ww[15] = (64 + 32) * 8;
      return comp(ostate, ww);
    }
  }
  function derive(pin, saltBytes, iter) {
    var pw = utf8(pin);
    var subtle = window.crypto && window.crypto.subtle;
    if (subtle && subtle.importKey && subtle.deriveBits) {
      return subtle.importKey("raw", pw, "PBKDF2", false, ["deriveBits"]).then(function (k) {
        return subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: saltBytes, iterations: iter }, k, 256);
      }).then(b64).catch(function () { return b64(pbkdf2js(pw, saltBytes, iter)); });
    }
    return new Promise(function (res) { setTimeout(function () { res(b64(pbkdf2js(pw, saltBytes, iter))); }, 30); });
  }
  function randomSalt() {
    var s = new Uint8Array(16);
    if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(s);
    else for (var i = 0; i < 16; i++) s[i] = Math.floor(Math.random() * 256);
    return s;
  }
  function savePin(pin) {
    var salt = randomSalt();
    return derive(pin, salt, ITER).then(function (h) {
      return lsSet(KEY, JSON.stringify({ salt: b64(salt), hash: h, iter: ITER }));
    });
  }
  function checkPin(pin) {
    var r = readRec();
    if (!r) return Promise.resolve(false);
    return derive(pin, unb64(r.salt), r.iter).then(function (h) {
      var d = h.length ^ r.hash.length;
      for (var i = 0; i < h.length && i < r.hash.length; i++) d |= h.charCodeAt(i) ^ r.hash.charCodeAt(i);
      return d === 0;
    });
  }

  // ---- gentle throttling: after 5 wrong tries wait 30s, doubling each further 5 (max 15 min) ----
  function tryState() { try { var t = JSON.parse(lsGet(TRY)); if (t && t.n >= 0) return t; } catch (e) {} return { n: 0, until: 0 }; }
  function waitLeft() { var t = tryState(), ms = (t.until || 0) - Date.now(); return ms > 0 ? ms : 0; }
  function noteWrong() {
    var t = tryState(); t.n = (t.n || 0) + 1;
    if (t.n >= 5 && t.n % 5 === 0) t.until = Date.now() + Math.min(30 * Math.pow(2, t.n / 5 - 1), 900) * 1000;
    lsSet(TRY, JSON.stringify(t));
  }
  function noteRight() { lsDel(TRY); }

  // ---- UI ----
  var lock, sheet, dotsEl, titleEl, subEl, padEl, cancelEl, noteEl, statusEl;
  var mode = "unlock", entry = "", first = "", busy = false, isLocked = true, waitTimer = null, hiddenAt = 0;

  var TEXT = {
    unlock: ["Welcome back, Narelle.", "Enter your PIN."],
    create1: ["Let's keep Keeper private.", "Choose a 4-digit PIN."],
    create2: ["Nearly there.", "Enter it once more to confirm."],
    cur: ["Change your PIN.", "Enter your current PIN."],
    new1: ["Choose a new PIN.", "Any 4 digits you'll remember."],
    new2: ["Once more.", "Enter your new PIN again to confirm."]
  };

  function build() {
    lock = document.createElement("div");
    lock.id = "nk-pin-lock"; lock.setAttribute("role", "dialog"); lock.setAttribute("aria-modal", "true"); lock.setAttribute("aria-labelledby", "nk-pin-title");
    lock.innerHTML =
      '<div class="nk-pin-col">' +
      '<img class="nk-pin-lotus" src="https://iili.io/ncJ3E7e.jpg" alt="" width="96" height="96" decoding="async">' +
      '<h1 id="nk-pin-title" class="nk-pin-title"></h1>' +
      '<p id="nk-pin-sub" class="nk-pin-sub" aria-live="polite"></p>' +
      '<div class="nk-pin-dots" id="nk-pin-dots" aria-hidden="true"><i></i><i></i><i></i><i></i></div>' +
      '<p id="nk-pin-status" class="nk-pin-sr" role="status" aria-live="polite"></p>' +
      '<p id="nk-pin-note" class="nk-pin-note" aria-live="polite"></p>' +
      '<div class="nk-pin-pad" id="nk-pin-pad"></div>' +
      '<button type="button" class="nk-pin-cancel" id="nk-pin-cancel" hidden>Cancel</button>' +
      '<p class="nk-pin-forgot" id="nk-pin-forgot">Forgotten your PIN? Please ask the person who set Keeper up for you — they can help.</p>' +
      '</div>';
    document.body.appendChild(lock);
    var lotus = lock.querySelector(".nk-pin-lotus");
    lotus.addEventListener("error", function () { lotus.hidden = true; });
    dotsEl = lock.querySelector("#nk-pin-dots"); titleEl = lock.querySelector("#nk-pin-title"); subEl = lock.querySelector("#nk-pin-sub");
    padEl = lock.querySelector("#nk-pin-pad"); cancelEl = lock.querySelector("#nk-pin-cancel"); noteEl = lock.querySelector("#nk-pin-note"); statusEl = lock.querySelector("#nk-pin-status");
    var keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "del"];
    keys.forEach(function (k) {
      if (k === "") { var sp = document.createElement("span"); sp.className = "nk-pin-gap"; padEl.appendChild(sp); return; }
      var b = document.createElement("button"); b.type = "button"; b.className = "nk-pin-key" + (k === "del" ? " nk-pin-del" : "");
      b.setAttribute("data-k", k);
      if (k === "del") { b.textContent = "\u232B"; b.setAttribute("aria-label", "Delete last digit"); } else { b.textContent = k; b.setAttribute("aria-label", k); }
      padEl.appendChild(b);
    });
    padEl.addEventListener("click", function (ev) {
      var b = ev.target.closest && ev.target.closest(".nk-pin-key"); if (!b) return;
      press(b.getAttribute("data-k"));
    });
    cancelEl.addEventListener("click", function () { if (changing()) closeChange(); });
    document.addEventListener("keydown", function (ev) {
      if (!lock || lock.hidden) return;
      if (/^[0-9]$/.test(ev.key)) { ev.preventDefault(); press(ev.key); }
      else if (ev.key === "Backspace") { ev.preventDefault(); press("del"); }
    });

    sheet = document.createElement("div");
    sheet.id = "nk-pin-sheet"; sheet.hidden = true; sheet.setAttribute("role", "dialog"); sheet.setAttribute("aria-modal", "true"); sheet.setAttribute("aria-labelledby", "nk-sheet-title");
    sheet.innerHTML = '<div class="nk-sheet-card"><h2 id="nk-sheet-title">Settings</h2>' +
      '<button type="button" class="nk-sheet-btn" id="nk-sheet-change">Change PIN</button>' +
      '<button type="button" class="nk-sheet-close" id="nk-sheet-close">Close</button></div>';
    document.body.appendChild(sheet);
    sheet.querySelector("#nk-sheet-close").addEventListener("click", function () { sheet.hidden = true; });
    sheet.addEventListener("click", function (ev) { if (ev.target === sheet) sheet.hidden = true; });
    sheet.querySelector("#nk-sheet-change").addEventListener("click", function () { sheet.hidden = true; startChange(); });

    wireEntryPoints();
  }

  function render() {
    var t = TEXT[mode]; titleEl.textContent = t[0]; subEl.textContent = t[1];
    var dots = dotsEl.children;
    for (var i = 0; i < 4; i++) dots[i].classList.toggle("on", i < entry.length);
    statusEl.textContent = entry.length + " of 4 digits";
    cancelEl.hidden = !changing();
    lock.querySelector("#nk-pin-forgot").hidden = mode !== "unlock" && mode !== "cur";
  }
  function changing() { return mode === "cur" || mode === "new1" || mode === "new2"; }
  function setNote(msg, cls) { noteEl.textContent = msg || ""; noteEl.className = "nk-pin-note" + (cls ? " " + cls : ""); }
  function shake() {
    dotsEl.classList.remove("nk-shake"); void dotsEl.offsetWidth; dotsEl.classList.add("nk-shake");
  }
  function setBusy(b) { busy = b; padEl.classList.toggle("is-busy", b); }

  function show(m) {
    mode = m; entry = ""; setNote(""); render();
    lock.hidden = false; isLocked = true; de.classList.add("nk-locked");
    applyWait();
  }
  function unlockApp() {
    isLocked = false; lock.hidden = true; de.classList.remove("nk-locked"); entry = "";
    var en = document.getElementById("btn-enter-today"), sp = document.getElementById("welcome-splash");
    try { if (en && sp && !sp.hidden) en.focus({ preventScroll: true }); } catch (e) {}
  }
  function lockNow() {
    if (!lock) return;
    sheet.hidden = true;
    show(readRec() ? "unlock" : "create1");
  }

  function applyWait() {
    clearInterval(waitTimer); waitTimer = null;
    if (mode !== "unlock" && mode !== "cur") { padEl.classList.remove("is-waiting"); return; }
    var left = waitLeft();
    if (!left) { padEl.classList.remove("is-waiting"); return; }
    padEl.classList.add("is-waiting"); entry = ""; render();
    function tick() {
      var l = waitLeft();
      if (!l) { clearInterval(waitTimer); waitTimer = null; padEl.classList.remove("is-waiting"); setNote("Thank you for waiting. You can try again now."); return; }
      var s = Math.ceil(l / 1000), txt = s >= 60 ? Math.ceil(s / 60) + (Math.ceil(s / 60) === 1 ? " minute" : " minutes") : s + " seconds";
      setNote("Let's pause for a moment. Try again in " + txt + ".", "is-pause");
    }
    tick(); waitTimer = setInterval(tick, 1000);
  }

  function press(k) {
    if (busy || padEl.classList.contains("is-waiting")) return;
    if (k === "del") { entry = entry.slice(0, -1); setNote(""); render(); return; }
    if (entry.length >= 4) return;
    entry += k; setNote(""); render();
    if (entry.length === 4) submit();
  }

  function wrong() {
    noteWrong(); entry = ""; setBusy(false); render();
    setNote("That's not quite it \u2014 try again.", "is-wrong"); shake();
    applyWait();
  }
  function submit() {
    var pin = entry;
    if (mode === "unlock" || mode === "cur") {
      setBusy(true); setNote("One moment\u2026");
      checkPin(pin).then(function (ok) {
        if (!ok) return wrong();
        noteRight(); setBusy(false);
        if (mode === "unlock") unlockApp(); else show("new1");
      });
    } else if (mode === "create1" || mode === "new1") {
      first = pin; var next = mode === "create1" ? "create2" : "new2";
      setTimeout(function () { show(next); }, 150);
    } else if (mode === "create2" || mode === "new2") {
      var creating = mode === "create2";
      if (pin !== first) {
        first = ""; entry = ""; render(); shake();
        setTimeout(function () { show(creating ? "create1" : "new1"); setNote("Those didn't match \u2014 let's try again.", "is-wrong"); }, 500);
        return;
      }
      setBusy(true); setNote("One moment\u2026");
      savePin(pin).then(function (saved) {
        first = ""; setBusy(false);
        if (!saved) { entry = ""; render(); setNote("I couldn't save your PIN on this phone. Please try again."); return; }
        noteRight();
        if (creating) { unlockApp(); }
        else { entry = ""; render(); setNote("Your PIN is changed, Narelle.", "is-ok"); setTimeout(function () { if (!isLocked) return; unlockApp(); }, 1400); }
      });
    }
  }

  function startChange() { first = ""; show("cur"); }
  function closeChange() { first = ""; unlockApp(); }

  // quiet long-press on the brand, plus a small quiet link on Today
  function wireEntryPoints() {
    var brand = document.querySelector(".brand");
    if (brand) {
      var tm = null, sx = 0, sy = 0;
      var stop = function () { clearTimeout(tm); tm = null; };
      brand.classList.add("nk-pin-brand");
      brand.addEventListener("pointerdown", function (ev) { sx = ev.clientX; sy = ev.clientY; stop(); tm = setTimeout(function () { tm = null; if (!isLocked) sheet.hidden = false; }, LONG_MS); });
      brand.addEventListener("pointermove", function (ev) { if (tm && (Math.abs(ev.clientX - sx) > 12 || Math.abs(ev.clientY - sy) > 12)) stop(); });
      ["pointerup", "pointercancel"].forEach(function (n) { brand.addEventListener(n, stop); });
      brand.addEventListener("contextmenu", function (ev) { ev.preventDefault(); });
    }
    var today = document.getElementById("panel-today");
    if (today) {
      var p = document.createElement("p"); p.className = "nk-pin-linkwrap";
      var a = document.createElement("button"); a.type = "button"; a.className = "nk-pin-link"; a.textContent = "PIN settings";
      a.addEventListener("click", function () { if (!isLocked) sheet.hidden = false; });
      p.appendChild(a); today.appendChild(p);
    }
  }

  // re-lock after the app has been hidden ~5 minutes
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "hidden") { hiddenAt = Date.now(); return; }
    if (hiddenAt && Date.now() - hiddenAt >= RELOCK_MS && (!isLocked || changing())) lockNow();
    hiddenAt = 0;
  });
  window.addEventListener("pagehide", function () { hiddenAt = Date.now(); });
  window.addEventListener("pageshow", function (ev) {
    if (ev.persisted) { if (hiddenAt && Date.now() - hiddenAt >= RELOCK_MS) lockNow(); else if (!hiddenAt) lockNow(); hiddenAt = 0; }
  });

  // The app's own SW registration waits for window "load", which has usually passed by the time
  // its chunks finish loading, so the offline cache never switched on. Register here (idempotent).
  try { if ("serviceWorker" in navigator) { var reg = function () { navigator.serviceWorker.register("sw.js").catch(function () {}); }; if (document.readyState === "complete") reg(); else window.addEventListener("load", reg); } } catch (e) {}

  function init() { build(); show(readRec() ? "unlock" : "create1"); }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();
