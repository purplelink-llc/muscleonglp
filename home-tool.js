// Homepage protein tool. External file (site CSP is script-src 'self').
// It gives the same numbers as /protein-calculator/ because both call
// MOG_MODEL.protein() in /glp1-model.js, and it uses that calculator's weight
// limits and error copy. Errors show on blur or submit, not while typing.
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var form = $("homeTool"), M = window.MOG_MODEL;
  if (!form || !M || !M.protein) return;
  var input = $("htWeight"), unit = $("htUnit"), err = $("htError"), out = $("htOut");
  var tracked = false;

  function max() { return unit.value === "kg" ? 400 : 880; }
  function value() { var v = parseFloat(input.value); return isFinite(v) ? v : NaN; }
  function showError(msg) { err.textContent = msg; err.hidden = false; input.setAttribute("aria-invalid", "true"); }
  function clearError() { err.hidden = true; err.textContent = ""; input.removeAttribute("aria-invalid"); }

  // strict: called on blur or submit, so a bad value shows the error.
  function render(strict) {
    var v = value();
    if (!(v > 0 && v <= max())) {
      if (strict) {
        out.hidden = true;
        showError("Enter your current weight above 0 and no more than " + max() + " " + unit.value + ".");
      }
      return false;
    }
    clearError();
    var kg = unit.value === "kg" ? v : v * M.PROTEIN.LB;
    var P = M.protein(kg);
    $("htRange").textContent = P.low + "–" + P.high + " g";
    $("htMeal").textContent = P.mealLow + "–" + P.mealHigh + " g";
    // Above 120 g the g/kg range passes the advisory's fixed 80 to 120 g option.
    $("htHigh").hidden = P.high <= 120;
    out.hidden = false;
    // Once per visit, on the first valid weight; "home-protein" keeps these runs
    // apart from the protein calculator's own calc_use count.
    if (!tracked && window.mogTrack) { tracked = true; window.mogTrack("calc_use", "home-protein"); }
    return true;
  }

  input.addEventListener("input", function () { if (value() > 0) { render(false); } });
  input.addEventListener("blur", function () { if (input.value !== "") { render(true); } });
  var prevUnit = unit.value;
  unit.addEventListener("change", function () {
    var v = value();
    if (v > 0 && unit.value !== prevUnit) {
      var lb = M.PROTEIN.LB;
      input.value = String(Math.round((unit.value === "kg" ? v * lb : v / lb) * 10) / 10);
    }
    prevUnit = unit.value;
    if (input.value !== "") { render(true); }
  });
  form.addEventListener("submit", function (e) {
    e.preventDefault();
    if (!render(true)) { input.focus(); }
  });

  // The hero button jumps to the tool; put the cursor in the weight field.
  var jump = document.querySelector("[data-focus-tool]");
  if (jump) {
    jump.addEventListener("click", function () {
      setTimeout(function () { input.focus({ preventScroll: true }); }, 0);
    });
  }
})();
