import { expect, test, type Page } from '@playwright/test';
import { setupMockApp } from './support/mockApp';

// 2026-02-02 (Mon) to 2026-02-03 (Tue) = 2 working days
// Task 101: 20h / 2d = 10h/d -> exceeds default 8h threshold (planned overload)
// Task 102: 16h / 2d = 8h/d -> equal to 8h threshold (not overloaded)
const workloadMockData = {
  tasks: [
    {
      id: 101,
      subject: 'Overloaded API task',
      project_id: 1,
      project_name: 'Alpha',
      start_date: '2026-02-02',
      due_date: '2026-02-03',
      ratio_done: 0,
      tracker_id: 1,
      status_id: 1,
      status_name: 'New',
      assigned_to_id: 10,
      assigned_to_name: 'Jane Doe',
      estimated_hours: 20,
      lock_version: 1,
      editable: true,
      display_order: 0,
    },
    {
      id: 102,
      subject: 'Normal UI task',
      project_id: 1,
      project_name: 'Alpha',
      start_date: '2026-02-02',
      due_date: '2026-02-03',
      ratio_done: 0,
      tracker_id: 1,
      status_id: 1,
      status_name: 'New',
      assigned_to_id: 11,
      assigned_to_name: 'John Smith',
      estimated_hours: 16,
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
  project: { id: 1, name: 'Alpha' },
  permissions: { editable: true, viewable: true },
};

const openWorkloadPane = async (page: Page) => {
  await page.getByTestId('workload-menu-button').click();
  await page.getByTestId('workload-menu').getByLabel('Show Workload Pane').check();
  await expect(page.getByTestId('workload-sidebar')).toBeVisible();
  await expect(page.getByTestId('workload-canvas-panel')).toBeVisible();
};

test('opens workload pane and displays planned peak and total per assignee', async ({ page }) => {
  await setupMockApp(page, { mockData: workloadMockData });
  await page.goto('/');
  await page.getByTestId('cell-101-subject').waitFor({ state: 'visible' });

  await openWorkloadPane(page);

  await expect(page.getByTestId('workload-sidebar-row-10')).toBeVisible();
  await expect(page.getByTestId('workload-sidebar-peak-10')).toContainText('10.0h');
  await expect(page.getByTestId('workload-sidebar-total-10')).toContainText('20.0h');
  await expect(page.getByTestId('workload-sidebar-row-11')).toBeVisible();
  await expect(page.getByTestId('workload-sidebar-peak-11')).toContainText('8.0h');
  await expect(page.getByTestId('workload-sidebar-total-11')).toContainText('16.0h');
});

test('fetches and displays actual workload hours alongside planned hours', async ({ page }) => {
  await setupMockApp(page, {
    mockData: workloadMockData,
    actualWorkloadEntries: [
      { id: '10:2026-02-02:101', issueId: '101', userId: 10, userName: 'Jane Doe', spentOn: '2026-02-02', hours: 4.5 },
      { id: '10:2026-02-03:101', issueId: '101', userId: 10, userName: 'Jane Doe', spentOn: '2026-02-03', hours: 3.0 },
    ],
  });
  await page.goto('/');
  await page.getByTestId('cell-101-subject').waitFor({ state: 'visible' });

  const actualPromise = page.waitForResponse((res) => res.url().includes('/actual_workload.json'));
  await openWorkloadPane(page);
  const actualResponse = await actualPromise;
  expect(actualResponse.status()).toBe(200);

  await expect(page.getByTestId('workload-sidebar-peak-10')).toContainText('4.5h');
  await expect(page.getByTestId('workload-sidebar-total-10')).toContainText('7.5h');
});

test('shows overload action only when daily planned hours exceed threshold and focuses task on click', async ({ page }) => {
  await setupMockApp(page, { mockData: workloadMockData });
  await page.goto('/');
  await page.getByTestId('cell-101-subject').waitFor({ state: 'visible' });

  await openWorkloadPane(page);

  await expect(page.getByTestId('overload-action-area-10')).toBeVisible();
  await expect(page.getByTestId('overload-action-area-11')).toHaveCount(0);

  await page.getByTestId('overload-action-area-10').getByRole('button').click();
  await expect(page.getByTestId('task-row-101')).toBeVisible();
});

test('refetches actual workload with updated params when toggling leaf-only and include-closed', async ({ page }) => {
  const requests: URL[] = [];
  await setupMockApp(page, {
    mockData: workloadMockData,
    onActualWorkloadRequest: (url) => requests.push(url),
  });
  await page.goto('/');
  await page.getByTestId('cell-101-subject').waitFor({ state: 'visible' });

  await openWorkloadPane(page);
  await expect.poll(() => requests.length).toBeGreaterThanOrEqual(1);

  const menu = page.getByTestId('workload-menu');
  await menu.getByLabel('Leaf Issues Only').uncheck();
  await expect.poll(() => requests.some((url) => url.searchParams.get('leaf_only') === '0')).toBe(true);

  await menu.getByLabel('Include Closed Issues').check();
  await expect.poll(() => requests.some((url) => url.searchParams.get('include_closed') === '1')).toBe(true);
});

test('preserves planned hours and displays dash for actuals when actual workload API fails', async ({ page }) => {
  await setupMockApp(page, {
    mockData: workloadMockData,
    failActualWorkload: true,
  });
  await page.goto('/');
  await page.getByTestId('cell-101-subject').waitFor({ state: 'visible' });

  const actualPromise = page.waitForResponse((res) => res.url().includes('/actual_workload.json'));
  await openWorkloadPane(page);
  const actualResponse = await actualPromise;
  expect(actualResponse.status()).toBe(500);

  await expect(page.getByTestId('workload-sidebar-peak-10')).toContainText('10.0h');
  await expect(page.getByTestId('workload-sidebar-peak-10')).toContainText('—');
  await expect(page.getByTestId('workload-sidebar-total-10')).toContainText('20.0h');
  await expect(page.getByTestId('workload-sidebar-total-10')).toContainText('—');
});
