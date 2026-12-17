import { Page } from '@playwright/test';
import { test, expect, login, nav, step, field, expectToast, pause, choose, isoDate, addDays, RUN, loadState } from './helpers';

test.describe.configure({ mode: 'serial' });

const E = { travel: `Taxi to client site ${RUN}`, meal: `Team lunch ${RUN}` };
const receipt = {
  name: 'receipt.pdf', mimeType: 'application/pdf',
  buffer: Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[]/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n'),
};

const expenseForm = (page: Page) => page.locator('form').filter({ has: page.getByRole('button', { name: /Create Expense|Save Changes/ }) });
const row = (page: Page, text: string) => page.locator('tr').filter({ hasText: text });

async function addExpense(page: Page, o: { category: string; amount: string; desc: string; project?: string; attach?: boolean }) {
  await page.getByRole('button', { name: 'Add Expense' }).first().click();
  const m = expenseForm(page);
  await field(m, 'Category').selectOption({ label: o.category });
  await field(m, 'Amount').fill(o.amount);
  await field(m, 'Currency').selectOption('USD');
  await field(m, 'Date').fill(isoDate(addDays(new Date(), -2)));
  await field(m, 'Description').fill(o.desc);
  if (o.project) await choose(field(m, 'Project'), o.project);
  await field(m, 'Notes').fill('Created by the end-to-end test');
  if (o.attach) await m.locator('input[type="file"]').setInputFiles(receipt);
  await m.getByRole('button', { name: 'Create Expense' }).click();
  await expectToast(page, 'Expense created');
  await expect(row(page, o.desc)).toBeVisible();
}

test('employee records expenses with a receipt and submits them', async ({ page }) => {
  await login(page, 'employee');
  await nav(page, '/expenses');
  await step(page, 'add travel expense with receipt', () => addExpense(page, { category: 'Travel', amount: '245.50', desc: E.travel, project: 'Client Portal Development', attach: true }));
  await step(page, 'add meal expense', () => addExpense(page, { category: 'Meals', amount: '62.00', desc: E.meal }));
  await step(page, 'edit a draft', async () => {
    await row(page, E.meal).getByRole('button', { name: /Edit/ }).click();
    const m = expenseForm(page);
    await field(m, 'Amount').fill('64.25');
    await m.getByRole('button', { name: 'Save Changes' }).click();
    await expectToast(page, 'Expense updated');
    await expect(row(page, E.meal)).toContainText('64.25');
  });
  await step(page, 'submit both for approval', async () => {
    for (const d of [E.travel, E.meal]) {
      await row(page, d).getByRole('button', { name: 'Submit' }).click();
      await expectToast(page, 'Expense submitted');
      await expect(row(page, d)).toContainText(/SUBMITTED|Pending/i);
    }
  });
  await pause(page);
});

test('manager approves one, rejects one; admin reimburses', async ({ page }) => {
  await login(page, 'admin');
  await nav(page, '/expenses');
  await step(page, 'approve travel expense', async () => {
    await row(page, E.travel).getByRole('button', { name: 'Approve' }).click();
    await expectToast(page, 'Expense approved');
  });
  await step(page, 'reject meal expense', async () => {
    await row(page, E.meal).getByRole('button', { name: 'Reject' }).click();
    const dialog = page.getByRole('dialog', { name: 'Reject Expense' });
    await expect(dialog.getByRole('button', { name: 'Reject Expense' })).toBeDisabled();
    await dialog.getByLabel('Reason').fill('Please split the bill: only your own meal can be claimed.');
    await dialog.getByRole('button', { name: 'Reject Expense' }).click();
    await expectToast(page, 'Expense rejected');
  });
  await step(page, 'reimburse the approved expense', async () => {
    await row(page, E.travel).getByRole('button', { name: 'Reimburse' }).click();
    await expectToast(page, 'Expense reimbursed');
    await expect(row(page, E.travel)).toContainText(/REIMBURSED/i);
  });
  await step(page, 'filter by status', async () => {
    await page.getByRole('button', { name: 'REIMBURSED', exact: true }).click();
    await expect(row(page, E.travel)).toBeVisible();
    await expect(row(page, E.meal)).toHaveCount(0);
    await page.getByRole('button', { name: 'All', exact: true }).click();
  });
  await pause(page);
});

