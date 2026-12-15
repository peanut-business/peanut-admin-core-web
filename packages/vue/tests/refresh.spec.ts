import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createBrowserRefreshCoordinator,
  disposeTenantState,
} from '../src/index.js';

class FakeBroadcastChannel {
  static instances: FakeBroadcastChannel[] = [];
  closed = false;
  listeners = new Set<(event: MessageEvent<unknown>) => void>();

  constructor(public readonly name: string) {
    FakeBroadcastChannel.instances.push(this);
  }

  addEventListener(_type: string, listener: (event: MessageEvent<unknown>) => void): void {
    this.listeners.add(listener);
  }

  removeEventListener(_type: string, listener: (event: MessageEvent<unknown>) => void): void {
    this.listeners.delete(listener);
  }

  postMessage(data: unknown): void {
    for (const peer of FakeBroadcastChannel.instances) {
      if (peer === this || peer.closed || peer.name !== this.name) continue;
      for (const listener of peer.listeners) {
        listener({ data } as MessageEvent<unknown>);
      }
    }
  }

  close(): void {
    this.closed = true;
  }
}

describe('createBrowserRefreshCoordinator', () => {
  const originalBroadcastChannel = globalThis.BroadcastChannel;
  const originalLocks = (globalThis.navigator as { locks?: unknown } | undefined)?.locks;

  afterEach(() => {
    FakeBroadcastChannel.instances = [];
    Object.defineProperty(globalThis, 'BroadcastChannel', {
      value: originalBroadcastChannel,
      configurable: true,
      writable: true,
    });
    if (globalThis.navigator !== undefined) {
      Object.defineProperty(globalThis.navigator, 'locks', {
        value: originalLocks,
        configurable: true,
        writable: true,
      });
    }
  });

  beforeEach(() => {
    Object.defineProperty(globalThis, 'BroadcastChannel', {
      value: FakeBroadcastChannel,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis.navigator, 'locks', {
      value: {
        request: async <T>(_name: string, cb: () => Promise<T>) => cb(),
      },
      configurable: true,
      writable: true,
    });
  });

  it('does not refresh a cleared scope after waiting for a broadcast', async () => {
    const coordinator = createBrowserRefreshCoordinator();
    let calls = 0;
    const pending = coordinator.coordinate({
      scope: 'tenant-1',
      failedToken: 'old',
      getAccessToken: () => 'old',
      refresh: async () => {
        calls += 1;
        return 'stale';
      },
    });
    coordinator.clearScope?.('tenant-1');
    expect(await pending).toBeNull();
    expect(calls).toBe(0);
  });

  it('closes BroadcastChannel and removes listeners on dispose and tenant state disposal', async () => {
    const coordinator = createBrowserRefreshCoordinator({
      tenantDisposerKey: 'test-refresh-coordinator',
    });

    const token = await coordinator.coordinate({
      scope: 'tenant-1',
      failedToken: 'old',
      getAccessToken: () => 'old',
      refresh: async () => 'fresh-token',
    });

    expect(token).toBe('fresh-token');
    expect(FakeBroadcastChannel.instances).toHaveLength(1);
    const channel = FakeBroadcastChannel.instances[0];
    expect(channel.closed).toBe(false);
    expect(channel.listeners.size).toBe(1);

    await disposeTenantState();
    expect(channel.closed).toBe(true);
    expect(channel.listeners.size).toBe(0);

    coordinator.dispose?.();
  });

  it('ignores stale unrefreshed tokens from lagging tabs and runs refresh', async () => {
    const tabA = createBrowserRefreshCoordinator();
    const tabB = createBrowserRefreshCoordinator();

    // Tab B initializes its channel with an older expired token_0 (never refreshed).
    let tabBToken = 'token_0';
    let tabBRefreshCalls = 0;
    const initB = await tabB.coordinate({
      scope: 'tenant-1',
      failedToken: 'init_old',
      getAccessToken: () => tabBToken,
      refresh: async () => {
        tabBRefreshCalls += 1;
        return 'token_0';
      },
    });
    expect(initB).toBe('token_0');
    expect(tabBRefreshCalls).toBe(0);

    // Tab A already has a newer token_1 that just expired; Tab B still holds token_0.
    let tabARefreshCalls = 0;
    const fresh = await tabA.coordinate({
      scope: 'tenant-1',
      failedToken: 'token_1',
      getAccessToken: () => 'token_1',
      refresh: async () => {
        tabARefreshCalls += 1;
        return 'token_2';
      },
    });

    expect(fresh).toBe('token_2');
    expect(tabARefreshCalls).toBe(1);

    // After Tab A broadcasts token_2 (version 1), Tab B reuses token_2 without refreshing.
    tabBToken = 'token_1';
    const reused = await tabB.coordinate({
      scope: 'tenant-1',
      failedToken: 'token_1',
      getAccessToken: () => tabBToken,
      refresh: async () => {
        tabBRefreshCalls += 1;
        return 'token_3';
      },
    });
    expect(reused).toBe('token_2');
    expect(tabBRefreshCalls).toBe(0);

    tabA.dispose?.();
    tabB.dispose?.();
  });
});
