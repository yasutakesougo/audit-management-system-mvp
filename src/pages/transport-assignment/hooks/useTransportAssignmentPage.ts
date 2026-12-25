import { toLocalDateISO } from '@/utils/getNow';
import {
  applyPreviousWeekdayDefaults,
  assignUserToVehicle,
  buildTransportAssignmentDraft,
  removeUserFromVehicle,
  toAssignmentChange,
  updateVehicleAssignment,
  type TransportAssignmentDraft,
  type TransportAssignmentScheduleRow,
  type TransportAssignmentStaffSource,
  type TransportAssignmentUserSource,
} from '@/features/transport-assignments/domain/transportAssignmentDraft';
import { resolveUserFixedTransportCourse } from '@/features/transport-assignments/domain/userTransportCourse';
import type { UpdateScheduleEventInput } from '@/features/schedules/data/port';
import { useTransportAssignmentSave } from '@/features/transport-assignments/hooks/useTransportAssignmentSave';
import { useAssignmentSave } from '@/features/transport-assignments/hooks/useAssignmentSave';
import { useSchedules } from '@/features/schedules/hooks/legacy/useSchedules';
import { useStaffStore } from '@/features/staff/store';
import { getTransportCourseLabel } from '@/features/today/transport/transportCourse';
import { hasTransportInfo } from '@/features/today/transport/transportStatusLogic';
import { DEFAULT_TRANSPORT_VEHICLE_IDS } from '@/features/today/transport/transportAssignments';
import type { TransportDirection } from '@/features/today/transport/transportTypes';
import {
  applyTransportVehicleNameOverride,
  loadTransportVehicleNameOverrides,
  saveTransportVehicleNameOverrides,
  type TransportVehicleNameOverrides,
} from '@/features/today/transport/transportVehicleNames';
import { 
  buildSchedulePatchPayloadsViaDomain 
} from '@/features/transport-assignments/adapters/assignmentAdapter';
import { 
  getTransportAssignmentInsights,
  listTransportAssignmentsForSave,
  orchestrateWeekBulkApply,
  compareDraftWithPersistedAssignments,
  detectConcurrencyConflicts,
  validateSaveReadiness,
  isRecoveryBlockedByCoordination,
  readAssignmentCoordinationReadiness,
  TRANSPORT_ASSIGNMENT_VEHICLE_CAPACITIES,
  type ConcurrencyConflictInsight
} from '@/features/transport-assignments/application/transportAssignmentApplication';
import { useUsers } from '@/features/users/useUsers';
import { useAssignments } from '@/features/schedules/hooks/useAssignments';
import { useAssignmentRepository } from '@/features/schedules/assignmentRepositoryFactory';
import type { TransportAssignment } from '@/features/schedules/domain/assignment';
import { useEffect, useMemo, useState, useCallback, useRef, type SetStateAction } from 'react';
import {
  assignmentRecoveryEligibility,
  assignmentSaveTargetsFrom,
  describeAssignmentLedger,
  describeBlockedAssignmentSave,
  isAssignmentLedgerClosed,
  isAssignmentRetryClosed,
  isAssignmentSaveBlocked,
  isTransportAssignmentEditorBusy,
  readAssignmentSaveReport,
  shouldReplaceTransportDraft,
} from '@/features/schedules';
import { useLocation, useNavigate } from 'react-router-dom';
import { emitTelemetry } from '@/lib/telemetry';
import { STORAGE_KEY as DAILY_STORAGE_KEY, type DailyFilters } from '../../dailyPageConstants';
import {
  buildDateRange,
  buildWeekBulkSummaryLabel,
  buildWeekDateOptions,
  DEFAULT_LOOKBACK_WEEKS,
  formatWeekRange,
  getWeekStartDate,
  isOnTargetDate,
  normalizeText,
  normalizeToWeekdayDate,
  shiftDateInJst,
  type WeekBulkApplyState,
} from '../TransportAssignmentPage.logic';

