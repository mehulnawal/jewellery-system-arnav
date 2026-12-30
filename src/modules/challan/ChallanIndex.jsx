import { collection, onSnapshot, query, where } from "firebase/firestore";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../../auth/AuthContext";
import { db } from "../../firebase/config";
import { useToast } from "../../ui/ToastContext";
import { formatDate } from "../history/historyShared";
import "../history/history.css";

const stages = {
  1: "Goods Out",
  2: "Return / Sale",
  3: "Payment Pending",
  4: "Completed",
};
const defaults = { search: "", stage: "all", from: "", to: "", sort: "number-asc" };
const numberOrder = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
const compareNumber = (a, b) =>
  numberOrder.compare(String(a.number || ""), String(b.number || "")) ||
  String(a.id).localeCompare(String(b.id));
const escapeHtml = (value) =>
  String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;",
  })[character]);

const printIndexHtml = (rows) => {
  const body = rows.map((record) => {
    const stage = Number(record.stage || 1);
    return `<tr><td>${escapeHtml(formatDate(record.date))}</td><td>${escapeHtml(record.number || "--")}</td><td>${escapeHtml(record.party || "--")}</td><td>${escapeHtml(`Stage ${stage}: ${stages[stage] || "Unknown"}`)}</td></tr>`;
  }).join("");
  return `<!doctype html><html><head><meta charset="utf-8"><title>Challan Index</title>
    <style>*{box-sizing:border-box}body{font:11pt Arial,sans-serif;color:#172033;margin:18px}
    h1{font-size:17pt;margin:0 0 5px}p{margin:0 0 14px;color:#475569}
    table{border-collapse:collapse;width:100%}th,td{border:1px solid #94a3b8;padding:7px;text-align:left;overflow-wrap:anywhere}
    th{background:#eef2f7;font-size:9pt;text-transform:uppercase}thead{display:table-header-group}
    tr{break-inside:avoid;page-break-inside:avoid}@page{size:A4 portrait;margin:10mm}@media print{body{margin:0}}</style>
    </head><body><h1>Challan Index</h1><p>Total Challans: ${rows.length}</p>
    <table><thead><tr><th>Date</th><th>Challan Number</th><th>Party Name</th><th>Active Stage</th></tr></thead>
    <tbody>${body}</tbody></table></body></html>`;
};

export default function ChallanIndex() {
  const { user } = useAuth();
  const toast = useToast();
  const [records, setRecords] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [filters, setFilters] = useState(defaults);
  const permissions = user?.permissions;
  const role = user?.role;
  const permittedStages = useMemo(
    () => [1, 2, 3, 4].filter((stage) =>
      role === "superadmin" ||
      (role === "admin" && stage === 4) ||
      permissions?.includes(`challan-stage-${stage}`),
    ),
    [role, permissions],
  );

  useEffect(() => {
    const source = role === "admin" &&
      !permissions?.some((permission) => /^challan-stage-[1-4]$/.test(permission))
      ? query(collection(db, "challans"), where("stage", "==", 4))
      : collection(db, "challans");
    return onSnapshot(source, (snapshot) => {
      setRecords(snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() })));
      setLoading(false);
      setError("");
    }, () => {
      setRecords([]);
      setLoading(false);
      setError("Challans could not be loaded. Please refresh and try again.");
    });
  }, [role, permissions]);

  const rows = useMemo(() => {
    const search = filters.search.trim().toLocaleLowerCase();
    return records.filter((record) => {
      const stage = Number(record.stage || 1);
      const date = String(record.date || "");
      return permittedStages.includes(stage) &&
        (filters.stage === "all" || stage === Number(filters.stage)) &&
        (!filters.from || date >= filters.from) &&
        (!filters.to || date <= filters.to) &&
        (!search || `${record.number || ""} ${record.party || ""}`.toLocaleLowerCase().includes(search));
    }).sort((a, b) => {
      if (filters.sort === "number-desc") return compareNumber(b, a);
      if (filters.sort === "date-newest") return String(b.date || "").localeCompare(String(a.date || "")) || compareNumber(a, b);
      if (filters.sort === "date-oldest") return String(a.date || "").localeCompare(String(b.date || "")) || compareNumber(a, b);
      if (filters.sort === "party") return String(a.party || "").localeCompare(String(b.party || "")) || compareNumber(a, b);
      return compareNumber(a, b);
    });
  }, [records, filters, permittedStages]);
  const update = (key) => (event) =>
    setFilters((current) => ({ ...current, [key]: event.target.value }));
  const printIndex = () => {
    const popup = window.open("", "_blank", "width=1000,height=800");
    if (!popup) {
      toast("Please allow pop-ups to print the Challan Index.", "error");
      return;
    }
    popup.document.write(printIndexHtml(rows));
    popup.document.close();
    popup.focus();
    window.setTimeout(() => popup.print(), 250);
  };

  return (
    <section className="history-page">
      <header className="history-page-header">
        <div className="history-selected-header">
          <div>
            <h2>Challan Index</h2>
            <p>Browse Challans by number, date, party and current stage.</p>
          </div>
          <div className="history-selected-actions">
            <button type="button" className="history-print-button" disabled={loading || Boolean(error) || !rows.length} onClick={printIndex}>
              Print index
            </button>
          </div>
        </div>
      </header>
      <main className="history-main">
        <div className="history-filters">
          <input type="search" aria-label="Search Challan number or party" placeholder="Search Challan number or party" value={filters.search} onChange={update("search")} />
          <select aria-label="Stage" value={filters.stage} onChange={update("stage")}>
            <option value="all">All stages</option>
            {permittedStages.map((stage) => <option key={stage} value={stage}>Stage {stage}: {stages[stage]}</option>)}
          </select>
          <input type="date" aria-label="From date" value={filters.from} onChange={update("from")} />
          <input type="date" aria-label="To date" value={filters.to} onChange={update("to")} />
          <select aria-label="Sort Challans" value={filters.sort} onChange={update("sort")}>
            <option value="number-asc">Number ascending</option>
            <option value="number-desc">Number descending</option>
            <option value="date-newest">Date newest first</option>
            <option value="date-oldest">Date oldest first</option>
            <option value="party">Party A to Z</option>
          </select>
          <button type="button" className="history-reset" onClick={() => setFilters(defaults)}>Reset</button>
        </div>
        <section className="history-table-section">
          <div className="history-section-heading"><h3>Challans</h3><span>{rows.length} shown</span></div>
          {loading ? <p>Loading Challans…</p> : error ? <p role="alert">{error}</p> : (
            <div className="history-table-wrap">
              <table>
                <thead><tr><th>Date</th><th>Challan Number</th><th>Party Name</th><th>Active Stage</th></tr></thead>
                <tbody>
                  {rows.map((record) => {
                    const stage = Number(record.stage || 1);
                    return <tr key={record.id}>
                      <td>{formatDate(record.date)}</td>
                      <td><Link to="/dashboard/challan" state={{ viewChallanId: record.id }}>{record.number || "--"}</Link></td>
                      <td>{record.party || "--"}</td>
                      <td><span className={`history-stage stage-${stage}`}>Stage {stage}: {stages[stage] || "Unknown"}</span></td>
                    </tr>;
                  })}
                  {!rows.length && <tr><td colSpan={4}>No Challans match these filters.</td></tr>}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </main>
    </section>
  );
}
