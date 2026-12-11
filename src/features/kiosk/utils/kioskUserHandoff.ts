import type { IUserMaster } from '@/features/users/types';

export interface KioskUserHandoff {
  runtimeSessionId: string;
  routeUserId: string;
  user: IUserMaster;
}

export interface KioskProcedureDetailRouteState {
  kioskUserHandoff?: KioskUserHandoff;
}

const createRuntimeSessionId = (): string => {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `kiosk-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
};

// Scoped to the current JS page runtime so history.state persisted across hard reloads is ignored.
const KIOSK_RUNTIME_SESSION_ID = createRuntimeSessionId();

export function getKioskRuntimeSessionId(): string {
  return KIOSK_RUNTIME_SESSION_ID;
}

export function hasRequiredKioskDetailUserFields(
  user: IUserMaster | null | undefined,
): user is IUserMaster {
  if (!user) return false;
  return (
    typeof user.Id === 'number'
    && Number.isSafeInteger(user.Id)
    && user.Id > 0
    && typeof user.UserID === 'string'
    && user.UserID.trim().length > 0
    && typeof user.FullName === 'string'
    && user.FullName.trim().length > 0
  );
}

export function matchesKioskRouteUserId(
  user: Pick<IUserMaster, 'Id' | 'UserID'>,
  routeUserId: string | undefined,
): boolean {
  const lookup = String(routeUserId ?? '').trim();
  if (lookup.length === 0) return false;
  return String(user.Id) === lookup || user.UserID === lookup;
}

export function buildKioskUserHandoff(
  user: IUserMaster | null | undefined,
  routeUserId: string | undefined,
  isFresh: boolean,
): KioskUserHandoff | undefined {
  if (!isFresh) return undefined;
  const lookup = String(routeUserId ?? '').trim();
  if (lookup.length === 0) return undefined;
  if (!hasRequiredKioskDetailUserFields(user)) return undefined;
  if (!matchesKioskRouteUserId(user, lookup)) return undefined;

  return {
    runtimeSessionId: KIOSK_RUNTIME_SESSION_ID,
    routeUserId: lookup,
    user,
  };
}

export function resolveKioskUserHandoff(
  locationState: unknown,
  routeUserId: string | undefined,
): IUserMaster | null {
  if (typeof locationState !== 'object' || locationState === null) {
    return null;
  }

  const candidate = (locationState as KioskProcedureDetailRouteState).kioskUserHandoff;
  if (typeof candidate !== 'object' || candidate === null) {
    return null;
  }

  if (candidate.runtimeSessionId !== KIOSK_RUNTIME_SESSION_ID) {
    return null;
  }

  const lookup = String(routeUserId ?? '').trim();
  if (lookup.length === 0 || candidate.routeUserId !== lookup) {
    return null;
  }

  if (!hasRequiredKioskDetailUserFields(candidate.user)) {
    return null;
  }

  if (!matchesKioskRouteUserId(candidate.user, lookup)) {
    return null;
  }

  return candidate.user;
}
