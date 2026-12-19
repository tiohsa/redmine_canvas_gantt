import { expect, test, type Page } from '@playwright/test';
import { defaultMockData, setupMockApp, waitForInitialRender } from './support/mockApp';

const timerPreferences = {
  visibleColumns: ['timer', 'subject', 'status'],
  columnSettings: [
    { key: 'timer', visible: true },
    { key: 'subject', visible: true },
    { key: 'status', visible: true },
  ],
};

const startTimerForTask101 = async (page: Page) => {
  await page.getByTestId('task-timer-start-101').dispatchEvent('click');
  await expect(page.getByTestId('timer-start-modal')).toBeVisible();
  await page.getByTestId('timer-duration-button-15').click();
  await page.getByTestId('timer-start-confirm-button').click();
  await expect(page.getByTestId('global-timer')).toBeVisible();
};

test('starts a timer from the task row and displays the running global timer', async ({ page }) => {
  await setupMockApp(page, { preferences: timerPreferences });
  await waitForInitialRender(page);

  await startTimerForTask101(page);

  await expect(page.getByTestId('global-timer-subject')).toContainText('#101');
  await expect(page.getByTestId('global-timer-remaining')).toBeVisible();
  await expect(page.getByTestId('task-timer-running-101')).toBeVisible();
});

test('extends a running timer via quick extend', async ({ page }) => {
  await setupMockApp(page, { preferences: timerPreferences });
  await waitForInitialRender(page);

  await startTimerForTask101(page);

  const readDeadline = () => page.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => k.startsWith('redmine_canvas_gantt_timer_session:'));
    if (!key) return null;
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as { deadlineAt: number }).deadlineAt : null;
  });

  const before = await readDeadline();
  expect(typeof before).toBe('number');

  await page.getByTestId('global-timer-quick-extend').click();

  await expect.poll(async () => {
    const after = await readDeadline();
    return after !== null && before !== null ? after - before : 0;
  }).toBeGreaterThan(0);
});

test('stops, resumes, and discards a timer session with confirmation', async ({ page }) => {
  await page.route('**/issues/101/time_entries/new**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: '<html><body><form id="new_time_entry" action="/issues/101/time_entries" method="post"><input name="time_entry[hours]" value="0.01"><input type="submit" value="Save"></form></body></html>',
    });
  });

  await setupMockApp(page, { preferences: timerPreferences });
  await waitForInitialRender(page);

  await startTimerForTask101(page);

  // Stopping opens the Time Entry dialog automatically; close it to release the editing reservation
  await page.getByTestId('global-timer-stop-button').click();
  await expect(page.getByTestId('issue-dialog-header')).toBeVisible();
  await page.getByRole('button', { name: 'Close issue dialog' }).click();
  await expect(page.getByTestId('issue-dialog-header')).toHaveCount(0);
  await expect(page.getByTestId('global-timer-pending-text')).toBeVisible();
  await expect(page.getByTestId('task-timer-pending-101')).toBeVisible();

  // Resume from PendingWorkModal
  await page.getByTestId('global-timer-manage-button').click();
  await expect(page.getByTestId('pending-work-modal')).toBeVisible();
  await page.getByTestId('pending-work-resume-button-15').click();
  await expect(page.getByTestId('global-timer-remaining')).toBeVisible();

  // Stop again, close auto-opened dialog, and discard
  await page.getByTestId('global-timer-stop-button').click();
  await expect(page.getByTestId('issue-dialog-header')).toBeVisible();
  await page.getByRole('button', { name: 'Close issue dialog' }).click();
  await expect(page.getByTestId('issue-dialog-header')).toHaveCount(0);

  await page.getByTestId('global-timer-manage-button').click();
  await page.getByTestId('pending-work-discard-button').click();
  await page.getByTestId('pending-work-discard-confirm').click();
  await expect(page.getByTestId('global-timer')).toHaveCount(0);
});

test('opens the Redmine Time Entry dialog when recording pending timer work', async ({ page }) => {
  const requestedTimeEntryUrls: string[] = [];
  await page.route('**/issues/101/time_entries/new**', async (route) => {
    requestedTimeEntryUrls.push(route.request().url());
    await route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: '<html><body><form id="new_time_entry" action="/issues/101/time_entries" method="post"><input name="time_entry[hours]" value="0.01"><input type="submit" value="Save"></form></body></html>',
    });
  });

  await setupMockApp(page, { preferences: timerPreferences });
  await waitForInitialRender(page);

  await startTimerForTask101(page);

  // Stop auto-opens the Time Entry dialog
  await page.getByTestId('global-timer-stop-button').click();
  await expect(page.getByTestId('issue-dialog-header')).toBeVisible();
  await expect.poll(() => requestedTimeEntryUrls.length).toBe(1);
  expect(requestedTimeEntryUrls[0]).toContain('/issues/101/time_entries/new');
  expect(requestedTimeEntryUrls[0]).toContain('time_entry[hours]=');

  // Closing releases the reservation so recording can be re-opened from PendingWorkModal
  await page.getByRole('button', { name: 'Close issue dialog' }).click();
  await expect(page.getByTestId('issue-dialog-header')).toHaveCount(0);

  await page.getByTestId('global-timer-manage-button').click();
  await page.getByTestId('pending-work-record-button').click();
  await expect(page.getByTestId('issue-dialog-header')).toBeVisible();
  await expect.poll(() => requestedTimeEntryUrls.length).toBe(2);
  expect(requestedTimeEntryUrls[1]).toContain('time_entry[hours]=');
});

test('shows notice modal for another task while active and disables timer when can_log_time is false', async ({ page }) => {
  const mockData = {
    ...defaultMockData,
    tasks: defaultMockData.tasks.map((task) => (
      task.id === 201 ? { ...task, can_log_time: false } : task
    )),
  };
  await setupMockApp(page, { mockData, preferences: timerPreferences });
  await waitForInitialRender(page);

  await expect(page.getByTestId('task-timer-disabled-201')).toBeVisible();
  await expect(page.getByTestId('task-timer-start-201')).toHaveCount(0);

  await startTimerForTask101(page);

  await page.getByTestId('task-timer-start-102').dispatchEvent('click');
  await expect(page.getByTestId('timer-notice-modal')).toBeVisible();
  await expect(page.getByTestId('timer-notice-modal')).toContainText('#101');
  await page.getByTestId('timer-notice-close-button').click();
  await expect(page.getByTestId('timer-notice-modal')).toBeHidden();
  await expect(page.getByTestId('global-timer-subject')).toContainText('#101');
});
