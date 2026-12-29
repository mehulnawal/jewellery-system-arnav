import { collection, onSnapshot, query, where } from "firebase/firestore";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../../auth/AuthContext";
import { db } from "../../firebase/config";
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

export default function ChallanIndex() {
  const { user } = useAuth();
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

  return (
    <section className="history-page">
      <header className="history-page-header">
        <h2>Challan Index</h2>
        <p>Browse Challans by number, date, party and current stage.</p>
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
