import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, rgb, type PDFFont, type PDFPage, type RGB } from 'pdf-lib';
import qrcode from 'qrcode-generator';
import { amountInWords, formatAmount } from './amount';
import type { DocumentRecord } from './documents';
import type { CanPrint } from './text';

export type Assets = { regular: Uint8Array; bold: Uint8Array; logo: Uint8Array };

export async function loadAssets(paths: { fonts: string; logo: string }): Promise<Assets> {
  const [regular, bold, logo] = await Promise.all([
    readFile(join(paths.fonts, 'Manrope-500.ttf')),
    readFile(join(paths.fonts, 'Manrope-700.ttf')),
    readFile(paths.logo),
  ]);
  return { regular, bold, logo };
}

/** Tells which characters both weights of the font can draw. */
export function fontCoverage(assets: Assets): CanPrint {
  const fonts = [assets.regular, assets.bold].map((bytes) => fontkit.create(bytes));
  return (codePoint) => fonts.every((font) => font.hasGlyphForCodePoint(codePoint));
}

/**
 * Manrope swaps hyphens and brackets between capitals for other glyphs. A PDF
 * reader then loses the hyphens in "OSE-CR-2026-014" when someone copies the
 * payment reference, so these features stay off.
 */
export const FONT_FEATURES = { liga: false, clig: false, calt: false, ccmp: false, rlig: false, locl: false, case: false };

/** The legal details of OSE. Article 2:20 of the Belgian Code of Companies and Associations asks for them. */
export const issuerLines = (rpmCourt: string) => [
  'Open Collective Europe ASBL, operating the Open Source Europe programme',
  'Registered seat: Avenue Louise 500, box 205, 1050 Ixelles (Brussels), Belgium',
  `Enterprise number (BCE/KBO): 0680.493.996, RPM ${rpmCourt}`,
  'home@opensourceeurope.org, www.opensourceeurope.org',
];

/** The fixed statement. The OSE accountant approved this wording in December 2026, so change it only with them. */
export const statement = (account: string) =>
  `This payment is a donation (a gratuitous contribution) to support the activities of ${account}, a collective fiscally ` +
  'hosted by Open Collective Europe ASBL. It is not consideration for any supply of goods or services, and therefore ' +
  'no VAT is charged.';
export const NOT_AN_INVOICE = 'This document is not an invoice.';

