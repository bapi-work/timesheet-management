import fs from 'fs';
import path from 'path';
import { test, expect, login, nav, step, field, modal, expectToast, pause, RUN, choose, STATE_FILE } from './helpers';

// Names shared with later specs (written to a small state file so they can find what was created)
// STATE_FILE lives in helpers so other specs can read it without importing this file's tests
const S = {
  dept: `QA Dept ${RUN}`, deptCode: `QA${RUN}`,
  first: 'Priya', last: `Tester${RUN}`, empId: `E2E${RUN}`, email: `priya.${RUN.toLowerCase()}@acme.com`,
  team: `Squad ${RUN}`, client: `Globex ${RUN}`, clientCode: `GLX${RUN}`,
  project: `Website Revamp ${RUN}`, projectCode: `WEB${RUN}`, task: `UI Design ${RUN}`,
  tempPassword: '',
};

test.describe.configure({ mode: 'serial' });

test.afterAll(() => {
  fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
  fs.writeFileSync(STATE_FILE, JSON.stringify(S, null, 2));
});

test('departments: create, edit', async ({ page }) => {
  await login(page, 'admin');
  await nav(page, '/departments');
  await step(page, 'create department', async () => {
    await page.getByRole('button', { name: 'New Department' }).first().click();
    const m = modal(page);
    await field(m, 'Department Name').fill(S.dept);
    await field(m, 'Code').fill(S.deptCode);
    await field(m, 'Cost Center').fill('CC-100');
    await field(m, 'Description').fill('Created by the end-to-end test');
    await field(m, 'Department Manager').selectOption({ label: 'HR Manager (EMP002)' });
    await m.getByRole('button', { name: /Create Department/ }).click();
    await expect(page.getByText(S.dept)).toBeVisible();
  });
  await step(page, 'edit department', async () => {
    const card = page.locator('.card, [class*="rounded"]').filter({ hasText: S.dept }).filter({ has: page.getByRole('button', { name: 'Edit' }) }).last();
    await card.getByRole('button', { name: 'Edit' }).click();
    const m = modal(page);
    await field(m, 'Cost Center').fill('CC-200');
    await m.getByRole('button', { name: /Save|Update/ }).click();
    await expect(page.getByText('CC-200').first()).toBeVisible();
  });
  await pause(page);
});

test('employees: add, search, view, edit', async ({ page }) => {
  await login(page, 'admin');
  await nav(page, '/employees');
  await step(page, 'add employee', async () => {
    await page.getByRole('button', { name: 'Add Employee' }).click();
    const m = modal(page);
    await field(m, 'First Name').fill(S.first);
    await field(m, 'Last Name').fill(S.last);
    await field(m, 'Employee ID').fill(S.empId);
    await field(m, 'Email').fill(S.email);
    await field(m, 'Role').selectOption({ label: 'Employee' });
    await field(m, 'Department').selectOption({ label: S.dept });
    await field(m, 'Designation').fill('QA Engineer');
    await m.getByRole('button', { name: 'Create Employee' }).click();
    const toast = page.locator('[role="status"]').filter({ hasText: 'Temp password' }).first();
    await expect(toast).toBeVisible();
    S.tempPassword = ((await toast.innerText()).match(/Temp password:\s*(\S+)/) || [])[1] || '';
    expect(S.tempPassword, 'temporary password shown').not.toBe('');
  });
  await step(page, 'search for the new employee', async () => {
    await page.getByPlaceholder(/search/i).first().fill(S.last);
    await expect(page.getByText(`${S.first} ${S.last}`)).toBeVisible();
  });
  await step(page, 'edit employee', async () => {
    await page.locator('tr').filter({ hasText: S.email }).getByRole('button', { name: 'Edit' }).click();
    const m = modal(page);
    await field(m, 'Designation').fill('Senior QA Engineer');
    await field(m, 'Phone').fill('+1 555 0100');
    await m.getByRole('button', { name: /Save|Update/ }).click();
    await expectToast(page, 'Employee updated');
  });
  await step(page, 'view employee detail', async () => {
    await page.locator('tr').filter({ hasText: S.email }).getByRole('link', { name: 'View' }).click();
    await expect(page.getByText(S.empId).first()).toBeVisible();
    await expect(page.getByText('Senior QA Engineer').first()).toBeVisible();
  });
  await pause(page);
});

test('teams: create and add members', async ({ page }) => {
  await login(page, 'admin');
  await nav(page, '/teams');
  await step(page, 'create team', async () => {
    await page.getByRole('button', { name: /New Team/ }).first().click();
    const m = modal(page);
    await field(m, 'Team Name').fill(S.team);
    await field(m, 'Description').fill('Quality assurance squad');
    await field(m, 'Department').selectOption({ label: S.dept });
    await field(m, 'Team Lead').selectOption({ label: 'HR Manager' });
    await m.getByRole('button', { name: /Create Team/ }).click();
    await expect(page.getByText(S.team)).toBeVisible();
  });
  await step(page, 'add members', async () => {
    const card = page.locator('.card').filter({ hasText: S.team });
    await card.getByRole('button', { name: 'Members' }).click();
    for (const member of ['John Doe', `${S.first} ${S.last}`]) {
      await card.getByRole('button', { name: /^Add$/ }).click();
      const m = modal(page);
      await choose(m.locator('select').first(), member);
      await m.getByRole('button', { name: /Add/ }).last().click();
      await expectToast(page, 'Member added');
      await expect(card.getByText(member)).toBeVisible();
    }
  });
  await pause(page);
});

