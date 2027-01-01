import { collection, onSnapshot } from "firebase/firestore";
import { useEffect, useMemo, useState } from "react";
import { db } from "../../firebase/config";
import { useAuth } from "../../auth/AuthContext";
import { useToast } from "../../ui/ToastContext";
import { DEFAULT_STAFF_NAMES, subscribeStaffList } from "../staffList";
import { formatDate } from "./historyShared";
import "./returnSummary.css";

const localDateKey = (date = new Date()) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};
const timestampMs = (value) => {
  if (typeof value?.toMillis === "function") return value.toMillis();
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
};
const eventTime = (record) =>
  timestampMs(record.stageHistory?.stage2?.enteredAt) ||
  timestampMs(record.stageHistory?.stage2?.enteredAtMs) ||
  timestampMs(record.stage2Return?.transitionedAtMs);
const returnTimeLabel = (value) => value ? new Date(value).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "--";
const escapeHtml = (value) =>
  String(value ?? "").replace(/[&<>"']/g, (character) =>
    ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#039;",
    })[character],
  );
const weightLabel = (value) => `${Number(value || 0).toFixed(3)} ct`;
const dateLabel = (singleDate, fromDate, toDate) => {
  if (singleDate) return formatDate(singleDate);
  if (fromDate && toDate) return `${formatDate(fromDate)} – ${formatDate(toDate)}`;
  if (fromDate) return `From ${formatDate(fromDate)}`;
  if (toDate) return `Through ${formatDate(toDate)}`;
  return "All dates";
};
const buildPrintHtml = (rows, selectedDate, fromDate, toDate, receivedBy) => {
  const totalWeight = rows.reduce((sum, row) => sum + row.returnWeight, 0);
  const tableRows = rows
    .map(
      (row, index) => `<tr>
        <td>${index + 1}</td>
        <td>${escapeHtml(row.challanNo)}</td>
        <td>${escapeHtml(row.customer)}</td>
        <td>${escapeHtml(weightLabel(row.returnWeight))}</td>
        <td>${escapeHtml(formatDate(row.returnDate))} ${escapeHtml(returnTimeLabel(row.returnAt))}</td>
        <td>${escapeHtml(receivedBy[row.id] || "")}</td>
      </tr>`,
    )
    .join("");
  return `<!doctype html><html><head><meta charset="utf-8"><title>Return Summary Slip</title><style>
    *{box-sizing:border-box}body{color:#172033;font:10pt Arial,sans-serif;margin:18px}h1{font-size:16pt;margin:0 0 10px;text-align:center;text-transform:uppercase}.summary{border-collapse:collapse;margin-bottom:10px;width:100%}.summary th,.summary td{border:1px solid #334155;padding:6px;text-align:left}.summary th{background:#eef2f7;width:22%}table.rows{border-collapse:collapse;table-layout:fixed;width:100%}.rows th,.rows td{border:1px solid #334155;padding:6px 4px;text-align:center;overflow-wrap:anywhere}.rows th{font-size:8pt;text-transform:uppercase}.rows tr{break-inside:avoid;page-break-inside:avoid}.rows .customer{text-align:left}.rows tfoot{font-weight:bold}.received-cell{min-height:26px}@page{size:A4 portrait;margin:10mm}@media print{body{margin:0}}
    </style></head><body><h1>Return Summary Slip</h1><table class="summary"><tbody><tr><th>Date</th><td>${escapeHtml(dateLabel(selectedDate, fromDate, toDate))}</td><th>No. of Returns</th><td>${rows.length}</td></tr><tr><th>Total Returned Weight</th><td colspan="3">${escapeHtml(weightLabel(totalWeight))}</td></tr></tbody></table><table class="rows"><thead><tr><th>No.</th><th>Slip No. / Challan No.</th><th>Customer</th><th>Return Weight</th><th>Return Date / Time</th><th>Received By</th></tr></thead><tbody>${tableRows || '<tr><td colspan="6">No returns found for this date.</td></tr>'}</tbody></table></body></html>`;
};

