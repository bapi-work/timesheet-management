import { test, expect, USERS, login, step, allowHttp, caption, pause } from './helpers';

test.describe('Authentication', () => {
  test('rejects a wrong password', async ({ page }) => {
    allowHttp(page, 401);
    await page.goto('/login');
    await caption(page, 'Authentication › wrong password is rejected');
    await page.evaluate(() => localStorage.removeItem('auth-storage'));
    await page.context().clearCookies();
    await page.goto('/login');
    await page.fill('input[type="email"]', USERS.employee.email);
    await page.fill('input[autocomplete="current-password"]', 'WrongPass@1');
    await page.click('button[type="submit"]');
    await expect(page.getByText(/invalid credentials/i).first()).toBeVisible();
    await expect(page).toHaveURL(/\/login/);
  });

  test('validates the sign-in form', async ({ page }) => {
    await page.goto('/login');
    await caption(page, 'Authentication › form validation');
    await page.click('button[type="submit"]');
    await expect(page.locator('.error-msg').first()).toBeVisible();
    await page.fill('input[type="email"]', 'not-an-email');
    await page.click('button[type="submit"]');
    await expect(page.locator('.error-msg').first()).toBeVisible();
  });

  test('protected pages redirect to sign-in', async ({ page }) => {
    await page.goto('/employees');
    await expect(page).toHaveURL(/\/login/);
  });

  test('session survives a page reload, logout ends it', async ({ page }) => {
    await login(page, 'employee');
    await expect(page).toHaveURL(/dashboard/);
    await step(page, 'reload keeps the session', async () => {
      await page.reload();
      await page.waitForLoadState('networkidle');
      await expect(page).toHaveURL(/dashboard/);
      await expect(page.getByText('John Doe').first()).toBeVisible();
    });
    await step(page, 'logout', async () => {
      await page.getByRole('button', { name: /^Logout$/ }).click();
      await expect(page).toHaveURL(/\/login/);
      await page.goto('/dashboard');
      await expect(page).toHaveURL(/\/login/);
    });
  });

  test('employees cannot open admin pages', async ({ page }) => {
    await login(page, 'employee');
    for (const path of ['/admin', '/employees', '/payroll', '/backup', '/approvals']) {
      await step(page, `blocked: ${path}`, async () => {
        await page.goto(path);
        await page.waitForLoadState('networkidle');
        await expect(page).not.toHaveURL(new RegExp(path + '$'));
      });
    }
    await expect(page.locator('aside')).not.toContainText('Payroll');
    await pause(page);
  });
});
