#!/usr/bin/env python3
"""Guide hub builder for jstarkorea.com.

Reads Markdown posts from content/guide/<slug>.<lang>.md and generates:
  - guide list pages   : /guide/ /zh-tw/guide/ /ko/guide/ /en/guide/
  - article pages      : /<lang-prefix>guide/<slug>/
  - home recent cards  : injected between <!-- guide-cards:start/end --> markers
  - Blog nav link      : injected after FAQ link in the 4 home pages (idempotent)
  - sitemap entries    : injected between <!-- guide:start/end --> markers

Generated HTML is committed; GitHub Pages workflow stays untouched
(it uploads the whole repo). Run: python3 tools/build-guide.py
"""
import datetime
import html
import json
import re
import shutil
from urllib.parse import urljoin
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CONTENT = ROOT / "content" / "guide"
SITE = "https://jstarkorea.com"
CSS_V = "20261217-contact2"

LANGS = {
    "zh-CN": dict(prefix="", home="index.html", checklist="assets/checklist-zh.pdf",
                  og="assets/og/og-zh-CN.jpg", tagline="韩国中文陪同翻译",
                  nav=[("服务", "#services"), ("三个坚持", "#approach"), ("费用", "#rates"), ("FAQ", "#faq")],
                  list_title="Blog · 韩国医美与生活指南", list_lead="出发前先看懂：项目、同意书、费用，逐项确认的方法。",
                  empty="文章准备中。", read_min="分钟", checklist_label="免费下载《就诊前问题清单》(PDF)",
                  cta_title="委托之前，先申请免费事前咨询。", cta_btn="加微信・免费事前咨询", cta_kind="wechat",
                  related="相关文章", recent="最新指南", all_posts="查看全部", privacy="隐私政策",
                  font="https://fonts.googleapis.com/css2?family=Noto+Sans+SC:wght@500;600;700;800&display=swap"),
    "zh-TW": dict(prefix="zh-tw/", home="zh-tw/index.html", checklist="assets/checklist-zh.pdf",
                  og="assets/og/og-zh-TW.jpg", tagline="韓國中文陪同翻譯",
                  nav=[("服務", "#services"), ("三個堅持", "#approach"), ("費用", "#rates"), ("FAQ", "#faq")],
                  list_title="Blog · 韓國醫美與生活指南", list_lead="出發前先看懂：項目、同意書、費用，逐項確認的方法。",
                  empty="文章準備中。", read_min="分鐘", checklist_label="免費下載《就診前問題清單》(PDF)",
                  cta_title="委託之前，先申請免費事前諮詢。", cta_btn="加微信・免費事前諮詢", cta_kind="wechat",
                  related="相關文章", recent="最新指南", all_posts="查看全部", privacy="隱私政策",
                  font="https://fonts.googleapis.com/css2?family=Noto+Sans+TC:wght@500;600;700;800&display=swap"),
    "ko": dict(prefix="ko/", home="ko/index.html", checklist="assets/checklist-ko.pdf",
               og="assets/og/og-ko.jpg", tagline="서울 중국어 통역",
               nav=[("업종별 통역", "#services"), ("부르는 법", "#process"), ("요금", "#rates"), ("통역사", "#interpreter"), ("FAQ", "#faq")],
               list_title="Blog · 중국 고객 상담 가이드", list_lead="상담·동의서·비용, 결제 전에 확인하는 방법을 정리합니다.",
               empty="글을 준비 중입니다.", read_min="분", checklist_label="「진료 전 질문 체크리스트」 무료 다운로드 (PDF)",
               cta_title="의뢰 전, 무료 사전 상담부터 신청하세요.", cta_btn="문자로 상담하기", cta_kind="sms",
               related="관련 글", recent="최신 가이드", all_posts="전체 보기", privacy="개인정보처리방침",
               font="https://fonts.googleapis.com/css2?family=Noto+Sans+KR:wght@400;500;600;700;800&display=swap"),
    "en": dict(prefix="en/", home="en/index.html", checklist="assets/checklist-en.pdf",
               og="assets/og/og-en.jpg", tagline="Chinese interpretation in Seoul",
               nav=[("Services", "#services"), ("Our promise", "#approach"), ("Rates", "#rates"), ("FAQ", "#faq")],
               list_title="Blog · Korea clinic & life guides", list_lead="Before you sign or pay: how to check the procedure, dosage, and price.",
               empty="Articles coming soon.", read_min="min read", checklist_label="Free download: pre-visit question checklist (PDF)",
               cta_title="Ask for a free pre-consultation before you book.", cta_btn="Chat on WhatsApp", cta_kind="whatsapp",
               related="Related articles", recent="Latest guides", all_posts="View all", privacy="Privacy Policy",
               font=""),
}

