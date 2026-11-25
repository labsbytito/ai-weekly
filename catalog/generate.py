#!/usr/bin/env python3
"""Build the public catalog from the edition and its source index."""

import csv
import hashlib
import json
import re
import unicodedata
from collections import Counter
from datetime import date
from pathlib import Path
from urllib.parse import urlsplit

HERE = Path(__file__).resolve().parent
SHELVES = ("News", "Entertainment", "Must Read", "Curiosity")
TOPICS = (
    "Agents",
    "Creative Tools",
    "Science & Math",
    "Work & Business",
    "Policy & Trust",
    "Everyday AI",
    "Developer Tools",
    "Culture & Media",
)
TOPIC_PATTERNS = {
    "Agents": r"\bagent(?:s|ic)?\b|\bassistant(?:s)?\b|\bautomat(?:e|ion|ed)\b|\bgrok bot\b|\bsiri\b|\breplit missions\b|\bmcp\b",
    "Creative Tools": r"\bdesign(?:er|ers)?\b|\bblender\b|\banimation\b|\b3d\b|\bsuno\b|\bfilm(?:maker|making)?\b|\bvideo generation\b|\bimage generation\b|\bvoices?\b|\bphotoshop\b",
    "Science & Math": r"\bscience\b|\bresearchers?\b|\bmathematics?\b|\briemann\b|\btheorem\b|\bproof\b|\bplanet(?:s|ary)?\b|\bprotein\b|\bclinical\b|\bbiology\b|\bmedical\b",
    "Work & Business": r"\bacqui(?:re|res|sition)\b|\braises\b|\benterprise\b|\bmarkets?\b|\bipo\b|\bvaluation\b|\bearnings\b|\bfundraising\b|\binvestment\b|\bworkforce\b",
    "Policy & Trust": r"\bgovern(?:ance|ment)\b|\bpolicy\b|\bregulat(?:ion|ions|ors|ory)\b|\btrust\b|\bcopyright\b|\bprivacy\b|\bsafety\b|\bantitrust\b|\bban(?:s|ned)?\b|\blawsuit\b|\bclimate\b",
    "Everyday AI": r"\bwallet\b|\bshopping\b|\btravel\b|\bhousehold\b|\bconsumer\b|\bcontacts\b|\bstudents\b|\bwhatsapp\b|\bbrowser\b|\bcalendar\b",
    "Developer Tools": r"\bprogrammer\b|\bdevelopers?\b|\bapi\b|\bgithub\b|\bcoding\b|\bopen.source\b|\bopen weights\b|\bsdk\b|\blibraries\b|\bmcp\b",
    "Culture & Media": r"\bfilm(?:s|maker|making)?\b|\bstreaming\b|\bnetflix\b|\bmubi\b|\bmusic\b|\bcelebrity\b|\btiktok\b|\bmovie\b|\bmedia\b|\bfestival\b|\bartworks?\b",
}
LANE_TOPICS = {
    "AI for science desk": "Science & Math",
    "Business & public impact desk": "Work & Business",
}
ARCHIVE_MATCHERS = {
    "riemann-hypothesis": r"\briemann\b",
    "grok-bot-1-0": r"\bgrok bot\b",
    "genie-4-explorable-worlds": r"\bgenie 4\b|\bproject genie\b",
    "fable-blender": r"\bfable\b.*\bblender\b|\bblender\b.*\bfable\b",
    "hackertube-spin-offs": r"\bhacker(?:tube|books)\b",
    "fo-wajo-household": r"\bwajo\b",
    "mcp-dev-summit-nairobi": r"\bmcp\b.*\bnairobi\b|\bnairobi\b.*\bmcp\b",
    "chatgpt-wallet": r"\bchatgpt wallet\b",
    "cop31-ai-environment": r"\bcop31\b",
}
PATTERNS = {topic: re.compile(pattern, re.I) for topic, pattern in TOPIC_PATTERNS.items()}


def slug(text):
    ascii_text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", "-", ascii_text.lower()).strip("-")


