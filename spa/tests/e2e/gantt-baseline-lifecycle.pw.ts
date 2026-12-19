import { expect, test } from '@playwright/test';
import { defaultMockData, setupMockApp, waitForInitialRender } from './support/mockApp';

const baselineSnapshot = {
  snapshot_id: 'baseline-snapshot-1',
  project_id: 1,
  captured_at: '2026-10-17T10:30:00Z',
  captured_by_id: 1,
  captured_by_name: 'Test User',
  scope: 'filtered',
  tasks_by_issue_id: {
    '101': {
      issue_id: 101,
      baseline_start_date: '2026-02-01',
      baseline_due_date: '2026-02-10',
    },
  },
};

test('viewer without baseline edit permission sees disabled toggle when no snapshot exists', async ({ page }) => {
  await setupMockApp(page, {
    mockData: {
      ...defaultMockData,
      permissions: { ...defaultMockData.permissions, baseline_editable: false, baseline_viewable: true },
      baseline: null,
    },
  });
  await waitForInitialRender(page);

  await page.getByTestId('baseline-save-menu-button').click();
  await expect(page.getByTestId('baseline-save-menu')).toBeVisible();
  await expect(page.getByTestId('baseline-toggle-checkbox')).toBeDisabled();
  await expect(page.getByTestId('baseline-save-filtered-button')).toHaveCount(0);
  await expect(page.getByTestId('baseline-save-project-button')).toHaveCount(0);
  await expect(page.getByTestId('baseline-delete-button')).toHaveCount(0);
});

test('editor saves a filtered baseline and toggles comparison display', async ({ page }) => {
  const savedPayloads: unknown[] = [];
  await setupMockApp(page, {
    mockData: {
      ...defaultMockData,
      permissions: { ...defaultMockData.permissions, baseline_editable: true, baseline_viewable: true },
      baseline: null,
    },
    onSaveBaseline: (payload) => savedPayloads.push(payload),
  });
  await waitForInitialRender(page);

  const menuButton = page.getByTestId('baseline-save-menu-button');
  await menuButton.click();
  await expect(page.getByTestId('baseline-toggle-checkbox')).toBeDisabled();

  const savePromise = page.waitForResponse(
    (res) => res.url().includes('/baseline.json') && res.request().method() === 'POST',
  );
  await page.getByTestId('baseline-save-filtered-button').click();
  const response = await savePromise;

  expect(response.status()).toBe(200);
  expect(savedPayloads).toEqual([
    expect.objectContaining({
      scope: 'filtered',
      client_operation_id: expect.stringMatching(/^mutation:/),
    }),
  ]);

  await menuButton.click();
  const toggle = page.getByTestId('baseline-toggle-checkbox');
  await expect(toggle).toBeEnabled();
  await toggle.check();
  await expect(toggle).toBeChecked();
  await expect(menuButton).toHaveAttribute('aria-pressed', 'true');
});

test('editor saves a whole-project baseline replacing the prior snapshot', async ({ page }) => {
  const savedPayloads: unknown[] = [];
  await setupMockApp(page, {
    mockData: {
      ...defaultMockData,
      permissions: { ...defaultMockData.permissions, baseline_editable: true, baseline_viewable: true },
      baseline: baselineSnapshot,
    },
    onSaveBaseline: (payload) => savedPayloads.push(payload),
    saveBaselineResponse: () => ({
      status: 200,
      body: {
        status: 'ok',
        baseline: {
          ...baselineSnapshot,
          snapshot_id: 'baseline-snapshot-2',
          scope: 'project',
        },
        warnings: [],
      },
    }),
  });
  await waitForInitialRender(page);

  await page.getByTestId('baseline-save-menu-button').click();
  const savePromise = page.waitForResponse(
    (res) => res.url().includes('/baseline.json') && res.request().method() === 'POST',
  );
  await page.getByTestId('baseline-save-project-button').click();
  const response = await savePromise;
  const body = await response.json();

  expect(savedPayloads).toEqual([
    expect.objectContaining({
      scope: 'project',
      client_operation_id: expect.stringMatching(/^mutation:/),
    }),
  ]);
  expect(body.baseline.snapshot_id).toBe('baseline-snapshot-2');
  expect(body.baseline.scope).toBe('project');
});

test('surfaces an error notification and preserves existing baseline when save fails', async ({ page }) => {
  await setupMockApp(page, {
    mockData: {
      ...defaultMockData,
      permissions: { ...defaultMockData.permissions, baseline_editable: true, baseline_viewable: true },
      baseline: baselineSnapshot,
    },
    saveBaselineResponse: () => ({
      status: 500,
      body: { error: 'Baseline save failed on server' },
    }),
  });
  await waitForInitialRender(page);

  await page.getByTestId('baseline-save-menu-button').click();
  const savePromise = page.waitForResponse(
    (res) => res.url().includes('/baseline.json') && res.request().method() === 'POST',
  );
  await page.getByTestId('baseline-save-filtered-button').click();
  const response = await savePromise;
  expect(response.status()).toBe(500);

  await expect(page.getByText('Baseline save failed on server')).toBeVisible();

  if (!(await page.getByTestId('baseline-save-menu').isVisible())) {
    await page.getByTestId('baseline-save-menu-button').click();
  }
  await expect(page.getByTestId('baseline-toggle-checkbox')).toBeEnabled();
  await expect(page.getByTestId('baseline-delete-button')).toBeVisible();
});

test('displays baseline warnings while still enabling the saved snapshot', async ({ page }) => {
  await setupMockApp(page, {
    mockData: {
      ...defaultMockData,
      permissions: { ...defaultMockData.permissions, baseline_editable: true, baseline_viewable: true },
      baseline: null,
    },
    saveBaselineResponse: () => ({
      status: 200,
      body: {
        status: 'ok',
        baseline: baselineSnapshot,
        warnings: ['Some issues were omitted from baseline'],
      },
    }),
  });
  await waitForInitialRender(page);

  await page.getByTestId('baseline-save-menu-button').click();
  const savePromise = page.waitForResponse(
    (res) => res.url().includes('/baseline.json') && res.request().method() === 'POST',
  );
  await page.getByTestId('baseline-save-filtered-button').click();
  await savePromise;

  await expect(page.getByText('Some issues were omitted from baseline')).toBeVisible();
  await page.getByTestId('baseline-save-menu-button').click();
  await expect(page.getByTestId('baseline-toggle-checkbox')).toBeEnabled();
});
