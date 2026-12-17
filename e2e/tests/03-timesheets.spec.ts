import { Page } from '@playwright/test';
import { test, expect, login, nav, step, expectToast, pause, apiAs, choose, isoDate, addDays, RUN } from './helpers';

test.describe.configure({ mode: 'serial' });

const today = new Date();
const thisMonday = addDays(today, -((today.getDay() + 6) % 7));
const lastMonday = addDays(thisMonday, -7);
const MON = isoDate(lastMonday), TUE = isoDate(addDays(lastMonday, 1)), WED = isoDate(addDays(lastMonday, 2));
const D = { mon: `Login page implementation ${RUN}`, tue: `Sprint planning ${RUN}`, wed: `API integration ${RUN}`, tmp: `Scratch entry ${RUN}` };

/** Put a week back to an empty draft so every run starts the same way. */
async function resetWeek(request: any, week: string) {
  const emp = await apiAs(request, 'employee');
  const admin = await apiAs(request, 'admin');
  let ts = (await emp.get(`/timesheets/current?week=${week}`)).data;
  if (ts.id && ts.status === 'APPROVED') await admin.post(`/approvals/timesheets/${ts.id}/reopen`, { reason: 'E2E reset' });
  if (ts.id && ts.status === 'SUBMITTED') await emp.post(`/timesheets/${ts.id}/withdraw`);
  ts = (await emp.get(`/timesheets/current?week=${week}`)).data;
  for (const d of ts.daySubmissions || []) {
    if (d.status === 'SUBMITTED') await emp.post(`/timesheets/${ts.id}/days/${String(d.date).slice(0, 10)}/withdraw`);
  }
  for (const e of ts.entries || []) await emp.del(`/timesheets/${ts.id}/entries/${e.id}`);
  ts = (await emp.get(`/timesheets/current?week=${week}`)).data;
  expect(ts.entries?.length ?? 0, `week ${week} reset (status ${ts.status})`).toBe(0);
}

const day = (page: Page, date: string) => page.locator(`[data-date="${date}"]`);

async function addEntry(page: Page, date: string, o: { project: string; task: string; hours: string; desc: string; category?: string }) {
  await day(page, date).getByRole('button', { name: 'Add Entry' }).click();
  const form = day(page, date).locator('form');
  const selects = form.locator('select');
  if (o.category) await choose(selects.nth(0), o.category); else await selects.nth(0).selectOption({ index: 1 });
  await form.locator('input[type="number"]').fill(o.hours);
  await choose(selects.nth(1), o.project);
  await expect(selects.nth(2)).toBeEnabled();
  await choose(selects.nth(2), o.task);
  await form.getByPlaceholder('What did you work on?').fill(o.desc);
  await form.getByRole('button', { name: 'Add Entry' }).click();
  await expect(day(page, date).getByText(o.desc)).toBeVisible();
}

async function openLastWeek(page: Page) {
  await nav(page, '/timesheets/current');
  await page.getByRole('button', { name: 'Previous week' }).first().click();
  await expect(day(page, MON)).toBeVisible();
  await page.waitForLoadState('networkidle');
}

async function confirmDialog(page: Page, label: string) {
  await page.getByRole('button', { name: label, exact: true }).last().click();
}

test.beforeAll(async ({ request }) => {
  await resetWeek(request, MON);
  await resetWeek(request, isoDate(thisMonday));
});

