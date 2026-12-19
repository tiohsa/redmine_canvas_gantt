import { expect, test } from '@playwright/test';
import { defaultMockData, setupMockApp, waitForInitialRender } from './support/mockApp';

const dataWithProjectCandidates = (projectIds: number[], selectedProjectIds?: string[]) => ({
  ...defaultMockData,
  tasks: defaultMockData.tasks.filter((task) => projectIds.includes(task.project_id)),
  filter_options: {
    projects: projectIds.map((id) => ({
      id: String(id),
      name: id === 1 ? 'Alpha' : 'Beta',
    })),
    assignees: [
      { id: 10, name: 'Jane Doe', project_ids: ['1'] },
      { id: 12, name: 'Mary Major', project_ids: ['2'] },
    ],
  },
  initial_state: selectedProjectIds
    ? { selectedProjectIds }
    : undefined,
});

test.beforeEach(async ({ page }) => {
  await setupMockApp(page);
});

test('filters tasks by text', async ({ page }) => {
  await waitForInitialRender(page);

  await page.getByTitle('Filter Tasks').click();
  await page.getByPlaceholder('Filter by subject...').fill('login');

  await expect(page.getByRole('link', { name: 'Fix login flow' })).toBeVisible();
  await expect(page.getByText('Release prep')).toHaveCount(0);
});

test('clears filter on button click', async ({ page }) => {
  await waitForInitialRender(page);

  await page.getByTitle('Filter Tasks').click();
  await page.getByPlaceholder('Filter by subject...').fill('login');
  await page.getByRole('button', { name: 'Clear' }).first().click();

  await expect(page.getByRole('link', { name: 'Fix login flow' })).toBeVisible();
});

test('filters by status', async ({ page }) => {
  await waitForInitialRender(page);

  await page.getByTitle('Status').click();
  await page.getByRole('button', { name: 'Clear' }).first().click();
  await page.getByLabel('Closed').check();
  await expect(page.getByText('Implement sidebar resize behavior')).toHaveCount(0);
  await expect(page.getByText('Fix login flow')).toHaveCount(0);
});

test('keeps backend project candidates visible after selecting a project', async ({ page }) => {
  await page.route('**/projects/1/canvas_gantt/data.json**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(dataWithProjectCandidates([1, 2])),
    });
  });

  await waitForInitialRender(page);

  await page.getByTitle('Filter by project').click();
  await page.getByLabel('Alpha').check();

  await expect(page.getByLabel('Alpha')).toBeVisible();
  await expect(page.getByLabel('Beta')).toBeVisible();
});

test('reloads member project candidates and prunes hidden project selections', async ({ page }) => {
  const dataRequests: string[] = [];
  await page.route('**/projects/1/canvas_gantt/data.json**', async (route) => {
    const url = new URL(route.request().url());
    dataRequests.push(url.search);
    const memberProjectsOnly = url.searchParams.get('member_projects_only') === '1';

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        memberProjectsOnly
          ? dataWithProjectCandidates([1], ['1'])
          : dataWithProjectCandidates([1, 2]),
      ),
    });
  });

  await waitForInitialRender(page);

  await page.getByTitle('Filter by project').click();
  await page.getByLabel('Alpha').check();
  await page.getByLabel('Beta').check();
  await page.getByLabel('Show member projects in filter').click();
  await expect(page.getByLabel('Show member projects in filter')).toBeChecked();

  await expect
    .poll(() => dataRequests.some((search) => new URLSearchParams(search).get('member_projects_only') === '1'))
    .toBe(true);
  await expect(page.getByLabel('Alpha')).toBeVisible();
  await expect(page.getByLabel('Beta')).toHaveCount(0);
});

test('keeps saved query scope while applying an additional status filter', async ({ page }) => {
  const dataRequests: string[] = [];
  await page.route('**/projects/1/canvas_gantt/data.json**', async (route) => {
    const url = new URL(route.request().url());
    dataRequests.push(url.search);
    const selectedStatuses = url.searchParams.getAll('status_ids[]').map(Number);
    const queryId = url.searchParams.get('query_id');
    const tasks = selectedStatuses.length > 0
      ? defaultMockData.tasks.filter((task) => selectedStatuses.includes(task.status_id))
      : defaultMockData.tasks;

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ...defaultMockData,
        tasks,
        initial_state: {
          queryId: queryId ? Number(queryId) : undefined,
          selectedStatusIds: selectedStatuses.length > 0 ? selectedStatuses : undefined,
        },
        query_context: {
          query_id: queryId,
          explicit_overrides: selectedStatuses.length > 0
            ? { status: { mode: 'subset', values: selectedStatuses } }
            : (url.searchParams.get('op[status_id]') === '*' ? { status: { mode: 'all' } } : {}),
        },
      }),
    });
  });
  await page.route('**/projects/1/canvas_gantt/queries.json', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        queries: [{ id: 44, name: 'Visible member work', is_public: true, project_id: 1 }],
      }),
    });
  });

  await waitForInitialRender(page);
  await page.getByTestId('query-menu-button').click();
  await page.getByLabel('Visible member work').check();
  await page.getByTitle('Status').click();
  await page.getByRole('button', { name: 'Clear' }).first().click();
  await page.getByLabel('Closed').check();

  await expect
    .poll(() => dataRequests.some((search) => {
      const params = new URLSearchParams(search);
      return params.get('query_id') === '44' && params.getAll('status_ids[]').includes('3');
    }))
    .toBe(true);
  await expect(page.getByRole('link', { name: 'Release prep' })).toBeVisible();
  await expect(page.getByText('Implement sidebar resize behavior')).toHaveCount(0);
});

