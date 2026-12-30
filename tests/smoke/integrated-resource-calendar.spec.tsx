import React from 'react';
import IntegratedResourceCalendarPage from '@/pages/IntegratedResourceCalendarPage';
import { screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithAppProviders } from '../helpers/renderWithAppProviders';

const mocks = vi.hoisted(() => ({ observation: vi.fn(), calendar: vi.fn() }));
vi.mock('@/features/resources', () => ({ useIrcReadOnlyObservation: mocks.observation, createIrcFixtureReadClient: () => null }));
vi.mock('@fullcalendar/react', () => ({
  default: (props: { resources: { id: string; title: string }[]; events: { id: string; title: string }[] }) => {
    mocks.calendar(props);
    return <div className="fc">{props.resources.map(r => <div key={r.id}>{r.title}</div>)}{props.events.map(e => <div key={e.id}>{e.title}</div>)}</div>;
  },
}));
vi.mock('@fullcalendar/resource-timeline', () => ({ default: () => null }));

const staff = { status: 'ready', items: [{ id: 'S-001', title: '田中 太郎' }, { id: 'S-002', title: '佐藤 花子' }] };
const plans = { status: 'ready', items: [{ id: 101, staffId: 'S-001', title: '公開計画A', start: Date.parse('2026-12-30T00:00:00Z'), end: Date.parse('2026-12-30T01:00:00Z') }] };
const unknown = { status: 'unknown', items: [] };
const renderPage = () => renderWithAppProviders(<IntegratedResourceCalendarPage />);

beforeEach(() => {
  mocks.calendar.mockClear();
  mocks.observation.mockReturnValue({ mode: 'fixture', staff, plans });
});

describe('IntegratedResourceCalendar V0 smoke tests', () => {
  it('renders without crashing', () => { renderPage(); expect(screen.getByTestId('irc-page')).toBeInTheDocument(); });
  it('displays the page title and V0 read-only scope', () => {
    renderPage();
    expect(screen.getByText('統合リソースカレンダー')).toBeInTheDocument();
    expect(screen.getByText('閲覧専用 V0・計画のみ（JST）')).toBeInTheDocument();
  });
  it('explicitly explains unsupported operations and synthetic provenance', () => {
    renderPage();
    expect(screen.getByText(/実績・車両・警告・編集・更新は対象外/)).toBeInTheDocument();
    expect(screen.getByText(/合成検証データ/)).toBeInTheDocument();
  });
  it('renders FullCalendar with two active staff lanes', () => {
    renderPage(); expect(document.querySelector('.fc')).toBeInTheDocument();
    expect(screen.getByText('田中 太郎')).toBeInTheDocument();
    expect(screen.getByText('佐藤 花子')).toBeInTheDocument();
  });
  it('renders only provided plans and complete count', () => {
    renderPage(); expect(screen.getByText('公開計画A')).toBeInTheDocument();
    expect(screen.getByTestId('irc-plan-state')).toHaveTextContent('公開計画 1件（取得完了）');
  });
  it('exposes no editable or selected event callbacks', () => {
    renderPage();
    const props = mocks.calendar.mock.calls.at(-1)?.[0];
    expect(props).toMatchObject({ editable: false, selectable: false, eventStartEditable: false, eventDurationEditable: false, eventResourceEditable: false, timeZone: 'UTC' });
    for (const key of ['eventDrop', 'eventResize', 'eventClick', 'select']) expect(props[key]).toBeUndefined();
  });
  it('preserves lanes while plans are unknown', () => {
    mocks.observation.mockReturnValue({ mode: 'fixture', staff, plans: unknown });
    renderPage();
    expect(screen.getByText('田中 太郎')).toBeInTheDocument();
    expect(screen.getByTestId('irc-plan-state')).toHaveTextContent('予定取得未完了（件数未確認）');
    expect(screen.getByTestId('irc-error-alert')).toBeInTheDocument();
  });
  it('does not display fake empty on staff failure', () => {
    mocks.observation.mockReturnValue({ mode: 'unavailable', staff: unknown, plans: unknown });
    renderPage();
    expect(document.querySelector('.fc')).toBeNull();
    expect(screen.getByTestId('irc-staff-state')).toHaveTextContent('件数未確認');
    expect(screen.getByTestId('irc-plan-state')).toHaveTextContent('件数未確認');
  });
  it('imports types without errors', async () => { expect(await import('@/features/resources/types')).toBeDefined(); });
});
