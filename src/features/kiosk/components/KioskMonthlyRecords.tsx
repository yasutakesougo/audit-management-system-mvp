import { useEffect, useRef, useState } from 'react';
import {
  Alert, Box, Button, Dialog, DialogContent, DialogTitle, Stack, Typography,
} from '@mui/material';
import type { ExecutionRecordRepository } from '@/features/daily';
import type { ExecutionRecord } from '@/features/daily/domain/executionRecordTypes';
import { buildExecutionUserIdCandidates, normalizeExecutionUserId } from '@/features/daily';
import { resolveMonthlySupportTitle } from '../domain/monthlySupportTitle';
import { KioskProcedureRecordSummary } from './KioskProcedureRecordSummary';

type Procedures = Parameters<typeof resolveMonthlySupportTitle>[1];

type ReadRecords = NonNullable<ExecutionRecordRepository['getCompleteRecordsInRange']>;

const statusLabels: Record<ExecutionRecord['status'], string> = {
  completed: '完了',
  triggered: '発動',
  skipped: 'スキップ',
  unrecorded: '未記録',
};

type MonthlyResult =
  | { status: 'loading' }
  | { status: 'incomplete' }
  | { status: 'complete'; records: ExecutionRecord[] };

const tokyoMonth = (date = new Date()): string => new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Tokyo',
  year: 'numeric',
  month: '2-digit',
}).format(date);

const shiftMonth = (month: string, offset: number): string => {
  const [year, monthNumber] = month.split('-').map(Number);
  return new Date(Date.UTC(year, monthNumber - 1 + offset, 1)).toISOString().slice(0, 7);
};

function MonthlyResults({ userIds, month, readRecords, procedures }: {
  procedures: Procedures;
  userIds: readonly string[];
  month: string;
  readRecords: ReadRecords | undefined;
}) {
  // This component is keyed by the ID values and month, not array identity.
  const requestUserIds = useRef(userIds).current;
  const [result, setResult] = useState<MonthlyResult>({ status: 'loading' });
  const readRecordsRef = useRef(readRecords);
  readRecordsRef.current = readRecords;

  useEffect(() => {
    const request = new AbortController();
    setResult({ status: 'loading' });

    async function load() {
      try {
        const reader = readRecordsRef.current;
        if (!reader || requestUserIds.length === 0) throw new Error('Complete range reader unavailable');
        const [year, monthNumber] = month.split('-').map(Number);
        const lastDay = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
        // Each ID keeps the bounded, single-user repository query and page checks.
        // Publish results only after all verified IDs have finished.
        const batches = await Promise.all(requestUserIds.map(async (id) => {
          const rows = await reader(
            id,
            `${month}-01`,
            `${month}-${String(lastDay).padStart(2, '0')}`,
            request.signal,
          );
          return rows.filter((row) => normalizeExecutionUserId(row.userId) === id);
        }));
        if (!request.signal.aborted) {
          setResult({
            status: 'complete',
            records: batches.flat().sort((first, second) => second.date.localeCompare(first.date)),
          });
        }
      } catch {
        if (!request.signal.aborted) {
          setResult({ status: 'incomplete' });
          request.abort();
        }
      }
    }

    void load();
    return () => request.abort();
  }, [requestUserIds, month]);

  if (result.status === 'loading') return <Typography role="status">取得中…</Typography>;
  if (result.status === 'incomplete') {
    return <Alert severity="warning">取得未完了。月別記録を開き直して再取得してください。</Alert>;
  }
  if (result.records.length === 0) {
    return <Typography role="status">この月に表示できる記録はありません</Typography>;
  }
  return (
    <Stack component="ul" spacing={1} sx={{ pl: 2 }}>
      {result.records.map((record, index) => (
        <Box component="li" key={JSON.stringify([record.userId, record.id, index])}>
          <Typography component="h3" variant="subtitle2">
            {resolveMonthlySupportTitle(record, procedures)}
          </Typography>
          <Typography>{record.date}{' '}{statusLabels[record.status]}</Typography>
          <KioskProcedureRecordSummary record={record} mode="full" />
        </Box>
      ))}
    </Stack>
  );
}

export function KioskMonthlyRecords({ userId, verifiedUserIds, userName, readRecords, procedures = [] }: {
  procedures?: Procedures;
  userId: string;
  verifiedUserIds?: readonly string[];
  userName: string;
  readRecords: ReadRecords | undefined;
}) {
  const [month, setMonth] = useState('');
  const open = month !== '';
  const queryIds = buildExecutionUserIdCandidates(userId, verifiedUserIds);

  return (
    <Box sx={{ flexShrink: 0 }}>
      <Button variant="outlined" onClick={() => setMonth(tokyoMonth())}>
        月別記録
      </Button>
      <Dialog open={open} onClose={() => setMonth('')} fullWidth maxWidth="sm">
        <DialogTitle>{userName} 様の月別記録</DialogTitle>
        <DialogContent>
          {open && (
            <>
              <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 2 }}>
                <Button onClick={() => setMonth((current) => shiftMonth(current, -1))}>前月</Button>
                <Typography aria-live="polite">{month}</Typography>
                <Button onClick={() => setMonth((current) => shiftMonth(current, 1))}>翌月</Button>
                <Button onClick={() => setMonth('')}>閉じる</Button>
              </Stack>
              <Typography sx={{ mb: 2 }}>
                業務日が確認できない記録は、この一覧に表示されません
              </Typography>
              <MonthlyResults
                key={JSON.stringify([queryIds, month])}
                userIds={queryIds}
                month={month}
                readRecords={readRecords}
                procedures={procedures}
              />
            </>
          )}
        </DialogContent>
      </Dialog>
    </Box>
  );
}
