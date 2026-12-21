// /confirmed/ and /unsubscribe/: the two email-list pages (netlify/functions/list-*.mjs).
// /confirmed/?error=1 swaps in the expired-link message. /unsubscribe/?u=<token> POSTs the
// token on a button press, never on load, so a link scanner opening the page changes nothing.
(function () {
  var params = new URLSearchParams(window.location.search);

  var ok = document.querySelector(".list-ok");
  var err = document.querySelector(".list-error");
  if (ok && err && params.get("error")) {
    ok.hidden = true;
    err.hidden = false;
  }

  var ask = document.querySelector("[data-unsub-ask]");
  if (!ask) return;
  var token = params.get("u") || "";
  var done = document.querySelector("[data-unsub-done]");
  var missing = document.querySelector("[data-unsub-missing]");
  if (!/^[a-f0-9]{48}$/.test(token)) {
    ask.hidden = true;
    missing.hidden = false;
    return;
  }
  var button = ask.querySelector("[data-unsub-button]");
  var status = ask.querySelector("[data-unsub-status]");
  button.addEventListener("click", function () {
    button.disabled = true;
    status.textContent = "Working...";
    fetch("/.netlify/functions/list-unsubscribe?u=" + token, { method: "POST" })
      .then(function (resp) {
        if (!resp.ok) throw new Error("status " + resp.status);
        ask.hidden = true;
        done.hidden = false;
      })
      .catch(function () {
        button.disabled = false;
        status.textContent = "That did not go through. Try again, or reply to any of our emails with \"unsubscribe\".";
      });
  });
})();
