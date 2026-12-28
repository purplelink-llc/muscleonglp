// First-party counting (Lift While You Lose). No cookie, no visitor number, nothing made from an address, no third party.
//   window.mogTrack(type, detail)   one event; netlify/functions/track.mjs says what is kept of it
//   page use                        reading depth, and on the home and guides pages the KIND of thing clicked
// Nothing is sent with Do Not Track or Global Privacy Control on, or after "Do not count my visits" (/privacy/#count).
(function () {
  var ENDPOINT = "/.netlify/functions/track", FLAG = "lwyl-nocount", doc = document;

  function flagged() { try { return localStorage.getItem(FLAG) === "1"; } catch (e) { return false; } }
  function signal() {
    var d = navigator.doNotTrack || window.doNotTrack || navigator.msDoNotTrack;
    return d === "1" || d === "yes" || navigator.globalPrivacyControl === true;
  }
  function off() { return signal() || flagged(); }   // asked before every request, so the button works at once

  // The button on the privacy page.
  var btn = doc.querySelector("[data-nocount]"), say = doc.querySelector("[data-nocount-say]");
  function paint() {
    btn.textContent = flagged() ? "Count my visits again" : "Do not count my visits";
    say.textContent = signal() ? "Your browser asks sites not to track, so your visits are not counted here." :
      flagged() ? "Your visits from this browser are not counted." : "Your visits from this browser are counted.";
  }
  if (btn && say) {
    btn.hidden = false; paint();
    btn.addEventListener("click", function () {
      try { if (flagged()) localStorage.removeItem(FLAG); else localStorage.setItem(FLAG, "1"); paint(); }
      catch (e) { say.textContent = "This browser does not let the page save your choice. Turn on Global Privacy Control or Do Not Track in its settings instead."; }
    });
  }

  function from() {
    try { return doc.referrer ? new URL(doc.referrer).host : ""; } catch (e) { return ""; }
  }
  function utmSource() {
    try { return new URLSearchParams(location.search).get("utm_source") || ""; } catch (e) { return ""; }
  }
  function send(payload) {
    if (off()) return;
    try {
      var body = JSON.stringify(payload);
      if (navigator.sendBeacon) navigator.sendBeacon(ENDPOINT, new Blob([body], { type: "application/json" }));
      else fetch(ENDPOINT, { method: "POST", headers: { "Content-Type": "application/json" }, body: body, keepalive: true });
    } catch (e) { /* counting must never break the page */ }
  }

  window.mogTrack = function (type, detail) {
    var host = from(), inside = host === location.host;
    send({ t: type || "event", p: location.pathname, r: inside ? "" : host, u: utmSource(), m: detail || "", e: type === "pageview" && !inside ? 1 : 0 });
  };

  // Free guide downloads: <a data-free="creatine-glp1">.
  doc.addEventListener("click", function (e) {
    var a = e.target.closest && e.target.closest("a[data-free]");
    if (a) window.mogTrack("free_download", a.getAttribute("data-free"));
  });

  window.mogTrack("pageview");

  // Page use. The server adds these to weekly totals for three groups: the home page, the guides pages, all articles.
  // Never started on any other page, so the calculators, the strength check, the sessions, the survey, the email pages and
  // the download pages have none of it. Clicks are counted by kind only: no text, name, link, position or order.
  // Anything inside a form is ignored, and so is opening a question, which could say what a reader worries about.
  var path = location.pathname, use = path === "/" || /^\/guides\//.test(path) ? 2 : /^\/(learn|research|evidence)\//.test(path) ? 1 : 0;
  if (!use || off()) return;
  try {
    var acted = false, first = 1, depth = {}, fresh = [], kinds = {}, dead = 0, rage = 0, recent = [];
    var priceBox = null, priceMs = 0, priceAt = 0, priceSent = false, buySeen = 0;

    var onScroll = function () {
      var seen = 100 * Math.min(1, (window.scrollY + window.innerHeight) / Math.max(1, doc.documentElement.scrollHeight));
      [25, 50, 75, 100].forEach(function (m) { if (seen >= m - 1 && !depth[m]) { depth[m] = 1; fresh.push(m); } });
    };
    window.addEventListener("scroll", function () { acted = true; onScroll(); }, { passive: true });

    if (use === 2) {
      doc.addEventListener("click", function (e) {
        acted = true;
        var el = e.target;
        if (!el || !el.closest || el.closest("form, input, select, textarea, label, details")) return;
        var live = el.closest("a[href], button, video, [role=button]");
        var kind = el.closest("[data-checkout]") ? "buy" : live && live.closest("header, footer, nav") ? "menu" :
          !live ? "other" : live.tagName === "A" ? "link" : "button";
        kinds[kind] = (kinds[kind] || 0) + 1;
        if (!live && el.closest("img, svg, picture, figure, h1, h2, h3")) dead++;
        var t = Date.now();
        recent = recent.filter(function (c) { return t - c.t < 600 && Math.abs(c.x - e.clientX) < 40 && Math.abs(c.y - e.clientY) < 40; });
        recent.push({ t: t, x: e.clientX, y: e.clientY });
        if (recent.length === 3) rage++;
      }, { capture: true, passive: true });

      var buy = doc.querySelector("[data-checkout]");
      if (buy && "IntersectionObserver" in window) {
        priceBox = buy.parentElement;
        new IntersectionObserver(function (list) {
          var on = list[list.length - 1].isIntersecting;
          if (on) { buySeen = 1; if (!priceAt) priceAt = Date.now(); }
          else if (priceAt) { priceMs += Date.now() - priceAt; priceAt = 0; }
        }, { threshold: 0.5 }).observe(buy);
      }
    }

    // One batch each time the page is hidden, holding only what is new since the last one.
    doc.addEventListener("visibilitychange", function () {
      if (doc.visibilityState !== "hidden") { if (priceBox && buySeen) { var r = buy.getBoundingClientRect(); if (r.top < innerHeight && r.bottom > 0) priceAt = Date.now(); } return; }
      if (priceAt) { priceMs += Date.now() - priceAt; priceAt = 0; }
      if (!acted) return;                      // nobody scrolled or clicked: a preview, or a tab opened and left
      onScroll();
      var v = { n: first, s: fresh };
      if (use === 2) {
        v.k = kinds; v.d = dead; v.r = rage;
        if (buySeen && !priceSent) { v.b = 1; v.p = priceMs < 5e3 ? "lt5s" : priceMs < 15e3 ? "5to15s" : priceMs < 6e4 ? "15to60s" : "gt60s"; priceSent = true; }
      }
      if (first || fresh.length || Object.keys(kinds).length || v.b) send({ t: "use", p: path, v: v });
      first = 0; fresh = []; kinds = {}; dead = 0; rage = 0;
    });
  } catch (e) { /* the page works the same without it */ }
})();
