import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { defaultMockData, setupMockApp, waitForInitialRender } from './support/mockApp';

const exportMockData = {
  ...defaultMockData,
  tasks: [
    {
      ...defaultMockData.tasks[0],
      subject: '=SUM(A1)',
      author_name: 'Alice Author',
      estimated_hours: 12,
      spent_hours: 3.5,
    },
    defaultMockData.tasks[1],
    defaultMockData.tasks[2],
  ],
};

test('exports filtered CSV with headers, date-only values, relations, and formula escaping', async ({ page }) => {
  await setupMockApp(page, { mockData: exportMockData });
  await waitForInitialRender(page);

  await page.getByTitle('Status').click();
  const clearFilter = page.waitForResponse((res) => res.url().includes('/data.json'));
  await page.getByRole('button', { name: 'Clear' }).first().click();
  await clearFilter;
  const firstFilter = page.waitForResponse((res) => res.url().includes('/data.json') && res.url().includes('status_ids'));
  await page.getByRole('checkbox', { name: 'New' }).click();
  await firstFilter;
  await expect(page.getByTestId('task-row-101')).toBeVisible();
  await expect(page.getByTestId('task-row-201')).toHaveCount(0);

  await page.getByTestId('export-menu-button').click();
  const downloadPromise = page.waitForEvent('download');
  await page.getByTestId('export-menu').getByRole('button', { name: 'Export CSV' }).click();
  const download = await downloadPromise;

  expect(download.suggestedFilename()).toMatch(/\.csv$/i);
  const path = await download.path();
  expect(path).not.toBeNull();
  const csv = await readFile(path!, 'utf8');

  expect(csv).toContain('ID,Subject');
  expect(csv).toContain('2026-02-01');
  expect(csv).toContain('2026-02-10');
  expect(csv).toContain('"\t=SUM(A1)"');
  expect(csv).not.toContain('Release prep');
});

test('updates row height and font size in display settings and persists across reload', async ({ page }) => {
  await setupMockApp(page);
  await waitForInitialRender(page);

  await page.getByTestId('display-settings-menu-button').click();
  await expect(page.getByTestId('display-settings-menu')).toBeVisible();

  await page.getByTestId('display-settings-row-height-select').selectOption('44');
  await page.getByTestId('display-settings-font-size-select').selectOption('15');

  const rowHeightBeforeReload = await page.getByTestId('task-row-101').evaluate((el) => getComputedStyle(el).height);
  const fontSizeBeforeReload = await page.getByTestId('task-row-101').evaluate((el) => getComputedStyle(el).fontSize);
  expect(rowHeightBeforeReload).toBe('44px');
  expect(fontSizeBeforeReload).toBe('15px');

  await page.reload();
  await page.getByTestId('cell-101-subject').waitFor({ state: 'visible' });

  const rowHeightAfterReload = await page.getByTestId('task-row-101').evaluate((el) => getComputedStyle(el).height);
  const fontSizeAfterReload = await page.getByTestId('task-row-101').evaluate((el) => getComputedStyle(el).fontSize);
  expect(rowHeightAfterReload).toBe('44px');
  expect(fontSizeAfterReload).toBe('15px');
});

test('switches pane layout between left-only, right-only, and standard without hiding both panes', async ({ page }) => {
  await setupMockApp(page);
  await waitForInitialRender(page);

  await page.getByTestId('display-settings-menu-button').click();
  await page.getByTestId('maximize-left-pane-button').click();
  await expect(page.getByTestId('left-pane')).toBeVisible();
  await expect(page.getByTestId('export-menu-button')).toBeDisabled();

  await page.getByTestId('maximize-right-pane-button').click();
  await expect(page.getByTestId('left-pane')).toHaveCount(0);
  await expect(page.getByTestId('export-menu-button')).toBeEnabled();

  await page.getByTestId('standard-pane-button').click();
  await expect(page.getByTestId('left-pane')).toBeVisible();
  await expect(page.getByTestId('export-menu-button')).toBeEnabled();
});