test('employee sees the rejection reason, corrects and resubmits; deletes a draft', async ({ page }) => {
  await login(page, 'employee');
  await nav(page, '/expenses');
  await expect(row(page, E.travel)).toContainText(/REIMBURSED/i);
  await step(page, 'totals are shown in the expenses\' own currency', async () => {
    await expect(page.getByText(/^USD [\d,]+\.\d{2}$/).first()).toBeVisible();
    await expect(page.getByText(/^MYR /)).toHaveCount(0);
  });
  await step(page, 'rejection reason is shown', async () => {
    await expect(row(page, E.meal)).toContainText(/REJECTED/i);
    await expect(row(page, E.meal)).toContainText('only your own meal can be claimed');
  });
  await step(page, 'edit and resubmit', async () => {
    await row(page, E.meal).getByRole('button', { name: 'Edit & Resubmit' }).click();
    const m = expenseForm(page);
    await field(m, 'Amount').fill('18.50');
    await m.getByRole('button', { name: 'Save Changes' }).click();
    await expectToast(page, 'Expense updated');
    await expect(row(page, E.meal)).toContainText(/DRAFT/i);
    await row(page, E.meal).getByRole('button', { name: 'Submit' }).click();
    await expectToast(page, 'Expense submitted');
    await expect(row(page, E.meal)).toContainText(/SUBMITTED/i);
  });
  await step(page, 'delete a draft expense', async () => {
    const scratch = `Parking ${RUN}`;
    await addExpense(page, { category: 'Travel', amount: '12', desc: scratch });
    await row(page, scratch).getByRole('button', { name: 'Delete' }).click();
    await expectToast(page, 'Deleted');
    await expect(row(page, scratch)).toHaveCount(0);
  });
  await pause(page);
});

test('invoices: create with line items, send, mark paid, delete a draft', async ({ page }) => {
  const S = loadState();
  await login(page, 'admin');
  await nav(page, '/invoices');
  const createInvoice = async (items: [string, string, string][]) => {
    await page.getByRole('button', { name: 'Create Invoice' }).first().click();
    const m = page.locator('form').filter({ has: page.locator('button[type="submit"]', { hasText: 'Create Invoice' }) });
    await choose(field(m, 'Client'), S.client);
    await field(m, 'Due Date').fill(isoDate(addDays(new Date(), 30)));
    await field(m, 'Currency').selectOption('USD');
    for (let i = 0; i < items.length; i++) {
      if (i > 0) await m.getByRole('button', { name: 'Add Line Item' }).click();
      await m.locator(`input[name="items.${i}.description"]`).fill(items[i][0]);
      await m.locator(`input[name="items.${i}.quantity"]`).fill(items[i][1]);
      await m.locator(`input[name="items.${i}.unitPrice"]`).fill(items[i][2]);
    }
    await field(m, 'Payment Terms').fill('Net 30');
    await m.getByRole('button', { name: 'Create Invoice' }).click();
    await expectToast(page, 'Invoice created');
  };
  await step(page, 'create invoice with two line items', async () => {
    await createInvoice([[`Design work ${RUN}`, '10', '120'], [`Development ${RUN}`, '20', '95.5']]);
    // 10 × 120 + 20 × 95.5 = 3110
    await expect(page.locator('tr').filter({ hasText: S.client }).first()).toContainText('3110.00');
  });
  const invRow = page.locator('tr').filter({ hasText: S.client }).filter({ hasText: '3110.00' }).first();
  await step(page, 'view invoice', async () => {
    await invRow.locator('td').first().click();
    await expect(page.getByText(`Design work ${RUN}`)).toBeVisible();
    await page.getByRole('button', { name: 'Close' }).last().click();
  });
  await step(page, 'mark sent, then paid', async () => {
    await invRow.getByRole('button', { name: /Mark Sent/ }).click();
    await expectToast(page, 'Status updated');
    await expect(invRow).toContainText('SENT');
    await invRow.getByRole('button', { name: /Mark Paid/ }).click();
    await expectToast(page, 'Status updated');
    await expect(invRow).toContainText('PAID');
  });
  await step(page, 'create and delete a draft', async () => {
    await createInvoice([[`Draft item ${RUN}`, '1', '50']]);
    const draft = page.locator('tr').filter({ hasText: S.client }).filter({ hasText: '50.00' }).filter({ hasText: 'DRAFT' }).first();
    await draft.getByRole('button', { name: 'Delete' }).click();
    await expectToast(page, 'Invoice deleted');
  });
  await pause(page);
});
