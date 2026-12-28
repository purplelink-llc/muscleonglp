// Owner dashboard logic for /stats/. External file because the site CSP is
// script-src 'self' (no inline scripts). Fetches the token-gated stats endpoint
// and renders the aggregates. The token is entered each visit and never stored.
(function () {
  var form = document.getElementById("tokform");
  var msg = document.getElementById("msg");
  var out = document.getElementById("out");

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function table(title, rows, headers) {
    if (!rows || !rows.length) return "<h3>" + esc(title) + "</h3><p>No data yet.</p>";
    var h = "<h3>" + esc(title) + "</h3><div class='stats-scroll'><table class='stats-table'><thead><tr>" +
      headers.map(function (x) { return "<th>" + esc(x) + "</th>"; }).join("") + "</tr></thead><tbody>";
    h += rows.map(function (r) {
      return "<tr>" + r.map(function (c) { return "<td>" + esc(c) + "</td>"; }).join("") + "</tr>";
    }).join("");
    return h + "</tbody></table></div>";
  }

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    var tok = document.getElementById("tok").value.trim();
    var days = document.getElementById("days").value;
    if (!tok) { msg.textContent = "Enter the token."; return; }
    msg.textContent = "Loading…"; out.innerHTML = "";
    fetch("/.netlify/functions/stats?days=" + encodeURIComponent(days) + "&token=" + encodeURIComponent(tok))
      .then(function (r) { if (!r.ok) return r.json().then(function (p) { throw p; }); return r.json(); })
      .then(function (d) {
        msg.textContent = "";
        var t = d.totals || {};
        var cvr = t.pageviews ? ((t.subscribes || 0) / t.pageviews * 100).toFixed(1) : "0.0";
        var html = "<div class='stats-cards'>";
        html += "<div class='stats-card'><span class='n'>" + (t.pageviews || 0) + "</span><span>pageviews</span></div>";
        html += "<div class='stats-card'><span class='n'>" + (t.subscribes || 0) + "</span><span>signups</span></div>";
        html += "<div class='stats-card'><span class='n'>" + (t.checkoutClicks || 0) + "</span><span>checkout clicks</span></div>";
        html += "<div class='stats-card'><span class='n'>" + (t.checkoutConfirms || 0) + "</span><span>went to payment</span></div>";
        html += "<div class='stats-card'><span class='n'>" + (t.affiliateClicks || 0) + "</span><span>Amazon clicks</span></div>";
        html += "<div class='stats-card'><span class='n'>" + (t.calcRuns || 0) + "</span><span>calculators started</span></div>";
        html += "<div class='stats-card'><span class='n'>" + (t.calcShares || 0) + "</span><span>result links copied</span></div>";
        html += "<div class='stats-card'><span class='n'>" + (t.calcPrints || 0) + "</span><span>results printed</span></div>";
        html += "<div class='stats-card'><span class='n'>" + (t.calcEmails || 0) + "</span><span>results emailed to self</span></div>";
        html += "<div class='stats-card'><span class='n'>" + cvr + "%</span><span>signup rate</span></div>";
        html += "</div>";
        var byDay = Object.keys(d.byDay || {}).sort().reverse().map(function (day) {
          var v = d.byDay[day];
          return [day, v.pageviews, v.uniques, v.subscribes, v.checkoutClicks, v.checkoutConfirms || 0, v.calcRuns || 0];
        });
        html += table("Day by day", byDay, ["Day", "Views", "Visits", "Signups", "Checkout clicks", "To payment", "Calculator runs"]);
        html += table("Most-viewed pages", (d.topPaths || []).map(function (x) { return [x.key, x.count]; }), ["Page", "Views"]);
        html += table("Where visitors came from", (d.topReferrers || []).map(function (x) { return [x.key, x.count]; }), ["Site", "Views"]);
        html += table("Campaign tags", (d.topUtm || []).map(function (x) { return [x.key, x.count]; }), ["utm_source", "Views"]);
        html += table("Checkout clicks by product", (d.checkoutByProduct || []).map(function (x) { return [x.key, x.count]; }), ["Product", "Clicks"]);
        html += table("Went to payment by product", (d.confirmByProduct || []).map(function (x) { return [x.key, x.count]; }), ["Product", "Confirms"]);
        html += table("Amazon clicks by product", (d.affiliateByProduct || []).map(function (x) { return [x.key, x.count]; }), ["Product", "Clicks"]);
        html += table("Amazon clicks by page", (d.affiliateByPath || []).map(function (x) { return [x.key, x.count]; }), ["Page", "Clicks"]);
        html += table("Signups by page", (d.subscribeBySource || []).map(function (x) { return [x.key, x.count]; }), ["Page", "Signups"]);
        html += table("Result links copied", (d.shareByTool || []).map(function (x) { return [x.key, x.count]; }), ["Calculator", "Copies"]);
        html += table("Calculators started", (d.calcByTool || []).map(function (x) { return [x.key, x.count]; }), ["Calculator", "Starts"]);
        html += table("Region", (d.byRegion || []).map(function (x) { return [x.key, x.count]; }), ["Region", "Views"]);
        html += table("Weekly totals, last nine weeks or more", Object.entries(d.weeklyReport || {}), ["What", "Count"]);
        html += "<p class='guarantee' style='text-align:left;margin-top:24px'>Updated " + esc(d.generatedAt || "") + "</p>";
        out.innerHTML = html;
      })
      .catch(function (err) {
        msg.innerHTML = "<span class='checkout-err'>" + esc((err && (err.error || err.detail)) || "Failed to load.") + "</span>";
      });
  });
})();
