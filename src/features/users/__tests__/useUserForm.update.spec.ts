import { act, renderHook } from '@testing-library/react';
import type { FormEvent } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { DEMO_USERS } from '../constants';
import { useUserForm } from '../useUserForm';

const repo = vi.hoisted(() => ({ update: vi.fn(), create: vi.fn() }));
vi.mock('../repositoryFactory', () => ({ useUserRepository: () => repo }));
vi.mock('../store', () => ({ useUsersStore: () => ({ load: vi.fn() }) }));

const user = DEMO_USERS[0];
const saved = { ...user, Furigana: 'こうしん', Modified: '2026-03-25' };
beforeEach(() => { vi.resetAllMocks(); });

function setup() {
  const onSuccess = vi.fn();
  const onDone = vi.fn();
  const { result } = renderHook(() => useUserForm(user, 'update', { onSuccess, onDone }));
  const edit = (kana: string) => act(() => result.current.setField('Furigana', kana));
  const submit = () => act(async () => {
    await result.current.handleSubmit({ preventDefault: vi.fn() } as unknown as FormEvent<HTMLFormElement>);
  });
  return { result, edit, submit, onSuccess, onDone };
}

it('delivers the repository result once after an explicit retry, retaining failed edits', async () => {
  const { result, edit, submit, onSuccess, onDone } = setup();
  repo.update.mockRejectedValueOnce(new Error('conflict')).mockResolvedValueOnce(saved);
  edit('');
  await submit();
  expect(result.current.errors.furigana).toBeTruthy();
  expect(repo.update).not.toHaveBeenCalled();
  edit(saved.Furigana);
  await submit();
  expect(repo.update).toHaveBeenCalledTimes(1);
  expect(result.current.values.Furigana).toBe(saved.Furigana);
  expect(result.current.message?.type).toBe('error');
  expect(result.current.isSaving).toBe(false);
  expect(onSuccess).not.toHaveBeenCalled();
  expect(onDone).not.toHaveBeenCalled();
  await submit();
  expect(repo.update).toHaveBeenCalledTimes(2);
  expect(repo.update).toHaveBeenLastCalledWith(user.Id, expect.objectContaining({ Furigana: saved.Furigana }));
  expect(repo.create).not.toHaveBeenCalled();
  for (const notify of [onSuccess, onDone]) {
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0][0]).toBe(saved);
  }
});

it('does not report a failed save or resend if a parent callback throws', async () => {
  const { result, edit, submit, onSuccess, onDone } = setup();
  repo.update.mockResolvedValue(saved);
  onSuccess.mockImplementation(() => { throw new Error('view failed'); });
  edit(saved.Furigana);
  await submit();
  expect(repo.update).toHaveBeenCalledTimes(1);
  expect(onSuccess).toHaveBeenCalledTimes(1);
  expect(onDone).toHaveBeenCalledTimes(1);
  expect(result.current.message?.type).toBe('success');
  expect(result.current.isSaving).toBe(false);
});
