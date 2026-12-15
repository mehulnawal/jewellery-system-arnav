import { Link, useSearchParams } from "react-router-dom";
import { setDoc, updateDoc } from "../../firebase/businessWrites.js";
import { exportMasterPrices } from "../../utils/masterPriceFiles.js";
import { useEffect, useRef, useState } from "react";
import {
  collection,
  doc,
  onSnapshot,
  serverTimestamp,
} from "firebase/firestore";
import { db } from "../../firebase/config";
import ConfirmDialog from "../../components/ui/ConfirmDialog";
import {
  createEmployee,
  generateAccessId,
  generatePassword,
  PERMISSIONS,
} from "../../utils/accessAccounts";
import { INVENTORY_IMPORT_HEADERS } from "../../utils/inventoryRules";
import { PURCHASE_HEADERS, PURCHASE_ITEM_HEADERS } from "../../utils/purchase";
import {
  CHALLAN_IMPORT_HEADERS,
  CHALLAN_IMPORT_FILENAME,
  CHALLAN_IMPORT_SHEET,
} from "../../utils/challanImport.js";
import { createChallanImportWorkbook } from "../../utils/challanImportTemplate.js";
import { registerExistingNumbers } from "../../utils/registerExistingNumbers.js";
import "./adminSettings.css";

const SETTINGS = doc(db, "settings", "inventory");
const ACTIVE_STAFF_SORT_KEY = "admin-settings-active-staff-sort";
const ACTIVE_STAFF_SORT_OPTIONS = [
  ["newest", "Newest first"],
  ["oldest", "Oldest first"],
  ["id-asc", "Staff ID A-Z"],
  ["id-desc", "Staff ID Z-A"],
];
const isAdminAccount = (account) =>
  account.role === "superadmin" || account.role === "admin";
const permissionLabels = (account) =>
  PERMISSIONS.filter(([key]) => account.permissions?.includes(key));
const timestampMs = (value) => value?.toMillis?.() ?? (Number(value) || 0);
const formatAccountDate = (value) => {
  const timestamp = timestampMs(value);
  return timestamp
    ? new Date(timestamp).toLocaleDateString("en-GB", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      })
    : "Not recorded";
};
const savedActiveStaffSort = () => {
  try {
    return localStorage.getItem(ACTIVE_STAFF_SORT_KEY) || "newest";
  } catch {
    return "newest";
  }
};

