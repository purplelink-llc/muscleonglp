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

      fetch("/.netlify/functions/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email, source: source }),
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
