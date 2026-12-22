# 휴대폰 Meta 오류 기록

2026-12-14 사용자 결정. 휴대폰이 Meta(Threads API)를 부르다 실패하면, 누가 어떤 작업을 하다가 언제 어떤 오류가 났는지와 Meta가 준 응답 전부를 서버 DB의 새 테이블 하나에 저장한다. 서버에 보내지 못하면 휴대폰의 다운로드 폴더에 오류마다 파일 하나로 남긴다.

배경: 2026-12-14 한 직원의 휴대폰에서 [원글 등록] 전 수동 날 확인이 `HTTP 400 · 코드 200 · 상세 코드 5258005`로 실패했다. 휴대폰 웹은 Meta 응답 중 코드 번호만 남기고 메시지를 버렸고 서버에는 아무것도 보내지 않아, 확인하거나 후처리할 기록이 없었다(이전 상태는 아래 「바꾸기 전」).

## 범위

- 대상: 휴대폰 웹이 Android 앱을 거쳐 보내는 Meta 요청 전부의 실패. PC의 토큰 확인·갱신, 서버의 OpenAI 호출, 우리 서버 API 실패는 대상이 아니다.
- 실패로 보는 것(요청 하나에 기록 하나):
  - Meta가 오류로 답함: HTTP 4xx·5xx 또는 본문에 `error`가 있음
  - 답을 받지 못함: 연결 실패, 시간 초과, 주소 이동 차단, 요청 준비 오류
  - 답을 읽을 수 없음: JSON이 아니거나 필요한 값(글 번호 등)이 없음
  - 컨테이너 처리 실패: 상태 확인에서 `ERROR`·`EXPIRED`, 또는 5분 동안 끝나지 않음
- 화면 문구와 기존 동작(결과 보고, 토큰 무효 처리, 재등록 안내)은 바꾸지 않는다. 기록은 그 옆에서 따로 남고, 기록에 실패해도 직원이 하던 작업을 막지 않는다.
- 저장한 기록은 DB를 직접 조회해서 본다(화면은 만들지 않음).

## 서버 DB: `mobile_meta_error` (마이그레이션 0018)

| 컬럼 | 타입 | 뜻 |
|---|---|---|
| `id` | text PK | 휴대폰이 만든 v4 UUID. 같은 기록을 두 번 받으면 하나만 남는다 |
| `owner_id` | text not null, FK `user` restrict | 로그인한 직원(서버가 세션에서 넣음) |
| `account_id` | text null | 작업 중이던 Threads 계정. 계정이 지워져도 기록은 남도록 FK 없음 |
| `account_label` | text null | 그때의 계정 이름(서버가 저장 시점에 넣음) |
| `device_id` | text null | 휴대폰 id(`x-device-id` 헤더) |
| `app_version` | text null | Android 앱 버전 |
| `web_version` | text null | 휴대폰 웹 버전(있으면) |
| `task` | text not null, CHECK | 직원이 하던 작업. 아래 표 |
| `step` | text not null, CHECK | 실패한 Meta 요청. 아래 표 |
| `kind` | text not null, CHECK | `http`·`network`·`timeout`·`redirect`·`request`·`response`·`container` |
| `http_status` | integer null | Meta 응답의 HTTP 상태 |
| `meta_code` | integer null | `error.code`(조회하기 쉽게 따로 꺼냄) |
| `meta_subcode` | integer null | `error.error_subcode` |
| `publication_id` | text null | 관련 게시본(FK 없음) |
| `answer_id` | text null | 관련 답글(FK 없음) |
| `request` | jsonb not null | `{ method, path, params }`. 아래 「저장하지 않는 것」을 거른 값 |
| `response` | jsonb null | Meta 응답 본문 전부(JSON일 때, 거른 뒤). 상태 확인 실패면 그 상태 응답 |
| `response_text` | text null | 본문이 JSON이 아닐 때 그 원문(거른 뒤) |
| `elapsed_ms` | integer null | 요청부터 답 또는 실패까지 걸린 시간 |
| `occurred_at` | timestamptz not null | 휴대폰에서 실패한 시각 |
| `created_at` | timestamptz not null default now() | 서버가 받은 시각 |

색인: `(owner_id, occurred_at)`, `(account_id, occurred_at)`, `(meta_code, meta_subcode)`.

`task`:

