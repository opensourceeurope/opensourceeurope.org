import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

// These tests run against the dev server of functions/contribution-request.
// Its stand-in for Open Collective logs in a new admin each time.
const axe = async (page: Page) =>
  expect((await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()).violations).toEqual([]);

async function login(page: Page, hash = '') {
  await page.goto(`/contribution-request/${hash}`);
  await page.locator('[data-contribution-request][data-ready]').waitFor();
  const popup = page.waitForEvent('popup');
  await page.getByRole('button', { name: 'Log in with Open Collective' }).click();
  await popup;
  await expect(page.getByText('You are logged in as Ada Admin.')).toBeVisible();
}

const PREFILL = '#collective=demo-docs&company=Example+GmbH&address=Street+1,+10115+Berlin,+Germany&reference=PO-4711&amount=3300.00';
const issue = (page: Page) => page.getByRole('button', { name: 'Issue the document' });

test.describe('documents', () => {
  test('without JavaScript both pages say what to do', async ({ page }, info) => {
    test.skip(info.project.name !== 'no-js', 'no-JS check');
    for (const [path, text] of [['/contribution-request/', 'This form needs JavaScript.'], ['/verify/', 'This check needs JavaScript.']]) {
      await page.goto(path);
      await expect(page.getByText(text)).toBeVisible();
      await expect(page.locator('.doc__app')).toBeHidden();
    }
  });

  test.describe('with JavaScript', () => {
    test.beforeEach(({}, info) => test.skip(info.project.name === 'no-js', 'needs JavaScript'));

    test('an admin issues a document from a prepared link, and the company verifies it', async ({ page, context }) => {
      await login(page, PREFILL);
      await expect(page.getByLabel('Collective or project*')).toHaveValue('demo-docs');
      await expect(page.getByLabel('Company name*')).toHaveValue('Example GmbH');
      await expect(page.getByText('about EUR 2,970.00 reaches the budget')).toBeVisible();
      const confirm = page.getByLabel('The company gets nothing in return for this donation.');
      await expect(confirm).not.toBeChecked();
      await confirm.check();
      await issue(page).click();

      const heading = page.getByRole('heading', { name: /^Document OSE-CR-\d{4}-\d{3,} is ready$/ });
      await expect(heading).toBeVisible();
      const number = (await heading.textContent())!.match(/OSE-CR-\d{4}-\d+/)![0];
      const saved = page.waitForEvent('download');
      await page.getByRole('button', { name: 'Download the PDF' }).click();
      const download = await saved;
      expect(download.suggestedFilename()).toBe(`${number}.pdf`);
      expect(readFileSync((await download.path())!).subarray(0, 5).toString()).toBe('%PDF-');
      const entry = page.locator('[data-documents] li', { hasText: number });
      await expect(entry).toContainText('Example GmbH, EUR 3,300.00');
      await axe(page);

      const address = (await page.getByRole('link', { name: 'Open the verification page' }).getAttribute('href'))!;
      const donor = await context.newPage();
      await donor.goto(address);
      await expect(donor.getByRole('heading', { name: 'OSE issued this document' })).toBeVisible();
      const result = donor.locator('[data-result]');
      for (const text of [number, 'Example GmbH', 'Demo Docs (opencollective.com/demo-docs)', 'Demo Collective (opencollective.com/demo-collective)', 'EUR 3,300.00', 'BE71 0961 2345 6769', `demo-docs ${number}`, 'an admin of opencollective.com/demo-docs: Ada Admin']) {
        await expect(result).toContainText(text);
      }
      await axe(donor);
      const original = donor.waitForEvent('download');
      await donor.getByRole('button', { name: 'Download the original PDF' }).click();
      expect((await original).suggestedFilename()).toBe(`${number}.pdf`);

      await entry.getByRole('button', { name: 'Cancel' }).click();
      await entry.getByRole('button', { name: 'Confirm the cancellation' }).click();
      await expect(page.getByText(`Document ${number} is canceled.`)).toBeVisible();
      await expect(entry.getByRole('button', { name: /Cancel|Confirm/ })).toHaveCount(0);
      await donor.reload();
      await expect(donor.getByRole('heading', { name: 'This document is canceled' })).toBeVisible();
      await expect(result).not.toContainText('BE71');

      expect(await context.cookies()).toEqual([]);
      expect(await page.evaluate(() => [localStorage.length, sessionStorage.length])).toEqual([0, 0]);
      expect(new URL(page.url()).search).toBe('');
    });

    test('wrong fields are marked and the first one gets the focus', async ({ page }) => {
      await login(page);
      await page.getByLabel('Company name*').fill('Example GmbH');
      await page.getByLabel('Company address*').fill('Pay to BE71 0961 2345 6769');
      await page.getByLabel('Amount in EUR*').fill('1.000');
      await issue(page).click();
      const address = page.getByLabel('Company address*');
      await expect(address).toBeFocused();
      await expect(address).toHaveAttribute('aria-invalid', 'true');
      await expect(address).toHaveAccessibleDescription(/Leave out account numbers/);
      await expect(page.getByLabel('Amount in EUR*')).toHaveAccessibleDescription(/Enter an amount/);
      await expect(page.getByLabel('Company name*')).not.toHaveAttribute('aria-invalid', 'true');
      await expect(page.locator('[data-result]')).toBeHidden();
      await axe(page);
    });

    test('a link for an account of someone else never picks another account', async ({ page }) => {
      await login(page, '#collective=other-collective&company=Example&address=Street&amount=10');
      await expect(page.getByText('You are not an admin of "other-collective"')).toBeVisible();
      await expect(page.getByLabel('Collective or project*')).toHaveValue('');
    });

    test('a login message with another state is ignored, and names are shown as text', async ({ page, context }) => {
      await page.goto('/contribution-request/');
      await page.locator('[data-contribution-request][data-ready]').waitFor();
      await context.route(/:8083\/\?/, (route) => route.fulfill({ body: 'login' }));
      const popup = page.waitForEvent('popup');
      await page.getByRole('button', { name: 'Log in with Open Collective' }).click();
      const state = new URL((await popup).url()).searchParams.get('state');
      const asked: string[] = [];
      await page.route('http://localhost:8083/', (route) => {
        const { action, code } = route.request().postDataJSON();
        asked.push(code ?? action);
        const name = '<img src=x onerror=alert(1)>';
        const answers: Record<string, unknown> = {
          login: { session: 's', user: { name }, hostAdmin: false, accounts: [{ slug: 'x', name }] },
          list: { account: { slug: 'x', name }, blocked: false, documents: [] },
        };
        return route.fulfill({ json: answers[action], headers: { 'access-control-allow-origin': '*' } });
      });
      const other = await context.newPage();
      await other.goto('/verify/');
      const send = (message: object) => other.evaluate((m) => new BroadcastChannel('ose-documents-login').postMessage(m), message);
      await send({ state: 'forged', code: 'forged-code' });
      await send({ state, code: 'real-code' });
      await expect(page.getByRole('heading', { name: 'Documents of <img src=x onerror=alert(1)>' })).toBeVisible();
      expect(asked).toEqual(['real-code', 'list']);
      await expect(page.locator('[data-contribution-request] img')).toHaveCount(0);
    });

    test('an ended login brings the login button back and keeps the form', async ({ page }) => {
      await login(page, PREFILL);
      await page.route('http://localhost:8083/', (route) =>
        route.fulfill({ status: 401, json: { error: 'session' }, headers: { 'access-control-allow-origin': '*' } }));
      await issue(page).click();
      await expect(page.getByText('Your login ended. Log in again.')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Log in with Open Collective' })).toBeVisible();
      await expect(page.getByLabel('Company name*')).toHaveValue('Example GmbH');
    });

    test('an OSE admin opens the documents of another Collective and blocks it', async ({ page }, info) => {
      test.skip(info.project.name !== 'desktop', 'changes an account that the other project would share');
      await login(page);
      const slug = page.getByLabel('Name in the address');
      await slug.fill('no-such-account');
      await page.getByRole('button', { name: 'Show the documents' }).click();
      await expect(slug).toBeFocused();
      await expect(slug).toHaveAttribute('aria-invalid', 'true');
      await expect(slug).toHaveAccessibleDescription(/no account with this name/);
      await slug.fill('https://opencollective.com/other-collective');
      await page.getByRole('button', { name: 'Show the documents' }).click();
      await expect(page.getByRole('heading', { name: 'Documents of Other Collective' })).toBeVisible();
      await page.getByRole('button', { name: 'Issue a document for this account' }).click();
      await expect(page.getByLabel('Collective or project*')).toHaveValue('other-collective');
      await page.getByLabel('Company name*').fill('Example GmbH');
      await page.getByLabel('Company address*').fill('Street 1, Berlin');
      await page.getByLabel('Amount in EUR*').fill('10');
      await page.getByLabel('The company gets nothing in return for this donation.').check();
      await issue(page).click();
      const address = (await page.getByRole('link', { name: 'Open the verification page' }).getAttribute('href'))!;
      await page.getByRole('button', { name: 'Block new documents' }).click();
      await expect(page.getByText('This account cannot issue documents')).toBeVisible();
      await expect(page.getByRole('status').filter({ hasText: 'New documents are blocked for Other Collective.' })).toBeVisible();
      await page.route('http://localhost:8083/', (route) => route.abort());
      await page.getByRole('button', { name: 'Allow new documents' }).click();
      await expect(page.getByRole('status').filter({ hasText: 'Something went wrong.' })).toBeVisible();
      await expect(page.getByText('This account cannot issue documents')).toBeVisible();
      await page.unroute('http://localhost:8083/');
      await axe(page);
      await page.goto(address);
      await expect(page.getByRole('heading', { name: 'Write to OSE before you pay' })).toBeVisible();
      await expect(page.locator('[data-result]')).toContainText('the OSE team (opencollective.com/europe): Ada Admin');
    });

    test('a wrong code and a failed check never look like a confirmation', async ({ page }) => {
      await page.goto('/verify/');
      await page.getByLabel('Document number').fill('OSE-CR-2026-001');
      await page.getByLabel('Verification code').fill('AAAA-AAAA-AAAA-AAAA');
      await page.getByRole('button', { name: 'Check the document' }).click();
      await expect(page.getByRole('heading', { name: 'OSE cannot confirm this document' })).toBeVisible();
      await axe(page);
      await page.route('http://localhost:8083/', (route) => route.abort());
      await page.getByRole('button', { name: 'Check the document' }).click();
      await expect(page.getByText('The check did not work.')).toBeVisible();
      await expect(page.locator('[data-result]')).toBeHidden();
    });

    test('a damaged address leaves the form usable', async ({ page }) => {
      const errors: Error[] = [];
      page.on('pageerror', (err) => errors.push(err));
      await page.goto('/verify/#%E0%A4%A/x');
      await expect(page.getByLabel('Document number')).toHaveValue('');
      expect(errors).toEqual([]);
    });
  });
});
