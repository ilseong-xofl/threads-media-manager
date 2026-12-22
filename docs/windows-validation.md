# Windows 자동 검증과 설치 후보

GitHub Actions의 `CI`는 push·PR·수동 실행에서 Windows Server 2022 x64로 개발용과 운영용을 각각 검사한다. 2026-12-03부터 Mac 검사는 없다(사용자 결정: 직원에게 나가는 것은 Windows 설치 파일뿐이고, 개발용 Mac은 로컬에서 테스트를 돌린다. GitHub의 Mac 실행기가 배정되지 않아 CI 전체와 릴리스가 막힌 일이 있었다). 설치 후보는 GitHub Actions artifact로 14일 보관한다. 지금 배포된 버전은 [인수인계](claude-handoff-2026-10-19.md)에 있다. 후보 artifact와 공개 Release 게시는 구분하며 [Release 계약](windows-release.md)을 따른다.

## 자동으로 확인하는 범위

1. 고정 Node·pnpm으로 lint, TypeScript, 전체 TypeScript/Python 테스트, 포맷 검사.
2. Windows에서는 앱에 포함할 Python 3.13.15·Pillow 12.3.0·ffmpeg/ffprobe로 검사한다. 영상 도구가 없어서 관련 테스트를 건너뛰지 않도록 먼저 실행을 확인한다.
3. Electron Forge와 Squirrel.Windows로 `ThreadsMediaManager-win32-x64-Setup.exe`, `RELEASES`, `*-full.nupkg` 생성.
4. 패키지의 ASAR 밖 `resources/runtime`에서 Python·Pillow·SQLite·pHash·영상 생성/검증·한글/일본어/공백 경로를 오프라인 합성 자료로 확인한다. 이 검사는 개발 PC용 Python·ffmpeg를 PATH에서 제외한다.
5. 패키지의 PNG·ICO가 소스와 동일한지 SHA-256으로 확인하고, 산출물 SHA-256과 `verification.json`을 저장한다. 검사 결과에는 설치 파일 실제 실행 및 자동 업데이트가 미검증임을 별도로 기록한다.

워크플로: [CI](../.github/workflows/ci.yml). GitHub 저장소 **Actions → CI → 성공한 실행 → Artifacts**에서 같은 커밋의 설치 후보를 받는다. 기존 자료·토큰 없이 생성하며 서명하지 않은 내부 검수용이다.


## 2026-11-20 0.1.12 공개 완료 (개발용, 바로가기 이름과 벌별 아이콘)

