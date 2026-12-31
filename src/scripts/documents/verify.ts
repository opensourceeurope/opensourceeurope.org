import type { VerifyDocumentTexts } from '../../lib/sections';
import { call, el, savePdf, showDate, type PdfAnswer } from './api';

type State = keyof VerifyDocumentTexts['states'];
type Answer = {
  state: State;
  document?: {
    number: string;
    issuedOn: string;
    issuedBy: string;
    company: string;
    amount: string;
    account: { name: string; slug: string };
    parent?: { name: string; slug: string };
    paymentReference: string;
    bank?: { holder: string; iban: string; bic: string; name: string };
  };
};

/**
 * The QR code opens /verify/#{NUMBER}/{CODE}. The part after # never reaches a
 * server log. The check then runs without a click, because the scan asked for it.
 */
export function initVerify(root: HTMLElement): void {
  const endpoint = root.dataset.endpoint!;
  const texts = JSON.parse(root.dataset.texts!) as VerifyDocumentTexts;
  const form = root.querySelector<HTMLFormElement>('[data-form]')!;
  const status = root.querySelector<HTMLElement>('[data-status]')!;
  const result = root.querySelector<HTMLElement>('[data-result]')!;
  const input = (name: string) => form.elements.namedItem(name) as HTMLInputElement;
  let latest = 0;

  const show = ({ state, document: doc }: Answer, asked: { number: string; code: string }) => {
    const { title, text } = texts.states[state];
    result.dataset.tone = state === 'valid' ? 'good' : 'warn';
    result.dataset.state = state;
    result.replaceChildren(el('h2', {}, title), el('p', {}, text));
    if (doc) {
      const account = (a: { name: string; slug: string }) => `${a.name} (opencollective.com/${a.slug})`;
      const rows: [string, string | undefined][] = [
        [texts.rows.number, doc.number],
        [texts.rows.issued, showDate(doc.issuedOn)],
        [texts.rows.issuer, doc.issuedBy],
        [texts.rows.company, doc.company],
        [texts.rows.account, account(doc.account)],
        [texts.rows.parent, doc.parent && account(doc.parent)],
        [texts.rows.amount, `EUR ${doc.amount}`],
        [texts.rows.holder, doc.bank?.holder],
        [texts.rows.iban, doc.bank?.iban],
        [texts.rows.bic, doc.bank?.bic],
        [texts.rows.bank, doc.bank?.name],
        [texts.rows.reference, doc.bank && doc.paymentReference],
      ];
      const list = el('dl', { className: 'doc__rows' });
      for (const [name, value] of rows) if (value) list.append(el('dt', {}, name), el('dd', {}, value));
      const download = el('button', { type: 'button', className: 'doc__button' }, texts.download);
      download.addEventListener('click', async () => {
        download.disabled = true;
        status.textContent = '';
        try {
          savePdf(await call<PdfAnswer>(endpoint, 'verify-pdf', asked));
        } catch {
          status.textContent = texts.error;
        }
        download.disabled = false;
      });
      result.append(list, download);
    }
    result.hidden = false;
    result.focus();
  };

  const check = async () => {
    const asked = { number: input('number').value.trim(), code: input('code').value.trim() };
    const turn = ++latest;
    result.hidden = true;
    status.textContent = texts.checking;
    try {
      const answer = await call<Answer>(endpoint, 'verify', asked);
      if (turn !== latest) return;
      status.textContent = '';
      show(answer, asked);
    } catch {
      if (turn === latest) status.textContent = texts.error;
    }
  };

  const readAddress = () => {
    // Both parts are plain ASCII, so a damaged address needs no decoding.
    const [number, code] = location.hash.slice(1).split('/');
    if (!/^[\w-]+$/.test(number) || !/^[\w-]+$/.test(code ?? '')) return;
    input('number').value = number;
    input('code').value = code;
    void check();
  };

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    void check();
  });
  window.addEventListener('hashchange', readAddress);
  readAddress();
}
