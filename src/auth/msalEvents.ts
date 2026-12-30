import type { EventMessage, EventType, IPublicClientApplication } from '@azure/msal-browser';
import type { AccountInfo } from '@azure/msal-common';
import { getAppConfig } from '@/lib/env';
import { accountKey, confirmMsalLoginEvent, beginMsalLogout, noteMsalAccountChanged, noteMsalAccountRemoved, noteMsalLoginStart, isMsalOwner } from './msalIdentity';

export type MsalEventMap = Pick<typeof import('@azure/msal-browser')['EventType'],
  'LOGOUT_SUCCESS' | 'ACCOUNT_REMOVED' | 'ACQUIRE_TOKEN_FAILURE' | 'LOGIN_SUCCESS' | 'ACQUIRE_TOKEN_SUCCESS'>
  & { LOGOUT_START?: EventType; ACTIVE_ACCOUNT_CHANGED?: EventType; LOGIN_START?: EventType };
const wired = new WeakSet<IPublicClientApplication>();

export function wireMsalRoleInvalidation(instance: IPublicClientApplication, eventTypes: MsalEventMap) {
  if (typeof instance?.addEventCallback !== 'function' || wired.has(instance)) return;
  wired.add(instance);
  const { isDev } = getAppConfig();
  instance.addEventCallback((event: EventMessage | null) => {
    if (!event || !isMsalOwner(instance)) return;
    if (event.eventType === (eventTypes.LOGOUT_START ?? 'msal:logoutStart')) {
      const fromPayload = (event.payload as { account?: AccountInfo } | null)?.account;
      const active = accountKey(instance.getActiveAccount());
      const target = accountKey(fromPayload);
      if (!target || !active || target === active) beginMsalLogout(instance);
    } else if (event.eventType === eventTypes.ACCOUNT_REMOVED) {
      noteMsalAccountRemoved(instance, event.payload);
    } else if (event.eventType === (eventTypes.ACTIVE_ACCOUNT_CHANGED ?? 'msal:activeAccountChanged')) {
      noteMsalAccountChanged(instance);
    } else if (event.eventType === (eventTypes.LOGIN_START ?? 'msal:loginStart')) {
      noteMsalLoginStart(instance, (event.payload as { correlationId?: unknown } | null)?.correlationId);
    } else if (event.eventType === eventTypes.LOGIN_SUCCESS) {
      const account = (event.payload as { account?: AccountInfo } | null)?.account;
      const selected = confirmMsalLoginEvent(instance, account, (event.payload as { correlationId?: unknown } | null)?.correlationId);
      if (isDev) {
        if (selected) console.info('[msal] explicit login account activated');
        else console.warn('[msal] login event without a verified cached account');
      }
    }
    // Silent success is never a principal selection. Uncorrelated failure and
    // late logout-success events cannot clear a newer identity's role/token.
    // The originating, identity-checked acquisition handles its own errors.
  });
  const storageEvents = instance as IPublicClientApplication & { enableAccountStorageEvents?: () => void };
  storageEvents.enableAccountStorageEvents?.();
}