export default function ReturnSummary() {
  const { user } = useAuth();
  const toast = useToast();
  const [records, setRecords] = useState([]);
  const [staffNames, setStaffNames] = useState(DEFAULT_STAFF_NAMES);
  const [loading, setLoading] = useState(true);
  const [singleDate, setSingleDate] = useState(() => localDateKey());
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [receivedBy, setReceivedBy] = useState({});

  useEffect(
    () =>
      onSnapshot(
        collection(db, "challans"),
        (snapshot) => {
          setRecords(
            snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() })),
          );
          setLoading(false);
        },
        () => {
          setRecords([]);
          setLoading(false);
          toast("Return summary could not be loaded.", "error");
        },
      ),
    [toast],
  );
  useEffect(
    () =>
      subscribeStaffList(
        setStaffNames,
        () => toast("Staff list sync unavailable. Showing default names.", "error"),
        user?.role === "superadmin",
      ),
    [toast, user?.role],
  );

  const allReturns = useMemo(
    () =>
      records
        .map((record) => {
          const items = (record.stage2Return?.items || []).filter(
            (item) =>
              Number(item.returnWeight || 0) > 0 ||
              Number(item.returnPieces || 0) > 0,
          );
          if (!items.length) return null;
          const returnedAt = eventTime(record);
          const returnWeight = items.reduce(
            (sum, item) => sum + (Number(item.returnWeight) || 0),
            0,
          );
          return {
            id: record.id,
            challanNo: record.number || "--",
            customer: record.party || "--",
            returnWeight,
            returnAt: returnedAt,
            returnDate: returnedAt ? localDateKey(new Date(returnedAt)) : "",
          };
        })
        .filter(Boolean)
        .sort((left, right) => right.returnAt - left.returnAt),
    [records],
  );
  const visibleReturns = useMemo(
    () =>
      allReturns.filter((row) => {
        if (singleDate) return row.returnDate === singleDate;
        return (
          (!fromDate || row.returnDate >= fromDate) &&
          (!toDate || row.returnDate <= toDate)
        );
      }),
    [allReturns, fromDate, singleDate, toDate],
  );
  const totalWeight = visibleReturns.reduce(
    (sum, row) => sum + row.returnWeight,
    0,
  );
  const printSummary = () => {
    const popup = window.open("", "_blank", "width=1000,height=800");
    if (!popup) {
      toast("Please allow pop-ups to print the return summary.", "error");
      return;
    }
    popup.document.write(
      buildPrintHtml(visibleReturns, singleDate, fromDate, toDate, receivedBy),
    );
    popup.document.close();
    popup.focus();
    window.setTimeout(() => popup.print(), 250);
  };
  const clearDates = () => {
    setSingleDate("");
    setFromDate("");
    setToDate("");
  };
  const shiftSingleDate = (offset) => {
    const base = singleDate || localDateKey();
    const [year, month, day] = base.split("-").map(Number);
    setSingleDate(localDateKey(new Date(year, month - 1, day + offset)));
    setFromDate("");
    setToDate("");
  };

  return (
    <section className="return-summary-page">
      <header className="return-summary-heading">
        <div>
          <h2>Return Summary Slip</h2>
          <p>Stage 2 returns by Challan, with a printable receiving slip.</p>
        </div>
        <button
          className="return-summary-print"
          type="button"
          disabled={loading}
          onClick={printSummary}
        >
          Print summary
        </button>
      </header>

      <section className="return-summary-filters" aria-label="Return date filters">
        <label>
          Single date
          <span className="return-summary-single-date">
            <button
              aria-label="Previous day"
              type="button"
              onClick={() => shiftSingleDate(-1)}
            >
              ←
            </button>
            <input
              type="date"
              value={singleDate}
              onChange={(event) => {
                setSingleDate(event.target.value);
                setFromDate("");
                setToDate("");
              }}
            />
            <button
              className="return-summary-today-button"
              type="button"
              onClick={() => {
                setSingleDate(localDateKey());
                setFromDate("");
                setToDate("");
              }}
            >
              Today
            </button>
            <button
              aria-label="Next day"
              type="button"
              onClick={() => shiftSingleDate(1)}
            >
              →
            </button>
          </span>
        </label>
        <label>
          From
          <input
            type="date"
            value={fromDate}
            onChange={(event) => {
              setSingleDate("");
              setFromDate(event.target.value);
            }}
          />
        </label>
        <label>
          To
          <input
            type="date"
            value={toDate}
            onChange={(event) => {
              setSingleDate("");
              setToDate(event.target.value);
            }}
          />
        </label>
        <button
          className="return-summary-clear"
          type="button"
          onClick={clearDates}
          disabled={!singleDate && !fromDate && !toDate}
        >
          All dates
        </button>
      </section>

      <section className="return-summary-cards" aria-label="Return summary">
        <article>
          <span>Returns</span>
          <strong>{loading ? "Loading…" : visibleReturns.length}</strong>
        </article>
        <article>
          <span>Total returned weight</span>
          <strong>{loading ? "Loading…" : weightLabel(totalWeight)}</strong>
        </article>
      </section>

      <section className="return-summary-list">
        <header>
          <h3>Returns</h3>
          <span>{dateLabel(singleDate, fromDate, toDate)}</span>
        </header>
        {loading ? (
          <p className="return-summary-empty">Loading return records…</p>
        ) : visibleReturns.length ? (
          <div className="return-summary-table-wrap">
            <table>
              <thead>
                <tr>
                  <th>No.</th>
                  <th>Slip No. / Challan No.</th>
                  <th>Customer</th>
                  <th>Return Weight</th>
                  <th>Return Date</th>
                  <th>Received By</th>
                </tr>
              </thead>
              <tbody>
                {visibleReturns.map((row, index) => (
                  <tr key={row.id}>
                    <td>{index + 1}</td>
                    <td>
                      <strong>{row.challanNo}</strong>
                    </td>
                    <td>{row.customer}</td>
                    <td>{weightLabel(row.returnWeight)}</td>
                    <td>{row.returnAt ? formatDate(row.returnDate) + " · " + returnTimeLabel(row.returnAt) : "--"}</td>
                    <td>
                      <select
                        aria-label={`Received by for Challan ${row.challanNo}`}
                        value={receivedBy[row.id] || ""}
                        onChange={(event) =>
                          setReceivedBy((current) => ({
                            ...current,
                            [row.id]: event.target.value,
                          }))
                        }
                      >
                        <option value="">Select staff</option>
                        {receivedBy[row.id] &&
                          !staffNames.includes(receivedBy[row.id]) && (
                            <option value={receivedBy[row.id]}>
                              {receivedBy[row.id]}
                            </option>
                          )}
                        {staffNames.map((name) => (
                          <option key={name} value={name}>
                            {name}
                          </option>
                        ))}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="return-summary-empty">
            No Stage 2 returns found for this date selection.
          </p>
        )}
      </section>
    </section>
  );
}
