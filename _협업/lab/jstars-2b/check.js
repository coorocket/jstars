#!/usr/bin/env node
"use strict";
// 사용법: node _협업/lab/jstars-2b/check.js [--keep]
// 매번 새 OS 임시 폴더에서만 결과를 만들고, 끝나면 그 폴더만 지운다 (--keep 이면 남기고 경로를 출력).
// 거부해야 할 입력이 허용되거나 기대와 다르면 종료 코드 1.
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const lib = require("./lib");
const fx = require("./fixtures");

const KEEP = process.argv.includes("--keep");
const REPO = path.resolve(__dirname, "../../..");
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), "jstars-2b-"));
const rows = [];
const check = (name, expected, observed) => {
  const ok = JSON.stringify(expected) === JSON.stringify(observed);
  rows.push({ name, expected, observed, ok });
};
const clone = (o) => JSON.parse(JSON.stringify(o));
let n = 0;
const newDir = () => { const d = path.join(ROOT, `run${++n}`); fs.mkdirSync(d); return d; };
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
const filesOf = (dir) => walk(dir).map((f) => path.relative(dir, f).split(path.sep).join("/")).sort();
const readAll = (dir) => filesOf(dir).map((f) => fs.readFileSync(path.join(dir, f), "utf8")).join("\n");
const hashDir = (dir) => crypto.createHash("sha256").update(filesOf(dir).map((f) => f + "\0" + fs.readFileSync(path.join(dir, f), "utf8")).join("\0")).digest("hex");
const exists = (dir, p) => fs.existsSync(path.join(dir, p));

// 저장소 상태 지문: 시험 전후로 저장소 안 파일이 바뀌지 않았는지 (.git 제외)
const repoPrint = () => {
  const list = [];
  const go = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.name === ".git") continue; const p = path.join(d, e.name); if (e.isDirectory()) go(p); else { const st = fs.statSync(p); list.push(`${path.relative(REPO, p)}:${st.size}:${st.mtimeMs}`); } } };
  go(REPO);
  return crypto.createHash("sha256").update(list.sort().join("\n")).digest("hex");
};

// 내부 링크 검사: href 가 가리키는 파일이 출력 안에 있는지
function linkReport(dir) {
  const broken = [];
  const edges = [];
  for (const f of filesOf(dir).filter((x) => x.endsWith(".html"))) {
    const html = fs.readFileSync(path.join(dir, f), "utf8");
    for (const m of html.matchAll(/<a [^>]*href="([^"]+)"/g)) {
      const href = m[1];
      const target = path.posix.normalize(path.posix.join(path.posix.dirname(f), href));
      const file = target.endsWith("/") ? target + "index.html" : target;
      if (target.startsWith("..") || !exists(dir, file)) broken.push(`${f} -> ${href}`);
      edges.push([f, file]);
    }
  }
  return { broken, edges };
}
const linksTo = (edges, from, to) => edges.some(([a, b]) => a === from && b === to);

function expectReject(name, mutate, code) {
  const input = fx.input();
  mutate(input);
  let observed = "허용됨";
  try { lib.build(input, fx.T0, newDir()); } catch (e) { observed = e instanceof lib.ValidationError ? e.problems.map((p) => p.code).filter((c) => c === code)[0] || e.problems.map((p) => p.code).join(",") : `오류:${e.message}`; }
  check(`거부: ${name}`, code, observed);
}

