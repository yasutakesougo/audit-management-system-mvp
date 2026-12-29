/**
 * Users CRUD Integration Test (#342)
 *
 * 目的:
 * - Users CRUD 全体フロー（追加→一覧→編集→契約終了）を統合テストで自動検証
 * - Issue #002 で基本回帰を確保した後、完全なライフサイクルを保証
 *
 * テストシナリオ:
 * 1. ユーザー追加（名前、UserID 自動生成）
 * 2. 一覧表示確認（追加したユーザーが存在）
 * 3. ユーザー編集（名前変更、保存確認）
 * 4. 契約終了（確認ダイアログで承認、レコードは保全）
 *
 * 前提:
 * - bootUsersPage() により環境変数、SharePointスタブ、demoユーザーがセットアップ済み
 * - モック API が安定稼働
 */

import { expect, test } from '@playwright/test';
import { TESTIDS } from '../../src/testids';
import { bootUsersPage } from './_helpers/bootUsersPage.mjs';

test.describe('Users CRUD integration (full lifecycle)', () => {
  test.beforeEach(async ({ page }, testInfo) => {
    // bootUsersPage でモック環境をセットアップ（console errors を CI ログに出す）
    await bootUsersPage(page, {
      route: '/users',
      autoNavigate: true,
    }, testInfo);

  });

  test('full CRUD flow: add → list → edit → delete', async ({ page }) => {
    const testUserName = `統合テスト太郎_${Date.now()}`;
    const editedUserName = `${testUserName}_編集済み`;

    // ========================================
    // Step 1: ユーザー追加
    // ========================================
    const createButton = page.getByRole('tab', { name: /新規利用者登録/i }).or(page.getByRole('button', { name: /新規利用者登録/i })).first();
    await expect(createButton).toBeVisible({ timeout: 10000 });
    await createButton.click();

    // 名前入力
    const nameInput = page.getByLabel(/氏名/i);
    await expect(nameInput).toBeVisible({ timeout: 5000 });
    await nameInput.fill(testUserName);

    // 簡易作成で送信
    const submitButton = page.getByRole('button', { name: /簡易作成/i });
    await expect(submitButton).toBeEnabled({ timeout: 5000 });
    await submitButton.click();

    await page.waitForLoadState('networkidle');

    // ========================================
    // Step 2: 保存された新規行と採番IDを確認
    // ========================================
    const listButton = page.getByRole('tab', { name: /利用者一覧/i }).or(page.getByRole('button', { name: /利用者一覧を表示/i })).first();
    const listTable = page.getByTestId(TESTIDS['users-list-table']);
    await expect(listTable).toBeVisible({ timeout: 10000 });
    await expect(listButton).toBeVisible();
    const activeFilter = page.getByTestId(TESTIDS['users-panel-filter-active']);
    const rowByName = (name: string) =>
      listTable.locator(`[data-testid^="${TESTIDS['users-list-table-row']}-"]`).filter({
        has: page.getByRole('cell', { name, exact: true }),
      });

    // 簡易作成は契約状態を確定しない。利用中のみでは表示されず、
    // 全件表示への切替で実際に保存された行と採番済みIDを確認する。
    await expect(activeFilter).toHaveClass(/MuiChip-filled/);
    await expect(rowByName(testUserName)).toHaveCount(0);
    await activeFilter.click();
    await expect(activeFilter).toHaveClass(/MuiChip-outlined/);
    const userRow = rowByName(testUserName);
    await expect(userRow).toHaveCount(1);
    await expect(userRow).toBeVisible();
    await expect(userRow.getByText('状態未確定', { exact: true })).toBeVisible();
    const userIdCell = userRow.getByRole('cell', { name: /^LOCAL-U-\d+$/ });
    await expect(userIdCell).toHaveCount(1);
    const userId = (await userIdCell.innerText()).trim();
    const sameUserRow = listTable.getByTestId(`${TESTIDS['users-list-table-row']}-${userId}`);
    await expect(sameUserRow).toHaveCount(1);
    await expect(sameUserRow.getByRole('cell', { name: testUserName, exact: true })).toBeVisible();

    // Refresh reads back the repository, rather than relying on optimistic UI.
    await page.getByRole('button', { name: '更新', exact: true }).click();
    await expect(page.getByRole('button', { name: '更新', exact: true })).toBeEnabled();
    await expect(sameUserRow.getByRole('cell', { name: testUserName, exact: true })).toBeVisible();

    // ========================================
    // Step 3: 同じ利用者を編集し利用状態を明示
    // ========================================
    const editButton = sameUserRow.getByRole('button', { name: '編集', exact: true });
    await expect(editButton).toBeVisible({ timeout: 5000 });
    await editButton.click();

    const editDialog = page.getByRole('dialog').filter({ hasText: /利用者情報編集/i });
    await expect(editDialog).toBeVisible({ timeout: 5000 });

    const editNameInput = editDialog.getByRole('textbox', { name: '氏名', exact: true });
    await expect(editNameInput).toHaveValue(testUserName);
    await editNameInput.fill(editedUserName);

    const editFuriganaInput = editDialog.getByRole('textbox', { name: 'ふりがな', exact: true });
    await expect(editFuriganaInput).toBeVisible({ timeout: 5000 });
    await editFuriganaInput.fill('とうごうてすとたろう');

    const usageStatus = editDialog.getByLabel('利用ステータス', { exact: true });
    await usageStatus.selectOption({ label: '利用中' });
    await expect(usageStatus).toHaveValue('利用中');

    const saveButton = editDialog.getByRole('button', { name: '保存', exact: true });
    await expect(saveButton).toBeEnabled();
    await saveButton.click();
    await expect(editDialog).not.toBeVisible({ timeout: 10000 });
    await expect(sameUserRow.getByRole('cell', { name: editedUserName, exact: true })).toBeVisible();
    await expect(sameUserRow.getByRole('cell', { name: userId, exact: true })).toBeVisible();
    await expect(sameUserRow.getByText('利用中', { exact: true })).toBeVisible();
    await expect(rowByName(testUserName)).toHaveCount(0);

    // 利用中を確定した同じ利用者は利用中のみの一覧にも表示される。
    await expect(activeFilter).toHaveClass(/MuiChip-outlined/);
    await activeFilter.click();
    await expect(activeFilter).toHaveClass(/MuiChip-filled/);
    await expect(sameUserRow.getByRole('cell', { name: editedUserName, exact: true })).toBeVisible();

    // ========================================
    // Step 4: 契約終了、削除されず履歴が残ることを確認
    // ========================================
    const terminateButton = sameUserRow.getByRole('button', { name: '契約終了', exact: true });
    await expect(terminateButton).toBeEnabled();
    await terminateButton.click();
    const terminateDialog = page.getByRole('dialog', { name: '契約終了', exact: true });
    await expect(terminateDialog).toBeVisible();
    await expect(terminateDialog.getByText(editedUserName, { exact: false })).toBeVisible();
    await expect(terminateDialog.getByText(/利用者データは削除されません/)).toBeVisible();
    await terminateDialog.getByRole('button', { name: '契約終了にする', exact: true }).click();
    await expect(terminateDialog).not.toBeVisible({ timeout: 10000 });
    await expect(sameUserRow).toHaveCount(0);

    await activeFilter.click();
    await expect(activeFilter).toHaveClass(/MuiChip-outlined/);
    await expect(sameUserRow).toHaveCount(1);
    await expect(sameUserRow.getByRole('cell', { name: editedUserName, exact: true })).toBeVisible();
    await expect(sameUserRow.getByRole('cell', { name: userId, exact: true })).toBeVisible();
    await expect(sameUserRow.getByText('終了', { exact: true })).toBeVisible();
    await expect(sameUserRow.getByRole('button', { name: '編集', exact: true })).toBeDisabled();
    await expect(sameUserRow.getByRole('button', { name: '契約終了', exact: true })).toBeDisabled();
    await page.getByRole('button', { name: '更新', exact: true }).click();
    await expect(page.getByRole('button', { name: '更新', exact: true })).toBeEnabled();
    await expect(sameUserRow.getByText('終了', { exact: true })).toBeVisible();
    await activeFilter.click();
    await expect(activeFilter).toHaveClass(/MuiChip-filled/);
    await expect(sameUserRow).toHaveCount(0);
  });

  test.skip('edit cancellation does not persist changes', async ({ page }) => {
    const testUserName = `キャンセルテスト_${Date.now()}`;
    const attemptedEditName = `${testUserName}_キャンセル済み`;

    // ========================================
    // Step 1: ユーザー追加
    // ========================================
    const createButton = page.getByRole('tab', { name: /新規利用者登録/i }).or(page.getByRole('button', { name: /新規利用者登録/i })).first();
    await createButton.click();

    const nameInput = page.getByLabel(/氏名/i);
    await nameInput.fill(testUserName);

    const submitButton = page.getByRole('button', { name: /簡易作成/i });
    await expect(submitButton).toBeEnabled({ timeout: 5000 });
    await submitButton.click();

    await page.waitForLoadState('networkidle');

    // Navigate to list
    const listButton = page.getByRole('tab', { name: /利用者一覧/i }).or(page.getByRole('button', { name: /利用者一覧を表示/i })).first();
    const isListButtonVisible = await listButton.isVisible({ timeout: 2000 }).catch(() => false);
    if (isListButtonVisible) {
      await listButton.click();
      await page.waitForLoadState('networkidle');
    }

    await expect(page.getByText(testUserName)).toBeVisible({ timeout: 10000 });

    // ========================================
    // Step 2: 編集開始→キャンセル
    // ========================================
    const userRow = page.locator('tr', { has: page.getByText(testUserName) });
    const editButton = userRow.getByRole('button', { name: /編集/i });
    await editButton.click();

    const editDialog = page.locator('[role="dialog"]').filter({ hasText: /利用者情報編集/i });
    await expect(editDialog).toBeVisible({ timeout: 5000 });

    // 名前を変更（保存しない）
    const editNameInput = editDialog.getByRole('textbox', { name: '氏名', exact: true });
    await editNameInput.clear();
    await editNameInput.fill(attemptedEditName);

    // キャンセルボタンをクリック
    const cancelButton = editDialog.getByRole('button', { name: '閉じる', exact: true });
    await expect(cancelButton).toBeVisible({ timeout: 5000 });
    await cancelButton.click();

    // 未保存の変更確認ダイアログが表示される場合があるので、「破棄」ボタンをクリック
    const confirmDialog = page.locator('[role="dialog"]').filter({ hasText: /未保存の変更があります/i });
    const isConfirmDialogVisible = await confirmDialog.isVisible({ timeout: 2000 }).catch(() => false);
    if (isConfirmDialogVisible) {
      const discardButton = confirmDialog.getByRole('button', { name: /破棄|はい/i });
      await discardButton.click();
    }

    // ダイアログが閉じるまで待機
    await expect(editDialog).not.toBeVisible({ timeout: 10000 });
    await page.waitForLoadState('networkidle');

    // ========================================
    // Step 3: 変更が保存されていないことを確認
    // ========================================
    // 元の名前が残っていることを確認
    await expect(page.getByText(testUserName)).toBeVisible({ timeout: 5000 });
    // 変更しようとした名前が表示されていないことを確認
    await expect(page.getByText(attemptedEditName)).not.toBeVisible({ timeout: 2000 });
  });
});
