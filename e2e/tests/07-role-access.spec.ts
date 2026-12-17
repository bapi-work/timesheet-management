import { test, expect, login, step, pause, RUN, apiAs, API, Who } from './helpers';

test.describe.configure({ mode: 'serial' });

type Account = { email: string; password: string; label: string };
const accounts: Account[] = [
  { email: 'john.doe@acme.com', password: 'Employee@123', label: 'Employee' },
  { email: 'hr@acme.com', password: 'HRAdmin@123', label: 'HR Admin' },
  { email: 'admin@acme.com', password: 'Admin@123', label: 'System Admin' },
];

// Roles the demo data doesn't include: create them, and set a real password as a new user would
test.beforeAll(async ({ request }) => {
  const admin = await apiAs(request, 'admin' as Who);
  for (const [role, label] of [['DEPARTMENT_MANAGER', 'Department Manager'], ['PAYROLL_ADMIN', 'Payroll Admin'], ['TEAM_LEAD', 'Team Lead']] as const) {
    const email = `${role.toLowerCase()}.${RUN.toLowerCase()}@acme.com`;
    const created = await admin.post('/users', {
      employeeId: `${role.slice(0, 3)}${RUN}`, email, firstName: label.split(' ')[0], lastName: `${label.split(' ')[1]} ${RUN}`, role,
    });
    expect(created.status, JSON.stringify(created.data)).toBe(201);
    const login1 = await request.post(`${API}/auth/login`, { data: { email, password: created.data.tempPassword } });
    const token = (await login1.json()).accessToken;
    const password = `Role@${RUN}x9`;
    const changed = await request.post(`${API}/auth/change-password`, {
      headers: { Authorization: `Bearer ${token}` }, data: { currentPassword: created.data.tempPassword, newPassword: password },
    });
    expect(changed.ok(), await changed.text()).toBeTruthy();
    accounts.push({ email, password, label });
  }
});

test('every role can open every page in its menu without errors', async ({ page }) => {
  test.setTimeout(300_000);
  for (const acct of accounts) {
    await step(page, `${acct.label}: sign in`, () => login(page, acct));
    const links = await page.locator('aside nav a[href^="/"], aside a[href^="/"]').evaluateAll(els =>
      [...new Set(els.map(e => e.getAttribute('href')!).filter(h => h && h !== '/'))]);
    expect(links.length, `${acct.label} has menu items`).toBeGreaterThan(3);
    for (const href of links) {
      await step(page, `${acct.label}: ${href}`, async () => {
        await page.locator(`aside a[href="${href}"]`).first().click();
        await page.waitForLoadState('networkidle');
        await expect(page).toHaveURL(new RegExp(href.replace(/\//g, '\\/') + '([?#].*)?$'));
        await expect(page.locator('main, body').first()).not.toContainText(/Something went wrong|Unexpected Application Error|Page not found/i);
        await page.waitForTimeout(350);
      });
    }
    test.info().annotations.push({ type: 'menu', description: `${acct.label}: ${links.join(' ')}` });
  }
});

test('menus match each role', async ({ page }) => {
  const expectations: [string, string[], string[]][] = [
    ['Employee', ['/timesheets/current', '/leave', '/expenses'], ['/approvals', '/employees', '/admin', '/payroll']],
    ['Payroll Admin', ['/payroll'], ['/admin', '/backup']],
    ['Department Manager', ['/approvals'], ['/admin', '/backup', '/payroll']],
    ['System Admin', ['/admin', '/backup', '/employees', '/approvals'], []],
  ];
  for (const [label, has, hasNot] of expectations) {
    const acct = accounts.find(a => a.label === label)!;
    await step(page, label, async () => {
      await login(page, acct);
      for (const h of has) await expect(page.locator(`aside a[href="${h}"]`).first()).toBeVisible();
      for (const h of hasNot) await expect(page.locator(`aside a[href="${h}"]`)).toHaveCount(0);
    });
  }
  await pause(page);
});

test('mobile layout: menu opens and navigates', async ({ page }) => {
  const original = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  try {
    await login(page, 'employee');
    await step(page, 'open the menu and go to Leave', async () => {
      await page.getByRole('button', { name: 'Open menu' }).click();
      await page.locator('aside a[href="/leave"]:visible').click();
      await expect(page).toHaveURL(/\/leave/);
      await expect(page.getByRole('heading', { name: 'Leave Management' })).toBeVisible();
      // The menu closes itself after choosing a page
      await expect(page.locator('aside a[href="/leave"]:visible')).toHaveCount(0);
    });
    await step(page, 'no sideways scrolling', async () => {
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow).toBeLessThanOrEqual(1);
    });
    await pause(page, 1200);
  } finally {
    if (original) await page.setViewportSize(original);
  }
});
