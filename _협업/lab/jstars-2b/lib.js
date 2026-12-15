"use strict";
// 2차 B 격리 시험용 시제품. 운영 빌드(tools/build.js)와 연결되지 않는다.
// Node 기본 모듈만 사용한다. 모든 입력은 가상 값이며, 출력은 호출한 쪽이 준 OS 임시 폴더 안에만 쓴다.
const fs = require("fs");
const os = require("os");
const path = require("path");

// 가상 주소. 실제 URL이 아니다 (.invalid 는 예약 도메인).
const ORIGIN = "https://lab.invalid";
// 지원 언어: 한국어는 업체, 번체(대만·홍콩 공용)·간체는 개인. 영어 상세·홍콩 전용 페이지는 만들지 않는다.
const LANGS = {
  ko: { dir: "ko", audience: "business", hreflang: ["ko"] },
  "zh-TW": { dir: "zh-tw", audience: "personal", hreflang: ["zh-TW", "zh-HK"] },
  "zh-CN": { dir: "zh-cn", audience: "personal", hreflang: ["zh-CN"] },
};
const KNOWN_STATUS = new Set(["draft", "review", "ready", "withdrawn"]);
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?(Z|[+-]\d{2}:\d{2})$/;

const LABELS = {
  ko: { list: "[가상] 자료실", related: "관련 서비스", back: "자료실 목록", detail: "상세", articles: "관련 글", inquiry: "문의 양식 미리보기", target: "대상", scope: "통역 범위", excluded: "제외 범위", cost: "비용 확인 사항", prepare: "준비물", fields: "문의 항목", send: "보낼 수 없는 미리보기", other: "다른 언어" },
  "zh-TW": { list: "[虛擬] 資料室", related: "相關服務", back: "資料室列表", detail: "詳情", articles: "相關文章", inquiry: "諮詢表單預覽", target: "對象", scope: "口譯範圍", excluded: "不包含", cost: "費用確認事項", prepare: "準備物品", fields: "諮詢項目", send: "無法送出的預覽", other: "其他語言" },
  "zh-CN": { list: "[虚拟] 资料室", related: "相关服务", back: "资料室列表", detail: "详情", articles: "相关文章", inquiry: "咨询表单预览", target: "对象", scope: "口译范围", excluded: "不包含", cost: "费用确认事项", prepare: "准备物品", fields: "咨询项目", send: "无法发送的预览", other: "其他语言" },
};

class ValidationError extends Error {
  constructor(problems) {
    super("입력 거부: " + problems.map((p) => `${p.code}(${p.id})`).join(", "));
    this.problems = problems;
  }
}

const escHtml = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const escXml = escHtml;

// 시각 문자열 -> epoch ms. 형식·달력이 맞지 않으면 null.
function parseTime(s) {
  if (typeof s !== "string") return null;
  const m = s.match(TIME);
  if (!m) return null;
  const [, y, mo, d, h, mi, se = "00"] = m;
  const t = Date.parse(s);
  if (Number.isNaN(t)) return null;
  // 달력 검사: 입력한 연월일시가 그대로 표현되는지 (2026-02-30 같은 값 거부)
  const off = m[7] === "Z" ? 0 : (m[7][0] === "-" ? -1 : 1) * (Number(m[7].slice(1, 3)) * 60 + Number(m[7].slice(4, 6)));
  const local = new Date(t + off * 60000);
  const ok = local.getUTCFullYear() === +y && local.getUTCMonth() + 1 === +mo && local.getUTCDate() === +d && local.getUTCHours() === +h && local.getUTCMinutes() === +mi && local.getUTCSeconds() === +se;
  return ok ? t : null;
}

