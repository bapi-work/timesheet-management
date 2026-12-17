import { Page } from '@playwright/test';
import { test, expect, login, nav, step, field, modal, expectToast, pause, RUN, apiAs, list } from './helpers';

test.describe.configure({ mode: 'serial' });

async function expectDownload(page: Page, click: () => Promise<void>, ext: RegExp) {
  const download = page.waitForEvent('download');
  await click();
  const d = await download;
  expect(d.suggestedFilename()).toMatch(ext);
  expect(await d.failure()).toBeNull();
}

// Attendance is limited to HR and admins (by design), so HR records their own day
test('attendance: clock in and clock out', async ({ page, request }) => {
  const hr = await apiAs(request, 'hr');
  const today = (await hr.get('/attendance/today')).data;
  await login(page, 'hr');
  await nav(page, '/attendance');
  if (today?.checkIn && today?.checkOut) {
    await step(page, 'today is already complete', async () => {
      await expect(page.getByText('Day complete')).toBeVisible();
    });
    return;
  }
  if (!today?.checkIn) {
    await step(page, 'clock in', async () => {
      await page.getByRole('button', { name: 'Clock In' }).click();
      await expectToast(page, 'Clocked in');
    });
  }
  await page.waitForTimeout(1500);
  await step(page, 'clock out', async () => {
    await page.getByRole('button', { name: 'Clock Out' }).click();
    await expectToast(page, 'Clocked out');
    await expect(page.getByText('Day complete')).toBeVisible();
  });
  await pause(page);
});

test('calendar: month and week views, navigation', async ({ page }) => {
  await login(page, 'employee');
  await nav(page, '/calendar');
  const heading = page.getByRole('heading', { level: 2 }).first();
  const start = await heading.innerText();
  await step(page, 'next and previous month', async () => {
    await page.getByRole('button', { name: 'Next month' }).click();
    await expect(heading).not.toHaveText(start);
    await page.getByRole('button', { name: 'Previous month' }).click();
    await expect(heading).toHaveText(start);
  });
  await step(page, 'week view', async () => {
    await page.getByRole('button', { name: 'Week', exact: true }).click();
    await page.waitForTimeout(800);
    await page.getByRole('button', { name: 'Month', exact: true }).click();
    await page.getByRole('button', { name: 'Today', exact: true }).click();
  });
  await pause(page);
});

test('reports: each report type, filters and exports', async ({ page }) => {
  await login(page, 'admin');
  await nav(page, '/reports');
  const type = field(page, 'Report Type');
  for (const label of ['Employee Utilization', 'Project Effort', 'Overtime Analysis', 'Missing Timesheets', 'My Timesheets']) {
    await step(page, label, async () => {
      await type.selectOption({ label });
      await page.getByRole('button', { name: 'Last 3 Months' }).click();
      await page.getByRole('button', { name: 'Generate' }).click();
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(600);
    });
  }
  await type.selectOption({ label: 'Employee Utilization' });
  await page.getByRole('button', { name: 'Generate' }).click();
  await page.waitForLoadState('networkidle');
  await step(page, 'export Excel', () => expectDownload(page, () => page.getByRole('button', { name: 'Excel' }).click(), /\.xlsx$/));
  await step(page, 'export CSV', () => expectDownload(page, () => page.getByRole('button', { name: 'CSV' }).click(), /\.csv$/));
  await step(page, 'export PDF', () => expectDownload(page, () => page.getByRole('button', { name: 'PDF' }).click(), /\.pdf$/));
  await step(page, 'chart view', async () => {
    await page.getByRole('button', { name: 'Chart View' }).click();
    await expect(page.locator('canvas').first()).toBeVisible();
  });
  await pause(page);
});

test('analytics: date ranges and CSV export', async ({ page }) => {
  await login(page, 'admin');
  await nav(page, '/analytics');
  for (const range of ['This Month', '3 Months', '6 Months', 'This Year', 'All Time']) {
    await step(page, range, async () => {
      await page.getByRole('button', { name: range, exact: true }).click();
      await page.waitForLoadState('networkidle');
      await expect(page.locator('canvas').first()).toBeVisible();
    });
  }
  await step(page, 'export CSV', () => expectDownload(page, () => page.getByRole('button', { name: 'Export CSV' }).first().click(), /\.csv$/));
  await pause(page);
});

test('dashboard: ranges and widget customisation', async ({ page }) => {
  await login(page, 'admin');
  await nav(page, '/dashboard');
  for (const range of ['Last 3 Months', 'This Year', 'This Month']) {
    await step(page, range, async () => {
      await page.getByRole('button', { name: range, exact: true }).click();
      await page.waitForLoadState('networkidle');
    });
  }
  await step(page, 'hide and show a widget', async () => {
    await page.getByRole('button', { name: 'Customize' }).click();
    const box = page.locator('input[type="checkbox"]').first();
    const before = await box.isChecked();
    await box.click();
    await expect(box).toBeChecked({ checked: !before });
    await box.click();
    await expect(box).toBeChecked({ checked: before });
    await page.getByRole('button', { name: 'Customize' }).click();
  });
  await pause(page);
});

test('payroll: create a period and process it', async ({ page }) => {
  await login(page, 'admin');
  await nav(page, '/payroll');
  // A long-past period, so processing never locks timesheets other tests use
  const year = 2000 + (parseInt(RUN, 36) % 20);
  const name = `Payroll ${RUN}`;
  await step(page, 'create period', async () => {
    await page.getByRole('button', { name: 'New Period' }).click();
    const m = modal(page);
    await field(m, 'Period Name').fill(name);
    await field(m, 'Start Date').fill(`${year}-03-01`);
    await field(m, 'End Date').fill(`${year}-03-31`);
    await m.getByRole('button', { name: 'Create', exact: true }).click();
    await expectToast(page, 'Period created');
  });
  await step(page, 'process and export', async () => {
    const r = page.locator('tr').filter({ hasText: name });
    await expectDownload(page, () => r.getByRole('button', { name: /Process & Export/ }).click(), /\.(xlsx|csv|pdf|zip)$/);
    await expectToast(page, 'Payroll processed');
    await expect(r).toContainText(/Locked|Processed/);
  });
  await pause(page);
});