BIZ = "제이스타스튜디오 · 사업자등록번호 345-18-02473"


def parse_post(path):
    text = path.read_text(encoding="utf-8")
    meta, body = {}, text
    if text.startswith("---"):
        head, _, body = text[3:].partition("\n---")
        for line in head.strip().splitlines():
            if ":" in line:
                k, v = line.split(":", 1)
                meta[k.strip()] = v.strip()
    m = re.match(r"(.+)\.([a-z]{2}(?:-[A-Z]{2})?)\.md$", path.name)
    meta["slug"], meta["lang"] = m.group(1), m.group(2)
    # Hero image comes from metadata; drop the same image from the body
    # so it never renders twice in a row.
    if meta.get("image"):
        body = re.sub(rf"^!\[[^\]]*\]\({re.escape(meta['image'])}\)\s*\n?", "",
                      body, flags=re.M)
    meta["body"] = body.strip()
    chars = len(re.sub(r"\s", "", body))
    meta["read_min"] = max(1, round(chars / 500))
    return meta


def inline(s):
    s = html.escape(s)
    s = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", s)
    s = re.sub(r"\[([^\]]+)\]\(([^)]+)\)", r'<a href="\2">\1</a>', s)
    return s


def md_to_blocks(md, depth=0):
    blocks, para, lst, tbl = [], [], None, None

    def flush():
        nonlocal para, lst, tbl
        if tbl:
            rows=[r for r in tbl if not re.match(r'^[|:\- ]+$', r)]
            if rows:
                cells=[[c.strip() for c in r.strip().strip('|').split('|')] for r in rows]
                head=''.join(f'<th>{inline(c)}</th>' for c in cells[0])
                body=''.join('<tr>'+''.join(f'<td>{inline(c)}</td>' for c in r)+'</tr>' for r in cells[1:])
                blocks.append(f'<div class="guide-table-wrap"><table class="guide-table"><thead><tr>{head}</tr></thead><tbody>{body}</tbody></table></div>')
            tbl=None
        if para:
            blocks.append("<p>" + inline(" ".join(para)) + "</p>")
            para = []
        if lst:
            blocks.append("<ul>" + "".join(f"<li>{inline(i)}</li>" for i in lst) + "</ul>")
            lst = None

    for line in md.splitlines():
        line = line.rstrip()
        if line.strip().startswith("|"):
            if para or lst: flush()
            tbl=(tbl or [])+[line.strip()]
        elif line.startswith("## "):
            flush(); blocks.append(f"<h2>{inline(line[3:])}</h2>")
        elif line.startswith("### "):
            flush(); blocks.append(f"<h3>{inline(line[4:])}</h3>")
        elif line.startswith("!["):
            m = re.match(r"!\[([^\]]*)\]\(([^)]+)\)", line.strip())
            if m:
                flush()
                alt, src = m.group(1), m.group(2)
                if not src.startswith(("http://", "https://", "/")):
                    src = rel(depth) + src
                caption = f"<figcaption>{html.escape(alt)}</figcaption>" if alt else ""
                blocks.append(f'<figure class="guide-figure"><img src="{html.escape(src)}" '
                              f'alt="{html.escape(alt)}" loading="lazy" decoding="async" />{caption}</figure>')
            else:
                para.append(line.strip())
        elif line.startswith("- "):
            if para: flush()
            lst = (lst or []) + [line[2:]]
        elif line.startswith("> "):
            flush(); blocks.append(f"<blockquote>{inline(line[2:])}</blockquote>")
        elif not line.strip():
            flush()
        else:
            if lst: flush()
            para.append(line.strip())
    flush()
    return blocks