- [0.1.12 Release](https://github.com/ilseong-xofl/threads-media-manager/releases/tag/v0.1.12)를 19:19 KST에 공개했다. 앱 소스와 태그는 `aa4f2b2d5aa07e55ce0712fd3931d8367b16393d`다. [Mac/Windows CI](https://github.com/ilseong-xofl/threads-media-manager/actions/runs/44715541971)(Windows 두 벌)를 통과한 뒤 [게시 실행](https://github.com/ilseong-xofl/threads-media-manager/actions/runs/44718131502)이 개발용 후보를 Release로 옮겼다. `verification.json`의 벌은 `dev`이고 아이콘 검사 대상은 `app-icon-dev.png`·`.ico`다. 자동 업데이트 주소(`…/win32-x64/0.1.11`)가 0.1.12와 `threads_media_manager-0.1.12-full.nupkg`를 안내하고, 프로그램 목록 아이콘 주소(`v0.1.12` 태그의 `assets/app-icon-dev.ico`)가 열리는 것을 확인했다.
- 변경(사용자 결정): 개발용의 시작 메뉴·바탕 화면 바로가기와 프로그램 목록 이름을 화면 이름과 같은 "(개발) ILS 소셜(T) 관리"로, 시작 메뉴 폴더를 "ILS 소셜(T) 관리"로 바꿨다. 개발용 아이콘은 주황 배지, 운영용은 파란 배지다. 업데이트·설치 직후 예전 "Threads Media Manager" 바로가기를 지운다. 설치 식별·자료 폴더·업데이트 저장소는 그대로다. 로컬 전체 검사: TypeScript 72개 파일 1,672개, Python 620개, 린트·타입·포맷 통과.
- 실기: 아직 없다. Windows PC에서 확인할 것 — 0.1.11 → 0.1.12 자동 업데이트, 새 이름의 바로가기 생성과 예전 바로가기 삭제, 주황 배지 아이콘(Windows 아이콘 캐시로 한동안 예전 아이콘이 보일 수 있다), 기존 자료 유지. 작업 표시줄에 고정한 항목은 건드리지 않는다.

## 2026-11-20 0.1.11 공개 완료 (개발용, 두 벌 구조의 첫 릴리스)

- [0.1.11 Release](https://github.com/ilseong-xofl/threads-media-manager/releases/tag/v0.1.11)를 17:22 KST에 공개했다. 앱 소스와 태그는 `894e7a2bf76de0f336169425a2cbc8c7e26cf9ee`다. [Mac/Windows CI](https://github.com/ilseong-xofl/threads-media-manager/actions/runs/44699345348)(Windows는 개발용·운영용 두 벌)를 통과한 뒤 [게시 실행](https://github.com/ilseong-xofl/threads-media-manager/actions/runs/44701822318)이 **개발용 후보**를 Release로 옮겼다. `verification.json`의 벌은 `dev`, 서버는 `https://threads-admin-dev.ilscp.net`, 업데이트 저장소는 이 저장소다. 자동 업데이트 주소(`update.electronjs.org/…/win32-x64/0.1.10`)가 0.1.11과 `threads_media_manager-0.1.11-full.nupkg`를 안내하는 것을 확인했다.
- 변경: 같은 소스에서 개발용·운영용 두 벌을 빌드하는 구조(`docs/dev-prod-split.md`). 개발용에서 사용자가 보는 차이는 화면 이름 "(개발) ILS 소셜(T) 관리"뿐이다. 수집 플러그인 0.1.1 원본도 함께 들어갔다(앱에 포함되는 수집 스크립트). 로컬 전체 검사: TypeScript 71개 파일 1,658개, Python 617개, 린트·타입·포맷 통과.
- 실기: 아직 없다. 0.1.10 → 0.1.11 자동 업데이트 적용과 창 제목의 "(개발)" 표시는 테스터 PC와 사용자 PC에서 확인이 필요하다. 운영용은 릴리스하지 않았다(운영 저장소 없음).

## 2026-11-19 0.1.10 공개 완료

- [0.1.10 Release](https://github.com/ilseong-xofl/threads-media-manager/releases/tag/v0.1.10)를 00:38 KST에 공개했다. 앱 소스와 태그는 `97cfb322ea1d9617d5f5dac2011784d0f5db73ee`다. [Mac/Windows CI](https://github.com/ilseong-xofl/threads-media-manager/actions/runs/44333440121)를 통과한 뒤 [게시 실행](https://github.com/ilseong-xofl/threads-media-manager/actions/runs/44337767770)이 설치 파일을 Release로 옮겼다. 자동 업데이트 주소(`update.electronjs.org/…/win32-x64/0.1.9`)가 `v0.1.10`을 안내함을 확인했다.
- 변경: 일상 탭, 등록 글의 계정과 페르소나(댓글 AI 생성, 영상 화면 한 장으로 캡션 만들기 포함), 페르소나의 서버 보관, 일상 보내기 확인 창. 로컬 전체 검사: TypeScript 70개 파일 1,638개, Python 579개, 린트·타입·포맷 통과.
- 첫 CI(`19624d4`)는 Windows에서 테스트 하나가 실패했다. 임시 폴더 경로를 슬래시로만 잘라 역슬래시 경로에서 기대값이 틀리게 만들어진 테스트 문제였고 앱 코드는 같다. `97cfb32`에서 고쳐 다시 통과시켰다. Windows CI의 Python 578개(건너뜀 4), 설치 파일·실행 검증은 두 번 모두 성공했다.
- 실기: 아직 없다. Windows 설치본의 0.1.9 → 0.1.10 업데이트 적용, 일상 탭, 영상 화면 뽑기(내장 ffmpeg)는 테스터 PC에서 확인이 필요하다.

## 2026-10-29 0.1.9 공개 완료

- [0.1.9 Release](https://github.com/ilseong-xofl/threads-media-manager/releases/tag/v0.1.9)를 14:02 KST에 공개했다. 앱 소스와 태그는 `285bf14bfb643606d2f1e03dc340ac007f47d0d9`다. [Mac/Windows CI](https://github.com/ilseong-xofl/threads-media-manager/actions/runs/40819230929)를 통과한 뒤 [게시 실행](https://github.com/ilseong-xofl/threads-media-manager/actions/runs/40820911478)이 검증된 파일 5개를 공개했다. 서비스 주소는 개발 서버이고 업데이트 목록(RELEASES)에 0.1.9가 있다.
- 변경: 휴대폰이 서버에 시작을 기록하지 않게 되어(10-29) 시작된 모바일 글은 "모바일 게시 오류"로 표시한다. 서버가 계정 응답에서 `appId`·`appIdVerified`를 빼도 계정 동기화가 깨지지 않도록 두 값을 필수로 검사하지 않는다. 로컬 전체 검사: TypeScript 63개 파일 1,484개, Python 575개, 린트·타입·포맷 통과.
- 실기: 사용자가 Windows PC를 0.1.9로 업데이트한 뒤 서버 `.20261029.2`(옛 경로 삭제, 계정 응답 정리)를 배포했다.

## 2026-10-29 0.1.8 공개 완료

- [0.1.8 Release](https://github.com/ilseong-xofl/threads-media-manager/releases/tag/v0.1.8)를 10:23 KST에 공개했다. 앱 소스와 태그는 `bf7572aa27c864280793991772ead61f1aa61c84`다. [Mac/Windows CI](https://github.com/ilseong-xofl/threads-media-manager/actions/runs/40798119083)를 통과한 뒤 [게시 실행](https://github.com/ilseong-xofl/threads-media-manager/actions/runs/40800110664)이 검증된 파일 5개(Setup.exe, RELEASES, full.nupkg, SHA256SUMS.txt, verification.json)를 공개했다.
- 토큰 확인(`debug_token`)·갱신을 PC 프로그램 main 프로세스로 옮긴 버전이다. 서비스 주소는 개발 서버이고, 업데이트 피드가 0.1.7에 0.1.8을 제공한다.
- 실기: 테스터가 Windows 0.1.8로 업데이트해 막혔던 계정의 [재확인]에 성공했다(Windows에서 PC→Meta 첫 실호출). 사용자가 Windows 0.1.8에서 모바일로 보낸 글을 새 모바일에서 원글 등록했다(10-29).

## 2026-10-20 0.1.7 공개 완료

- [0.1.7 Release](https://github.com/ilseong-xofl/threads-media-manager/releases/tag/v0.1.7)와 [Windows 설치 파일](https://github.com/ilseong-xofl/threads-media-manager/releases/download/v0.1.7/ThreadsMediaManager-win32-x64-Setup.exe)을 게시했다. WebP 첨부가 있는 글을 `모바일로 보내기`로 보낼 때 항상 실패하던 문제를 고친 버전이다. WebP 변환을 앱에 포함된 Pillow로 옮겼다([전송 계약](mobile-publication-delivery.md)). 접속 서버는 0.1.6과 같은 개발 서버 `https://threads-admin-dev.ilscp.net`이다.
- 앱 소스와 태그는 `9dc7023e4a842a3b5037393898ef3b1a566e03f4`다. [Mac/Windows CI](https://github.com/ilseong-xofl/threads-media-manager/actions/runs/39392278781)에서 다음을 통과했다.
  - TypeScript: 양쪽 **61개 파일 / 1,411개**
  - Python: Mac **575개**, Windows **575개 중 OS별 4개 제외**. Windows에서는 번들 Python·Pillow로 WebP 변환 테스트를 실행했다.
  - 린트·타입·포맷 검사
- 빌드에 넣은 서비스 주소가 앱 번들에 들어 있음을 확인해 `verification.json`의 `release.serviceUrl`에 기록했다. 패키지 앱 실행 검사는 다음을 통과했다.
  - 서비스 로그인 화면
  - preload
  - 인증 IPC(CI 러너에서 개발 서버 응답 `signed-out`)
  - 로그인 전 라이브러리 IPC 거절

  사용자 PC에서의 Setup 설치, 버전 간 업데이트, WebP 글 실제 전송은 별도 실기 확인 항목이다.
- [게시 실행](https://github.com/ilseong-xofl/threads-media-manager/actions/runs/39394218978)은 같은 CI에서 검증된 파일 5개를 재빌드 없이 공개했다(17:34 KST).
  - Setup/nupkg: HEAD 200, 크기 일치
  - Electron feed: **0.1.6 → 0.1.7 안내 200**, 최신 **0.1.7 조회 204**
- 설치 파일 SHA-256: `567299fa3b8a905534cbe6fb290f042154acacd41a10099e8170c8e120cd406e`. Mac에는 Windows 설치 파일이나 nupkg를 내려받지 않았다.

## 2026-10-20 0.1.6 공개 완료

- [0.1.6 Release](https://github.com/ilseong-xofl/threads-media-manager/releases/tag/v0.1.6)와 [Windows 설치 파일](https://github.com/ilseong-xofl/threads-media-manager/releases/download/v0.1.6/ThreadsMediaManager-win32-x64-Setup.exe)을 게시했다. 서비스 로그인과 휴대폰 게시 연동이 들어간 첫 Windows 버전이다. 테스트 단계라 접속 서버는 개발 서버 `https://threads-admin-dev.ilscp.net`이다(사용자 결정, 테스트 후 운영 주소로 바꿔 다시 릴리스). 업데이트 후에는 서비스 계정 로그인이 필요하고 PC 직접 게시는 중단된다.
- 앱 소스·태그는 `e5d898e146f39ed3f62718826cdac07f7f40a197`다. [Mac/Windows CI](https://github.com/ilseong-xofl/threads-media-manager/actions/runs/39354627699)에서 TypeScript 양쪽 **60개 파일 / 1,404개**, Python Mac **568개 통과**, Windows **568개 통과·OS별 4개 제외**, 린트·타입·포맷 검사를 통과했다.
- 빌드에 넣은 서비스 주소가 앱 번들에 있음을 확인해 `verification.json`의 `release.serviceUrl`에 기록했다. 패키지 앱 실행은 서비스 로그인 화면·preload·인증 IPC(CI 러너에서 개발 서버 응답 `signed-out`)와 로그인 전 라이브러리 IPC 거절을 통과했다. 사용자가 Windows 업데이트 적용을 확인했고 1차 테스트로 테스터에게 배포했다(2026-10-20 사용자 보고). 자료 보존 등 세부 실기 결과는 테스트 중 확인한다.
- [게시 실행](https://github.com/ilseong-xofl/threads-media-manager/actions/runs/39356273371)은 동일 CI의 검증된 파일 5개를 재빌드 없이 공개했다. Setup/nupkg HEAD 200과 크기 일치, Electron feed의 **0.1.5 → 0.1.6 안내 200** 및 최신 **0.1.6 조회 204**를 확인했다.
- 설치 파일 SHA-256: `219eb9e81a09e7db434a168c1d57ea5be33ce253ebe493d334a6465a82c5e234`. Mac에는 Windows 설치 파일이나 nupkg를 내려받지 않았다.

## 2026-10-13 0.1.5 공개 완료

- [0.1.5 Release](https://github.com/ilseong-xofl/threads-media-manager/releases/tag/v0.1.5)와 [Windows 설치 파일](https://github.com/ilseong-xofl/threads-media-manager/releases/download/v0.1.5/ThreadsMediaManager-win32-x64-Setup.exe)을 게시했다. 검은 배경의 흰색 Threads 형태 심볼과 하늘색 ILS 배지를 실행 파일·앱 창·Setup에 적용했다. 프로그램 목록용 아이콘은 해당 버전 태그의 공개 ICO 주소를 사용한다. 통계 조회·새 계정 API 업로드 안내도 소스 가이드에 포함했다.
- 앱 소스·태그는 `c61d4654891b3180067c2066e626895890e6a184`다. [Mac/Windows CI](https://github.com/ilseong-xofl/threads-media-manager/actions/runs/38332616535)에서 TypeScript 양쪽 **43개 파일 / 1,228개**, Python Mac **567개 통과**, Windows **563개 통과·OS별 4개 제외**, 린트·타입·포맷 검사를 통과했다.
- Windows 패키지의 PNG·ICO 해시가 확정된 원본과 일치했다. 내장 런타임·패키지 무결성과 실제 패키지 앱 실행·renderer·preload·조회 IPC를 통과했으며, CI 화면도 확인했다. `verification.json`의 `icons`와 `ui`에 결과가 포함된다. 사용자 PC의 Setup 설치·바로가기 및 프로그램 목록 표시·버전 간 업데이트와 자료 보존은 별도 실기 확인 항목이다.
- [게시 실행](https://github.com/ilseong-xofl/threads-media-manager/actions/runs/38334203899)은 동일 CI의 검증된 파일 5개를 재빌드 없이 공개했다. GitHub digest·SHA256SUMS 일치, Setup/nupkg HEAD 200과 크기 일치, 공개 ICO 원본 해시 일치, Electron feed의 **0.1.4 → 0.1.5 안내 200** 및 최신 **0.1.5 조회 204**를 확인했다.
- 설치 파일 SHA-256: `09e56875931c583386e9f4bde7435da219a49dddd2718064b6299b19672c8eea`. Mac에는 Windows 설치 파일이나 nupkg를 내려받지 않았다. 기존 사용자 `artifacts/`는 커밋하지 않았다.

## 2026-10-12 0.1.4 공개 완료

- [0.1.4 Release](https://github.com/ilseong-xofl/threads-media-manager/releases/tag/v0.1.4)와 [Windows 설치 파일](https://github.com/ilseong-xofl/threads-media-manager/releases/download/v0.1.4/ThreadsMediaManager-win32-x64-Setup.exe)을 게시했다. 로컬 이미지·영상 직접 등록, 파일 드래그 앤 드롭, 선택 사항인 캡션, 직접 작성 구분과 목록 카드의 블러·아이콘 통계를 포함한다.
- 앱 소스·태그는 `2831d44a3cd59a48fda18eeb350a55d92d7cb819`다. [Mac/Windows CI](https://github.com/ilseong-xofl/threads-media-manager/actions/runs/38156513944)에서 TypeScript 양쪽 **43개 파일 / 1,228개**, Python Mac **567개 통과**, Windows **563개 통과·OS별 4개 제외**, 린트·타입·포맷 검사를 통과했다. 캡션을 비운 직접 등록도 실제 격리 worker 통합 검사에 포함했다.
- Windows 내장 런타임·패키지 무결성 검사와 실제 패키지 앱 실행·renderer·preload·조회 IPC를 통과했다. `verification.json`의 UI 네 항목이 모두 참이며, CI가 저장한 Windows 화면도 확인했다. 실제 사용자 PC의 Explorer 드롭·Setup 설치·버전 간 업데이트와 자료 보존은 별도 확인 항목이다.
- [게시 실행](https://github.com/ilseong-xofl/threads-media-manager/actions/runs/38157619922)은 동일 CI에서 검증한 파일을 재빌드 없이 공개했다. Release 자산 5개와 GitHub digest·SHA256SUMS의 일치, Setup/nupkg HEAD 200과 크기 일치, Electron feed의 **0.1.3 → 0.1.4 안내 200**, 최신 **0.1.4 조회 204**를 확인했다.
- 설치 파일 SHA-256: `0fc63a5a0ede20f50fb91c7b06f27f8a1ad4d7b7e36ffd34b47dc7d53bb14fdd`. Mac에는 Windows 설치 파일이나 nupkg를 내려받지 않았다. 기존 사용자 `artifacts/`·DB·미디어·인증정보는 소스 커밋에 포함하지 않았다.

## 2026-09-29 0.1.3 공개 완료

- [0.1.3 Release](https://github.com/ilseong-xofl/threads-media-manager/releases/tag/v0.1.3)와 [Windows 설치 파일](https://github.com/ilseong-xofl/threads-media-manager/releases/download/v0.1.3/ThreadsMediaManager-win32-x64-Setup.exe)을 게시했다. 게시 ID 클릭으로 원글·댓글 열기와 AI 캡션의 문맥에 맞는 이모지 1~2개 사용 지침을 포함한다. Threads 상태 재조회는 공식 권고에 따라 60초를 유지한다.
- 앱 소스·태그는 `4d885b056abdf6de2400988325f6e42266d524ed`다. [Mac/Windows CI](https://github.com/ilseong-xofl/threads-media-manager/actions/runs/36550326690)에서 TypeScript 양쪽 40개 파일/1,191개, Python Mac 552개·Windows 548개 통과와 OS별 4개 제외, 린트·타입·포맷 검사를 통과했다. Windows job 13분 5초, Mac 2분 34초였다.
- Windows 패키지 실제 실행·renderer·preload·조회 IPC와 내장 Python/Pillow/영상/Codex CLI 검사를 통과했다. `verification.json`의 네 UI 항목이 모두 참이다. 실제 사용자 PC의 새 링크 클릭·새 캡션 품질·버전 간 자동 업데이트/자료 보존 시험과 구분한다.
- [게시 실행](https://github.com/ilseong-xofl/threads-media-manager/actions/runs/36551811248)은 같은 성공 CI 파일을 재빌드 없이 사용했고 29초에 완료했다. 공개 파일 5개·SHA256SUMS/GitHub digest 일치, Setup/nupkg HEAD 200과 크기 일치, Electron feed의 0.1.2→0.1.3 안내 200 및 현재 0.1.3 조회 204를 확인했다.
- 설치 파일 SHA-256: `8a5e4ee9bc519467111b2b8f915bc350d346e7f4cfbe3d3992abd73a2f1881d3`. Mac에는 설치 파일이나 nupkg를 내려받지 않았다. 검증 기록은 `[skip ci]` 문서 커밋으로 보존하며 추가 빌드 없이 마무리한다.

## 2026-09-29 설치 앱의 빈 화면 수정: 0.1.2

0.1.1 실제 Windows 설치에서 창 제목과 메뉴만 보이고 콘텐츠가 없는 오류가 보고됐다. 개발 서버의 HTTP 주소만 허용하던 앱 요청 필터가 설치 앱의 `file:` HTML·JavaScript까지 차단했다. Windows에서 Forge가 만든 원문 주소와 Chromium의 정규화된 주소가 달라 IPC 인증도 실패할 수 있었다.

설치 앱은 `pathToFileURL`로 생성한 동일한 화면 주소를 로딩·요청 필터·IPC에 사용한다. 패키지 renderer 폴더의 로컬 파일만 허용하며 외부 파일·네트워크·다른 프레임은 계속 차단한다. 공백·한글·`#`·`%`가 포함된 Windows 경로를 회귀 검사한다.

`verify:windows`에 실제 패키지 실행 검사를 추가했다. GitHub Windows runner에서 생성한 실행 파일을 띄우고 화면의 앱 제목/설정 버튼, preload API, 실제 조회 IPC를 확인해야 성공한다. 이 검사는 사용자 데이터가 없는 CI에서만 실행하며 설치 프로그램의 전체 설치·제거 시험을 대신하지 않는다. 결과는 `verification.json`의 `ui`에 기록하고 Release 게시에서도 통과 여부를 확인한다. 검사·빌드는 한 번 수행하고 성공한 파일을 그대로 게시한다.

- [0.1.2 공개 Release](https://github.com/ilseong-xofl/threads-media-manager/releases/tag/v0.1.2)는 `905c757e7cf3411f5640bf6d251f7fedde95ab62`의 [성공 CI](https://github.com/ilseong-xofl/threads-media-manager/actions/runs/36544173623) 파일을 [게시 작업](https://github.com/ilseong-xofl/threads-media-manager/actions/runs/36545955064)에서 재빌드 없이 사용했다.
- TypeScript 양쪽 **39개 파일 / 1,149개**, Python Mac **552개**, Windows **548개 통과·OS별 4개 제외**. 린트·타입·포맷과 내장 런타임·Codex·패키지 검사를 통과했다. Windows job **15분 55초**, Mac **1분 51초**였다.
- 실제 Windows 패키지 실행에서 `packagedAppLaunched`, `rendererReady`, `preloadReady`, `ipcReady`가 모두 참이며, [화면 artifact](https://github.com/ilseong-xofl/threads-media-manager/actions/runs/36544173623/artifacts/11021703468)에서 제목·버튼·목록 UI를 확인했다. 최초 폴더 선택 완료·로그인·사용자 기능 전체를 검증한 것은 아니다.
- 공개 파일 5개, Setup/nupkg HTTP HEAD 200과 크기, SHA256SUMS와 GitHub digest 일치, 업데이트 feed의 0.1.1→0.1.2 안내 및 0.1.2 최신 상태 204를 확인했다. Mac에는 설치 파일을 내려받지 않았다.

## 2026-09-29 자동 업데이트 포함: 0.1.1

- [공개 0.1.1 Release](https://github.com/ilseong-xofl/threads-media-manager/releases/tag/v0.1.1)는 아래 성공 CI의 파일을 그대로 사용한다. [게시 작업](https://github.com/ilseong-xofl/threads-media-manager/actions/runs/36542078768)은 49초에 완료했다. 5개 파일·다운로드 링크·SHA-256 일치와 공개 업데이트 feed 응답을 확인했다.
- 검증 소스 `fb7a948ea4f452479c0dfca3b3fa5baaaa9232c2`의 [Mac·Windows CI](https://github.com/ilseong-xofl/threads-media-manager/actions/runs/36539270953)가 모두 성공했다. TypeScript **39개 파일 / 1,127개**가 양쪽에서 통과했고, Python은 Mac **546개**, Windows **542개 통과·OS별 4개 제외**다. 린트·타입·포맷 검사도 통과했다.
- Windows job **15분 17초**, Mac job **1분 32초**였다. Windows 설치 파일·내장 실행기·Codex 0.158.0·Squirrel feed 무결성·인증/사용자 파일명 미포함 검사를 통과했다. Setup.exe 실제 실행과 버전 간 업데이트는 이 검사에 포함하지 않는다.
- Release 게시는 성공한 같은 커밋의 CI artifact를 그대로 사용한다. 전체 테스트와 빌드는 반복하지 않으며, GitHub runner에서 파일 해시·버전·feed 연결을 확인한 뒤 게시한다. 사용자는 Windows에서 설치 파일을 직접 받는다.
- LVM과 같은 update-electron-app 3.3.0 + ElectronPublicUpdateService + 공개 GitHub Releases를 사용한다. Windows 설치 앱만 시작 10초 후 및 1시간 간격으로 확인한다.
- 백그라운드 다운로드 후 나중에/지금 재시작을 선택한다. 다운로드·등록 저장·게시·댓글·캡션·DB 관리·열린 작성/설정 화면이 있으면 보류하고 재시작 직전 다시 확인한다.
- `verify:windows`가 RELEASES SHA-1/size, full.nupkg 앱 ID/버전/x64, ASAR 내부 버전·GitHub 업데이트 대상과 알려진 인증/사용자 파일명을 검사한다. 배포에 필요한 5개 파일을 함께 게시한다.
- Mac 개발 앱은 업데이트 네트워크 요청을 하지 않는다. Windows는 서명 없이 배포하며 설치 경고가 나올 수 있다. 코드 서명을 기능 구현의 필수 조건으로 두지 않는다.
- 최초 자동 업데이트 지원 설치본은 0.1.1이다. 기존 0.1.0은 한 번 새 Setup.exe로 설치해야 한다. 0.1.1보다 높은 버전과의 실제 교체·재실행·자료 보존은 Windows 사용자 시험으로 확인한다. 최신 실행 결과는 체크포인트와 GitHub Actions에서 확인한다.

## 2026-09-29 이전 설치 후보: 앱 전용 Codex 포함

- 검증 소스: `6a355572dcea4a3d6ff12d54d27f9a1ccfa2ebc9`, 앱 버전 **0.1.0 / Windows x64**.
- [수동 CI 실행](https://github.com/ilseong-xofl/threads-media-manager/actions/runs/36528830606): Windows·Mac 모두 성공. 양쪽 TypeScript **36개 파일 / 1,084개**, 린트·타입·포맷 통과.
- Python: Windows **524개 통과·4개 제외**(전체 528개), Mac **528개 통과**. Windows에서 제외한 것은 기존 POSIX 신호 테스트 2개와 Mac 실행 권한 테스트 2개다.
- 설치 파일 생성과 패키지 내부 Python·Pillow·SQLite·pHash·영상 처리·다국어 경로 검사를 통과했다. 새 Codex CLI **0.158.0**의 포함 파일 **48개**를 검증하고, 사용자 Node/Python/Codex 경로·인증을 제외한 환경에서 버전 실행과 새 전용 홈의 미로그인 상태를 확인했다. 모델 요청은 하지 않았다.
- [최신 설치 후보](https://github.com/ilseong-xofl/threads-media-manager/actions/runs/36528830606/artifacts/11016097568): Setup.exe, RELEASES, full.nupkg, SHA256SUMS.txt, verification.json. **2026-10-13**까지 보관한다. 이전 후보 대신 이 커밋의 파일을 사용한다.
- Windows job **15분 3초**: 설치 파일 생성 **3분 2초**, 패키지 검사 **2초**, Python 전체 검사 약 **10분**. Mac job **1분 48초**.
- 다음은 사용자의 Windows PC에서 진행하는 설치·실제 로그인·캡션 생성·자료 이전·재실행 확인이다. [터미널 없이 진행하는 설치 테스트](windows-install-test.md)를 따른다. 이 후보는 서명 없는 내부 검수용이며 자동 업데이트는 아직 미구현이다. 공개 Release를 만들지 않았다.

## 2026-09-29 이전 검증 결과

- 검증한 소스 커밋: `b1f9f87ad571a1b4c071bd1cdb8096b2cba00c1a`.
- [GitHub CI 실행](https://github.com/ilseong-xofl/threads-media-manager/actions/runs/36523558901)에서 Windows와 Mac 모두 성공했다.
- Windows: TypeScript **1,042개 통과**, Python **521개 통과·POSIX 종료 신호 테스트 2개 제외**(총 523개). Mac: TypeScript **1,042개**, Python **523개** 통과. 양쪽 린트·타입·포맷 검사 통과.
- 내장 Python **3.13.15**, Pillow **12.3.0**, SQLite **3.50.4**로 pHash·영상 처리·한글/일본어/공백 경로 검사를 통과했다.
- [설치 후보 artifact](https://github.com/ilseong-xofl/threads-media-manager/actions/runs/36523558901/artifacts/11013967009): Setup.exe, RELEASES, full.nupkg, SHA256SUMS.txt, verification.json. 2026-10-13까지 보관한다. 공개 Release는 생성하지 않았다.
- Windows job **18분 51초**: 설치 후보 생성 **2분 9초**, 패키지 실행기 검사 **2초**, Python 전체 검사 **14분 45초**. Mac 전체 검사는 **1분 38초**다.
- Setup.exe 실제 실행·UI 조작·OS 암호화·설치/제거·자동 업데이트는 이 결과에 포함하지 않는다. 자동 업데이트 코드는 아직 미구현이다.

### local-video-manager와 비교한 운영 차이

2026-09-09의 [일반 CI](https://github.com/ilseong-xofl/local-video-manager/actions/runs/34299695084)와 [설치 후보 실행](https://github.com/ilseong-xofl/local-video-manager/actions/runs/34299713332)을 확인했다. 기준 프로젝트는 push/PR의 검사·앱 패키지 생성과 수동 실행의 설치 후보 생성을 분리한다. 일반 Windows `pnpm check`는 17초, 수동 설치 후보 job은 5분 57초였으며 별도 Python 테스트가 없다. 두 프로젝트 모두 CI에서 Setup.exe를 설치하거나 GUI를 조작하는 방식은 아니다.

현재 이 프로젝트의 CI는 매 push에서 전체 검사와 설치 후보 생성을 함께 실행하므로 기준 프로젝트와 구성이 완전히 같지는 않다. 이번 최초 Windows 검증에서 발견한 호환성 오류 수정은 필요했지만, 수정마다 전체 Windows Python 검사를 재실행한 과정은 비효율적이었다. 향후 일반 CI·설치 후보 실행 분리, 실패한 테스트 우선 재검증, Python 테스트별 실행 시간 기록이 개선 후보이며 이번 비교 요청에서는 해당 구조를 추가 변경하지 않았다.

## 런타임 포함 방식

[고정 버전과 해시](../scripts/windows-runtime.json)에 있는 공식 Python embeddable ZIP, Pillow wheel, 영상 바이너리를 빌드 중에만 내려받고 SHA-256을 검증한다. Python/Pillow 라이선스와 ffmpeg LICENSE·README를 보관한다. Windows 설치 앱은 내장 실행기를 절대 경로로 실행하고 `TMM_PYTHON`이나 사용자 Python 설치에 의존하지 않는다. Python·Pillow·ffmpeg·ffprobe는 사용자가 터미널에서 설치할 필요가 없다. 2026-09-29 추가 구현으로 AI 캡션용 Codex CLI 0.158.0과 필요한 보조 실행 파일·라이선스를 원래 배포 구조 그대로 포함하도록 구성했다. 공식 압축파일과 라이선스 SHA-256, 패키지 내부 전체 파일 해시를 검사한다. 설정의 ChatGPT 로그인 버튼으로 인증하며 사용자가 Codex·Node/npm을 설치하지 않는다. 이 추가 변경은 위의 최신 `6a35557` CI에서 포함·기본 실행을 확인했다. 실제 Windows 브라우저 로그인과 캡션 생성은 사용자 PC에서 확인한다. [연결 계약](chatgpt-connection.md)을 따른다.

- [Python 배포 파일](https://www.python.org/downloads/release/python-31315/)
- [Python 앱 내장 배포 방식](https://docs.python.org/3.13/using/windows.html#the-embeddable-package)
- [ffmpeg/ffprobe 바이너리·라이선스 출처](https://github.com/eugeneware/ffmpeg-static/releases/tag/b6.1.1)
- [Squirrel.Windows maker](https://www.electronforge.io/config/makers/squirrel.windows)

Windows 개발 환경에서 런타임 준비·패키지를 재현한다. 실제 앱을 띄우는 마지막 `verify:windows`는 사용자 자료가 없는 GitHub Windows runner 전용이며 개발 PC에서는 실행을 거부한다:

```powershell
pnpm install --frozen-lockfile
python scripts/prepare-windows-runtime.py
$env:TMM_PYTHON = (Resolve-Path build/runtime/python/python.exe).Path
$env:PATH = "$(Resolve-Path build/runtime/bin);$env:PATH"
pnpm check
$env:TMM_VARIANT = "dev"   # 또는 "prod". 벌을 정하지 않으면 설치용 빌드가 멈춘다(2026-11-20).
pnpm make --arch=x64
pnpm verify:windows
```

벌을 바꿔 다시 빌드할 때는 먼저 `out/`을 지운다. 검증은 `out/`에 그 벌의 산출물만 있어야 통과한다.

## 별도로 남는 실제 설치 검증

- Node·Python·Pillow·ffmpeg 없는 Windows 사용자 환경에서 설치·최초 실행·재실행·제거/재설치.
- 원본 Excel 읽기, 다운로드·중복 정리·편집·등록·ZIP과 파일 잠금/강제 종료 복구.
- 폴더 전체와 DB 백업을 다른 PC에 옮기고 재연결·복원 후 파일 재다운로드 없이 사용. 토큰·파일 서버 코드는 새 PC에서 재입력.
- Windows OS 암호화 저장, 설정의 ChatGPT 브라우저 로그인/실제 캡션 생성, 앱 재실행·업데이트 후 인증 유지, 기존 Codex와 인증 분리, 사용자 승인에 따른 실제 API 동작.
- 자동 업데이트의 서로 다른 버전 간 실제 갱신·사용자 데이터 보존, 서명 없는 설치 경고 확인. 코드·릴리스 구조 구현과 실제 사용자 PC 검증을 구분한다.

자동 테스트·설치 파일 생성 성공을 실제 설치·UI·업데이트 통과로 보고하지 않는다.

## Windows CI에서 확인한 호환성 보정

- Windows에 없는 `O_NOFOLLOW`만으로 파일 서버 업로드를 보호하지 않도록, 파일을 열기 전후의 `lstat`와 열린 파일 정보를 비교한다.
- Python의 Windows `stat`/`fstat` ctime 의미 차이는 파일 생성 시각을 공통 비교값으로 사용하고, 열린 파일의 읽기 전후 change time은 별도로 검증한다. 파일 ID·크기·수정 시각·SHA-256 검사도 유지한다. [CPython 이슈](https://github.com/python/cpython/issues/157671)를 참고한다.
- 모든 앱 Python 명령의 JSON 출력은 UTF-8로 고정한다. 한글 파일명·오류 메시지를 Windows 기본 코드페이지에 맡기지 않는다.
- DB 백업·복원의 완성된 임시 파일은 내용을 자르지 않는 쓰기 가능 핸들로 디스크에 확정 저장한다. Windows의 읽기 전용 핸들 `fsync` 오류를 방지한다.
- 손상된 DB를 여는 초기 설정에서 오류가 나도 SQLite 연결을 즉시 닫는다. Windows 파일 잠금 때문에 검증된 백업으로 교체하지 못하던 문제를 수정했다.
- 업로드용 복사본을 만든 뒤 SHA-256이 불일치하면 해당 임시 복사본을 정리한다. 기존 목적지 파일은 변경하지 않는다.
- 테스트용 SQLite 연결을 명시적으로 닫고 경로 구분자·줄바꿈·영상 실행 파일의 `.exe` 차이를 반영했다.
- ZIP 내보내기·영상 인코딩의 POSIX SIGTERM 전달 테스트 2개는 Windows에서 실행하지 않는다. Windows의 직접 취소·인코더 정리는 별도 공통 테스트로 검사하지만, 설치 앱에서 종료·강제 종료 시 전체 프로세스 정리는 여전히 실기 검증 대상이다.
