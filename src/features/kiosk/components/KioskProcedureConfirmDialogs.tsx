import React from 'react';
import { Button, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle } from '@mui/material';

export interface KioskProcedureConfirmDialogsProps {
  deleteDialogOpen: boolean;
  isDeleting: boolean;
  isSaving: boolean;
  isRecordMutationBlocked: boolean;
  isAbsent: boolean;
  hasResolvedUserId: boolean;
  onCloseDeleteDialog: () => void;
  onConfirmDelete: () => void;
  isDiscardDialogOpen: boolean;
  onCloseDiscardDialog: () => void;
  onConfirmDiscard: () => void;
}

export const KioskProcedureConfirmDialogs: React.FC<KioskProcedureConfirmDialogsProps> = React.memo(({
  deleteDialogOpen,
  isDeleting,
  isSaving,
  isRecordMutationBlocked,
  isAbsent,
  hasResolvedUserId,
  onCloseDeleteDialog,
  onConfirmDelete,
  isDiscardDialogOpen,
  onCloseDiscardDialog,
  onConfirmDiscard,
}) => (
  <>
    {/* 削除確認ダイアログ */}
    <Dialog
      open={deleteDialogOpen}
      onClose={() => !isDeleting && onCloseDeleteDialog()}
      aria-labelledby="delete-dialog-title"
      aria-describedby="delete-dialog-description"
      PaperProps={{
        sx: { borderRadius: 4, p: 2 },
      }}
    >
      <DialogTitle id="delete-dialog-title" sx={{ fontWeight: 'bold', fontSize: '1.3rem' }}>
        記録を取り消しますか？
      </DialogTitle>
      <DialogContent>
        <DialogContentText id="delete-dialog-description" sx={{ fontSize: '1.1rem', color: 'text.primary' }}>
          この手順の実施記録とメモを完全に削除し、未実施の状態に戻します。この操作は取り消せません。
        </DialogContentText>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2, gap: 1 }}>
        <Button
          variant="outlined"
          color="secondary"
          onClick={onCloseDeleteDialog}
          disabled={isDeleting}
          sx={{ borderRadius: 3, px: 3 }}
        >
          キャンセル
        </Button>
        <Button
          variant="contained"
          color="error"
          onClick={onConfirmDelete}
          disabled={isDeleting || isSaving || isRecordMutationBlocked || isAbsent || !hasResolvedUserId}
          sx={{ borderRadius: 3, px: 3, fontWeight: 'bold' }}
          autoFocus
          data-testid="kiosk-observation-revert-confirm"
        >
          {isDeleting ? '取り消し中...' : '取り消す'}
        </Button>
      </DialogActions>
    </Dialog>

    {/* 下書き破棄確認ダイアログ */}
    <Dialog
      open={isDiscardDialogOpen}
      onClose={onCloseDiscardDialog}
      aria-labelledby="discard-dialog-title"
      aria-describedby="discard-dialog-description"
      PaperProps={{
        sx: { borderRadius: 4, p: 2 },
      }}
      data-testid="kiosk-discard-draft-dialog"
    >
      <DialogTitle id="discard-dialog-title" sx={{ fontWeight: 'bold', fontSize: '1.3rem' }}>
        下書きを破棄して戻りますか？
      </DialogTitle>
      <DialogContent>
        <DialogContentText id="discard-dialog-description" sx={{ fontSize: '1.1rem', color: 'text.primary' }}>
          最新の実施記録を確認できないため、保存・取消ができません。入力中の下書き（観察記録・メモ）を破棄して一覧画面に戻りますか？この操作は取り消せません。
        </DialogContentText>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2, gap: 1 }}>
        <Button
          variant="outlined"
          color="secondary"
          onClick={onCloseDiscardDialog}
          sx={{ borderRadius: 3, px: 3 }}
          data-testid="kiosk-discard-dialog-cancel"
        >
          編集を続ける
        </Button>
        <Button
          variant="contained"
          color="error"
          onClick={onConfirmDiscard}
          sx={{ borderRadius: 3, px: 3, fontWeight: 'bold' }}
          autoFocus
          data-testid="kiosk-discard-dialog-confirm"
        >
          下書きを破棄して戻る
        </Button>
      </DialogActions>
    </Dialog>
  </>
));

KioskProcedureConfirmDialogs.displayName = 'KioskProcedureConfirmDialogs';
