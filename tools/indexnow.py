#!/usr/bin/env python3
"""IndexNow notifier for jstarkorea.com guide pages (Korean-site owner tooling).

Run by .github/workflows/indexnow.yml only AFTER a successful Pages deploy of main.
PR builds never run this and never send anything.

  python3 tools/indexnow.py --base <git sha> --head <git sha>            # preview only (default)
  python3 tools/indexnow.py --base <git sha> --head <git sha> --send     # really submit

What is submitted: guide article / guide list pages whose Markdown source
(content/guide/<slug>.<lang>.md) was added or changed between base and head.
Nothing else (layout, GA, PDF, collaboration docs) produces a request.
Each URL is checked live first: HTTP 200, self canonical, listed in sitemap.xml,
no noindex. The public key file must be live and match. One request per
endpoint, no retries. Only counts and HTTP status are logged, never the key.
"""
import argparse
import json
import re
import subprocess
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SITE = "https://jstarkorea.com"
HOST = "jstarkorea.com"
PREFIX = {"zh-CN": "", "zh-TW": "zh-tw/", "ko": "ko/", "en": "en/"}
ENDPOINTS = ["https://api.indexnow.org/indexnow", "https://searchadvisor.naver.com/indexnow"]
POST_RE = re.compile(r"^content/guide/(.+)\.(zh-CN|zh-TW|ko|en)\.md$")


def find_key(root=ROOT):
    keys = [p for p in root.glob("*.txt") if re.fullmatch(r"[0-9a-f]{32}", p.stem)]
    if len(keys) != 1:
        return None
    key = keys[0].stem
    return key if keys[0].read_text(encoding="utf-8").strip() == key else None


def changed_urls(name_status):
    """name_status: lines of `git diff --name-status` -> sorted list of public URLs."""
    urls = set()
    for line in name_status.splitlines():
        parts = line.split("\t")
        if len(parts) < 2 or parts[0][0] not in "AMR":
            continue  # deleted files are never submitted
        m = POST_RE.match(parts[-1])
        if not m:
            continue
        slug, lang = m.groups()
        urls.add(f"{SITE}/{PREFIX[lang]}guide/{slug}/")
        urls.add(f"{SITE}/{PREFIX[lang]}guide/")
    return sorted(urls)


def fetch(url):
    req = urllib.request.Request(url, headers={"User-Agent": "jstars-indexnow/1"})
    with urllib.request.urlopen(req, timeout=20) as r:
        return r.status, r.read().decode("utf-8", "replace")


def verify(url, get, sitemap):
    try:
        status, body = get(url)
    except Exception:
        return "fetch-failed"
    if status != 200:
        return f"http-{status}"
    if url not in sitemap:
        return "not-in-sitemap"
    m = re.search(r'<link rel="canonical" href="([^"]+)"', body)
    if not m or m.group(1) != url:
        return "canonical-mismatch"
    if re.search(r'<meta[^>]+name="robots"[^>]+noindex', body, re.I):
        return "noindex"
    return None


def post(endpoint, payload):
    req = urllib.request.Request(endpoint, data=json.dumps(payload).encode(),
                                 headers={"Content-Type": "application/json; charset=utf-8"}, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            return r.status
    except urllib.error.HTTPError as e:
        return e.code
    except Exception:
        return 0


def run(name_status, key, get=fetch, send=None, log=print):
    """Returns the list of URLs submitted. send=None means preview only."""
    candidates = changed_urls(name_status)
    if not candidates:
        log("indexnow: 0 candidate URLs, nothing to do")
        return []
    if not key:
        log("indexnow: no valid key file in repo, nothing sent")
        return []
    try:
        status, text = get(f"{SITE}/{key}.txt")
    except Exception:
        status, text = 0, ""
    if status != 200 or text.strip() != key:
        log(f"indexnow: live key file check failed (status {status}), nothing sent")
        return []
    sitemap = get(f"{SITE}/sitemap.xml")[1]
    ok = []
    for url in candidates:
        why = verify(url, get, sitemap)
        if why:
            log(f"indexnow: skip 1 URL ({why})")
        else:
            ok.append(url)
    log(f"indexnow: {len(candidates)} candidates, {len(ok)} verified")
    if not ok or send is None:
        return ok
    payload = {"host": HOST, "key": key, "keyLocation": f"{SITE}/{key}.txt", "urlList": ok}
    for ep in ENDPOINTS:
        log(f"indexnow: {ep.split('/')[2]} -> HTTP {send(ep, payload)} ({len(ok)} URLs)")
    return ok


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", required=True)
    ap.add_argument("--head", required=True)
    ap.add_argument("--send", action="store_true")
    a = ap.parse_args()
    diff = subprocess.run(["git", "diff", "--name-status", a.base, a.head], cwd=ROOT,
                          capture_output=True, text=True, check=True).stdout
    run(diff, find_key(), send=post if a.send else None)
    return 0  # a notifier problem must never fail anything else


if __name__ == "__main__":
    sys.exit(main())
