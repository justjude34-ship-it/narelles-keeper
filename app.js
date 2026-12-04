(function () {
  const NAME = "Narelle";
  const STORAGE_MEDS = "nk.meds.v2";
  const STORAGE_TAKEN = "nk.taken.v2";
  const STORAGE_APPTS = "nk.appts.v2";

  let meds = [];
  let taken = {};
  let appts = [];
  let recognition = null;
  let listening = false;
  let voicesReady = false;
  let araHistory = [];
  let araRequestId = 0;
  let araAudio = null;

  function load() {
    try { meds = JSON.parse(localStorage.getItem(STORAGE_MEDS) || "[]"); } catch (e) { meds = []; }
    try { taken = JSON.parse(localStorage.getItem(STORAGE_TAKEN) || "{}"); } catch (e) { taken = {}; }
    try { appts = JSON.parse(localStorage.getItem(STORAGE_APPTS) || "[]"); } catch (e) { appts = []; }
    const today = todayKey();
    Object.keys(taken).forEach(k => { if (k !== today) delete taken[k]; });
  }
  function saveMeds() { localStorage.setItem(STORAGE_MEDS, JSON.stringify(meds)); }
  function saveTaken() { localStorage.setItem(STORAGE_TAKEN, JSON.stringify(taken)); }
  function saveAppts() { localStorage.setItem(STORAGE_APPTS, JSON.stringify(appts)); }

  function todayKey() {
    const d = new Date();
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }
  function isTaken(id, time) {
    return !!(taken[todayKey()] || {})[id + "|" + time];
  }
  function setTaken(id, time, val) {
    const k = todayKey();
    taken[k] = taken[k] || {};
    const key = id + "|" + time;
    if (val) taken[k][key] = true; else delete taken[k][key];
    saveTaken();
  }

  function ensureVoices(cb) {
    if (!window.speechSynthesis) return cb(null);
    const v = speechSynthesis.getVoices();
    if (v.length) { voicesReady = true; return cb(v); }
    speechSynthesis.onvoiceschanged = function () {
      voicesReady = true;
      cb(speechSynthesis.getVoices());
    };
    setTimeout(() => cb(speechSynthesis.getVoices()), 400);
  }

  function pickVoice(voices) {
    if (!voices || !voices.length) return null;
    const prefer = /female|samantha|karen|moira|tessa|fiona|victoria|catherine|serena|zira|hazel|susan|lisa|amy|emma|joanna|salli|ivy|kimberly|kendra|olivia/i;
    const langs = ["en-AU", "en-GB", "en-US"];
    for (const lang of langs) {
      const match = voices.find(v => (v.lang || "").toLowerCase().startsWith(lang.toLowerCase()) && prefer.test(v.name || ""));
      if (match) return match;
    }
    for (const lang of langs) {
      const match = voices.find(v => (v.lang || "").toLowerCase().startsWith(lang.toLowerCase()));
      if (match) return match;
    }
    return voices[0];
  }

  function speak(text) {
    if (!text || !window.speechSynthesis) {
      setStatus("This phone can't speak yet \u2014 check Text-to-speech settings.");
      return;
    }
    try { speechSynthesis.resume(); } catch (e) {}
    ensureVoices(function (voices) {
      try { speechSynthesis.cancel(); } catch (e) {}
      const u = new SpeechSynthesisUtterance(text);
      u.rate = 0.9;
      u.pitch = 1.0;
      u.volume = 1;
      const voice = pickVoice(voices);
      if (voice) { u.voice = voice; u.lang = voice.lang || "en-AU"; }
      else u.lang = "en-AU";
      u.onstart = function () { setStatus("Ara is speaking\u2026"); };
      u.onend = function () { setStatus("Tap Talk to Ara, then speak."); };
      u.onerror = function (ev) {
        setStatus("Speech problem (" + (ev.error || "unknown") + ") \u2014 check volume and Text-to-speech.");
      };
      try {
        speechSynthesis.speak(u);
        setTimeout(function () {
          if (!speechSynthesis.speaking) {
            try { speechSynthesis.speak(u); } catch (e) {}
          }
        }, 250);
      } catch (e) {
        setStatus("Speech failed \u2014 check phone volume and Text-to-speech.");
      }
    });
  }

  function setStatus(msg) {
    const el = document.getElementById("ara-status");
    if (el) el.textContent = msg;
  }
  function showHeard(text) {
    const el = document.getElementById("ara-heard");
    if (!el) return;
    if (text) { el.textContent = 'You said: "' + text + '"'; el.hidden = false; }
    else el.hidden = true;
  }
  function showReply(text, opts) {
    const el = document.getElementById("ara-reply");
    if (!el) return;
    if (text) {
      el.textContent = text;
      el.hidden = false;
      if (!(opts && opts.silent)) speak(text);
    }
    else el.hidden = true;
  }

  function stopAraAudio() {
    if (araAudio) {
      try { araAudio.pause(); } catch (e) {}
      araAudio = null;
    }
  }

  function playAraAudio(b64, type, text) {
    stopAraAudio();
    try { if (window.speechSynthesis) speechSynthesis.cancel(); } catch (e) {}
    let a;
    try { a = new Audio("data:" + (type || "audio/mpeg") + ";base64," + b64); }
    catch (e) { speak(text); return; }
    araAudio = a;
    a.onplaying = function () { setStatus("Ara is speaking\u2026"); };
    a.onended = function () { if (araAudio === a) araAudio = null; setStatus("Tap Talk to Ara, then speak."); };
    a.onerror = function () { if (araAudio === a) { araAudio = null; speak(text); } };
    const p = a.play();
    if (p && p.catch) p.catch(function () { if (araAudio === a) { araAudio = null; speak(text); } });
  }

  function rememberTurn(role, text) {
    araHistory.push({ role: role, text: String(text || "").slice(0, 400) });
    if (araHistory.length > 6) araHistory = araHistory.slice(-6);
  }

  const ARA_OFFLINE_LINE = "I'm right here with you, Narelle. I can't think out loud just now, but I'm listening. You can still say \u201cwhat\u2019s next\u201d or \u201cI took \u2026\u201d.";

  // Free replies: everything that isn't a quick local command goes to /api/ara.
  // Always shows text. Plays Grok audio if returned, otherwise falls back to
  // speak() exactly as local replies do. Offline or on any error, a gentle local line.
  function askAra(text) {
    const myId = ++araRequestId;
    if (typeof navigator !== "undefined" && navigator.onLine === false || !window.fetch) {
      showReply(ARA_OFFLINE_LINE);
      return;
    }
    setStatus("Ara is thinking\u2026");
    const ctrl = window.AbortController ? new AbortController() : null;
    const timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, 25000);
    fetch("/api/ara", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      cache: "no-store",
      signal: ctrl ? ctrl.signal : undefined,
      body: JSON.stringify({ text: text, history: araHistory, hour: new Date().getHours(), wantAudio: true })
    }).then(function (r) {
      if (!r.ok) throw new Error("status " + r.status);
      return r.json();
    }).then(function (data) {
      clearTimeout(timer);
      if (myId !== araRequestId) return;
      const reply = (data && typeof data.text === "string" && data.text.trim()) || ARA_OFFLINE_LINE;
      setStatus("Tap Talk to Ara, then speak.");
      if (data && data.ok) { rememberTurn("narelle", text); rememberTurn("ara", reply); }
      if (data && data.audio) {
        showReply(reply, { silent: true });
        playAraAudio(data.audio, data.audioType, reply);
      } else {
        showReply(reply);
      }
    }).catch(function () {
      clearTimeout(timer);
      if (myId !== araRequestId) return;
      setStatus("Tap Talk to Ara, then speak.");
      showReply(ARA_OFFLINE_LINE);
    });
  }

  function startListening() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { setStatus("Voice input isn't available in this browser."); return; }
    if (listening) { stopListening(); return; }

    recognition = new SR();
    recognition.lang = "en-AU";
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;
    recognition.continuous = false;

    recognition.onstart = function () {
      listening = true;
      setStatus("I'm listening \u2014 speak when you're ready.");
      document.getElementById("btn-talk").textContent = "Listening\u2026 tap to stop";
    };
    recognition.onresult = function (e) {
      const text = (e.results[0] && e.results[0][0] && e.results[0][0].transcript) || "";
      listening = false;
      document.getElementById("btn-talk").textContent = "Talk to Ara";
      showHeard(text);
      handleSpeech(text);
    };
    recognition.onerror = function (e) {
      listening = false;
      document.getElementById("btn-talk").textContent = "Talk to Ara";
      if (e.error === "not-allowed") setStatus("Microphone permission is blocked. Check site settings.");
      else setStatus("I couldn't catch that. Tap Talk to Ara and try again.");
    };
    recognition.onend = function () {
      listening = false;
      document.getElementById("btn-talk").textContent = "Talk to Ara";
    };

    try { recognition.start(); } catch (e) { setStatus("Couldn't start listening."); }
  }
  function stopListening() {
    if (recognition) try { recognition.stop(); } catch (e) {}
    listening = false;
    document.getElementById("btn-talk").textContent = "Talk to Ara";
  }

  function handleSpeech(raw) {
    const text = (raw || "").trim();
    if (!text) { showReply("I didn't quite catch that."); return; }
    const lower = text.toLowerCase();

    if (/(go to|open|show).*(medicine|meds)/.test(lower) || /^(medicines|meds)$/.test(lower)) {
      showPanel("medicines");
      showReply("Opening Medicines.");
      return;
    }
    if (/(go to|open|show).*(appointment|doctor)/.test(lower) || /^appointments$/.test(lower)) {
      showPanel("appointments");
      showReply("Opening Appointments.");
      return;
    }
    if (/(go to|open|show).*(rosie|dog)/.test(lower) || /^(rosie|dog)$/.test(lower)) {
      showPanel("rosie");
      showReply("Here's Rosie's corner.");
      return;
    }
    if (/(go to|open|show).*(today|home)/.test(lower)) {
      showPanel("today");
      showReply("Back to Today.");
      return;
    }

    if (/what.?s next|whats next|next medicine|next appointment|what do i have|anything due/.test(lower)) {
      showReply(buildNextSummary());
      return;
    }

    // Short utterances count as "simple"; longer ones go to Ara so she can really listen.
    const words = lower.split(/\s+/).filter(Boolean).length;
    const short = words <= 6;

    if (/(took|taken|mark|ticked|done)/.test(lower)) {
      const reply = tryMarkTaken(lower);
      if (reply) { showReply(reply); return; }
      if (short || /(mark|took|taken|ticked)/.test(lower) && /(medicine|meds|tablet|pill|dose)/.test(lower)) {
        showReply('I can mark a dose if you say the medicine name, like "I took vitamin D".');
        return;
      }
    }

    if (short) {
      if (/thank/.test(lower)) { showReply("You're so welcome, Narelle. I'm here with you."); return; }
      if (/(hurt|pain)/.test(lower)) { showReply("I'm sorry you're hurting. Rest when you need to \u2014 I'm right here."); return; }
      if (/(tired|sad|lonely|worried|anxious)/.test(lower)) { showReply("That sounds hard. You're not alone \u2014 Ara is with you."); return; }
      if (/(hello|hi ara|good morning|good afternoon|good evening)/.test(lower)) {
        showReply("Hello, Narelle. It's lovely to hear you. How can I help?");
        return;
      }
    }

    askAra(text);
  }

  function tryMarkTaken(lower) {
    for (const m of meds) {
      if (m.name && lower.indexOf(m.name.toLowerCase()) !== -1) {
        const times = (m.times || []).filter(t => !isTaken(m.id, t));
        if (!times.length) return m.name + " is already marked taken for today.";
        const now = new Date().getHours() * 60 + new Date().getMinutes();
        times.sort((a, b) => Math.abs(timeToMins(a) - now) - Math.abs(timeToMins(b) - now));
        const t = times[0];
        setTaken(m.id, t, true);
        renderToday();
        return "Marked " + m.name + " at " + formatTime(t) + " as taken. Well done.";
      }
    }
    return null;
  }

  function buildNextSummary() {
    const parts = [];
    const nextMed = getNextMed();
    if (!meds.length) parts.push("You haven't added any medicines yet.");
    else if (nextMed) parts.push((nextMed.past ? "Still due: " : "Next medicine: ") + nextMed.med.name + " at " + formatTime(nextMed.time) + ".");
    else parts.push("All medicines for today are done. Lovely.");

    const nextAppt = getNextAppt();
    if (!appts.length) parts.push("No appointments booked.");
    else if (nextAppt) parts.push("Next appointment: " + (nextAppt.doctor || "your appointment") + " on " + formatDate(nextAppt.date) + " at " + formatTime(nextAppt.time) + ".");
    else parts.push("No upcoming appointments.");

    return parts.join(" ");
  }

  function timeToMins(t) {
    const [h, m] = (t || "00:00").split(":");
    return parseInt(h, 10) * 60 + parseInt(m, 10);
  }
  function formatTime(t) {
    if (!t) return "";
    let [h, m] = t.split(":");
    h = parseInt(h, 10);
    const ap = h >= 12 ? "pm" : "am";
    h = h % 12 || 12;
    return h + ":" + m + " " + ap;
  }
  function formatDate(d) {
    if (!d) return "";
    const today = todayKey();
    const tomorrow = new Date(); tomorrow.setDate(tomorrow.getDate() + 1);
    const tom = tomorrow.getFullYear() + "-" + String(tomorrow.getMonth() + 1).padStart(2, "0") + "-" + String(tomorrow.getDate()).padStart(2, "0");
    if (d === today) return "Today";
    if (d === tom) return "Tomorrow";
    try { return new Date(d + "T00:00").toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" }); }
    catch (e) { return d; }
  }

  function getNextMed() {
    const now = new Date().getHours() * 60 + new Date().getMinutes();
    const due = [];
    meds.forEach(m => {
      (m.times || []).forEach(t => {
        if (isTaken(m.id, t)) return;
        const mins = timeToMins(t);
        due.push({ med: m, time: t, mins, past: mins < now });
      });
    });
    due.sort((a, b) => a.past !== b.past ? (a.past ? 1 : -1) : a.mins - b.mins);
    return due[0] || null;
  }
  function getNextAppt() {
    const now = Date.now();
    const future = appts
      .map(a => ({ ...a, ts: new Date(a.date + "T" + (a.time || "00:00")).getTime() }))
      .filter(a => a.ts >= now)
      .sort((a, b) => a.ts - b.ts);
    return future[0] || null;
  }

  function renderToday() {
    const nm = document.getElementById("next-med");
    const na = document.getElementById("next-appt");
    const nextM = getNextMed();
    if (!meds.length) nm.textContent = "No medicines yet";
    else if (nextM) nm.textContent = (nextM.past ? "Still due \u00b7 " : "Next \u00b7 ") + nextM.med.name + " at " + formatTime(nextM.time);
    else nm.textContent = "All done for today";

    const nextA = getNextAppt();
    if (!appts.length) na.textContent = "Nothing booked yet";
    else if (nextA) na.textContent = formatDate(nextA.date) + " \u00b7 " + formatTime(nextA.time) + (nextA.doctor ? " \u00b7 " + nextA.doctor : "");
    else na.textContent = "No upcoming appointments";

    const h = new Date().getHours();
    const greet = h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
    document.getElementById("greeting").textContent = greet + ", " + NAME + " \u2014 it's Ara";
  }

  function renderMeds() {
    const list = document.getElementById("med-list");
    list.innerHTML = "";
    if (!meds.length) {
      list.innerHTML = '<li class="empty">No medicines yet. Tap Add medicine.</li>';
      return;
    }
    meds.forEach(m => {
      const li = document.createElement("li");
      const times = (m.times || []).map(t => formatTime(t) + (isTaken(m.id, t) ? " \u2713" : "")).join(", ");
      li.innerHTML = '<div><strong>' + escapeHtml(m.name) + '</strong><br><small>' + escapeHtml(m.dose || "") + (times ? " \u00b7 " + times : "") + '</small></div>';
      const btns = document.createElement("div");
      const edit = document.createElement("button");
      edit.className = "btn btn-ghost";
      edit.textContent = "Edit";
      edit.onclick = () => openMedForm(m);
      const del = document.createElement("button");
      del.className = "btn btn-ghost";
      del.textContent = "Remove";
      del.onclick = () => { if (confirm("Remove " + m.name + "?")) { meds = meds.filter(x => x.id !== m.id); saveMeds(); renderMeds(); renderToday(); } };
      btns.appendChild(edit);
      btns.appendChild(del);
      li.appendChild(btns);
      list.appendChild(li);
    });
  }

  function renderAppts() {
    const list = document.getElementById("appt-list");
    list.innerHTML = "";
    if (!appts.length) {
      list.innerHTML = '<li class="empty">No appointments yet.</li>';
      return;
    }
    appts.slice().sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time)).forEach(a => {
      const li = document.createElement("li");
      li.innerHTML = '<div><strong>' + escapeHtml(a.doctor || "Appointment") + '</strong><br><small>' + formatDate(a.date) + " \u00b7 " + formatTime(a.time) + (a.place ? " \u00b7 " + escapeHtml(a.place) : "") + '</small></div>';
      const btns = document.createElement("div");
      const edit = document.createElement("button");
      edit.className = "btn btn-ghost";
      edit.textContent = "Edit";
      edit.onclick = () => openApptForm(a);
      const del = document.createElement("button");
      del.className = "btn btn-ghost";
      del.textContent = "Remove";
      del.onclick = () => { if (confirm("Remove this appointment?")) { appts = appts.filter(x => x.id !== a.id); saveAppts(); renderAppts(); renderToday(); } };
      btns.appendChild(edit);
      btns.appendChild(del);
      li.appendChild(btns);
      list.appendChild(li);
    });
  }

  function escapeHtml(s) {
    return String(s || "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function showPanel(name) {
    document.querySelectorAll(".panel").forEach(p => {
      const on = p.id === "panel-" + name;
      p.hidden = !on;
      p.classList.toggle("is-active", on);
    });
    document.querySelectorAll(".dock-btn").forEach(b => {
      b.classList.toggle("is-active", b.dataset.panel === name);
    });
    if (name === "medicines") renderMeds();
    if (name === "appointments") renderAppts();
  }

  function openModal(title, html, onSave) {
    document.getElementById("modal-title").textContent = title;
    const form = document.getElementById("modal-form");
    form.innerHTML = html;
    form.onsubmit = function (e) {
      e.preventDefault();
      onSave(new FormData(form));
      closeModal();
    };
    document.getElementById("modal").hidden = false;
  }
  function closeModal() { document.getElementById("modal").hidden = true; }

  function openMedForm(existing) {
    const times = (existing && existing.times && existing.times[0]) || "08:00";
    openModal(existing ? "Edit medicine" : "Add medicine", `
      <div class="field"><label>Name</label><input name="name" required value="${existing ? escapeHtml(existing.name) : ""}" /></div>
      <div class="field"><label>Dose</label><input name="dose" value="${existing ? escapeHtml(existing.dose || "") : ""}" /></div>
      <div class="field"><label>Time</label><input name="time" type="time" required value="${times}" /></div>
    `, function (fd) {
      const name = fd.get("name").trim();
      const dose = fd.get("dose").trim();
      const time = fd.get("time");
      if (!name || !time) return;
      if (existing) {
        existing.name = name; existing.dose = dose; existing.times = [time];
      } else {
        meds.push({ id: "m" + Date.now(), name, dose, times: [time] });
      }
      saveMeds();
      renderMeds();
      renderToday();
    });
  }

  function openApptForm(existing) {
    openModal(existing ? "Edit appointment" : "Add appointment", `
      <div class="field"><label>Date</label><input name="date" type="date" required value="${existing ? existing.date : ""}" /></div>
      <div class="field"><label>Time</label><input name="time" type="time" required value="${existing ? existing.time : ""}" /></div>
      <div class="field"><label>Doctor / who</label><input name="doctor" required value="${existing ? escapeHtml(existing.doctor || "") : ""}" /></div>
      <div class="field"><label>Place</label><input name="place" value="${existing ? escapeHtml(existing.place || "") : ""}" /></div>
    `, function (fd) {
      const date = fd.get("date");
      const time = fd.get("time");
      const doctor = fd.get("doctor").trim();
      const place = fd.get("place").trim();
      if (!date || !time || !doctor) return;
      if (existing) {
        existing.date = date; existing.time = time; existing.doctor = doctor; existing.place = place;
      } else {
        appts.push({ id: "a" + Date.now(), date, time, doctor, place });
      }
      saveAppts();
      renderAppts();
      renderToday();
    });
  }

  function init() {
    load();
    renderToday();

    document.querySelectorAll(".dock-btn").forEach(b => {
      b.addEventListener("click", () => showPanel(b.dataset.panel));
    });
    document.getElementById("btn-talk").addEventListener("click", function () {
      stopAraAudio();
      speak("Hello, Narelle. I'm listening.");
      startListening();
    });
    const testBtn = document.getElementById("btn-test-voice");
    if (testBtn) testBtn.addEventListener("click", function () {
      speak("Hello Narelle. This is Ara. Can you hear me?");
    });
    document.getElementById("btn-add-med").addEventListener("click", () => openMedForm(null));
    document.getElementById("btn-add-appt").addEventListener("click", () => openApptForm(null));
    const qm = document.getElementById("btn-quick-med");
    if (qm) qm.addEventListener("click", () => { showPanel("medicines"); openMedForm(null); });
    const qa = document.getElementById("btn-quick-appt");
    if (qa) qa.addEventListener("click", () => { showPanel("appointments"); openApptForm(null); });
    document.getElementById("modal-cancel").addEventListener("click", closeModal);

    ensureVoices(() => {});
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
