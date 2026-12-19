import { expect, test, type Locator } from '@playwright/test';
import { defaultMockData, setupMockApp, waitForInitialRender } from './support/mockApp';

const dispatchCellDoubleClick = async (cell: Locator) => {
  await cell.evaluate((element) => element.dispatchEvent(new MouseEvent('dblclick', {
    bubbles: true,
    cancelable: true,
    view: window,
  })));
};

test('cancels inline edit on Escape without PATCH and saves on selection', async ({ page }) => {
  const patches: unknown[] = [];
  await setupMockApp(page, {
    preferences: { autoSave: true },
    onPatchTask: (payload) => patches.push(payload),
  });
  await waitForInitialRender(page);

  await dispatchCellDoubleClick(page.getByTestId('cell-101-status'));
  const select = page.getByTestId('cell-101-status').getByRole('combobox');
  await expect(select).toBeVisible();
  await select.focus();
  await select.press('Escape');
  await expect(select).toHaveCount(0);
  expect(patches).toHaveLength(0);
  await expect(page.getByTestId('cell-101-status')).toContainText('New');

  await dispatchCellDoubleClick(page.getByTestId('cell-101-status'));
  const editSelect = page.getByTestId('cell-101-status').getByRole('combobox');
  const patchPromise = page.waitForResponse(
    (res) => res.url().includes('/tasks/101.json') && res.request().method() === 'PATCH',
  );
  await editSelect.selectOption({ label: 'Closed' });
  const patchRes = await patchPromise;
  expect(patchRes.status()).toBe(200);
  expect(patches).toHaveLength(1);
  expect((patches[0] as { task?: { status_id?: number } }).task?.status_id).toBe(3);
  await expect(page.getByTestId('cell-101-status')).toContainText('Closed');
});

test('stages edits when Auto Save is OFF, supports discard, and persists on manual Save', async ({ page }) => {
  const patches: unknown[] = [];
  await setupMockApp(page, {
    preferences: { autoSave: false },
    onPatchTask: (payload) => patches.push(payload),
  });
  await waitForInitialRender(page);

  await dispatchCellDoubleClick(page.getByTestId('cell-101-status'));
  await page.getByTestId('cell-101-status').getByRole('combobox').selectOption({ label: 'Closed' });

  await expect(page.getByTestId('manual-save-button')).toBeVisible();
  await expect(page.getByTestId('discard-manual-changes-button')).toBeVisible();
  await expect(page.getByTestId('cell-101-status')).toContainText('Closed');
  expect(patches).toHaveLength(0);

  await page.getByTestId('discard-manual-changes-button').click();
  await expect(page.getByTestId('cell-101-status')).toContainText('New');
  expect(patches).toHaveLength(0);

  await dispatchCellDoubleClick(page.getByTestId('cell-101-status'));
  await page.getByTestId('cell-101-status').getByRole('combobox').selectOption({ label: 'Closed' });

  const patchPromise = page.waitForResponse(
    (res) => res.url().includes('/tasks/101.json') && res.request().method() === 'PATCH',
  );
  await page.getByTestId('manual-save-button').click();
  await patchPromise;

  expect(patches).toHaveLength(1);
  expect((patches[0] as { task?: { status_id?: number } }).task?.status_id).toBe(3);
});

test('unsets parent and deletes task through context menu', async ({ page }) => {
  const patches: unknown[] = [];
  const deletedIds: string[] = [];
  await setupMockApp(page, {
    preferences: { autoSave: true },
    onPatchTask: (payload) => patches.push(payload),
    onDeleteTask: (taskId) => deletedIds.push(taskId),
  });
  await waitForInitialRender(page);

  const row102 = page.getByTestId('task-row-102');
  const box = await row102.boundingBox();
  expect(box).not.toBeNull();

  const patchPromise = page.waitForResponse(
    (res) => res.url().includes('/tasks/102.json') && res.request().method() === 'PATCH',
  );
  await row102.dispatchEvent('contextmenu', { clientX: box!.x + 24, clientY: box!.y + 12, button: 2, buttons: 2 });
  await page.getByTestId('context-menu-unset-parent').click();
  await patchPromise;
  const parentValue = (patches[0] as { task?: Record<string, unknown> }).task?.parent_issue_id;
  expect(parentValue === null || parentValue === '').toBe(true);

  const boxAfterUnset = await row102.boundingBox();
  expect(boxAfterUnset).not.toBeNull();
  page.once('dialog', (dialog) => dialog.accept());
  const deletePromise = page.waitForResponse(
    (res) => res.url().includes('/tasks/102.json') && res.request().method() === 'DELETE',
  );
  await row102.dispatchEvent('contextmenu', { clientX: boxAfterUnset!.x + 24, clientY: boxAfterUnset!.y + 12, button: 2, buttons: 2 });
  await page.getByRole('menu').getByText('Delete').click();
  await deletePromise;
  expect(deletedIds).toEqual(['102']);
  await expect(page.getByTestId('task-row-102')).toHaveCount(0);
});

test('does not open inline editors for read-only tasks', async ({ page }) => {
  await setupMockApp(page, {
    mockData: {
      ...defaultMockData,
      permissions: { editable: false, viewable: true },
      tasks: defaultMockData.tasks.map((task) => ({ ...task, editable: false })),
    },
  });
  await waitForInitialRender(page);

  await dispatchCellDoubleClick(page.getByTestId('cell-101-status'));
  await expect(page.getByTestId('cell-101-status').getByRole('combobox')).toHaveCount(0);
  await dispatchCellDoubleClick(page.getByTestId('cell-101-ratioDone'));
  await expect(page.getByTestId('cell-101-ratioDone').getByRole('spinbutton')).toHaveCount(0);
});

test('supports Ctrl multi-select and Shift range select across visible rows', async ({ page }) => {
  await setupMockApp(page);
  await waitForInitialRender(page);

  await page.getByTestId('task-row-101').dispatchEvent('click');
  await expect(page.getByTestId('task-row-101')).toHaveClass(/is-selected/);

  await page.getByTestId('task-row-201').evaluate((el) => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true }));
  });
  await expect(page.getByTestId('task-row-101')).toHaveClass(/is-selected/);
  await expect(page.getByTestId('task-row-201')).toHaveClass(/is-selected/);
  await expect(page.getByTestId('task-row-102')).not.toHaveClass(/is-selected/);

  await page.getByTestId('task-row-101').dispatchEvent('click');
  await page.getByTestId('task-row-201').evaluate((el) => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: true }));
  });
  await expect(page.getByTestId('task-row-101')).toHaveClass(/is-selected/);
  await expect(page.getByTestId('task-row-102')).toHaveClass(/is-selected/);
  await expect(page.getByTestId('task-row-201')).toHaveClass(/is-selected/);
});