const before = repoPrint();
try {
  // 1. 정상 입력
  const d1 = newDir();
  const r1 = lib.build(fx.input(), fx.T0, d1);
  check("정상 입력: 공개 글", ["a1", "a2", "a3", "a4", "a5"], [...r1.published].sort());
  check("정상 입력: 경고(날짜 없음·알 수 없는 상태 → 비공개)", 2, r1.warnings.length);
  check("가상 서비스 상세 3종", ["ko/x-services/clinic/index.html", "zh-cn/x-services/medical/index.html", "zh-tw/x-services/medical/index.html"], r1.files.filter((f) => /x-services\/[a-z]+\/index\.html$/.test(f)));
  check("영어·홍콩 전용 출력 없음", [], r1.files.filter((f) => /^(en|zh-hk)\//.test(f)));
  const { broken, edges } = linkReport(d1);
  check("깨진 내부 링크", [], broken);
  const all1 = readAll(d1);
  check("영어 상세·홍콩 복제로 가는 링크", 0, (all1.match(/href="[^"]*\/(en|zh-hk)\//g) || []).length);

  // 2. 흐름: 목록 → 글 → 같은 언어 상세 → 모의 문의, 상세 → 글(역방향)
  for (const [lang, art, svc] of [["ko", "prep-ko", "clinic"], ["zh-tw", "prep-tw", "medical"], ["zh-cn", "prep-cn", "medical"]]) {
    const list = `${lang}/x-guides/index.html`, a = `${lang}/x-guides/${art}/index.html`, s = `${lang}/x-services/${svc}/index.html`, q = `${lang}/x-services/${svc}/x-inquiry/index.html`;
    check(`흐름 ${lang}: 목록→글→상세→문의, 상세→글, 글→목록`, [true, true, true, true, true], [linksTo(edges, list, a), linksTo(edges, a, s), linksTo(edges, s, q), linksTo(edges, s, a), linksTo(edges, a, list)]);
  }
  const inq = fs.readFileSync(path.join(d1, "ko/x-services/clinic/x-inquiry/index.html"), "utf8");
  check("모의 문의: 전송 불가(비활성 버튼·action 없음)", [true, false], [/<button type="button" disabled>/.test(inq), /action=|method=/.test(inq)]);

  // 3. 단일 목록: 목록·RSS·사이트맵·상세 역링크가 같은 공개 글 집합을 쓴다
  const sitemap = fs.readFileSync(path.join(d1, "x-sitemap.xml"), "utf8");
  for (const lang of ["ko", "zh-tw", "zh-cn"]) {
    const list = [...fs.readFileSync(path.join(d1, `${lang}/x-guides/index.html`), "utf8").matchAll(/href="\.\.\/\.\.\/([^"]+)"/g)].map((m) => m[1]).sort();
    const rss = [...fs.readFileSync(path.join(d1, `${lang}/x-guides/feed.xml`), "utf8").matchAll(/<link>https:\/\/lab\.invalid\/([^<]+x-guides\/[^<]+)<\/link>/g)].map((m) => m[1]).sort();
    const sm = [...sitemap.matchAll(new RegExp(`<loc>https://lab\\.invalid/(${lang}/x-guides/[^<]+/)</loc>`, "g"))].map((m) => m[1]).sort();
    const back = filesOf(d1).filter((f) => f.startsWith(`${lang}/x-services/`) && f.endsWith("/index.html") && !f.includes("x-inquiry"))
      .flatMap((f) => [...fs.readFileSync(path.join(d1, f), "utf8").matchAll(/href="\.\.\/\.\.\/\.\.\/([^"]+x-guides\/[^"]+)"/g)].map((m) => m[1])).sort();
    check(`단일 목록 ${lang}: 목록=RSS=사이트맵=상세 역링크`, [list, list, list], [rss, sm, back]);
  }

  // 4. 비공개 6종: 단독 파일과 모든 발견 경로에서 0
  for (const id of ["p1", "p2", "p3", "p4", "p5", "p6"]) {
    const token = `PRIVATE-${id.toUpperCase()}`;
    check(`비공개 ${id}: 파일·제목·경로 노출`, [false, 0, 0], [r1.files.some((f) => f.includes(`private-${id}`)), all1.split(token).length - 1, all1.split(`private-${id}`).length - 1]);
  }

  // 5. 한국 시간 발행 직전·정각·직후 (a4 = T0)
  const at = (now) => lib.build(fx.input(), now, newDir()).published.includes("a4");
  check("발행 직전 08:59:59 KST", false, at("2026-12-20T08:59:59+09:00"));
  check("발행 정각 09:00:00 KST", true, at("2026-12-20T09:00:00+09:00"));
  check("발행 정각을 UTC로 표기(00:00Z)", true, at("2026-12-20T00:00:00Z"));
  check("발행 직후 09:00:01 KST", true, at("2026-12-20T09:00:01+09:00"));

  // 6. 승인 취소 후 같은 폴더에서 재생성: 이전 글이 남지 않음, 빈 언어 목록 없음
  const d6 = newDir();
  lib.build(fx.input(), fx.T0, d6);
  const had = exists(d6, "zh-tw/x-guides/prep-tw/index.html");
  const revoked = fx.input();
  revoked.articles.find((a) => a.id === "a2").approved = false;
  lib.build(revoked, fx.T0, d6);
  const all6 = readAll(d6);
  check("승인 취소 재생성: 이전 파일·경로·제목", [true, false, 0, 0], [had, exists(d6, "zh-tw/x-guides/prep-tw/index.html"), all6.split("prep-tw").length - 1, all6.split("[lab] a2 question").length - 1]);
  check("승인 취소 재생성: 번체 빈 목록·빈 RSS 만들지 않음", [false, false, 0], [exists(d6, "zh-tw/x-guides/index.html"), exists(d6, "zh-tw/x-guides/feed.xml"), (all6.match(/zh-tw\/x-guides\//g) || []).length]);
  const a3 = fs.readFileSync(path.join(d6, "zh-cn/x-guides/prep-cn/index.html"), "utf8");
  check("승인 취소 재생성: 간체 글의 언어 연결에서 번체 제거", [0, 1], [(a3.match(/hreflang="zh-(TW|HK)"/g) || []).length, (a3.match(/rel="alternate"/g) || []).length]);
  check("승인 취소 재생성: 깨진 링크", [], linkReport(d6).broken);

  // 7. 번역 관계: 묶음만 연결, 억지 연결 없음
  const a2h = fs.readFileSync(path.join(d1, "zh-tw/x-guides/prep-tw/index.html"), "utf8");
  check("번역 묶음 g1: 번체 글의 언어 연결(zh-TW·zh-HK 자기, zh-CN 상대)", ["zh-CN", "zh-HK", "zh-TW"], [...a2h.matchAll(/<link rel="alternate" hreflang="([^"]+)"/g)].map((m) => m[1]).sort());
  const a4h = fs.readFileSync(path.join(d1, "zh-cn/x-guides/boundary/index.html"), "utf8");
  check("번역 관계 없는 글: 다른 언어 연결 없음", ["zh-CN"], [...a4h.matchAll(/<link rel="alternate" hreflang="([^"]+)"/g)].map((m) => m[1]));
  const a1h = fs.readFileSync(path.join(d1, "ko/x-guides/prep-ko/index.html"), "utf8");
  check("한국어(업체) 글: 개인용 중국어 글과 연결 없음", 0, (a1h.match(/zh-(tw|cn)\//g) || []).length);

  // 8. 특수문자: HTML·XML 안전 표시
  const a5h = fs.readFileSync(path.join(d1, "ko/x-guides/escape/index.html"), "utf8");
  const kofeed = fs.readFileSync(path.join(d1, "ko/x-guides/feed.xml"), "utf8");
  check("특수문자 HTML: 원문 태그 없음·이스케이프 있음", [false, true], [/<script>alert/.test(a5h), a5h.includes("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;q&#39;")]);
  check("특수문자 XML(RSS): 원문 태그 없음·이스케이프 있음", [false, true, false], [/<script>alert/.test(kofeed), kofeed.includes("&lt;script&gt;"), /&(?!amp;|lt;|gt;|quot;|#39;)/.test(kofeed)]);

  // 9. 날짜가 바뀌어도 주소 불변
  const moved = fx.input();
  for (const a of moved.articles) if (a.id === "a1") { a.publishAt = "2026-11-01T10:00:00+09:00"; a.updatedAt = "2026-12-01T10:00:00+09:00"; }
  check("발행일·수정일 변경 시 출력 경로 동일", r1.files, lib.build(moved, fx.T0, newDir()).files);

  // 10. 재실행 일관성: 같은 입력 두 번 → 해시 동일
  const dA = newDir(), dB = newDir();
  lib.build(fx.input(), fx.T0, dA);
  lib.build(fx.input(), fx.T0, dB);
  check("같은 입력 2회 결과 해시", hashDir(dA), hashDir(dB));

  // 11. 잘못된 입력 거부 (원인 코드)
  const A = (input, id) => input.articles.find((a) => a.id === id);
  expectReject("중복 ID", (i) => { A(i, "a5").id = "a1"; }, "duplicate-id");
  expectReject("중복 경로", (i) => { A(i, "a5").pathKey = "prep-ko"; }, "duplicate-path");
  expectReject("다른 언어 서비스 연결", (i) => { A(i, "a2").relatedServiceIds = ["svc-cn-medical"]; }, "cross-language-service");
  expectReject("없는 서비스", (i) => { A(i, "a1").relatedServiceIds = ["svc-none"]; }, "missing-service");
  expectReject("경로 이탈 ../", (i) => { A(i, "a1").pathKey = "../outside"; }, "bad-path");
  expectReject("경로 이탈 a/b", (i) => { A(i, "a1").pathKey = "a/b"; }, "bad-path");
  expectReject("없는 날짜 2026-02-30", (i) => { A(i, "a1").publishAt = "2026-02-30T09:00:00+09:00"; }, "bad-time");
  expectReject("시간대 없는 시각", (i) => { A(i, "a1").publishAt = "2026-12-20T09:00:00"; }, "bad-time");
  expectReject("영어 상세", (i) => { A(i, "a1").lang = "en"; }, "unsupported-lang");
  expectReject("홍콩 전용 복제", (i) => { A(i, "a2").lang = "zh-HK"; }, "unsupported-lang");
  expectReject("번역 묶음에 같은 언어 2개", (i) => { A(i, "a4").translationGroup = "g1"; }, "group-duplicate-lang");
  expectReject("업체용·개인용 번역 묶음", (i) => { A(i, "a1").translationGroup = "g1"; }, "group-audience-mismatch");
  expectReject("한국어 글을 개인 대상으로", (i) => { A(i, "a1").audience = "personal"; }, "audience-mismatch");

  // 12. 출력 위치: 임시 폴더 밖 거부, 저장소 변화 없음
  let outside = "허용됨";
  try { lib.build(fx.input(), fx.T0, __dirname); } catch (e) { outside = e.message.startsWith("OS 임시 폴더 밖") ? "거부" : e.message; }
  check("저장소 안으로 출력 시도", "거부", outside);
  check("시험 전후 저장소 파일 변화", before, repoPrint());
} catch (e) {
  rows.push({ name: "예상하지 못한 오류", expected: "없음", observed: e.stack, ok: false });
}

const fails = rows.filter((r) => !r.ok).length;
const short = (v) => { const s = typeof v === "string" ? v : JSON.stringify(v); return s.length > 90 ? s.slice(0, 87) + "..." : s; };
console.log("| 검사 | 기대값 | 관찰값 | 판정 |\n|---|---|---|---|");
for (const r of rows) console.log(`| ${r.name} | ${short(r.expected).replace(/\|/g, "\\|")} | ${short(r.observed).replace(/\|/g, "\\|")} | ${r.ok ? "PASS" : "FAIL"} |`);
if (KEEP) console.log(`\n결과 폴더를 남김: ${ROOT}`);
else fs.rmSync(ROOT, { recursive: true, force: true });
console.log(`\n${rows.length - fails} PASS / ${fails} FAIL · 임시 폴더 ${KEEP ? "유지" : fs.existsSync(ROOT) ? "남음(FAIL)" : "삭제됨"}`);
if (fails || (!KEEP && fs.existsSync(ROOT))) process.exitCode = 1;