def rel(depth):
    return "../" * depth


def header(lang, depth, current_slug=None, slug_langs=None):
    c = LANGS[lang]
    r = rel(depth)
    home = f"{r}{c['prefix']}" if depth else "./"
    nav = "".join(f'<a href="{home}{href}">{label}</a>' for label, href in c["nav"])
    nav += f'<a href="{r}{c["prefix"]}guide/" aria-current="page">Blog</a>'
    langs = ""
    for code, label in [("zh-CN", "简体"), ("zh-TW", "繁體"), ("ko", "한국어"), ("en", "EN")]:
        p = LANGS[code]["prefix"]
        target = f"{r}{p}guide/" + (f"{current_slug}/" if current_slug and (slug_langs is None or code in slug_langs) else "")
        active = ' class="lang-button is-active" aria-current="true"' if code == lang else ' class="lang-button"'
        langs += f'<a{active} href="{target}" hreflang="{code}" lang="{code}">{label}</a>'
    cta = cta_button(lang, "header_cta", small=True)
    return f"""<header class="site-header" id="siteHeader">
    <div class="nav-shell container">
      <a class="brand" href="{home}" aria-label="Jstar">
        <span class="brand-mark" aria-hidden="true"><span>J</span></span>
        <span class="brand-copy"><strong>Jstar</strong><small>{c['tagline']}</small></span>
      </a>
      <button class="menu-toggle" id="menuToggle" type="button" aria-expanded="false" aria-controls="primaryNav" aria-label="Menu"><span></span><span></span></button>
      <nav class="primary-nav" id="primaryNav" aria-label="Primary">{nav}
        <div class="mobile-language" role="group" aria-label="Language">{langs}</div>
      </nav>
      <div class="nav-actions">
        <div class="language-switch" role="group" aria-label="Language">{langs}</div>
        {cta}
      </div>
    </div>
  </header>"""


def cta_button(lang, track, small=False):
    c = LANGS[lang]
    cls = "button button--dark button--small" if small else "button button--primary"
    label = c["cta_btn"] if not small else {"zh-CN": "微信咨询", "zh-TW": "微信諮詢", "ko": "문자 상담", "en": "WhatsApp"}[lang]
    if c["cta_kind"] == "wechat":
        return f'<button class="{cls}" type="button" data-open-wechat data-track="{track}"><span>{label}</span><span aria-hidden="true">↗</span></button>'
    if c["cta_kind"] == "whatsapp":
        return f'<button class="{cls}" type="button" data-open-whatsapp data-track="{track}" data-channel="whatsapp"><span>{label}</span><span aria-hidden="true">↗</span></button>'
    return f'<a class="{cls}" href="#" data-contact="sms" data-track="{track}"><span>{label}</span><span aria-hidden="true">↗</span></a>'


def footer(lang, depth):
    c = LANGS[lang]
    r = rel(depth)
    home = f"{r}{c['prefix']}"
    links = "".join(f'<a href="{home}{href}">{label}</a>' for label, href in c["nav"])
    links += f'<a href="{r}{c["prefix"]}guide/">Blog</a>'
    return f"""<footer class="site-footer">
    <div class="container footer-grid">
      <div><a class="brand brand--footer" href="{home}"><span class="brand-mark" aria-hidden="true"><span>J</span></span><span class="brand-copy"><strong>Jstar</strong><small>{c['tagline']}</small></span></a><p>SEOUL · KOREA</p></div>
      <div class="footer-links">{links}</div>
      <div class="footer-meta"><span class="footer-biz">{BIZ}</span><span><a href="{r}privacy/">{c['privacy']}</a></span><span>© <span id="year"></span> Jstar</span></div>
    </div>
  </footer>"""


