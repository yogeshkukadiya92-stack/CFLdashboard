"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Check, Copy, Phone, X } from "lucide-react";
import { labels, request, roleName, type Data, type Panel } from "./model";
import s from "./access.module.css";

export function Brand() {
  return (
    <div className={s.brand}>
      <span>
        <Phone size={21} strokeWidth={2.1} />
      </span>
      CallFlow
    </div>
  );
}
export function CopyButton({ value, label }: { value: string; label: string }) {
  const [msg, setMsg] = useState("");
  return (
    <button
      type="button"
      className={s.button}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setMsg("Copied");
        } catch {
          setMsg("Select and copy the text");
        }
        setTimeout(() => setMsg(""), 2000);
      }}
    >
      {msg === "Copied" ? <Check size={16} /> : <Copy size={16} />}
      {msg || label}
    </button>
  );
}
export function Identity({ email = false }: { email?: boolean }) {
  return (
    <>
      <label>
        Full name
        <input name="name" minLength={2} maxLength={80} required autoComplete="name" />
      </label>
      <label>
        Mobile number
        <input
          type="tel"
          name="phone"
          autoComplete="tel"
          placeholder="10-digit Indian mobile"
          pattern="(?:\+?91)?[6-9][0-9]{9}"
          title="Use 10 digits, optionally with +91"
          required
        />
      </label>
      {email && (
        <label>
          Email (optional)
          <input type="email" maxLength={254} name="email" autoComplete="off" />
        </label>
      )}
      <label>
        Password
        <input
          name="password"
          minLength={10}
          maxLength={128}
          type="password"
          autoComplete="new-password"
          required
          placeholder="At least 10 characters"
        />
      </label>
    </>
  );
}
function Destination({ data }: { data: Data }) {
  const [kind, setKind] = useState("pt-workspace"),
    [source, setSource] = useState("");
  return (
    <>
      <label>
        Dashboard type
        <select name="dashboard" value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="pt-workspace">PT Workspace · Gym CRM</option>
          <option value="external">Other dashboard · API</option>
        </select>
      </label>
      {kind === "pt-workspace" && !data.ptReady && (
        <p className={s.warning}>
          The PT server key has not been configured. Contact the server administrator.
        </p>
      )}
      <label>
        Dashboard name
        <input name="name" placeholder="For example, Westside Gym" minLength={2} maxLength={100} required />
      </label>
      {kind === "pt-workspace" ? (
        <>
          <label>
            Gym workspace ID
            <input name="workspaceId" required autoComplete="off" placeholder="Paste the workspace ID" />
          </label>
          <p>Copy the ID from Gym CRM → CallFlow. Verify the gym before you grant access.</p>
        </>
      ) : (
        <p>
          CallFlow will generate a workspace ID and a read-only key. Only use them on the receiving server.
        </p>
      )}
      <label>
        Source company
        <select name="companyId" required value={source} onChange={(e) => setSource(e.target.value)}>
          <option value="">Select a source</option>
          {data.companies
            .filter((c) => c.status === "active")
            .map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          {data.legacy && <option value="cfl">CFL · existing sales CRM</option>}
        </select>
      </label>
      {source === "cfl" && (
        <label className={s.check}>
          <input type="checkbox" name="confirmLegacy" required />I confirm this dashboard may read the
          existing CFL sales CRM across all its salespeople.
        </label>
      )}
      <label className={s.check}>
        <input type="checkbox" name="timeline" />
        Include conversation notes and follow-ups
      </label>
      <p>This grants read access to the selected company's call reports. Gym imports still require review.</p>
    </>
  );
}

export function AccessForm({
  panel,
  data,
  close,
  saved,
  open,
}: {
  panel: Panel;
  data: Data;
  close: () => void;
  saved: (text: string) => void;
  open: (p: Panel) => void;
}) {
  const { action, user, link } = panel;
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [credentials, setCredentials] = useState("");
  const [role, setRole] = useState("salesperson");
  const companies = data.companies.filter((c) => c.status === "active");
  const needsCompany = action === "approve" || action === "createUser";
  const missing = needsCompany && !companies.length;
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const f = new FormData(event.currentTarget);
    const payload: Record<string, unknown> = { ...Object.fromEntries(f), action };
    if (user || link) payload.id = user?.id || link?.id;
    if (action === "connectDashboard") {
      payload.timeline = f.has("timeline");
      payload.confirmLegacy = f.has("confirmLegacy");
      payload.workspaceId =
        payload.dashboard === "external" ? crypto.randomUUID() : String(payload.workspaceId).trim();
    }
    setBusy(true);
    setError("");
    try {
      const result = await request(payload);
      if (result.token)
        setCredentials(
          "POST " +
            location.origin +
            "/api/callflow/dashboard\nAuthorization: Bearer " +
            result.token +
            "\nContent-Type: application/json\n\n" +
            JSON.stringify(
              { dashboard: "external", workspaceId: payload.workspaceId, action: "status" },
              null,
              2,
            ),
        );
      else close();
      saved(
        {
          createUser: "Login created.",
          approve: "Access approved.",
          reject: "Request rejected.",
          suspend: "Access suspended.",
          activate: "Access restored.",
          createCompany: "Company created.",
          connectDashboard: "Dashboard connected.",
          disconnectDashboard: "Dashboard disconnected.",
        }[action],
      );
    } catch (error) {
      setError(error instanceof Error ? error.message : "Please try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      aria-labelledby="dialog-heading"
      className={s.modal}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <header className={s.line}>
        <h2 id="dialog-heading">
          {credentials ? "Save connection details" : action === "approve" ? "Review request" : labels[action]}
        </h2>
        <button className={s.icon} disabled={busy} onClick={close} aria-label="Close">
          <X size={19} />
        </button>
      </header>
      {credentials ? (
        <div className={s.form}>
          <p>
            Copy this server key now. For safety, it is shown once. For reports, change the action to preview
            and supply from and to dates in YYYY-MM-DD format.
          </p>
          <pre>{credentials}</pre>
          <CopyButton label="Copy details" value={credentials} />
          <button className={s.primary} onClick={close}>
            Done
          </button>
        </div>
      ) : (
        <form className={s.form} onSubmit={save}>
          {user && (
            <div className={s.inset}>
              <b>{user.name}</b>
              <p>
                {user.phone} {user.email}
              </p>
              {user.companyName && (
                <p>
                  {user.companyName} · {roleName(user.role)}
                </p>
              )}
            </div>
          )}
          {action === "approve" && (
            <p className={s.warning}>
              This mobile number is self-reported. Verify the person and company before approval.
            </p>
          )}
          {action === "createCompany" && (
            <>
              <label>
                Company name
                <input required name="name" minLength={2} maxLength={160} />
              </label>
              <p>This creates a separate team with manual access. No payment is taken.</p>
            </>
          )}
          {missing && (
            <>
              <p>Create an active company before assigning team members.</p>
              <button type="button" className={s.button} onClick={() => open({ action: "createCompany" })}>
                Create company
              </button>
            </>
          )}
          {action === "createUser" && !missing && <Identity email />}
          {needsCompany && !missing && (
            <>
              <label>
                Company
                <select name="companyId" defaultValue={panel.companyId || ""} required>
                  <option value="">Choose a company</option>
                  {companies.map((c) => (
                    <option value={c.id} key={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Role
                <select name="role" value={role} onChange={(e) => setRole(e.target.value)}>
                  <option value="salesperson">Salesperson</option>
                  <option value="company_manager">Company manager</option>
                </select>
              </label>
              <p>
                {role === "salesperson"
                  ? "Can sign in to the CallFlow Android app and work on assigned leads."
                  : "Can use the company dashboard and read team reports. This is a web login."}
              </p>
              {action === "approve" && (
                <label className={s.check}>
                  <input type="checkbox" required />I verified this person and their role.
                </label>
              )}
            </>
          )}
          {action === "connectDashboard" && <Destination data={data} />}
          {action === "disconnectDashboard" && (
            <p>
              Stop new requests from {link?.name} to {link?.companyName}? Previously imported data will stay
              in the destination.
            </p>
          )}
          {action === "reject" && (
            <p>This discards the pending password. You can create a login manually later.</p>
          )}
          {action === "suspend" && (
            <p>
              Revoke server sessions for this user? Offline access on a disconnected phone may continue until
              its offline session expires.
            </p>
          )}
          {action === "activate" && (
            <p>Restore access to this company? The user will need to sign in again.</p>
          )}
          {error && (
            <p role="alert" className={s.warning}>
              {error}
            </p>
          )}
          <div className={s.actions}>
            {action === "approve" && (
              <button
                type="button"
                disabled={busy}
                className={s.danger}
                onClick={() => open({ action: "reject", user })}
              >
                Reject
              </button>
            )}
            <button type="button" className={s.button} disabled={busy} onClick={close}>
              Cancel
            </button>
            {!missing && (
              <button className={s.primary} disabled={busy}>
                {busy ? "Saving…" : labels[action]}
              </button>
            )}
          </div>
        </form>
      )}
    </dialog>
  );
}