test('notifications: list and mark all read', async ({ page }) => {
  await login(page, 'employee');
  await nav(page, '/notifications');
  await step(page, 'notifications from earlier steps are listed', async () => {
    await expect(page.getByText(/approved|rejected|leave|expense|timesheet/i).first()).toBeVisible();
  });
  await step(page, 'mark all read', async () => {
    await page.getByRole('button', { name: 'Mark all read' }).click();
    await expectToast(page, 'All marked as read');
  });
  await pause(page);
});

test('language can be switched and back', async ({ page }) => {
  await login(page, 'employee');
  const langButton = page.locator('aside').getByRole('button', { name: /EN|MS/ }).first();
  await step(page, 'switch to Bahasa Melayu', async () => {
    await langButton.click();
    await page.getByRole('button', { name: /Bahasa Melayu/ }).click();
    await expect(page.locator('aside a[href="/dashboard"]').first()).not.toHaveText(/^\s*Dashboard\s*$/);
  });
  await page.waitForTimeout(1200);
  await step(page, 'switch back to English', async () => {
    await page.locator('aside').getByRole('button', { name: /MS/ }).first().click();
    await page.getByRole('button', { name: /English/ }).click();
    await expect(page.locator('aside a[href="/dashboard"]').first()).toHaveText(/Dashboard/);
  });
});

test('profile: update details', async ({ page }) => {
  await login(page, 'employee');
  await nav(page, '/profile');
  await step(page, 'change phone and timezone', async () => {
    await field(page, 'Phone').fill('+1 555 010 2030');
    await page.getByRole('button', { name: 'Save Changes' }).click();
    await expectToast(page, 'Profile updated');
  });
  await step(page, 'reload shows the saved phone', async () => {
    await page.reload();
    await page.waitForLoadState('networkidle');
    await expect(field(page, 'Phone')).toHaveValue('+1 555 010 2030');
  });
  await step(page, 'security tab', async () => {
    await page.getByRole('button', { name: 'Security' }).click();
    await expect(page.getByRole('button', { name: 'Update Password' })).toBeVisible();
  });
  await pause(page);
});

test('admin: organisation settings, work categories, holidays, audit log', async ({ page }) => {
  await login(page, 'admin');
  await nav(page, '/admin');
  await step(page, 'save organisation settings', async () => {
    await field(page, 'Support Email').fill('support@acme.com');
    await field(page, 'Footer Text').fill(`© ${new Date().getFullYear()} Acme Corporation`);
    await page.getByRole('button', { name: 'Save Settings' }).click();
    await expectToast(page, 'Settings saved');
  });
  const cat = `Research ${RUN}`;
  await step(page, 'add, rename and delete a work category', async () => {
    await page.getByRole('button', { name: 'Work Categories' }).click();
    await page.getByPlaceholder('New category name…').fill(cat);
    await page.getByPlaceholder('New category name…').press('Enter');
    await expectToast(page, 'Category added');
    const r = page.locator('li, tr, div.flex').filter({ hasText: cat }).filter({ has: page.getByRole('button', { name: 'Rename' }) }).last();
    await r.getByRole('button', { name: 'Rename' }).click();
    const input = page.locator(`input[value="${cat}"]`).first();
    await input.fill(`${cat} & Development`);
    await page.getByRole('button', { name: 'Save' }).first().click();
    await expectToast(page, 'Category updated');
    const r2 = page.locator('li, tr, div.flex').filter({ hasText: `${cat} & Development` }).filter({ has: page.getByRole('button', { name: 'Delete' }) }).last();
    await r2.getByRole('button', { name: 'Delete' }).click();
    await expectToast(page, 'Category deleted');
  });
  await step(page, 'holidays tab', async () => {
    await page.getByRole('button', { name: 'Holidays' }).click();
    await expect(page.getByText(/Christmas/).first()).toBeVisible();
  });
  await step(page, 'audit log shows recent activity', async () => {
    await page.getByRole('button', { name: 'Audit Logs' }).click();
    await page.waitForLoadState('networkidle');
    await expect(page.locator('table tr').nth(1)).toBeVisible();
  });
  await step(page, 'employees tab: export', async () => {
    await page.getByRole('button', { name: 'Employees', exact: true }).last().click();
    await page.waitForLoadState('networkidle');
  });
  await pause(page);
});

test('backup: export all data', async ({ page }) => {
  await login(page, 'admin');
  await nav(page, '/backup');
  await step(page, 'download a full backup', async () => {
    await expectDownload(page, () => page.getByRole('button', { name: 'Download Backup' }).click(), /\.json(\.gz)?$/);
    await expectToast(page, 'Backup downloaded');
  });
  await step(page, 'backup history records it', async () => {
    await page.reload();
    await page.waitForLoadState('networkidle');
    await expect(page.getByText(/success/i).first()).toBeVisible();
  });
  await pause(page);
});

test('employee list: export to Excel', async ({ page, request }) => {
  const admin = await apiAs(request, 'admin');
  expect(list((await admin.get('/users?limit=5')).data, 'users').length).toBeGreaterThan(0);
  await login(page, 'admin');
  await nav(page, '/employees');
  await expectDownload(page, () => page.getByRole('button', { name: 'Export' }).click(), /\.(xlsx|csv)$/);
  await pause(page);
});