def modals(depth):
    r = rel(depth)
    return f"""<div class="modal" id="wechatModal" aria-hidden="true">
    <div class="modal-backdrop" data-close-wechat></div>
    <div class="modal-dialog" role="dialog" aria-modal="true" aria-labelledby="wechat-title" tabindex="-1">
      <button class="modal-close" type="button" data-close-wechat aria-label="Close"><span></span><span></span></button>
      <p class="section-kicker">WECHAT CONSULTATION</p><h2 id="wechat-title">扫码添加微信</h2>
      <div class="modal-qr"><img src="{r}assets/wechat-qr-640.png" alt="Jstar 微信二维码" width="640" height="640" loading="lazy" decoding="async" /></div>
      <div class="modal-actions">
        <a class="button button--primary" href="https://u.wechat.com/kKzea72fQsFfkO8_5S6Nk3s?s=2" target="_blank" rel="noopener" data-track="contact_cta" data-channel="wechat"><span data-i18n="modal.open">打开微信添加好友</span></a>
        <button class="button button--ghost" type="button" data-copy-wechat-link data-track="contact_cta" data-channel="wechat"><span data-i18n="modal.copyLink">复制微信链接</span></button>
        <a class="button button--ghost" href="{r}assets/jstarstudio-wechat-qr.png" download="jstarstudio-wechat-qr.png" data-track="contact_cta" data-channel="download"><span data-i18n="modal.download">保存二维码</span></a>
      </div>
    </div>
  </div>
  <div class="modal" id="whatsappModal" aria-hidden="true">
    <div class="modal-backdrop" data-close-whatsapp></div>
    <div class="modal-dialog" role="dialog" aria-modal="true" aria-labelledby="whatsapp-title" tabindex="-1">
      <button class="modal-close" type="button" data-close-whatsapp aria-label="Close"><span></span><span></span></button>
      <p class="section-kicker">WHATSAPP CONSULTATION</p><h2 id="whatsapp-title">WhatsApp</h2>
      <div class="modal-qr"><img src="{r}assets/whatsapp-qr.png" alt="Jstar WhatsApp QR" width="640" height="640" loading="lazy" decoding="async" /></div>
      <div class="modal-actions">
        <a class="button button--primary" href="https://wa.me/qr/KRFJFRHDQ4R2J1?s=p" target="_blank" rel="noopener" data-track="contact_cta" data-channel="whatsapp"><span data-i18n="modal.openWa">打开 WhatsApp 聊天</span></a>
        <button class="button button--ghost" type="button" data-copy-whatsapp-link data-track="contact_cta" data-channel="whatsapp"><span data-i18n="modal.copyWa">复制 WhatsApp 链接</span></button>
        <a class="button button--ghost" href="{r}assets/whatsapp-qr.png" download="jstar-whatsapp-qr.png" data-track="contact_cta" data-channel="download"><span data-i18n="modal.downloadWa">保存 WhatsApp 二维码</span></a>
      </div>
    </div>
  </div>
  <div class="toast" id="toast" role="status" aria-live="polite"></div>"""


