import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AuthTokenStore, TokenCipher } from './auth-token-store';
import type {
  DeletedManagedThreadsAccount,
  ManagedThreadsAccount,
  MetaTokenFailureDetails,
  MetaTokenOutcome,
} from '../shared/managed-threads';
import { EncryptedManagedThreadsStore, ManagedThreadsStorageError } from './managed-threads-store';
import { ManagedThreadsManager, tokenRefreshWindowDays } from './managed-threads';
import { MetaTokenError, type MetaTokenDebug, type MetaTokenRefresh } from './meta-token-client';
import { MetaTokenLog } from './meta-token-log';
import { ServiceApiClient } from './service-api';
import { ServiceAccess } from './service-access';

const scope = 'https://admin.example.test';
const directories: string[] = [];
afterEach(async () => {
  await Promise.all(directories.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});
const json = (value: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(value), { status, headers });
const NOW = Date.parse('2026-10-28T00:00:00.000Z');
const later = (days: number) => new Date(NOW + days * 86_400_000).toISOString();
const metaFailure = (outcome: MetaTokenOutcome, fields: Partial<MetaTokenFailureDetails> = {}) =>
  new MetaTokenError({
    outcome,
    detail: null,
    httpStatus: null,
    metaCode: null,
    metaSubcode: null,
    metaType: null,
    metaMessage: null,
    fbtraceId: null,
    networkCode: null,
    ...fields,
  });
async function setup() {
  let session: string | null = 'session-a';
  const tokenStore: AuthTokenStore = {
    read: async () => session,
    write: async (v) => {
      session = v;
    },
    clear: async () => {
      session = null;
    },
  };
  const server = new Map<string, { account: ManagedThreadsAccount; token: string }>();
  const deleted = new Map<string, DeletedManagedThreadsAccount & { ownerId: string }>();
  let next = 0;
  let loseResponse = false,
    rejectMutation = false;
  const writes: string[] = [];
  // Meta request gate: the list's remaining interval, reservations and reported outcomes.
  let gate = 0;
  let failNext: { status: number; code: string } | null = null;
  const busy = new Set<string>();
  const reservations: { id: string; accountId?: string }[] = [];
  const outcomes: { id: string; outcome: string }[] = [];
  const fetcher = vi.fn<typeof fetch>(async (url, init) => {
    const path = new URL(String(url)).pathname;
    const user = new Headers(init?.headers).get('Authorization') === 'Bearer session-b' ? 'b' : 'a';
    if (path === '/api/v1/access')
      return json({
        user: { id: user, displayName: user, email: `${user}@ilscp.net` },
        mustChangePassword: false,
        permissions: { app: true },
      });
    if (path === '/api/auth/sign-out') return json({ success: true });
    if (path === '/api/auth/sign-in/email') return json({}, 200, { 'set-auth-token': 'session-b' });
    if (path === '/api/v1/threads/accounts' && init?.method === 'GET')
      return json({
        deletedAccounts: [...deleted.values()]
          .filter((d) => d.ownerId === user)
          .map((d) => ({ id: d.id, registrationId: d.registrationId, deletedAt: d.deletedAt })),
        accounts: [...server.values()]
          .filter((r) => r.account.ownerId === user)
          .map((r) => r.account),
        metaRequest: { retryAfterSeconds: gate },
      });
    if (path === '/api/v1/threads/meta-requests' && init?.method === 'POST') {
      const body = JSON.parse(init.body as string);
      if (gate > 0) return json({ error: { code: 'META_REQUEST_COOLDOWN', message: 'wait' } }, 429);
      if (body.accountId && busy.has(body.accountId))
        return json({ error: { code: 'ACCOUNT_BUSY', message: 'phone' } }, 409);
      const reservation = {
        id: `reservation-${reservations.length + 1}`,
        ...(body.accountId ? { accountId: body.accountId } : {}),
      };
      reservations.push(reservation);
      return json({ reservation: { id: reservation.id, retryAfterSeconds: 600 } });
    }
    if (path.startsWith('/api/v1/threads/meta-requests/') && init?.method === 'POST') {
      const { outcome } = JSON.parse(init.body as string);
      outcomes.push({ id: path.split('/')[5], outcome });
      return json({ retryAfterSeconds: outcome === 'not_sent' ? 0 : 300 });
    }
    if (init?.method === 'DELETE') {
      writes.push('DELETE');
      if (rejectMutation) return json({}, 503);
      const id = path.split('/')[5];
      const old = deleted.get(id);
      if (old) return old.ownerId === user ? json({ deletedAccount: old }) : json({}, 404);
      const row = server.get(id);
      if (!row || row.account.ownerId !== user) return json({}, 404);
      const body = JSON.parse(init.body as string);
      if (body.expectedRevision !== row.account.tokenRevision) return json({}, 409);
      const tombstone = {
        id,
        registrationId: row.account.registrationId,
        ownerId: user,
        deletedAt: '2026-10-19T01:00:00.000Z',
      };
      deleted.set(id, tombstone);
      server.delete(id);
      if (loseResponse) throw new Error('lost delete response');
      return json({ deletedAccount: tombstone });
    }
    if (path.endsWith('/profile') && init?.method === 'POST') {
      writes.push('PROFILE');
      const row = server.get(path.split('/')[5]);
      if (!row || row.account.ownerId !== user) return json({}, 404);
      const body = JSON.parse(init.body as string);
      row.account = { ...row.account, label: body.label, appName: body.appName };
      return json({ account: row.account });
    }
    if (init?.method === 'POST' || init?.method === 'PUT') {
      writes.push(init.method);
      if (rejectMutation)
        return json({ error: { code: 'INTERNAL_ERROR', message: 'secret-in-error' } }, 503);
      if (failNext) {
        const failure = failNext;
        failNext = null;
        return json({ error: { code: failure.code, message: 'secret-in-error' } }, failure.status);
      }
      const body = JSON.parse(init.body as string);
      const checked = body.verification as { threadsUserId: string; expiresAt: string } | undefined;
      const target = init.method === 'PUT' ? path.split('/')[5] : null;
      if (
        checked &&
        [...server.values()].some(
          (r) =>
            r.account.threadsUserId === checked.threadsUserId &&
            r.account.id !== target &&
            r.account.registrationId !== body.registrationId,
        )
      )
        return json({ error: { code: 'ALREADY_REGISTERED', message: 'unique' } }, 409);
      let row;
      if (init.method === 'POST') {
        const existing = [...server.values()].find(
          (r) => r.account.registrationId === body.registrationId,
        );
        if (existing) {
          if (
            existing.account.ownerId !== user ||
            existing.account.label !== body.label ||
            existing.account.appName !== body.appName ||
            (existing.account.tokenRevision === 1 && existing.token !== body.token)
          )
            return json({}, 409);
          return json({ account: existing.account });
        }
        row = {
          account: {
            id: `id-${++next}`,
            ownerId: user,
            label: body.label,
            registrationId: body.registrationId,
            appName: body.appName,
            appId: null,
            threadsUserId: checked?.threadsUserId ?? null,
            validationStatus: checked
              ? ('reported_valid' as const)
              : ('pending_validation' as const),
            tokenRevision: 1,
            expiresAt: checked?.expiresAt ?? null,
            createdAt: '2026-10-19T00:00:00.000Z',
          },
          token: body.token,
        };
        server.set(row.account.id, row);
      } else {
        row = server.get(path.split('/')[5]);
        if (!row || row.account.ownerId !== user) return json({}, 404);
        if (row.account.tokenRevision !== body.expectedRevision) return json({}, 409);
        if (
          checked &&
          row.account.threadsUserId &&
          row.account.threadsUserId !== checked.threadsUserId
        )
          return json({ error: { code: 'ACCOUNT_IDENTITY_MISMATCH', message: 'other' } }, 409);
        if (busy.has(row.account.id))
          return json({ error: { code: 'ACCOUNT_BUSY', message: 'phone' } }, 409);
        row.token = body.token;
        row.account.tokenRevision++;
        row.account.validationStatus = checked ? 'reported_valid' : 'pending_validation';
        row.account.threadsUserId = checked?.threadsUserId ?? row.account.threadsUserId;
        row.account.expiresAt = checked?.expiresAt ?? null;
      }
      if (loseResponse) throw new Error('network lost with secret-in-error');
      return json({ account: row.account, secret: 'must-never-leak' });
    }
    const row = server.get(path.split('/')[5]);
    if (!row || row.account.ownerId !== user) return json({}, 404);
    return json({ ...row, unexpectedSecret: 'must-never-leak' });
  });
  const client = new ServiceApiClient(scope, tokenStore, fetcher);
  const directory = await mkdtemp(join(tmpdir(), 'managed-manager-'));
  directories.push(directory);
  const key = randomBytes(32);
  // A reversible test cipher keeps fixtures deterministic; production supplies Electron safeStorage.
  const cipher: TokenCipher = {
    isEncryptionAvailable: async () => true,
    encryptString: async (v) => Buffer.from(Buffer.from(v).map((n, i) => n ^ key[i % key.length])),
    decryptString: async (v) => Buffer.from(v.map((n, i) => n ^ key[i % key.length])).toString(),
  };
  const store = new EncryptedManagedThreadsStore(join(directory, 'accounts.bin'), cipher);
  // Meta identifies a Threads account by user ID; each new token is a new account unless linked.
  const identities = new Map<string, string>();
  const userFor = (token: string) => {
    if (!identities.has(token)) identities.set(token, String(1000 + identities.size));
    return identities.get(token)!;
  };
  const meta = {
    debugToken: vi.fn(async (token: string): Promise<MetaTokenDebug> => ({
      userId: userFor(token),
      expiresAt: later(60),
      issuedAt: later(-1),
    })),
    refreshToken: vi.fn(async (token: string): Promise<MetaTokenRefresh> => ({
      token: `${token}-refreshed`,
      expiresAt: later(60),
    })),
  };
  const logPath = join(directory, 'meta-token-checks.log');
  const options = { meta, log: new MetaTokenLog(logPath), now: () => NOW };
  const manager = new ManagedThreadsManager(client, store, scope, options);
  const bodies = (method: string) =>
    fetcher.mock.calls
      .filter(
        ([url, init]) =>
          init?.method === method && !String(url).includes('/api/v1/threads/meta-requests'),
      )
      .map(([, init]) => JSON.parse(init!.body as string));
  return {
    server,
    deleted,
    client,
    manager,
    store,
    writes,
    fetcher,
    meta,
    options,
    logPath,
    identities,
    reservations,
    outcomes,
    busy,
    bodies,
    sameUser: (token: string, existing: string) => identities.set(token, userFor(existing)),
    gate: (seconds: number) => {
      gate = seconds;
    },
    failNext: (status: number, code: string) => {
      failNext = { status, code };
    },
    lose: (v: boolean) => {
      loseResponse = v;
    },
    reject: (v: boolean) => {
      rejectMutation = v;
    },
  };
}
const input = (appName = '123') => ({
  label: `계정 ${appName}`,
  appName,
  token: `private-token-${appName}`,
});

const legacyRecord = () => ({
  localId: 'legacy-local',
  registrationId: 'legacy-local',
  appName: '123',
  label: '예전 계정',
  appId: '123',
  legacyAppId: '123',
  account: null,
  syncedToken: null,
  pending: { action: 'create' as const, token: 'legacy-secret', expectedRevision: null },
  pendingDeletion: null,
  conflict: false,
  missing: false,
});
const legacyRemote = (token: string): { account: ManagedThreadsAccount; token: string } => ({
  account: {
    id: 'legacy-server',
    registrationId: 'legacy-server',
    appName: '123',
    ownerId: 'a',
    label: '예전 계정',
    appId: '123',
    threadsUserId: null,
    validationStatus: 'pending_validation',
    tokenRevision: 1,
    expiresAt: null,
    createdAt: '2026-10-19T00:00:00.000Z',
  },
  token,
});

describe('managed Threads synchronization', () => {
  it('renames an account on the server and this PC copy without touching its token state', async () => {
    const f = await setup();
    await f.manager.register(input('123'));
    const [{ account, token }] = [...f.server.values()];
    const [before] = await f.store.read(scope, 'a');
    f.writes.length = 0;
    const result = await f.manager.update({
      accountId: account.id,
      label: ' 새 계정 ',
      appName: '새 앱',
    });
    expect(result.status).toBe('ok');
    expect(result.accounts[0]).toMatchObject({
      label: '새 계정',
      appName: '새 앱',
      localState: 'synced',
      account: { label: '새 계정', appName: '새 앱', tokenRevision: 1 },
    });
    expect(f.writes).toEqual(['PROFILE']);
    expect(f.server.get(account.id)!.token).toBe(token);
    const [saved] = await f.store.read(scope, 'a');
    expect(saved).toMatchObject({ label: '새 계정', appName: '새 앱' });
    expect(saved.syncedToken).toBe(before.syncedToken);
    expect(saved.syncedRevision).toBe(before.syncedRevision);
    for (const bad of [
      { accountId: account.id, label: ' ', appName: '앱' },
      { accountId: account.id, label: '이름', appName: '앱', token: 'x' },
    ])
      expect((await f.manager.update(bad)).problem?.code).toBe('VALIDATION_FAILED');
    expect(
      (await f.manager.update({ accountId: 'other', label: '이름', appName: '앱' })).problem?.code,
    ).toBe('NOT_FOUND');
    expect(f.writes).toEqual(['PROFILE']);
    await f.manager.register(input('456'));
    f.writes.length = 0;
    const taken = await f.manager.update({
      accountId: account.id,
      label: '계정 456',
      appName: '앱 1',
    });
    expect(taken.problem?.code).toBe('DUPLICATE_ACCOUNT');
    expect(f.writes).toEqual([]);
  });
  it('registers multiple accounts, exposes metadata only and separates another logged-in owner', async () => {
    const { manager, client, store } = await setup();
    expect((await manager.register(input())).status).toBe('ok');
    const two = await manager.register(input('456'));
    expect(two.accounts).toHaveLength(2);
    expect(JSON.stringify(two)).not.toMatch(/private-token|must-never-leak|syncedToken/);
    expect((await store.read(scope, 'a')).map((r) => r.syncedToken)).toEqual([
      'private-token-123',
      'private-token-456',
    ]);
    await client.signOut();
    await client.signIn('employee-b', 'password-123');
    expect((await manager.getAccounts()).accounts).toEqual([]);
    expect((await manager.register(input('789'))).accounts).toHaveLength(1);
    expect(await store.read(scope, 'a')).toHaveLength(2);
    expect(await store.read(scope, 'b')).toHaveLength(1);
  });
  it('stores nothing on this PC when the server cannot take a new account', async () => {
    const { manager, store, reject, writes } = await setup();
    reject(true);
    const failed = await manager.register(input());
    expect(failed.status).toBe('error');
    expect(failed.accounts).toEqual([]);
    expect(await store.read(scope, 'a')).toEqual([]);
    expect(JSON.stringify(failed)).not.toMatch(/private-token|secret-in-error/);
    reject(false);
    expect((await manager.getAccounts()).accounts).toEqual([]);
    expect(writes).toEqual(['POST']);
  });
  it('downloads an account whose create response was lost on the next sync, without a second POST', async () => {
    const { manager, store, lose, writes } = await setup();
    lose(true);
    const failed = await manager.register(input());
    expect(failed.status).toBe('error');
    expect(failed.accounts).toEqual([]);
    lose(false);
    const synced = await manager.getAccounts();
    expect(synced.accounts[0]).toMatchObject({ localState: 'synced', label: input().label });
    expect((await store.read(scope, 'a'))[0].syncedToken).toBe(input().token);
    expect(writes).toEqual(['POST']);
  });
  it('downloads a replacement whose response was lost on the next sync, without a second PUT', async () => {
    const { manager, store, lose, writes, sameUser } = await setup();
    const initial = await manager.register(input());
    sameUser('replacement-secret', input().token);
    lose(true);
    const failed = await manager.replace({
      accountId: initial.accounts[0].account!.id,
      expectedRevision: 1,
      token: 'replacement-secret',
    });
    expect(failed.status).toBe('error');
    expect(failed.accounts[0]).toMatchObject({
      localState: 'synced',
      pendingAction: null,
      localRevision: 1,
    });
    lose(false);
    expect((await manager.getAccounts()).accounts[0].localRevision).toBe(2);
    expect((await store.read(scope, 'a'))[0].syncedToken).toBe('replacement-secret');
    expect(writes).toEqual(['POST', 'PUT']);
  });
  it('downloads mobile refresh and never uploads stale local credentials', async () => {
    const { manager, server, store, writes } = await setup();
    const initial = await manager.register(input());
    const row = server.get(initial.accounts[0].account!.id)!;
    row.token = 'mobile-refresh-token';
    row.account.tokenRevision = 2;
    const refreshed = await manager.getAccounts();
    expect(refreshed.accounts[0].localRevision).toBe(2);
    expect((await store.read(scope, 'a'))[0].syncedToken).toBe('mobile-refresh-token');
    expect(writes).toEqual(['POST']);
  });
  it('accepts mobile-learned actual App ID metadata without reusing it as connection identity', async () => {
    const { manager, server, store, fetcher } = await setup();
    const initial = await manager.register({ ...input(), appName: '뷰티 앱' });
    const row = server.get(initial.accounts[0].account!.id)!;
    row.account.appId = '123456789';
    fetcher.mockClear();
    const refreshed = await manager.getAccounts();
    expect(refreshed.status).toBe('ok');
    expect(refreshed.accounts[0]).toMatchObject({
      registrationId: initial.accounts[0].registrationId,
      appName: '뷰티 앱',
      appId: '123456789',
      localRevision: 1,
    });
    expect((await store.read(scope, 'a'))[0].syncedToken).toBe(input().token);
    expect(fetcher.mock.calls.filter(([url]) => String(url).endsWith('/credential'))).toHaveLength(
      0,
    );
  });
  it('keeps the working token and stores nothing when a replacement cannot reach the server', async () => {
    const { manager, store, reject, writes, sameUser } = await setup();
    const initial = await manager.register(input());
    const id = initial.accounts[0].account!.id;
    sameUser('pending-secret', input().token);
    reject(true);
    const failed = await manager.replace({
      accountId: id,
      expectedRevision: 1,
      token: 'pending-secret',
    });
    expect(failed.status).toBe('error');
    expect(failed.accounts[0]).toMatchObject({ localState: 'synced', pendingAction: null });
    const stored = (await store.read(scope, 'a'))[0];
    expect(stored.syncedToken).toBe(input().token);
    expect(stored.pending).toBeNull();
    expect(writes).toEqual(['POST', 'PUT']);
  });
  it('downloads the latest server token for a lost create even after the phone changed it', async () => {
    const { manager, server, store, lose, writes } = await setup();
    lose(true);
    await manager.register(input());
    lose(false);
    [...server.values()][0].token = 'new-mobile-token';
    [...server.values()][0].account.tokenRevision = 2;
    const synced = await manager.getAccounts();
    expect(synced.accounts[0]).toMatchObject({ localState: 'synced', localRevision: 2 });
    expect((await store.read(scope, 'a'))[0].syncedToken).toBe('new-mobile-token');
    expect(writes).toEqual(['POST']);
  });
  it('never writes a new account to this PC before the server has stored it', async () => {
    const { client, store, writes, options } = await setup();
    const write = vi.fn(
      async (service: string, owner: string, records: Parameters<typeof store.write>[2]) => {
        if (records.some((r) => r.pending))
          throw new ManagedThreadsStorageError('STORAGE_WRITE_FAILED');
        await store.write(service, owner, records);
      },
    );
    const manager = new ManagedThreadsManager(
      client,
      { read: store.read.bind(store), write },
      scope,
      options,
    );
    expect((await manager.register(input())).status).toBe('ok');
    expect(writes).toEqual(['POST']);
    expect((await store.read(scope, 'a'))[0].pending).toBeNull();
  });
  it('reports a server-stored account this PC could not save and recovers it on the next sync', async () => {
    const { client, store, writes, options } = await setup();
    const write = vi.fn(
      async (service: string, owner: string, records: Parameters<typeof store.write>[2]) => {
        if (records.some((r) => r.account && !r.pending))
          throw new ManagedThreadsStorageError('STORAGE_WRITE_FAILED');
        await store.write(service, owner, records);
      },
    );
    const manager = new ManagedThreadsManager(
      client,
      { read: store.read.bind(store), write },
      scope,
      options,
    );
    const result = await manager.register(input());
    expect(result.problem?.code).toBe('LOCAL_SYNC_PENDING');
    expect(result.accounts).toEqual([]);
    expect(writes).toEqual(['POST']);
    const healthy = new ManagedThreadsManager(client, store, scope, options);
    expect((await healthy.getAccounts()).accounts[0].localState).toBe('synced');
  });
  it('rejects extra IPC fields, malformed IDs and max revision without business mutations', async () => {
    const { manager, writes } = await setup();
    for (const body of [
      { ...input(), ownerId: 'other' },
      { ...input(), token: 'bad\ntoken' },
      { ...input(), appName: '' },
      { ...input(), appName: 'x'.repeat(81) },
      { ...input(), appId: '123' },
    ])
      expect((await manager.register(body)).problem?.code).toBe('VALIDATION_FAILED');
    expect(
      (await manager.replace({ accountId: 'id', expectedRevision: 2147483647, token: 'secret' }))
        .problem?.code,
    ).toBe('VALIDATION_FAILED');
    expect((await manager.retry({ localId: '../bad' })).problem?.code).toBe('VALIDATION_FAILED');
    expect(writes).toEqual([]);
  });
  it('rejects cross-owner server responses and never leaks response credentials', async () => {
    const { manager, fetcher } = await setup();
    await manager.register(input());
    const account = {
      id: 'other',
      ownerId: 'b',
      label: 'other',
      registrationId: 'other-registration',
      appName: '앱 이름',
      appId: null,
      threadsUserId: null,
      validationStatus: 'pending_validation',
      tokenRevision: 1,
      expiresAt: null,
      createdAt: '2026-10-19T00:00:00.000Z',
    };
    fetcher.mockResolvedValueOnce(
      json({
        user: { id: 'a', displayName: 'a', email: 'a@ilscp.net' },
        mustChangePassword: false,
        permissions: { app: true },
      }),
    );
    fetcher.mockResolvedValueOnce(json({ accounts: [account], token: 'malicious-token' }));
    const result = await manager.getAccounts();
    expect(result.problem?.code).toBe('INVALID_RESPONSE');
    expect(JSON.stringify(result)).not.toMatch(/malicious-token|"ownerId":"b"/);
  });
  it('refuses a second account with the same names before Meta, even when submitted at once', async () => {
    const { manager, writes, meta } = await setup();
    const results = await Promise.all([
      manager.register(input()),
      manager.register({ ...input(), token: 'another-account-token' }),
    ]);
    expect(results[0].status).toBe('ok');
    expect(results[1].problem?.code).toBe('DUPLICATE_ACCOUNT');
    expect(results[1].problem?.message).toContain('같은 Meta 앱 이름');
    expect(meta.debugToken).toHaveBeenCalledTimes(1);
    expect(writes).toEqual(['POST']);
    expect(results[1].accounts).toHaveLength(1);
  });
  it('neither checks nor stores a new token when the account-list request fails', async () => {
    const { manager, fetcher, store, writes, meta, reservations } = await setup();
    const original = fetcher.getMockImplementation()!;
    fetcher.mockImplementation(async (url, init) => {
      if (String(url).endsWith('/threads/accounts')) throw new Error('offline');
      return original(url, init);
    });
    const result = await manager.register(input());
    expect(result.problem?.code).toBe('SERVICE_UNAVAILABLE');
    // The input form stays open with the token; nothing was reserved, checked or stored.
    expect(result.accounts).toEqual([]);
    expect(await store.read(scope, 'a')).toEqual([]);
    expect(meta.debugToken).not.toHaveBeenCalled();
    expect(reservations).toEqual([]);
    expect(writes).toEqual([]);
  });
  it('does not download unchanged credentials on each account-list refresh', async () => {
    const { manager, fetcher } = await setup();
    await manager.register(input());
    fetcher.mockClear();
    await manager.getAccounts();
    await manager.getAccounts();
    expect(fetcher.mock.calls.filter(([url]) => String(url).endsWith('/credential'))).toHaveLength(
      0,
    );
  });
  it('rejects queued owner-A input after logout/login as B before the queue starts', async () => {
    const { manager, client, fetcher, store, writes } = await setup();
    await manager.register(input());
    const original = fetcher.getMockImplementation()!;
    let complete!: () => void;
    let blocked = false;
    fetcher.mockImplementation(async (url, init) => {
      if (String(url).endsWith('/threads/accounts') && init?.method === 'GET' && !blocked) {
        blocked = true;
        await new Promise<void>((resolve) => {
          complete = resolve;
        });
      }
      return original(url, init);
    });
    const reading = manager.getAccounts();
    await vi.waitFor(() => expect(blocked).toBe(true));
    const queued = manager.register(input('456'));
    await vi.waitFor(() =>
      expect(
        fetcher.mock.calls.filter(([url]) => String(url).endsWith('/access')).length,
      ).toBeGreaterThanOrEqual(3),
    );
    await client.signOut();
    await client.signIn('employee-b', 'password-123');
    complete();
    expect((await reading).accounts).toEqual([]);
    const rejected = await queued;
    expect(rejected.status).toBe('error');
    expect(rejected.accounts).toEqual([]);
    expect(writes).toEqual(['POST']);
    expect(await store.read(scope, 'b')).toEqual([]);
    expect((await store.read(scope, 'a')).map((r) => r.appName)).toEqual(['123']);
  });
  it('registers a human-readable Meta app name with a generated durable identity and no numeric App ID', async () => {
    const { manager, fetcher, store } = await setup();
    const result = await manager.register({
      appName: ' 나의 뷰티 앱 ',
      label: ' my_threads ',
      token: 'test-secret',
    });
    expect(result.status).toBe('ok');
    const row = result.accounts[0];
    expect(row).toMatchObject({ appName: '나의 뷰티 앱', label: 'my_threads', appId: null });
    expect(row.registrationId).toMatch(/^[0-9a-f-]{36}$/);
    const mutation = fetcher.mock.calls.find(
      ([url, init]) => init?.method === 'POST' && String(url).endsWith('/threads/accounts'),
    )!;
    expect(JSON.parse(mutation[1]!.body as string)).toEqual({
      registrationId: row.registrationId,
      appName: '나의 뷰티 앱',
      label: 'my_threads',
      token: 'test-secret',
      verification: { threadsUserId: '1000', expiresAt: later(60) },
    });
    expect((await store.read(scope, 'a'))[0].registrationId).toBe(row.registrationId);
  });
  it('refuses a second create after a lost response because the next sync finds the token', async () => {
    const { manager, lose, writes, meta } = await setup();
    lose(true);
    await manager.register(input());
    lose(false);
    const again = await manager.register(input());
    expect(again.problem?.code).toBe('DUPLICATE_ACCOUNT');
    expect(again.accounts).toHaveLength(1);
    expect(writes).toEqual(['POST']);
    expect(meta.debugToken).toHaveBeenCalledTimes(1);
  });
  it('clears a migrated unresolved App ID registration on resend instead of creating it blindly', async () => {
    const { manager, store, writes } = await setup();
    await store.write(scope, 'a', [legacyRecord()]);
    const read = await manager.getAccounts();
    expect(read.accounts[0].localState).toBe('conflict');
    const retry = await manager.retry({ localId: 'legacy-local' });
    expect(retry.problem?.code).toBe('RESEND_LEGACY_DROPPED');
    expect(retry.accounts).toEqual([]);
    expect(await store.read(scope, 'a')).toEqual([]);
    expect(writes).toEqual([]);
  });
  it('reconciles legacy ambiguous creation only using its old App ID and exact token', async () => {
    const { manager, store, writes, server } = await setup();
    await store.write(scope, 'a', [legacyRecord()]);
    server.set('legacy-server', legacyRemote('legacy-secret'));
    const read = await manager.getAccounts();
    expect(read.accounts).toHaveLength(1);
    expect(read.accounts[0]).toMatchObject({
      localId: 'legacy-local',
      registrationId: 'legacy-server',
      localState: 'synced',
    });
    const record = (await store.read(scope, 'a'))[0];
    expect(record.legacyAppId).toBeNull();
    expect(record.syncedToken).toBe('legacy-secret');
    expect(writes).toEqual([]);
  });
  it('does not merge a legacy pending token into an account with different canonical credentials', async () => {
    const { manager, store, writes, server } = await setup();
    await store.write(scope, 'a', [legacyRecord()]);
    server.set('legacy-server', legacyRemote('remote-secret'));
    const read = await manager.getAccounts();
    expect(read.accounts).toHaveLength(2);
    expect(read.accounts.find((r) => r.localId === 'legacy-local')).toMatchObject({
      account: null,
      localState: 'conflict',
    });
    expect(read.accounts.find((r) => r.registrationId === 'legacy-server')).toMatchObject({
      localState: 'synced',
    });
    const retry = await manager.retry({ localId: 'legacy-local' });
    expect(retry.problem?.code).toBe('RESEND_LEGACY_DROPPED');
    expect(retry.accounts).toHaveLength(1);
    expect(writes).toEqual([]);
  });
  it('fetches canonical credentials if idempotent creation races a mobile revision advance', async () => {
    const { manager, fetcher, server, store, writes } = await setup();
    const original = fetcher.getMockImplementation()!;
    let raced = false;
    fetcher.mockImplementation(async (url, init) => {
      if (String(url).endsWith('/threads/accounts') && init?.method === 'POST' && !raced) {
        raced = true;
        const body = JSON.parse(init.body as string);
        server.set('raced-server', {
          account: {
            ...legacyRemote('mobile-secret').account,
            id: 'raced-server',
            registrationId: body.registrationId,
            appName: body.appName,
            label: body.label,
            appId: null,
            tokenRevision: 2,
          },
          token: 'mobile-secret',
        });
      }
      return original(url, init);
    });
    const result = await manager.register(input());
    expect(result.problem?.code).toBe('STALE_CREDENTIAL');
    expect(result.accounts[0]).toMatchObject({ localState: 'conflict', localRevision: 2 });
    const record = (await store.read(scope, 'a'))[0];
    expect(record.syncedToken).toBe('mobile-secret');
    expect(record.pending?.token).toBe(input().token);
    expect(writes).toEqual(['POST']);
  });
  it('persists explicit deletion intent before DELETE and removes only the confirmed account copy', async () => {
    const { manager, store, server, fetcher } = await setup();
    const initial = await manager.register(input());
    await manager.register(input('other'));
    const target = initial.accounts[0];
    const original = fetcher.getMockImplementation()!;
    fetcher.mockImplementation(async (url, init) => {
      if (init?.method === 'DELETE') {
        const persisted = (await store.read(scope, 'a')).find(
          (r) => r.account?.id === target.account!.id,
        )!;
        expect(persisted.pendingDeletion).toEqual({
          expectedRevision: 1,
          expectedLifecycleVersion: 1,
          expectedOwnershipVersion: 1,
        });
        expect(persisted.syncedToken).toBe(input().token);
      }
      return original(url, init);
    });
    const result = await manager.deleteAccount({
      accountId: target.account!.id,
      expectedRevision: 1,
    });
    expect(result.status).toBe('ok');
    expect(result.accounts).toHaveLength(1);
    expect(result.accounts[0].appName).toBe('other');
    expect(await store.read(scope, 'a')).toHaveLength(1);
    expect(server.has(target.account!.id)).toBe(false);
  });
  it('releases a phone fixing with the fixedAt it saw and reads the list again (2026-11-30)', async () => {
    const { manager, server, fetcher, writes } = await setup();
    const initial = await manager.register(input());
    const id = initial.accounts[0].account!.id;
    const fixedAt = '2026-11-30T03:00:00.000Z';
    server.get(id)!.account.fixedAt = fixedAt;
    expect((await manager.getAccounts()).accounts[0].account?.fixedAt).toBe(fixedAt);
    const original = fetcher.getMockImplementation()!;
    const released: { url: string; body: unknown }[] = [];
    fetcher.mockImplementation(async (url, init) => {
      if (new URL(String(url)).pathname.endsWith('/device')) {
        released.push({ url: String(url), body: init?.body });
        expect(init?.method).toBe('DELETE');
        server.get(id)!.account.fixedAt = null;
        return json({ account: server.get(id)!.account });
      }
      return original(url, init);
    });
    writes.length = 0;
    const result = await manager.unfix({ accountId: id, fixedAt });
    expect(result.status).toBe('ok');
    expect(released).toEqual([
      {
        url: `${scope}/api/v1/threads/accounts/${id}/device?fixedAt=${encodeURIComponent(fixedAt)}`,
        body: undefined,
      },
    ]);
    // The account was not deleted, and the next list shows it free.
    expect(writes).toEqual([]);
    expect(result.accounts[0].account?.fixedAt).toBeNull();
  });
  it('shows a fixing changed on another phone and keeps what the server now has (2026-11-30)', async () => {
    const { manager, server, fetcher } = await setup();
    const initial = await manager.register(input());
    const id = initial.accounts[0].account!.id;
    server.get(id)!.account.fixedAt = '2026-11-30T03:00:00.000Z';
    await manager.getAccounts();
    const original = fetcher.getMockImplementation()!;
    fetcher.mockImplementation(async (url, init) => {
      if (new URL(String(url)).pathname.endsWith('/device')) {
        server.get(id)!.account.fixedAt = '2026-11-30T05:00:00.000Z';
        return json({ error: { code: 'DEVICE_FIXING_CHANGED', message: 'changed' } }, 409);
      }
      return original(url, init);
    });
    const result = await manager.unfix({ accountId: id, fixedAt: '2026-11-30T03:00:00.000Z' });
    expect(result.problem?.code).toBe('DEVICE_FIXING_CHANGED');
    expect(result.problem?.message).toContain('다른 휴대폰에서 이 계정의 고정이 바뀌었습니다');
    expect(result.accounts[0].account?.fixedAt).toBe('2026-11-30T05:00:00.000Z');
  });
  it('says the new fixing could not be read when the list fails after a changed fixing', async () => {
    const { manager, server, fetcher } = await setup();
    const initial = await manager.register(input());
    const id = initial.accounts[0].account!.id;
    server.get(id)!.account.fixedAt = '2026-11-30T03:00:00.000Z';
    await manager.getAccounts();
    const original = fetcher.getMockImplementation()!;
    fetcher.mockImplementation(async (url, init) => {
      const path = new URL(String(url)).pathname;
      if (path.endsWith('/device'))
        return json({ error: { code: 'DEVICE_FIXING_CHANGED', message: 'changed' } }, 409);
      if (path === '/api/v1/threads/accounts') return json({}, 502);
      return original(url, init);
    });
    const result = await manager.unfix({ accountId: id, fixedAt: '2026-11-30T03:00:00.000Z' });
    expect(result.problem?.code).toBe('DEVICE_FIXING_CHANGED_UNREAD');
    expect(result.problem?.message).toContain('새 목록을 읽지 못했습니다');
    expect(result.problem?.message).not.toContain('새로 읽은 목록');
  });
  it('keeps a release shown as done when only the list read after it fails', async () => {
    const { manager, server, fetcher, store } = await setup();
    const initial = await manager.register(input());
    const id = initial.accounts[0].account!.id;
    server.get(id)!.account.fixedAt = '2026-11-30T03:00:00.000Z';
    await manager.getAccounts();
    const original = fetcher.getMockImplementation()!;
    fetcher.mockImplementation(async (url, init) => {
      const path = new URL(String(url)).pathname;
      if (path.endsWith('/device')) {
        server.get(id)!.account.fixedAt = null;
        return json({ account: server.get(id)!.account });
      }
      if (path === '/api/v1/threads/accounts') return json({}, 502);
      return original(url, init);
    });
    const result = await manager.unfix({ accountId: id, fixedAt: '2026-11-30T03:00:00.000Z' });
    expect(result.status).toBe('ok');
    expect(result.accounts[0].account?.fixedAt).toBeNull();
    expect((await store.read(scope, 'a'))[0].account?.fixedAt).toBeNull();
  });
  it.each([
    ['no account', {}],
    ['another account', { account: { id: 'other' } }],
    ['a fixing still set', 'fixed'],
  ])('refuses a release answer with %s', async (_name, answer) => {
    const { manager, server, fetcher, store } = await setup();
    const initial = await manager.register(input());
    const id = initial.accounts[0].account!.id;
    server.get(id)!.account.fixedAt = '2026-11-30T03:00:00.000Z';
    await manager.getAccounts();
    const original = fetcher.getMockImplementation()!;
    fetcher.mockImplementation(async (url, init) => {
      if (new URL(String(url)).pathname.endsWith('/device'))
        return json(answer === 'fixed' ? { account: server.get(id)!.account } : answer);
      return original(url, init);
    });
    const result = await manager.unfix({ accountId: id, fixedAt: '2026-11-30T03:00:00.000Z' });
    expect(result.problem?.code).toBe('INVALID_RESPONSE');
    expect((await store.read(scope, 'a'))[0].account?.fixedAt).toBe('2026-11-30T03:00:00.000Z');
  });
  it('rejects a malformed fixing release without sending it', async () => {
    const { manager, fetcher } = await setup();
    const initial = await manager.register(input());
    const id = initial.accounts[0].account!.id;
    const calls = fetcher.mock.calls.length;
    for (const bad of [
      { accountId: id },
      { accountId: id, fixedAt: '2026-11-30' },
      { accountId: id, fixedAt: '2026-02-30T03:00:00.000Z' },
      { accountId: id, fixedAt: '2026-11-30T03:00:00.000Z', extra: 1 },
      { accountId: 'missing', fixedAt: '2026-11-30T03:00:00.000Z' },
    ])
      expect((await manager.unfix(bad)).status).toBe('error');
    expect(fetcher.mock.calls.slice(calls).some(([url]) => String(url).includes('/device'))).toBe(
      false,
    );
  });
  it('preserves credentials after a failed deletion, never auto-deletes on read and explicitly retries', async () => {
    const { manager, store, reject, writes } = await setup();
    const initial = await manager.register(input());
    const request = { accountId: initial.accounts[0].account!.id, expectedRevision: 1 };
    reject(true);
    const failed = await manager.deleteAccount(request);
    expect(failed.accounts[0].pendingDeletion).toBe(true);
    expect((await store.read(scope, 'a'))[0].syncedToken).toBe(input().token);
    reject(false);
    expect((await manager.getAccounts()).accounts[0].pendingDeletion).toBe(true);
    expect(writes).toEqual(['POST', 'DELETE']);
    expect((await manager.replace({ ...request, token: 'replacement' })).problem?.code).toBe(
      'DELETION_PENDING',
    );
    expect((await manager.deleteAccount(request)).accounts).toEqual([]);
    expect(writes).toEqual(['POST', 'DELETE', 'DELETE']);
  });
  it('cleans a lost successful deletion on tombstone refresh without repeating DELETE', async () => {
    const { manager, store, lose, writes } = await setup();
    const initial = await manager.register(input());
    lose(true);
    const failed = await manager.deleteAccount({
      accountId: initial.accounts[0].account!.id,
      expectedRevision: 1,
    });
    expect(failed.accounts[0].pendingDeletion).toBe(true);
    expect((await store.read(scope, 'a'))[0].syncedToken).toBe(input().token);
    lose(false);
    expect((await manager.getAccounts()).accounts).toEqual([]);
    expect(await store.read(scope, 'a')).toEqual([]);
    expect(writes).toEqual(['POST', 'DELETE']);
  });
  it('keeps nothing for a lost create that another place deleted before the next sync', async () => {
    const { manager, store, lose, writes, server, deleted } = await setup();
    lose(true);
    const lost = await manager.register(input());
    expect(lost.accounts).toEqual([]);
    const remote = [...server.values()][0].account;
    deleted.set(remote.id, {
      id: remote.id,
      registrationId: remote.registrationId,
      ownerId: 'a',
      deletedAt: '2026-10-19T01:00:00.000Z',
    });
    server.delete(remote.id);
    lose(false);
    expect((await manager.getAccounts()).accounts).toEqual([]);
    expect(await store.read(scope, 'a')).toEqual([]);
    expect(writes).toEqual(['POST']);
  });
  it('never infers deletion or erases a credential merely because the server list is missing it', async () => {
    const { manager, store, server } = await setup();
    await manager.register(input());
    server.clear();
    const read = await manager.getAccounts();
    expect(read.accounts[0].localState).toBe('missing');
    expect((await store.read(scope, 'a'))[0].syncedToken).toBe(input().token);
  });
  it('requires explicit reconfirmation when the deletion revision changed and keeps canonical credentials', async () => {
    const { manager, store, server, writes } = await setup();
    const initial = await manager.register(input());
    const id = initial.accounts[0].account!.id;
    server.get(id)!.account.tokenRevision = 2;
    server.get(id)!.token = 'mobile-latest';
    const result = await manager.deleteAccount({ accountId: id, expectedRevision: 1 });
    expect(result.problem?.code).toBe('DELETE_CONFLICT');
    expect(result.accounts[0]).toMatchObject({ localRevision: 2, pendingDeletion: false });
    expect((await store.read(scope, 'a'))[0].syncedToken).toBe('mobile-latest');
    expect(writes).toEqual(['POST']);
    expect((await manager.deleteAccount({ accountId: id, expectedRevision: 2 })).accounts).toEqual(
      [],
    );
  });
  it('clears a stale deletion intent on a confirmed active newer revision without resending DELETE', async () => {
    const { manager, store, server, reject, writes } = await setup();
    const initial = await manager.register(input());
    const id = initial.accounts[0].account!.id;
    reject(true);
    await manager.deleteAccount({ accountId: id, expectedRevision: 1 });
    reject(false);
    server.get(id)!.account.tokenRevision = 2;
    server.get(id)!.token = 'mobile-refreshed';
    const refreshed = await manager.getAccounts();
    expect(refreshed.accounts[0]).toMatchObject({ localRevision: 2, pendingDeletion: false });
    expect((await store.read(scope, 'a'))[0].syncedToken).toBe('mobile-refreshed');
    expect(writes).toEqual(['POST', 'DELETE']);
  });
  it('clears an explicitly rejected deletion after a race and requires a fresh confirmation', async () => {
    const { manager, store, server, fetcher, writes } = await setup();
    const initial = await manager.register(input());
    const id = initial.accounts[0].account!.id;
    const original = fetcher.getMockImplementation()!;
    fetcher.mockImplementation(async (url, init) => {
      if (init?.method === 'DELETE') {
        server.get(id)!.account.tokenRevision = 2;
        server.get(id)!.token = 'concurrent-token';
      }
      return original(url, init);
    });
    const failed = await manager.deleteAccount({ accountId: id, expectedRevision: 1 });
    expect(failed.problem?.code).toBe('DELETE_CONFLICT');
    expect(failed.accounts[0].pendingDeletion).toBe(false);
    expect((await store.read(scope, 'a'))[0].syncedToken).toBe(input().token);
    expect((await manager.getAccounts()).accounts[0].localRevision).toBe(2);
    expect(writes).toEqual(['POST', 'DELETE']);
  });
  it('purges a confirmed tombstone even if another account credential fetch fails', async () => {
    const { manager, store, server, deleted, fetcher } = await setup();
    const initial = await manager.register(input());
    const second = await manager.register(input('second'));
    const removed = initial.accounts[0].account!;
    const otherId = second.accounts.find((r) => r.account!.id !== removed.id)!.account!.id;
    deleted.set(removed.id, {
      id: removed.id,
      registrationId: removed.registrationId,
      ownerId: 'a',
      deletedAt: '2026-10-19T01:00:00.000Z',
    });
    server.delete(removed.id);
    server.get(otherId)!.account.tokenRevision = 2;
    const original = fetcher.getMockImplementation()!;
    fetcher.mockImplementation((url, init) =>
      String(url).endsWith(`/${otherId}/credential`)
        ? Promise.resolve(json({}, 503))
        : original(url, init),
    );
    const result = await manager.getAccounts();
    expect(result.problem?.code).toBe('SERVICE_UNAVAILABLE');
    expect(result.accounts.map((r) => r.account!.id)).toEqual([otherId]);
    expect((await store.read(scope, 'a')).map((r) => r.account!.id)).toEqual([otherId]);
  });
  it('names the account whose token the server cannot read (2026-11-25)', async () => {
    const { manager, server, fetcher } = await setup();
    const initial = await manager.register(input());
    const account = initial.accounts[0].account!;
    server.get(account.id)!.account.tokenRevision = 2;
    const original = fetcher.getMockImplementation()!;
    fetcher.mockImplementation((url, init) =>
      String(url).endsWith(`/${account.id}/credential`)
        ? Promise.resolve(
            json(
              { error: { code: 'CREDENTIAL_UNAVAILABLE', message: '인증 정보를 확인해 주세요.' } },
              409,
            ),
          )
        : original(url, init),
    );
    const result = await manager.getAccounts();
    expect(result.problem).toEqual({
      code: 'CREDENTIAL_UNAVAILABLE',
      message: `서버에 저장된 '${account.label}' 계정의 토큰을 읽지 못했습니다. 관리자에게 문의해 주세요.`,
    });
  });
  it('retains the local encrypted copy on a bare delete 404 without an explicit tombstone', async () => {
    const { manager, store, server } = await setup();
    const initial = await manager.register(input());
    server.clear();
    const result = await manager.deleteAccount({
      accountId: initial.accounts[0].account!.id,
      expectedRevision: 1,
    });
    expect(result.problem?.code).toBe('NOT_FOUND');
    expect(result.accounts[0].pendingDeletion).toBe(true);
    expect((await store.read(scope, 'a'))[0].syncedToken).toBe(input().token);
  });
  it('rejects malformed deletion input and another employee account without transmitting DELETE', async () => {
    const { manager, client, writes } = await setup();
    const initial = await manager.register(input());
    const accountId = initial.accounts[0].account!.id;
    for (const body of [
      { accountId: '../account', expectedRevision: 1 },
      { accountId, expectedRevision: 0 },
      { accountId, expectedRevision: 1, ownerId: 'other' },
      { accountId, expectedRevision: 1, token: 'must-not-send' },
    ])
      expect((await manager.deleteAccount(body)).problem?.code).toBe('VALIDATION_FAILED');
    await client.signOut();
    await client.signIn('employee-b', 'password-123');
    expect((await manager.deleteAccount({ accountId, expectedRevision: 1 })).problem?.code).toBe(
      'NOT_FOUND',
    );
    expect(writes).toEqual(['POST']);
  });
  it('allows a fresh registration after confirmed deletion without resurrecting the old identity', async () => {
    const { manager, store } = await setup();
    const initial = await manager.register(input());
    const old = initial.accounts[0];
    await manager.deleteAccount({ accountId: old.account!.id, expectedRevision: 1 });
    const reconnected = await manager.register({ ...input(), token: 'new-long-lived-token' });
    expect(reconnected.status).toBe('ok');
    expect(reconnected.accounts).toHaveLength(1);
    expect(reconnected.accounts[0].registrationId).not.toBe(old.registrationId);
    expect(reconnected.accounts[0].account!.id).not.toBe(old.account!.id);
    expect((await store.read(scope, 'a'))[0].syncedToken).toBe('new-long-lived-token');
    expect(JSON.stringify(reconnected)).not.toContain('new-long-lived-token');
  });
  it('reports a pending DB migration distinctly and preserves the encrypted account', async () => {
    const { manager, store, fetcher } = await setup();
    await manager.register(input());
    const original = fetcher.getMockImplementation()!;
    fetcher.mockImplementation((url, init) =>
      String(url).endsWith('/threads/accounts')
        ? Promise.resolve(
            json({ error: { code: 'MIGRATION_REQUIRED', message: 'database-secret' } }, 503),
          )
        : original(url, init),
    );
    const result = await manager.getAccounts();
    expect(result.problem).toEqual({
      code: 'MIGRATION_REQUIRED',
      message: '계정 관리 DB 업데이트가 필요합니다. 관리자에게 문의해 주세요.',
    });
    expect((await store.read(scope, 'a'))[0].syncedToken).toBe(input().token);
    expect(JSON.stringify(result)).not.toMatch(/database-secret|private-token/);
  });
  it('purges another-PC deletion on authenticated access while the account modal is closed without fetching credentials', async () => {
    const { manager, store, client, server, deleted, fetcher, writes, reject } = await setup();
    const initial = await manager.register(input());
    const removed = initial.accounts[0].account!;
    reject(true);
    await manager.register(input('unsent'));
    reject(false);
    deleted.set(removed.id, {
      id: removed.id,
      registrationId: removed.registrationId,
      ownerId: 'a',
      deletedAt: '2026-10-19T01:00:00.000Z',
    });
    server.delete(removed.id);
    fetcher.mockClear();
    let cleanup = Promise.resolve();
    const access = new ServiceAccess(client, (state) => {
      if (state.status === 'authenticated' && !state.mustChangePassword)
        cleanup = manager.reconcileDeletedAccounts(state.user.id, 1);
    });
    expect(await access.allowed()).toBe(true);
    await cleanup;
    // The unsent registration was never kept on this PC; only the deleted account is purged.
    expect(await store.read(scope, 'a')).toEqual([]);
    expect(fetcher.mock.calls.some(([url]) => String(url).endsWith('/credential'))).toBe(false);
    expect(fetcher.mock.calls.every(([, init]) => init?.method === 'GET')).toBe(true);
    expect(writes).toEqual(['POST', 'POST']);
  });
  it('coalesces concurrent authenticated cleanup checks and preserves files on list failure for a later retry', async () => {
    const { manager, store, fetcher } = await setup();
    await manager.register(input());
    const original = fetcher.getMockImplementation()!;
    let finish!: () => void;
    let listCalls = 0;
    fetcher.mockImplementation(async (url, init) => {
      if (String(url).endsWith('/threads/accounts')) {
        listCalls += 1;
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
        return json({}, 503);
      }
      return original(url, init);
    });
    const first = manager.reconcileDeletedAccounts('a', 1);
    const same = manager.reconcileDeletedAccounts('a', 1);
    expect(same).toBe(first);
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    finish();
    await Promise.all([first, same]);
    expect(listCalls).toBe(1);
    expect((await store.read(scope, 'a'))[0].syncedToken).toBe(input().token);
    fetcher.mockImplementation(original);
    const retry = manager.reconcileDeletedAccounts('a', 1);
    expect(retry).not.toBe(first);
    await retry;
    expect((await store.read(scope, 'a'))[0].syncedToken).toBe(input().token);
  });
  it('does not apply a stale authenticated cleanup response after logout and switching owners', async () => {
    const { manager, store, client, server, deleted, fetcher } = await setup();
    const initial = await manager.register(input());
    const removed = initial.accounts[0].account!;
    deleted.set(removed.id, {
      id: removed.id,
      registrationId: removed.registrationId,
      ownerId: 'a',
      deletedAt: '2026-10-19T01:00:00.000Z',
    });
    server.delete(removed.id);
    const original = fetcher.getMockImplementation()!;
    let finish!: () => void;
    fetcher.mockImplementation(async (url, init) => {
      const response = await original(url, init);
      if (String(url).endsWith('/threads/accounts'))
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
      return response;
    });
    const stale = manager.reconcileDeletedAccounts('a', 1);
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    await client.signOut();
    await client.signIn('employee-b', 'password-123');
    finish();
    await stale;
    expect((await store.read(scope, 'a'))[0].syncedToken).toBe(input().token);
    expect(await store.read(scope, 'b')).toEqual([]);
    fetcher.mockImplementation(original);
    await manager.reconcileDeletedAccounts('a', 1);
    expect(await store.read(scope, 'b')).toEqual([]);
    await manager.reconcileDeletedAccounts('b', 2);
    expect((await store.read(scope, 'a'))[0].syncedToken).toBe(input().token);
  });
  it('does not send DELETE unless its intent is durably encrypted first', async () => {
    const { manager, store, client, writes, options } = await setup();
    const initial = await manager.register(input());
    const guarded = new ManagedThreadsManager(
      client,
      {
        read: store.read.bind(store),
        write: async (service, owner, records) => {
          if (records.some((r) => r.pendingDeletion))
            throw new ManagedThreadsStorageError('STORAGE_WRITE_FAILED');
          return store.write(service, owner, records);
        },
      },
      scope,
      options,
    );
    const result = await guarded.deleteAccount({
      accountId: initial.accounts[0].account!.id,
      expectedRevision: 1,
    });
    expect(result.problem?.code).toBe('STORAGE_WRITE_FAILED');
    expect(writes).toEqual(['POST']);
    expect((await store.read(scope, 'a'))[0].syncedToken).toBe(input().token);
  });
  it('retains the encrypted copy when cleanup failed after server deletion and then cleans on refresh', async () => {
    const { manager, store, client, writes, options } = await setup();
    const initial = await manager.register(input());
    const guarded = new ManagedThreadsManager(
      client,
      {
        read: store.read.bind(store),
        write: async (service, owner, records) => {
          if (records.length === 0) throw new ManagedThreadsStorageError('STORAGE_WRITE_FAILED');
          return store.write(service, owner, records);
        },
      },
      scope,
      options,
    );
    const result = await guarded.deleteAccount({
      accountId: initial.accounts[0].account!.id,
      expectedRevision: 1,
    });
    expect(result.problem?.code).toBe('LOCAL_DELETE_SYNC_PENDING');
    expect(result.accounts[0].pendingDeletion).toBe(true);
    expect((await store.read(scope, 'a'))[0].syncedToken).toBe(input().token);
    expect((await manager.getAccounts()).accounts).toEqual([]);
    expect(writes).toEqual(['POST', 'DELETE']);
  });
  it('rejects inconsistent tombstones and preserves the encrypted credential', async () => {
    const { manager, store, server, deleted } = await setup();
    const initial = await manager.register(input());
    const account = initial.accounts[0].account!;
    server.delete(account.id);
    deleted.set(account.id, {
      id: account.id,
      registrationId: 'different-registration',
      ownerId: 'a',
      deletedAt: '2026-10-19T01:00:00.000Z',
    });
    expect((await manager.getAccounts()).problem?.code).toBe('INVALID_RESPONSE');
    expect((await store.read(scope, 'a'))[0].syncedToken).toBe(input().token);
  });
  it('drops an in-flight deletion response crossing logout without touching the next owner data', async () => {
    const { manager, store, client, fetcher } = await setup();
    const initial = await manager.register(input());
    const original = fetcher.getMockImplementation()!;
    let complete!: () => void;
    fetcher.mockImplementation(async (url, init) => {
      const response = await original(url, init);
      if (init?.method === 'DELETE')
        await new Promise<void>((resolve) => {
          complete = resolve;
        });
      return response;
    });
    const deleting = manager.deleteAccount({
      accountId: initial.accounts[0].account!.id,
      expectedRevision: 1,
    });
    await vi.waitFor(() => expect(complete).toBeTypeOf('function'));
    await client.signOut();
    await client.signIn('employee-b', 'password-123');
    complete();
    const result = await deleting;
    expect(result.problem?.code).toBe('AUTH_CHANGED');
    expect(result.accounts).toEqual([]);
    expect((await store.read(scope, 'a'))[0].pendingDeletion).toEqual({
      expectedRevision: 1,
      expectedLifecycleVersion: 1,
      expectedOwnershipVersion: 1,
    });
    expect(await store.read(scope, 'b')).toEqual([]);
  });
  it('drops an in-flight create success crossing logout without writing either owner', async () => {
    const { manager, client, fetcher, store } = await setup();
    const original = fetcher.getMockImplementation()!;
    let complete!: () => void;
    fetcher.mockImplementation(async (url, init) => {
      const response = await original(url, init);
      if (String(url).endsWith('/threads/accounts') && init?.method === 'POST')
        await new Promise<void>((resolve) => {
          complete = resolve;
        });
      return response;
    });
    const posting = manager.register(input());
    await vi.waitFor(() => expect(complete).toBeTypeOf('function'));
    await client.signOut();
    await client.signIn('employee-b', 'password-123');
    complete();
    const result = await posting;
    expect(result.problem?.code).toBe('AUTH_CHANGED');
    expect(result.accounts).toEqual([]);
    expect(await store.read(scope, 'a')).toEqual([]);
    expect(await store.read(scope, 'b')).toEqual([]);
  });
});

describe('PC token check and refresh', () => {
  const last = <T>(values: T[]) => values[values.length - 1];
  it('lets only a development run change the 14-day refresh window', () => {
    expect(tokenRefreshWindowDays(true, '60')).toBe(14);
    expect(tokenRefreshWindowDays(false, undefined)).toBe(14);
    expect(tokenRefreshWindowDays(false, '60')).toBe(60);
    expect(tokenRefreshWindowDays(false, '1')).toBe(1);
    for (const bad of ['0', '61', '7.5', ' 7', 'abc', ''])
      expect(tokenRefreshWindowDays(false, bad)).toBe(14);
  });
  it('checks a new token before storing it, sends the result and logs it without the token', async () => {
    const f = await setup();
    const result = await f.manager.register(input());
    expect(result).toMatchObject({ status: 'ok', metaRequestRetryAfterSeconds: 600 });
    expect(result.refreshWindowDays).toBe(14);
    expect(f.meta.debugToken).toHaveBeenCalledExactlyOnceWith(input().token);
    expect(f.reservations).toEqual([{ id: 'reservation-1' }]);
    expect(f.outcomes).toEqual([]);
    expect([...f.server.values()][0].account).toMatchObject({
      validationStatus: 'reported_valid',
      threadsUserId: '1000',
      expiresAt: later(60),
    });
    expect(result.accounts[0]).toMatchObject({
      localState: 'synced',
      pendingReason: null,
      lastCheck: { operation: 'register', result: 'success', expiresAt: later(60) },
    });
    const log = await readFile(f.logPath, 'utf8');
    expect(log).not.toContain(input().token);
    expect(JSON.parse(log)).toMatchObject({
      at: new Date(NOW).toISOString(),
      ownerId: 'a',
      localId: result.accounts[0].localId,
      accountId: null,
      appName: '123',
      label: '계정 123',
      result: 'success',
    });
  });
  it('stores a failed registration as unverified, reports an invalid token and keeps the cause', async () => {
    const f = await setup();
    f.meta.debugToken.mockRejectedValueOnce(
      metaFailure('invalid_token', {
        httpStatus: 400,
        metaCode: 190,
        metaSubcode: 463,
        metaType: 'OAuthException',
        metaMessage: 'Session has expired',
        fbtraceId: 'trace-1',
      }),
    );
    const result = await f.manager.register(input());
    expect(result.problem?.code).toBe('TOKEN_CHECK_FAILED_SAVED');
    expect(result.problem?.message).toContain('"확인 필요"로 저장');
    expect(result.problem?.message).toContain(
      '(HTTP 400 · 코드 190 · 하위 코드 463 · OAuthException · fbtrace_id trace-1)',
    );
    expect(result.metaRequestRetryAfterSeconds).toBe(300);
    expect(f.outcomes).toEqual([{ id: 'reservation-1', outcome: 'invalid_token' }]);
    expect(last(f.bodies('POST'))).not.toHaveProperty('verification');
    expect(result.accounts[0]).toMatchObject({
      localState: 'synced',
      account: { validationStatus: 'pending_validation', threadsUserId: null, expiresAt: null },
      lastCheck: {
        operation: 'register',
        result: 'invalid_token',
        httpStatus: 400,
        metaCode: 190,
        metaSubcode: 463,
        metaType: 'OAuthException',
        metaMessage: 'Session has expired',
        fbtraceId: 'trace-1',
      },
    });
    expect(await readFile(f.logPath, 'utf8')).not.toContain(input().token);
  });
  it.each([
    ['not_sent', [{ id: 'reservation-1', outcome: 'not_sent' }], 0],
    ['timeout', [], 600],
    ['rejected', [], 600],
    ['network', [], 600],
    ['bad_response', [], 600],
  ] as const)(
    'reports only invalid-token and not-sent outcomes to the interval (%s)',
    async (outcome, reported, seconds) => {
      const f = await setup();
      f.meta.debugToken.mockRejectedValueOnce(metaFailure(outcome));
      const result = await f.manager.register(input());
      expect(result.problem?.code).toBe('TOKEN_CHECK_FAILED_SAVED');
      expect(f.outcomes).toEqual(reported);
      expect(result.metaRequestRetryAfterSeconds).toBe(seconds);
      expect(result.accounts[0].lastCheck?.result).toBe(outcome);
    },
  );
  it('refuses a second registration of the same Threads account and names the existing row', async () => {
    const f = await setup();
    await f.manager.register(input());
    f.sameUser('second-token', input().token);
    const result = await f.manager.register({
      label: '다른',
      appName: '다른 앱',
      token: 'second-token',
    });
    expect(result.problem?.code).toBe('DUPLICATE_ACCOUNT');
    expect(result.problem?.message).toContain('123 · 계정 123');
    expect(result.accounts).toHaveLength(1);
    expect(f.writes).toEqual(['POST']);
    expect(
      (await readFile(f.logPath, 'utf8'))
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l).result),
    ).toEqual(['success', 'duplicate']);
  });
  it('refuses a registered token or account name before reserving or calling Meta', async () => {
    const f = await setup();
    await f.manager.register(input());
    f.meta.debugToken.mockClear();
    const sameToken = await f.manager.register({ ...input('456'), token: input().token });
    expect(sameToken.problem?.code).toBe('DUPLICATE_ACCOUNT');
    expect(sameToken.problem?.message).toContain('이미 등록된 토큰입니다(123 · 계정 123)');
    const sameLabel = await f.manager.register({ ...input('456'), label: ' 계정 123 ' });
    expect(sameLabel.problem?.message).toContain('같은 Threads 계정 이름');
    expect(f.meta.debugToken).not.toHaveBeenCalled();
    expect(f.reservations).toHaveLength(1);
    expect(f.writes).toEqual(['POST']);
    expect(sameLabel.accounts).toHaveLength(1);
  });
  it('refuses a replacement with the same or another account token before calling Meta', async () => {
    const f = await setup();
    const id = (await f.manager.register(input())).accounts[0].account!.id;
    await f.manager.register(input('456'));
    f.meta.debugToken.mockClear();
    const same = await f.manager.replace({
      accountId: id,
      expectedRevision: 1,
      token: input().token,
    });
    expect(same.problem?.code).toBe('SAME_TOKEN');
    const other = await f.manager.replace({
      accountId: id,
      expectedRevision: 1,
      token: input('456').token,
    });
    expect(other.problem?.code).toBe('DUPLICATE_ACCOUNT');
    expect(other.problem?.message).toContain('456 · 계정 456');
    expect(f.meta.debugToken).not.toHaveBeenCalled();
    expect(f.writes).toEqual(['POST', 'POST']);
  });
  it('refuses during the server interval without reserving or calling Meta', async () => {
    const f = await setup();
    f.gate(245);
    const result = await f.manager.register(input());
    expect(result.problem?.code).toBe('META_REQUEST_COOLDOWN');
    expect(result.metaRequestRetryAfterSeconds).toBe(245);
    expect(f.reservations).toEqual([]);
    expect(f.meta.debugToken).not.toHaveBeenCalled();
    expect(f.writes).toEqual([]);
    expect(await f.store.read(scope, 'a')).toEqual([]);
  });
  it('reads the interval again when another PC of the employee reserved first', async () => {
    const f = await setup();
    const original = f.fetcher.getMockImplementation()!;
    f.fetcher.mockImplementation(async (url, init) => {
      if (String(url).endsWith('/meta-requests')) {
        f.gate(120);
        return json({ error: { code: 'META_REQUEST_COOLDOWN', message: 'wait' } }, 429);
      }
      return original(url, init);
    });
    const result = await f.manager.register(input());
    expect(result.problem?.code).toBe('META_REQUEST_COOLDOWN');
    expect(result.metaRequestRetryAfterSeconds).toBe(120);
    expect(f.meta.debugToken).not.toHaveBeenCalled();
  });
  it('replaces a token of the same Threads account and sends the check with its reason', async () => {
    const f = await setup();
    const id = (await f.manager.register(input())).accounts[0].account!.id;
    f.sameUser('new-token', input().token);
    const result = await f.manager.replace({
      accountId: id,
      expectedRevision: 1,
      token: 'new-token',
    });
    expect(result.status).toBe('ok');
    expect(last(f.reservations)).toEqual({ id: 'reservation-2', accountId: id });
    expect(last(f.bodies('PUT'))).toMatchObject({
      token: 'new-token',
      reason: 'replace',
      verification: { threadsUserId: '1000', expiresAt: later(60) },
    });
    expect(f.server.get(id)).toMatchObject({
      token: 'new-token',
      account: { tokenRevision: 2, validationStatus: 'reported_valid' },
    });
    expect(result.accounts[0].lastCheck).toMatchObject({ operation: 'replace', result: 'success' });
  });
  it('keeps the working token of a verified account when the new token fails the check', async () => {
    const f = await setup();
    const id = (await f.manager.register(input())).accounts[0].account!.id;
    f.meta.debugToken.mockRejectedValueOnce(
      metaFailure('rejected', { httpStatus: 400, metaCode: 100 }),
    );
    const result = await f.manager.replace({
      accountId: id,
      expectedRevision: 1,
      token: 'bad-token',
    });
    expect(result.problem?.code).toBe('TOKEN_CHECK_FAILED');
    expect(result.problem?.message).toContain('기존 토큰을 그대로');
    expect(result.problem?.message).toContain('HTTP 400 · 코드 100');
    expect(f.writes).toEqual(['POST']);
    expect(f.server.get(id)!.token).toBe(input().token);
    expect((await f.store.read(scope, 'a'))[0].pending).toBeNull();
    expect(result.accounts[0]).toMatchObject({
      localState: 'synced',
      lastCheck: { operation: 'replace', result: 'rejected' },
    });
  });
  it('stores a failed replacement as unverified when the account was not verified', async () => {
    const f = await setup();
    f.meta.debugToken.mockRejectedValueOnce(metaFailure('network', { networkCode: 'ECONNRESET' }));
    const id = (await f.manager.register(input())).accounts[0].account!.id;
    f.meta.debugToken.mockRejectedValueOnce(metaFailure('timeout'));
    const result = await f.manager.replace({
      accountId: id,
      expectedRevision: 1,
      token: 'new-token',
    });
    expect(result.problem?.code).toBe('TOKEN_CHECK_FAILED_SAVED');
    expect(last(f.bodies('PUT'))).toEqual({
      expectedRevision: 1,
      token: 'new-token',
      expectedOwnershipVersion: 1,
      expectedLifecycleVersion: 1,
      reason: 'replace',
    });
    expect(f.server.get(id)).toMatchObject({
      token: 'new-token',
      account: { tokenRevision: 2, validationStatus: 'pending_validation' },
    });
  });
  it('refuses a token of another Threads account for an existing row', async () => {
    const f = await setup();
    const id = (await f.manager.register(input())).accounts[0].account!.id;
    const result = await f.manager.replace({
      accountId: id,
      expectedRevision: 1,
      token: 'foreign',
    });
    expect(result.problem).toEqual({
      code: 'ACCOUNT_MISMATCH',
      message: '이 계정에 등록된 Threads 계정과 다른 계정의 토큰입니다.',
    });
    expect(f.writes).toEqual(['POST']);
    expect(result.accounts[0].lastCheck?.result).toBe('mismatch');
  });
  it('drops pending input that the server refuses for the Threads account itself', async () => {
    const f = await setup();
    f.identities.set(input().token, '9999');
    f.server.set('other', {
      account: { ...legacyRemote('x').account, id: 'other', ownerId: 'b', threadsUserId: '9999' },
      token: 'x',
    });
    const created = await f.manager.register(input());
    expect(created.problem).toEqual({
      code: 'ALREADY_REGISTERED',
      message: '이미 다른 곳에 등록된 Threads 계정입니다. 관리자에게 확인해 주세요.',
    });
    expect(created.accounts).toEqual([]);
    expect(await f.store.read(scope, 'a')).toEqual([]);
    f.server.delete('other');
    const id = (await f.manager.register(input())).accounts[0].account!.id;
    f.sameUser('new-token', input().token);
    f.failNext(409, 'ACCOUNT_IDENTITY_MISMATCH');
    const replaced = await f.manager.replace({
      accountId: id,
      expectedRevision: 1,
      token: 'new-token',
    });
    expect(replaced.problem?.code).toBe('ACCOUNT_IDENTITY_MISMATCH');
    expect(replaced.accounts[0]).toMatchObject({ localState: 'synced', pendingAction: null });
    expect((await f.store.read(scope, 'a'))[0].syncedToken).toBe(input().token);
    expect(JSON.stringify(replaced)).not.toContain('secret-in-error');
  });
  it('refuses a busy account before Meta and keeps the token when the server refuses a replacement as busy', async () => {
    const f = await setup();
    const id = (await f.manager.register(input())).accounts[0].account!.id;
    f.busy.add(id);
    expect((await f.manager.recheck({ accountId: id })).problem?.code).toBe('ACCOUNT_BUSY');
    expect(f.meta.debugToken).toHaveBeenCalledTimes(1);
    f.busy.delete(id);
    f.sameUser('new-token', input().token);
    f.failNext(409, 'ACCOUNT_BUSY');
    const busy = await f.manager.replace({
      accountId: id,
      expectedRevision: 1,
      token: 'new-token',
    });
    expect(busy.problem).toEqual({
      code: 'ACCOUNT_BUSY',
      message: '휴대폰에서 이 계정으로 등록 중인 글이 있습니다. 등록이 끝난 뒤 다시 시도해 주세요.',
    });
    expect(busy.accounts[0]).toMatchObject({ localState: 'synced', pendingAction: null });
    expect(f.server.get(id)!.token).toBe(input().token);
    expect((await f.store.read(scope, 'a'))[0].pending).toBeNull();
  });
  it('re-checks the stored token and sends it again as a checked revision', async () => {
    const f = await setup();
    f.meta.debugToken.mockRejectedValueOnce(metaFailure('not_sent', { networkCode: 'ENOTFOUND' }));
    const id = (await f.manager.register(input())).accounts[0].account!.id;
    const result = await f.manager.recheck({ accountId: id });
    expect(result.status).toBe('ok');
    expect(last(f.meta.debugToken.mock.calls)).toEqual([input().token]);
    expect(last(f.bodies('PUT'))).toMatchObject({
      expectedRevision: 1,
      token: input().token,
      reason: 'recheck',
      verification: { threadsUserId: '1000', expiresAt: later(60) },
    });
    expect(result.accounts[0]).toMatchObject({
      localState: 'synced',
      localRevision: 2,
      account: { validationStatus: 'reported_valid' },
      lastCheck: { operation: 'recheck', result: 'success' },
    });
  });
  it('leaves the server untouched when a re-check fails', async () => {
    const f = await setup();
    const id = (await f.manager.register(input())).accounts[0].account!.id;
    f.meta.debugToken.mockRejectedValueOnce(
      metaFailure('invalid_token', { detail: 'short_lived' }),
    );
    const result = await f.manager.recheck({ accountId: id });
    expect(result.problem?.code).toBe('TOKEN_CHECK_FAILED');
    expect(result.problem?.message).toContain('1시간짜리 단기 토큰');
    expect(f.writes).toEqual(['POST']);
    expect(result.accounts[0].lastCheck).toMatchObject({
      operation: 'recheck',
      result: 'invalid_token',
      detail: 'short_lived',
    });
    expect((await f.manager.recheck({ accountId: 'missing' })).problem?.code).toBe('NOT_FOUND');
    expect((await f.manager.recheck({ accountId: id, token: 'x' })).problem?.code).toBe(
      'VALIDATION_FAILED',
    );
  });
  async function nearExpiry() {
    const f = await setup();
    f.meta.debugToken.mockResolvedValueOnce({
      userId: '1000',
      expiresAt: later(10),
      issuedAt: null,
    });
    const id = (await f.manager.register(input())).accounts[0].account!.id;
    return { ...f, id, refreshed: `${input().token}-refreshed` };
  }
  it('refreshes a verified token near expiry, storing the new token before sending it', async () => {
    const f = await nearExpiry();
    const original = f.fetcher.getMockImplementation()!;
    let storedBeforePut: string | undefined;
    f.fetcher.mockImplementation(async (url, init) => {
      if (init?.method === 'PUT')
        storedBeforePut = (await f.store.read(scope, 'a'))[0].pending?.token;
      return original(url, init);
    });
    const result = await f.manager.refreshToken({ accountId: f.id });
    expect(result.status).toBe('ok');
    expect(f.meta.refreshToken).toHaveBeenCalledExactlyOnceWith(input().token);
    expect(storedBeforePut).toBe(f.refreshed);
    expect(last(f.bodies('PUT'))).toMatchObject({
      token: f.refreshed,
      reason: 'refresh',
      verification: { threadsUserId: '1000', expiresAt: later(60) },
    });
    expect((await f.store.read(scope, 'a'))[0].syncedToken).toBe(f.refreshed);
    expect(result.accounts[0]).toMatchObject({
      account: { tokenRevision: 2, expiresAt: later(60) },
      lastCheck: { operation: 'refresh', result: 'success', expiresAt: later(60) },
    });
    expect(await readFile(f.logPath, 'utf8')).not.toContain(f.refreshed);
  });
  it('refreshes only verified accounts inside the window', async () => {
    const f = await setup();
    const id = (await f.manager.register(input())).accounts[0].account!.id;
    const outside = await f.manager.refreshToken({ accountId: id });
    expect(outside.problem?.code).toBe('REFRESH_NOT_AVAILABLE');
    expect(outside.problem?.message).toContain('14일 이내');
    f.server.get(id)!.account.validationStatus = 'invalid';
    f.server.get(id)!.account.expiresAt = later(3);
    expect((await f.manager.refreshToken({ accountId: id })).problem?.code).toBe(
      'REFRESH_NOT_AVAILABLE',
    );
    f.server.get(id)!.account.validationStatus = 'reported_valid';
    f.server.get(id)!.account.expiresAt = later(-1);
    expect((await f.manager.refreshToken({ accountId: id })).problem?.code).toBe(
      'REFRESH_NOT_AVAILABLE',
    );
    expect(f.meta.refreshToken).not.toHaveBeenCalled();
    expect(f.reservations).toHaveLength(1);
  });
  it('keeps a refreshed token the server did not receive until it is resent', async () => {
    const f = await nearExpiry();
    f.reject(true);
    const failed = await f.manager.refreshToken({ accountId: f.id });
    expect(failed.problem?.code).toBe('SERVICE_UNAVAILABLE');
    expect(failed.accounts[0]).toMatchObject({ localState: 'pending', pendingReason: 'refresh' });
    expect((await f.store.read(scope, 'a'))[0].pending?.token).toBe(f.refreshed);
    // Nothing else may replace the only copy of the new token while it is unsent.
    const replaced = await f.manager.replace({
      accountId: f.id,
      expectedRevision: 1,
      token: 'other-token',
    });
    expect(replaced.problem?.code).toBe('REFRESH_PENDING_LOCKED');
    expect((await f.store.read(scope, 'a'))[0].pending?.token).toBe(f.refreshed);
    f.reject(false);
    const retried = await f.manager.retry({ localId: failed.accounts[0].localId });
    expect(retried.accounts[0]).toMatchObject({ localState: 'synced', pendingReason: null });
    expect(f.server.get(f.id)!.token).toBe(f.refreshed);
  });
  it('follows the server on resend when it moved on before a refreshed token was sent', async () => {
    const f = await nearExpiry();
    f.reject(true);
    const failed = await f.manager.refreshToken({ accountId: f.id });
    f.reject(false);
    f.server.get(f.id)!.token = 'phone-refreshed-token';
    f.server.get(f.id)!.account.tokenRevision = 2;
    const resent = await f.manager.retry({ localId: failed.accounts[0].localId });
    expect(resent.problem?.code).toBe('RESEND_SERVER_CHANGED');
    expect(resent.accounts[0]).toMatchObject({ localState: 'synced', pendingAction: null });
    expect((await f.store.read(scope, 'a'))[0]).toMatchObject({
      pending: null,
      syncedToken: 'phone-refreshed-token',
    });
  });
  it('still sends a refreshed token when this PC cannot store it, and warns when neither can', async () => {
    const f = await nearExpiry();
    let failFinalSave = false;
    const write = vi.fn(
      async (service: string, owner: string, records: Parameters<typeof f.store.write>[2]) => {
        if (
          records.some(
            (r) =>
              r.pending?.reason === 'refresh' || (failFinalSave && r.syncedToken === f.refreshed),
          )
        )
          throw new ManagedThreadsStorageError('STORAGE_WRITE_FAILED');
        await f.store.write(service, owner, records);
      },
    );
    const guarded = new ManagedThreadsManager(
      f.client,
      { read: f.store.read.bind(f.store), write },
      scope,
      f.options,
    );
    f.reject(true);
    const lost = await guarded.refreshToken({ accountId: f.id });
    expect(lost.problem?.code).toBe('TOKEN_REFRESH_UNSAVED');
    expect(lost.problem?.message).toContain('[갱신]을 다시 눌러');
    f.reject(false);
    // The server accepted it but this PC still cannot save: the next sync downloads the token.
    failFinalSave = true;
    const unsynced = await guarded.refreshToken({ accountId: f.id });
    expect(unsynced.problem?.code).toBe('LOCAL_SYNC_PENDING');
    expect(f.server.get(f.id)!.token).toBe(f.refreshed);
    expect((await f.manager.getAccounts()).accounts[0].localRevision).toBe(2);
    expect((await f.store.read(scope, 'a'))[0].syncedToken).toBe(f.refreshed);
    failFinalSave = false;
    f.server.get(f.id)!.account.expiresAt = later(5);
    const sent = await guarded.refreshToken({ accountId: f.id });
    expect(sent.status).toBe('ok');
    expect(f.server.get(f.id)!.token).toBe(`${f.refreshed}-refreshed`);
    expect((await f.store.read(scope, 'a'))[0].syncedToken).toBe(`${f.refreshed}-refreshed`);
  });
  it('treats an unanswered refresh as uncertain and keeps the server token', async () => {
    const f = await nearExpiry();
    f.meta.refreshToken.mockRejectedValueOnce(metaFailure('timeout'));
    const result = await f.manager.refreshToken({ accountId: f.id });
    expect(result.problem?.code).toBe('TOKEN_REFRESH_FAILED');
    expect(result.problem?.message).toContain('요청이 처리됐는지 알 수 없습니다');
    expect(result.problem?.message).toContain('[갱신]을 다시 눌러');
    expect(f.writes).toEqual(['POST']);
    expect(f.outcomes).toEqual([]);
    expect(result.accounts[0].lastCheck).toMatchObject({ operation: 'refresh', result: 'timeout' });
  });
  it('shows a lost registration as the server stored it on the next sync', async () => {
    const f = await setup();
    f.lose(true);
    await f.manager.register(input());
    f.lose(false);
    const row = [...f.server.values()][0];
    row.account.validationStatus = 'pending_validation';
    row.account.expiresAt = null;
    const synced = await f.manager.getAccounts();
    expect(synced.accounts[0]).toMatchObject({
      localState: 'synced',
      account: { validationStatus: 'pending_validation' },
    });
    expect(f.writes).toEqual(['POST']);
  });
});
