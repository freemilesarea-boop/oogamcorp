# 총 매출로 결제 보내기 (247streams 등 DB 를 직접 읽을 수 없는 서비스)

회사 총 매출(관리자 → 재무 → 총 매출)은 srr.kr·듣다·스튜디오보다 DB 의 `oogam_feed.revenue` 뷰를 읽어 온다.
DB 를 읽을 수 없는 서비스는 결제가 생기거나 바뀔 때 아래 API 로 보낸다.

## 토큰
- 오감 관리자 → 설정 → 외부 연동 → **토큰 만들기**
- 기본 출처: **247streams** (이 값이어야 247streams 매출로 들어간다. 다른 기본 출처 토큰은 403)
- 발급된 토큰(`oog_…`)은 서비스 서버의 환경 변수(예: `OOGAM_REVENUE_TOKEN`)에만 넣는다. 코드·로그·채팅에 남기지 않는다.

## 요청
```
POST https://oogam.co.kr/api/v1/integrations/revenue
Authorization: Bearer <토큰>
Content-Type: application/json

{
  "entries": [
    {
      "externalId": "payment:123",          // 서비스 안의 결제 ID (필수, 200자 이하). 같은 값으로 다시 보내면 덮어쓴다
      "category": "월 구독",                 // 매출 분류 (필수, 60자 이하) 예: 월 구독, 기업 구독
      "product": "스탠다드",                 // 요금제·상품 이름 (선택)
      "amount": 19900,                       // 결제 금액(원, 부가세 포함)
      "refundAmount": 0,                     // 환불·취소 금액 (선택, 기본 0)
      "status": "PAID",                      // PAID | CANCELED | REFUNDED
      "paidAt": "2026-12-17T03:00:00Z",      // 결제 승인 시각 (ISO 8601)
      "canceledAt": null,                    // 취소·환불 시각 (선택)
      "payappMulNo": "12345678"              // 페이앱 결제번호 (선택)
    }
  ]
}
```
- 한 번에 500건까지. 고객 이름·이메일·전화번호는 보내지 않는다.
- 응답: `201 {"source":"247streams","received":1,"saved":1,"skipped":0}`
  - 400: 값이 잘못됨 (금액 음수, 날짜 형식 등) · 401: 토큰 없음/폐기 · 403: 토큰의 기본 출처가 매출 서비스가 아님 · 429: 너무 많은 요청
- 보낼 때:
  1. 페이앱 결제 승인(feedback) 처리 직후 — `status: PAID`
  2. 취소·환불 처리 직후 — 같은 `externalId` 로 `status: CANCELED|REFUNDED`, `refundAmount` 채워서
  3. 처음 한 번: 지금까지의 결제 전부 (500건씩 나눠서)
  4. 안전망: 하루 한 번 최근 7일 결제를 다시 보낸다 (덮어쓰기라 중복되지 않는다)
- 보내기 실패가 결제 처리를 막으면 안 된다 (타임아웃 5초, 실패는 로그만 남기고 다음 안전망에서 다시).