export default function AdminSettings() {
  const [params, setParams] = useSearchParams();
  const tab = params.get("section") || "access";
  const setTab = (section) => setParams({ section });
  const [accounts, setAccounts] = useState([]),
    [credentialsByUid, setCredentialsByUid] = useState({}),
    [accessId, setAccessId] = useState(""),
    [password, setPassword] = useState(""),
    [showPassword, setShowPassword] = useState(false),
    [permissions, setPermissions] = useState([]),
    [error, setError] = useState(""),
    [saving, setSaving] = useState(false),
    [allowDimensionSizes, setAllowDimensionSizes] = useState(false),
    [createdCredentials, setCreatedCredentials] = useState(null),
    [activeStaffSort, setActiveStaffSort] = useState(savedActiveStaffSort),
    [copied, setCopied] = useState(""),
    [copyMessage, setCopyMessage] = useState(""),
    [deactivateTarget, setDeactivateTarget] = useState(null);
  const [numbersReady, setNumbersReady] = useState(null),
    [lettersReady, setLettersReady] = useState(null),
    [registeringNumbers, setRegisteringNumbers] = useState(false),
    [numberSetupMessage, setNumberSetupMessage] = useState("");
  useEffect(
    () =>
      onSnapshot(
        doc(db, "numberingMigrations", "manual-v1"),
        (snapshot) => setNumbersReady(snapshot.data()?.ready === true),
        () =>
          setNumberSetupMessage(
            "Could not check number setup. Check your connection.",
          ),
      ),
    [],
  );
  useEffect(
    () =>
      onSnapshot(
        doc(db, "numberingMigrations", "letters-v1"),
        (snapshot) => setLettersReady(snapshot.data()?.ready === true),
        () =>
          setNumberSetupMessage(
            "Could not check letter-series setup. Check your connection.",
          ),
      ),
    [],
  );
  const setupNumbers = async () => {
    setRegisteringNumbers(true);
    setNumberSetupMessage("");
    try {
      const result = await registerExistingNumbers(db);
      setNumberSetupMessage(
        `Number setup complete. ${result.challans} Challan numbers and ${result.purchases} Purchase numbers registered.${result.conflicts ? ` ${result.conflicts} existing duplicate groups remain reserved.` : ""}`,
      );
      setNumbersReady(true);
      setLettersReady(true);
    } catch (reason) {
      setNumberSetupMessage(
        reason.code === "permission-denied"
          ? "Number setup is blocked. Publish the updated Firestore rules, then try again."
          : reason.message || "Could not register existing numbers. Try again.",
      );
    } finally {
      setRegisteringNumbers(false);
    }
  };
  useEffect(
    () =>
      onSnapshot(collection(db, "employeeProfiles"), (snapshot) =>
        setAccounts(
          snapshot.docs
            .map((row) => row.data())
            .sort((a, b) => (a.accessId || "").localeCompare(b.accessId || "")),
        ),
      ),
    [],
  );
  useEffect(
    () =>
      onSnapshot(collection(db, "staffCredentials"), (snapshot) =>
        setCredentialsByUid(
          Object.fromEntries(snapshot.docs.map((row) => [row.id, row.data()])),
        ),
      ),
    [],
  );
  useEffect(
    () =>
      onSnapshot(SETTINGS, (snapshot) =>
        setAllowDimensionSizes(Boolean(snapshot.data()?.allowDimensionSizes)),
      ),
    [],
  );
  const admins = accounts.filter(isAdminAccount),
    staff = accounts.filter((account) => !isAdminAccount(account)),
    activeStaff = staff
      .filter((account) => account.active)
      .sort((a, b) => {
        const aIsJustCreated = createdCredentials?.accessId === a.accessId,
          bIsJustCreated = createdCredentials?.accessId === b.accessId;
        if (activeStaffSort === "newest" && aIsJustCreated !== bIsJustCreated)
          return aIsJustCreated ? -1 : 1;
        if (activeStaffSort === "oldest")
          return timestampMs(a.createdAt) - timestampMs(b.createdAt);
        if (activeStaffSort === "id-asc")
          return (a.accessId || "").localeCompare(b.accessId || "");
        if (activeStaffSort === "id-desc")
          return (b.accessId || "").localeCompare(a.accessId || "");
        return timestampMs(b.createdAt) - timestampMs(a.createdAt);
      }),
    inactiveStaff = staff
      .filter((account) => !account.active)
      .sort(
        (a, b) =>
          timestampMs(b.deactivatedAt || b.accessRevokedAt) -
          timestampMs(a.deactivatedAt || a.accessRevokedAt),
      );
  useEffect(() => {
    try {
      localStorage.setItem(ACTIVE_STAFF_SORT_KEY, activeStaffSort);
    } catch {
      // Sorting remains available even if browser storage is unavailable.
    }
  }, [activeStaffSort]);
  const permissionOwner = (key) =>
    activeStaff.find((account) => account.permissions?.includes(key));
  const toggle = (key) => {
    setError("");
    setPermissions((current) =>
      current.includes(key)
        ? current.filter((item) => item !== key)
        : [...current, key],
    );
  };
  const copy = async (value, key, message) => {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
    } else {
      const textarea = document.createElement("textarea");
      textarea.value = value;
      textarea.setAttribute("readonly", "");
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand("copy");
      textarea.remove();
    }
    setCopied(key);
    setCopyMessage(message);
    window.setTimeout(() => {
      setCopied("");
      setCopyMessage("");
    }, 1800);
  };
  const create = async (event) => {
    event.preventDefault();
    setError("");
    if (!permissions.length) {
      setError("Select at least one permission.");
      return;
    }
    setSaving(true);
    setCreatedCredentials(null);
    try {
      const result = await createEmployee({ accessId, password, permissions });
      setCreatedCredentials({ accessId: result.accessId, password });
      setAccessId("");
      setPassword("");
      setPermissions([]);
      setShowPassword(false);
    } catch (reason) {
      setError(reason.message || "Could not create employee.");
    } finally {
      setSaving(false);
    }
  };
  const deactivate = async () => {
    if (!deactivateTarget) return;
    await updateDoc(doc(db, "employeeProfiles", deactivateTarget.uid), {
      active: false,
      accessRevokedAt: serverTimestamp(),
      deactivatedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    setDeactivateTarget(null);
  };
  const updatePermissions = (account, permissions) =>
    updateDoc(doc(db, "employeeProfiles", account.uid), {
      permissions,
      updatedAt: serverTimestamp(),
    });
  const downloadInventoryTemplate = async () => {
    const XLSX = await import("xlsx"),
      sheet = XLSX.utils.aoa_to_sheet([INVENTORY_IMPORT_HEADERS]),
      book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, "Inventory");
    XLSX.writeFile(book, "inventory-import-template.xlsx");
  };
  const downloadChallanTemplate = async () => {
    const XLSX = await import("xlsx");
    XLSX.writeFile(createChallanImportWorkbook(XLSX), CHALLAN_IMPORT_FILENAME);
  };
  const downloadPurchaseTemplate = async () => {
    const XLSX = await import("xlsx"),
      book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      book,
      XLSX.utils.aoa_to_sheet([PURCHASE_HEADERS]),
      "Purchases",
    );
    XLSX.utils.book_append_sheet(
      book,
      XLSX.utils.aoa_to_sheet([PURCHASE_ITEM_HEADERS]),
      "Items",
    );
    XLSX.writeFile(book, "purchase-import-template.xlsx");
  };
  return (
    <section className="admin-settings">
      <header>
        <h2>Settings</h2>
        <p>Access control and Inventory format settings.</p>
      </header>
      {numbersReady !== null &&
        lettersReady !== null &&
        (!numbersReady || !lettersReady) && (
          <article className="number-setup-card">
            <h3>Challan and Purchase numbers</h3>
            <p>
              {numbersReady
                ? "Register existing B to Z letter-series numbers once before using the expanded format. Existing records will not be changed."
                : "Register existing numbers once before creating new Challans or Purchases. Existing records will not be changed."}
            </p>
            <button
              type="button"
              className="settings-primary"
              disabled={registeringNumbers}
              onClick={setupNumbers}
            >
              {registeringNumbers
                ? "Registering numbers..."
                : "Register existing numbers"}
            </button>
            {numberSetupMessage && <p role="status">{numberSetupMessage}</p>}
          </article>
        )}
      {numbersReady === true && lettersReady === true && numberSetupMessage && (
        <p role="status">{numberSetupMessage}</p>
      )}
      <article className="settings-danger-entry">
        <div>
          <h3>Danger Zone</h3>
          <p>Sensitive data reset and destructive actions.</p>
        </div>
        <Link to="/dashboard/admin-settings/danger-zone">Open Danger Zone</Link>
      </article>
      <nav className="settings-tabs">
        <button
          className={tab === "access" ? "active" : ""}
          onClick={() => setTab("access")}
        >
          Access Management
        </button>
        <button
          className={tab === "sku" ? "active" : ""}
          onClick={() => setTab("sku")}
        >
          Inventory SKU Format
        </button>
        <button
          className={tab === "templates" ? "active" : ""}
          onClick={() => setTab("templates")}
        >
          Import Templates
        </button>
      </nav>
      {copyMessage && (
        <div className="settings-copy-feedback" role="status">
          {copyMessage}
        </div>
      )}
      {tab === "access" ? (
        <>
          <article className="access-create">
            <h3>Create employee Access ID</h3>
            <p>
              Create one staff account with at least one assigned permission.
            </p>
            <form
              onSubmit={create}
              autoComplete="off"
              onKeyDown={(event) => {
                if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
                  event.preventDefault();
                  event.currentTarget.requestSubmit();
                }
              }}
            >
              <div className="credential-fields">
                <label>
                  Access ID
                  <input
                    name="staff-access-id"
                    autoComplete="off"
                    value={accessId}
                    onChange={(event) => {
                      setError("");
                      setAccessId(event.target.value);
                    }}
                    placeholder="e.g. rohan01"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setError("");
                      setAccessId(generateAccessId());
                    }}
                  >
                    Auto generate ID
                  </button>
                </label>
                <label>
                  Password
                  <span className="password-control">
                    <input
                      name="staff-new-password"
                      type={showPassword ? "text" : "password"}
                      autoComplete="new-password"
                      value={password}
                      onChange={(event) => {
                        setError("");
                        setPassword(event.target.value);
                      }}
                      required
                    />
                    <button
                      className="password-toggle"
                      type="button"
                      onClick={() => setShowPassword((current) => !current)}
                    >
                      {showPassword ? "Hide" : "Show"}
                    </button>
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setError("");
                      setPassword(generatePassword());
                    }}
                  >
                    Auto generate password
                  </button>
                </label>
              </div>
              <fieldset>
                <legend>Permissions</legend>
                {PERMISSIONS.filter(([key]) => !permissionOwner(key)).map(
                  ([key, label]) => (
                    <label key={key}>
                      <input
                        type="checkbox"
                        checked={permissions.includes(key)}
                        onChange={() => toggle(key)}
                      />
                      {label}
                    </label>
                  ),
                )}
              </fieldset>
              {error && <p className="settings-error">{error}</p>}
              <button className="settings-primary" disabled={saving}>
                {saving ? "Creating..." : "Create Access ID"}
              </button>
            </form>
          </article>
          <AccountSection
            title="Active Staff Accounts"
            empty="No active staff accounts yet."
            action={
              <AccountSort
                value={activeStaffSort}
                onChange={setActiveStaffSort}
              />
            }
          >
            {activeStaff.map((account) => (
              <EmployeeCard
                key={account.uid}
                account={account}
                persistedPassword={credentialsByUid[account.uid]?.password}
                createdCredentials={createdCredentials}
                copied={copied}
                onCopy={copy}
                onDeactivate={() => setDeactivateTarget(account)}
                onUpdatePermissions={updatePermissions}
              />
            ))}
          </AccountSection>
          <article className="access-list admin-account-list">
            <h3>Admin Account</h3>
            {admins.map((account) => (
              <div
                className="access-account superadmin-account"
                key={account.uid}
              >
                <header>
                  <div>
                    <b>{account.accessId}</b>
                    <small>Administrator</small>
                  </div>
                  <span>All access</span>
                </header>
                <p>This account always has every permission.</p>
                <div className="permission-list">
                  {PERMISSIONS.map(([, label]) => (
                    <span className="permission-chip" key={label}>
                      {label}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </article>
          <AccountSection
            title="Past / Inactive Staff Accounts"
            empty="No inactive staff account history."
          >
            {inactiveStaff.map((account) => (
              <EmployeeCard
                key={account.uid}
                account={account}
                persistedPassword={credentialsByUid[account.uid]?.password}
                historical
                copied={copied}
                onCopy={copy}
              />
            ))}
          </AccountSection>
        </>
      ) : tab === "templates" ? (
        <ImportTemplates
          onDownload={downloadInventoryTemplate}
          onDownloadPurchase={downloadPurchaseTemplate}
          onDownloadChallan={downloadChallanTemplate}
        />
      ) : (
        <article className="sku-settings">
          <div>
            <h3>Dimension-style Inventory SKU format</h3>
            <p>
              Allow Inventory sizes such as 4.3X2.0. This uses the existing
              Inventory setting.
            </p>
          </div>
          <label className="admin-toggle">
            <input
              type="checkbox"
              checked={allowDimensionSizes}
              onChange={(event) =>
                setDoc(
                  SETTINGS,
                  { allowDimensionSizes: event.target.checked },
                  { merge: true },
                )
              }
            />
            <span>{allowDimensionSizes ? "Enabled" : "Disabled"}</span>
          </label>
        </article>
      )}
      {deactivateTarget && (
        <ConfirmDialog
          title="Deactivate Account?"
          confirmLabel="Deactivate Account"
          destructive
          onConfirm={deactivate}
          onCancel={() => setDeactivateTarget(null)}
        >
          <p>You are about to deactivate:</p>
          <b>{deactivateTarget.accessId}</b>
          <p>
            This staff member will have 2 minutes to save their current work
            before they are automatically logged out.
          </p>
        </ConfirmDialog>
      )}
    </section>
  );
}
function AccountSection({ title, children, empty, action }) {
  const hasAccounts = Boolean(children?.length);
  return (
    <article className="access-list account-section">
      <header className="account-section-heading">
        <h3>{title}</h3>
        {action}
      </header>
      {hasAccounts ? children : <p>{empty}</p>}
    </article>
  );
}
function AccountSort({ value, onChange }) {
  const [open, setOpen] = useState(false),
    ref = useRef(null);
  const selectedLabel = ACTIVE_STAFF_SORT_OPTIONS.find(
    ([key]) => key === value,
  )?.[1];
  useEffect(() => {
    const closeOnOutsidePress = (event) => {
      if (!ref.current?.contains(event.target)) setOpen(false);
    };
    const closeOnEscape = (event) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", closeOnOutsidePress);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("mousedown", closeOnOutsidePress);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, []);
  return (
    <div className="account-sort" ref={ref}>
      <span>Sort</span>
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
        onKeyDown={(event) => {
          if (["ArrowDown", "Enter", " "].includes(event.key)) {
            event.preventDefault();
            setOpen(true);
          }
        }}
      >
        {selectedLabel}
        <i aria-hidden="true" />
      </button>
      {open && (
        <div
          className="account-sort-menu"
          role="listbox"
          aria-label="Sort active staff accounts"
        >
          {ACTIVE_STAFF_SORT_OPTIONS.map(([key, label]) => (
            <button
              type="button"
              role="option"
              aria-selected={key === value}
              className={key === value ? "selected" : ""}
              key={key}
              onClick={() => {
                onChange(key);
                setOpen(false);
              }}
            >
              {label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
function EmployeeCard({
  account,
  persistedPassword,
  createdCredentials,
  copied,
  onCopy,
  onDeactivate,
  onUpdatePermissions,
  historical = false,
}) {
  const isNew = createdCredentials?.accessId === account.accessId,
    assigned = permissionLabels(account),
    password = persistedPassword || (isNew ? createdCredentials.password : ""),
    deactivatedAt = account.deactivatedAt || account.accessRevokedAt,
    credentialText = password
      ? [`Staff ID: ${account.accessId}`, `Password: ${password}`].join("\r\n")
      : `Staff ID: ${account.accessId}`;
  return (
    <div
      className={
        "access-account staff-account" + (historical ? " inactive" : "")
      }
    >
      <div className="account-meta">
        <div className="account-dates">
          <span>
            Created <b>{formatAccountDate(account.createdAt)}</b>
          </span>
          {historical && (
            <span>
              Deactivated <b>{formatAccountDate(deactivatedAt)}</b>
            </span>
          )}
        </div>
        <span className="account-status">
          {historical ? "Inactive" : "Active"}
        </span>
      </div>
      {
        <section className="staff-credentials">
          <small>Login credentials</small>
          <div className="credential-details">
            <span>
              <small>Staff ID</small>
              <b>{account.accessId}</b>
            </span>
            <span>
              <small>Password</small>
              {password ? (
                <b className="credential-password">{password}</b>
              ) : (
                <em>Password was not recorded for this legacy account.</em>
              )}
            </span>
          </div>
          <button
            className="credential-copy"
            type="button"
            onClick={() =>
              onCopy(
                credentialText,
                "credentials-" + account.uid,
                password
                  ? "Staff ID and password copied."
                  : "Staff ID copied. Password is unavailable for this legacy account.",
              )
            }
          >
            {copied === "credentials-" + account.uid
              ? "Copied"
              : password
                ? "Copy"
                : "Copy ID"}
          </button>
        </section>
      }
      <div className="staff-permissions">
        <small>Assigned permissions</small>
        {assigned.length ? (
          <div className="permission-chips">
            {assigned.map(([, label]) => (
              <span className="permission-chip" key={label}>
                {label}
              </span>
            ))}
          </div>
        ) : (
          <p className="permission-empty">No permissions assigned</p>
        )}
      </div>
      {!historical && (
        <div className="staff-actions">
          <PermissionsEditor account={account} onSave={onUpdatePermissions} />
          <button className="settings-delete" onClick={onDeactivate}>
            Deactivate account
          </button>
        </div>
      )}
    </div>
  );
}
function PermissionsEditor({ account, onSave }) {
  const [editing, setEditing] = useState(false);
  const [permissions, setPermissions] = useState(account.permissions || []);
  const toggle = (key) =>
    setPermissions((current) =>
      current.includes(key)
        ? current.filter((item) => item !== key)
        : [...current, key],
    );
  const save = async () => {
    await onSave(account, permissions);
    setEditing(false);
  };
  return editing ? (
    <section className="staff-permissions">
      <small>Edit permissions</small>
      <div className="permission-list">
        {PERMISSIONS.map(([key, label]) => (
          <label key={key}>
            <input
              type="checkbox"
              checked={permissions.includes(key)}
              onChange={() => toggle(key)}
            />
            {label}
          </label>
        ))}
      </div>
      <button type="button" className="settings-primary" onClick={save}>
        Save permissions
      </button>
    </section>
  ) : (
    <button
      className="settings-secondary"
      type="button"
      onClick={() => {
        setPermissions(account.permissions || []);
        setEditing(true);
      }}
    >
      Edit permissions
    </button>
  );
}
function ImportTemplates({
  onDownload,
  onDownloadPurchase,
  onDownloadChallan,
}) {
  const [masterOpen, setMasterOpen] = useState(false),
    [inventoryOpen, setInventoryOpen] = useState(false),
    [purchaseOpen, setPurchaseOpen] = useState(false),
    [challanOpen, setChallanOpen] = useState(false);
  return (
    <article className="import-templates">
      <h3>Import Templates</h3>
      <p className="import-templates-intro">
        Choose a template to view its format and download the workbook.
      </p>
      <section
        className={`import-template-card ${masterOpen ? "is-open" : ""}`}
      >
        <button
          type="button"
          className="import-template-toggle"
          aria-expanded={masterOpen}
          aria-controls="master-import-template-content"
          onClick={() => setMasterOpen((open) => !open)}
        >
          <span>
            <h4>Master Price List</h4>
            <p>Prices by Type, Shape, Height and optional Width.</p>
          </span>
          <span className="import-template-chevron" aria-hidden="true" />
        </button>
        {masterOpen && (
          <div
            id="master-import-template-content"
            className="import-template-content"
          >
            <button
              type="button"
              className="settings-primary"
              onClick={() => exportMasterPrices([], true)}
            >
              Download Master Price Template
            </button>
            <div className="import-template-rules">
              <RuleSection title="Excel Columns">
                <div className="import-header-chips">
                  {["Type", "Shape", "Height", "Width", "Price"].map(
                    (header) => (
                      <span key={header}>{header}</span>
                    ),
                  )}
                </div>
                <p className="import-rule-note">
                  Width is optional: leave it blank for a Height-only price.
                  Existing normalized combinations are rejected, never
                  overwritten.
                </p>
              </RuleSection>
            </div>
          </div>
        )}
      </section>
      <section
        className={`import-template-card ${inventoryOpen ? "is-open" : ""}`}
      >
        <button
          type="button"
          className="import-template-toggle"
          aria-expanded={inventoryOpen}
          aria-controls="inventory-import-template-content"
          onClick={() => setInventoryOpen((open) => !open)}
        >
          <span>
            <h4>Inventory</h4>
            <p>
              Blank workbook with the exact headers used by Inventory Import.
            </p>
          </span>
          <span className="import-template-chevron" aria-hidden="true" />
        </button>
        {inventoryOpen && (
          <div
            id="inventory-import-template-content"
            className="import-template-content"
          >
            <button
              type="button"
              className="settings-primary"
              onClick={onDownload}
            >
              Download Sample Excel
            </button>
            <p className="import-template-guidance">
              Download the blank Excel template, fill it from row 2, then upload
              it using Inventory’s existing Import action.
            </p>
            <div className="import-template-rules">
              <RuleSection title="Excel Columns">
                <div className="import-header-chips">
                  {INVENTORY_IMPORT_HEADERS.map((header) => (
                    <span key={header}>{header}</span>
                  ))}
                </div>
                <p className="import-rule-note">
                  Keep these column names exactly as shown. Keep the same order
                  for easiest use.
                </p>
              </RuleSection>
              <RuleSection title="Required Fields">
                <ul>
                  <li>
                    <b>Shape</b>: Enter a shape. This field cannot be blank.
                  </li>
                  <li>
                    <b>Type</b>: Enter only <b>CVD</b> or <b>HP</b>.
                  </li>
                  <li>
                    <b>Size (mm)</b>: Enter the stone size in millimetres.
                  </li>
                  <li>
                    <b>Weight (ct)</b>: Enter the weight in carats. It must be
                    greater than 0.
                  </li>
                </ul>
              </RuleSection>
              <RuleSection title="Optional Field">
                <ul>
                  <li>
                    <b>Pieces</b>: Leave it blank to import as 0, or enter a
                    whole number of 0 or more.
                  </li>
                  <li>
                    <b>BOX</b>: Leave it blank if not needed, or enter a box
                    code such as <b>AB29</b>.
                  </li>
                </ul>
              </RuleSection>
              <RuleSection title="Size Format">
                <ul>
                  <li>
                    For a normal size, enter a positive value such as <b>2.3</b>
                    .
                  </li>
                  <li>
                    Dimension sizes such as <b>4.3X2.0</b> can be used only when
                    enabled in <b>Inventory SKU Format</b>.
                  </li>
                  <li>
                    Use an uppercase <b>X</b> with no spaces for dimension
                    sizes.
                  </li>
                </ul>
              </RuleSection>
              <RuleSection title="Weight Format">
                <ul>
                  <li>
                    Enter numbers only. Weight must be greater than <b>0</b>; do
                    not add <b>ct</b> inside the Excel cell.
                  </li>
                </ul>
              </RuleSection>
              <RuleSection title="Automatically Generated">
                <ul>
                  <li>
                    <b>SKU</b> is generated automatically.
                  </li>
                  <li>
                    <b>Group</b> is generated automatically.
                  </li>
                  <li>Do not add SKU or Group columns to the template.</li>
                </ul>
              </RuleSection>
              <RuleSection title="Duplicate Records">
                <ul>
                  <li>
                    Rows that generate a duplicate SKU are rejected, including
                    duplicates in the same Excel file.
                  </li>
                </ul>
              </RuleSection>
              <RuleSection title="Before You Upload" className="before-upload">
                <ul>
                  <li>Do not change the Excel column names.</li>
                  <li>Make sure all required fields are filled.</li>
                  <li>Use only CVD or HP for Type.</li>
                  <li>Check Size and Weight values before uploading.</li>
                  <li>
                    Remove duplicate rows and save the file as <b>.xlsx</b>.
                  </li>
                </ul>
              </RuleSection>
            </div>
          </div>
        )}
      </section>
      <section
        className={"import-template-card " + (challanOpen ? "is-open" : "")}
      >
        <button
          type="button"
          className="import-template-toggle"
          aria-expanded={challanOpen}
          aria-controls="challan-import-template-content"
          onClick={() => setChallanOpen((open) => !open)}
        >
          <span>
            <h4>Challan Import Template</h4>
            <p>Blank workbook for multiple Stage 1 Challans.</p>
          </span>
          <span className="import-template-chevron" aria-hidden="true" />
        </button>
        {challanOpen && (
          <div
            id="challan-import-template-content"
            className="import-template-content"
          >
            <button
              type="button"
              className="settings-primary"
              onClick={onDownloadChallan}
            >
              Download Challan Import Template
            </button>
            <p className="import-template-guidance">
              Use the {CHALLAN_IMPORT_SHEET} worksheet. Repeat Challan Ref on
              every item row of one Challan. A different Challan Ref starts
              another Challan. The application assigns each real Challan number.
            </p>
            <div className="import-template-rules">
              <RuleSection title="Excel Columns">
                <div className="import-header-chips">
                  {CHALLAN_IMPORT_HEADERS.map((header) => (
                    <span key={header}>{header}</span>
                  ))}
                </div>
              </RuleSection>
              <RuleSection title="Required Fields">
                <p>
                  Challan Ref, Party, Date, Inventory SKU, Weight and Pieces.
                  Date uses YYYY-MM-DD. Pieces may be 0 for a weight-only item.
                </p>
              </RuleSection>
              <RuleSection title="Optional Fields">
                <p>
                  Notes, Width, Price and Discount %. Shape, Size and Type are
                  resolved from Inventory SKU. Blank Price uses an exact
                  available Master Price; otherwise enter a per-carat rate.
                  Blank Discount % means 0.
                </p>
              </RuleSection>
            </div>
          </div>
        )}
      </section>{" "}
      <section
        className={`import-template-card ${purchaseOpen ? "is-open" : ""}`}
      >
        <button
          type="button"
          className="import-template-toggle"
          aria-expanded={purchaseOpen}
          aria-controls="purchase-import-template-content"
          onClick={() => setPurchaseOpen((open) => !open)}
        >
          <span>
            <h4>Purchase</h4>
            <p>Blank two-sheet workbook matching Purchase Import.</p>
          </span>
          <span className="import-template-chevron" aria-hidden="true" />
        </button>
        {purchaseOpen && (
          <div
            id="purchase-import-template-content"
            className="import-template-content"
          >
            <button
              type="button"
              className="settings-primary"
              onClick={onDownloadPurchase}
            >
              Download Purchase Template
            </button>
            <div className="import-template-rules">
              <RuleSection title="Purchases sheet">
                <div className="import-header-chips">
                  {PURCHASE_HEADERS.map((header) => (
                    <span key={header}>{header}</span>
                  ))}
                </div>
                <p className="import-rule-note">
                  One row per Purchase. Enter a unique Purchase Number in the
                  workbook before importing.
                </p>
              </RuleSection>
              <RuleSection title="Items sheet">
                <div className="import-header-chips">
                  {PURCHASE_ITEM_HEADERS.map((header) => (
                    <span key={header}>{header}</span>
                  ))}
                </div>
                <p className="import-rule-note">
                  Every Item Import Ref must match a Purchases-sheet Import Ref.
                  Unknown references are rejected.
                </p>
              </RuleSection>
            </div>
          </div>
        )}
      </section>
    </article>
  );
}
function RuleSection({ title, className = "", children }) {
  return (
    <section className={`import-rule-section ${className}`}>
      <h5>{title}</h5>
      {children}
    </section>
  );
}