test('clients: create, edit, assign employee', async ({ page }) => {
  await login(page, 'admin');
  await nav(page, '/clients');
  await step(page, 'create client', async () => {
    await page.getByRole('button', { name: 'New Client' }).first().click();
    const m = modal(page);
    await field(m, 'Client Name').fill(S.client);
    await field(m, 'Client Code').fill(S.clientCode);
    await field(m, 'Website').fill('https://globex.example');
    await field(m, 'Contact Person').fill('Hank Scorpio');
    await field(m, 'Contact Email').fill('hank@globex.example');
    await field(m, 'City').fill('Springfield');
    await field(m, 'Country').fill('USA');
    await field(m, 'Tax Type').selectOption({ label: 'EIN (US)' });
    await field(m, 'Tax ID / VAT Number').fill('12-3456789');
    await m.getByRole('button', { name: 'Create Client' }).click();
    await expect(page.getByRole('link', { name: S.client })).toBeVisible();
  });
  await step(page, 'edit client', async () => {
    const card = page.locator('.card').filter({ has: page.getByRole('link', { name: S.client }) });
    await card.getByRole('button', { name: 'Edit client' }).click();
    const m = modal(page);
    await field(m, 'Contact Phone').fill('+1 555 0199');
    await m.getByRole('button', { name: /Save|Update/ }).click();
    await expect(m).toBeHidden();
  });
  await step(page, 'open client and assign an employee', async () => {
    await page.getByRole('link', { name: S.client }).click();
    await expect(page.getByRole('heading', { name: S.client })).toBeVisible();
    await page.getByRole('button', { name: 'Add Employee' }).click();
    const m = modal(page);
    await choose(m.locator('select').first(), 'John Doe');
    await m.getByRole('button', { name: /Add/ }).last().click();
    await expectToast(page, 'Member added');
  });
  await pause(page);
});

test('projects: create, add task, add member, set budget', async ({ page }) => {
  await login(page, 'admin');
  await nav(page, '/projects');
  await step(page, 'create project', async () => {
    await page.getByRole('button', { name: 'New Project' }).first().click();
    const m = modal(page);
    await field(m, 'Client').selectOption({ label: S.client });
    await field(m, 'Project Name').fill(S.project);
    await field(m, 'Code').fill(S.projectCode);
    await field(m, 'Description').fill('Redesign of the public website');
    await field(m, 'Budget Hours').fill('120');
    await field(m, 'Type').selectOption({ label: 'Billable' });
    await m.getByRole('button', { name: 'Create Project' }).click();
    await expect(page.getByText(S.project).first()).toBeVisible();
  });
  await step(page, 'open project and add a task', async () => {
    await page.getByRole('link').filter({ hasText: S.project }).first().click();
    await expect(page.getByRole('heading', { name: S.project })).toBeVisible();
    await page.getByRole('button', { name: 'Add Task' }).click();
    const m = modal(page);
    await m.getByPlaceholder('e.g. Frontend development').fill(S.task);
    await m.getByPlaceholder('e.g. 40').fill('40');
    await m.getByRole('button', { name: /Create|Save|Add/ }).last().click();
    await expectToast(page, 'Task created');
    await expect(page.getByText(S.task)).toBeVisible();
  });
  await step(page, 'add team members', async () => {
    for (const member of ['John Doe', `${S.first} ${S.last}`]) {
      await page.getByRole('button', { name: 'Add Member' }).click();
      const m = modal(page);
      await choose(m.locator('select').first(), member);
      await m.getByRole('button', { name: /Add/ }).last().click();
      await expectToast(page, 'Member added');
    }
    await expect(page.getByText(/Team Members \(2\)/)).toBeVisible();
  });
  await step(page, 'edit task', async () => {
    await page.getByRole('button', { name: 'Edit task' }).last().click();
    const m = modal(page);
    await m.getByPlaceholder('e.g. 40').fill('60');
    await m.getByRole('button', { name: /Save|Update/ }).last().click();
    await expectToast(page, 'Task updated');
  });
  await pause(page);
});

test('new employee must change the temporary password at first sign-in', async ({ page, request }) => {
  expect(S.tempPassword).not.toBe('');
  await login(page, { email: S.email, password: S.tempPassword });
  await expect(page).toHaveURL(/change-password/);
  const newPassword = `Welcome@${RUN}1`;
  await step(page, 'set a new password', async () => {
    const pw = page.locator('input[type="password"]');
    const count = await pw.count();
    // current + new + confirm, or new + confirm
    if (count >= 3) { await pw.nth(0).fill(S.tempPassword); await pw.nth(1).fill(newPassword); await pw.nth(2).fill(newPassword); }
    else { await pw.nth(0).fill(newPassword); await pw.nth(1).fill(newPassword); }
    await page.getByRole('button', { name: /change|update|save|set/i }).first().click();
    await expect(page).toHaveURL(/dashboard|\/$/);
  });
  S.tempPassword = newPassword;
  await step(page, 'new employee sees the projects they were added to', async () => {
    await nav(page, '/projects');
    await expect(page.getByText(S.project).first()).toBeVisible();
  });
  await pause(page);
});
