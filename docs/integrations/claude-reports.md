# Claude 루틴 리포트를 오감으로 받기 ("받은 리포트")

대표님이 예약해 둔 Claude 루틴(예: 듣다 서버·매장 재생 점검, 결제·미납 점검, 09:00/21:00 정기 리포트)의 결과를
Claude 앱·Slack 알림과 함께 **오감 워크스페이스의 "받은 리포트"** 에도 쌓이게 하는 기능입니다.

- 루틴이 오감 API 로 리포트를 보내면 **받은 리포트** 메뉴에 쌓입니다.
- 동시에 리포트 열람 권한(`reports.read`)이 있는 구성원에게 인앱 알림(종류: 리포트)이 갑니다.
  알림을 누르면 해당 리포트가 바로 열리고, 열면 알림은 읽음 처리됩니다.
- 기본 권한: **대표(OWNER)** 와 **임원(EXECUTIVE)** 이 열람할 수 있습니다. 토큰 발급·폐기와 리포트 삭제는 대표만 할 수 있습니다(`integrations.manage`).
  다른 사람에게 열어 주려면 설정 › 역할·권한에서 "받은 리포트 열람" 을 부여하세요.

## 1. 토큰 만들기

1. 오감에 대표 계정으로 로그인합니다.
2. 왼쪽 메뉴 **설정 › 외부 연동** 으로 이동합니다.
3. **토큰 만들기** 를 누르고 이름(예: `Claude 듣다 점검 루틴`)과 기본 출처(예: `듣다`)를 입력한 뒤 **만들기** 를 누릅니다.
4. 화면에 `oog_` 로 시작하는 토큰이 **한 번만** 표시됩니다. **복사** 를 눌러 바로 아래 2장처럼 저장하세요.
   이 창을 닫으면 다시 볼 수 없습니다(서버에는 해시만 저장됩니다). 잃어버렸다면 새로 만들고 예전 토큰은 **폐기** 하세요.

토큰은 목록에서 앞 8자(예: `oog_ab12…`), 마지막 사용 시각, 상태로 구분할 수 있습니다. 발급·폐기·리포트 수신은 모두 감사 로그에 남습니다.

## 2. Claude 루틴에 토큰 저장하기 (권장)

토큰을 **프롬프트나 대화에 붙여 넣지 마세요.** 루틴이 실행되는 Claude 환경의 **네트워크 비밀값(network secret)** 으로 저장하면,
요청이 나갈 때 프록시가 헤더를 자동으로 붙여 주므로 토큰이 채팅·프롬프트·로그에 나타나지 않습니다.

- 호스트: `oogam.co.kr`
- 헤더 이름: `X-Oogam-Token`
- 값: 1장에서 복사한 토큰 (접두어 없이 토큰 그대로)

이렇게 저장했다면 루틴 프롬프트에는 "결과를 `https://oogam.co.kr/api/v1/integrations/reports` 로 POST 하라" 는 지시만 두면 됩니다.
(헤더를 직접 붙여야 하는 도구라면 `Authorization: Bearer <토큰>` 형식도 받습니다.)

## 3. API

```
POST https://oogam.co.kr/api/v1/integrations/reports
Content-Type: application/json
X-Oogam-Token: <토큰>          (또는 Authorization: Bearer <토큰>)
```

| 필드 | 필수 | 설명 |
|---|---|---|
| `title` | 예 | 제목, 최대 200자 |
| `body` | | 본문(마크다운: 제목·목록·표·코드 블록·링크), 최대 20,000자 |
| `source` | | 출처, 최대 60자. 없으면 토큰의 기본 출처 → 토큰 이름 순으로 채움 |
| `kind` | | 종류, 최대 60자 (예: `store_check`) |
| `severity` | | `info`(기본) · `success` · `warning` · `error` — 대소문자 무관 |
| `link` | | 원문 링크, `https://` 만 허용 |
| `dedupeKey` | | 중복 방지 키, 최대 200자. 24시간 안에 같은 키가 다시 오면 새로 만들지 않음 |
| `occurredAt` | | 발생 시각(ISO 8601, 예: `2026-12-12T09:00:00+09:00`). 없으면 받은 시각 |
| `notify` | | `false` 면 알림 없이 쌓기만 함 (기본 `true`) |

정의되지 않은 필드를 보내면 400 으로 거부됩니다.

응답:

| 상태 | 의미 |
|---|---|
| `201` `{"id":"…","duplicate":false}` | 새로 저장됨 |
| `200` `{"id":"…","duplicate":true}` | 24시간 안에 같은 `dedupeKey` 가 있어 기존 리포트를 돌려줌 (알림 없음) |
| `400` | 입력 오류 (메시지에 이유) |
| `401` | 토큰 없음·틀림·폐기됨 (모두 같은 메시지) |
| `429` | 토큰당 분당 60건 초과 |

예시 (`<토큰>` 자리는 실제 값으로 바꾸지 말고 2장의 네트워크 비밀값을 쓰는 것을 권장):

```bash
curl -X POST https://oogam.co.kr/api/v1/integrations/reports \
  -H "X-Oogam-Token: <토큰>" \
  -H "Content-Type: application/json" \
  -d '{"source":"듣다","severity":"warning","title":"...","body":"..."}'
```

## 4. 듣다 점검 루틴용 추천 JSON

`dedupeKey` 에 날짜·회차를 넣어 두면 루틴이 재시도하거나 두 번 실행돼도 같은 리포트가 한 번만 쌓입니다.
문제가 없을 때는 `success`, 확인이 필요하면 `warning`, 장애·결제 실패는 `error` 를 권장합니다.