| 값 | 직원의 작업 |
|---|---|
| `root_publish` | [원글 등록] |
| `comment_publish` | [댓글 등록] |
| `posting_day_check` | [원글 등록] 전 수동 날 확인(계정 글 목록 읽기) |
| `manual_link` | [수동 등록 확인]의 글 목록 |
| `replies_fetch` | [댓글 가져오기] |
| `answer_publish` | [답글 전송] |
| `auto_run` | 자동 실행(댓글 수집·답글) |
| `token_refresh` | 토큰 자동 갱신 |

`step`: `create`(컨테이너 생성), `carousel_item`(캐러셀 항목 생성), `status`(처리 상태), `publish`(게시), `conversation`, `replies`, `posts`(계정 글 목록), `refresh`(토큰 갱신).

## 서버 API

`POST /api/v1/mobile/meta-errors` — 휴대폰 로그인 세션이면 받는다(휴대폰 고정은 요구하지 않음).

- 본문(엄격 검사): `id`, `occurredAt`(ISO), `task`, `step`, `kind`, `request`, 선택 `accountId`·`publicationId`·`answerId`·`httpStatus`·`metaCode`·`metaSubcode`·`response`·`responseText`·`elapsedMs`·`appVersion`·`webVersion`.
- 크기 한도: `request` 직렬화 64 KiB, `response` 직렬화 2 MiB, `responseText` 2 MiB, 본문 전체 4 MiB. 넘으면 400. 앱이 Meta 응답을 1 MiB까지 넘기므로 응답 전부가 들어가는 크기로 잡았다(휴대폰에서 자르지 않음). 운영 앞단 프록시의 본문 한도가 더 작으면 그 기록은 파일로 남는다.
- 선택 항목은 생략하거나 null로 보내도 된다. 실제 NUL 문자(U+0000)가 든 문자열은 400(휴대폰이 보내기 전에 리터럴 `\u0000` 텍스트로 바꾼다).
- `accountId`가 그 직원의 계정이 아니면 404. 맞으면 `account_label`을 채운다.
- 같은 `id`가 이미 있으면 새로 넣지 않고 성공으로 답한다.
- 테이블이 없으면(마이그레이션 전) 503 `MIGRATION_REQUIRED`.

## 휴대폰 웹

- **잡는 곳**: Meta 요청은 모두 `src/meta.ts`의 `Meta` 클래스를 지난다. 실패하는 모든 갈래(위 「실패로 보는 것」)에서 기록을 하나 만든다. 응답 본문은 먼저 텍스트로 읽은 뒤 JSON으로 풀어서 원문을 잃지 않게 한다. 같은 실패가 위 계층에서 다시 던져져도 기록은 한 번만 만든다.
- **작업 정보**: `Meta`를 만드는 쪽이 `task`·`accountId`·`publicationId`·`answerId`를 넘긴다.
- **저장하지 않는 것(보안)**:
  - 규칙(2026-12-14 사용자 결정, 통째로 가리기): 부분 치환은 하지 않는다. 요청의 `access_token` 파라미터는 뺀다. 그 밖의 문자열(파라미터 값, 응답의 문자열 값과 키, 원문 `responseText`)은 원문과 인코딩을 한 겹씩 푼 모든 중간 단계(퍼센트 인코딩 한 겹 또는 JSON 이스케이프 한 겹씩, 최대 32번, 끝나지 않으면 가림)에서 아래 중 하나라도 보이면 **그 문자열 전체**를 `[가림: 토큰·서명 포함]`으로 바꾸고, 아니면 한 글자도 바꾸지 않는다.
    - 비밀 값: 보낸 토큰, 보낸 파라미터 안의 `X-Amz-Signature`·`X-Amz-Credential`·`X-Amz-Security-Token` 값, JSON 키 `access_token`·`refresh_token`·`token`의 값, 글 속 `access_token`·`refresh_token` 뒤의 값과 JSON 형태 `"token": "…"`의 값(값 첫 글자부터 구분 글자가 나올 때마다 거기까지의 앞부분을 모두, 8글자 이상, 키 바로 뒤가 끝·공백·따옴표·`&`이면 빈 값으로 보고 모으지 않음). 원문과 각 디코딩 단계에서 모아 중복 키의 값까지 넣는다. 거르기가 실패하면 `metaCode`·`metaSubcode`를 뺀다.
    - `access_token`·`refresh_token` 뒤에 `=`나 `:`가 오는 글(값이 비어 있어도)
    - `X-Amz-Signature`·`X-Amz-Credential`·`X-Amz-Security-Token`(대소문자 무관)
  - JSON 키가 토큰 키면 그 값은 `[token]`. 숫자 값과 `metaCode`·`metaSubcode`도 비밀 값과 같으면 가린다.
  - 그래서 서명 주소(`image_url`·`video_url`)는 통째로 가려진다(글은 `publicationId`로 찾는다). 코드·상세 코드·다른 필드와 평범한 Meta 문장(밑줄 없는 "access token" 등)은 그대로 남는다. 토큰 자리만 바꾸는 방식은 인코딩을 이용한 우회가 거듭 나와서 이렇게 정했다.
  - 그 밖의 값(본문 `text`, `media_type`, `reply_to_id`, `topic_tag`, 경로의 숫자 id)은 그대로 남긴다.
