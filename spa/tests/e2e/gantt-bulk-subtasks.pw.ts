import { expect, test, type Page } from '@playwright/test';
import { setupMockApp } from './support/mockApp';

const bulkData = {
  tasks: [
    {
      id: 501,
      subject: 'I-P1-PARENT',
      project_id: 2,
      project_name: 'P1',
      start_date: '2026-02-01',
      due_date: '2026-02-10',
      ratio_done: 20,
      status_id: 1,
      status_name: 'New',
      assigned_to_id: 10,
      assigned_to_name: 'Jane Doe',
      lock_version: 1,
      editable: true,
      display_order: 0,
    },
    {
      id: 502,
      subject: 'Hidden parent',
      project_id: 2,
      project_name: 'P1',
      start_date: '2026-02-11',
      due_date: '2026-02-12',
      ratio_done: 0,
      status_id: 3,
      status_name: 'Closed',
      assigned_to_id: 10,
      assigned_to_name: 'Jane Doe',
      lock_version: 1,
      editable: true,
      display_order: 1,
    },
  ],
  relations: [],
  versions: [],
  statuses: [
    { id: 1, name: 'New', is_closed: false },
    { id: 3, name: 'Closed', is_closed: true },
  ],
  project: { id: 1, name: 'P0' },
  permissions: { editable: true, viewable: true },
};

const routeIssueEditFrame = async (page: Page, issueId: number) => {
  await page.route(`**/issues/${issueId}/edit`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: `<html><body><form id="issue-form" action="/issues/${issueId}" method="get"><input type="submit" value="Save"></form></body></html>`,
    });
  });
  await page.route(`**/issues/${issueId}`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: `<html><body><h1>Issue ${issueId}</h1></body></html>`,
    });
  });
};

const openContextMenu = async (page: Page, taskId: number) => {
  const row = page.getByTestId(`task-row-${taskId}`);
  const box = await row.boundingBox();
  expect(box).toBeTruthy();
  await row.dispatchEvent('contextmenu', {
    clientX: box!.x + 24,
    clientY: box!.y + 12,
    button: 2,
    buttons: 2,
  });
};

test('bulk creates subtasks for a visible parent issue', async ({ page }) => {
  const bulkPayloads: unknown[] = [];
  await routeIssueEditFrame(page, 501);
  await setupMockApp(page, {
    mockData: bulkData,
    onBulkCreateSubtasks: (payload) => bulkPayloads.push(payload),
  });
  await page.goto('/');
  await page.getByTestId('cell-501-subject').waitFor({ state: 'visible' });

  await openContextMenu(page, 501);
  await page.getByTestId('context-menu-edit-task').click();
  await expect(page.getByTestId('issue-dialog-header')).toBeVisible();
  await page.getByText('Bulk Ticket Creation').click();
  await page.getByTestId('bulk-subtask-subjects').fill('Subtask A\nSubtask B');
  await page.getByTestId('issue-dialog-footer').getByRole('button', { name: 'Save' }).click();

  await expect.poll(() => bulkPayloads.length).toBe(1);
  expect(bulkPayloads[0]).toEqual({
    client_operation_id: expect.stringMatching(/^mutation:/),
    parent_issue_id: 501,
    operation_issue_ids: [501],
    subjects: ['Subtask A', 'Subtask B'],
  });
});

test('does not show bulk create entry point for a parent outside the current view', async ({ page }) => {
  await setupMockApp(page, {
    mockData: { ...bulkData, initial_state: { selectedStatusIds: [1] } },
    failBulkCreateWhenParentHidden: true,
  });
  await page.goto('/?status_ids[]=1');
  await page.getByTestId('cell-501-subject').waitFor({ state: 'visible' });

  await expect(page.getByText('Hidden parent')).toHaveCount(0);
  await expect(page.getByTestId('task-row-502')).toHaveCount(0);
});

test('switches from text to table mode preserving subjects and sends per-row tracker_id', async ({ page }) => {
  const bulkPayloads: unknown[] = [];
  await routeIssueEditFrame(page, 501);
  await setupMockApp(page, {
    mockData: bulkData,
    subtaskTrackers: [
      { id: 1, name: 'Task' },
      { id: 2, name: 'Bug' },
    ],
    onBulkCreateSubtasks: (payload) => bulkPayloads.push(payload),
  });
  await page.goto('/');
  await page.getByTestId('cell-501-subject').waitFor({ state: 'visible' });

  await openContextMenu(page, 501);
  await page.getByTestId('context-menu-edit-task').click();
  await page.getByText('Bulk Ticket Creation').click();
  await page.getByTestId('bulk-subtask-subjects').fill('First row\nSecond row');
  await page.getByRole('button', { name: 'Table input' }).click();

  await expect(page.getByTestId('bulk-subtask-table')).toBeVisible();
  await expect(page.getByLabel('Subject 1')).toHaveValue('First row');
  await expect(page.getByLabel('Subject 2')).toHaveValue('Second row');
  await page.getByLabel('Tracker 2').selectOption('2');

  await page.getByTestId('issue-dialog-footer').getByRole('button', { name: 'Save' }).click();
  await expect.poll(() => bulkPayloads.length).toBe(1);
  expect((bulkPayloads[0] as { subtasks?: unknown }).subtasks).toEqual([
    { subject: 'First row' },
    { subject: 'Second row', tracker_id: 2 },
  ]);
});

test('does not send bulk create request for whitespace-only subjects', async ({ page }) => {
  const bulkPayloads: unknown[] = [];
  await routeIssueEditFrame(page, 501);
  await setupMockApp(page, {
    mockData: bulkData,
    onBulkCreateSubtasks: (payload) => bulkPayloads.push(payload),
  });
  await page.goto('/');
  await page.getByTestId('cell-501-subject').waitFor({ state: 'visible' });

  await openContextMenu(page, 501);
  await page.getByTestId('context-menu-edit-task').click();
  await page.getByText('Bulk Ticket Creation').click();
  await page.getByTestId('bulk-subtask-subjects').fill('   \n  ');
  await page.getByTestId('issue-dialog-footer').getByRole('button', { name: 'Save' }).click();

  await expect(page.getByTestId('bulk-subtask-subjects')).toBeVisible();
  expect(bulkPayloads).toHaveLength(0);
});

test('shows row error notification and preserves entered subjects on bulk create failure', async ({ page }) => {
  await routeIssueEditFrame(page, 501);
  await setupMockApp(page, {
    mockData: bulkData,
    bulkCreateSubtasksResponse: () => ({
      status: 200,
      body: {
        status: 'ok',
        success_count: 0,
        fail_count: 1,
        results: [
          { status: 'error', subject: 'Bad child', errors: ['Subject is invalid for tracker'] },
        ],
      },
    }),
  });
  await page.goto('/');
  await page.getByTestId('cell-501-subject').waitFor({ state: 'visible' });

  await openContextMenu(page, 501);
  await page.getByTestId('context-menu-edit-task').click();
  await page.getByText('Bulk Ticket Creation').click();
  await page.getByTestId('bulk-subtask-subjects').fill('Bad child');
  await page.getByTestId('issue-dialog-footer').getByRole('button', { name: 'Save' }).click();

  await expect(page.getByText('Subject is invalid for tracker')).toBeVisible();
  await expect(page.getByTestId('bulk-subtask-subjects')).toHaveValue('Bad child');
});
