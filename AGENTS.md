# Threads Media Manager

수집한 Threads 글과 페르소나의 일상 글을 관리하고 휴대폰으로 보내는 PC 프로그램(Electron)이다. 실제 Threads 등록은 휴대폰이 한다.

이 파일에는 **지금 지키는 규칙만** 둔다. 기능의 세부는 아래 「작업별 문서」의 계약 문서가 정본이고, 그 기능을 고치기 전에 읽는다. 새 결정은 날짜순으로 쌓지 않고 해당 규칙이나 계약 문서를 고친다. 지금 배포된 버전과 남은 일은 [인수인계](docs/claude-handoff-2026-10-19.md)에 있다. `docs/archive/`는 지난 기록이라 일할 때 읽지 않는다.

## 관련 저장소

모두 `~/IdeaProjects` 아래에 있다. 한 기능이 여러 저장소에 걸치는 일이 많으니, 서버 필드나 경로를 바꾸기 전에 배포된 PC와 휴대폰이 그것을 읽는지 먼저 확인한다.

| 저장소 | 역할 |
|---|---|
| `threads-media-manager` | PC 프로그램(이 저장소, **공개**) |
| `threads-admin-api` | 관리자 웹, 중앙 API, DB |
| `threads-mobile-web` | 휴대폰 화면 |
| `threads-mobile-android` | 휴대폰 화면을 여는 앱. Meta 요청을 대신 보낸다 |
| `threads-collector` | 수집 플러그인 배포용. 원본은 이 저장소의 `plugins/threads-collector/` |

`marketo-sync`, `local-video-manager`, `local-video-manager-service`는 **읽기 전용** 참고 프로젝트다. 코드·설정·DB를 고치지 않고 의존성도 만들지 않는다.

## 경계

- **Meta 요청은 정한 곳에서만 보낸다.**
  - 휴대폰(Android 앱을 거침): 글 등록, 댓글 가져오기, 답글, 토큰 자동 갱신.
  - PC main: 토큰 확인(`debug_token`)과 갱신(`refresh_access_token`) 둘뿐이다(`src/main/meta-token-client.ts`).
  - 서버는 Meta 요청을 대신 보내지 않는다.
  - PC의 일상 기능은 Meta를 부르지 않는다. PC 한 대가 여러 계정의 API를 쓰면 차단될 위험이 있기 때문이다.
- **오류를 우회로 풀지 않는다.** 서버 프록시, PC 게시, `no-cors`, 자동 재등록을 넣지 않는다. 올라갔는지 모르는 글을 자동으로 다시 보내지 않는다.
- **실제 계정의 요청(등록·답글·토큰 확인과 갱신)은 사용자가 승인한 시험에서만 한다.** 승인은 그 시험에만 쓰고 다음 실행에 다시 쓰지 않는다.
- **AWS 서버에 접속하지 않는다**(SSH, SCP, SFTP, SSM, 원격 Docker). 서버 배포와 S3 설정은 사용자가 한다. DB migration만 사용자가 그 배포를 지시했을 때 이 Mac에서 적용한다(절차는 `threads-admin-api/docs/deployment.md`).
- **비밀과 사용자 자료를 Git·로그·채팅에 넣지 않는다.** 환경파일, 키, 토큰, 서명 URL, 세션, DB, 수집 Excel, 미디어가 모두 해당한다. 이 저장소는 공개라서 서버 폴더·포트·내부 주소도 적지 않는다.
- **미디어는 PC에서 S3로 바로 올린다.** 서버는 서명한 주소만 준다. AWS 키는 서버에만 둔다.
- **push, Release, 배포는 대상과 범위를 정한 뒤 한다.**

## 바꾸지 않는 값

- **개발용 PC 프로그램의 설치 값:** 실행 파일, 설치 식별자, 설치 파일 이름, AppUserModelId, 자료 폴더, `appName`, 서버 주소, 업데이트 저장소. 바꾸면 기존 설치본이 자동 업데이트로 넘어오지 못한다. `src/shared/variants.test.ts`가 고정한다. 개발용과 운영용의 다른 값은 모두 `variants.json`에 둔다.
- **이미 적용한 DB migration:** SQL, snapshot, hash를 고치지 않고 새 migration을 더한다.
- **페르소나 말투 두 벌:** `src/main/persona-voice.ts`의 `VOICES`와 서버 `src/server/auto-replies/voices.ts`는 글자까지 같아야 한다. 한쪽을 고치면 다른 쪽도 고친다.

