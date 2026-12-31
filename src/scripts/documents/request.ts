import { formatAmount, parseAmount } from '../../../functions/contribution-request/src/amount';
import type { ContributionRequestTexts } from '../../lib/sections';
import { ApiError, call, el, fill, savePdf, showDate, type PdfAnswer } from './api';
import { finishLogin, prepareLogin } from './login';

type Account = { slug: string; name: string; parent?: string };
type LoginAnswer = { session: string; user: { name: string }; hostAdmin: boolean; accounts: Account[] };
type Doc = { number: string; status: 'issued' | 'canceled'; issuedOn: string; company: string; amount: string; verifyUrl: string };
type ListAnswer = { account: Account; blocked: boolean; documents: Doc[] };

const FIELDS = ['account', 'company', 'address', 'reference', 'contribution', 'amount', 'nothingInReturn'] as const;
/** The values that a link may fill in, after the # of the address. The confirmation is never one of them. */
const PREFILL = ['company', 'address', 'reference', 'contribution', 'amount'] as const;

export function initContributionRequest(root: HTMLElement): void {
  const endpoint = root.dataset.endpoint!;
  const texts = JSON.parse(root.dataset.texts!) as ContributionRequestTexts;
  const part = <T extends HTMLElement>(name: string) => root.querySelector<T>(`[data-${name}]`)!;
  const form = part<HTMLFormElement>('form');
  const field = (name: string) => form.elements.namedItem(name) as HTMLInputElement;
  const labelOf = (a: Account) => (a.parent ? fill(texts.form.account.project_of, { name: a.name, parent: a.parent }) : a.name);
  const select = form.elements.namedItem('account') as HTMLSelectElement;
  const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  const loginButton = part<HTMLButtonElement>('login-button');
  const loginStatus = part('login-status');
  const status = part('status');
  const result = part('result');
  const documents = part('documents');
  const hostDocuments = part('host-documents');
  const hostStatus = part('host-status');
  let session = '';

  if (finishLogin()) {
    root.replaceChildren(el('p', {}, texts.login.close_window));
    return;
  }

  const prefill = new URLSearchParams(location.hash.slice(1));
  for (const name of PREFILL) if (prefill.has(name)) field(name).value = prefill.get(name)!;
  const wanted = prefill.get('collective');

  const showFee = () => {
    const cents = parseAmount(field('amount').value);
    const net = cents === null ? null : Math.round((cents * (100 - texts.form.fee_percent)) / 100);
    part('fee').textContent = net === null ? '' : fill(texts.form.fee_note, { net: formatAmount(net), percent: String(texts.form.fee_percent) });
  };
  field('amount').addEventListener('input', showFee);
  showFee();

  const setLoggedIn = (on: boolean) => {
    part('login-intro').hidden = on;
    loginButton.hidden = on;
    submit.disabled = !on || !select.options.length;
    part('login-first').hidden = on;
  };

  /** The text for an error. An ended login also brings the login button back. */
  const explain = (err: unknown): string => {
    const code = err instanceof ApiError ? err.code : 'server';
    if (code === 'session') {
      session = '';
      loginStatus.textContent = '';
      setLoggedIn(false);
    }
    return texts.errors[code as keyof typeof texts.errors] ?? texts.errors.server;
  };

  const showErrors = (errors: Record<string, string>) => {
    let first: HTMLElement | undefined;
    for (const name of FIELDS) {
      root.querySelector(`#cr-${name}-error`)!.textContent = errors[name] ?? '';
      if (errors[name]) {
        field(name).setAttribute('aria-invalid', 'true');
        first ??= field(name);
      } else field(name).removeAttribute('aria-invalid');
    }
    first?.focus();
  };

  const button = (label: string, about: string, action: (self: HTMLButtonElement) => Promise<void>, say: HTMLElement) => {
    const node = el('button', { type: 'button', className: 'doc__button' }, label, el('span', { className: 'visually-hidden' }, ` ${about}`));
    node.addEventListener('click', async () => {
      node.disabled = true;
      say.textContent = '';
      try {
        await action(node);
      } catch (err) {
        say.textContent = explain(err);
      }
      node.disabled = false;
      // A disabled button drops the focus.
      if (node.isConnected && document.activeElement === document.body) node.focus();
    });
    return node;
  };

  const item = (doc: Doc, reload: () => Promise<void>, say: HTMLElement) => {
    const actions = el('div', { className: 'doc__actions' });
    actions.append(
      button(texts.list.download, doc.number, async () => savePdf(await call<PdfAnswer>(endpoint, 'download', { session, number: doc.number })), say),
      el('a', { href: doc.verifyUrl, target: '_blank', rel: 'noopener' }, texts.list.verify, el('span', { className: 'visually-hidden' }, ` ${doc.number}`)),
    );
    if (doc.status === 'issued') {
      let asked = false;
      actions.append(
        button(texts.list.cancel, doc.number, async (self) => {
          // The first press asks, the second one cancels.
          if (!asked) {
            asked = true;
            self.firstChild!.textContent = texts.list.cancel_confirm;
            say.textContent = fill(texts.list.cancel_ask, { number: doc.number });
            return;
          }
          await call(endpoint, 'cancel', { session, number: doc.number });
          await reload();
          say.textContent = fill(texts.list.cancel_done, { number: doc.number });
          // The pressed button is gone, so the focus moves to the message.
          say.focus();
        }, say),
      );
    }
    return el(
      'li',
      { className: 'doc__item' },
      el('strong', {}, doc.status === 'canceled' ? `${doc.number} (${texts.list.canceled})` : doc.number),
      el('p', {}, fill(texts.list.line, { company: doc.company, amount: doc.amount, date: showDate(doc.issuedOn) })),
      actions,
    );
  };

  /** Fills a block with the documents of one account. */
  const showDocuments = async (box: HTMLElement, slug: string, forHost: boolean) => {
    box.dataset.slug = slug;
    const answer = await call<ListAnswer>(endpoint, 'list', { session, account: slug });
    // Another account was chosen in the meantime.
    if (box.dataset.slug !== slug) return;
    const reload = () => showDocuments(box, slug, forHost);
    // One status line for every button in this block. It stays on the page when the block is filled again.
    const say = box.querySelector<HTMLElement>('[role="status"]') ?? el('p');
    say.setAttribute('role', 'status');
    say.textContent = '';
    say.tabIndex = -1;
    box.replaceChildren(el('h2', {}, fill(texts.list.heading, { name: answer.account.name })));
    if (forHost) {
      const toggle = button(answer.blocked ? texts.host.unblock : texts.host.block, answer.account.name, async () => {
        // A project stays blocked while its Collective is, so the answer counts, not the button.
        const { blocked } = await call<{ blocked: boolean }>(endpoint, 'block', { session, account: slug, blocked: !answer.blocked });
        await reload();
        say.textContent = fill(blocked ? (answer.blocked ? texts.host.still_blocked : texts.host.block_done) : texts.host.unblock_done, { name: answer.account.name });
        say.focus();
      }, say);
      // Puts the account into the form, where an OSE admin issues like anyone else.
      const choose = button(texts.host.issue, answer.account.name, async () => {
        if (![...select.options].some((o) => o.value === slug)) select.append(el('option', { value: slug }, labelOf(answer.account)));
        select.disabled = false;
        select.value = slug;
        setLoggedIn(true);
        status.textContent = '';
        await showOwn();
        select.focus();
      }, say);
      box.append(el('p', {}, answer.blocked ? texts.host.blocked : texts.host.not_blocked), el('div', { className: 'doc__actions' }, choose, toggle));
    }
    box.append(
      answer.documents.length
        ? el('ul', { className: 'doc__list' }, ...answer.documents.map((doc) => item(doc, reload, say)))
        : el('p', {}, texts.list.empty),
      say,
    );
    box.hidden = false;
  };

  const showOwn = async () => {
    if (!select.value) return;
    try {
      await showDocuments(documents, select.value, false);
    } catch (err) {
      documents.hidden = true;
      status.textContent = explain(err);
    }
  };
  select.addEventListener('change', () => void showOwn());

  const loggedIn = async (answer: LoginAnswer) => {
    const before = select.value || wanted;
    session = answer.session;
    select.replaceChildren(
      ...answer.accounts.map((a) =>
        el('option', { value: a.slug }, labelOf(a)),
      ),
    );
    select.disabled = answer.accounts.length === 0;
    setLoggedIn(true);
    loginStatus.textContent = fill(texts.login.done, { name: answer.user.name });
    part('host').hidden = !answer.hostAdmin;
    showErrors({});
    if (!answer.accounts.length) status.textContent = texts.form.account.empty;
    else if (before && answer.accounts.some((a) => a.slug === before)) select.value = before;
    else if (before) {
      // Never pick another account silently: a link asked for this one.
      select.prepend(el('option', { value: '' }));
      select.value = '';
      showErrors({ account: fill(texts.errors['prefill-account'], { slug: before }) });
    }
    await showOwn();
  };

  void prepareLogin(endpoint).then((open) => {
    loginButton.addEventListener('click', async () => {
      const answer = open();
      status.textContent = '';
      loginStatus.textContent = answer ? texts.login.waiting : texts.login.blocked;
      if (!answer) return;
      const code = await answer;
      try {
        if (!code) throw new ApiError('login');
        await loggedIn(await call<LoginAnswer>(endpoint, 'login', code));
      } catch (err) {
        loginStatus.textContent = explain(err);
      }
    });
    root.dataset.ready = '';
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    if (!select.value) return showErrors({ account: texts.form.account.choose });
    submit.disabled = true;
    submit.setAttribute('aria-busy', 'true');
    status.textContent = '';
    result.hidden = true;
    const values = Object.fromEntries(FIELDS.map((name) => [name, field(name).value]));
    try {
      const doc = await call<Doc & PdfAnswer>(endpoint, 'issue', { session, ...values, nothingInReturn: field('nothingInReturn').checked });
      showErrors({});
      // Each document needs its own confirmation.
      field('nothingInReturn').checked = false;
      const download = el('button', { type: 'button', className: 'doc__button doc__button--main' }, texts.result.download);
      download.addEventListener('click', () => savePdf(doc));
      result.replaceChildren(
        el('h2', {}, fill(texts.result.heading, { number: doc.number })),
        el('p', {}, texts.result.text),
        el('div', { className: 'doc__actions' }, download, el('a', { href: doc.verifyUrl, target: '_blank', rel: 'noopener' }, texts.result.verify)),
      );
      result.hidden = false;
      result.focus();
      await showOwn();
    } catch (err) {
      status.textContent = explain(err);
      showErrors(err instanceof ApiError ? err.errors : {});
    }
    submit.removeAttribute('aria-busy');
    submit.disabled = !session;
  });

  part<HTMLFormElement>('host-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const typed = (event.currentTarget as HTMLFormElement).elements.namedItem('slug') as HTMLInputElement;
    // Accepts a full address too.
    const slug = typed.value.trim().replace(/\/+$/, '').split('/').at(-1)!.toLowerCase();
    hostStatus.textContent = '';
    typed.removeAttribute('aria-invalid');
    hostDocuments.hidden = true;
    try {
      await showDocuments(hostDocuments, slug, true);
    } catch (err) {
      hostStatus.textContent = explain(err);
      if (err instanceof ApiError && err.code === 'no-account') {
        typed.setAttribute('aria-invalid', 'true');
        typed.focus();
      }
    }
  });
}