export function useTransportAssignmentPage() {
  const location = useLocation();
  const navigate = useNavigate();

  const [targetDate, setTargetDate] = useState<string>(() => {
    // 1. URL Check
    const params = new URLSearchParams(location.search);
    const urlDate = params.get('date');
    if (urlDate && /^\d{4}-\d{2}-\d{2}$/.test(urlDate)) {
      return normalizeToWeekdayDate(urlDate);
    }

    // 2. Session Context Inheritance (from Today hub)
    try {
      const dailyRaw = window.sessionStorage.getItem(DAILY_STORAGE_KEY);
      if (dailyRaw) {
        const dailyFilters = JSON.parse(dailyRaw) as DailyFilters;
        if (dailyFilters.from && /^\d{4}-\d{2}-\d{2}$/.test(dailyFilters.from)) {
          return normalizeToWeekdayDate(dailyFilters.from);
        }
      }
    } catch {
      // ignore parse errors
    }

    // 3. Fallback
    const val = normalizeToWeekdayDate(toLocalDateISO());
    if (process.env.NODE_ENV !== 'production') {
      // eslint-disable-next-line no-console
      console.info(`[DIAGNOSTIC] TransportAssignmentPage: Initialized targetDate to ${val} (URL date: ${urlDate})`);
    }
    return val;
  });

  useEffect(() => {
    if (process.env.NODE_ENV !== 'production') {
      // eslint-disable-next-line no-console
      console.info('[DIAGNOSTIC] useTransportAssignmentPage: Hook mounted');
    }
  }, []);

  // Sync date to URL for bookmarkability and context preservation during refresh
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (params.get('date') !== targetDate) {
      // Defer navigation to next tick to avoid "navigate during render" conflicts which cause NotFoundError in React Router
      const timer = setTimeout(() => {
        const currentParams = new URLSearchParams(window.location.search);
        if (currentParams.get('date') !== targetDate) {
          currentParams.set('date', targetDate);
          navigate({ search: currentParams.toString() }, { replace: true });
        }
      }, 0);
      return () => clearTimeout(timer);
    }
  }, [targetDate, location.search, navigate]);

  const [direction, setDirection] = useState<TransportDirection>('to');
  const [draft, setDraft] = useState<TransportAssignmentDraft | null>(null);
  const [dirty, setDirty] = useState(false);
  const [pendingAssignByVehicle, setPendingAssignByVehicle] = useState<Record<string, string>>({});
  const [vehicleNameOverrides, setVehicleNameOverrides] = useState<TransportVehicleNameOverrides>(
    () => loadTransportVehicleNameOverrides(),
  );
  const [vehicleNameDraftByVehicle, setVehicleNameDraftByVehicle] = useState<Record<string, string>>({});
  const [weekBulkApplyState, setWeekBulkApplyState] = useState<WeekBulkApplyState | null>(null);

  const weekStartDate = useMemo(() => getWeekStartDate(targetDate), [targetDate]);
  const scheduleRange = useMemo(
    () => buildDateRange(weekStartDate, DEFAULT_LOOKBACK_WEEKS),
    [weekStartDate],
  );
  const weekDateOptions = useMemo(() => buildWeekDateOptions(weekStartDate), [weekStartDate]);
  const weekRangeLabel = useMemo(() => formatWeekRange(weekStartDate), [weekStartDate]);
  const {
    items: scheduleItems,
    loading: schedulesLoading,
    update: updateSchedule,
    refetch: refetchSchedules,
  } = useSchedules(scheduleRange);
  const { data: usersData, status: usersStatus } = useUsers();
  const { data: staffRows, loading: staffLoading } = useStaffStore();
  const {
    status: legacySaveStatus,
    error: legacySaveError,
    clearError: clearLegacySaveError,
    lastSavedAt,
  } = useTransportAssignmentSave({
    updateSchedule,
    refetchSchedules,
  });

  const assignmentRepo = useAssignmentRepository();
  const { 
    status: repoSaveStatus, 
    error: repoSaveError, 
    saveAssignments: repoSave, 
    saveBulkAssignments: repoBulkSave,
    recoverAssignments: repoRecover,
    clearError: clearRepoSaveError,
    resetSaveFeedback,
    unresolvedSaves = [],
    ledgerState = { kind: 'empty' as const },
    reconcileUnresolved,
  } = useAssignmentSave(assignmentRepo);

  const clearSaveError = useCallback(() => {
    clearLegacySaveError();
    clearRepoSaveError();
  }, [clearLegacySaveError, clearRepoSaveError]);

  const saveStatus = repoSaveStatus !== 'idle' ? repoSaveStatus : legacySaveStatus;
  const saveError = repoSaveError || legacySaveError;

  const { assignments: persistedAssignments, loading: assignmentsLoading, refetch: refetchAssignments } = useAssignments({
    type: 'transport',
    range: {
      from: `${targetDate}T00:00:00+09:00`,
      to: `${targetDate}T23:59:59+09:00`,
    },
  });

  const [persistedSnapshot, setPersistedSnapshot] = useState<TransportAssignment[] | null>(null);
  const [allowConcurrencyBypass, setAllowConcurrencyBypass] = useState(false);

  // Snapshot logic for concurrency detection
  useEffect(() => {
    if (!assignmentsLoading && persistedAssignments && !persistedSnapshot) {
      if (process.env.NODE_ENV !== 'production') {
        const etags = persistedAssignments.map(a => `${a.id}:${a.etag}`);
        // eslint-disable-next-line no-console
        console.info(`[DIAGNOSTIC] useTransportAssignmentPage: Capturing persisted snapshot. ETags: ${JSON.stringify(etags)}`);
      }
      setPersistedSnapshot(persistedAssignments as TransportAssignment[]);
    }
  }, [assignmentsLoading, persistedAssignments, persistedSnapshot]);

  // Reset snapshot when context changes
  useEffect(() => {
    setPersistedSnapshot(null);
  }, [targetDate, direction]);

  const userSources = useMemo<TransportAssignmentUserSource[]>(
    () =>
      (usersData ?? [])
        .filter((user) => hasTransportInfo(user))
        .map((user) => {
          const fixedCourseId = resolveUserFixedTransportCourse(user);
          return {
            userId: user.UserID,
            userName: user.FullName,
            fixedCourseId,
            fixedCourseLabel: getTransportCourseLabel(fixedCourseId),
          };
        })
        .filter((user) => Boolean(normalizeText(user.userId)) && Boolean(normalizeText(user.userName))),
    [usersData],
  );

  const staffSources = useMemo<TransportAssignmentStaffSource[]>(
    () =>
      staffRows.map((staff) => ({
        id: staff.id,
        staffId: staff.staffId,
        name: staff.name,
      })),
    [staffRows],
  );

  const staffOptions = useMemo(
    () =>
      staffRows
        .map((staff) => {
          const staffId = normalizeText(staff.staffId) ?? normalizeText(String(staff.id));
          if (!staffId) return null;
          return {
            staffId,
            label: staff.name?.trim() || staffId,
          };
        })
        .filter((staff): staff is { staffId: string; label: string } => staff !== null),
    [staffRows],
  );

  const staffNameById = useMemo(() => new Map(staffOptions.map((staff) => [staff.staffId, staff.label] as const)), [staffOptions]);

  const scheduleRows = useMemo(
    () => scheduleItems as unknown as TransportAssignmentScheduleRow[],
    [scheduleItems],
  );
  const selectedDateRows = useMemo(
    () => scheduleRows.filter((row) => isOnTargetDate(row.start, targetDate)),
    [scheduleRows, targetDate],
  );

  const baseDraft = useMemo(
    () =>
      buildTransportAssignmentDraft({
        date: targetDate,
        direction,
        schedules: selectedDateRows,
        users: userSources,
        staff: staffSources,
        fixedVehicleIds: DEFAULT_TRANSPORT_VEHICLE_IDS,
      }),
    [direction, selectedDateRows, staffSources, targetDate, userSources],
  );

  const baseDraftSnapshot = useMemo(() => JSON.stringify(baseDraft), [baseDraft]);
  const stableBaseDraft = useMemo(() => baseDraft, [baseDraftSnapshot]);
  const weekdayDefaultDraft = useMemo(
    () =>
      applyPreviousWeekdayDefaults({
        draft: stableBaseDraft,
        schedules: scheduleRows,
        users: userSources,
      }),
    [scheduleRows, stableBaseDraft, userSources],
  );
  const weekdayDefaultSnapshot = useMemo(() => JSON.stringify(weekdayDefaultDraft), [weekdayDefaultDraft]);
  const hasWeekdayDefaultSuggestion = weekdayDefaultSnapshot !== baseDraftSnapshot;

  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const weekBulkRef = useRef(weekBulkApplyState);
  weekBulkRef.current = weekBulkApplyState;
  const draftScopeRef = useRef(`${targetDate}\u0000${direction}`);
  useEffect(() => {
    const scope = `${targetDate}\u0000${direction}`;
    const scopeChanged = draftScopeRef.current !== scope;
    draftScopeRef.current = scope;
    if (!shouldReplaceTransportDraft({ scopeChanged, dirty: dirtyRef.current })) return;
    setDraft(stableBaseDraft);
    setPendingAssignByVehicle({});
    setVehicleNameDraftByVehicle({});
    if (scopeChanged) setDirty(false);
  }, [stableBaseDraft, targetDate, direction]);

  const currentDraft = draft ?? stableBaseDraft;
  const isLoading = schedulesLoading || staffLoading || usersStatus === 'loading' || usersStatus === 'idle' || assignmentsLoading;

  const assignmentDiffs = useMemo(() => {
    if (!draft || !persistedAssignments) return [];
    return compareDraftWithPersistedAssignments(draft, persistedAssignments as TransportAssignment[]);
  }, [draft, persistedAssignments]);

  const concurrencyConflicts = useMemo(() => {
    const conflicts = detectConcurrencyConflicts(persistedSnapshot, persistedAssignments as TransportAssignment[], vehicleNameOverrides);
    if (conflicts.length > 0 && process.env.NODE_ENV !== 'production') {
      // eslint-disable-next-line no-console
      console.debug('[useTransportAssignmentPage] Concurrency Conflicts detected:', conflicts);
    }
    return conflicts;
  }, [persistedSnapshot, persistedAssignments, vehicleNameOverrides]);

  // Telemetry for Concurrency Conflicts
  useEffect(() => {
    if (concurrencyConflicts.length > 0) {
      emitTelemetry('assignment:concurrency_conflict', {
        targetDate,
        direction,
        conflictCount: concurrencyConflicts.length,
        vehicles: concurrencyConflicts.map((c: ConcurrencyConflictInsight) => c.vehicleName),
      });
    }
  }, [concurrencyConflicts, targetDate, direction]);

  const coordinationInsights = useMemo(() => {
    return getTransportAssignmentInsights(
      currentDraft,
      vehicleNameOverrides,
      TRANSPORT_ASSIGNMENT_VEHICLE_CAPACITIES,
    );
  }, [currentDraft, vehicleNameOverrides]);

  const saveReadiness = useMemo(() => {
    return validateSaveReadiness(coordinationInsights, concurrencyConflicts);
  }, [coordinationInsights, concurrencyConflicts]);

  const userNameById = useMemo(
    () => new Map(currentDraft.users.map((user) => [user.userId, user.userName] as const)),
    [currentDraft.users],
  );

  const payloadPreview = useMemo(
    () =>
      buildSchedulePatchPayloadsViaDomain(currentDraft, selectedDateRows),
    [currentDraft, selectedDateRows],
  );
  const effectivePayloadPreview = useMemo(() => {
    const byId = new Map<string, UpdateScheduleEventInput>();
    if (weekBulkApplyState) {
      for (const payload of weekBulkApplyState.payloads) {
        byId.set(payload.id, payload);
      }
    }
    for (const payload of payloadPreview) {
      byId.set(payload.id, payload);
    }
    return [...byId.values()];
  }, [payloadPreview, weekBulkApplyState]);
  const weekBulkSummaryLabel = useMemo(
    () => buildWeekBulkSummaryLabel(weekBulkApplyState, weekDateOptions),
    [weekBulkApplyState, weekDateOptions],
  );

  const saveReport = readAssignmentSaveReport(saveError);
  const saveRequestTargets = useMemo(() => {
    const assignments = weekBulkApplyState?.assignments?.length
      ? weekBulkApplyState.assignments
      : listTransportAssignmentsForSave(currentDraft);
    return assignmentSaveTargetsFrom(assignments);
  }, [currentDraft, weekBulkApplyState]);
  const saveBlocked = isAssignmentLedgerClosed(ledgerState) || isAssignmentSaveBlocked(unresolvedSaves, saveRequestTargets);
  const blockedSaveFeedback = describeAssignmentLedger(ledgerState) ?? describeBlockedAssignmentSave(unresolvedSaves, saveRequestTargets);
  const recoveryEligibility = assignmentRecoveryEligibility(ledgerState, saveRequestTargets);
  const canRecover = recoveryEligibility === 'available'
    && !isTransportAssignmentEditorBusy(saveStatus)
    && !isRecoveryBlockedByCoordination(saveReadiness);
  const canReconcileLedger = ledgerState.kind === 'records'
    && ledgerState.records.some((record) => record.targets.some((target) => target.before && target.intent && target.scheduleRowId));
  const canSave = 
    dirty && 
    effectivePayloadPreview.length > 0 && 
    !isTransportAssignmentEditorBusy(saveStatus) &&
    !saveBlocked &&
    !isAssignmentRetryClosed(saveReport) &&
    (!saveReadiness.isBlocked || (saveReadiness.blockReason === 'concurrency_conflict' && allowConcurrencyBypass));

  const changeTargetDate = (next: SetStateAction<string>) => {
    if (isTransportAssignmentEditorBusy(saveStatus)) return;
    setTargetDate(next);
  };

  const handleTargetDateChange = (nextDateValue: string) => {
    const normalized = normalizeText(nextDateValue);
    if (!normalized) return;
    changeTargetDate(normalizeToWeekdayDate(normalized));
  };

  const handleChangeWeek = (offsetDays: number) => {
    changeTargetDate((prev) => normalizeToWeekdayDate(shiftDateInJst(prev, offsetDays)));
  };

  const handleVehicleNameDraftChange = (vehicleId: string, nextName: string) => {
    setVehicleNameDraftByVehicle((prev) => ({
      ...prev,
      [vehicleId]: nextName,
    }));
  };

  const handleVehicleNameCommit = (vehicleId: string, nextNameInput?: string) => {
    const nextName = nextNameInput ?? vehicleNameDraftByVehicle[vehicleId];
    if (nextName === undefined) return;

    const nextOverrides = applyTransportVehicleNameOverride(vehicleNameOverrides, vehicleId, nextName);
    setVehicleNameOverrides(nextOverrides);
    saveTransportVehicleNameOverrides(nextOverrides);
    setVehicleNameDraftByVehicle((prev) => {
      const next = { ...prev };
      delete next[vehicleId];
      return next;
    });
  };

  const handleDriverChange = (vehicleId: string, staffId: string) => {
    clearSaveError();
    const change = toAssignmentChange(staffId);
    setDraft((prev) => (prev ? updateVehicleAssignment(prev, vehicleId, 'driver', change, staffNameById) : prev));
    setDirty(true);
  };

  const handleCourseChange = (vehicleId: string, courseValue: string) => {
    clearSaveError();
    const change = toAssignmentChange(courseValue);
    setDraft((prev) => (prev ? updateVehicleAssignment(prev, vehicleId, 'course', change) : prev));
    setDirty(true);
  };

  const handleAttendantChange = (vehicleId: string, staffId: string) => {
    clearSaveError();
    const change = toAssignmentChange(staffId);
    setDraft((prev) => (prev ? updateVehicleAssignment(prev, vehicleId, 'attendant', change, staffNameById) : prev));
    setDirty(true);
  };

  const handleAssignUser = (vehicleId: string) => {
    const userId = normalizeText(pendingAssignByVehicle[vehicleId]);
    if (!userId) return;

    clearSaveError();
    setDraft((prev) => (prev ? assignUserToVehicle(prev, userId, vehicleId) : prev));
    setPendingAssignByVehicle((prev) => ({ ...prev, [vehicleId]: '' }));
    setDirty(true);
  };

  const handleRemoveUser = (userId: string) => {
    if (isTransportAssignmentEditorBusy(saveStatus)) return;
    clearSaveError();
    setDraft((prev) => (prev ? removeUserFromVehicle(prev, userId) : prev));
    setDirty(true);
  };

  const handlePendingAssignChange = (vehicleId: string, userId: string) => {
    setPendingAssignByVehicle((prev) => ({
      ...prev,
      [vehicleId]: userId,
    }));
  };

  const handleSave = async () => {
    if (!canSave) return;
    
    // Final readiness check
    if (saveReadiness.isBlocked && !(saveReadiness.blockReason === 'concurrency_conflict' && allowConcurrencyBypass)) {
      if (saveReadiness.blockReason === 'concurrency_conflict') {
        emitTelemetry('assignment:save_blocked_by_conflict', {
          targetDate,
          direction,
          conflictCount: concurrencyConflicts.length,
        });
      }
      return;
    }

    if (weekBulkApplyState) {
      // Do not write or clear a week-long draft that changed during the preview.
      const savedBulk = weekBulkApplyState;
      const savedDraft = draft;
      const savedScope = `${targetDate}\u0000${direction}`;
      const isCurrent = () => weekBulkRef.current === savedBulk
        && draftRef.current === savedDraft
        && draftScopeRef.current === savedScope;
      const result = await repoBulkSave(savedBulk.assignments, { isDraftCurrent: isCurrent });
      if (result.success && isCurrent()) {
        setDirty(false);
        setWeekBulkApplyState(null);
        void refetchSchedules();
        void refetchAssignments();
      }
    } else if (draft) {
      // Modern repository-based save for current day.
      // Edits during preview keep this newer draft; only the clicked snapshot may clear dirty.
      const savedDraft = draft;
      const result = await repoSave(savedDraft, {
        isDraftCurrent: () => draftRef.current === savedDraft,
      });
      if (result.success && draftRef.current === savedDraft) {
        setDirty(false);
        void refetchSchedules();
        void refetchAssignments();
      }
    }
  };

  const handleRecover = async () => {
    if (!canRecover || !draft) return;
    if (isRecoveryBlockedByCoordination(readAssignmentCoordinationReadiness(draft, vehicleNameOverrides))) return;
    const savedDraft = draft;
    const result = await repoRecover(savedDraft, {
      isDraftCurrent: () => draftRef.current === savedDraft,
    });
    if (result.success && draftRef.current === savedDraft) {
      setDirty(false);
      void refetchSchedules();
      void refetchAssignments();
    }
  };

  const handleApplyWeekdayDefault = () => {
    if (isTransportAssignmentEditorBusy(saveStatus) || !hasWeekdayDefaultSuggestion) return;
    clearSaveError();
    setDraft(weekdayDefaultDraft);
    setDirty(true);
    setPendingAssignByVehicle({});
  };

  const handleApplyWeekBulkDefault = () => {
    if (isLoading || isTransportAssignmentEditorBusy(saveStatus)) return;
    clearSaveError();

    const result = orchestrateWeekBulkApply({
      targetDate,
      direction,
      weekdayDefaultDraft,
      scheduleRows,
      userSources,
      staffSources,
      weekDateOptions,
    });

    setDraft(result.nextDraft);
    setPendingAssignByVehicle({});
    setWeekBulkApplyState({ 
      signals: [] as unknown[],
      assignments: result.assignments, 
      payloads: result.payloads, 
      summary: result.summary 
    });
    setDirty(result.payloads.length > 0 || payloadPreview.length > 0);
  };

  useEffect(() => {
    if (dirty && payloadPreview.length === 0) {
      if (!weekBulkApplyState || weekBulkApplyState.payloads.length === 0) {
        setDirty(false);
      }
    }
  }, [dirty, payloadPreview.length, weekBulkApplyState]);

  useEffect(() => {
    resetSaveFeedback();
    clearLegacySaveError();
    setWeekBulkApplyState(null);
    setAllowConcurrencyBypass(false);
  }, [targetDate, direction, resetSaveFeedback, clearLegacySaveError]);

  return {
    targetDate,
    setTargetDate: changeTargetDate,
    direction,
    setDirection: (next: SetStateAction<TransportDirection>) => {
      if (!isTransportAssignmentEditorBusy(saveStatus)) setDirection(next);
    },
    weekRangeLabel,
    weekDateOptions,
    hasWeekdayDefaultSuggestion,
    saveStatus,
    dirty,
    lastSavedAt,
    effectivePayloadCount: effectivePayloadPreview.length,
    canSave,
    canRecover,
    recoveryEligibility,
    onRecover: handleRecover,
    onTargetDateChange: handleTargetDateChange,
    onChangeWeek: handleChangeWeek,
    onDirectionChange: (next: TransportDirection) => {
      if (!isTransportAssignmentEditorBusy(saveStatus)) setDirection(next);
    },
    onWeekdayChange: changeTargetDate,
    onApplyWeekdayDefault: handleApplyWeekdayDefault,
    onApplyWeekBulkDefault: handleApplyWeekBulkDefault,
    onRefresh: () => {
      void refetchSchedules();
      void refetchAssignments();
    },
    onSave: handleSave,
    weekBulkApplyState,
    weekBulkSummaryLabel,
    coordinationInsights,
    saveError,
    blockedSaveFeedback,
    canReconcileLedger,
    onReconcileLedger: () => {
      void reconcileUnresolved?.();
    },
    isLoading,
    currentDraft,
    persistedAssignments: persistedAssignments as TransportAssignment[],
    concurrencyConflicts,
    allowConcurrencyBypass,
    setAllowConcurrencyBypass,
    setPersistedSnapshot,
    refetchSchedules,
    refetchAssignments,
    assignmentDiffs,
    vehicleNameOverrides,
    userNameById,
    staffOptions,
    pendingAssignByVehicle,
    vehicleNameDraftByVehicle,
    onVehicleNameDraftChange: handleVehicleNameDraftChange,
    onVehicleNameCommit: handleVehicleNameCommit,
    onCourseChange: handleCourseChange,
    onDriverChange: handleDriverChange,
    onAttendantChange: handleAttendantChange,
    onPendingAssignChange: handlePendingAssignChange,
    onAssignUser: handleAssignUser,
    onRemoveUser: handleRemoveUser,
  };
}
