"""Check every reference list on the site against PubMed and Crossref.

Catches the two failure modes that have actually happened here:
  1. a surname printed in a citation that is not an author of that paper
     (an invented co-author), and
  2. an identifier that resolves to a different paper than the one cited.

Usage (from the repo root, needs network):
    python3 _build/check_refs.py .
    python3 _build/check_refs.py . --page learn/some-article/index.html

Exits 1 if anything is flagged. Compound surnames (van Someren, De Girolamo,
St Jeor) are handled by matching against the record's full author strings
rather than a split first token, which is what produced the false positives
the first time this was run by hand.
"""
import html, json, os, re, sys, time, unicodedata, urllib.parse, urllib.request

UA = "PurplelinkRefCheckBot/1.0 (+https://purplelink.llc; mailto:ben@purplelink.llc)"
STOP = set("a an the of and or in on for with to from is are be by at as into vs versus "
           "using study trial analysis review systematic meta randomised randomized".split())
NAME_STOP = {"the", "and", "of", "for", "in", "on", "a", "an", "et", "al", "us", "uk",
             "national", "world", "health", "food", "drug"}


def get(url, tries=3):
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            return urllib.request.urlopen(req, timeout=60).read().decode("utf-8", "replace")
        except Exception:
            if i == tries - 1:
                raise
            time.sleep(1.5 * (i + 1))


PUNCT = {0x2010: "-", 0x2011: "-", 0x2012: "-", 0x2013: "-", 0x2014: "-",
         0x2018: "'", 0x2019: "'", 0x02bc: "'", 0x00ad: "-"}


def strip(s):
    """Fold accents and the Unicode dashes/apostrophes publishers use.

    Crossref returns "Pereira-Santos" with U+2010 and "D'Souza" with U+2019;
    without this both read as unknown surnames."""
    s = s.translate(PUNCT)
    s = unicodedata.normalize("NFKD", s)
    return "".join(c for c in s if not unicodedata.combining(c))


def toks(s):
    s = re.sub(r"[^a-z0-9 ]", " ", strip(s).lower())
    return {w for w in s.split() if len(w) > 3 and w not in STOP}


def collect(root, only=None):
    out = []
    for dirpath, _, files in os.walk(root):
        if os.sep + ".git" in dirpath:
            continue
        for fn in files:
            if fn != "index.html":
                continue
            p = os.path.join(dirpath, fn)
            rel = os.path.relpath(p, root)
            if only and rel != only:
                continue
            s = open(p, encoding="utf-8", errors="replace").read()
            if 'id="ref-1"' not in s:
                continue
            for m in re.finditer(r'<li id="ref-([0-9]+)">(.*?)</li>', s, re.S):
                inner = m.group(2)
                text = re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", "", inner))).strip()
                pmid = re.search(r"pubmed\.ncbi\.nlm\.nih\.gov/(\d+)", inner)
                pmc = re.search(r"(PMC\d+)", inner)
                doi = re.search(r'doi\.org/(10\.[^"<\s]+)', inner)
                out.append({"page": rel, "ref": m.group(1), "text": text,
                            "pmid": pmid.group(1) if pmid else None,
                            "pmc": pmc.group(1) if pmc else None,
                            "doi": doi.group(1).rstrip(".,);") if doi else None})
    return out


def pubmed(refs):
    pmcs = sorted({r["pmc"] for r in refs if r["pmc"] and not r["pmid"]})
    conv = {}
    for i in range(0, len(pmcs), 150):
        d = json.loads(get("https://www.ncbi.nlm.nih.gov/pmc/utils/idconv/v1.0/?format=json&ids="
                           + ",".join(pmcs[i:i + 150])))
        for rec in d.get("records", []):
            if rec.get("pmid"):
                conv[rec.get("pmcid")] = str(rec["pmid"])
        time.sleep(0.4)
    for r in refs:
        if not r["pmid"] and r["pmc"] in conv:
            r["pmid"] = conv[r["pmc"]]
    ids = sorted({r["pmid"] for r in refs if r["pmid"] and re.fullmatch(r"\d{4,9}", r["pmid"])})
    meta = {}
    for i in range(0, len(ids), 40):
        chunk = ids[i:i + 40]
        try:
            d = json.loads(get("https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi"
                               "?db=pubmed&retmode=json&id=" + ",".join(chunk)))["result"]
            for uid in d.get("uids", []):
                if "error" not in d[uid]:
                    meta[uid] = {"title": d[uid].get("title", ""),
                                 "authors": [a["name"] for a in d[uid].get("authors", [])
                                             if a.get("authtype") == "Author"],
                                 "source": d[uid].get("source", "")}
        except Exception as e:
            print("  esummary chunk failed:", e, file=sys.stderr)
        time.sleep(0.4)
    return meta


