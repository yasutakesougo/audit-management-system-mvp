import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { AppShellV2 } from './AppShellV2';

it.each([undefined, 'custom-main'])('skips navigation into main with mainId %s', async (mainId) => {
  const user = userEvent.setup();
  render(
    <AppShellV2 mainId={mainId} header={<button>ヘッダー</button>}>
      <button>本文の操作</button>
    </AppShellV2>,
  );

  const main = screen.getByRole('main');
  const link = screen.getByRole('link', { name: 'メインコンテンツへ移動' });
  expect(main.id).toBe(mainId ?? 'app-main-content');
  expect(link).toHaveAttribute('href', `#${main.id}`);
  expect(document.querySelectorAll(`#${main.id}`)).toHaveLength(1);

  await user.tab();
  expect(link).toHaveFocus();
  await user.keyboard('{Enter}');
  expect(main).toHaveFocus();
  await user.tab();
  expect(screen.getByRole('button', { name: '本文の操作' })).toHaveFocus();
});
