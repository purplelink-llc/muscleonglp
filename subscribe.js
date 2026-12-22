// Spam check for the sign-up form (Cloudflare Turnstile). window.plHuman(form, action) resolves to a token for the
// function to verify, or to "" when the check is off, blocked or failed; the server decides what that means
// (netlify/functions/lib/turnstile.mjs). Nothing is loaded from Cloudflare until someone presses the button. Most people
// see nothing; a box appears under the form only when Cloudflare wants a click. SITE_KEY is public. Empty means off.
(function () {
  var SITE_KEY = "";
  var SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
  var WAIT_MS = 15000;
  var loading = null;

  function load() {
    if (window.turnstile) return Promise.resolve();
    if (!loading) {
      loading = new Promise(function (resolve, reject) {
        var s = document.createElement("script");
        s.src = SRC;
        s.async = true;
        s.onload = resolve;
        s.onerror = function () { loading = null; s.remove(); reject(new Error("blocked")); };
        document.head.appendChild(s);
      });
    }
    return loading;
  }

  window.plHuman = function (form, action) {
    if (!SITE_KEY) return Promise.resolve("");
    return new Promise(function (resolve) {
      var box = document.createElement("div");
      var note = document.createElement("p");
      var slot = document.createElement("div");
      box.setAttribute("role", "group");
      box.setAttribute("aria-label", "Spam check");
      note.setAttribute("role", "status");
      box.append(note, slot);
      var id = null;
      var over = false;
      // A fresh widget for each send, removed afterwards: a token works once and lasts five minutes.
      function finish(token) {
        if (over) return;
        over = true;
        clearTimeout(timer);
        setTimeout(function () {
          try { if (id !== null) window.turnstile.remove(id); } catch (_) { /* already gone */ }
          box.remove();
        }, 0);
        resolve(token || "");
      }
      function fail() { finish(""); return true; }
      var timer = setTimeout(fail, WAIT_MS);
      load().then(function () {
        if (over) return;
        form.insertAdjacentElement("afterend", box);
        id = window.turnstile.render(slot, {
          sitekey: SITE_KEY,
          action: action,
          appearance: "interaction-only",
          theme: "auto",
          size: form.clientWidth && form.clientWidth < 300 ? "compact" : "flexible",
          retry: "never",
          "response-field": false,
          callback: finish,
          "error-callback": fail,
          "timeout-callback": fail,
          "unsupported-callback": fail,
          // Someone is being asked to click: stop the clock, say so, and bring the box into view once it has a height.
          "before-interactive-callback": function () {
            clearTimeout(timer);
            note.textContent = "One quick check before this sends:";
            setTimeout(function () { box.scrollIntoView({ block: "center" }); }, 300);
          },
        });
      }).catch(fail);
    });
  };
})();

// Email-capture wiring for [data-subscribe] forms. Mirrors checkout.js:
// inline status (never window.alert), works for any number of forms on a page.
//
// Markup contract (all inside the <form data-subscribe>):
//   <input type="email" data-email required>
//   <button type="submit">...</button>
//   <p class="subscribe-status" role="status" aria-live="polite"></p>
// Optional: data-source="home" on the form to tag where the signup came from.
// On success the form is replaced by a thank-you note with the free download.
(function () {
  var forms = document.querySelectorAll("[data-subscribe]");
  if (!forms.length) return;


  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function wire(form) {
    var input = form.querySelector("[data-email]");
    var btn = form.querySelector('button[type="submit"], button:not([type])');
    var statusEl = form.querySelector(".subscribe-status");
    var source = form.dataset.source || "site";
    var originalLabel = btn ? btn.textContent : "";

    function setStatus(msg, isError) {
      if (!statusEl) return;
      statusEl.innerHTML = isError
        ? '<span class="checkout-err">' + escapeHtml(msg) + "</span>"
        : escapeHtml(msg);
    }

    form.addEventListener("submit", function (event) {
      event.preventDefault();
      var email = (input && input.value ? input.value : "").trim();
      // Native validity (the form is novalidate, so no browser bubble) plus a dotted domain,
      // which the HTML email type alone accepts without ("a@b").
      var valid = email && input && input.checkValidity() && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
      if (!valid) {
        setStatus("Please enter a valid email address, like you@example.com.", true);
        if (input) { input.setAttribute("aria-invalid", "true"); input.focus(); }
        return;
      }
      if (input) input.removeAttribute("aria-invalid");
      if (btn) { btn.textContent = "Sending…"; btn.setAttribute("aria-disabled", "true"); }
      setStatus("", false);

      window.plHuman(form, "subscribe")
        .then(function (token) {
          return fetch("/.netlify/functions/subscribe", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email: email, source: source, human: token }),
          });
        })
        .then(function (resp) {
          if (!resp.ok) return resp.json().then(function (p) { throw p; });
          return resp.json();
        })
        .then(function (data) {
          if (window.mogTrack) window.mogTrack("subscribe", source);
          var link = data && data.download;
          // Replace the form with a thank-you + the free download.
          var thanks = document.createElement("div");
          thanks.className = "subscribe-thanks";
          thanks.innerHTML =
            (data && data.status === "saved"
              // Saved for later (provider down): no email goes out yet, so do not promise one.
              ? "<p><strong>You're in.</strong> The Protein Playbook is ready below. Download it now; we will email you a confirmation link once our mailing service is back.</p>"
              : data && data.status === "already_subscribed"
              ? "<p><strong>You're already on the list.</strong> The Protein Playbook is ready below.</p>"
              : "<p><strong>Almost there.</strong> The Protein Playbook is ready below, and a copy of the link is on its way to your inbox. To get the weekly research digest, click the confirm link in that email.</p>") +
            (link
              ? '<a class="btn btn-primary btn-lg" href="' + escapeHtml(link) + '">Download The Protein Playbook &rarr;</a>'
              : "<p>Your download link is on its way to your inbox.</p>");
          form.parentNode.replaceChild(thanks, form);
        })
        .catch(function (err) {
          if (btn) { btn.textContent = originalLabel; btn.setAttribute("aria-disabled", "false"); }
          var msg = (err && err.detail) || "Could not sign you up right now. Please try again.";
          setStatus(msg, true);
        });
    });
  }

  Array.prototype.forEach.call(forms, wire);
})();