function validate(input) {
  const problems = [];
  const bad = (code, id, detail) => problems.push({ code, id, detail });
  const services = new Map();
  const servicePaths = new Set();
  for (const s of input.services) {
    if (!s.id || !SLUG.test(s.id)) bad("bad-id", s.id, "서비스 ID 형식");
    if (services.has(s.id)) bad("duplicate-id", s.id, "서비스 ID 중복");
    if (!LANGS[s.lang]) bad("unsupported-lang", s.id, `지원하지 않는 언어 ${s.lang}`);
    else if (LANGS[s.lang].audience !== s.audience) bad("audience-mismatch", s.id, "언어와 대상 불일치");
    if (!SLUG.test(s.pathKey || "")) bad("bad-path", s.id, "경로키 형식(경로 이탈 포함)");
    const pk = `${s.lang}/${s.pathKey}`;
    if (servicePaths.has(pk)) bad("duplicate-path", s.id, "서비스 경로 중복");
    servicePaths.add(pk);
    services.set(s.id, s);
  }
  const ids = new Set(services.keys());
  const articlePaths = new Set();
  const groups = new Map();
  for (const a of input.articles) {
    if (!a.id || !SLUG.test(a.id)) bad("bad-id", a.id, "글 ID 형식");
    if (ids.has(a.id)) bad("duplicate-id", a.id, "ID 중복");
    ids.add(a.id);
    if (!LANGS[a.lang]) { bad("unsupported-lang", a.id, `지원하지 않는 언어 ${a.lang} (영어 상세·홍콩 전용 없음)`); continue; }
    if (LANGS[a.lang].audience !== a.audience) bad("audience-mismatch", a.id, "언어와 대상 불일치");
    if (!SLUG.test(a.pathKey || "")) bad("bad-path", a.id, "경로키 형식(경로 이탈 포함)");
    const pk = `${a.lang}/${a.pathKey}`;
    if (articlePaths.has(pk)) bad("duplicate-path", a.id, "글 경로 중복");
    articlePaths.add(pk);
    for (const sid of a.relatedServiceIds || []) {
      const s = services.get(sid);
      if (!s) bad("missing-service", a.id, `없는 서비스 ${sid}`);
      else if (s.lang !== a.lang || s.audience !== a.audience) bad("cross-language-service", a.id, `다른 언어·대상 서비스 ${sid}`);
    }
    if (a.publishAt !== undefined && a.publishAt !== null && parseTime(a.publishAt) === null) bad("bad-time", a.id, `발행 시각 ${a.publishAt}`);
    if (a.updatedAt !== undefined && parseTime(a.updatedAt) === null) bad("bad-time", a.id, `수정일 ${a.updatedAt}`);
    for (const k of ["topic", "question", "summary"]) if (typeof a[k] !== "string") bad("bad-field", a.id, k);
    if (!Array.isArray(a.body)) bad("bad-field", a.id, "body");
    if (a.translationGroup) {
      const g = groups.get(a.translationGroup) || [];
      g.push(a);
      groups.set(a.translationGroup, g);
    }
  }
  for (const [g, list] of groups) {
    const langs = list.map((a) => a.lang);
    if (new Set(langs).size !== langs.length) bad("group-duplicate-lang", g, "번역 묶음에 같은 언어 2개");
    if (new Set(list.map((a) => a.audience)).size > 1) bad("group-audience-mismatch", g, "업체용과 개인용은 번역 관계가 아님");
  }
  if (problems.length) throw new ValidationError(problems);
}

// 공개 후보: 사람이 승인, 검수 완료, 상태 ready, 발행 시각 도래. 그 밖(누락·알 수 없는 상태 포함)은 비공개.
function selectPublishable(articles, nowMs) {
  const warnings = [];
  const out = [];
  for (const a of articles) {
    if (!KNOWN_STATUS.has(a.status)) { warnings.push(`${a.id}: 알 수 없는 상태 '${a.status}' → 비공개`); continue; }
    if (a.publishAt === undefined || a.publishAt === null) { warnings.push(`${a.id}: 발행 시각 없음 → 비공개`); continue; }
    if (a.approved === true && a.reviewed === true && a.status === "ready" && parseTime(a.publishAt) <= nowMs) out.push(a);
  }
  out.sort((x, y) => parseTime(y.publishAt) - parseTime(x.publishAt) || (x.id < y.id ? -1 : 1));
  return { published: out, warnings };
}

