(function () {
  var btn = document.getElementById("cite-btn"),
      ta = document.getElementById("cite-text"),
      st = document.getElementById("cite-status");
  if (!btn || !ta) return;
  btn.addEventListener("click", function () {
    function done() { st.textContent = "Copied."; setTimeout(function () { st.textContent = ""; }, 2500); }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(ta.value).then(done, fallback);
    } else { fallback(); }
    function fallback() {
      ta.removeAttribute("readonly"); ta.select();
      try { document.execCommand("copy"); done(); }
      catch (e) { st.textContent = "Press Cmd/Ctrl+C to copy."; }
      ta.setAttribute("readonly", "readonly");
    }
  });
})();
