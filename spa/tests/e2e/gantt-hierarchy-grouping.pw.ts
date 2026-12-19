import { expect, test } from '@playwright/test';
import { defaultMockData, setupMockApp, waitForInitialRender } from './support/mockApp';

const hierarchyData = {
  ...defaultMockData,
  tasks: [
    ...defaultMockData.tasks,
    {
      id: 202,
      subject: 'Unassigned follow-up',
      project_id: 2,
      project_name: 'Beta',
      start_date: '2026-02-10',
      due_date: '2026-02-20',
      ratio_done: 0,
      tracker_id: 1,
      status_id: 1,
      status_name: 'New',
      lock_version: 1,
      editable: true,
      can_log_time: true,
      display_order: 3,
    },
  ],
};

test('collapses and re-expands a parent task row', async ({ page }) => {
  await setupMockApp(page, { mockData: hierarchyData });
  await waitForInitialRender(page);

  await expect(page.getByTestId('task-row-102')).toBeVisible();

  await page.getByTestId('task-row-101').getByRole('button', { name: 'Collapse' }).dispatchEvent('click');
  await expect(page.getByTestId('task-row-102')).toHaveCount(0);

  await page.getByTestId('task-row-101').getByRole('button', { name: 'Expand' }).dispatchEvent('click');
  await expect(page.getByTestId('task-row-102')).toBeVisible();
});

test('collapses all and expands all parent rows from the sidebar header', async ({ page }) => {
  await setupMockApp(page, { mockData: hierarchyData });
  await waitForInitialRender(page);

  await expect(page.getByTestId('task-row-102')).toBeVisible();

  await page.getByTestId('sidebar-header-subject').getByRole('button', { name: 'Collapse All' }).dispatchEvent('click');
  await expect(page.getByTestId('task-row-102')).toHaveCount(0);

  await page.getByTestId('sidebar-header-subject').getByRole('button', { name: 'Expand All' }).dispatchEvent('click');
  await expect(page.getByTestId('task-row-102')).toBeVisible();
  await expect(page.getByTestId('sidebar-header-subject').getByRole('button', { name: 'Collapse All' })).toBeVisible();
});

test('groups by project and switches exclusively to grouping by assignee including unassigned', async ({ page }) => {
  await setupMockApp(page, { mockData: hierarchyData });
  await waitForInitialRender(page);

  await page.getByTestId('project-filter-menu-button').click();
  await page.getByTestId('project-menu').getByLabel('Group by project').check();

  const headers = page.getByTestId('sidebar-body').locator('.project-header-row');
  await expect(headers).toHaveCount(2);
  await expect(headers.nth(0)).toContainText('Alpha');
  await expect(headers.nth(1)).toContainText('Beta');

  await page.getByTitle('Assignee').click();
  await page.getByLabel('Group by Assignee').check();

  await expect(headers.filter({ hasText: 'Jane Doe' })).toHaveCount(1);
  await expect(headers.filter({ hasText: 'Unassigned' })).toHaveCount(1);

  await page.getByTestId('project-filter-menu-button').click();
  await expect(page.getByTestId('project-menu').getByLabel('Group by project')).not.toBeChecked();
});

test('toggles a column off in column menu and persists visibility across reload', async ({ page }) => {
  await setupMockApp(page, { mockData: hierarchyData });
  await waitForInitialRender(page);

  await expect(page.getByTestId('sidebar-header-status')).toBeVisible();
  await page.getByTestId('column-menu-button').click();
  await page.getByTestId('column-menu').getByRole('checkbox', { name: 'Status' }).uncheck();
  await expect(page.getByTestId('sidebar-header-status')).toHaveCount(0);

  await page.reload();
  await page.getByTestId('cell-101-subject').waitFor({ state: 'visible' });
  await expect(page.getByTestId('sidebar-header-status')).toHaveCount(0);
});

test('sorts tasks ascending and descending when clicking a sortable sidebar header', async ({ page }) => {
  const flatData = {
    ...hierarchyData,
    tasks: hierarchyData.tasks.map((task) => ({ ...task, parent_id: undefined })),
  };
  await setupMockApp(page, { mockData: flatData });
  await waitForInitialRender(page);

  const firstRowText = () => page.getByTestId('sidebar-body').getByTestId(/^task-row-/).first().innerText();

  await page.getByTestId('sidebar-header-subject').click();
  await expect.poll(firstRowText).toContain('Fix login flow');

  await page.getByTestId('sidebar-header-subject').click();
  await expect.poll(firstRowText).toContain('Unassigned follow-up');
});
