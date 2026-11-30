import { expect, it, vi } from 'vitest';
import { IPC } from '../shared/contracts';
import { handleManagedThreadsRequest } from './managed-threads-ipc';

it('rejects arbitrary account operations and extra arguments before any manager work', () => {
  const manager = {
    getAccounts: vi.fn(),
    deleteAccount: vi.fn(),
    register: vi.fn(),
    replace: vi.fn(),
    update: vi.fn(),
    recheck: vi.fn(),
    refreshToken: vi.fn(),
    retry: vi.fn(),
    unfix: vi.fn(),
  };
  for (const [channel, args] of [
    ['tmm:managed-threads:read-token', ['account']],
    ['tmm:managed-threads:fetch', ['https://graph.threads.net/me']],
    [IPC.managedThreadsAccounts, [{ ownerId: 'other-user' }]],
    [IPC.registerManagedThreadsAccount, []],
    [IPC.deleteManagedThreadsAccount, []],
    [IPC.deleteManagedThreadsAccount, [{}, { ownerId: 'other-user' }]],
    [IPC.replaceManagedThreadsToken, [{}, { ownerId: 'other-user' }]],
    [IPC.updateManagedThreadsAccount, []],
    [IPC.updateManagedThreadsAccount, [{}, { ownerId: 'other-user' }]],
    [IPC.recheckManagedThreadsAccount, []],
    [IPC.recheckManagedThreadsAccount, [{}, { ownerId: 'other-user' }]],
    [IPC.refreshManagedThreadsToken, []],
    [IPC.refreshManagedThreadsToken, [{}, { ownerId: 'other-user' }]],
    [IPC.retryManagedThreadsAccount, []],
    [IPC.unfixManagedThreadsAccount, []],
    [IPC.unfixManagedThreadsAccount, [{}, { ownerId: 'other-user' }]],
    ['tmm:managed-threads:status', [{ status: 'suspended' }]],
    ['tmm:managed-threads:transfer-request', [{}]],
    ['tmm:managed-threads:transfer-respond', [{ action: 'accept' }]],
    ['tmm:managed-threads:operation-retry', [{ operationId: 'old' }]],
  ] as const) {
    expect(() => handleManagedThreadsRequest(channel, [...args], manager)).toThrow();
  }
  for (const action of Object.values(manager)) expect(action).not.toHaveBeenCalled();
});

it('dispatches an explicit account deletion through only the fixed delete channel', async () => {
  const result = {
    status: 'ok' as const,
    accounts: [],
    problem: null,
    metaRequestRetryAfterSeconds: 0,
    refreshWindowDays: 14,
  };
  const manager = {
    getAccounts: vi.fn(),
    register: vi.fn(),
    replace: vi.fn(),
    update: vi.fn(),
    recheck: vi.fn(),
    refreshToken: vi.fn(),
    retry: vi.fn(),
    deleteAccount: vi.fn().mockResolvedValue(result),
    unfix: vi.fn(),
  };
  const input = { accountId: 'account-1', expectedRevision: 2 };
  expect(
    await handleManagedThreadsRequest(IPC.deleteManagedThreadsAccount, [input], manager),
  ).toEqual(result);
  expect(manager.deleteAccount).toHaveBeenCalledExactlyOnceWith(input);
});

it('dispatches token re-check and refresh only through their fixed channels', async () => {
  const result = {
    status: 'ok' as const,
    accounts: [],
    problem: null,
    metaRequestRetryAfterSeconds: 600,
    refreshWindowDays: 14,
  };
  const manager = {
    getAccounts: vi.fn(),
    deleteAccount: vi.fn(),
    register: vi.fn(),
    replace: vi.fn(),
    update: vi.fn(),
    recheck: vi.fn().mockResolvedValue(result),
    refreshToken: vi.fn().mockResolvedValue(result),
    retry: vi.fn(),
    unfix: vi.fn(),
  };
  const input = { accountId: 'account-1' };
  expect(
    await handleManagedThreadsRequest(IPC.recheckManagedThreadsAccount, [input], manager),
  ).toEqual(result);
  expect(
    await handleManagedThreadsRequest(IPC.refreshManagedThreadsToken, [input], manager),
  ).toEqual(result);
  expect(manager.recheck).toHaveBeenCalledExactlyOnceWith(input);
  expect(manager.refreshToken).toHaveBeenCalledExactlyOnceWith(input);
  expect(manager.replace).not.toHaveBeenCalled();
});

it('dispatches a phone fixing release only through the fixed unfix channel', async () => {
  const result = {
    status: 'ok' as const,
    accounts: [],
    problem: null,
    metaRequestRetryAfterSeconds: 0,
    refreshWindowDays: 14,
  };
  const manager = {
    getAccounts: vi.fn(),
    deleteAccount: vi.fn(),
    register: vi.fn(),
    replace: vi.fn(),
    update: vi.fn(),
    recheck: vi.fn(),
    refreshToken: vi.fn(),
    retry: vi.fn(),
    unfix: vi.fn().mockResolvedValue(result),
  };
  const input = { accountId: 'account-1', fixedAt: '2026-11-30T03:00:00.000Z' };
  expect(
    await handleManagedThreadsRequest(IPC.unfixManagedThreadsAccount, [input], manager),
  ).toEqual(result);
  expect(manager.unfix).toHaveBeenCalledExactlyOnceWith(input);
  expect(manager.deleteAccount).not.toHaveBeenCalled();
});