## 로그인, 계정, 저장

- 인터넷이나 서비스 확인에 실패하면 자료 열람과 편집까지 앱 전체를 잠근다. 다시 연결되면 권한을 다시 확인한다. 사용자 자료와 끝나지 않은 작업은 그대로 둔다.
- Meta 앱 하나에 Threads 계정 하나다. 토큰, Meta 앱 이름, Threads 계정 이름이 내 다른 계정과 같으면 Meta에 묻기 전에 거절한다.
- 한 사용자는 PC 한 대에서만 일한다. 두 대가 동시에 고치는 경우를 막는 장치는 두지 않는다.
- 계정 추가, 토큰 교체, 재확인, 정보 수정은 서버에 먼저 저장하고 성공해야 이 PC에 반영한다. 토큰과 암호문은 renderer에 넘기지 않는다.
- 휴대폰에서도 같게 보여야 하는 것은 서버 DB에 두고, 휴대폰이 쓰지 않는 것(보내지 않은 초안 등)은 이 PC에만 둔다.

## 화면

- **알림:** 성공·실패·입력 검증은 공통 중앙 상단 토스트로 보인다. 화면 안에 배너를 따로 두지 않는다. 성공은 5초, 그 밖은 10초 뒤 닫힌다. 진행 상태, 게시 이력, 입력 도움말은 그 화면에 두고, 복구 버튼은 토스트가 사라져도 누를 수 있게 둔다.
- **버튼:** 글자 버튼은 최소 98px이다(`src/renderer/styles.css`의 기본 규칙). 새 글자 버튼에 더 작은 `min-width`를 주지 않는다. 새 아이콘 버튼에는 `aria-label`을 달고, `aria-label`이 붙은 글자 버튼은 그 규칙에 이름을 더한다.
- **수집 진단 경고:** 목록과 개수를 두지 않는다. 불완전한 글은 앱의 정리가 처리한다.
- **미디어:** 이 PC의 파일만 보인다. 목록의 영상은 자동재생하지 않고, 상세에서 고른 영상은 자동재생한다.

## 수집, 다운로드, 삭제

- **플러그인은 수집까지만 한다**(설정, 계정 목록, Codex 내부 브라우저 수집, Excel). 다운로드 코드, SQLite, Pillow, ffprobe를 넣지 않는다. 페이지 API를 직접 부르거나 쿠키를 꺼내거나 별도 HTTP로 수집하지 않는다.
- **결과 Excel이 원본이다.** 다음 수집 기준도 최신 Excel에서 읽는다. JSONL은 수집하는 동안만 쓰는 임시 기록이다. 공통 잠금은 Excel에 반영할 때만 잡는다.
- **다운로드와 상태 DB는 앱(`local-runtime/`)만 바꾼다.** 하루 횟수 제한은 없다. 첫 오류에서 전체를 멈추고, 사용자가 [이어서 다운로드]를 눌러야 다시 시작한다. 새 수집이 중단·요청·대기 기록을 초기화하지 않는다.
- **불완전 수집 글의 정리는 앱 안의 논리 삭제다.** Excel, 수집 기준, 파일은 바꾸지 않는다. 다운로드 실패를 불완전 수집으로 다루지 않고, 작업이 하나라도 있는 글은 지우지 않는다.
- **삭제는 확인 창에서 승인한 것만 한다.** 수집과 등록은 파일을 함께 쓰므로, 한쪽이 남아 있으면 원본과 편집본을 남긴다. 실제 Threads 글과 게시 이력은 지우지 않는다. 직접 작성 글은 앱의 복사본만 지우고 사용자의 원본은 그대로 둔다.
- 기존 사용자 파일, 완료 파일, 수집 기준, 요청 이력을 임의로 바꾸거나 지우지 않는다.

## AI

- 글과 이미지 만들기는 사용자가 버튼을 눌렀을 때만 한다. 원문, 미디어, 등록 내용을 스스로 바꾸거나 게시하지 않는다. 자동으로 올라가는 것은 휴대폰의 자동 답글뿐이다.
- 직원의 ChatGPT 구독과 서버의 OpenAI API 가운데 무엇을 쓸지는 앱이 정한다([AI 사용](docs/ai-usage.md)).
- 수집 글로 제품 홍보 초안을 만드는 [AI 생성]은 개발 실행(`app.isPackaged === false`)에서만 보인다.
- ChatGPT 로그인은 앱 전용 폴더와 OS 보안 저장소에 두고 DB 백업에 넣지 않는다.

