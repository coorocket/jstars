"use strict";
// 가상 입력. 실제 서비스명·가격·정책·연락처·고객 문의를 쓰지 않는다.
// 기준 시각 T0 = 2026-12-20 09:00 한국 시간.
const T0 = "2026-12-20T09:00:00+09:00";

function services() {
  const sec = (tag, fields) => ({
    target: `${tag} target`, scope: `${tag} scope`, excluded: `${tag} excluded`,
    costChecks: `${tag} cost-check items (no amount)`, prepare: `${tag} prepare`, inquiryFields: fields,
  });
  return [
    { id: "svc-ko-clinic", lang: "ko", audience: "business", pathKey: "clinic", name: "[가상] 병원 상세", sections: sec("[가상]", ["업종·요청 업무", "날짜와 시작 시각(한국 기준)", "장소(지역)", "예상 소요 시간", "인원"]) },
    { id: "svc-tw-medical", lang: "zh-TW", audience: "personal", pathKey: "medical", name: "[虛擬] 醫療詳情", sections: sec("[虛擬]", ["服務項目", "日期與開始時間（韓國時間）", "地點", "預計時長", "人數"]) },
    { id: "svc-cn-medical", lang: "zh-CN", audience: "personal", pathKey: "medical", name: "[虚拟] 医疗详情", sections: sec("[虚拟]", ["服务项目", "日期和开始时间（韩国时间）", "地点", "预计时长", "人数"]) },
  ];
}

const art = (o) => ({
  audience: o.lang === "ko" ? "business" : "personal",
  topic: "[lab] topic", question: `[lab] ${o.id} question`, summary: `[lab] ${o.id} summary`, body: [`[lab] ${o.id} body`],
  reviewed: true, approved: true, status: "ready", publishAt: "2026-12-10T10:00:00+09:00", updatedAt: "2026-12-11T10:00:00+09:00",
  ...o,
});

// 정상 입력: 공개 5건 + 비공개 6건 (토큰 PRIVATE-xx 로 노출 여부를 찾는다)
function articles() {
  return [
    art({ id: "a1", lang: "ko", pathKey: "prep-ko", relatedServiceIds: ["svc-ko-clinic"] }),
    art({ id: "a2", lang: "zh-TW", pathKey: "prep-tw", relatedServiceIds: ["svc-tw-medical"], translationGroup: "g1" }),
    art({ id: "a3", lang: "zh-CN", pathKey: "prep-cn", relatedServiceIds: ["svc-cn-medical"], translationGroup: "g1" }),
    art({ id: "a4", lang: "zh-CN", pathKey: "boundary", relatedServiceIds: ["svc-cn-medical"], publishAt: T0, updatedAt: T0 }),
    art({ id: "a5", lang: "ko", pathKey: "escape", relatedServiceIds: ["svc-ko-clinic"], question: `<script>alert("x")</script> & 'q' ESCAPE-TOKEN`, summary: `a < b & c > d "e"` }),
    art({ id: "p1", lang: "ko", pathKey: "private-p1", question: "PRIVATE-P1 draft", status: "draft", relatedServiceIds: ["svc-ko-clinic"] }),
    art({ id: "p2", lang: "zh-TW", pathKey: "private-p2", question: "PRIVATE-P2 unreviewed", reviewed: false, relatedServiceIds: ["svc-tw-medical"] }),
    art({ id: "p3", lang: "zh-CN", pathKey: "private-p3", question: "PRIVATE-P3 unapproved", approved: false, relatedServiceIds: ["svc-cn-medical"] }),
    art({ id: "p4", lang: "zh-CN", pathKey: "private-p4", question: "PRIVATE-P4 future", publishAt: "2026-12-21T09:00:00+09:00", relatedServiceIds: ["svc-cn-medical"], translationGroup: "g2" }),
    art({ id: "p5", lang: "ko", pathKey: "private-p5", question: "PRIVATE-P5 no-date", publishAt: undefined, relatedServiceIds: ["svc-ko-clinic"] }),
    art({ id: "p6", lang: "zh-TW", pathKey: "private-p6", question: "PRIVATE-P6 unknown-status", status: "publishd", relatedServiceIds: ["svc-tw-medical"], translationGroup: "g2" }),
  ];
}

const input = () => ({ services: services(), articles: articles() });

module.exports = { T0, input, art };
