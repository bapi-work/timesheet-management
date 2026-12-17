import { test as base, expect, Page, BrowserContext, APIRequestContext, Locator } from '@playwright/test';

export { expect };

export const API = process.env.E2E_API_URL || 'http://localhost:4000/api';
export const USERS = {
  admin: { email: 'admin@acme.com', password: 'Admin@123', name: 'System Administrator' },
  hr: { email: 'hr@acme.com', password: 'HRAdmin@123', name: 'HR Manager' },
  employee: { email: 'john.doe@acme.com', password: 'Employee@123', name: 'John Doe' },
};
export type Who = keyof typeof USERS;

/** Short id that keeps names unique between runs. */
export const RUN = Date.now().toString(36).slice(-5).toUpperCase();

// ─── Caption badge shown at the bottom of the screen (and therefore in the video) ───
const captionScript = () => {
  const draw = () => {
    let text: string | null = null;
    try { text = sessionStorage.getItem('e2e-caption'); } catch { return; }
    if (!text || !document.body) return;
    let el = document.getElementById('e2e-caption');
    if (!el) {
      el = document.createElement('div');
      el.id = 'e2e-caption';
      Object.assign(el.style, {
        position: 'fixed', left: '50%', bottom: '16px', transform: 'translateX(-50%)', zIndex: '2147483647',
        background: 'rgba(17,24,39,0.9)', color: '#fff', font: '600 14px system-ui, sans-serif',
        padding: '8px 18px', borderRadius: '999px', pointerEvents: 'none', boxShadow: '0 4px 14px rgba(0,0,0,.25)',
        maxWidth: '80vw', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
      });
      document.body.appendChild(el);
    }
    if (el.textContent !== text) el.textContent = text;
  };
  window.addEventListener('e2e-caption', draw);
  setInterval(draw, 300);
};

export async function caption(page: Page, text: string) {
  if (!page.url().startsWith('http')) await page.goto('/login');
  await page.evaluate(t => { sessionStorage.setItem('e2e-caption', t); dispatchEvent(new Event('e2e-caption')); }, text);
}

/** A test.step that also updates the on-screen caption. */
export async function step<T>(page: Page, title: string, fn: () => Promise<T>): Promise<T> {
  return base.step(title, async () => {
    const t = base.info();
    const file = (t.titlePath[0] || '').replace(/^.*[\\/]/, '').replace(/\.spec\.ts$/, '').replace(/^\d+-/, '').replace(/-/g, ' ');
    await caption(page, `${file} › ${t.title} › ${title}`);
    return fn();
  });
}

// ─── Per-page wiring done once, with a per-test error bucket ───
type Bucket = { errors: string[]; allowed: Set<number>; apiCalls: number; console: string[] };
const buckets = new WeakMap<Page, Bucket>();
const wiredContexts = new WeakSet<BrowserContext>();

function wire(page: Page): Bucket {
  let b = buckets.get(page);
  if (b) return b;
  b = { errors: [], allowed: new Set(), apiCalls: 0, console: [] };
  buckets.set(page, b);
  const bucket = b;
  page.on('pageerror', e => bucket.errors.push(`pageerror: ${e.message}`));
  page.on('console', m => {
    if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) bucket.console.push(m.text().slice(0, 300));
  });
  page.on('request', r => { if (r.url().includes('/api/')) bucket.apiCalls++; });
  page.on('response', r => {
    const s = r.status();
    if (!r.url().includes('/api/') || s < 400 || bucket.allowed.has(s)) return;
    bucket.errors.push(`HTTP ${s} ${r.request().method()} ${r.url().replace(/^https?:\/\/[^/]+/, '')}`);
  });
  // Native confirm() dialogs guard deletes: accept them, as a user would
  page.on('dialog', d => d.accept().catch(() => undefined));
  return bucket;
}

/** Let this test see a given HTTP error status without failing (e.g. 401 for a wrong password). */
export function allowHttp(page: Page, ...statuses: number[]) {
  statuses.forEach(s => wire(page).allowed.add(s));
}

const FULL_VIDEO = !!process.env.FULL_VIDEO;

// In FULL_VIDEO mode every test shares one tab, so the whole run is a single continuous recording.
const sharedPageTest = base.extend<{}, { sharedContext: BrowserContext }>({
  sharedContext: [async ({ browser }, use, workerInfo) => {
    const u = workerInfo.project.use;
    const ctx = await browser.newContext({
      baseURL: u.baseURL, viewport: u.viewport ?? { width: 1440, height: 900 }, acceptDownloads: true,
      recordVideo: { dir: 'videos-full', size: u.viewport ?? { width: 1440, height: 900 } },
    });
    await use(ctx);
    await ctx.close();
  }, { scope: 'worker' }],
  page: async ({ sharedContext }, use) => {
    const page = sharedContext.pages()[0] ?? await sharedContext.newPage();
    await use(page);
  },
});