def page(lang, depth, title, desc, canonical, hreflangs, main_html, og_image, extra_head=""):
    c = LANGS[lang]
    r = rel(depth)
    font = f'<link rel="stylesheet" href="{c["font"]}" />' if c["font"] else ""
    alt = "\n  ".join(f'<link rel="alternate" hreflang="{k}" href="{v}" />' for k, v in hreflangs.items() if k in LANGS or k == "x-default")
    return f"""<!doctype html>
<html lang="{lang}" data-base="{r}{c['prefix']}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="theme-color" content="#fbfbfd" />
  <link rel="icon" href="{r}assets/icons/favicon.ico" sizes="32x32" />
  <title>{html.escape(title)} — Jstar</title>
  <meta name="description" content="{html.escape(desc)}" />
  <link rel="canonical" href="{canonical}" />
  {alt}
  <meta property="og:type" content="article" />
  <meta property="og:site_name" content="Jstar" />
  <meta property="og:title" content="{html.escape(title)}" />
  <meta property="og:description" content="{html.escape(desc)}" />
  <meta property="og:url" content="{canonical}" />
  <meta property="og:image" content="{SITE}/{og_image}" />
  {font}
  <link rel="stylesheet" href="{r}styles.css?v={CSS_V}" />
  {extra_head}
</head>
<body>
  {header(lang, depth, current_slug=hreflangs.get("_slug"), slug_langs={k for k in hreflangs if k in LANGS})}
  <main id="main">
{main_html}
  </main>
  {footer(lang, depth)}
  {modals(depth)}
  <script src="{r}app.js?v=20261217-contact2" defer></script>
</body>
</html>
"""


def card(post, depth):
    c = LANGS[post["lang"]]
    r = rel(depth)
    img = post.get("image", c["og"])
    category = html.escape(post.get("category", ""))
    meta = f'<p class="guide-meta">{category}</p>' if category else ""
    return f"""<article class="guide-card">
          <a href="{r}{c['prefix']}guide/{post['slug']}/">
            <img src="{r}{img}" alt="{html.escape(post['title'])}" loading="lazy" decoding="async" />
            <div class="guide-card-body">
              {meta}
              <h3>{html.escape(post['title'])}</h3>
              <p>{html.escape(post.get('description',''))}</p>
            </div>
          </a>
        </article>"""


def cta_box(lang, depth, track):
    c = LANGS[lang]
    r = rel(depth)
    return f"""<aside class="guide-cta">
        <h2>{c['cta_title']}</h2>
        <div class="guide-cta-actions">
          {cta_button(lang, track)}
          <a class="text-link" href="{r}{c['checklist']}" download data-track="checklist_download">{c['checklist_label']} ↓</a>
        </div>
      </aside>"""


def build_rss(posts):
    """Korean-only RSS 2.0 (/rss.xml). Same posts that the sitemap lists; deterministic
    (dates come from front matter, never from the clock). Posts with `draft: true` are skipped."""
    def rfc822(d):
        dt = datetime.date.fromisoformat(d)
        return f"{dt.strftime('%a')}, {dt.day:02d} {dt.strftime('%b %Y')} 00:00:00 +0900"

    def absolutize(h, base):
        def fix(m):
            url = m.group(2)
            if url.startswith(("#", "mailto:", "tel:", "sms:", "data:")):
                return m.group(0)
            return f'{m.group(1)}="{html.escape(urljoin(base, html.unescape(url)), quote=True)}"'
        return re.sub(r'\b(src|href)="([^"]*)"', fix, h)

    items, newest = [], ""
    for post in posts:
        if post.get("draft", "").lower() == "true" or not post.get("date"):
            continue
        link = f"{SITE}/ko/guide/{post['slug']}/"
        body = absolutize("\n".join(md_to_blocks(post["body"], 3)), link)
        newest = max(newest, post["date"])
        items.append(f"""    <item>
      <title>{html.escape(post['title'])}</title>
      <link>{link}</link>
      <guid isPermaLink="true">{link}</guid>
      <pubDate>{rfc822(post['date'])}</pubDate>
      <category>{html.escape(post.get('category', ''))}</category>
      <description>{html.escape(post.get('description', ''))}</description>
      <content:encoded><![CDATA[{body.replace(']]>', ']]]]><![CDATA[>')}]]></content:encoded>
    </item>""")
    c = LANGS["ko"]
    return f"""<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:content="http://purl.org/rss/1.0/modules/content/">
  <channel>
    <title>{html.escape(c['list_title'])}</title>
    <link>{SITE}/ko/guide/</link>
    <description>{html.escape(c['list_lead'])}</description>
    <language>ko</language>
    <atom:link href="{SITE}/rss.xml" rel="self" type="application/rss+xml" />
    <lastBuildDate>{rfc822(newest) if newest else ''}</lastBuildDate>
{chr(10).join(items)}
  </channel>
</rss>
"""


