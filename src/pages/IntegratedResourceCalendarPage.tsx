/** IRC V0 — single JST day, read-only active staff and org-visible planned schedules. */
import FullCalendar from '@fullcalendar/react';
import resourceTimelinePlugin from '@fullcalendar/resource-timeline';
import { Alert, Box, Button, Container, Paper, Stack, TextField, Typography } from '@mui/material';
import { useMemo, useState } from 'react';
import { ircJstAxisInstant, ircJstDateKey, ircJstDayBounds, ircJstTimeLabel } from '@/lib/ircJstDay';
import { useIrcReadOnlyObservation, createIrcFixtureReadClient } from '@/features/resources';

// Legacy pure decision helpers remain available for existing consumers/tests,
// but are not used by the V0 presentation or any mutation callback.
export { evaluateMoveEvent, evaluateSelectEvent } from './ircCalendarTypes';
export type { MoveDecision, MoveDecisionReason, MoveWindow, SelectDecision, SelectDecisionReason, SimpleResourceEvent } from './ircCalendarTypes';

const today = () => ircJstDateKey(Date.now());
const shiftDay = (day: string, offset: number) => ircJstDateKey(ircJstDayBounds(day).from + offset * 86400000);

export default function IntegratedResourceCalendarPage() {
  const fixtureClient = useMemo(() => createIrcFixtureReadClient(), []);
  const [day, setDay] = useState(today);
  const observation = useIrcReadOnlyObservation(fixtureClient, day);
  const resources = observation.staff.status === 'ready' ? observation.staff.items : [];
  const events = useMemo(() => observation.plans.status === 'ready' ? observation.plans.items.map(plan => ({
    id: `plan-${plan.id}`, resourceId: plan.staffId, title: plan.title,
    // JST wall-clock projection solely for a stable display axis, never persisted.
    start: ircJstAxisInstant(plan.start), end: ircJstAxisInstant(plan.end), editable: false,
    extendedProps: { startLabel: ircJstTimeLabel(plan.start), endLabel: ircJstDateKey(plan.end) !== day ? '24:00' : ircJstTimeLabel(plan.end) },
  })) : [], [observation.plans, day]);

  return (
    <Container maxWidth="xl" sx={{ py: 2 }} data-testid="irc-page">
      <Typography variant="h4" component="h1" gutterBottom>統合リソースカレンダー</Typography>
      <Typography color="text.secondary">閲覧専用 V0・計画のみ（JST）</Typography>
      <Alert severity="info" sx={{ mb: 2 }}>スタッフ別の公開計画を閲覧します。実績・車両・警告・編集・更新は対象外です。</Alert>
      {observation.mode === 'fixture' && <Alert severity="info">合成検証データ（実環境ではありません）</Alert>}
      {observation.mode === 'unavailable' && <Alert severity="warning">取得経路が未確認です。実データの件数は判定できません。</Alert>}
      <Stack direction="row" alignItems="center" gap={1} sx={{ my: 2, flexWrap: 'wrap' }}>
        <Button onClick={() => setDay(shiftDay(day, -1))}>前日</Button>
        <TextField size="small" type="date" label="対象日（JST）" value={day} inputProps={{ 'data-testid': 'irc-day' }} onChange={event => {
          try { ircJstDayBounds(event.target.value); setDay(event.target.value); } catch { /* retain a valid day */ }
        }} />
        <Button onClick={() => setDay(shiftDay(day, 1))}>翌日</Button>
        <Button onClick={() => setDay(today())}>今日</Button>
      </Stack>
      <Stack spacing={1} sx={{ mb: 2 }}>
        <Typography data-testid="irc-staff-state">{observation.staff.status === 'ready' ? `スタッフ ${resources.length}件（取得完了）` : observation.staff.status === 'loading' ? 'スタッフ取得中' : 'スタッフ取得未完了（件数未確認）'}</Typography>
        <Typography data-testid="irc-plan-state">{observation.plans.status === 'ready' ? `公開計画 ${events.length}件（取得完了）` : observation.plans.status === 'loading' ? '予定取得中' : '予定取得未完了（件数未確認）'}</Typography>
        {(observation.staff.status === 'unknown' || observation.plans.status === 'unknown') && <Alert data-testid="irc-error-alert" severity="warning">データの読み込みに失敗しました。{observation.staff.status === 'unknown' ? 'スタッフ・予定の状態は未確認です。' : '予定の状態は未確認です。取得済みのスタッフ一覧を表示します。'}</Alert>}
      </Stack>
      {observation.staff.status === 'ready' && (
        <Paper variant="outlined" sx={{ overflow: 'auto' }}>
          <Box sx={{ minHeight: '50vh' }}>
            <FullCalendar
              key={day}
              plugins={[resourceTimelinePlugin]}
              initialView="resourceTimelineDay"
              initialDate={day}
              headerToolbar={{ left: '', center: 'title', right: '' }}
              resources={resources}
              resourceAreaHeaderContent="スタッフ"
              events={events}
              editable={false}
              selectable={false}
              eventStartEditable={false}
              eventDurationEditable={false}
              eventResourceEditable={false}
              eventContent={arg => <span data-testid={`irc-${arg.event.id}`} data-start={arg.event.extendedProps.startLabel} data-end={arg.event.extendedProps.endLabel}>{arg.event.extendedProps.startLabel}–{arg.event.extendedProps.endLabel} {arg.event.title}</span>}
              slotMinTime="00:00:00"
              slotMaxTime="24:00:00"
              slotDuration="00:30:00"
              slotLabelFormat={{ hour: '2-digit', minute: '2-digit', hour12: false }}
              displayEventTime={false}
              resourceAreaWidth="220px"
              height="auto"
              locale="ja"
              timeZone="UTC"
            />
          </Box>
        </Paper>
      )}
    </Container>
  );
}
