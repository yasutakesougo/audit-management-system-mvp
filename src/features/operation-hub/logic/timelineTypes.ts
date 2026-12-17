export type TimelineEvent = {
  id: string;
  label: string;
  detail?: string;
  start: Date;
  end: Date;
  color: string;
  conflict?: boolean;
};

export type TimelineResource = {
  id: string;
  name: string;
  employmentType: '常勤' | '非常勤' | '施設長' | 'その他';
  groupLabel: string;
  events: TimelineEvent[];
};

export type TimelineData = {
  start: Date;
  end: Date;
  slotMinutes: number;
  resources: TimelineResource[];
};

export const CATEGORY_COLORS: Record<string, string> = {
  '生活介護': '#0078D4',
  '一時ケア': '#107C10',
  'ショートステイ': '#D83B01',
  '送迎': '#B146C2',
  '来客': '#5C2D91',
  'イベント': '#B146C2',
};

export const ACCENT_FALLBACK = '#605E5C';

export const parseIso = (iso?: string | null): Date | null => {
  if (!iso) return null;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
};
