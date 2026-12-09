/**
 * What changed in each version, for the staff (2026-11-26, the user's call). After an update, the
 * first signed-in screen shows the notes this PC has not seen, once, in a modal.
 *
 * Newest first. Every released version needs an entry (a test fails without one for the
 * package version); write it in plain Korean for the staff, not for developers.
 */
export interface ReleaseNote {
  /** `major.minor.patch`, as in package.json. */
  version: string;
  added?: readonly string[];
  changed?: readonly string[];
  fixed?: readonly string[];
}

export const RELEASE_NOTES: readonly ReleaseNote[] = [
  {
    version: '0.1.26',
    changed: [
      '일상 탭에서 이미지 모드로 만든 글의 표시가 "이미지"에서 분홍색 "일상"으로 바뀌었습니다. 휴대폰에서도 같은 표시가 보입니다.',
    ],
  },
  {
    version: '0.1.25',
    changed: [
      '[이미지 생성]과 [포즈 변경]으로 만든 이미지는 가장자리를 1px씩 잘라 JPEG 파일로 저장합니다. 다운로드한 파일도 같습니다.',
    ],
  },
  {
    version: '0.1.24',
    added: [
      '[이미지 생성] 창에서 만든 이미지에 다운로드 버튼이 생겼습니다. 누르고 저장할 위치를 고르면 이미지가 파일로 저장됩니다.',
    ],
  },
  {
    version: '0.1.23',
    fixed: [
      '[이미지 생성] 창에서 "사용 중"인 이미지에는 삭제 버튼이 보이지 않습니다. 초안을 지우거나 초안에서 그 사진을 빼고 저장하면 다시 보입니다.',
    ],
  },
  {
    version: '0.1.22',
    added: [
      '[이미지 생성] 창의 이미지 설명에 [이미지 첨부]가 생겼습니다. 옷을 입은 사진을 첨부하면 페르소나의 인물이 그 옷과 신발, 액세서리를 하고 나옵니다.',
      '첨부한 이미지 아래 칸에 "검은색 미니스커트"처럼 적으면 적은 것을 먼저 따릅니다. 나머지는 이미지대로 만들고, 둘 다 없는 것은 AI가 알아서 정합니다.',
    ],
    changed: [
      '[이미지 생성] 창을 닫았다가 다시 열면 적은 글과 고른 값이 처음 상태로 돌아갑니다. 만든 이미지는 그대로 남습니다.',
    ],
  },
  {
    version: '0.1.21',
    added: [
      '일상 탭의 페르소나에 이미지 모드가 생겼습니다. 이름 옆의 [텍스트 모드]를 누르면 바뀌고, 다시 누르면 돌아옵니다.',
      '[인물·장소]에서 페르소나의 인물을 한 명 정하고 자주 쓰는 장소를 저장할 수 있습니다.',
      '[이미지 생성]에서 전신샷이나 항공샷을 만들고, 사진을 골라 [초안 만들기]를 누르면 이미지 글이 됩니다. 글에 쓴 이미지는 모바일로 보내면 컴퓨터의 휴지통으로 옮겨집니다.',
    ],
    changed: [
      'AI로 글이나 이미지를 만드는 동안에는 화면이 잠깁니다. 그만두려면 [취소]를 누르세요. 끝나면 ChatGPT의 5시간 한도가 몇 % 남았는지 알려 줍니다.',
      'ChatGPT의 5시간 한도를 글은 80%, 이미지는 50% 넘게 쓰면 자동으로 API로 만듭니다. 따로 누를 것은 없습니다.',
      'ChatGPT 로그인이 풀렸으면 알려 줍니다. [설정 열기]에서 다시 로그인하면 됩니다.',
    ],
  },
  {
    version: '0.1.20',
    added: [
      '휴대폰에서 API로 원글을 올린 다음에는 Threads 앱에서 직접 올리는 날이 와야 합니다. 막힌 날에는 휴대폰에서 글을 [다운로드]해 Threads 앱으로 직접 올린 뒤, [수동 등록 확인]에서 올린 글을 골라 주세요(휴대폰 앱 0.5.0).',
      '토큰은 그 계정을 고정한 휴대폰이 만료 14일 전부터 자동으로 갱신합니다. 휴대폰 앱을 열면 확인하고, 갱신하는 동안 잠시 화면이 덮입니다.',
    ],
    changed: [
      '프로그램을 열면 일상 탭이 먼저 보입니다. 위쪽 탭도 [일상] [수집] 순서로 바뀌었습니다.',
      '일상 탭의 [수동 등록] 버튼 이름이 [수동 작성]으로 바뀌었습니다. "수동 등록"은 휴대폰에서 Threads 앱으로 직접 올린 글을 기록하는 일의 이름이 되었습니다.',
      '계정 관리의 [갱신] 버튼과 로그인 직후 만료 안내는 만료 7일 전부터 보입니다. 휴대폰이 갱신하지 못했을 때만 쓰면 됩니다.',
    ],
  },
  {
    version: '0.1.19',
    added: [
      '일상 등록 완료 카드에 휴대폰의 자동 답글 기록이 한 줄로 보입니다. 날짜와 단 답글 수, 답글을 달지 않았거나 실패했다면 그 이유가 나옵니다.',
      '댓글 창 위쪽에 최근 자동 답글 기록(댓글 수, 목표, 단 답글 수)이 보이고, AI가 쓴 답글에는 "자동" 표시가 붙습니다.',
    ],
    changed: [
      '한 댓글에 답글이 여러 개 있으면 댓글 창에 모두 보입니다.',
      '등록 완료 카드 아랫줄에 보낸 날과 댓글 조회 시각을 나란히 두고, 댓글 수와 답글 표시는 오른쪽 끝으로 옮겼습니다.',
    ],
    fixed: ['이미 자동 답글이 올라간 댓글에 답글을 보내면 그 이유를 알려 줍니다.'],
  },
  {
    version: '0.1.18',
    added: [
      '일상 글마다 [일상 | 광고]를 고릅니다. 수동 등록·초안 수정 창 맨 위에 있고, 처음에는 일상이 골라져 있습니다.',
      '일상 카드 맨 위에 광고(주황)·일상(청록) 표시가 붙습니다.',
      '계정 관리에 "휴대폰 고정" 열이 생겼습니다. 휴대폰을 잃었거나 앱을 다시 설치했다면 그 계정을 골라 [고정 해제]를 누르세요. 그러면 다른 휴대폰에서 그 계정을 고정할 수 있습니다.',
    ],
    changed: [
      '휴대폰 앱에서 그 휴대폰으로 올릴 계정을 최대 3개 고정해야 글을 올릴 수 있습니다. 한 계정은 휴대폰 한 대에만 고정됩니다.',
      '글 창의 토픽 칸이 글 종류 옆, 맨 위 줄로 옮겨졌습니다.',
      '일상 카드의 삭제 아이콘이 카드 맨 위 줄 오른쪽으로 옮겨졌습니다.',
    ],
  },
  {
    version: '0.1.17',
    added: ['업데이트한 뒤 처음 실행하면 이 창에서 바뀐 점을 알려 줍니다.'],
  },
  {
    version: '0.1.16',
    added: [
      '일상 탭의 [멘트 관리]에서 광고 문구(멘트)를 브랜드 → 제품 아래에 저장해 두고 다시 쓸 수 있습니다.',
      '수동 등록·초안 수정 창에서 브랜드·제품·멘트를 고르면 그 멘트가 본문에 들어갑니다.',
      '같은 창 왼쪽 아래의 [멘트 등록]으로 지금 쓴 본문을 새 멘트로 바로 저장할 수 있습니다.',
      '일상 글에 이미지·영상을 붙일 수 있습니다. 창 맨 위에서 20개까지 넣고 순서를 바꾸거나 뺄 수 있으며, 첨부가 있으면 본문을 비워도 됩니다.',
      '등록 완료한 일상 글도 이 PC에서 지울 수 있습니다. Threads에 올라간 글은 그대로입니다.',
    ],
    changed: [
      '페르소나는 한 화면에 3개씩 보이고, 이름 줄의 화살표를 누르면 이름이 3개씩 넘어갑니다.',
      '일상 카드 맨 위에 첨부한 이미지·영상이 보입니다. 초안 카드는 첨부를 눌러도 초안 수정이 열립니다.',
      '글 쓰는 창의 [취소]·[저장]은 창 아래에 고정됩니다.',
      '화면 위에 뜨는 알림은 성공하면 5초, 그 밖에는 10초 뒤에 저절로 닫힙니다.',
    ],
    fixed: ['서버가 계정 토큰을 읽지 못하면 어느 계정인지 이름과 함께 알려 줍니다.'],
  },
];

export const validVersion = (value: unknown): value is string =>
  typeof value === 'string' && /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(value);

/** Negative, zero or positive as `a` is older than, the same as or newer than `b`. */
export function compareVersions(a: string, b: string): number {
  const x = a.split('.').map(Number);
  const y = b.split('.').map(Number);
  for (let i = 0; i < 3; i += 1) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

/**
 * The notes to show on this launch: newer than `seen` and not newer than `current`. `seen` is null
 * on a PC that has no record. A new install records its own version as it installs, so no record
 * means a PC that ran a version from before the notes, and every note up to `current` shows.
 */
export function releaseNotesToShow(
  notes: readonly ReleaseNote[],
  current: string,
  seen: string | null,
): ReleaseNote[] {
  if (!validVersion(current)) return [];
  return notes.filter(
    (note) =>
      compareVersions(note.version, current) <= 0 &&
      (seen === null || compareVersions(note.version, seen) > 0),
  );
}