서버·매장 재생 점검:

```json
{
  "source": "듣다",
  "kind": "store_check",
  "severity": "warning",
  "title": "매장 재생 점검: 2곳 응답 없음",
  "body": "## 요약\n- 점검 매장 42곳 중 40곳 정상\n\n| 매장 | 상태 | 마지막 재생 |\n|---|---|---|\n| 강남점 | 응답 없음 | 08:12 |\n| 홍대점 | 응답 없음 | 07:55 |",
  "dedupeKey": "store_check:2026-12-12T09",
  "occurredAt": "2026-12-12T09:00:00+09:00"
}
```

결제·미납 점검 (회원 개인정보는 본문에 최소한으로만 적으세요):

```json
{
  "source": "듣다",
  "kind": "billing_check",
  "severity": "error",
  "title": "결제 점검: 미납 3건",
  "body": "- 신규 미납 3건, 누적 미납 11건\n- 자세한 목록은 결제 관리자 화면에서 확인",
  "dedupeKey": "billing_check:2026-12-12"
}
```

정기 리포트(09:00 / 21:00):

```json
{
  "source": "듣다",
  "kind": "daily_report",
  "severity": "info",
  "title": "듣다 정기 리포트 (12/12 09:00)",
  "body": "## 서버\n- 정상\n\n## 매장\n- 재생 중 40 / 42\n\n## 결제\n- 오늘 결제 18건, 실패 0건",
  "dedupeKey": "daily_report:2026-12-12-AM"
}
```

## 5. 운영 메모

- 받은 리포트 화면: 왼쪽 메뉴 **받은 리포트** (`/admin/reports`). 출처·중요도·검색어로 거를 수 있고, `?id=<리포트 ID>` 로 바로 열 수 있습니다.
- 토큰이 새어 나갔다고 의심되면 **설정 › 외부 연동** 에서 즉시 **폐기** 하고 새 토큰을 발급해 루틴의 네트워크 비밀값을 바꾸세요.
- DB 권한(Supabase): `infra/supabase/oogam_app_phase8.sql` 을 마이그레이션 적용 후 실행해야 합니다.

## 6. 받은 리포트 처리 흐름 (9단계)

- **처리 상태**: 신규(NEW) → 확인함(ACKNOWLEDGED) → 처리 중(IN_PROGRESS) → 해결(RESOLVED) / 무시(IGNORED). 새로 들어온 리포트는 모두 `신규` 입니다.
- **권한**: `reports.read` 는 열람·메모 남기기·업무로 만들기(업무 작성 권한 `tasks.write` 도 필요), `reports.manage`(받은 리포트 처리, 기본 최고관리자·임원)는 상태·담당자 변경과 일괄 처리를 합니다.
- **담당자**: `reports.read` 가 있는 활성 구성원만 지정할 수 있고, 지정되면 그 사람에게 알림이 갑니다. 담당 리포트에 다른 사람이 메모를 남겨도 알림이 갑니다.
- **메모·처리 기록**: 상세 화면 아래에 메모와 상태·담당자 변경, 업무 등록 기록이 시간순으로 쌓입니다.
- **빠른 필터**: 전체 / 열린 것 / 내 담당 / 미배정. 대시보드 '오늘 할 일' 에도 내 담당·미배정 열린 리포트 수가 보입니다.
- **묶어 보기**: 출처·종류가 같고 제목에서 숫자·날짜·시각·UUID 를 뺀 모양이 같은 리포트를 한 묶음으로 보여 줍니다 (예: `NOC 경보: 3곳 응답 없음` 과 `NOC 경보: 12곳 응답 없음`). 묶음을 누르면 목록이 그 묶음으로 걸러지고, **모두 해결** 로 묶음의 열린 리포트를 한 번에 해결합니다.
- **자동 해결**: `kind: "brand_player_recovered"` 리포트가 오면 같은 출처의 열린 `brand_player_down` 리포트 중 대상이 같은 것을 `해결` 로 바꾸고 "복구 알림으로 자동 해결" 기록을 남깁니다. 대상은 제목의 마지막 대시(` - `) 또는 콜론 뒤 글자(예: `브랜드 플레이어 중단 - 강남점` ↔ `브랜드 플레이어 복구 - 강남점`)나, 종류 이름을 뺀 `dedupeKey`(예: `brand_player_down:store-42` ↔ `brand_player_recovered:store-42`)로 맞춥니다. 루틴에서 두 알림의 제목 끝이나 dedupeKey 의 대상 부분을 똑같이 보내 주세요.
- **통계**: 목록 위 **통계** 탭에서 일별 중요도별 건수, 종류별 합계, 열린 건수, 평균 해결 시간을 봅니다.
- API: `PATCH /api/v1/reports/:id` `{status?, assigneeId?}`, `POST /api/v1/reports/bulk` `{ids (≤200) | groupKey, status?, assigneeId?}`, `GET|POST /api/v1/reports/:id/notes`, `GET /api/v1/reports/groups?days=7`, `GET /api/v1/reports/stats?days=30`, `GET /api/v1/reports/assignees`, `POST /api/v1/reports/:id/task` `{projectId?, title?, assigneeIds?, dueDate?}`. 목록 필터: `status=NEW,IN_PROGRESS`, `open=true`, `assignee=me|unassigned|<사용자 ID>`, `kind=`, `group=<묶음 key>`.
- DB 권한(Supabase): `infra/supabase/oogam_app_phase9.sql` 을 마이그레이션 적용 후 실행합니다.