const listPath = (lang) => `${LANGS[lang].dir}/x-guides/`;
const feedPath = (lang) => `${LANGS[lang].dir}/x-guides/feed.xml`;
const articlePath = (a) => `${LANGS[a.lang].dir}/x-guides/${a.pathKey}/`;
const servicePath = (s) => `${LANGS[s.lang].dir}/x-services/${s.pathKey}/`;
const inquiryPath = (s) => `${servicePath(s)}x-inquiry/`;
// 페이지 간 링크는 모두 사이트 루트 기준 상대 경로로 쓴다 (depth 계산).
const rel = (from, to) => "../".repeat(from.split("/").filter(Boolean).length) + to;

function page(lang, title, fromPath, bodyHtml, alternates = []) {
  const alt = alternates.map(([hl, p]) => `<link rel="alternate" hreflang="${escHtml(hl)}" href="${ORIGIN}/${p}">`).join("\n");
  return `<!DOCTYPE html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${escHtml(title)}</title>
<link rel="canonical" href="${ORIGIN}/${fromPath}">
${alt}
<style>body{margin:0;font:16px/1.6 system-ui,sans-serif;color:#1d1d1d}main{max-width:720px;margin:0 auto;padding:16px;overflow-wrap:anywhere}a{color:#1b7a55}input,textarea{box-sizing:border-box;width:100%}button{max-width:100%}</style>
</head>
<body><main>
${bodyHtml}
</main></body>
</html>
`;
}