- **보내기**: 실패한 그 자리에서 넘기고, 거르기·직렬화·전송은 다음 tick에 한다(10초 한도). 실패한 작업의 화면·흐름은 기다리지 않는다. 앱이 돌려준 3xx는 `kind: redirect`로 남긴다.
- **서버에 못 보냈을 때**: 연결 실패, 시간 초과, 2xx가 아닌 답(옛 서버의 404 포함)이면 앱에 파일 저장을 맡긴다. 파일 내용은 서버로 보내려던 기록 그대로에 `server`(API 주소)와 `notSentReason`(못 보낸 이유)을 더한 JSON이다(들여쓴 JSON이 8 MiB를 넘으면 들여쓰기 없이). 앱이 이 기능을 알리지 않으면(옛 앱) 남기지 않는다. 자동으로 다시 보내지 않는다.

## Android 앱 (0.6.0)

- 새 메시지 `{"id", "type": "error-file", "name", "text"}` → 답 `{"id", "errorFile": "saved" | "failed"}`. 기능 이름 `error-file`을 `FEATURES`에 더한다.
- `name`은 `meta-error-YYYYMMDD-HHmmss-xxxxxxxx.json` 형식만 받는다(휴대폰 시각, `x`는 기록 id 앞 8자리). `text`는 8 MiB 이하(서버가 받지 못한 큰 기록도 파일로는 남도록). 형식이 어긋난 요청은 zip과 같이 `{"id", "error": "rejected"}`로 답한다.
- 저장 위치: **내장 저장소 `Download/threads-errors/`**(「내 파일」 > 다운로드 > threads-errors). 오류 하나에 파일 하나, 덮어쓰지 않는다.
  - Android 10 이상: MediaStore Downloads로 저장한다. 권한이 필요 없다.
  - Android 7~9: 파일로 남기지 않고 `failed`로 답한다(서버 저장은 그대로). 저장소 권한 창이 등록·상태 확인 도중에 뜨지 않도록 뺐다(2026-12-14 사용자 결정).
- 개발용과 운영용 앱은 같은 폴더에 쓴다. 어느 서버인지는 파일 안의 `server`로 구분한다.

## 배포 순서

서버(0018 + API) → 휴대폰 웹 → Android 앱. 휴대폰 웹이 먼저 나가면 서버에 보내지 못한 기록이 모두 파일로 쌓이므로 서버를 먼저 올린다. 옛 앱에서도 서버 저장은 된다(파일만 안 됨).

## 다음 단계(2차)

몇 건이 쌓여 Meta 응답의 모양(메시지·종류·사용자용 문구·추적 번호 등)을 알게 되면, 응답 전부 대신 필요한 항목만 컬럼으로 나눠 남기도록 바꾼다.

## 바꾸기 전 (2026-12-14 확인)

| 휴대폰 작업 | 실패 시 서버로 보내던 것 | DB에 남던 것 |
|---|---|---|
| 원글·댓글 등록(거절) | 실패 + 코드 | 실패 상태와 감사 기록뿐(190만 토큰 무효 처리) |
| 원글·댓글 처리 대기 실패 | 실패 | 실패 상태뿐 |
| 답글 | 실패 + 코드 | `thread_answer.error_code` |
| 자동 실행 댓글 수집 | 실패 + 코드 | `auto_reply_run.error_code` |
| 댓글 가져오기, 수동 날 글 목록, 토큰 갱신 | 190일 때만 | 없음 |

어느 작업도 상세 코드, 메시지, HTTP 상태, 시각을 남기지 않았다. 휴대폰 웹은 Meta 응답에서 코드 번호만 꺼내고 나머지를 버렸다(Android 앱은 응답 본문을 1 MiB까지 그대로 넘긴다).