## 되살리지 않는 것

- 계정 중지·재개와 직원 사이의 계정 이관. 관리자가 서비스 사용자를 중지하는 기능은 따로 있다.
- PC에서 하는 Threads 게시와 통계 조회, 옛 파일 서버. 예전 코드와 이력은 막아 둔 채 남긴다.
- 휴대폰과 계정의 옛 연결(binding)과 관리자 연결 해제. 지금의 「휴대폰 고정」(한 대에 계정 3개까지, 계정 하나는 한 대에만)은 다른 기능이다([자동 답글](docs/auto-replies.md)).
- 서버에 등록 시작을 기록하는 방식. 휴대폰은 Meta에 바로 올리고 결과만 보낸다.

## 개발과 확인

- 개발은 Mac에서 하고 배포는 Windows만 한다. Windows 빌드는 CI가 확인하고, 설치와 실제 사용은 사용자나 테스터가 확인한다.
- 검사: `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm format:check`. Python을 고쳤으면 `pnpm test:python`.
- PC 버전을 올리는 커밋에는 `src/shared/release-notes.ts`에 직원용 업데이트 내역을 함께 쓴다. 없으면 테스트가 실패한다.
- 자동 테스트, 패키지 검증, 설치, 실제 계정 확인, 운영 배포를 구분해 보고한다. 하지 않은 확인을 했다고 적지 않는다.

## 작업별 문서

| 할 일 | 문서 |
|---|---|
| 일상 탭, 페르소나, 토픽 | [daily-posts](docs/daily-posts.md) |
| 일상 글의 이미지·영상 첨부 | [daily-media](docs/daily-media.md) |
| 일상 글 이미지 만들기, 이미지 모드 | [daily-image-generation](docs/daily-image-generation.md), [daily-image-mode](docs/daily-image-mode.md) |
| 댓글 보기와 답글 | [daily-replies](docs/daily-replies.md) |
| 자동 답글, 휴대폰 고정 | [auto-replies](docs/auto-replies.md) |
| 자동 날과 수동 날 | [manual-days](docs/manual-days.md) |
| 멘트 관리 | [ment-management](docs/ment-management.md) |
| 수집 글 등록, 직접 작성, 등록 글의 계정 | [phase-2-registration](docs/phase-2-registration.md), [post-account](docs/post-account.md) |
| 휴대폰으로 보내기, S3 | [mobile-publication-delivery](docs/mobile-publication-delivery.md), [s3-publication-setup](docs/s3-publication-setup.md) |
| 휴대폰 Meta 오류 기록 | [mobile-meta-errors](docs/mobile-meta-errors.md) |
| 계정 관리, 토큰 확인과 갱신 | [account-management-lifecycle](docs/account-management-lifecycle.md), [phone-token-refresh](docs/phone-token-refresh.md) |
| AI 사용, ChatGPT 연결, 제품 홍보 초안 | [ai-usage](docs/ai-usage.md), [chatgpt-connection](docs/chatgpt-connection.md), [ai-content-generation](docs/ai-content-generation.md) |
| 다운로드와 복구, DB 백업과 컴퓨터 이전 | [phase-1e-download](docs/phase-1e-download.md), [database-maintenance](docs/database-maintenance.md) |
| 삭제, 중복 정리, 편집 | [media-deletion](docs/media-deletion.md), [media-editing](docs/media-editing.md) |
| 수집 플러그인 배포, Excel 형식 | [plugin-distribution](docs/plugin-distribution.md), [excel-input-contract](docs/excel-input-contract.md) |
| 개발용·운영용, Windows 릴리스, CI | [dev-prod-split](docs/dev-prod-split.md), [windows-release](docs/windows-release.md), [windows-validation](docs/windows-validation.md) |
| 목록과 상세 화면 | [gallery-ui](docs/gallery-ui.md) |

여기에 없는 문서(`checkpoint-*`, `progress`, `implementation-plan`, `phase-1-design`, `phase-3-threads-api` 등)는 9~10월 개발 당시의 기록이다. 지금 규칙과 다르면 이 파일과 위 문서를 따른다.