test('employee logs a week of time: add, edit, delete entries', async ({ page }) => {
  await login(page, 'employee');
  await openLastWeek(page);
  await step(page, 'add Monday entry', () => addEntry(page, MON, { project: 'Client Portal Development', task: 'Frontend Development', hours: '8', desc: D.mon }));
  await step(page, 'add Tuesday entry', () => addEntry(page, TUE, { project: 'Internal Operations', task: 'Meetings', hours: '7.5', desc: D.tue }));
  await step(page, 'add Wednesday entries', async () => {
    await addEntry(page, WED, { project: 'Client Portal Development', task: 'Backend Development', hours: '4', desc: D.wed });
    await addEntry(page, WED, { project: 'Internal Operations', task: 'Administration', hours: '1', desc: D.tmp });
  });
  await step(page, 'edit an entry (4h → 6h)', async () => {
    const entry = day(page, WED).locator('.group').filter({ hasText: D.wed });
    await entry.hover();
    await entry.getByRole('button', { name: 'Edit entry' }).click();
    const form = day(page, WED).locator('form');
    await form.locator('input[type="number"]').fill('6');
    await form.getByRole('button', { name: /Save/ }).click();
    await expect(day(page, WED).getByText('7.00h').first()).toBeVisible();
  });
  await step(page, 'delete an entry', async () => {
    const entry = day(page, WED).locator('.group').filter({ hasText: D.tmp });
    await entry.hover();
    await entry.getByRole('button', { name: 'Delete entry' }).click();
    await confirmDialog(page, 'Delete');
    await expect(day(page, WED).getByText(D.tmp)).toHaveCount(0);
  });
  await step(page, 'week totals', async () => {
    await expect(page.getByText('21.50h').first()).toBeVisible();
  });
  await pause(page);
});

test('employee submits Monday; manager rejects it with a comment', async ({ page }) => {
  await login(page, 'employee');
  await openLastWeek(page);
  await step(page, 'submit Monday', async () => {
    await day(page, MON).getByRole('button', { name: 'Submit Day' }).click();
    await confirmDialog(page, 'Submit Day');
    await expect(day(page, MON).getByText('Pending Approval')).toBeVisible();
  });
  await login(page, 'admin');
  await nav(page, '/approvals');
  await step(page, 'manager rejects the day', async () => {
    await page.getByRole('button', { name: /Day Submissions/ }).click();
    const row = page.locator('.card, li, tr, div.border').filter({ hasText: 'John Doe' }).filter({ has: page.getByRole('button', { name: 'Reject' }) }).last();
    await row.getByRole('button', { name: 'Reject' }).click();
    await page.getByPlaceholder(/Explain why/).fill('Please split the 8 hours across the tasks you worked on.');
    await page.getByRole('button', { name: /^Reject/ }).last().click();
    await expectToast(page, /rejected/i);
  });
  await pause(page);
});

test('employee sees the rejection, fixes it and resubmits; manager approves the day', async ({ page }) => {
  await login(page, 'employee');
  await openLastWeek(page);
  await step(page, 'rejection is visible with the comment', async () => {
    await expect(day(page, MON).getByText(/Rejected/).first()).toBeVisible();
    await expect(day(page, MON).getByText(/split the 8 hours/)).toBeVisible();
  });
  await step(page, 'fix the entry and resubmit', async () => {
    const entry = day(page, MON).locator('.group').filter({ hasText: D.mon });
    await entry.hover();
    await entry.getByRole('button', { name: 'Edit entry' }).click();
    const form = day(page, MON).locator('form');
    await form.locator('input[type="number"]').fill('6');
    await form.getByRole('button', { name: /Save/ }).click();
    await addEntry(page, MON, { project: 'Internal Operations', task: 'Training', hours: '2', desc: `Code review training ${RUN}` });
    await day(page, MON).getByRole('button', { name: 'Resubmit' }).click();
    await confirmDialog(page, 'Submit Day');
    await expect(day(page, MON).getByText('Pending Approval')).toBeVisible();
  });
  await login(page, 'admin');
  await nav(page, '/approvals');
  await step(page, 'manager approves the day', async () => {
    await expect(page.getByRole('button', { name: /Day Submissions/ })).toBeVisible();
    await page.getByRole('button', { name: /Day Submissions/ }).click();
    const row = page.locator('.card, li, tr, div.border').filter({ hasText: 'John Doe' }).filter({ has: page.getByRole('button', { name: 'Approve' }) }).last();
    await row.getByRole('button', { name: 'Approve', exact: true }).click();
    await expectToast(page, 'Day approved');
  });
  await pause(page);
});