def validated_url(url):
    parsed = urlsplit(url)
    if parsed.scheme not in ("http", "https") or not parsed.hostname or parsed.username or parsed.password:
        raise ValueError(f"Unexpected external URL: {url}")
    return url


def archive_topics(row):
    tags = {topic for topic, matcher in PATTERNS.items() if matcher.search(row["working_title"])}
    tags.update(topic for lane, topic in LANE_TOPICS.items() if lane in row["discovery_lanes"])
    shelf_topics = {
        "Entertainment": "Culture & Media",
        "Creative Tools": "Creative Tools",
        "Everyday AI": "Everyday AI",
        "For Builders": "Developer Tools",
    }
    if row["shelf_hint"] in shelf_topics:
        tags.add(shelf_topics[row["shelf_hint"]])
    return [topic for topic in TOPICS if topic in tags]


def normalized_url(url):
    parsed = urlsplit(url)
    return (parsed.netloc.lower().removeprefix("www."), parsed.path.rstrip("/"), parsed.query)


def source_for(row):
    url = validated_url(row["source_url"])
    date.fromisoformat(row["date"])
    fragment = slug(row["working_title"])[:62].rstrip("-") or slug(row["publisher_domain"])
    digest = hashlib.sha256(url.encode()).hexdigest()[:10]
    return {
        "id": f"{fragment}-{digest}",
        "title": row["working_title"],
        "shelf": row["shelf_hint"],
        "date": row["date"],
        "dateBasis": row["date_basis"],
        "url": url,
        "publisher": row["publisher_domain"],
        "status": row["research_status"],
        "evidence": row["evidence_type"],
        "family": row["story_family_hint"],
        "note": row["editorial_note"],
        "topics": archive_topics(row),
        "lanes": row["discovery_lanes"].split(" | "),
        "discoveredVia": row["discovered_via"],
    }


def make_catalog():
    stories = json.loads((HERE / "stories.json").read_text(encoding="utf-8"))
    with (HERE / "source-index.csv").open(encoding="utf-8", newline="") as source_file:
        sources = [source_for(row) for row in csv.DictReader(source_file)]

    if Counter(story["shelf"] for story in stories) != Counter(dict.fromkeys(SHELVES, 6)):
        raise ValueError("The edition must include six unique stories per shelf.")
    if len(stories) != len({story["id"] for story in stories}):
        raise ValueError("Duplicate story ID.")
    if len(sources) != 678 or len({source["url"] for source in sources}) != 678:
        raise ValueError("The source catalog must contain all 678 unique input URLs.")
    if len({source["publisher"] for source in sources}) != 302:
        raise ValueError("The source catalog must represent all 302 publishers.")
    if len({source["id"] for source in sources}) != len(sources):
        raise ValueError("Duplicate source ID.")

    sources_by_url = {normalized_url(source["url"]): source for source in sources}
    for story in stories:
        posted = date.fromisoformat(story["date"])
        story.setdefault("dateLabel", f"{posted:%b} {posted.day}")
        story_matches = set()
        for link in story["sources"]:
            source = sources_by_url.get(normalized_url(validated_url(link["url"])))
            if source:
                link["sourceId"] = source["id"]
                story_matches.add(source["id"])
        matcher = ARCHIVE_MATCHERS.get(story["id"])
        if matcher:
            story_matches.update(
                source["id"] for source in sources if re.search(matcher, source["title"], re.I)
            )
        story["relatedSourceIds"] = [source["id"] for source in sources if source["id"] in story_matches]

    return {
        "edition": {
            "id": "2026-11",
            "title": "November 2026",
            "dateLabel": "November 1–24, 2026",
            "heroId": "riemann-hypothesis",
            "storyCount": len(stories),
            "sourceCount": len(sources),
            "domainCount": len({source["publisher"] for source in sources}),
        },
        "shelves": list(SHELVES),
        "topics": list(TOPICS),
        "stories": stories,
        "sources": sources,
    }


if __name__ == "__main__":
    catalog = make_catalog()
    output = HERE / "catalog.json"
    output.write_text(json.dumps(catalog, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"Wrote {len(catalog['stories'])} stories and {len(catalog['sources'])} sources to {output.name}.")
