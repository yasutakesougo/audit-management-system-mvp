import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useUsers } from '@/features/users/useUsers';
import { useStaff } from '@/features/staff/store';
import { usePlanningSheetRepositories } from '@/features/planning-sheet/hooks/usePlanningSheetRepositories';
import { useProcedureRecordRepository } from '@/features/regulatory/hooks/useProcedureRecordRepository';
import { useMonitoringMeetingRepository } from '@/features/monitoring/data/useMonitoringMeetingRepository';
import { useRegulatoryFindingsRealData } from './hooks/useRegulatoryFindingsRealData';
import { useSevereAddonRealData } from './hooks/useSevereAddonRealData';
import { _resetAddonFindingCounter, buildSevereAddonFindings } from '@/domain/regulatory/severeAddonFindings';

type RegulatoryUsersArg = Parameters<typeof useRegulatoryFindingsRealData>[0];
type RegulatoryStaffArg = Parameters<typeof useRegulatoryFindingsRealData>[1];

const EMPTY_USERS: RegulatoryUsersArg = [];
const EMPTY_STAFF: RegulatoryStaffArg = [];

interface ComplianceBadgeContextValue {
  totalCount: number;
  isLoading: boolean;
}

const ComplianceBadgeContext = createContext<ComplianceBadgeContextValue | null>(null);

const ComplianceBadgeLoader: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { data: users, status: usersStatus, error: usersError } = useUsers({ selectMode: 'full' });
  const { staff, isLoading: staffLoading, error: staffError } = useStaff();

  const stableUsers = users ?? EMPTY_USERS;
  const stableStaff = staff ?? EMPTY_STAFF;

  const planningSheetRepo = usePlanningSheetRepositories();
  const procedureRecordRepo = useProcedureRecordRepository();
  const monitoringMeetingRepo = useMonitoringMeetingRepository();

  const dataLoading = usersStatus === 'loading' || staffLoading;
  const dataError = usersError ? (usersError instanceof Error ? usersError : new Error(String(usersError))) : staffError;

  const { findings: regularFindings, isLoading: findingsLoading } = useRegulatoryFindingsRealData(
    stableUsers,
    stableStaff,
    dataLoading,
    dataError,
    planningSheetRepo,
    procedureRecordRepo,
    monitoringMeetingRepo,
    undefined,
    { enabled: true }
  );

  const { input: addonInput, isLoading: addonLoading } = useSevereAddonRealData(
    stableUsers,
    stableStaff,
    dataLoading,
    dataError,
    planningSheetRepo,
    null, // observation repo not used for count for now
    null, // qualification repo not used for count for now
    undefined,
    { enabled: true }
  );

  const addonFindingCount = useMemo(() => {
    if (!addonInput) return 0;
    _resetAddonFindingCounter();
    return buildSevereAddonFindings(addonInput).length;
  }, [addonInput]);

  const totalCount = useMemo(() => {
    return regularFindings.length + addonFindingCount;
  }, [regularFindings.length, addonFindingCount]);

  const value = useMemo(() => ({
    totalCount,
    isLoading: findingsLoading || addonLoading || dataLoading,
  }), [totalCount, findingsLoading, addonLoading, dataLoading]);

  return (
    <ComplianceBadgeContext.Provider value={value}>
      {children}
    </ComplianceBadgeContext.Provider>
  );
};

export const ComplianceBadgeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const location = useLocation();
  const isKiosk = location.pathname.startsWith('/kiosk');
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (isKiosk) {
      setReady(false);
      return;
    }

    let cancelled = false;
    const activate = () => {
      if (!cancelled) setReady(true);
    };

    const idleWindow = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };

    if (typeof idleWindow.requestIdleCallback === 'function') {
      const idleId = idleWindow.requestIdleCallback(activate, { timeout: 2500 });
      return () => {
        cancelled = true;
        idleWindow.cancelIdleCallback?.(idleId);
      };
    }

    const timerId = window.setTimeout(activate, 1500);
    return () => {
      cancelled = true;
      window.clearTimeout(timerId);
    };
  }, [isKiosk]);

  const emptyValue = useMemo(() => ({
    totalCount: 0,
    isLoading: false,
  }), []);

  if (isKiosk || !ready) {
    return (
      <ComplianceBadgeContext.Provider value={emptyValue}>
        {children}
      </ComplianceBadgeContext.Provider>
    );
  }

  return <ComplianceBadgeLoader>{children}</ComplianceBadgeLoader>;
};

export const useComplianceBadge = () => {
  const context = useContext(ComplianceBadgeContext);
  if (!context) return { totalCount: 0, isLoading: false };
  return context;
};