export const longDate = (isoDate: string) =>
  new Date(`${isoDate}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

export const spacedIban = (iban: string) => iban.replace(/(.{4})(?=.)/g, '$1 ');

/**
 * Who issued the document, and in which role. The verification page shows the same
 * words. The role comes first, because a person can type a false role into their
 * profile name. The account is named by its address, which is unique, because a
 * project can be called "Open Source Europe".
 */
export const issuerText = ({ issuedBy, account }: Pick<DocumentRecord, 'issuedBy' | 'account'>) =>
  `${issuedBy.role === 'ose' ? 'the OSE team (opencollective.com/europe)' : `an admin of opencollective.com/${account.slug}`}: ${issuedBy.name} (opencollective.com/${issuedBy.slug})`;

const MM = 72 / 25.4;
const [WIDTH, HEIGHT] = [595.28, 841.89];
const MARGIN = 20 * MM;
const INNER = WIDTH - 2 * MARGIN;
const color = (hex: string): RGB => rgb(...([1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number]));
const DARK = color('#0a242b');
const MUTED = color('#3a4f55');
const PANEL = color('#eef6f8');
const WHITE = rgb(1, 1, 1);
// The stops of --gradient-brand in src/styles/tokens.css.
const GRADIENT: [number, RGB][] = [[0, color('#419ebd')], [0.1, color('#419ebd')], [0.25, color('#9fe7f5')], [0.75, color('#f7ad1a')], [1, color('#f27f0c')]];

function gradientAt(t: number): RGB {
  const next = Math.max(1, GRADIENT.findIndex(([stop]) => stop >= t));
  const [[from, a], [to, b]] = [GRADIENT[next - 1], GRADIENT[next]];
  const k = (t - from) / (to - from);
  return rgb(a.red + (b.red - a.red) * k, a.green + (b.green - a.green) * k, a.blue + (b.blue - a.blue) * k);
}

/** Breaks text into lines, and breaks a word that is wider than the line. */
function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const fits = (value: string) => font.widthOfTextAtSize(value, size) <= width;
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(' ')) {
    const joined = line ? `${line} ${word}` : word;
    if (fits(joined)) {
      line = joined;
      continue;
    }
    if (line) lines.push(line);
    line = '';
    for (const char of word) {
      if (!fits(line + char)) {
        lines.push(line);
        line = '';
      }
      line += char;
    }
  }
  return line ? [...lines, line] : lines;
}

function drawQr(page: PDFPage, text: string, x: number, y: number, size: number) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const count = qr.getModuleCount();
  const module = size / (count + 8); // four modules of white on each side
  page.drawRectangle({ x, y, width: size, height: size, color: WHITE });
  for (let row = 0; row < count; row++) {
    for (let col = 0; col < count; col++) {
      if (!qr.isDark(row, col)) continue;
      // A hair wider than a module, so viewers show no gaps.
      page.drawRectangle({ x: x + (col + 4) * module, y: y + size - (row + 5) * module, width: module + 0.05, height: module + 0.05, color: DARK });
    }
  }
}

export type PdfInput = { record: DocumentRecord; verifyUrl: string; verifyPage: string; rpmCourt: string };

/** Draws the document on one page. Very long names make the text smaller. */
export async function drawPdf(assets: Assets, input: PdfInput): Promise<Uint8Array> {
  for (const scale of [1, 0.9, 0.8, 0.7, 0.6]) {
    const pdf = await drawAt(scale, assets, input);
    if (pdf) return pdf;
  }
  throw new Error('the text does not fit on one page');
}

async function drawAt(scale: number, assets: Assets, { record, verifyUrl, verifyPage, rpmCourt }: PdfInput): Promise<Uint8Array | null> {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const regular = await pdf.embedFont(assets.regular, { features: FONT_FEATURES });
  const bold = await pdf.embedFont(assets.bold, { features: FONT_FEATURES });
  const logo = await pdf.embedPng(assets.logo);
  const issued = new Date(record.issuedAt);
  pdf.setTitle(`Contribution Request ${record.number}`);
  pdf.setAuthor('Open Collective Europe ASBL');
  pdf.setLanguage('en');
  pdf.setCreationDate(issued);
  pdf.setModificationDate(issued);
  const page = pdf.addPage([WIDTH, HEIGHT]);

  // Header band, as on the certificate of fiscal hosting.
  const band = 30 * MM;
  const stripe = 2 * MM;
  page.drawRectangle({ x: 0, y: HEIGHT - band, width: WIDTH, height: band, color: DARK });
  const steps = 200;
  for (let i = 0; i < steps; i++) {
    page.drawRectangle({ x: (WIDTH * i) / steps, y: HEIGHT - band - stripe, width: WIDTH / steps + 0.5, height: stripe, color: gradientAt(i / (steps - 1)) });
  }
  const logoWidth = 58 * MM;
  const logoHeight = (logoWidth * logo.height) / logo.width;
  // The file has an empty border, 23.5 percent of the width on the left.
  page.drawImage(logo, { x: MARGIN - logoWidth * 0.235, y: HEIGHT - band + (band - logoHeight) / 2, width: logoWidth, height: logoHeight });
  const right = (text: string, font: PDFFont, size: number, y: number) =>
    page.drawText(text, { x: WIDTH - MARGIN - font.widthOfTextAtSize(text, size), y, size, font, color: WHITE });
  right('Open Collective Europe ASBL', bold, 12, HEIGHT - band / 2 + 2);
  right('Open Source Europe programme', regular, 9.5, HEIGHT - band / 2 - 13);

  let y = HEIGHT - band - stripe - 34;
  let factor = scale;
  const text = (value: string, { font = regular, size: full = 9.5, x = MARGIN, width = INNER, tint = DARK, leading = 1.45 } = {}) => {
    const size = full * factor;
    for (const line of wrap(value, font, size, width)) {
      page.drawText(line, { x, y, size, font, color: tint });
      y -= size * leading;
    }
  };
  const label = (value: string, x = MARGIN, width = INNER) => text(value, { font: bold, size: 8, tint: MUTED, x, width, leading: 1.7 });

  text('Contribution Request', { font: bold, size: 23, leading: 1.25 });
  text(`No. ${record.number}, issued on ${longDate(record.issuedOn)}`, { size: 10.5 });
  text(`Issued by ${issuerText(record)}`);
  y -= 12;

  // Two columns: who asks, and who is asked.
  const gap = 24;
  const column = (INNER - gap) / 2;
  const top = y;
  label('From', MARGIN, column);
  for (const line of issuerLines(rpmCourt)) text(line, { width: column });
  const leftEnd = y;
  y = top;
  const second = MARGIN + column + gap;
  label('To (entered by the Collective)', second, column);
  text(record.company, { font: bold, x: second, width: column });
  text(record.address, { x: second, width: column });
  if (record.reference) text(`Your reference: ${record.reference}`, { x: second, width: column });
  y = Math.min(y, leftEnd) - 12;

  label('Contribution to');
  text(record.account.name, { font: bold, size: 12 });
  if (record.parent) text(`A project of ${record.parent.name} (opencollective.com/${record.parent.slug})`);
  text(`opencollective.com/${record.account.slug}`, { tint: MUTED });
  y -= 10;
  label('Amount');
  y -= 6;
  text(`EUR ${formatAmount(record.amountCents)}`, { font: bold, size: 19, leading: 1.1 });
  text(`(${amountInWords(record.amountCents)})`, { tint: MUTED });
  y -= 10;
  label('Nature of the payment');
  text(statement(record.parent ? `${record.account.name}, a project of ${record.parent.name}` : record.account.name));
  text(NOT_AN_INVOICE, { font: bold });
  y -= 12;

  // Bank details on a panel. The height is known only after the text, so measure first.
  const rows: [string, string][] = [
    ['Account holder', record.bank.holder],
    ['IBAN', spacedIban(record.bank.iban)],
    ['BIC', record.bank.bic],
    ['Bank', record.bank.name],
    ['Payment reference', record.paymentReference],
  ];
  const pad = 12;
  const valueX = MARGIN + pad + 108;
  const valueWidth = INNER - 2 * pad - 108;
  const rowSize = 10 * scale;
  const lineCount = rows.reduce((sum, [, value]) => sum + wrap(value, bold, rowSize, valueWidth).length, 0);
  const panel = lineCount * rowSize * 1.6 + 2 * pad + 14;
  page.drawRectangle({ x: MARGIN, y: y - panel + 10, width: INNER, height: panel, color: PANEL });
  y -= pad - 4;
  label('Bank details', MARGIN + pad);
  y -= 2;
  for (const [name, value] of rows) {
    page.drawText(name, { x: MARGIN + pad, y, size: rowSize, font: regular, color: MUTED });
    text(value, { font: bold, size: 10, x: valueX, width: valueWidth, leading: 1.6 });
  }
  y -= pad + 14;

  // The QR code and the check. It keeps its place at the bottom of the page.
  const qrSize = 30 * MM;
  const bottom = 14 * MM;
  if (y < bottom + qrSize) return null;
  factor = 1;
  drawQr(page, verifyUrl, MARGIN - 6, bottom, qrSize);
  y = bottom + qrSize - 18;
  const besideQr = MARGIN + qrSize + 8;
  const besideWidth = INNER - qrSize - 8;
  text('Check this document before you pay', { font: bold, size: 11, x: besideQr, width: besideWidth });
  text(`Scan the code, or open ${verifyPage} and enter the number and this code:`, { x: besideQr, width: besideWidth });
  text(record.code, { font: bold, size: 11, x: besideQr, width: besideWidth });
  text(`The address of the page must start with ${new URL(verifyPage).origin}/. Compare the bank details there with this document.`, { x: besideQr, width: besideWidth });

  return pdf.save();
}
