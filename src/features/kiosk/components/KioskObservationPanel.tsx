import React from 'react';
import { Box, Button, Chip, Paper, Stack, TextField, Typography } from '@mui/material';
import { ACTION_CHIPS, MOOD_CHIPS, RESULT_CHIPS } from './kioskProcedureDetailHelpers';

export interface KioskObservationPanelProps {
  selectedMood: string;
  selectedAction: string;
  selectedResult: string;
  textMemo: string;
  isObservationInputBlocked: boolean;
  isCompleted: boolean;
  isSaving: boolean;
  isDeleting: boolean;
  isRecordMutationBlocked: boolean;
  isAbsent: boolean;
  onUpdateFields: (patch: { mood?: string; action?: string; result?: string; memo?: string }) => void;
  onRequestRevert: () => void;
  onNavigateBack: () => void;
  onSave: () => void;
}

export const KioskObservationPanel: React.FC<KioskObservationPanelProps> = React.memo(({
  selectedMood,
  selectedAction,
  selectedResult,
  textMemo,
  isObservationInputBlocked,
  isCompleted,
  isSaving,
  isDeleting,
  isRecordMutationBlocked,
  isAbsent,
  onUpdateFields,
  onRequestRevert,
  onNavigateBack,
  onSave,
}) => (
  <Paper
    elevation={0}
    sx={{
      p: 4,
      mb: 4,
      borderRadius: 6,
      border: '2px solid',
      borderColor: 'warning.light',
      bgcolor: 'warning.lighter',
    }}
    data-testid="kiosk-observation-panel"
  >
    <Typography variant="h5" color="primary.main" sx={{ mb: 3, fontWeight: 'bold', display: 'flex', alignItems: 'center' }}>
      <Box sx={{ width: 8, height: 24, bgcolor: 'primary.main', mr: 2, borderRadius: 1 }} />
      手順記録の作成
    </Typography>

    <Stack spacing={4}>
      {/* 1. 本人の様子 */}
      <Box>
        <Typography variant="h6" sx={{ fontWeight: 'bold', mb: 1.5, color: 'text.secondary' }}>
          本人の様子
        </Typography>
        <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
          {MOOD_CHIPS.map((chip) => {
            const active = selectedMood === chip;
            return (
              <Chip
                key={chip}
                label={chip}
                onClick={() => onUpdateFields({ mood: active ? '' : chip })}
                disabled={isObservationInputBlocked}
                color={active ? 'warning' : 'default'}
                variant={active ? 'filled' : 'outlined'}
                sx={{ fontSize: '1.1rem', py: 2.5, px: 1, borderRadius: 3, fontWeight: active ? 'bold' : 'normal' }}
                data-testid={`mood-chip-${chip}`}
              />
            );
          })}
        </Stack>
      </Box>

      {/* 2. 支援者の対応 */}
      <Box>
        <Typography variant="h6" sx={{ fontWeight: 'bold', mb: 1.5, color: 'text.secondary' }}>
          支援者の対応
        </Typography>
        <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
          {ACTION_CHIPS.map((chip) => {
            const active = selectedAction === chip;
            return (
              <Chip
                key={chip}
                label={chip}
                onClick={() => onUpdateFields({ action: active ? '' : chip })}
                disabled={isObservationInputBlocked}
                color={active ? 'warning' : 'default'}
                variant={active ? 'filled' : 'outlined'}
                sx={{ fontSize: '1.1rem', py: 2.5, px: 1, borderRadius: 3, fontWeight: active ? 'bold' : 'normal' }}
                data-testid={`action-chip-${chip}`}
              />
            );
          })}
        </Stack>
      </Box>

      {/* 3. 変化 */}
      <Box>
        <Typography variant="h6" sx={{ fontWeight: 'bold', mb: 1.5, color: 'text.secondary' }}>
          変化
        </Typography>
        <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
          {RESULT_CHIPS.map((chip) => {
            const active = selectedResult === chip;
            return (
              <Chip
                key={chip}
                label={chip}
                onClick={() => onUpdateFields({ result: active ? '' : chip })}
                disabled={isObservationInputBlocked}
                color={active ? 'warning' : 'default'}
                variant={active ? 'filled' : 'outlined'}
                sx={{ fontSize: '1.1rem', py: 2.5, px: 1, borderRadius: 3, fontWeight: active ? 'bold' : 'normal' }}
                data-testid={`result-chip-${chip}`}
              />
            );
          })}
        </Stack>
      </Box>

      {/* 4. メモ */}
      <Box>
        <Typography variant="h6" sx={{ fontWeight: 'bold', mb: 1.5, color: 'text.secondary' }}>
          メモ (自由記述)
        </Typography>
        <TextField
          fullWidth
          multiline
          rows={3}
          variant="outlined"
          placeholder="様子や対応について、その他の補足事項があれば入力してください"
          value={textMemo}
          onChange={(e) => onUpdateFields({ memo: e.target.value })}
          disabled={isObservationInputBlocked}
          sx={{
            bgcolor: 'background.paper',
            borderRadius: 3,
            '& .MuiOutlinedInput-root': {
              borderRadius: 3,
            },
          }}
          inputProps={{ 'data-testid': 'kiosk-observation-memo' }}
        />
      </Box>

      {/* 操作ボタン */}
      <Stack direction="row" spacing={2} justifyContent="flex-end" sx={{ pt: 2 }}>
        {isCompleted && (
          <Button
            variant="outlined"
            color="error"
            onClick={onRequestRevert}
            sx={{ py: 1.5, px: 3, borderRadius: 3, fontSize: '1.1rem', mr: 'auto' }}
            disabled={isSaving || isDeleting || isRecordMutationBlocked || isAbsent}
            data-testid="kiosk-observation-revert"
          >
            記録を取り消す
          </Button>
        )}
        <Button
          variant="outlined"
          color="inherit"
          onClick={onNavigateBack}
          sx={{ py: 1.5, px: 3, borderRadius: 3, fontSize: '1.1rem' }}
          disabled={isSaving || isDeleting}
        >
          一覧に戻る
        </Button>
        <Button
          variant="contained"
          color="primary"
          onClick={onSave}
          sx={{ py: 1.5, px: 4, borderRadius: 3, fontSize: '1.1rem', fontWeight: 'bold' }}
          disabled={isSaving || isDeleting || isRecordMutationBlocked || isAbsent}
          data-testid="kiosk-observation-submit"
        >
          記録を保存する
        </Button>
      </Stack>
    </Stack>
  </Paper>
));

KioskObservationPanel.displayName = 'KioskObservationPanel';