def main():
    posts = [parse_post(p) for p in sorted(CONTENT.glob("*.md")) if p.name != "README.md"]
    by_lang = {lang: sorted([p for p in posts if p["lang"] == lang],
                             key=lambda p: p.get("date", ""), reverse=True) for lang in LANGS}
    slugs = sorted({p["slug"] for p in posts})

    for lang, c in LANGS.items():
        depth = 1 + c["prefix"].count("/")
        out = ROOT / c["prefix"] / "guide"
        out.mkdir(parents=True, exist_ok=True)
        hreflangs = {l: f"{SITE}/{LANGS[l]['prefix']}guide/" for l in LANGS}
        hreflangs["x-default"] = f"{SITE}/en/guide/"
        cards = "\n        ".join(card(p, depth) for p in by_lang[lang]) or f"<p class=\"guide-empty\">{c['empty']}</p>"
        main_html = f"""    <section class="guide-hero container">
      <p class="section-kicker">BLOG</p>
      <h1>{c['list_title']}</h1>
      <p class="guide-lead">{c['list_lead']}</p>
    </section>
    <section class="container guide-grid">
        {cards}
    </section>"""
        (out / "index.html").write_text(
            page(lang, depth, c["list_title"], c["list_lead"],
                 f"{SITE}/{c['prefix']}guide/", hreflangs, main_html, c["og"]), encoding="utf-8")

        for post in by_lang[lang]:
            adepth = depth + 1
            blocks = md_to_blocks(post["body"], adepth)
            mid = max(1, len(blocks) // 2)
            blocks.insert(mid, cta_box(lang, adepth, "guide_mid_cta"))
            body_html = "\n      ".join(blocks)
            related = [p for p in by_lang[lang] if p["slug"] != post["slug"]][:3]
            related_html = ""
            if related:
                related_html = f"""<section class="container guide-related">
      <h2>{c['related']}</h2>
      <div class="guide-grid">
        {"".join(card(p, adepth) for p in related)}
      </div>
    </section>"""
            hreflangs = {l: f"{SITE}/{LANGS[l]['prefix']}guide/{post['slug']}/"
                         for l in LANGS if any(p["slug"] == post["slug"] for p in by_lang[l])}
            hreflangs["x-default"] = hreflangs.get("en", next(iter(hreflangs.values())))
            hreflangs["_slug"] = post["slug"]
            ld = {"@context": "https://schema.org", "@type": "Article",
                  "headline": post["title"], "description": post.get("description", ""),
                  "datePublished": post.get("date", ""), "dateModified": post.get("date", ""),
                  "image": f"{SITE}/{post.get('image', c['og'])}", "inLanguage": lang,
                  "author": {"@type": "Organization", "name": "Jstar"},
                  "publisher": {"@type": "Organization", "name": "제이스타스튜디오"},
                  "mainEntityOfPage": f"{SITE}/{c['prefix']}guide/{post['slug']}/"}
            img = post.get("image", c["og"])
            main_html = f"""    <article class="guide-article container">
      <p class="guide-meta">{html.escape(post.get('category',''))} · {post.get('date','')} · {post['read_min']}{c['read_min']}</p>
      <h1>{html.escape(post['title'])}</h1>
      <p class="guide-lead">{html.escape(post.get('description',''))}</p>
      <img class="guide-hero-img" src="{rel(adepth)}{img}" alt="{html.escape(post.get('image_alt') or post['title'])}" />
      <div class="guide-body">
      {body_html}
      </div>
      {cta_box(lang, adepth, "guide_bottom_cta")}
    </article>
    {related_html}"""
            adir = out / post["slug"]
            adir.mkdir(exist_ok=True)
            (adir / "index.html").write_text(
                page(lang, adepth, post["title"], post.get("description", ""),
                     f"{SITE}/{c['prefix']}guide/{post['slug']}/", hreflangs, main_html, img,
                     f'<script type="application/ld+json">{json.dumps(ld, ensure_ascii=False)}</script>'),
                encoding="utf-8")

    # Home pages: Blog nav link + recent cards + css version bump (idempotent)
    for lang, c in LANGS.items():
        hp = ROOT / c["home"]
        s = hp.read_text(encoding="utf-8")
        depth = c["prefix"].count("/")
        if ">Blog</a>" not in s:
            s = s.replace('<a href="#faq" data-i18n="nav.faq">FAQ</a>',
                          '<a href="#faq" data-i18n="nav.faq">FAQ</a>\n        <a href="guide/">Blog</a>', 1)
        s = re.sub(r"styles\.css\?v=[^\"']+", f"styles.css?v={CSS_V}", s)
        cards = "\n        ".join(card(p, depth) for p in by_lang[lang][:3])
        section = f"""<!-- guide-cards:start -->
    <section class="section guide-home" id="guide">
      <div class="container">
        <div class="section-heading"><div><p class="section-kicker">BLOG</p><h2>{c['recent']}</h2></div><p><a class="text-link" href="guide/">{c['all_posts']} →</a></p></div>
        <div class="guide-grid">
        {cards}
        </div>
      </div>
    </section>
    <!-- guide-cards:end -->"""
        if "<!-- guide-cards:start -->" in s:
            s = re.sub(r"<!-- guide-cards:start -->.*?<!-- guide-cards:end -->", section, s, flags=re.S)
        elif by_lang[lang]:
            s = s.replace('<section class="contact-section"', section + '\n    <section class="contact-section"', 1)
        hp.write_text(s, encoding="utf-8")

    # Sitemap guide entries
    sp = ROOT / "sitemap.xml"
    s = sp.read_text(encoding="utf-8")
    entries = []
    for lang, c in LANGS.items():
        list_mod = max((p.get("date", "") for p in by_lang[lang]), default="")
        list_alts = "".join(
            f'<xhtml:link rel="alternate" hreflang="{l}" href="{SITE}/{LANGS[l]["prefix"]}guide/" />'
            for l in LANGS)
        list_alts += f'<xhtml:link rel="alternate" hreflang="x-default" href="{SITE}/en/guide/" />'
        entries.append(f"  <url><loc>{SITE}/{c['prefix']}guide/</loc>"
                       f"<lastmod>{list_mod}</lastmod>{list_alts}</url>")
        for p in by_lang[lang]:
            slug_langs = [l for l in LANGS if any(q["slug"] == p["slug"] for q in by_lang[l])]
            alts = "".join(
                f'<xhtml:link rel="alternate" hreflang="{l}" href="{SITE}/{LANGS[l]["prefix"]}guide/{p["slug"]}/" />'
                for l in slug_langs)
            xd = "en" if "en" in slug_langs else slug_langs[0]
            alts += (f'<xhtml:link rel="alternate" hreflang="x-default" '
                     f'href="{SITE}/{LANGS[xd]["prefix"]}guide/{p["slug"]}/" />')
            entries.append(f"  <url><loc>{SITE}/{c['prefix']}guide/{p['slug']}/</loc>"
                           f"<lastmod>{p.get('date','')}</lastmod>{alts}</url>")
    block = "<!-- guide:start -->\n" + "\n".join(entries) + "\n  <!-- guide:end -->"
    if "<!-- guide:start -->" in s:
        s = re.sub(r"<!-- guide:start -->.*?<!-- guide:end -->", block, s, flags=re.S)
    else:
        s = s.replace("</urlset>", block + "\n</urlset>")
    sp.write_text(s, encoding="utf-8")
    (ROOT / "rss.xml").write_text(build_rss(by_lang["ko"]), encoding="utf-8")
    print(f"posts={len(posts)} slugs={slugs}")


if __name__ == "__main__":
    main()