test('filters by assignee including unassigned tasks', async ({ page }) => {
  await setupMockApp(page, {
    mockData: {
      ...defaultMockData,
      tasks: [
        ...defaultMockData.tasks,
        {
          id: 202,
          subject: 'Unassigned backlog item',
          project_id: 1,
          project_name: 'Alpha',
          start_date: '2026-02-04',
          due_date: '2026-02-08',
          ratio_done: 0,
          tracker_id: 1,
          tracker_name: 'Task',
          status_id: 1,
          status_name: 'New',
          lock_version: 1,
          editable: true,
          display_order: 3,
        },
      ],
      filter_options: {
        assignees: [
          { id: 10, name: 'Jane Doe', project_ids: ['1'] },
          { id: null, name: 'Unassigned', project_ids: ['1'] },
        ],
      },
    },
  });
  await waitForInitialRender(page);

  await page.getByTitle('Assignee').click();
  await page.getByRole('checkbox', { name: 'Unassigned' }).click();
  await expect(page.getByRole('link', { name: 'Unassigned backlog item' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Implement sidebar resize behavior' })).toHaveCount(0);
});

test('filters by tracker and version including unset version', async ({ page }) => {
  await setupMockApp(page, {
    mockData: {
      ...defaultMockData,
      tasks: [
        { ...defaultMockData.tasks[0], tracker_id: 1, tracker_name: 'Task', fixed_version_id: 1, fixed_version_name: 'v1.0' },
        { ...defaultMockData.tasks[1], tracker_id: 2, tracker_name: 'Bug', fixed_version_id: null, fixed_version_name: null },
        { ...defaultMockData.tasks[2], tracker_id: 1, tracker_name: 'Task', fixed_version_id: 1, fixed_version_name: 'v1.0' },
      ],
      filter_options: {
        trackers: [
          { id: 1, name: 'Task', project_ids: ['1', '2'] },
          { id: 2, name: 'Bug', project_ids: ['1', '2'] },
        ],
      },
    },
  });
  await waitForInitialRender(page);

  await page.getByTestId('tracker-filter-menu-button').click();
  await page.getByRole('checkbox', { name: 'Bug' }).click();
  await expect(page.getByRole('link', { name: 'Fix login flow' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Release prep' })).toHaveCount(0);

  await page.getByTestId('tracker-filter-menu-button').click();
  await page.getByTitle('Filter by version').click();
  await page.getByRole('checkbox', { name: 'v1.0' }).click();
  await expect(page.getByRole('link', { name: 'Fix login flow' })).toHaveCount(0);
});

test('hydrates initial status and project filters from URL query parameters', async ({ page }) => {
  await setupMockApp(page);
  await page.goto('/?status_ids[]=3&project_ids[]=2');
  await page.getByTestId('cell-201-subject').waitFor({ state: 'visible' });

  await expect(page.getByRole('link', { name: 'Release prep' })).toBeVisible();
  await expect(page.getByTestId('task-row-101')).toHaveCount(0);
  await expect(page.getByTestId('task-row-102')).toHaveCount(0);
});

test('clears a selected saved query and reloads without query_id', async ({ page }) => {
  const dataRequests: string[] = [];
  await page.route('**/projects/1/canvas_gantt/data.json**', async (route) => {
    const url = new URL(route.request().url());
    dataRequests.push(url.search);
    const queryId = url.searchParams.get('query_id');
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ...defaultMockData,
        initial_state: queryId ? { query_id: Number(queryId) } : {},
        query_context: {
          query_id: queryId,
          explicit_overrides: {},
        },
      }),
    });
  });
  await page.route('**/projects/1/canvas_gantt/queries.json', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        queries: [{ id: 44, name: 'Saved Alpha', is_public: true, project_id: 1 }],
      }),
    });
  });

  await waitForInitialRender(page);
  await page.getByTestId('query-menu-button').click();
  const applyPromise = page.waitForResponse((res) => res.url().includes('/data.json') && res.url().includes('query_id=44'));
  await page.getByLabel('Saved Alpha').click();
  await applyPromise;
  await expect
    .poll(() => dataRequests.some((search) => new URLSearchParams(search).get('query_id') === '44'))
    .toBe(true);

  const countBeforeClear = dataRequests.length;
  if (!(await page.getByTestId('query-menu').isVisible())) {
    await page.getByTestId('query-menu-button').click();
  }
  await page.getByTestId('clear-saved-query-button').click();
  await expect
    .poll(() => dataRequests.slice(countBeforeClear).some((search) => !new URLSearchParams(search).has('query_id')))
    .toBe(true);
});
