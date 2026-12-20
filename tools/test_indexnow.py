import sys, unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
import indexnow as ix

KEY = "a" * 32
U = "https://jstarkorea.com/ko/guide/x/"
LIST = "https://jstarkorea.com/ko/guide/"
SITEMAP = f"<loc>{U}</loc><loc>{LIST}</loc>"


def page(url, extra=""):
    return f'<html><head><link rel="canonical" href="{url}" />{extra}</head></html>'


def make_get(overrides=None):
    pages = {f"https://jstarkorea.com/{KEY}.txt": (200, KEY), "https://jstarkorea.com/sitemap.xml": (200, SITEMAP),
             U: (200, page(U)), LIST: (200, page(LIST))}
    pages.update(overrides or {})
    def get(url):
        if url not in pages:
            raise OSError("down")
        return pages[url]
    return get


class T(unittest.TestCase):
    def go(self, diff, key=KEY, get=None):
        sent, logs = [], []
        out = ix.run(diff, key, get or make_get(), lambda e, p: sent.append((e, p)) or 200, logs.append)
        return out, sent, logs

    def test_added_and_modified(self):
        for st in ("A", "M"):
            out, sent, _ = self.go(f"{st}\tcontent/guide/x.ko.md")
            self.assertEqual(out, [LIST, U]); self.assertEqual(len(sent), 2)
            self.assertEqual(sent[0][1]["urlList"], [LIST, U]); self.assertEqual(sent[0][1]["host"], "jstarkorea.com")

    def test_no_change(self):
        for d in ("", "M\tapp.js\nM\tindex.html\nM\ttools/build.js\nA\tassets/checklist-ko.pdf\nM\t_협업/to_aside/a.md", "D\tcontent/guide/x.ko.md"):
            out, sent, _ = self.go(d); self.assertEqual((out, sent), ([], []))

    def test_no_key_or_key_mismatch(self):
        self.assertEqual(self.go("A\tcontent/guide/x.ko.md", key=None)[1], [])
        bad = make_get({f"https://jstarkorea.com/{KEY}.txt": (200, "other")})
        self.assertEqual(self.go("A\tcontent/guide/x.ko.md", get=bad)[1], [])
        self.assertEqual(self.go("A\tcontent/guide/x.ko.md", get=make_get({f"https://jstarkorea.com/{KEY}.txt": (404, "")}))[1], [])

    def test_bad_pages_skipped(self):
        for bad in ((404, ""), (200, page("https://elsewhere/")), (200, page(U, '<meta name="robots" content="noindex" />'))):
            out, sent, _ = self.go("A\tcontent/guide/x.ko.md", get=make_get({U: bad}))
            self.assertEqual(out, [LIST])
        out, _, _ = self.go("A\tcontent/guide/x.ko.md", get=make_get({"https://jstarkorea.com/sitemap.xml": (200, "<loc>none</loc>")}))
        self.assertEqual(out, [])

    def test_duplicates_collapse_and_preview_sends_nothing(self):
        out, _, _ = self.go("A\tcontent/guide/x.ko.md\nM\tcontent/guide/x.ko.md")
        self.assertEqual(out, [LIST, U])
        logs = []
        self.assertEqual(ix.run("A\tcontent/guide/x.ko.md", KEY, make_get(), None, logs.append), [LIST, U])

    def test_abnormal_response_logged_without_key(self):
        logs, calls = [], []
        ix.run("A\tcontent/guide/x.ko.md", KEY, make_get(), lambda e, p: calls.append(e) or 429, logs.append)
        self.assertEqual(len(calls), 2)  # one request per endpoint, no retry
        self.assertTrue(any("429" in l for l in logs)); self.assertFalse(any(KEY in l for l in logs))


if __name__ == "__main__":
    unittest.main()
