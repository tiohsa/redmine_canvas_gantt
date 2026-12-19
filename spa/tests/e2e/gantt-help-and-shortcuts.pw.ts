import { expect, test } from '@playwright/test';
import { setupMockApp, waitForInitialRender } from './support/mockApp';

test('opens the Help dialog from the toolbar and closes it with Escape', async ({ page }) => {
  await setupMockApp(page);
  await waitForInitialRender(page);

  await page.getByTitle('Help').click();
  const dialog = page.getByRole('dialog', { name: 'Help' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAttribute('aria-modal', 'true');

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});

test('focuses filter input on Ctrl+F, navigates task selection with arrows, and clears with Escape', async ({ page }) => {
  await setupMockApp(page);
  await waitForInitialRender(page);

  await page.keyboard.press('Control+f');
  const filterInput = page.getByPlaceholder('Filter by subject...');
  await expect(filterInput).toBeVisible();
  await expect(filterInput).toBeFocused();

  await page.keyboard.press('Escape');
  await page.getByTestId('task-row-101').dispatchEvent('click');
  await expect(page.getByTestId('task-row-101')).toHaveClass(/is-selected/);

  await page.locator('canvas').first().dispatchEvent('keydown', { key: 'ArrowDown', bubbles: true });
  await expect(page.getByTestId('task-row-102')).toHaveClass(/is-selected/);

  await page.locator('canvas').first().dispatchEvent('keydown', { key: 'ArrowUp', bubbles: true });
  await expect(page.getByTestId('task-row-101')).toHaveClass(/is-selected/);

  await page.locator('canvas').first().dispatchEvent('keydown', { key: 'Escape', bubbles: true });
  await expect(page.getByTestId('task-row-101')).not.toHaveClass(/is-selected/);
});
