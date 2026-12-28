// Shared calculator enhancements, loaded on every calculator page BEFORE that
// page's own calc.js (plain <script>, not defer). It changes no arithmetic.
//
// 1. Segmented choices. A <select> with a few short options (lb/kg, in/cm,
//    Female/Male, 3/4/5 meals) becomes a row of buttons: one tap instead of
//    open-scroll-tap, and every choice is visible. The <select> stays in the
//    form as the source of truth and is only hidden, so calc.js keeps reading
//    it. A button sets its value and dispatches a bubbling "change" from the
//    select itself, so calc.js's unit conversion (which checks e.target.id)
//    runs exactly as it did for a real select.
//
// 2. Shared numbers. Weight, height and so on are remembered in this tab's
//    sessionStorage, so the next calculator opens with them. They are never put
//    in a URL. A button prints the results for an appointment.
(function () {
  var form = document.getElementById("calc");
  if (!form) return;
  var tool = (location.pathname.split("/")[1] || "calc").replace(/-calculator$/, "");

  function fields() {
    return Array.prototype.filter.call(form.elements, function (el) {
      return el.name && (el.tagName === "SELECT" || (el.tagName === "INPUT" && el.type !== "email"));
    });
  }

  // ---- 2a. Restore what another calculator remembered in this tab (runs first,
  // before calc.js seeds). Links shared before 2026-12-28 carry numbers in the
  // query string: use them once, then take them out of the address bar.
  var params = new URLSearchParams(location.search);
  if (fields().some(function (el) { return params.has(el.name); })) {
    try { history.replaceState(null, "", location.pathname); } catch (e) { /* sandboxed */ }
  } else {
    try { params = new URLSearchParams(JSON.parse(sessionStorage.getItem("lwyl-calc") || "{}")); } catch (e) { /* storage blocked */ }
  }
  var restored = false;
  fields().forEach(function (el) {
    if (!params.has(el.name)) return;
    var v = params.get(el.name).slice(0, 24);
    if (el.tagName === "SELECT") {
      if (Array.prototype.some.call(el.options, function (o) { return o.value === v; })) { el.value = v; restored = true; }
    } else if (/^-?\d*\.?\d+$/.test(v)) {
      el.value = v; restored = true;
    }
  });
  if (restored) {
    document.addEventListener("DOMContentLoaded", function () {
      Array.prototype.forEach.call(document.querySelectorAll(".calc-example-note"), function (n) { n.hidden = true; });
    });
  }

  // ---- 1. Segmented choices.
  function shortEnough(sel) {
    var n = sel.options.length;
    if (n < 2 || n > 5) return false;
    var total = 0;
    for (var i = 0; i < n; i++) {
      var t = sel.options[i].textContent.trim();
      if (t.length > 12) return false;
      total += t.length;
    }
    return total <= 32;
  }

  // "3 meals / 4 meals / 5 meals" shows as "3 / 4 / 5": the label already says
  // "Meals per day", and the shared word is what overflowed a phone-width row.
  function sharedSuffix(sel) {
    var words = Array.prototype.map.call(sel.options, function (o) { return o.textContent.trim().split(/\s+/); });
    var last = words[0].length > 1 ? words[0][words[0].length - 1] : null;
    return last && words.every(function (w) { return w.length > 1 && w[w.length - 1] === last; }) ? " " + last : "";
  }

  Array.prototype.forEach.call(form.querySelectorAll("select"), function (sel) {
    if (!shortEnough(sel)) return;
    var suffix = sharedSuffix(sel);
    var label = form.querySelector('label[for="' + sel.id + '"]');
    var group = document.createElement("div");
    group.className = "seg";
    group.setAttribute("role", "radiogroup");
    if (label) {
      if (!label.id) label.id = sel.id + "Label";
      group.setAttribute("aria-labelledby", label.id);
      // The label pointed at the hidden select; point a click at the group instead.
      label.addEventListener("click", function (e) {
        e.preventDefault();
        var on = group.querySelector('[aria-checked="true"]');
        if (on) on.focus();
      });
    } else {
      group.setAttribute("aria-label", sel.id === "heightUnit" || sel.id === "weightUnit" ? "Unit" : sel.name);
    }
    var buttons = Array.prototype.map.call(sel.options, function (opt) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "seg-b";
      b.setAttribute("role", "radio");
      var text = opt.textContent.trim();
      b.textContent = suffix ? text.slice(0, -suffix.length) : text;
      if (suffix) b.setAttribute("aria-label", text);
      b.dataset.value = opt.value;
      b.addEventListener("click", function () { choose(opt.value, true); });
      group.appendChild(b);
      return b;
    });
    function sync() {
      buttons.forEach(function (b) {
        var on = b.dataset.value === sel.value;
        b.setAttribute("aria-checked", on ? "true" : "false");
        b.tabIndex = on ? 0 : -1;
      });
    }
    function choose(v, fire) {
      if (sel.value === v) return;
      sel.value = v;
      sync();
      if (fire) sel.dispatchEvent(new Event("change", { bubbles: true }));
    }
    // Arrow keys move the choice, as in a native radio group.
    group.addEventListener("keydown", function (e) {
      var i = sel.selectedIndex, n = sel.options.length;
      if (e.key === "ArrowRight" || e.key === "ArrowDown") i = (i + 1) % n;
      else if (e.key === "ArrowLeft" || e.key === "ArrowUp") i = (i - 1 + n) % n;
      else return;
      e.preventDefault();
      choose(sel.options[i].value, true);
      buttons[i].focus();
    });
    // calc.js may set the select itself (seeding, resets); keep the buttons honest.
    sel.addEventListener("change", sync);
    sync();
    sel.hidden = true;
    sel.setAttribute("aria-hidden", "true");
    sel.tabIndex = -1;
    sel.parentNode.insertBefore(group, sel.nextSibling);
    // Runs again after calc.js seeds, which happens after this script.
    document.addEventListener("DOMContentLoaded", sync);
  });

  // ---- 2b. Carry shared numbers to the other calculators. They stay in this
  // tab's sessionStorage and never go into a URL: a query string with someone's
  // weight and medicine would reach the ad script, the server log and any
  // "Referer" header. (Until 2026-12-28 this file wrote them to the address bar.)
  var SHARED = ["sex", "age", "height", "heightUnit", "weight", "weightUnit", "goal", "med"];
  function remember() {
    try {
      var o = JSON.parse(sessionStorage.getItem("lwyl-calc") || "{}");
      fields().forEach(function (el) { if (SHARED.indexOf(el.name) >= 0 && el.value !== "") o[el.name] = el.value; });
      sessionStorage.setItem("lwyl-calc", JSON.stringify(o));
    } catch (e) { /* storage blocked */ }
  }
  // Weekly totals only (analytics.js): this calculator was started, and an entry was finished with every field valid.
  // Never a value or a result. The other calculators send "started" themselves.
  var name = tool === "muscle-strength-check" ? "strength-check" : tool, begun = false, ran = false;
  form.addEventListener("input", function () {
    if (!begun && tool === "weight-loss" && window.mogTrack) window.mogTrack("calc_use", name);
    begun = true;
  });
  // Leaving a field, or choosing an option. Not "change" alone: a page that rewrites a value while you type loses that event.
  function finished() { if (begun && !ran && form.checkValidity() && window.mogTrack) { ran = true; window.mogTrack("calc_run", name); } }
  form.addEventListener("focusout", finished);
  form.addEventListener("change", finished);
  form.addEventListener("input", remember);
  form.addEventListener("change", remember);

  var bar = document.createElement("div");
  bar.className = "calc-share";
  bar.innerHTML = '<button type="button" class="calc-share-b calc-print-b">Print for your appointment</button>';
  // A one-page printout (print CSS in styles.css drops the nav, ads, sign-up
  // and gear blocks) for people who want to take their numbers to a clinician.
  bar.querySelector(".calc-print-b").addEventListener("click", function () {
    if (window.mogTrack) window.mogTrack("calc_print", tool);
    window.print();
  });
  var body = form.querySelector(".price-body") || form;
  body.appendChild(bar);

  // ---- 3. Results peek bar (phones). A calculator opts in with
  // data-peek="id:Label,id:Label" on its form, naming result elements. On a
  // phone the full results sit below a long form, so a bar pinned to the bottom
  // shows those numbers while the form is on screen and the results are not.
  // It repeats what the results already announce, so it is aria-hidden.
  var spec = form.getAttribute("data-peek"), out = document.getElementById("out");
  if (spec && out && "IntersectionObserver" in window) {
    var items = spec.split(",").map(function (pair) { var p = pair.split(":"); return { id: p[0].trim(), label: (p[1] || "").trim() }; });
    var peek = document.createElement("button");
    peek.type = "button"; peek.className = "calc-peek"; peek.setAttribute("aria-hidden", "true"); peek.tabIndex = -1; peek.hidden = true;
    document.body.appendChild(peek);
    var formOn = false, outOn = false;
    function render() {
      var parts = items.map(function (it) {
        var el = document.getElementById(it.id);
        var v = el ? el.textContent.trim() : "";
        return v ? '<span><b>' + v.replace(/</g, "&lt;") + '</b> ' + it.label.replace(/</g, "&lt;") + '</span>' : "";
      }).filter(Boolean);
      peek.innerHTML = parts.join("") + '<span class="calc-peek-go">See all &darr;</span>';
      peek.hidden = !(formOn && !outOn && !out.hidden && parts.length);
    }
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) { if (e.target === form) formOn = e.isIntersecting; else outOn = e.isIntersecting; });
      render();
    }, { threshold: 0.05 });
    io.observe(form); io.observe(out);
    form.addEventListener("input", function () { setTimeout(render, 60); });
    form.addEventListener("change", function () { setTimeout(render, 60); });
    peek.addEventListener("click", function () { out.scrollIntoView({ behavior: "smooth", block: "start" }); });
    document.addEventListener("DOMContentLoaded", function () { setTimeout(render, 60); });
  }
})();
