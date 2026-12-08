import { randomUUID } from 'node:crypto';
import {
  ACCOUNT_PASSWORD_MAX_LENGTH,
  ACCOUNT_PASSWORD_MIN_LENGTH,
  serviceEmailFromId,
  type AppAuthState,
} from '../shared/service-auth';
import type { AiTextBody } from './ai-text';
import type { AuthTokenStore } from './auth-token-store';

export class ServiceApiError extends Error {
  constructor(
    message: string,
    public readonly code: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = 'ServiceApiError';
  }
}

export function serviceBaseUrl(value: string, packaged: boolean): string | null {
  try {
    const url = new URL(value || (!packaged ? 'http://127.0.0.1:4191' : ''));
    if (url.username || url.password || url.search || url.hash || url.pathname !== '/') return null;
    if (
      url.protocol !== 'https:' &&
      !(
        !packaged &&
        url.protocol === 'http:' &&
        ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
      )
    )
      return null;
    return url.origin;
  } catch {
    return null;
  }
}
const serviceBlocked = (): AppAuthState => ({
  status: 'blocked',
  reason: 'service',
  message: '서비스에 연결할 수 없습니다. 인터넷 연결을 확인하고 다시 시도해 주세요.',
});
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

function accessState(value: unknown): AppAuthState {
  if (
    !object(value) ||
    !object(value.user) ||
    typeof value.user.id !== 'string' ||
    typeof value.user.displayName !== 'string' ||
    typeof value.user.email !== 'string' ||
    typeof value.mustChangePassword !== 'boolean' ||
    !object(value.permissions) ||
    value.permissions.app !== true
  ) {
    throw new ServiceApiError('서비스 응답을 확인하지 못했습니다.', 'INVALID_RESPONSE', 502);
  }
  return {
    status: 'authenticated',
    user: { id: value.user.id, displayName: value.user.displayName, email: value.user.email },
    mustChangePassword: value.mustChangePassword,
  };
}

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
/** OpenAI 150s < proxy 180s < this, which also covers the bytes of the answer. */
const AI_TIMEOUT = 190_000;
/** Why a persona's image, person or place could not be made or saved (2026-12-07). */
const imageMessages: Record<string, string> = {
  IMAGE_NOT_CONFIGURED: '서버에 이미지 생성 설정이 없습니다. 관리자에게 확인해 주세요.',
  IMAGE_REFUSED:
    'AI의 안전 기준 때문에 이미지를 만들지 못했습니다. 적은 내용이나 사진을 바꿔 주세요.',
  IMAGE_LIMIT:
    '이미지 생성 한도에 걸렸습니다. 잠시 후 시도하고, 계속되면 관리자에게 확인해 주세요.',
  IMAGE_TIMEOUT: '이미지를 만드는 시간이 너무 길어 멈췄습니다. 잠시 후 시도해 주세요.',
  IMAGE_FAILED: '이미지를 만들지 못했습니다. 잠시 후 시도해 주세요.',
  IMAGE_UNAVAILABLE: '이미지 생성을 쓰려면 서버 업데이트가 필요합니다. 관리자에게 확인해 주세요.',
  STORAGE_NOT_CONFIGURED: '서버의 파일 업로드 설정이 꺼져 있습니다. 관리자에게 확인해 주세요.',
  S3_NOT_CONFIGURED: '서버의 파일 업로드 설정이 꺼져 있습니다. 관리자에게 확인해 주세요.',
  PERSONA_NOT_FOUND: '서버에서 페르소나를 찾지 못했습니다. 일상 화면을 확인해 주세요.',
};
/** Why the server could not write a text (2026-12-08). */
const textMessages: Record<string, string> = {
  AI_NOT_CONFIGURED: '서버에 AI 설정이 없습니다. 관리자에게 확인해 주세요.',
  AI_REFUSED: 'AI의 안전 기준 때문에 글을 쓰지 못했습니다. 내용을 바꿔 주세요.',
  AI_LIMIT: 'API 사용 한도에 걸렸습니다. 잠시 후 시도하고, 계속되면 관리자에게 확인해 주세요.',
  AI_TIMEOUT: '글을 쓰는 시간이 너무 길어 멈췄습니다. 잠시 후 시도해 주세요.',
  AI_FAILED: 'API로 글을 쓰지 못했습니다. 잠시 후 시도해 주세요.',
  AI_UNAVAILABLE: 'API로 글을 쓰려면 서버 업데이트가 필요합니다. 관리자에게 확인해 주세요.',
};
export type PersonaImageOperation =
  'list' | 'plan' | 'uploads' | 'person' | 'place' | 'delete-place';
export type ImageOperation = 'person-candidates' | 'person-views' | 'place-candidates' | 'images';
const IMAGE_OPERATIONS: ImageOperation[] = [
  'person-candidates',
  'person-views',
  'place-candidates',
  'images',
];

export interface ServiceBusinessContext {
  readonly ownerId: string;
}

/** The Better Auth signed bearer remains in main/OS storage, never renderer state. */
export class ServiceApiClient {
  private epoch = 0;
  private businessAbort = new AbortController();
  private pending?: Promise<AppAuthState>;
  private readonly businessContexts = new WeakMap<
    ServiceBusinessContext,
    { epoch: number; token: string }
  >();
  constructor(
    private readonly baseUrl: string | null,
    private readonly tokenStore: AuthTokenStore,
    private readonly requestFetch: typeof fetch = fetch,
  ) {}
  private advanceEpoch(): number {
    this.businessAbort.abort();
    this.businessAbort = new AbortController();
    return ++this.epoch;
  }