def crossref(refs):
    dois = sorted({r["doi"] for r in refs if r["doi"] and not r["pmid"] and not r["pmc"]})
    meta = {}
    for doi in dois:
        try:
            d = json.loads(get("https://api.crossref.org/works/" + urllib.parse.quote(doi)))["message"]
            meta[doi] = {"title": re.sub("<[^>]+>", "", (d.get("title") or [""])[0]),
                         "authors": [((a.get("family") or "") + " " + (a.get("given") or "")).strip()
                                     for a in (d.get("author") or [])],
                         "source": (d.get("container-title") or [""])[0]}
        except Exception:
            pass
        time.sleep(0.3)
    return meta


def audit(r, m):
    """Return a list of problems for one reference against one record."""
    problems = []
    blob = strip(" ; ".join(m["authors"])).lower()
    head = r["text"].split(".")[0][:200]
    printed = [w for w in re.findall(r"\b([A-Z][a-zA-Z'\-]{2,})\s+(?:[A-Z]{1,3})\b(?=[,.;]|\s|$)", head)
               if w.lower() not in NAME_STOP]
    # a printed surname must appear somewhere in the record's author strings,
    # which keeps compound surnames (van Someren, Della Pepa) from false-flagging
    missing = [w for w in printed if strip(w).lower() not in blob]
    if missing and m["authors"]:
        problems.append("surname(s) not among the paper's authors: " + ", ".join(missing))
    a, b = toks(m["title"]), toks(r["text"])
    if a:
        ov = len(a & b) / len(a)
        # A citation that describes a paper instead of titling it ("Summarized in
        # Neeland IJ, et al.") scores low but is sound, so only call the identifier
        # wrong when no printed surname matches the record either.
        anywhere = [w for w in re.findall(r"\b([A-Z][a-zA-Z'\-]{2,})\s+(?:[A-Z]{1,3})\b(?=[,.;]|\s|$)",
                                          r["text"]) if w.lower() not in NAME_STOP]
        any_author = any(strip(w).lower() in blob for w in anywhere)
        if ov < 0.34 and not any_author:
            problems.append(f"identifier may point at a different paper (title overlap {ov:.0%})")
    return problems


def main(root, only=None):
    refs = collect(root, only)
    print(f"{len(refs)} references on {len({r['page'] for r in refs})} pages")
    pm = pubmed(refs)
    cr = crossref(refs)
    flagged, checked = [], 0
    for r in refs:
        m = pm.get(r["pmid"]) if r["pmid"] else (cr.get(r["doi"]) if r["doi"] else None)
        if not m:
            continue
        checked += 1
        probs = audit(r, m)
        if probs:
            flagged.append((r, m, probs))
    print(f"verified against PubMed or Crossref: {checked}")
    print(f"flagged: {len(flagged)}\n")
    for r, m, probs in flagged:
        print(f"{r['page']} ref-{r['ref']}")
        for p in probs:
            print("   !", p)
        print(f"   page: {r['text'][:140]}")
        print(f"   real: {m['title'][:110]} | {m['source']}")
        print(f"   auth: {'; '.join(m['authors'][:6])}\n")
    return 1 if flagged else 0


if __name__ == "__main__":
    root = sys.argv[1] if len(sys.argv) > 1 else "."
    only = None
    if "--page" in sys.argv:
        only = sys.argv[sys.argv.index("--page") + 1]
    sys.exit(main(root, only))
