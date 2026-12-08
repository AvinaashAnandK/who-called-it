"""Copy Called It's questions and styles from the main project into the Devvit app.

Reads   ../deploy-v3/play/index.html   the built staging game: window.__MARKET__ (every question, with its copy,
                                       display names and sorted bars) and window.__CI_DAYS__ (question ids per day)
        ../data/research_called_7d/called_7d.json   the framing of each researched question
        ../v3/base.css, ../v3/riso.css, ../deploy-v3/img/called-it.png
Writes  public/days/N.json        the three questions of day N (only the fields the game shows)
        src/client/index.json     category per question, for the cover and archive (no answers)
        src/shared/days.json      question ids per day, shared with the server
        src/server/answers.json   which crowds called each question, so the server scores a result itself
        public/game.css           base.css + riso.css, unchanged
        public/img/called-it.webp logo, resized for the post
        assets/icon.png           1024x1024 app icon

Question data is copied as is: no share, price, call, quote or count is changed here. Two things are left out
for Reddit's Devvit Rules: the link to the prediction market (its name, market title, date and volume stay as
plain text), and the link on newspaper pieces that sit in a paper's betting section (the paper, date, headline
and quote stay as plain text).

To add a day: add its questions to the main project, run `python3 build_v3.py` there, then this script.
Run from devvit-called-it/:  python3 tools/sync_from_v3.py
"""
import json
import pathlib
import re

app = pathlib.Path(__file__).resolve().parent.parent
root = app.parent

html = (root / "deploy-v3/play/index.html").read_text()
m = re.search(r"window\.__MARKET__ = (.*?);\nwindow\.__CI_DAYS__ = (.*?);\n", html, re.S)
assert m, "window.__MARKET__ / __CI_DAYS__ not found in deploy-v3/play/index.html: run build_v3.py and build_site.py first"
market = json.loads(m.group(1).replace("<\\/", "</"))
days = json.loads(m.group(2))
by_id = {q["id"]: q for q in market}
assert all(i in by_id for d in days for i in d), "a scheduled question is missing its data"
assert all(len(d) == 3 for d in days), days

CONTEST = "Who rightly predicted X would win?"
framing = {}
plan = root / "data/research_called_7d/called_7d.json"
if plan.exists():
    for day in json.loads(plan.read_text())["days"]:
        for q in day["questions"]:
            framing[q["id"]] = q["framing"]
# What the game shows above the question, one per framing.
FRAMING_LABEL = {
    "Who rightly predicted X would win?": "Who rightly predicted the winner?",
    "Who saw this coming?": "Who saw this coming?",
    "Who got it right?": "Who got it right?",
}

# Newspaper pieces published in a betting section: shown without a link (Devvit Rules, gambling).
# News pieces that only mention the odds keep their link.
BETTING = re.compile(r"/betting/|/scommesse/|best-bets?\b", re.I)
unlinked = []


def dist(rows):
    keep = ("name", "display_name", "short_name", "share", "count")
    return [{k: r[k] for k in keep if k in r} for r in rows]


def question(q):
    c = q["crowds"]
    r, mk, p = c["reddit"], c["market"], c["papers"]
    items = []
    for it in p["items"]:
        row = {k: it.get(k, "") for k in ("paper", "date", "call", "call_short", "headline", "quote", "verified")}
        if BETTING.search(it["url"]):
            unlinked.append((q["id"], it["paper"], it["url"]))
        else:
            row["url"] = it["url"]
        items.append(row)
    return {
        "id": q["id"], "category": q["category"],
        "framing": FRAMING_LABEL[framing.get(q["id"], CONTEST)],
        "question": q["question"], "setup_html": q["setup_html"], "fun_fact_html": q["fun_fact_html"],
        "story_sources": [{"name": s["name"], "url": s["url"]} for s in q["story_sources"]],
        "winner": q["winner"], "winner_display": q["winner_display"], "winner_short": q["winner_short"],
        "crowds": {
            "reddit": {
                "label": r["label"], "pick_display": r["pick_display"], "pick_short": r["pick_short"], "right": r["right"],
                "dist": dist(r["dist"]), "url": r["url"], "source_title": r["source_title"], "why": r["why"],
                "backers": r["backers"],
                "quotes": [{"body": x["body"], "score": x["score"], "url": x["url"]} for x in r["quotes"]],
            },
            "market": {  # no url: the market is credited in plain text
                "label": mk["label"], "pick_display": mk["pick_display"], "pick_short": mk["pick_short"], "right": mk["right"],
                "dist": dist(mk["dist"]), "source_title": mk["source_title"], "volume": mk["volume"],
                "snapshot_utc": mk["snapshot_utc"], "snapshot_label": mk["snapshot_label"],
            },
            "papers": {
                "label": p["label"], "pick_display": p["pick_display"], "pick_short": p["pick_short"], "right": p["right"],
                "dist": dist(p["dist"]), "items": items,
            },
        },
    }


out = {i: question(by_id[i]) for d in days for i in d}

(app / "public/days").mkdir(parents=True, exist_ok=True)
for old in (app / "public/days").glob("*.json"):
    old.unlink()
size = 0
for n, day in enumerate(days):
    f = app / f"public/days/{n}.json"
    text = json.dumps([out[i] for i in day], ensure_ascii=False, separators=(",", ":"))
    assert "polymarket.com" not in text, f"day {n}: a prediction-market link got through"
    f.write_text(text)
    size += f.stat().st_size
(app / "src/client/index.json").write_text(json.dumps({i: q["category"] for i, q in out.items()}, ensure_ascii=False))
(app / "src/shared/days.json").write_text(json.dumps(days))
answers = {i: [k for k in ("reddit", "market", "papers") if q["crowds"][k]["right"]] for i, q in out.items()}
(app / "src/server/answers.json").write_text(json.dumps(answers))
(app / "public/game.css").write_text((root / "v3/base.css").read_text() + "\n\n" + (root / "v3/riso.css").read_text())
print(f"{len(out)} questions, {len(days)} days -> public/days/0.json to {len(days) - 1}.json ({size:,} bytes in total)")
for n, day in enumerate(days):
    print(f"  #{n + 1}: " + " · ".join(f"{i} ({' + '.join(answers[i]) or 'none'})" for i in day))
print(f"{len(unlinked)} newspaper links left out (betting sections):")
for row in unlinked:
    print("  ", *row)

try:
    from PIL import Image
    logo = Image.open(root / "deploy-v3/img/called-it.png").convert("RGBA")
    small = logo.resize((420, round(420 * logo.height / logo.width)), Image.LANCZOS)
    (app / "public/img").mkdir(parents=True, exist_ok=True)
    small.save(app / "public/img/called-it.webp", "WEBP", quality=78, method=6)
    icon = Image.new("RGBA", (1024, 1024), "#fffbf0")
    fit = logo.resize((round(880 * logo.width / logo.height), 880), Image.LANCZOS)
    icon.alpha_composite(fit, ((1024 - fit.width) // 2, (1024 - fit.height) // 2))
    (app / "assets").mkdir(exist_ok=True)
    # Devvit caps the icon at 500 KB; the riso grain needs a palette to get under it.
    icon.convert("RGB").quantize(colors=96, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.FLOYDSTEINBERG).save(app / "assets/icon.png", optimize=True)
    assert (app / "assets/icon.png").stat().st_size <= 500_000, "icon over Devvit's 500 KB limit"
    print("logo -> public/img/called-it.webp", small.size, (app / "public/img/called-it.webp").stat().st_size, "bytes; icon -> assets/icon.png")
except ImportError:
    print("Pillow not installed: logo and icon left as they are")
