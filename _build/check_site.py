"""Pre-merge checks for the static site. Run from the repo root: python3 _build/check_site.py

Errors (exit 1):
  - internal links to pages or files that do not exist, and #fragments with no matching id
  - <img> sources that do not exist
  - JSON-LD blocks that do not parse
  - FAQPage schema whose questions or answers differ from the visible <details> FAQ
    (citation superscripts and tags are ignored; the visible text is the source)
  - in-text citations that point at a missing reference, or references nobody cites
Warnings (exit 0):
  - <title> over 65 characters or meta description outside 70-160, on indexable pages
  - references not numbered in the order they are first cited
"""
import subprocess
import glob, html, json, os, re, sys
from pathlib import Path

SKIP = ("node_modules",)


def norm(t):
    t = re.sub(r"\s+", " ", html.unescape(t))
    return t.replace("“", '"').replace("”", '"').replace("'", '"').replace("’", '"').strip()


def plain(a):
    a = re.sub(r"<sup>.*?</sup>", "", a, flags=re.S)
    return re.sub(r"\s+", " ", html.unescape(re.sub("<[^>]+>", "", a))).strip()


def main():
    files = [f for f in glob.glob("**/*.html", recursive=True) if not any(s in f for s in SKIP)]
    pages = {f: open(f, encoding="utf-8").read() for f in files}
    ids = {f: set(re.findall(r'id="([^"]+)"', s)) for f, s in pages.items()}
    errors, warnings = [], []

    for f, s in sorted(pages.items()):
        # Internal links and fragments.
        for path, frag in re.findall(r'href="(/[^"#?]*)(#[^"]*)?"', s):
            t = path.lstrip("/")
            hit = next((c for c in ([t, os.path.join(t, "index.html")] if t else ["index.html"]) if os.path.isfile(c)), None)
            if not hit:
                errors.append(f"{f}: link to missing {path}")
            elif frag and len(frag) > 1 and hit.endswith(".html") and frag[1:] not in ids.get(hit, set()):
                errors.append(f"{f}: link to missing anchor {path}{frag}")
        for frag in re.findall(r'href="#([^"]+)"', s):
            if frag not in ids[f] and frag != "main":
                errors.append(f"{f}: missing in-page anchor #{frag}")
        for src in re.findall(r'<img\b[^>]*\bsrc="(/[^"?#]+)"', s):
            if not os.path.isfile(src.lstrip("/")):
                errors.append(f"{f}: image missing {src}")

        # JSON-LD, and FAQPage against the visible FAQ.
        visible = {norm(re.sub("<[^>]+>", "", q)): plain(a) for q, a in
                   re.findall(r"<details[^>]*>\s*<summary>(.*?)</summary>\s*<p>(.*?)</p>\s*</details>", s, re.S)}
        # The Content-Security-Policy in netlify.toml blocks inline scripts, so one would silently do nothing.
        if re.search(r"<script(?![^>]*\bsrc=)(?![^>]*json)[^>]*>|\son(?:click|load|submit|change|input|error)=", s, re.I):
            errors.append(f"{f}: inline script (the CSP blocks it; move it to a file)")
        for block in re.findall(r'<script type="application/ld\+json">(.*?)</script>', s, re.S):
            try:
                d = json.loads(block)
            except ValueError as e:
                errors.append(f"{f}: JSON-LD does not parse ({e})")
                continue
            if isinstance(d, dict) and d.get("@type") == "FAQPage":
                for x in d["mainEntity"]:
                    v = visible.get(norm(x["name"]))
                    if v is None:
                        errors.append(f"{f}: FAQ schema question not on the page: {x['name'][:60]}")
                    elif v != x["acceptedAnswer"]["text"]:
                        errors.append(f"{f}: FAQ schema answer differs from the page: {x['name'][:60]}")

        # References: every cited number exists, every reference is cited, in order.
        if '<div class="references"' in s:
            ri = s.index('<div class="references"')
            listed = [int(n) for n in re.findall(r'<li id="ref-(\d+)"', s[ri:])]
            cited = []
            for n in re.findall(r'href="#ref-(\d+)"', s[:ri]):
                if int(n) not in cited:
                    cited.append(int(n))
            for n in cited:
                if n not in listed:
                    errors.append(f"{f}: cites ref-{n}, which is not in the list")
            for n in listed:
                if n not in cited:
                    errors.append(f"{f}: ref-{n} is never cited")
            if cited and cited != sorted(cited):
                warnings.append(f"{f}: references not in citation order {cited}")

        # Title and description lengths on indexable pages.
        if not re.search(r'<meta name="robots" content="noindex', s) and f.endswith("index.html"):
            t = re.search(r"<title>([^<]*)</title>", s)
            d = re.search(r'<meta name="description" content="([^"]*)"', s)
            tl = len(html.unescape(t.group(1))) if t else 0
            dl = len(html.unescape(d.group(1))) if d else 0
            if tl > 65:
                warnings.append(f"{f}: title {tl} characters")
            if d and not 70 <= dl <= 160:
                warnings.append(f"{f}: description {dl} characters")

    # Every Buy button states its price (checkout.js shows it on the confirm
    # click), and that price must be the product's displayPrice in products.mjs.
    prod_src = Path("netlify/functions/lib/products.mjs").read_text(encoding="utf-8")
    display = dict(re.findall(r'"([a-z0-9-]+)": \{\n(?:\s*(?:sold|free): true,\n)?\s*displayPrice: (\d+)', prod_src))
    blocks = re.findall(r'\n  "([a-z0-9-]+)": \{\n(.*?)\n  \},', prod_src, re.S)
    sold = {k for k, b in blocks if "sold: true" in b}
    free = {k for k, b in blocks if "free: true" in b}
    for f, s in sorted(pages.items()):
        for k in re.findall(r"download\?free=([a-z0-9-]*)", s):
            if k not in free:
                errors.append(f"{f}: free link for {k}, which products.mjs does not mark as free")
        for tag in re.findall(r"<button[^>]*\bdata-checkout\b[^>]*>", s):
            pm = re.search(r'data-product="([^"]+)"', tag)
            prod = pm.group(1) if pm else "complete-pack"
            dp = re.search(r'data-price="(\d+)"', tag)
            if prod not in sold:
                errors.append(f"{f}: Buy button for {prod}, which products.mjs does not mark as sold")
            if not dp:
                errors.append(f"{f}: Buy button for {prod} has no data-price")
            elif display.get(prod) != dp.group(1):
                errors.append(f"{f}: Buy button for {prod} says ${dp.group(1)}, products.mjs says ${display.get(prod)}")

    # The storefront nav label is "Guides" (PR 3, 2026-12-05); the old "Mini-Guides" label must not come back.
    for f, s in sorted(pages.items()):
        if re.search(r'<a href="/guides/">Mini-Guides', s):
            errors.append(f"{f}: nav still says Mini-Guides; the label is Guides")

    # The two protein calculators must give the same daily target (Ben 2026-12-05:
    # 1.2 to 1.6 g/kg everywhere; 1.6 to 2.2 only as the range used in lean-mass studies).
    pc = re.search(r"PROTEIN = \{ LOW: ([\d.]+), HIGH: ([\d.]+)", Path("glp1-model.js").read_text(encoding="utf-8"))
    fc = re.search(r"LOW = ([\d.]+), HIGH = ([\d.]+)", Path("protein-food-calculator/calc.js").read_text(encoding="utf-8"))
    if not (pc and fc):
        errors.append("protein calculators: could not read the g/kg range from glp1-model.js or protein-food-calculator/calc.js")
    elif pc.groups() != fc.groups():
        errors.append(f"protein calculators disagree: glp1-model.js (protein calculator, homepage tool) {'-'.join(pc.groups())} g/kg, protein-food-calculator {'-'.join(fc.groups())} g/kg")

    # Every sitemap URL must be a page that exists (a dated roundup URL once
    # pointed at a file that was never written and served 404).
    sm = Path("sitemap.xml")
    if sm.exists():
        for loc in re.findall(r"<loc>https://liftwhileyoulose\.com/([^<]*)</loc>", sm.read_text(encoding="utf-8")):
            target = Path(loc) / "index.html" if loc.endswith("/") or loc == "" else Path(loc)
            if not target.exists():
                errors.append(f"sitemap.xml lists /{loc}, which has no file")

    # One nav and footer everywhere (_build/chrome.py), and drawings that match figures.js.
    for cmd, fix in ((["python3", "_build/chrome.py", "--check"], "python3 _build/chrome.py"),
                     (["node", "_build/figures.mjs", "--check"], "node _build/figures.mjs")):
        r = subprocess.run(cmd, capture_output=True, text=True)
        if r.returncode:
            errors.append(f"{r.stdout.strip() or r.stderr.strip()} (fix: {fix})")

    for w in warnings:
        print("warning:", w)
    for e in errors:
        print("ERROR:", e)
    print(f"{len(pages)} pages, {len(errors)} errors, {len(warnings)} warnings")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
