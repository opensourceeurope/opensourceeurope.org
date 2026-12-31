/** Calls to functions/contribution-request, and small helpers that both document pages use. */

const TIMEOUT_MS = 30_000;

/** An answer other than 200. `code` is the function's `error` value, or "server" when no answer came. */
export class ApiError extends Error {
  constructor(readonly code: string, readonly errors: Record<string, string> = {}) {
    super(code);
  }
}

export async function call<T>(endpoint: string, action: string, body: Record<string, unknown>): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action, ...body }),
      referrerPolicy: 'no-referrer',
      signal: controller.signal,
    });
    const answer = (await res.json()) as { error?: string; errors?: Record<string, string> };
    if (!res.ok) throw new ApiError(answer.error ?? 'server', answer.errors);
    return answer as T;
  } catch (err) {
    throw err instanceof ApiError ? err : new ApiError('server');
  } finally {
    clearTimeout(timer);
  }
}

export type PdfAnswer = { fileName: string; pdf: string };

/** Hands a PDF from the function to the browser as a download. */
export function savePdf({ fileName, pdf }: PdfAnswer): void {
  const bytes = Uint8Array.from(atob(pdf), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  const link = el('a', { href: url, download: fileName });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Creates an element. Children are nodes or plain text, never HTML. */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

export const fill = (text: string, values: Record<string, string>) => text.replace(/\{(\w+)\}/g, (all, key) => values[key] ?? all);

export const showDate = (iso: string) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
