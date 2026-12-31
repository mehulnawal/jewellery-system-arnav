import {
  moneyCents,
  stageOneFinancials,
  settlementForRecord,
  stageTwoPricedItems,
  stageTwoSaleFinancials,
  WEIGHT_RATE_PRICING,
  weightMillis,
  fromMillis,
  wholePieces,
} from "./challanCalculations.js";
import { shapeName } from "./shapes.js";
import { stageOneIssueDate } from "./goodsWithCustomers.js";

const escape = (value) =>
  String(value ?? "-").replace(
    /[&<>"']/g,
    (char) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#039;",
      })[char],
  );
// Only printed monetary amounts are rounded up; rates and weights stay exact.
export const printRupees = (value) => Number((moneyCents(value) + 99n) / 100n);
const rupees = (value) =>
  `&#8377;${printRupees(value).toLocaleString("en-IN")}`;
const rate = (value) => `&#8377;${Number(value).toFixed(2)}`;
const weight = (value) => fromMillis(weightMillis(value)).toFixed(3) + " ct";
const pieces = (value) => wholePieces(value ?? 0);
const amountOrUnknown = (value) => {
  try {
    return rupees(value);
  } catch {
    return "Unavailable";
  }
};
const total = (items, read, unit = "number") => {
  try {
    if (unit === "weight")
      return (
        fromMillis(
          items.reduce((sum, item) => sum + weightMillis(read(item)), 0n),
        ).toFixed(3) + " ct"
      );
    return items
      .reduce(
        (sum, item) =>
          sum +
          (unit === "money" ? printRupees(read(item)) : pieces(read(item))),
        0,
      )
      .toLocaleString("en-IN");
  } catch {
    return "Unavailable";
  }
};
const pricing = (item) => stageOneFinancials(item);
export const angadiaServiceText = (record) =>
  record.angadiaService === true ? "Yes" : "No";
export const formatChallanDate = (value) => {
  const text = String(value ?? "");
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  return match ? `${match[3]}-${match[2]}-${match[1]}` : text || "-";
};

// Match the A5 landscape printable area, leaving a small allowance for rounding.
const PRINT_WIDTH_MM = 203;
const PRINT_HEIGHT_PX = (137 * 96) / 25.4;
const ITEMS_PER_PRINT_PAGE = 15;

export function fitChallanPrint(document) {
  const copies = [...document.querySelectorAll(".copy")];
  if (!copies.length) return;
  let scale = 1;
  const applyScale = () => {
    for (const copy of copies) {
      copy.style.zoom = String(scale);
      copy.style.width = `${PRINT_WIDTH_MM / scale}mm`;
    }
  };
  const tallestCopy = () =>
    Math.max(...copies.map((copy) => copy.getBoundingClientRect().height));
  applyScale();
  let height = tallestCopy();
  // Keep Original and Duplicate at the same scale for a consistent print.
  while (height > PRINT_HEIGHT_PX && scale > 0.8) {
    scale = Math.max(0.8, Math.min(scale - 0.01, scale * PRINT_HEIGHT_PX / height));
    applyScale();
    height = tallestCopy();
  }
}