test('employee submits the week; manager approves it', async ({ page }) => {
  await login(page, 'employee');
  await openLastWeek(page);
  await step(page, 'approved day is locked', async () => {
    await expect(day(page, MON).getByText('Approved').first()).toBeVisible();
    await expect(day(page, MON).getByRole('button', { name: 'Add Entry' })).toHaveCount(0);
  });
  await step(page, 'submit the whole week', async () => {
    await page.getByRole('button', { name: /Submit Timesheet/ }).click();
    await confirmDialog(page, 'Submit');
    await expectToast(page, 'Timesheet submitted');
  });
  await login(page, 'admin');
  await nav(page, '/approvals');
  await step(page, 'Approvals opens on the tab with pending work', async () => {
    await expect(page.getByText('John Doe').first()).toBeVisible();
  });
  await step(page, 'expand details and approve the week', async () => {
    await page.getByRole('button', { name: 'Approve', exact: true }).first().click();
    await expectToast(page, 'Approved');
  });
  await step(page, 'history shows the decision', async () => {
    await page.getByRole('button', { name: 'History' }).click();
    await expect(page.getByText('John Doe').first()).toBeVisible();
  });
  await pause(page);
});

test('employee sees the approved week in Timesheet History', async ({ page }) => {
  await login(page, 'employee');
  await nav(page, '/timesheets');
  await step(page, 'filter by Approved', async () => {
    await page.getByRole('button', { name: 'Approved', exact: true }).click();
    await page.waitForLoadState('networkidle');
    await expect(page.getByText(/Approved/).nth(1)).toBeVisible();
  });
  await step(page, 'open the approved week', async () => {
    await page.getByText(/Approved/).nth(1).click();
    await page.waitForLoadState('networkidle');
  });
  await pause(page);
});

test('copy previous week into the current week', async ({ page }) => {
  await login(page, 'employee');
  await nav(page, '/timesheets/current');
  await step(page, 'copy last week', async () => {
    await page.getByRole('button', { name: /Copy Previous Week/ }).click();
    await expectToast(page, 'Previous week copied');
    await expect(day(page, isoDate(thisMonday)).getByText(/Login page implementation|Code review training/).first()).toBeVisible();
  });
  await pause(page);
});

test('timesheet upload template downloads', async ({ page }) => {
  await login(page, 'employee');
  await nav(page, '/timesheets');
  await page.getByRole('button', { name: 'Upload Timesheet' }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download Template' }).click();
  expect((await download).suggestedFilename()).toBe('timesheet-template.xlsx');
  await page.getByRole('button', { name: 'Close' }).last().click();
});

test('timer: start and stop on the current week', async ({ page }) => {
  await login(page, 'employee');
  await nav(page, '/timesheets/current');
  await step(page, 'open the timer and start it', async () => {
    await page.getByText('No active timer').click();
    const widget = page.locator('div.fixed').filter({ hasText: /timer/i }).last();
    const desc = widget.locator('input').first();
    await desc.fill(`Timer task ${RUN}`);
    await choose(widget.locator('select').first(), 'Client Portal Development');
    await widget.getByRole('button', { name: /Start/ }).click();
    await expectToast(page, /started/i);
  });
  await page.waitForTimeout(3000);
  await step(page, 'stop the timer', async () => {
    await page.getByRole('button', { name: /Stop timer/i }).first().click();
    await expectToast(page, /stopped/i);
  });
  await pause(page);
});

test('weekly and monthly log views', async ({ page }) => {
  await login(page, 'employee');
  await nav(page, '/timesheets/current');
  for (const mode of ['Weekly Log', 'Monthly Log', 'Daily Log']) {
    await step(page, mode, async () => {
      await page.getByRole('button', { name: /(Daily|Weekly|Monthly) Log/ }).first().click();
      await page.getByRole('button', { name: mode, exact: true }).last().click();
      await page.waitForLoadState('networkidle');
      await expect(page.getByRole('button', { name: new RegExp(mode) }).first()).toBeVisible();
      await page.waitForTimeout(800);
    });
  }
});
