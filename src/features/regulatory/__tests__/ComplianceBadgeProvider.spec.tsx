import React from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const loaderMountSpy = vi.fn();

vi.mock('@/features/users/useUsers', () => ({
  useUsers: () => {
    loaderMountSpy();
    return { data: [], status: 'success', error: null };
  },
}));

vi.mock('@/features/staff/store', () => ({
  useStaff: () => ({ staff: [], isLoading: false, error: null }),
}));

vi.mock('@/features/planning-sheet/hooks/usePlanningSheetRepositories', () => ({
  usePlanningSheetRepositories: () => null,
}));

vi.mock('@/features/regulatory/hooks/useProcedureRecordRepository', () => ({
  useProcedureRecordRepository: () => null,
}));

vi.mock('@/features/monitoring/data/useMonitoringMeetingRepository', () => ({
  useMonitoringMeetingRepository: () => null,
}));

vi.mock('../hooks/useRegulatoryFindingsRealData', () => ({
  useRegulatoryFindingsRealData: () => ({ findings: [{ id: 'f1' }, { id: 'f2' }], isLoading: false }),
}));

vi.mock('../hooks/useSevereAddonRealData', () => ({
  useSevereAddonRealData: () => ({ input: null, isLoading: false }),
}));

import { ComplianceBadgeProvider, useComplianceBadge } from '../ComplianceBadgeProvider';

const BadgeConsumer: React.FC = () => {
  const { totalCount, isLoading } = useComplianceBadge();
  return <div data-testid="badge-state">{`${totalCount}:${String(isLoading)}`}</div>;
};

describe('ComplianceBadgeProvider', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    loaderMountSpy.mockClear();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('defers loader fetches until idle callback fires on non-kiosk routes', () => {
    let idleCallback: (() => void) | undefined;
    vi.stubGlobal('requestIdleCallback', (cb: () => void) => {
      idleCallback = cb;
      return 1;
    });
    vi.stubGlobal('cancelIdleCallback', vi.fn());

    render(
      <MemoryRouter initialEntries={['/today']}>
        <ComplianceBadgeProvider>
          <BadgeConsumer />
        </ComplianceBadgeProvider>
      </MemoryRouter>,
    );

    expect(loaderMountSpy).not.toHaveBeenCalled();
    expect(screen.getByTestId('badge-state').textContent).toBe('0:false');

    act(() => {
      idleCallback?.();
    });

    expect(loaderMountSpy).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('badge-state').textContent).toBe('2:false');
  });

  it('never mounts loader on /kiosk routes', () => {
    render(
      <MemoryRouter initialEntries={['/kiosk']}>
        <ComplianceBadgeProvider>
          <BadgeConsumer />
        </ComplianceBadgeProvider>
      </MemoryRouter>,
    );

    act(() => {
      vi.advanceTimersByTime(5000);
    });

    expect(loaderMountSpy).not.toHaveBeenCalled();
    expect(screen.getByTestId('badge-state').textContent).toBe('0:false');
  });
});
