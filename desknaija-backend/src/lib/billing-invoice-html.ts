/**
 * Printable HTML invoice renderer - pure, escaped, no DB/network.
 * Used by `/api/billing/invoices/[id]/download` so tenants can save/print an
 * invoice as PDF from the browser.
 */
import { INVOICE_KIND_LABELS, formatNaira } from "./billing-engine";
import type { InvoiceView } from "./services/billing";

function esc(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function fmtDate(value: string | null | undefined): string {
  if (!value) return "-";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "-";
  return d.toLocaleDateString("en-NG", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export function renderInvoiceHtml(
  invoice: InvoiceView,
  tenantName: string,
): string {
  const items = invoice.items ?? [];
  const rows = items.length
    ? items
        .map(
          (item) => `<tr>
        <td>${esc(item.description)}</td>
        <td class="num">${item.quantity}</td>
        <td class="num">${esc(formatNaira(item.unitAmount))}</td>
        <td class="num">${esc(formatNaira(item.amount))}</td>
      </tr>`,
        )
        .join("")
    : `<tr><td colspan="4">${esc(invoice.description ?? "Plan charge")}</td></tr>`;

  const statusColor =
    invoice.status === "paid"
      ? "#1D6B43"
      : invoice.status === "open"
        ? "#8A5A0A"
        : "#635B76";

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Invoice ${esc(invoice.number)} - DeskNaija</title>
<style>
  body { font-family: "Geist", ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; color: #1C1230; margin: 0; padding: 40px 20px; background: #F6F5F9; }
  .sheet { max-width: 760px; margin: 0 auto; background: #fff; border: 1px solid #E3DFEC; border-radius: 8px; padding: 36px; }
  .top { display: flex; justify-content: space-between; gap: 24px; border-bottom: 1px solid #E3DFEC; padding-bottom: 24px; }
  .brand { font-size: 20px; font-weight: 700; letter-spacing: -0.02em; color: #4C1D95; }
  .muted { color: #635B76; font-size: 12px; }
  h1 { font-size: 26px; margin: 0 0 4px; letter-spacing: -0.02em; }
  .pill { display: inline-block; padding: 3px 8px; border-radius: 4px; font-size: 11px; font-weight: 700; background: ${statusColor}1a; color: ${statusColor}; text-transform: uppercase; letter-spacing: 0.08em; }
  .meta { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin: 24px 0; font-size: 13px; }
  .meta strong { display: block; font-size: 11px; text-transform: uppercase; letter-spacing: 0.1em; color: #635B76; margin-bottom: 2px; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; margin-top: 8px; }
  th { text-align: left; font-size: 11px; text-transform: uppercase; letter-spacing: 0.08em; color: #635B76; border-bottom: 1px solid #E3DFEC; padding: 8px 6px; }
  td { padding: 10px 6px; border-bottom: 1px solid #F0EEF5; vertical-align: top; }
  .num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
  .totals { margin-top: 18px; margin-left: auto; width: 280px; font-size: 13px; }
  .totals div { display: flex; justify-content: space-between; padding: 5px 0; }
  .totals .grand { border-top: 1px solid #E3DFEC; margin-top: 6px; padding-top: 10px; font-weight: 700; font-size: 16px; }
  footer { margin-top: 28px; font-size: 11px; color: #635B76; }
  @media print { body { background: #fff; padding: 0; } .sheet { border: 0; padding: 12px; } }
</style>
</head>
<body>
  <div class="sheet">
    <div class="top">
      <div>
        <div class="brand">DeskNaija</div>
        <div class="muted">Support Suite &middot; billing@desknaija.demo</div>
      </div>
      <div style="text-align:right">
        <h1>Invoice</h1>
        <div class="muted">${esc(invoice.number)}</div>
        <div style="margin-top:8px"><span class="pill">${esc(invoice.status)}</span></div>
      </div>
    </div>
    <div class="meta">
      <div>
        <strong>Billed to</strong>
        ${esc(tenantName)}<br />
        <span class="muted">${esc(invoice.tenantId)}</span>
      </div>
      <div style="text-align:right">
        <strong>Details</strong>
        Issued ${esc(fmtDate(invoice.createdAt))}<br />
        Due ${esc(fmtDate(invoice.dueAt ?? invoice.createdAt))}<br />
        ${invoice.paidAt ? `Paid ${esc(fmtDate(invoice.paidAt))}` : "Payment pending"}<br />
        ${esc(INVOICE_KIND_LABELS[invoice.kind] ?? invoice.kind)} &middot; ${esc(invoice.currency)}
      </div>
    </div>
    <table>
      <thead><tr><th>Description</th><th class="num">Qty</th><th class="num">Unit</th><th class="num">Amount</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <div class="totals">
      <div><span>Subtotal</span><span>${esc(formatNaira(invoice.subtotal))}</span></div>
      <div><span>Total</span><span>${esc(formatNaira(invoice.total))}</span></div>
      <div><span>Paid</span><span>${esc(formatNaira(invoice.amountPaid))}</span></div>
      <div class="grand"><span>Amount due</span><span>${esc(formatNaira(invoice.amountDue))}</span></div>
    </div>
    <footer>
      ${esc(invoice.description ?? "")}<br />
      All amounts in Nigerian Naira (NGN). Questions? Reply to billing@desknaija.demo quoting ${esc(invoice.number)}.
    </footer>
  </div>
</body>
</html>`;
}
