// The session record, kept in this browser only (localStorage "lwyl1").
// Shared by /start/ and the bar on the home page. Nothing in it is sent anywhere.
(function () {
  var KEY = "lwyl1", mem = null, blocked = false;
  function blank() { return { v: 1, ok: false, sessions: [], counts: [] }; }
  function valid(d) {
    var day = /^\d{4}-\d\d-\d\d$/;
    return !!d && d.v === 1 && Array.isArray(d.sessions) && Array.isArray(d.counts) && d.sessions.length < 5000 && d.counts.length < 5000 &&
      d.sessions.every(function (s) { return s && day.test(s.d) && (s.t === "full" || s.t === "short"); }) &&
      d.counts.every(function (c) { return c && day.test(c.d) && [c.chair, c.push].every(function (n) { return n === null || (Number.isInteger(n) && n >= 0 && n < 200); }); });
  }
  function load() {
    if (mem) return mem;
    try { var d = JSON.parse(localStorage.getItem(KEY)); mem = valid(d) ? d : blank(); }
    catch (e) { mem = blank(); }
    try { localStorage.setItem(KEY + "t", "1"); localStorage.removeItem(KEY + "t"); } catch (e) { blocked = true; }
    return mem;
  }
  function save(d) { mem = d; try { localStorage.setItem(KEY, JSON.stringify(d)); return true; } catch (e) { blocked = true; return false; } }
  function clear() { mem = blank(); try { localStorage.removeItem(KEY); } catch (e) { /* nothing stored */ } }
  // One equal plate for each finished session. Counts sessions, never kilograms.
  function rod(el, fresh) {
    var n = load().sessions.length, bar = el.querySelector(".rod"), txt = el.querySelector(".rod-n");
    bar.textContent = "";
    for (var i = 0; i < Math.min(n, 60); i++) { var p = document.createElement("i"); if (fresh && i === Math.min(n, 60) - 1) p.className = "new"; bar.appendChild(p); }
    txt.textContent = n === 0 ? "No sessions yet. Your first plate goes on when you finish one." : n + (n === 1 ? " session" : " sessions") + " done. Plates never come off.";
  }
  window.LWYL = { load: load, save: save, clear: clear, valid: valid, blank: blank, rod: rod, isBlocked: function () { load(); return blocked; } };
  var home = document.querySelector("[data-home-rod]");
  if (home && load().sessions.length) { home.hidden = false; rod(home); }
})();