export function buildChallanListPrint(records, stageLabels = {}) {
  const rows =
    records
      .map((record) => {
        const stage = Number(record.stage || 1);
        const outstanding = settlementForRecord(record)?.remaining;
        const values = [
          escape(record.number),
          escape(record.party),
          escape((record.items || []).map((item) => item.sku).join(", ")),
          escape(formatChallanDate(record.date)),
          (record.items || []).reduce(
            (sum, item) => sum + pieces(item.pieces),
            0,
          ),
          `Stage ${stage} - ${escape(stageLabels[stage] || "")}`,
          angadiaServiceText(record),
          stage === 4
            ? outstanding == null
              ? "Unavailable"
              : amountOrUnknown(outstanding)
            : "—",
        ];
        return `<tr>${values.map((value) => `<td>${value}</td>`).join("")}</tr>`;
      })
      .join("") ||
    '<tr><td colspan="8">No Challans match the current filters.</td></tr>';
  return `<!doctype html><html><head><meta charset="utf-8"><title>Challan Management</title><style>
    body{font-family:Arial,sans-serif;color:#172033;margin:28px}table{border-collapse:collapse;width:100%;font-size:12px}
    th,td{border:1px solid #cbd5e1;padding:9px;text-align:left;overflow-wrap:anywhere}th{background:#f1f5f9;font-size:11px;text-transform:uppercase}
    td:last-child{font-weight:bold;white-space:nowrap}thead{display:table-header-group}tr{break-inside:avoid}
    </style></head><body><h1>Challan Management</h1><p>Filtered list - ${records.length} Challans</p>
    <table><thead><tr>${["Challan No.", "Party", "Items", "Date", "Qty", "Stage", "Courier Service", "Outstanding Amount"].map((name) => `<th>${name}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table></body></html>`;
}
export function buildChallanPrint(record) {
  const stage = Number(record.stage || 1);
  const settlement = settlementForRecord(record);
  const items =
    stage >= 3 && Array.isArray(record.finalInvoice?.items)
      ? record.finalInvoice.items
      : stage >= 2
        ? stageTwoPricedItems(record)
        : record.items || [];
  const columns = [
    { name: "Sr. No.", cell: (_, index) => index + 1 },
    {
      name: "SKU / Item",
      cell: (item) => escape(item.sku),
      footer: () => "TOTAL",
    },
    { name: "Size", cell: (item) => escape(item.size || "--") },
    { name: "Width", cell: (item) => escape(item.width || "--") },
    { name: "Shape", cell: (item) => escape(shapeName(item.shape)) },
  ];
  const quantity = (name, key, isWeight = false) =>
    columns.push({
      name,
      cell: (item) =>
        item[key] == null
          ? "--"
          : isWeight
            ? weight(item[key])
            : pieces(item[key]),
      footer: () =>
        total(items, (item) => item[key], isWeight ? "weight" : "number"),
    });
  if (stage === 1) {
    quantity("Pieces", "pieces");
    quantity("Weight", "weight", true);
  } else {
    quantity("Issued Pieces", "issuedPieces");
    quantity("Issued Weight", "issuedWeight", true);
    quantity("Return Pieces", "returnPieces");
    quantity("Return Weight", "returnWeight", true);
    quantity("Sold / Kept Pieces", "soldPieces");
    quantity("Sold / Kept Weight", "soldWeight", true);
  }
  columns.push(
    {
      name: items.some((item) => item.pricingVersion === WEIGHT_RATE_PRICING)
        ? "Price / Carat"
        : "Price",
      cell: (item) => rate(item.amount),
    },
    {
      name: "Discount %",
      cell: (item) =>
        escape(item.stage1DiscountPercent ?? item.discount ?? 0) + "%",
    },
    {
      name: "Net Amount",
      cell: (item) =>
        amountOrUnknown(
          stage >= 3
            ? item.finalAmount
            : stage === 2
              ? stageTwoSaleFinancials(item).netAmount
              : pricing(item).netAmount,
        ),
      footer: () =>
        "&#8377;" +
        total(
          items,
          (item) =>
            stage >= 3
              ? item.finalAmount
              : stage === 2
                ? stageTwoSaleFinancials(item).netAmount
                : pricing(item).netAmount,
          "money",
        ),
    },
  );
  const businessDate = stageOneIssueDate(record);
  const columnWeight = (name) =>
    name === "Sr. No."
      ? 0.7
      : name === "SKU / Item"
        ? 2.3
        : ["Size", "Width"].includes(name)
          ? 0.8
          : name.includes("Weight")
            ? 1.3
            : name.includes("Pieces")
              ? 1.1
              : name.includes("Amount") || name.includes("Price")
                ? 1.5
                : 1.2;
  const widthSum = columns.reduce(
    (sum, column) => sum + columnWeight(column.name),
    0,
  );
  const colgroup = columns
    .map(
      (column) =>
        `<col style="width:${(columnWeight(column.name) / widthSum) * 100}%">`,
    )
    .join("");
  const date = businessDate
    ? escape(formatChallanDate(businessDate))
    : "Date unavailable";
  const row = (item, index) =>
    "<tr>" +
    columns
      .map((column) => {
        try {
          return `<td>${column.cell(item, index)}</td>`;
        } catch {
          return "<td>Unavailable</td>";
        }
      })
      .join("") +
    "</tr>";
  const pageCount = Math.max(1, Math.ceil(items.length / ITEMS_PER_PRINT_PAGE));
  const copy = (label, { includeCourierService, includeNotes }) =>
    Array.from({ length: pageCount }, (_, pageIndex) => {
      const start = pageIndex * ITEMS_PER_PRINT_PAGE;
      const pageItems = items.slice(start, start + ITEMS_PER_PRINT_PAGE);
      const lastPage = pageIndex === pageCount - 1;
      return `<section class="copy"><header><b>${label}${pageCount > 1 ? ` · Page ${pageIndex + 1} of ${pageCount}` : ""}</b><h1>CHALLAN DETAILS</h1></header>
    <div class="details"><p><strong>Challan No:</strong> ${escape(record.number)}</p><p><strong>Party:</strong> ${escape(record.party)}</p><p><strong>Date:</strong> ${date}</p><p><strong>Current Stage:</strong> Stage ${stage}</p></div>
    <table><colgroup>${colgroup}</colgroup><thead><tr>${columns.map((column) => `<th>${column.name}</th>`).join("")}</tr></thead><tbody>${pageItems.map((item, index) => row(item, start + index)).join("")}</tbody></table>${lastPage ? `<div class="copy-ending"><table class="ending-totals"><colgroup>${colgroup}</colgroup><tfoot><tr>${columns.map((column) => `<td>${column.footer?.() || ""}</td>`).join("")}</tr></tfoot></table>
    ${record.paymentSummary && stage === 3 ? `<p class="settlement">Paid to Date: ${amountOrUnknown(record.paymentSummary.amountPaid)} · Discount to Date: ${amountOrUnknown(record.paymentSummary.settlementDiscountAmount)} · Outstanding Amount: ${amountOrUnknown(record.paymentSummary.remaining)}</p>` : ""}
    ${settlement ? `<p class="settlement">Paid: ${amountOrUnknown(settlement.amountPaid)} · Settlement Discount: ${amountOrUnknown(settlement.settlementDiscountAmount)} · Actual Received: ${amountOrUnknown(settlement.actualReceivedAmount)} · <strong>Outstanding Amount: ${amountOrUnknown(settlement.remaining)}</strong></p>` : ""}
    ${includeCourierService ? `<p class="notes"><strong>Courier Service:</strong> ${angadiaServiceText(record)}</p>` : ""}
    ${includeNotes ? `<p class="notes"><strong>Notes:</strong> ${escape(record.notes || "-")}</p>` : ""}
    <div class="signature ${stage <= 2 ? "signature-stage-one" : "signature-customer-only"}">${stage <= 2 ? '<span>Issuer Signature</span>' : ""}<span>Customer Signature</span></div></div>` : ""}</section>`;
    });
  const copies = copy("ORIGINAL", { includeCourierService: true, includeNotes: false });
  if (stage === 1)
    copies.push(...copy("DUPLICATE", { includeCourierService: false, includeNotes: false }));
  return `<!doctype html><html><head><meta charset="utf-8"><title>${escape(record.number)}</title><style>
    *{box-sizing:border-box}
    body{font-family:Arial,sans-serif;color:#172033;background:#fff;width:${PRINT_WIDTH_MM}mm;margin:12px auto}
    .copy{border:1px solid #334155;padding:2mm}
    .copy + .copy{margin-top:4mm}
    .copy header{break-after:avoid;page-break-after:avoid;border-bottom:1.5px solid #334155;display:flex;align-items:center;justify-content:space-between;padding-bottom:1mm;margin-bottom:1.5mm}
    .copy header b{border:1px solid #334155;font-size:8pt;letter-spacing:.06em;padding:1mm 2mm}
    h1{font-size:13pt;margin:0}
    .details{break-inside:avoid;break-after:avoid;page-break-after:avoid;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.5mm 3mm}
    .details p,.notes,.settlement{font-size:8pt;margin:.5mm 0;overflow-wrap:anywhere}
    table{table-layout:fixed;border-collapse:collapse;width:100%;margin:1.5mm 0 0;font-size:7pt}
    th,td{border:1px solid #94a3b8;padding:.8mm .5mm;text-align:center;overflow-wrap:anywhere}
    th{background:#eef2f7;font-size:6.5pt;text-transform:uppercase}
    td:nth-child(2){text-align:left}
    tr{break-inside:avoid;page-break-inside:avoid}
    tfoot{font-weight:bold;background:#f1f5f9}
    .copy-ending{break-inside:avoid;page-break-inside:avoid}
    .ending-totals{margin-top:0}
    .notes{white-space:pre-wrap}
    .signature{display:flex;justify-content:space-between;gap:8mm;margin-top:1.5mm;padding-top:5mm;break-inside:avoid;page-break-inside:avoid}
    .signature-customer-only{justify-content:flex-end}
    .signature span{border-top:1px solid #334155;text-align:center;width:55mm;padding-top:1mm;font-size:8pt;font-weight:bold}
    @page{size:A5 landscape;margin:6mm 3mm 3mm}
    @media print{
      body{margin:0}
      .copy{break-inside:auto;page-break-inside:auto}
      .copy + .copy{break-before:page;page-break-before:always;margin-top:0}
      thead{display:table-header-group}
      tfoot{display:table-row-group}
    }
    </style></head><body>${copies.join("")}</body></html>`;
}
