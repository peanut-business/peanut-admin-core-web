import { createMemoryRefreshCoordinator } from '@peanut-admin/client';
import type { RefreshAttempt, RefreshCoordinator } from '@peanut-admin/client';
import { registerTenantDisposer } from '../lifecycle/tenant.js';
export { createMemoryRefreshCoordinator };
export type { RefreshAttempt, RefreshCoordinator };

interface RefreshMessage {
  type: 'token' | 'token-request';
  token?: string;
  version?: number;
  failedToken?: string;
  minVersion?: number;
}

interface BrowserScopeState {
  channel: BroadcastChannel;
  listener: (event: MessageEvent<unknown>) => void;
  latestToken: string | null;
  latestVersion: number;
  rejectedTokens: Set<string>;
}

const MAX_REJECTED_TOKENS = 32;

const rememberRejectedToken = (
  state: BrowserScopeState,
  token: string | null | undefined
): void => {
  if (token === undefined || token === null || token === '') return;
  if (state.rejectedTokens.size >= MAX_REJECTED_TOKENS && !state.rejectedTokens.has(token)) {
    const oldest = state.rejectedTokens.values().next().value;
    if (oldest !== undefined) state.rejectedTokens.delete(oldest);
  }
  state.rejectedTokens.add(token);
  if (state.latestToken === token) {
    state.latestToken = null;
  }
};

export interface BrowserRefreshCoordinatorOptions {
  /** Optional key used to auto-register cleanup with `registerTenantDisposer`. */
  tenantDisposerKey?: string;
}

const isNonNegativeInt = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0;

const isRefreshMessage = (value: unknown): value is RefreshMessage => {
  if (typeof value !== 'object' || value === null || !('type' in value))
    return false;
  const record = value as Record<string, unknown>;
  if (record.type === 'token-request') {
    return (
      (record.failedToken === undefined || typeof record.failedToken === 'string') &&
      (record.minVersion === undefined || isNonNegativeInt(record.minVersion))
    );
  }
  return (
    record.type === 'token' &&
    typeof record.token === 'string' &&
    isNonNegativeInt(record.version) &&
    record.version >= 1
  );
};

const waitForBroadcast = (): Promise<void> =>
  new Promise((resolve) => globalThis.setTimeout(resolve, 25));

export const createBrowserRefreshCoordinator = (
  options: BrowserRefreshCoordinatorOptions = {}
): RefreshCoordinator => {
  const fallback = createMemoryRefreshCoordinator();
  const states = new Map<string, BrowserScopeState>();
  const canCoordinateTabs =
    typeof globalThis.BroadcastChannel === 'function' &&
    typeof globalThis.navigator?.locks?.request === 'function';

  const closeState = (state: BrowserScopeState): void => {
    state.channel.removeEventListener('message', state.listener);
    state.channel.close();
    state.latestToken = null;
    state.latestVersion = 0;
    state.rejectedTokens.clear();
  };

  const stateFor = (scope: string): BrowserScopeState => {
    const existing = states.get(scope);
    if (existing !== undefined) return existing;

    const channel = new BroadcastChannel(`peanut-admin:refresh:${scope}`);
    const state: BrowserScopeState = {
      channel,
      listener: () => {},
      latestToken: null,
      latestVersion: 0,
      rejectedTokens: new Set(),
    };
    const listener = (event: MessageEvent<unknown>): void => {
      if (!isRefreshMessage(event.data)) return;
      if (event.data.type === 'token') {
        const token = event.data.token ?? '';
        const version = event.data.version ?? 0;
        if (
          token === '' ||
          version <= state.latestVersion ||
          state.rejectedTokens.has(token)
        ) {
          return;
        }
        state.latestToken = token;
        state.latestVersion = version;
        return;
      }
      rememberRejectedToken(state, event.data.failedToken);
      const minVersion = event.data.minVersion ?? 0;
      if (
        state.latestToken !== null &&
        state.latestToken !== '' &&
        state.latestVersion > minVersion &&
        !state.rejectedTokens.has(state.latestToken)
      ) {
        state.channel.postMessage({
          type: 'token',
          token: state.latestToken,
          version: state.latestVersion,
        } satisfies RefreshMessage);
      }
    };
    state.listener = listener;
    channel.addEventListener('message', listener);
    states.set(scope, state);

    return state;
  };

  let unregisterTenantDisposer: (() => void) | null = null;

  const dispose = (): void => {
    for (const state of states.values()) {
      closeState(state);
    }
    states.clear();
    fallback.dispose?.();
    if (unregisterTenantDisposer !== null) {
      unregisterTenantDisposer();
      unregisterTenantDisposer = null;
    }
  };

  if (options.tenantDisposerKey !== undefined && options.tenantDisposerKey !== '') {
    unregisterTenantDisposer = registerTenantDisposer(options.tenantDisposerKey, () => {
      for (const state of states.values()) {
        closeState(state);
      }
      states.clear();
      fallback.dispose?.();
    });
  }

  return {
    async coordinate(attempt) {
      if (!canCoordinateTabs) return fallback.coordinate(attempt);
      const state = stateFor(attempt.scope);

      return await navigator.locks.request(
        `peanut-admin:refresh:${attempt.scope}`,
        async () => {
          if (states.get(attempt.scope) !== state) return null;
          rememberRejectedToken(state, attempt.failedToken);

          const isReusable = (candidate: string | null): candidate is string =>
            candidate !== null &&
            candidate !== '' &&
            candidate !== attempt.failedToken &&
            !state.rejectedTokens.has(candidate);

          const current = attempt.getAccessToken();
          if (isReusable(current)) return current;
          if (isReusable(state.latestToken)) return state.latestToken;

          state.channel.postMessage({
            type: 'token-request',
            failedToken: attempt.failedToken ?? undefined,
            minVersion: state.latestVersion,
          } satisfies RefreshMessage);
          await waitForBroadcast();
          if (states.get(attempt.scope) !== state) return null;
          const afterRequest = attempt.getAccessToken();
          if (isReusable(afterRequest)) return afterRequest;
          if (isReusable(state.latestToken)) return state.latestToken;

          const token = await attempt.refresh();
          if (states.get(attempt.scope) !== state) return null;
          if (token !== null && token !== '') {
            state.latestVersion += 1;
            state.latestToken = token;
            state.rejectedTokens.delete(token);
            state.channel.postMessage({
              type: 'token',
              token,
              version: state.latestVersion,
            } satisfies RefreshMessage);
          }

          return token;
        }
      );
    },
    clearScope(scope) {
      const state = states.get(scope);
      if (state !== undefined) {
        closeState(state);
        states.delete(scope);
      }
      fallback.clearScope?.(scope);
    },
    dispose,
  };
};