export const test = (FULL_VIDEO ? sharedPageTest : base).extend<{ guard: void }>({
  guard: [async ({ page }, use, testInfo) => {
    const ctx = page.context();
    if (!wiredContexts.has(ctx)) { wiredContexts.add(ctx); await ctx.addInitScript(captionScript); }
    const b = wire(page);
    b.errors = []; b.allowed = new Set(); b.apiCalls = 0; b.console = [];
    await use();
    testInfo.annotations.push({ type: 'api-calls', description: String(b.apiCalls) });
    for (const c of [...new Set(b.console)]) testInfo.annotations.push({ type: 'console-error', description: c });
    if (testInfo.status === testInfo.expectedStatus) {
      expect(b.errors, `Unexpected errors during "${testInfo.title}":\n${b.errors.join('\n')}`).toEqual([]);
    }
  }, { auto: true }],
}) as typeof base;

// ─── UI helpers ───
export async function logoutIfNeeded(page: Page) {
  if (!page.url().startsWith('http')) return;
  const logout = page.getByRole('button', { name: /^Logout$/ });
  if (await logout.isVisible().catch(() => false)) {
    await logout.click();
    await page.waitForURL(/\/login/);
  }
}

export async function login(page: Page, who: Who | { email: string; password: string }) {
  const u = typeof who === 'string' ? USERS[who] : who;
  await logoutIfNeeded(page);
  await page.goto('/login');
  await caption(page, `Sign in as ${u.email}`);
  await page.fill('input[type="email"]', u.email);
  await page.fill('input[autocomplete="current-password"]', u.password);
  await page.click('button[type="submit"]');
  await page.waitForURL(url => !url.pathname.startsWith('/login'), { timeout: 20_000 });
  await page.waitForLoadState('networkidle');
}

/** Navigate with the sidebar when the link is there (as a user would), otherwise by URL. */
export async function nav(page: Page, path: string) {
  const link = page.locator(`aside a[href="${path}"]`).first();
  if (await link.isVisible().catch(() => false)) await link.click();
  else await page.goto(path);
  await expect(page).toHaveURL(new RegExp(path.replace(/[/?]/g, m => '\\' + m) + '([?#].*)?$'));
  await page.waitForLoadState('networkidle');
  await expect(page.locator('body')).not.toContainText(/Something went wrong|Unexpected Application Error/i);
}

/** Field located by the text of the label that precedes it (labels here aren't linked with htmlFor). */
export function field(scope: Page | Locator, label: string): Locator {
  const lit = label.includes('"') ? `'${label}'` : `"${label}"`;
  return scope.locator(`xpath=.//label[starts-with(normalize-space(.), ${lit})]/following::*[self::input or self::select or self::textarea][1]`).first();
}

/** The open modal dialog (the topmost fixed overlay). */
export function modal(page: Page): Locator {
  return page.locator('div.fixed.inset-0').filter({ has: page.locator('form, button') }).last();
}

export async function expectToast(page: Page, text: string | RegExp) {
  await expect(page.locator('[role="status"]').filter({ hasText: text }).first()).toBeVisible({ timeout: 10_000 });
}

export async function pause(page: Page, ms = 700) {
  await page.waitForTimeout(ms);
}

// ─── API helpers for setup and clean-up (not the behaviour under test) ───
export async function apiAs(request: APIRequestContext, who: Who) {
  const r = await request.post(`${API}/auth/login`, { data: { email: USERS[who].email, password: USERS[who].password } });
  expect(r.ok(), `API login ${who}: ${await r.text()}`).toBeTruthy();
  const { accessToken } = await r.json();
  const headers = { Authorization: `Bearer ${accessToken}` };
  const call = async (method: 'get' | 'post' | 'put' | 'delete', path: string, data?: unknown) => {
    const res = await request[method](`${API}${path}`, { headers, data });
    const body = await res.text();
    let json: any = body;
    try { json = JSON.parse(body); } catch { /* not JSON */ }
    return { ok: res.ok(), status: res.status(), data: json };
  };
  return {
    get: (p: string) => call('get', p),
    post: (p: string, d?: unknown) => call('post', p, d ?? {}),
    put: (p: string, d?: unknown) => call('put', p, d ?? {}),
    del: (p: string) => call('delete', p),
  };
}

export const list = (d: any, key?: string) => (key && d?.[key]) || d?.data || d?.items || (Array.isArray(d) ? d : []);

export function isoDate(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export function addDays(d: Date, n: number) {
  const x = new Date(d); x.setDate(x.getDate() + n); return x;
}

/** Select the first option whose visible text contains `text`. */
export async function choose(select: Locator, text: string) {
  await expect(select.locator('option', { hasText: text }).first()).toBeAttached();
  const value = await select.locator('option', { hasText: text }).first().getAttribute('value');
  await select.selectOption(value ?? { label: text });
}

/** Names created by the organisation-setup spec, shared with later specs. */
export const STATE_FILE = require('path').join(__dirname, '..', '.state', 'e2e-state.json');
export function loadState(): Record<string, string> {
  return JSON.parse(require('fs').readFileSync(STATE_FILE, 'utf8'));
}
