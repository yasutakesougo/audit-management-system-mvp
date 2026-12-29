import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearEnvCache } from '@/lib/env';
import {
  getCurrentUserRepositoryKind,
  getUserRepository,
  resetUserRepository,
  shouldUseUserDemoRepository,
} from '@/features/users/repositoryFactory';

type EnvCarrier = Window & { __ENV__?: Record<string, string | undefined> };

const setRuntimeEnv = (env: Record<string, string | undefined> | undefined): void => {
  if (env === undefined) {
    delete (window as EnvCarrier).__ENV__;
    return;
  }
  (window as EnvCarrier).__ENV__ = { ...env };
};

const useBuildEnv = (env: Record<string, string>): void => {
  for (const [key, value] of Object.entries(env)) {
    vi.stubEnv(key, value);
  }
};

describe('shouldUseUserDemoRepository precedence', () => {
  afterEach(() => {
    setRuntimeEnv(undefined);
    resetUserRepository();
    clearEnvCache();
    vi.unstubAllEnvs();
  });

  it('build VITE_FORCE_DEMO=1 and runtime 0 selects SharePoint, not demo', () => {
    useBuildEnv({ VITE_FORCE_DEMO: '1', VITE_FORCE_SHAREPOINT: '0' });
    setRuntimeEnv({ VITE_FORCE_DEMO: '0' });
    clearEnvCache();
    resetUserRepository();

    expect(shouldUseUserDemoRepository()).toBe(false);
    expect(getCurrentUserRepositoryKind()).toBe('real');
  });

  it('build VITE_FORCE_DEMO=1 and runtime unset stays on the build-time demo flag', () => {
    useBuildEnv({ VITE_FORCE_DEMO: '1', VITE_FORCE_SHAREPOINT: '0' });
    setRuntimeEnv({ VITE_E2E: '1' });
    clearEnvCache();
    resetUserRepository();

    expect(shouldUseUserDemoRepository()).toBe(true);
    expect(getCurrentUserRepositoryKind()).toBe('demo');
  });

  it('runtime VITE_FORCE_DEMO=1 selects demo even when the build value is 0', () => {
    useBuildEnv({ VITE_FORCE_DEMO: '0', VITE_FORCE_SHAREPOINT: '0' });
    setRuntimeEnv({ VITE_FORCE_DEMO: '1' });
    clearEnvCache();
    resetUserRepository();

    expect(shouldUseUserDemoRepository()).toBe(true);
    expect(getCurrentUserRepositoryKind()).toBe('demo');
  });

  it('effective VITE_FORCE_SHAREPOINT=1 selects SharePoint even when demo flags are on', () => {
    useBuildEnv({
      VITE_FORCE_SHAREPOINT: '1',
      VITE_FORCE_DEMO: '1',
      VITE_DEMO_MODE: '1',
      VITE_SKIP_LOGIN: '1',
    });
    setRuntimeEnv({
      VITE_FORCE_SHAREPOINT: '1',
      VITE_FORCE_DEMO: '1',
      VITE_DEMO_MODE: '1',
      VITE_SKIP_LOGIN: '1',
    });
    clearEnvCache();
    resetUserRepository();

    expect(shouldUseUserDemoRepository()).toBe(false);
    expect(getCurrentUserRepositoryKind()).toBe('real');
  });
});

describe('explicit seeded Users fixture repository', () => {
  const scope = window as Window & { __E2E_USERS_REPOSITORY_SEED__?: unknown };
  const rows = [
    { Id: 701, UserID: 'UX-001', FullName: 'fixture active', IsActive: true },
    { Id: 714, UserID: 'UX-014', FullName: 'fixture active 2', IsActive: true },
    { Id: 720, UserID: 'UX-020', FullName: 'fixture inactive', IsActive: false },
  ];
  afterEach(() => {
    delete scope.__E2E_USERS_REPOSITORY_SEED__;
    setRuntimeEnv(undefined);
    resetUserRepository();
    clearEnvCache();
    vi.unstubAllEnvs();
  });
  const enable = (overrides: Record<string, string> = {}) => {
    setRuntimeEnv({ VITE_FORCE_DEMO: '1', VITE_FORCE_SHAREPOINT: '0',
      VITE_APP_ENV: 'e2e', VITE_E2E: '1', VITE_SKIP_SHAREPOINT: '1', ...overrides });
    clearEnvCache();
    resetUserRepository();
  };
  it('reads the exact opted-in fixture from the demo repository before any async read', async () => {
    enable();
    scope.__E2E_USERS_REPOSITORY_SEED__ = rows;
    const repo = getUserRepository();
    expect((await repo.getAll()).map(user => user.UserID)).toEqual(['UX-001', 'UX-014', 'UX-020']);
    expect((await repo.getById(701))?.UserID).toBe('UX-001');
    resetUserRepository();
    expect(getUserRepository()).toBe(repo);
  });
  it.each<Record<string, string>>([{ VITE_E2E: '0' }, { VITE_SKIP_SHAREPOINT: '0' }, { VITE_APP_ENV: 'production' }])(
    'ignores the fixture when the E2E no-SharePoint guard is absent: %o', async (flags) => {
      enable(flags);
      scope.__E2E_USERS_REPOSITORY_SEED__ = rows;
      expect((await getUserRepository().getAll()).map(user => user.UserID)).not.toContain('UX-001');
    },
  );
  it('does not change the ordinary demo repository without explicit fixture opt-in', async () => {
    enable();
    expect((await getUserRepository().getAll()).map(user => user.UserID)).toContain('U-001');
  });
});
