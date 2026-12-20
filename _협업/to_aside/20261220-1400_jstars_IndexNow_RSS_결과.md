# [jstars] IndexNow·RSS 결과 (2026-12-20)
- PR: 이 PR (브랜치 `claude/indexnow-rss-1220`, 최신 main 기준, GA4 PR과 분리). **병합 즉시 라이브(GitHub Pages). 사장님 직접 병합.** 자동 병합·승인 파일 없음.
- 변경 파일(허용 범위 내): 루트 IndexNow 공개 키 파일 `{32자 hex}.txt` 1개(이름=내용, 새로 생성, 값은 문서에 쓰지 않음), `rss.xml`(생성물), `tools/build-guide.py`(RSS 생성 함수 추가만, 기존 출력 변화 없음), `tools/indexnow.py`, `tools/test_indexnow.py`, `.github/workflows/indexnow.yml`(새 파일, 기존 `static.yml` 미수정)
- RSS: 한국어 가이드만, `content/guide/*.ko.md` 중 발행된 글(현재 1개). 제목·설명·발행일(front matter)·영구 링크(`/ko/guide/<slug>/`)·본문, 이미지·링크는 절대 주소. 시계를 읽지 않아 같은 입력이면 동일(2회 빌드 `cmp` 동일). `draft: true` 글은 제외하는 규칙 포함. CTA·연락처·추적값 없음.
- 알림 구조: 배포 워크플로 성공(main push, 1회차 시도) 뒤에만 별도 워크플로가 실행. `content/guide/*.md`가 추가/수정된 파일만 대상(글 주소+해당 언어 목록). 삭제·레이아웃·GA·PDF·협업 문서만 바뀌면 0건. 제출 전 라이브 검증(키 파일 200·내용 일치, 각 주소 200·자기 canonical·사이트맵 포함·noindex 없음). api.indexnow.org와 네이버 각 1회 요청, 재시도 없음, 로그에는 건수·HTTP 상태만. 이 단계 실패는 `continue-on-error`라 배포에 영향 없음. PR 빌드·설치에서는 외부 요청 없음.
- 자체검증
| 항목 | 결과 |
|---|---|
| RSS 2회 생성 동일, XML 파싱 정상, 글 1개, 링크 절대 주소·중복 없음 | PASS |
| 기존 HTML·sitemap·robots·CNAME·llms.txt 변경 | 0 (diff는 `build-guide.py`만 수정) |
| 사이트맵 40개 URL 전부 저장소에 대응 파일 존재(로컬) | PASS |
| 모의 테스트 6종: 추가/수정, 변경 없음, 키 없음·불일치, 비정상 페이지, 중복·미리보기, 429 응답·키 미노출 | PASS |
| 라이브 200·실제 접수 | 미확인(병합 전, 이 환경은 외부 접근 제한) |
- 남은 한계·판단 필요:
  - 요청서 기준선(사이트맵 28·가이드 23)과 달리 현재 main 사이트맵은 40개다. 병합 후 Aside가 당시 목록과 대조해 최초 제출 범위를 정할 것.
  - 최초 일괄 제출(기존 가이드)과 네이버 서치어드바이저 RSS 등록은 코드 PR 범위 밖. 병합 후 Aside가 진행.
  - 알림은 병합 커밋의 첫 부모와의 차이로 계산한다. 여러 커밋을 한 번에 push하면 마지막 커밋 diff만 본다(PR 병합 방식이면 문제 없음).
  - `rss.xml` 자동 발견용 `<link rel="alternate">`는 HTML 변경 금지라 넣지 않음. 네이버에는 주소를 직접 제출.
  - `static.yml`은 저장소 전체를 배포하므로 키 파일과 `rss.xml`이 루트에 공개된다(의도된 동작).
  - 새 워크플로는 기본 브랜치의 파일로 동작하므로 병합 후 첫 가이드 변경 때 처음 실행된다. 첫 실행 로그 확인 권장.
  - `.github/` 변경이라 CLAUDE.md 4번 목록에 해당한다(자동 병합 대상 아님).