  private async request(
    path: string,
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    token?: string | null,
    body?: unknown,
    timeoutMs = 15_000,
    signal?: AbortSignal,
  ): Promise<Response> {
    if (!this.baseUrl)
      throw new ServiceApiError(
        '서비스 주소가 설정되지 않았습니다.',
        'SERVICE_NOT_CONFIGURED',
        503,
      );
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await this.requestFetch(`${this.baseUrl}${path}`, {
        method,
        cache: 'no-store',
        redirect: 'error',
        signal: signal ?? controller.signal,
        headers: {
          Accept: 'application/json',
          Origin: this.baseUrl,
          'X-Client-Request-Id': randomUUID(),
          'x-client-channel': 'desktop',
          'x-threads-request': '1',
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch {
      throw new ServiceApiError('서비스에 연결할 수 없습니다.', 'SERVICE_UNAVAILABLE', 503);
    } finally {
      clearTimeout(timer);
    }
  }
  private async read(response: Response): Promise<unknown> {
    try {
      return await response.json();
    } catch {
      throw new ServiceApiError('서비스 응답을 확인하지 못했습니다.', 'INVALID_RESPONSE', 502);
    }
  }
  private async access(token: string | null, epoch: number): Promise<AppAuthState> {
    const response = await this.request('/api/v1/access', 'GET', token);
    if (epoch !== this.epoch) return { status: 'signed-out' };
    if (response.status === 401) {
      await this.tokenStore.clear();
      return { status: 'signed-out' };
    }
    if (response.status === 403)
      return {
        status: 'blocked',
        reason: 'access',
        message: '사용 권한이 없습니다. 관리자에게 확인해 주세요.',
      };
    if (!response.ok) return serviceBlocked();
    const state = accessState(await this.read(response));
    return epoch === this.epoch ? state : { status: 'signed-out' };
  }
  async getAuthState(): Promise<AppAuthState> {
    if (!this.baseUrl)
      return {
        status: 'blocked',
        reason: 'configuration',
        message: '서비스 주소가 설정되지 않았습니다. 관리자에게 확인해 주세요.',
      };
    if (this.pending) return this.pending;
    const epoch = this.epoch;
    const pending = (async (): Promise<AppAuthState> => {
      try {
        const state = await this.access(await this.tokenStore.read(), epoch);
        if (epoch === this.epoch && (state.status !== 'authenticated' || state.mustChangePassword))
          this.advanceEpoch();
        return state;
      } catch {
        if (epoch === this.epoch) this.advanceEpoch();
        return serviceBlocked();
      }
    })();
    this.pending = pending;
    try {
      return await pending;
    } finally {
      if (this.pending === pending) this.pending = undefined;
    }
  }
  /** Main-only capability: never includes the bearer and expires on any auth transition. */
  async getBusinessContext(): Promise<ServiceBusinessContext> {
    const epoch = this.epoch;
    const state = await this.getAuthState();
    if (state.status !== 'authenticated' || state.mustChangePassword || epoch !== this.epoch)
      throw new ServiceApiError('직원 계정으로 다시 로그인해 주세요.', 'AUTH_REQUIRED', 401);
    const token = await this.tokenStore.read();
    if (!token || epoch !== this.epoch)
      throw new ServiceApiError('직원 계정으로 다시 로그인해 주세요.', 'AUTH_REQUIRED', 401);
    const context = Object.freeze({ ownerId: state.user.id });
    this.businessContexts.set(context, { epoch, token });
    return context;
  }
  assertBusinessContext(context: ServiceBusinessContext): void {
    const saved = this.businessContexts.get(context);
    if (!saved || saved.epoch !== this.epoch)
      throw new ServiceApiError(
        '로그인이 변경되었습니다. 다시 확인해 주세요.',
        'AUTH_CHANGED',
        401,
      );
  }
  businessSignal(context: ServiceBusinessContext): AbortSignal {
    this.assertBusinessContext(context);
    return this.businessAbort.signal;
  }
  /**
   * Only the fixed account endpoints are available; no arbitrary URL or Meta transport. `id` is the
   * account ID, or the reservation ID for 'meta-outcome'. For 'unfix' (2026-11-30) `body` is
   * `{ fixedAt }`, sent as the query of a DELETE without a body.
   */
  async managedThreadsRequest(
    context: ServiceBusinessContext,
    operation:
      | 'list'
      | 'create'
      | 'credential'
      | 'replace'
      | 'delete'
      | 'profile'
      | 'meta-reserve'
      | 'meta-outcome'
      | 'unfix',
    id?: string,
    body?: unknown,
  ): Promise<unknown> {
    this.assertBusinessContext(context);
    const saved = this.businessContexts.get(context)!;
    if ((await this.tokenStore.read()) !== saved.token)
      throw new ServiceApiError('로그인이 변경되었습니다.', 'AUTH_CHANGED', 401);
    this.assertBusinessContext(context);
    const noId = ['list', 'create', 'meta-reserve'];
    const withId = ['credential', 'replace', 'delete', 'profile', 'meta-outcome', 'unfix'];
    const fixedAt = object(body) ? body.fixedAt : undefined;
    if (
      (!noId.includes(operation) && !withId.includes(operation)) ||
      (withId.includes(operation) && !/^[A-Za-z0-9_-]{1,80}$/.test(id ?? '')) ||
      (noId.includes(operation) && id !== undefined) ||
      (operation === 'unfix' &&
        (typeof fixedAt !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(fixedAt)))
    )
      throw new ServiceApiError('요청 정보를 확인해 주세요.', 'VALIDATION_FAILED', 400);
    const path =
      operation === 'meta-reserve' || operation === 'meta-outcome'
        ? `/api/v1/threads/meta-requests${id ? `/${id}/outcome` : ''}`
        : operation === 'unfix'
          ? `/api/v1/threads/accounts/${id}/device?fixedAt=${encodeURIComponent(fixedAt as string)}`
          : '/api/v1/threads/accounts' +
            (id
              ? `/${id}${operation === 'delete' ? '' : operation === 'profile' ? '/profile' : '/credential'}`
              : '');
    const method =
      operation === 'replace'
        ? 'PUT'
        : operation === 'delete' || operation === 'unfix'
          ? 'DELETE'
          : ['create', 'profile', 'meta-reserve', 'meta-outcome'].includes(operation)
            ? 'POST'
            : 'GET';
    const response = await this.request(
      path,
      method,
      saved.token,
      operation === 'unfix' ? undefined : body,
    );
    this.assertBusinessContext(context);
    if (!response.ok) {
      if (response.status === 401) {
        this.advanceEpoch();
        this.pending = undefined;
        await this.tokenStore.clear();
      }
      const failure: unknown = await response.json().catch(() => null);
      if (response.status === 503) {
        this.assertBusinessContext(context);
        if (object(failure) && object(failure.error) && failure.error.code === 'MIGRATION_REQUIRED')
          throw new ServiceApiError(
            '계정 관리 DB 업데이트가 필요합니다. 관리자에게 문의해 주세요.',
            'MIGRATION_REQUIRED',
            503,
          );
      }
      if (
        object(failure) &&
        object(failure.error) &&
        typeof failure.error.code === 'string' &&
        [
          'STALE_LIFECYCLE',
          'OWNERSHIP_REVOKED',
          'LIFECYCLE_CONFLICT',
          'OWNERSHIP_CONFLICT',
        ].includes(failure.error.code)
      )
        throw new ServiceApiError(
          '계정 상태가 변경되었습니다. 최신 상태를 확인해 주세요.',
          failure.error.code,
          response.status,
        );
      // Outcomes the manager explains individually; any other 409 stays generic.
      if (
        object(failure) &&
        object(failure.error) &&
        ((response.status === 429 && failure.error.code === 'META_REQUEST_COOLDOWN') ||
          (response.status === 409 &&
            typeof failure.error.code === 'string' &&
            [
              'ACCOUNT_BUSY',
              'ALREADY_REGISTERED',
              'ACCOUNT_IDENTITY_MISMATCH',
              'CREDENTIAL_UNAVAILABLE',
              'DEVICE_FIXING_CHANGED',
            ].includes(failure.error.code)))
      )
        throw new ServiceApiError(
          '계정 정보를 처리하지 못했습니다. 다시 확인해 주세요.',
          failure.error.code as string,
          response.status,
        );
      const code =
        response.status === 410
          ? 'ACCOUNT_REMOVED'
          : response.status === 409
            ? 'REMOTE_CONFLICT'
            : response.status === 401 || response.status === 403
              ? 'AUTH_REQUIRED'
              : response.status === 404
                ? 'NOT_FOUND'
                : 'SERVICE_UNAVAILABLE';
      throw new ServiceApiError(
        '계정 정보를 처리하지 못했습니다. 다시 확인해 주세요.',
        code,
        response.status,
      );
    }
    const result = await this.read(response);
    this.assertBusinessContext(context);
    return result;
  }
  /** JSON control plane only. Presigned S3 bytes never pass through this client. */
  async publicationRequest(
    context: ServiceBusinessContext,
    operation:
      | 'list'
      | 'get'
      | 'create'
      | 'upload-urls'
      | 'complete'
      | 'recall'
      | 'source-state'
      | 'source-deletions'
      | 'cancel-request'
      | 'statuses'
      | 'comment',
    id?: string,
    body?: unknown,
    /** A longer wait for a call the server takes long over, like completing many files. */
    options?: { timeoutMs?: number },
  ): Promise<unknown> {
    this.assertBusinessContext(context);
    const saved = this.businessContexts.get(context)!;
    if ((await this.tokenStore.read()) !== saved.token)
      throw new ServiceApiError('로그인이 변경되었습니다.', 'AUTH_CHANGED', 401);
    this.assertBusinessContext(context);
    let path = '/api/v1/publications';
    let method: 'GET' | 'POST' = 'POST';
    if (operation === 'list' || operation === 'source-state') {
      if (
        id !== undefined ||
        !object(body) ||
        typeof body.libraryId !== 'string' ||
        !/^[A-Za-z0-9_-]{1,80}$/.test(body.libraryId) ||
        typeof body.postKey !== 'string' ||
        !body.postKey ||
        body.postKey.length > 512 ||
        Object.keys(body).length !== 2
      )
        throw new ServiceApiError('게시글 정보를 확인하세요.', 'VALIDATION_FAILED', 400);
      path += `${operation === 'source-state' ? '/source-state' : ''}?${new URLSearchParams({ libraryId: body.libraryId, postKey: body.postKey })}`;
      body = undefined;
      method = 'GET';
    } else if (operation === 'statuses') {
      if (
        id !== undefined ||
        !object(body) ||
        typeof body.libraryId !== 'string' ||
        !/^[A-Za-z0-9_-]{1,80}$/.test(body.libraryId) ||
        Object.keys(body).length !== 1
      )
        throw new ServiceApiError('라이브러리 정보를 확인하세요.', 'VALIDATION_FAILED', 400);
      path += `/statuses?${new URLSearchParams({ libraryId: body.libraryId })}`;
      body = undefined;
      method = 'GET';
    } else if (operation === 'create' || operation === 'source-deletions') {
      if (id !== undefined)
        throw new ServiceApiError('요청을 확인하세요.', 'VALIDATION_FAILED', 400);
      if (operation === 'source-deletions') path += '/source-deletions';
    } else {
      if (
        !['get', 'upload-urls', 'complete', 'recall', 'cancel-request', 'comment'].includes(
          operation,
        ) ||
        !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id ?? '')
      )
        throw new ServiceApiError('전송 정보를 확인하세요.', 'VALIDATION_FAILED', 400);
      path +=
        operation === 'cancel-request'
          ? `/requests/${id}/recall`
          : `/${id}${operation === 'get' ? '' : `/${operation}`}`;
      if (operation === 'get') {
        method = 'GET';
        body = undefined;
      }
    }
    const response = await this.request(path, method, saved.token, body, options?.timeoutMs);
    this.assertBusinessContext(context);
    if (!response.ok) {
      if (response.status === 401) {
        this.advanceEpoch();
        this.pending = undefined;
        await this.tokenStore.clear();
      }
      const failure: unknown = await response.json().catch(() => null);
      const code =
        object(failure) &&
        object(failure.error) &&
        typeof failure.error.code === 'string' &&
        /^[A-Z_]{1,80}$/.test(failure.error.code)
          ? failure.error.code
          : 'PUBLICATION_REQUEST_FAILED';
      if (response.status === 401 || response.status === 403)
        throw new ServiceApiError(
          '서비스에 다시 로그인해 주세요.',
          'AUTH_REQUIRED',
          response.status,
        );
      if (
        response.status >= 500 &&
        ![
          'STORAGE_NOT_CONFIGURED',
          'S3_NOT_CONFIGURED',
          'STORAGE_UNAVAILABLE',
          'MIGRATION_REQUIRED',
        ].includes(code)
      )
        throw new ServiceApiError(
          '서비스에 연결할 수 없습니다.',
          'SERVICE_UNAVAILABLE',
          response.status,
        );
      const message =
        response.status === 409
          ? '게시 대기 상태가 변경되었습니다. 최신 상태를 확인한 뒤 다시 진행하세요.'
          : response.status === 410
            ? '계정 또는 게시 대기 연결이 종료되었습니다.'
            : code.includes('CONFIGURED')
              ? '미디어 저장소 설정이 필요합니다. 관리자에게 확인해 주세요.'
              : code === 'MIGRATION_REQUIRED'
                ? '게시 대기 DB 업데이트가 필요합니다. 관리자에게 확인해 주세요.'
                : '게시 대기 요청을 처리하지 못했습니다. 상태를 확인한 뒤 다시 시도해 주세요.';
      throw new ServiceApiError(message, code, response.status);
    }
    const result = await this.read(response);
    this.assertBusinessContext(context);
    return result;
  }
  /**
   * The signed-in user's personas on the server, on fixed paths only (2026-11-18). `create` means
   * "create if absent": the server never overwrites a persona that already has that id.
   */
  async personaRequest(
    context: ServiceBusinessContext,
    operation: 'list' | 'create' | 'update' | 'delete',
    id?: string,
    body?: unknown,
  ): Promise<unknown> {
    this.assertBusinessContext(context);
    const saved = this.businessContexts.get(context)!;
    if ((await this.tokenStore.read()) !== saved.token)
      throw new ServiceApiError('로그인이 변경되었습니다.', 'AUTH_CHANGED', 401);
    this.assertBusinessContext(context);
    const methods = { list: 'GET', create: 'POST', update: 'PUT', delete: 'DELETE' } as const;
    const named = operation === 'update' || operation === 'delete';
    const sends = operation === 'create' || operation === 'update';
    if (
      !Object.hasOwn(methods, operation) ||
      (named
        ? !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id ?? '')
        : id !== undefined) ||
      (sends ? !object(body) : body !== undefined)
    )
      throw new ServiceApiError('페르소나 정보를 확인하세요.', 'VALIDATION_FAILED', 400);
    const response = await this.request(
      `/api/v1/personas${named ? `/${id}` : ''}`,
      methods[operation],
      saved.token,
      body,
    );
    this.assertBusinessContext(context);
    if (!response.ok) {
      if (response.status === 401) {
        this.advanceEpoch();
        this.pending = undefined;
        await this.tokenStore.clear();
      }
      const failure: unknown = await response.json().catch(() => null);
      const code =
        object(failure) &&
        object(failure.error) &&
        typeof failure.error.code === 'string' &&
        /^[A-Z_]{1,80}$/.test(failure.error.code)
          ? failure.error.code
          : 'PERSONA_REQUEST_FAILED';
      if (response.status === 401 || response.status === 403)
        throw new ServiceApiError(
          '서비스에 다시 로그인해 주세요.',
          'AUTH_REQUIRED',
          response.status,
        );
      if (response.status >= 500 && code !== 'MIGRATION_REQUIRED')
        throw new ServiceApiError(
          '서비스에 연결할 수 없습니다.',
          'SERVICE_UNAVAILABLE',
          response.status,
        );
      throw new ServiceApiError(
        code === 'PERSONA_ACCOUNT_TAKEN'
          ? '다른 페르소나가 이미 쓰고 있는 계정입니다.'
          : code === 'MIGRATION_REQUIRED'
            ? '페르소나를 저장할 서버 업데이트가 필요합니다. 관리자에게 확인해 주세요.'
            : '페르소나를 서버에 저장하지 못했습니다. 다시 시도해 주세요.',
        code,
        response.status,
      );
    }
    const result = await this.read(response);
    this.assertBusinessContext(context);
    return result;
  }
  /**
   * Replies to published daily posts on fixed paths (2026-11-21): the summary of every post whose
   * replies were fetched, the replies of one publication, and the persona's answers to them
   * (`answer` saves one for the phone to post, `cancel` takes one back). The phone talks to
   * Meta; this PC only talks to the server.
   */
  async replyRequest(
    context: ServiceBusinessContext,
    operation: 'summary' | 'get' | 'answer' | 'cancel',
    id?: string,
    body?: unknown,
  ): Promise<unknown> {
    this.assertBusinessContext(context);
    const saved = this.businessContexts.get(context)!;
    if ((await this.tokenStore.read()) !== saved.token)
      throw new ServiceApiError('로그인이 변경되었습니다.', 'AUTH_CHANGED', 401);
    this.assertBusinessContext(context);
    const paths = {
      // `autoRuns=1` (2026-12-01): each post also brings its latest auto-reply run.
      summary: () => '/api/v1/replies?libraryId=daily&autoRuns=1',
      get: () => `/api/v1/publications/${id}/replies`,
      answer: () => `/api/v1/publications/${id}/answers`,
      cancel: () => `/api/v1/answers/${id}/cancel`,
    } as const;
    if (
      !Object.hasOwn(paths, operation) ||
      (operation === 'summary'
        ? id !== undefined
        : !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(
            id ?? '',
          )) ||
      (operation === 'answer' ? !object(body) : body !== undefined)
    )
      throw new ServiceApiError('댓글 정보를 확인하세요.', 'VALIDATION_FAILED', 400);
    const answering = operation === 'answer' || operation === 'cancel';
    const response = await this.request(
      paths[operation](),
      answering ? 'POST' : 'GET',
      saved.token,
      body,
    );
    this.assertBusinessContext(context);
    if (!response.ok) {
      if (response.status === 401) {
        this.advanceEpoch();
        this.pending = undefined;
        await this.tokenStore.clear();
      }
      const failure: unknown = await response.json().catch(() => null);
      const code =
        object(failure) &&
        object(failure.error) &&
        typeof failure.error.code === 'string' &&
        /^[A-Z_]{1,80}$/.test(failure.error.code)
          ? failure.error.code
          : 'REPLY_REQUEST_FAILED';
      if (response.status === 401 || response.status === 403)
        throw new ServiceApiError(
          '서비스에 다시 로그인해 주세요.',
          'AUTH_REQUIRED',
          response.status,
        );
      if (response.status >= 500 && code !== 'MIGRATION_REQUIRED')
        throw new ServiceApiError(
          '서비스에 연결할 수 없습니다.',
          'SERVICE_UNAVAILABLE',
          response.status,
        );
      const answerMessages: Record<string, string> = {
        MIGRATION_REQUIRED: '답글을 보낼 서버 업데이트가 필요합니다. 관리자에게 확인해 주세요.',
        NOT_FOUND:
          operation === 'cancel'
            ? '취소할 답글을 서버에서 찾을 수 없습니다.'
            : '글을 찾을 수 없습니다. 일상 화면을 다시 확인하세요.',
        REPLY_NOT_FOUND: '답글을 달 댓글을 찾을 수 없습니다. 댓글 창을 다시 열어 주세요.',
        ANSWER_PENDING: '이 댓글에는 휴대폰에서 아직 올리지 않은 답글이 있습니다.',
        ANSWER_EXISTS: '이 댓글에는 이미 자동 답글이 올라갔습니다.',
        ANSWER_CONFLICT: '서버에 다른 내용으로 저장된 답글입니다. 댓글 창을 다시 열어 주세요.',
        ANSWER_NOT_CANCELLABLE:
          '휴대폰이 이미 올리려고 한 답글이라 취소할 수 없습니다. 휴대폰에서 [재등록] 또는 [등록 완료]를 눌러 주세요.',
        ACCOUNT_DELETED: '삭제된 계정의 글이라 답글을 보낼 수 없습니다.',
        PUBLICATION_UNAVAILABLE: '삭제·종료된 등록본에는 답글을 보낼 수 없습니다.',
      };
      throw new ServiceApiError(
        answering
          ? (answerMessages[code] ??
              (operation === 'cancel'
                ? '답글 보내기를 취소하지 못했습니다. 다시 시도해 주세요.'
                : '답글을 서버에 보내지 못했습니다. 다시 시도해 주세요.'))
          : code === 'MIGRATION_REQUIRED'
            ? '댓글을 읽을 서버 업데이트가 필요합니다. 관리자에게 확인해 주세요.'
            : code === 'NOT_FOUND'
              ? '댓글을 찾을 수 없습니다. 일상 화면을 다시 확인하세요.'
              : '댓글을 불러오지 못했습니다. 다시 시도해 주세요.',
        code,
        response.status,
      );
    }
    const result = await this.read(response);
    this.assertBusinessContext(context);
    return result;
  }
  /**
   * The signed-in user's ment catalog on fixed paths (2026-11-24). `save` creates the item with
   * the id this PC chose or changes the one that has it; every answer is the whole catalog.
   */
  async mentRequest(
    context: ServiceBusinessContext,
    operation: 'list' | 'save' | 'delete',
    kind?: 'brand' | 'product' | 'ment',
    id?: string,
    body?: unknown,
  ): Promise<unknown> {
    this.assertBusinessContext(context);
    const saved = this.businessContexts.get(context)!;
    if ((await this.tokenStore.read()) !== saved.token)
      throw new ServiceApiError('로그인이 변경되었습니다.', 'AUTH_CHANGED', 401);
    this.assertBusinessContext(context);
    const folders = { brand: 'brands', product: 'products', ment: 'ments' } as const;
    const listing = operation === 'list';
    if (
      !['list', 'save', 'delete'].includes(operation) ||
      (listing
        ? kind !== undefined || id !== undefined
        : kind === undefined ||
          !Object.hasOwn(folders, kind) ||
          !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(
            id ?? '',
          )) ||
      (operation === 'save' ? !object(body) : body !== undefined)
    )
      throw new ServiceApiError('멘트 정보를 확인하세요.', 'VALIDATION_FAILED', 400);
    const response = await this.request(
      listing ? '/api/v1/ment-catalog' : `/api/v1/ment-catalog/${folders[kind!]}/${id}`,
      listing ? 'GET' : operation === 'save' ? 'PUT' : 'DELETE',
      saved.token,
      body,
    );
    this.assertBusinessContext(context);
    if (!response.ok) {
      if (response.status === 401) {
        this.advanceEpoch();
        this.pending = undefined;
        await this.tokenStore.clear();
      }
      const failure: unknown = await response.json().catch(() => null);
      const code =
        object(failure) &&
        object(failure.error) &&
        typeof failure.error.code === 'string' &&
        /^[A-Z_]{1,80}$/.test(failure.error.code)
          ? failure.error.code
          : 'MENT_REQUEST_FAILED';
      if (response.status === 401 || response.status === 403)
        throw new ServiceApiError(
          '서비스에 다시 로그인해 주세요.',
          'AUTH_REQUIRED',
          response.status,
        );
      if (response.status >= 500 && code !== 'MIGRATION_REQUIRED')
        throw new ServiceApiError(
          '서비스에 연결할 수 없습니다.',
          'SERVICE_UNAVAILABLE',
          response.status,
        );
      // A server without the catalog answers its own 404 page, which carries no code of ours.
      if (
        code === 'MIGRATION_REQUIRED' ||
        (response.status === 404 && code === 'MENT_REQUEST_FAILED')
      )
        throw new ServiceApiError(
          '멘트 관리를 쓰려면 서버 업데이트가 필요합니다. 관리자에게 확인해 주세요.',
          'MENT_UNAVAILABLE',
          response.status,
        );
      const messages: Record<string, string> = {
        VALIDATION_FAILED: '입력한 내용을 확인해 주세요.',
        MENT_NAME_TAKEN:
          kind === 'product'
            ? '이 브랜드에 같은 이름의 제품이 이미 있습니다.'
            : '같은 이름의 브랜드가 이미 있습니다.',
        MENT_BRAND_NOT_FOUND: '브랜드가 삭제되어 저장하지 못했습니다.',
        MENT_PRODUCT_NOT_FOUND: '제품이 삭제되어 저장하지 못했습니다.',
        MENT_CONFLICT: '서버의 멘트 정보와 맞지 않아 저장하지 못했습니다.',
      };
      const failed = {
        brand: ['브랜드를 저장하지 못했습니다.', '브랜드를 삭제하지 못했습니다.'],
        product: ['제품을 저장하지 못했습니다.', '제품을 삭제하지 못했습니다.'],
        ment: ['멘트를 저장하지 못했습니다.', '멘트를 삭제하지 못했습니다.'],
      } as const;
      throw new ServiceApiError(
        messages[code] ??
          (listing
            ? '멘트를 불러오지 못했습니다. 다시 시도해 주세요.'
            : `${failed[kind!][operation === 'save' ? 0 : 1]} 다시 시도해 주세요.`),
        code,
        response.status,
      );
    }
    const result = await this.read(response);
    this.assertBusinessContext(context);
    return result;
  }
  /**
   * What a failed persona image or AI text call means; `fallback` words one without a reason of
   * its own.
   */
  private async aiFailure(
    response: Response,
    fallback: string,
    kind: 'IMAGE' | 'AI' = 'IMAGE',
  ): Promise<ServiceApiError> {
    const messages = kind === 'IMAGE' ? imageMessages : textMessages;
    const failure: unknown = await response.json().catch(() => null);
    const given =
      object(failure) &&
      object(failure.error) &&
      typeof failure.error.code === 'string' &&
      /^[A-Z0-9_]{1,80}$/.test(failure.error.code)
        ? failure.error.code
        : null;
    const { status } = response;
    if (status === 401 || status === 403)
      return new ServiceApiError('서비스에 다시 로그인해 주세요.', 'AUTH_REQUIRED', status);
    // A server without these routes answers its own 404 page, and a proxy that waited too long
    // its own 504 page; neither carries a code of ours.
    const code =
      given === 'MIGRATION_REQUIRED' || (status === 404 && !given)
        ? `${kind}_UNAVAILABLE`
        : status === 504 && !given
          ? `${kind}_TIMEOUT`
          : (given ?? `${kind}_REQUEST_FAILED`);
    if (status >= 500 && !Object.hasOwn(messages, code))
      return new ServiceApiError('서비스에 연결할 수 없습니다.', 'SERVICE_UNAVAILABLE', status);
    return new ServiceApiError(messages[code] ?? fallback, code, status);
  }
  /**
   * The people and places the server keeps for the signed-in user's personas, on fixed paths
   * (2026-12-07). `placeId` names a place and is chosen by this PC, so a repeated save is the same.
   * `plan` is how to make an image with the employee's ChatGPT.
   */
  async personaImageRequest(
    context: ServiceBusinessContext,
    operation: PersonaImageOperation,
    personaId?: string,
    body?: unknown,
    placeId?: string,
    signal?: AbortSignal,
  ): Promise<unknown> {
    this.assertBusinessContext(context);
    const saved = this.businessContexts.get(context)!;
    if ((await this.tokenStore.read()) !== saved.token)
      throw new ServiceApiError('로그인이 변경되었습니다.', 'AUTH_CHANGED', 401);
    this.assertBusinessContext(context);
    const routes = {
      list: ['GET', '/api/v1/persona-images'],
      plan: ['POST', `/api/v1/personas/${personaId}/image-plans`],
      uploads: ['POST', `/api/v1/personas/${personaId}/image-uploads`],
      person: ['PUT', `/api/v1/personas/${personaId}/person`],
      place: ['PUT', `/api/v1/personas/${personaId}/places/${placeId}`],
      'delete-place': ['DELETE', `/api/v1/personas/${personaId}/places/${placeId}`],
    } as const;
    const named = operation === 'place' || operation === 'delete-place';
    if (
      !Object.hasOwn(routes, operation) ||
      (operation === 'list' ? personaId !== undefined : !UUID.test(personaId ?? '')) ||
      (named ? !UUID.test(placeId ?? '') : placeId !== undefined) ||
      (operation === 'list' || operation === 'delete-place' ? body !== undefined : !object(body))
    )
      throw new ServiceApiError('인물·장소 정보를 확인하세요.', 'VALIDATION_FAILED', 400);
    const [method, path] = routes[operation];
    // The server copies and checks the uploaded photos while a person or a place is saved.
    const response = await this.request(
      path,
      method,
      saved.token,
      body,
      body ? 60_000 : undefined,
      signal && AbortSignal.any([signal, AbortSignal.timeout(60_000)]),
    );
    this.assertBusinessContext(context);
    if (!response.ok) {
      if (response.status === 401) {
        this.advanceEpoch();
        this.pending = undefined;
        await this.tokenStore.clear();
      }
      throw await this.aiFailure(
        response,
        operation === 'list'
          ? '인물·장소를 불러오지 못했습니다.'
          : operation === 'delete-place'
            ? '장소를 삭제하지 못했습니다.'
            : operation === 'plan'
              ? imageMessages.IMAGE_FAILED
              : '저장하지 못했습니다. 잠시 후 시도해 주세요.',
      );
    }
    const result = response.status === 204 ? {} : await this.read(response);
    this.assertBusinessContext(context);
    return result;
  }
  /**
   * Makes one image on the server and returns its JPEG bytes (2026-12-07). A login that only has to
   * be checked again meanwhile does not drop the image: the caller keeps it for `context.ownerId`.
   */
  async makeImage(
    context: ServiceBusinessContext,
    operation: ImageOperation,
    personaId: string,
    body: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<Buffer> {
    this.assertBusinessContext(context);
    if (!IMAGE_OPERATIONS.includes(operation) || !UUID.test(personaId))
      throw new ServiceApiError('이미지 정보를 확인하세요.', 'VALIDATION_FAILED', 400);
    const path = `/api/v1/personas/${personaId}/${operation}`;
    return this.askAi(context, 'IMAGE', path, body, signal, async (response) => {
      const image = Buffer.from(await response.arrayBuffer());
      if (
        !response.headers.get('content-type')?.startsWith('image/jpeg') ||
        image.subarray(0, 3).toString('hex') !== 'ffd8ff'
      )
        throw new ServiceApiError('서버가 보낸 이미지를 열 수 없습니다.', 'INVALID_RESPONSE', 502);
      return image;
    });
  }
  /** Has the server write one text and returns its `result`, which the caller checks (2026-12-08). */
  async writeText(
    context: ServiceBusinessContext,
    body: AiTextBody,
    signal: AbortSignal,
  ): Promise<unknown> {
    this.assertBusinessContext(context);
    return this.askAi(context, 'AI', '/api/v1/ai-texts', body, signal, async (response) => {
      const answer = await response.json().catch((error: unknown) => {
        if (error instanceof SyntaxError) return null;
        throw error;
      });
      if (!object(answer) || !object(answer.result))
        throw new ServiceApiError('서비스 응답을 확인하지 못했습니다.', 'INVALID_RESPONSE', 502);
      return answer.result;
    });
  }
  /** One slow request to the server's AI. The time limit covers the answer too, unlike `request`. */
  private async askAi<T>(
    context: ServiceBusinessContext,
    kind: 'IMAGE' | 'AI',
    path: string,
    body: object,
    signal: AbortSignal,
    read: (response: Response) => Promise<T>,
  ): Promise<T> {
    const saved = this.businessContexts.get(context)!;
    if ((await this.tokenStore.read()) !== saved.token)
      throw new ServiceApiError('로그인이 변경되었습니다.', 'AUTH_CHANGED', 401);
    this.assertBusinessContext(context);
    const messages = kind === 'IMAGE' ? imageMessages : textMessages;
    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(), AI_TIMEOUT);
    try {
      const response = await this.request(
        path,
        'POST',
        saved.token,
        body,
        AI_TIMEOUT,
        AbortSignal.any([timeout.signal, signal]),
      );
      if (!response.ok) {
        // Only the login this request was sent with may be ended by its answer.
        if (response.status === 401 && (await this.tokenStore.read()) === saved.token) {
          this.advanceEpoch();
          this.pending = undefined;
          await this.tokenStore.clear();
        }
        throw await this.aiFailure(response, messages[`${kind}_FAILED`], kind);
      }
      return await read(response);
    } catch (error) {
      if (signal.aborted)
        throw new ServiceApiError('AI 작업을 멈췄습니다.', `${kind}_CANCELLED`, 499);
      if (timeout.signal.aborted)
        throw new ServiceApiError(messages[`${kind}_TIMEOUT`], `${kind}_TIMEOUT`, 504);
      if (error instanceof ServiceApiError) throw error;
      throw new ServiceApiError(
        `연결이 끊겨 ${kind === 'IMAGE' ? '이미지를' : '글을'} 받지 못했습니다. 인터넷 연결을 확인하고 시도해 주세요.`,
        'SERVICE_UNAVAILABLE',
        503,
      );
    } finally {
      clearTimeout(timer);
    }
  }
  async signIn(accountId: string, password: string): Promise<AppAuthState> {
    const email = serviceEmailFromId(accountId);
    if (!email || !password || password.length > ACCOUNT_PASSWORD_MAX_LENGTH)
      throw new ServiceApiError('아이디와 비밀번호를 확인해 주세요.', 'AUTH_INVALID', 400);
    const epoch = this.advanceEpoch();
    this.pending = undefined;
    const response = await this.request('/api/auth/sign-in/email', 'POST', null, {
      email,
      password,
      rememberMe: true,
    });
    if (!response.ok)
      throw new ServiceApiError(
        response.status === 429
          ? '로그인 시도가 많습니다. 잠시 후 다시 시도해 주세요.'
          : '아이디 또는 비밀번호를 확인해 주세요.',
        'AUTH_INVALID',
        response.status,
      );
    const token = response.headers.get('set-auth-token')?.trim();
    if (!token || token.length > 8192 || /[\r\n]/.test(token))
      throw new ServiceApiError('로그인 응답에 인증 정보가 없습니다.', 'INVALID_RESPONSE', 502);
    if (epoch !== this.epoch) return { status: 'signed-out' };
    await this.tokenStore.write(token);
    const state = await this.access(token, epoch);
    if (state.status !== 'authenticated') await this.tokenStore.clear();
    return state;
  }
  async signOut(): Promise<AppAuthState> {
    this.advanceEpoch();
    this.pending = undefined;
    const token = await this.tokenStore.read().catch(() => null);
    await this.tokenStore.clear();
    try {
      if (token) await this.request('/api/auth/sign-out', 'POST', token, {});
    } catch {
      /* Local sign-out remains effective during an outage. */
    }
    return { status: 'signed-out' };
  }
  async changePassword(currentPassword: string, newPassword: string): Promise<AppAuthState> {
    if (
      !currentPassword ||
      currentPassword.length > ACCOUNT_PASSWORD_MAX_LENGTH ||
      newPassword.length < ACCOUNT_PASSWORD_MIN_LENGTH ||
      newPassword.length > ACCOUNT_PASSWORD_MAX_LENGTH
    )
      throw new ServiceApiError(
        `새 비밀번호는 ${ACCOUNT_PASSWORD_MIN_LENGTH}~${ACCOUNT_PASSWORD_MAX_LENGTH}자로 입력하세요.`,
        'VALIDATION_FAILED',
        400,
      );
    const token = await this.tokenStore.read();
    if (!token) throw new ServiceApiError('로그인이 필요합니다.', 'AUTH_REQUIRED', 401);
    const response = await this.request('/api/v1/account/password', 'POST', token, {
      currentPassword,
      newPassword,
    });
    if (!response.ok) {
      if (response.status === 401) await this.tokenStore.clear();
      throw new ServiceApiError(
        '비밀번호를 변경하지 못했습니다. 현재 비밀번호와 연결 상태를 확인하세요.',
        'PASSWORD_CHANGE_FAILED',
        response.status,
      );
    }
    const body = await this.read(response);
    if (!object(body) || body.success !== true || body.reauthenticate !== true)
      throw new ServiceApiError(
        '변경 결과를 확인하지 못했습니다. 다시 로그인해 주세요.',
        'INVALID_RESPONSE',
        502,
      );
    this.advanceEpoch();
    this.pending = undefined;
    await this.tokenStore.clear();
    return { status: 'signed-out' };
  }
}
