// /start/: the safety check, the session, the bar and the repeat count.
(function () {
  var S = window.LWYL, $ = function (id) { return document.getElementById(id); };
  if (!S || !$("session")) return;
  var type = "full", started = false, ended = false;
  var moves = Array.prototype.slice.call(document.querySelectorAll(".move"));
  function track(t, m) { if (window.mogTrack) window.mogTrack(t, m); }
  function today() { var d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); }
  function days(a, b) { return Math.round((Date.parse(b) - Date.parse(a)) / 864e5); }
  function nice(d) { return new Date(d + "T12:00:00").toLocaleDateString(undefined, { day: "numeric", month: "long" }); }

  // Weeks count sessions, not dates, so a missed week costs nothing.
  function plan() {
    var full = S.load().sessions.filter(function (s) { return s.t === "full"; }).length;
    return Math.min(4, Math.floor(full / 2) + 1);
  }
  var TARGET = { 1: [1, "8"], 2: [2, "8"], 3: [2, "8 to 12"], 4: [2, "8 to 12"] };

  function paint() {
    var w = plan(), sets = type === "short" ? 1 : TARGET[w][0], reps = type === "short" ? "8" : TARGET[w][1];
    moves.forEach(function (m) {
      m.hidden = type === "short" && !m.hasAttribute("data-short");
      var box = m.querySelector(".sets"); box.textContent = "";
      for (var i = 1; i <= sets; i++) {
        var b = document.createElement("button");
        b.type = "button"; b.setAttribute("aria-pressed", "false");
        b.textContent = "Set " + i + ": " + reps + (m.dataset.side ? " each side" : "");
        b.addEventListener("click", tap); box.appendChild(b);
      }
    });
    $("now").textContent = type === "short" ? "Short session: three moves, one easy set of each." :
      "Stage " + w + " of 4: " + sets + (sets === 1 ? " set" : " sets") + " of " + reps + " for each move." + (w === 4 ? " When 12 feels easy, use the harder version." : "");
    var past = S.load().sessions, last = past[past.length - 1];
    if (last && last.d === today()) $("now").textContent += " You already finished a session today, so rest is the better choice.";
    $("finish-note").textContent = "";
  }
  function tap() {
    this.setAttribute("aria-pressed", this.getAttribute("aria-pressed") === "true" ? "false" : "true");
    if (!started) { started = true; track("session_start", type); }
  }
  // The furthest move with a set ticked, 1 to 5. Only this number is sent, never which sets or how many.
  function far() { return moves.reduce(function (n, m, i) { return m.querySelector('[aria-pressed="true"]') ? i + 1 : n; }, 0); }
  function leave() { if (started && !ended && far()) { ended = true; track("session_leave", type + "|" + far()); } }
  window.addEventListener("pagehide", leave);

  function choose(t) {
    leave(); type = t; started = ended = false; $("session").hidden = false; $("done").hidden = true; $("resting").hidden = true; paint();
    $("session-h").focus(); $("session-h").scrollIntoView();
  }

  function refresh(fresh) {
    var d = S.load(); S.rod($("bar"), fresh);
    $("blocked").hidden = !S.isBlocked();
    var last = d.sessions[d.sessions.length - 1];
    $("last").textContent = last ? "Last session: " + nice(last.d) + "." : "";
    $("ok").checked = false; gate();   // asked again on every visit: the box is about today
    var c = d.counts, out = $("trend"); out.textContent = "";
    c.slice(-6).forEach(function (r) {
      var tr = document.createElement("tr");
      [["Date", nice(r.d)], ["Chair stands", r.chair === null ? "not done" : r.chair], ["Wall push-ups", r.push === null ? "not done" : r.push]].forEach(function (v) {
        var td = document.createElement("td"); td.dataset.l = v[0]; td.textContent = v[1]; tr.appendChild(td);
      });
      out.appendChild(tr);
    });
    $("trend-box").hidden = !c.length;
    var msg = "";
    if (c.length > 1) {
      var a = c[c.length - 2], b = c[c.length - 1], down = ["chair", "push"].filter(function (k) { return a[k] !== null && b[k] !== null && b[k] < a[k]; }).length;
      msg = down === 0 ? "Neither count fell since last time. Keep going." :
        "A count is lower than last time. One low day is common after bad sleep, little food or a sick week. Repeat it in a week with the same chair and the same distance from the wall. If everyday things such as stairs are getting harder too, tell your prescriber.";
    }
    $("trend-say").textContent = msg;
  }
  function gate() { var on = $("ok").checked; $("gate-note").hidden = on; ["go-full", "go-short", "go-count", "timer"].forEach(function (i) { $(i).disabled = !on; }); if (!on) { $("session").hidden = true; $("count-form").hidden = true; } }

  $("ok").addEventListener("change", function () { var d = S.load(); d.ok = this.checked; S.save(d); gate(); });
  $("go-full").addEventListener("click", function () { choose("full"); });
  $("go-short").addEventListener("click", function () { choose("short"); });
  $("go-rest").addEventListener("click", function () { $("session").hidden = true; $("done").hidden = true; $("resting").hidden = false; $("resting").focus(); track("session_rest", ""); });

  $("finish").addEventListener("click", function () {
    var vis = moves.filter(function (m) { return !m.hidden; }), n = 0;
    vis.forEach(function (m) { n += m.querySelectorAll('[aria-pressed="true"]').length; });
    if (!n) { $("finish-note").textContent = "Tap at least one set you finished, then press this again."; return; }
    var d = S.load(), first = d.sessions[0], day = today();
    // For the weekly totals: "first" for the first finish in this browser, "back-14" once, for the first return on another
    // day within 14 days, with how many calendar weeks ago the first one was (0 to 2). Every later one says "again".
    function week(x) { return Math.floor((Date.parse(x) / 864e5 + 3) / 7); }
    var before = d.sessions.some(function (s) { return first && s.d !== first.d; });
    var back = !first ? "first" : first.d === day ? "same-day" : before ? "again" : days(first.d, day) <= 14 ? "back-14" : "back-later";
    var ago = first ? week(day) - week(first.d) : 0;
    ended = true;
    d.sessions.push({ d: day, t: type }); S.save(d); track("session_finish", [type, back, ago, far()].join("|"));
    $("session").hidden = true; $("done").hidden = false; refresh(true); $("done-h").focus(); $("done").scrollIntoView();
  });

  $("go-count").addEventListener("click", function () { $("count-form").hidden = false; $("c-chair").focus(); });
  $("count-form").addEventListener("submit", function (e) {
    e.preventDefault();
    function val(id) { var v = $(id).value.trim(); return v === "" ? null : Number(v); }
    var r = { d: today(), chair: val("c-chair"), push: val("c-push") }, d = S.load();
    var bad = [r.chair, r.push].some(function (n) { return n !== null && !(Number.isInteger(n) && n >= 0 && n < 200); });
    if (bad || (r.chair === null && r.push === null)) { $("count-err").textContent = "Enter at least one whole number from 0 to 199."; $("count-err").hidden = false; return; }
    $("count-err").hidden = true;
    d.counts = d.counts.filter(function (c) { return c.d !== r.d; }); d.counts.push(r); S.save(d);
    track("count_saved", d.counts.length > 1 ? "repeat" : "first"); $("count-form").hidden = true; this.reset(); refresh(); $("trend-box").focus();
  });
  var tick = 0;
  $("timer").addEventListener("click", function () {
    var b = this, t = 33; if (tick) { clearInterval(tick); tick = 0; b.textContent = "Start the 30-second timer"; $("timer-say").textContent = ""; return; }
    function show() { b.textContent = t > 30 ? "Ready in " + (t - 30) : t > 0 ? t + " seconds left" : "Start the 30-second timer"; if (t === 30) $("timer-say").textContent = "Go"; if (t <= 0) { clearInterval(tick); tick = 0; $("timer-say").textContent = "Time. Stop and write down your count."; } t--; }
    show(); tick = setInterval(show, 1000);
  });

  $("save-file").addEventListener("click", function () {
    var a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([JSON.stringify(S.load())], { type: "application/json" }));
    a.download = "lift-while-you-lose-record.json"; a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000); $("rec-say").textContent = "Saved to your downloads.";
  });
  $("load-file").addEventListener("change", function () {
    var f = this.files[0]; if (!f) return;
    f.text().then(function (t) { var d = JSON.parse(t); if (!S.valid(d)) throw 0; S.save({ v: 1, ok: false, sessions: d.sessions, counts: d.counts }); refresh(); $("rec-say").textContent = "Record loaded. Please confirm the check at the top again."; })
      .catch(function () { $("rec-say").textContent = "That file is not a record from this page. Nothing changed."; });
    this.value = "";
  });
  var sure = 0;
  $("wipe").addEventListener("click", function () {
    var b = this; if (!sure) { b.textContent = "Press again to delete it for good"; sure = setTimeout(function () { sure = 0; b.textContent = "Delete my record"; }, 5000); return; }
    clearTimeout(sure); sure = 0; S.clear(); b.textContent = "Delete my record"; $("session").hidden = true; $("done").hidden = true; refresh(); $("rec-say").textContent = "Deleted from this browser.";
  });
  $("print").addEventListener("click", function () { type = "full"; $("session").hidden = false; paint(); window.print(); });
  // Printing shows the session on paper only; on screen it stays behind the safety check.
  window.addEventListener("afterprint", gate);
  $("needs-js").hidden = false; refresh();
})();