// 공개 글 목록 하나에서 글·목록·관련 링크·시험 사이트맵·시험 RSS를 모두 만든다.
function render(input, published) {
  const files = new Map();
  const services = new Map(input.services.map((s) => [s.id, s]));
  const byLang = new Map();
  for (const a of published) { if (!byLang.has(a.lang)) byLang.set(a.lang, []); byLang.get(a.lang).push(a); }
  const groupOf = (a) => (a.translationGroup ? published.filter((b) => b.translationGroup === a.translationGroup) : [a]);
  const alternatesOf = (a) => groupOf(a).flatMap((b) => LANGS[b.lang].hreflang.map((hl) => [hl, articlePath(b)]));

  for (const [lang, list] of byLang) {
    const L = LABELS[lang];
    const lp = listPath(lang);
    files.set(lp + "index.html", page(lang, L.list, lp, `<h1>${escHtml(L.list)}</h1>\n<ul>\n${list.map((a) => `<li><a href="${rel(lp, articlePath(a))}">${escHtml(a.question)}</a></li>`).join("\n")}\n</ul>`));
    const items = list.map((a) => `<item><title>${escXml(a.question)}</title><link>${ORIGIN}/${articlePath(a)}</link><guid>${ORIGIN}/${articlePath(a)}</guid><pubDate>${new Date(parseTime(a.publishAt)).toUTCString()}</pubDate><description>${escXml(a.summary)}</description></item>`).join("\n");
    files.set(feedPath(lang), `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"><channel><title>${escXml(L.list)}</title><link>${ORIGIN}/${lp}</link><description>lab</description>\n${items}\n</channel></rss>\n`);
    for (const a of list) {
      const ap = articlePath(a);
      const others = groupOf(a).filter((b) => b !== a);
      const svcLinks = (a.relatedServiceIds || []).map((id) => services.get(id)).map((s) => `<li><a href="${rel(ap, servicePath(s))}">${escHtml(s.name)}</a></li>`).join("\n");
      const langLinks = others.length ? `<p>${escHtml(L.other)}: ${others.map((b) => `<a hreflang="${b.lang}" href="${rel(ap, articlePath(b))}">${escHtml(b.lang)}</a>`).join(" ")}</p>` : "";
      files.set(ap + "index.html", page(lang, a.question, ap,
        `<p><a href="${rel(ap, lp)}">${escHtml(L.back)}</a></p>
<p>${escHtml(a.topic)}</p>
<h1>${escHtml(a.question)}</h1>
<p><strong>${escHtml(a.summary)}</strong></p>
${a.body.map((p) => `<p>${escHtml(p)}</p>`).join("\n")}
<h2>${escHtml(L.related)}</h2>
<ul>
${svcLinks}
</ul>
${langLinks}`, alternatesOf(a)));
    }
  }
  for (const s of input.services) {
    const L = LABELS[s.lang];
    const sp = servicePath(s);
    const ip = inquiryPath(s);
    const back = published.filter((a) => (a.relatedServiceIds || []).includes(s.id));
    const sec = s.sections;
    const block = (h, v) => `<h2>${escHtml(h)}</h2>\n<p>${escHtml(v)}</p>`;
    files.set(sp + "index.html", page(s.lang, s.name, sp,
      `<h1>${escHtml(s.name)}</h1>
${block(L.target, sec.target)}
${block(L.scope, sec.scope)}
${block(L.excluded, sec.excluded)}
${block(L.cost, sec.costChecks)}
${block(L.prepare, sec.prepare)}
<h2>${escHtml(L.fields)}</h2>
<ul>${sec.inquiryFields.map((f) => `<li>${escHtml(f)}</li>`).join("")}</ul>
<p><a href="${rel(sp, ip)}">${escHtml(L.inquiry)}</a></p>
${back.length ? `<h2>${escHtml(L.articles)}</h2>\n<ul>\n${back.map((a) => `<li><a href="${rel(sp, articlePath(a))}">${escHtml(a.question)}</a></li>`).join("\n")}\n</ul>` : ""}`));
    files.set(ip + "index.html", page(s.lang, L.inquiry, ip,
      `<p><a href="${rel(ip, sp)}">${escHtml(s.name)}</a></p>
<h1>${escHtml(L.inquiry)}</h1>
<form onsubmit="return false">
${sec.inquiryFields.map((f) => `<label>${escHtml(f)}<input disabled value="[가상]"></label>`).join("\n")}
<button type="button" disabled>${escHtml(L.send)}</button>
</form>`));
  }
  const lastmod = (a) => new Date(parseTime(a.updatedAt || a.publishAt)).toISOString().slice(0, 10);
  const urls = [
    ...[...byLang.keys()].sort().map((lang) => `<url><loc>${ORIGIN}/${listPath(lang)}</loc></url>`),
    ...published.map((a) => `<url><loc>${ORIGIN}/${articlePath(a)}</loc><lastmod>${lastmod(a)}</lastmod></url>`).sort(),
    ...input.services.map((s) => `<url><loc>${ORIGIN}/${servicePath(s)}</loc></url>`).sort(),
  ];
  files.set("x-sitemap.xml", `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`);
  return files;
}

// 출력 폴더는 OS 임시 폴더 안이어야 한다. 매번 비운 뒤 다시 써서 이전 결과(승인 취소된 글)가 남지 않게 한다.
function assertTempDir(dir) {
  const tmp = fs.realpathSync(os.tmpdir());
  const real = fs.realpathSync(dir);
  if (!real.startsWith(tmp + path.sep)) throw new Error(`OS 임시 폴더 밖에는 쓰지 않음: ${dir}`);
  return real;
}

function build(input, now, outDir) {
  const nowMs = parseTime(now);
  if (nowMs === null) throw new Error(`기준 시각 형식 오류: ${now}`);
  validate(input);
  const { published, warnings } = selectPublishable(input.articles, nowMs);
  const files = render(input, published);
  const root = assertTempDir(outDir);
  for (const name of fs.readdirSync(root)) fs.rmSync(path.join(root, name), { recursive: true, force: true });
  for (const [rp, content] of [...files].sort()) {
    const target = path.resolve(root, rp);
    if (!target.startsWith(root + path.sep)) throw new Error(`경로 이탈: ${rp}`);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }
  return { published: published.map((a) => a.id), warnings, files: [...files.keys()].sort() };
}

module.exports = { ORIGIN, LANGS, ValidationError, parseTime, validate, selectPublishable, render, build, articlePath, servicePath, inquiryPath, listPath, feedPath, escHtml };
