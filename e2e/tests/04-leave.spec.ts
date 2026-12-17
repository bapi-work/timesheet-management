import { Page } from '@playwright/test';
import { test, expect, login, nav, step, field, modal, expectToast, pause, apiAs, choose, isoDate, addDays, RUN, list, allowHttp, loadState } from './helpers';

test.describe.configure({ mode: 'serial' });

// A different Monday each run (approved leave can't be cancelled, so dates must not collide between runs)
const seed = parseInt(RUN, 36) % 40;
const start = (() => {
  const d = new Date(new Date().getFullYear() + 1, 0, 5 + seed * 7); // a week in next year's first ~10 months
  return addDays(d, -((d.getDay() + 6) % 7)); // that week's Monday
})();
const A = { start: isoDate(start), end: isoDate(addDays(start, 1)) }; // approved: Mon–Tue
const R = { start: isoDate(addDays(start, 3)), end: isoDate(addDays(start, 3)) }; // rejected: Thu
const C = { start: isoDate(addDays(start, 4)), end: isoDate(addDays(start, 4)) }; // cancelled: Fri
const reason = (k: string) => `${k} leave ${RUN}`;

test.beforeAll(async ({ request }) => {
  const hr = await apiAs(request, 'hr');
  const users = list((await hr.get('/users?limit=200')).data, 'users');
  const john = users.find((u: any) => u.email === 'john.doe@acme.com');
  for (const year of [start.getFullYear()]) {
    for (const leaveType of ['ANNUAL', 'SICK']) await hr.put('/leave/balances', { userId: john.id, leaveType, year, entitled: 365 });
  }
});

async function requestLeave(page: Page, type: string, from: string, to: string, why: string) {
  await page.getByRole('button', { name: 'Request Leave' }).click();
  const m = modal(page);
  await field(m, 'Leave Type').selectOption(type);
  await field(m, 'Start Date').fill(from);
  await field(m, 'End Date').fill(to);
  await field(m, 'Reason').fill(why);
  await m.getByRole('button', { name: 'Submit Request' }).click();
  await expectToast(page, 'Leave request submitted');
}

test('employee requests three leaves', async ({ page }) => {
  await login(page, 'employee');
  await nav(page, '/leave');
  await step(page, 'annual leave (2 days)', () => requestLeave(page, 'ANNUAL', A.start, A.end, reason('Family trip')));
  await step(page, 'sick leave (1 day)', () => requestLeave(page, 'SICK', R.start, R.end, reason('Doctor visit')));
  await step(page, 'annual leave to cancel', () => requestLeave(page, 'ANNUAL', C.start, C.end, reason('Maybe')));
  await step(page, 'overlapping request is refused', async () => {
    await page.getByRole('button', { name: 'Request Leave' }).click();
    const m = modal(page);
    await field(m, 'Leave Type').selectOption('ANNUAL');
    await field(m, 'Start Date').fill(A.start);
    await field(m, 'End Date').fill(A.start);
    const resp = page.waitForResponse(r => r.url().includes('/leave/requests') && r.request().method() === 'POST');
    allowHttp(page, 409);
    await m.getByRole('button', { name: 'Submit Request' }).click();
    expect((await resp).status()).toBe(409);
    await expect(page.getByText(/overlaps/i).first()).toBeVisible();
    await m.getByRole('button', { name: 'Cancel' }).click();
  });
  await step(page, 'cancel one request', async () => {
    const row = page.locator('div, tr').filter({ hasText: reason('Maybe') }).filter({ has: page.getByRole('button', { name: 'Cancel' }) }).last();
    await row.getByRole('button', { name: 'Cancel' }).click();
    await expectToast(page, 'Cancelled');
  });
  await pause(page);
});

test('HR approves one request and rejects another', async ({ page }) => {
  await login(page, 'hr');
  await nav(page, '/leave');
  await page.getByRole('button', { name: 'HR Admin' }).click();
  await page.getByRole('button', { name: 'PENDING', exact: true }).click();
  await page.waitForLoadState('networkidle');
  await step(page, 'approve annual leave', async () => {
    const row = page.locator('div, tr').filter({ hasText: reason('Family trip') }).filter({ has: page.getByRole('button', { name: 'Approve' }) }).last();
    await row.getByRole('button', { name: 'Approve' }).click();
    await expectToast(page, 'Leave approved');
  });
  await step(page, 'reject sick leave with a reason', async () => {
    const row = page.locator('div, tr').filter({ hasText: reason('Doctor visit') }).filter({ has: page.getByRole('button', { name: 'Reject' }) }).last();
    await row.getByRole('button', { name: 'Reject' }).click();
    await page.getByPlaceholder('Explain why...').fill('Please attach a medical certificate.');
    await page.getByRole('button', { name: /^Reject/ }).last().click();
    await expectToast(page, 'Leave rejected');
  });
  await pause(page);
});

test('employee sees the outcomes', async ({ page }) => {
  await login(page, 'employee');
  await nav(page, '/leave');
  await expect(page.locator('div, tr').filter({ hasText: reason('Family trip') }).getByText(/approved/i).first()).toBeVisible();
  await expect(page.locator('div, tr').filter({ hasText: reason('Doctor visit') }).getByText(/rejected/i).first()).toBeVisible();
  await expect(page.locator('div, tr').filter({ hasText: reason('Maybe') }).getByText(/cancelled/i).first()).toBeVisible();
  await pause(page, 1200);
});

test('HR manages balances and public holidays', async ({ page }) => {
  const S = loadState();
  await login(page, 'hr');
  await nav(page, '/leave');
  await page.getByRole('button', { name: 'HR Admin' }).click();
  await step(page, 'add a leave balance for the new employee', async () => {
    await page.getByRole('button', { name: 'Add Balance' }).click();
    const m = modal(page);
    await choose(m.locator('select').nth(0), `${S.first} ${S.last}`);
    await m.locator('select').nth(1).selectOption('ANNUAL');
    await m.getByPlaceholder('e.g. 14').fill('18');
    await m.getByRole('button', { name: /Add|Save/ }).last().click();
    await expectToast(page, 'Balance added');
  });
  await step(page, 'search balances', async () => {
    await page.getByPlaceholder('Search employee...').fill(S.last);
    await expect(page.getByText(`${S.first} ${S.last}`).first()).toBeVisible();
  });
  const holiday = `Founders Day ${RUN}`;
  await step(page, 'add a public holiday', async () => {
    await page.getByRole('button', { name: 'Add Holiday' }).click();
    const m = modal(page);
    await m.getByPlaceholder("e.g. New Year's Day").fill(holiday);
    await field(m, 'Date').fill(isoDate(addDays(start, 14)));
    await m.getByRole('button', { name: 'Add Holiday' }).click();
    await expectToast(page, 'Holiday added');
    await expect(page.getByText(holiday)).toBeVisible();
  });
  await step(page, 'remove the holiday', async () => {
    await page.locator('div, tr').filter({ hasText: holiday }).getByRole('button', { name: 'Delete holiday' }).last().click();
    await expectToast(page, 'Holiday removed');
  });
  await step(page, 'export leave requests as CSV', async () => {
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export CSV' }).click();
    expect((await download).suggestedFilename()).toMatch(/\.csv$/);
  });
  await pause(page);
});
