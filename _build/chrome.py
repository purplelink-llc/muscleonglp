"""One nav and one footer for every page.

Usage (repo root):
  python3 _build/chrome.py           rewrite the nav and footer of every page
  python3 _build/chrome.py --check   exit 1 if any page differs
Edit NAV or FOOT here, never in a page. New pages (the weekly roundup included)
get the current version by running this once.
"""
import glob, re, sys

LINKS = [("/start/", "Start"), ("/protein-calculator/", "Protein"), ("/learn/", "Learn"),
         ("/evidence/", "Evidence"), ("/guides/", "Guides")]
SECTIONS = {"start": "/start/", "protein-calculator": "/protein-calculator/", "protein-food-calculator": "/protein-calculator/",
            "learn": "/learn/", "evidence": "/evidence/", "research": "/evidence/", "guides": "/guides/"}
BRAND = '<a class="brand" href="/"><svg class="brand-logo" viewBox="0 0 32 32" width="32" height="32" aria-hidden="true"><circle cx="16" cy="16" r="16" fill="#16181D"/><circle cx="16" cy="16" r="10" fill="none" stroke="#FFC72C" stroke-width="3"/><circle cx="16" cy="16" r="3.5" fill="#FFC72C"/></svg> Lift While You Lose</a>'


def nav(path):
    here = SECTIONS.get(path.split("/")[0])
    a = "\n".join('      <a href="%s"%s>%s</a>' % (h, ' aria-current="%s"' % ("page" if path == h.strip("/") + "/index.html" else "true") if h == here else "", t) for h, t in LINKS)
    return f'''<header class="nav">
  <div class="wrap nav-inner">
    {BRAND}
    <nav class="nav-links" aria-label="Primary">
{a}
    </nav>
  </div>
</header>'''


FOOT = f'''<footer>
  <div class="wrap">
    <div class="foot-grid">
      <div class="foot-brand">
        {BRAND.replace("#16181D", "#FFC72C", 1).replace('stroke="#FFC72C"', 'stroke="#16181D"').replace('r="3.5" fill="#FFC72C"', 'r="3.5" fill="#16181D"')}
        <p>Strength training and protein for people taking a GLP-1.</p>
      </div>
      <div class="foot-cols">
        <div class="foot-col">
          <h2>Do</h2>
          <a href="/start/">Home strength sessions</a>
          <a href="/protein-calculator/">Protein calculator</a>
          <a href="/protein-food-calculator/">Protein in foods</a>
          <a href="/muscle-strength-check/">Strength check</a>
          <a href="/tools/">All calculators</a>
        </div>
        <div class="foot-col">
          <h2>Read</h2>
          <a href="/learn/">Articles</a>
          <a href="/evidence/">Evidence library</a>
          <a href="/research/">Weekly research</a>
          <a href="/learn/glossary/">Glossary</a>
          <a href="/guides/">Guides</a>
        </div>
        <div class="foot-col">
          <h2>About</h2>
          <a href="/about/">Who runs this site</a>
          <a href="/editorial-policy/">Editorial policy</a>
          <a href="/contact/">Contact and corrections</a>
          <a href="/privacy/">Privacy</a>
          <a href="/privacy/#count">Do not count my visits</a>
          <a href="/consumer-health-data/">Consumer health data</a>
          <a href="/terms/">Terms</a>
        </div>
      </div>
    </div>
    <p class="foot-disclaimer">This site is for education. It is not medical advice, diagnosis or treatment, and nobody here is your clinician. Ask your prescriber before you start an exercise program or change how you eat, and never change a medication because of something you read here. The site gives no advice on getting, dosing or sourcing any medicine.</p>
    <div class="foot-legal">
      <span>&copy; 2026 Purplelink LLC, publisher of Lift While You Lose.</span>
      <span>Not affiliated with Novo Nordisk, Eli Lilly or any other medicine maker.</span>
    </div>
  </div>
</footer>'''


def apply(s, path):
    s = re.sub(r'<header class="nav">.*?</header>', lambda m: nav(path), s, count=1, flags=re.S)
    return re.sub(r"<footer\b.*?</footer>", lambda m: FOOT, s, count=1, flags=re.S)


def pages():
    return [f for f in sorted(glob.glob("**/*.html", recursive=True)) if "node_modules" not in f]


def stale():
    out = []
    for f in pages():
        s = open(f, encoding="utf-8").read()
        if apply(s, f) != s:
            out.append(f)
    return out


if __name__ == "__main__":
    bad = stale()
    if "--check" in sys.argv:
        for f in bad:
            print("nav or footer out of date:", f)
        sys.exit(1 if bad else 0)
    for f in bad:
        s = open(f, encoding="utf-8").read()
        open(f, "w", encoding="utf-8").write(apply(s, f))
    print(len(bad), "pages updated")
