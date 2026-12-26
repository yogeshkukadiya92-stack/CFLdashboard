export type User = {
  id: string;
  name: string;
  phone: string;
  email: string;
  role: "company_manager" | "salesperson";
  status: "active" | "pending" | "suspended" | "rejected";
  companyId: string;
  companyName: string;
  createdAt: string;
};
export type Company = { id: string; name: string; status: string };
export type LinkInfo = {
  id: string;
  name: string;
  companyId: string;
  companyName: string;
  workspaceId: string;
  dashboard: string;
  timeline: boolean;
  lastPreviewAt: string | null;
  status: string;
};
export type Data = {
  users: User[];
  companies: Company[];
  links: LinkInfo[];
  legacy: boolean;
  ptReady: boolean;
  events: { id: string; action: string; target: string; companyName: string; createdAt: string }[];
};
export const labels = {
  createCompany: "Create company",
  createUser: "Create login",
  approve: "Approve access",
  reject: "Reject request",
  suspend: "Suspend access",
  activate: "Restore access",
  connectDashboard: "Connect dashboard",
  disconnectDashboard: "Disconnect dashboard",
};
export type Action = keyof typeof labels;
export type Panel = { action: Action; user?: User; link?: LinkInfo; companyId?: string };
export const roleName = (value: User["role"]) =>
  value === "company_manager" ? "Company manager" : "Salesperson";
export const stamp = (s: string | null) =>
  s
    ? new Date(s).toLocaleString("en-IN", {
        timeZone: "Asia/Kolkata",
        dateStyle: "medium",
        timeStyle: "short",
      })
    : "No previews yet";
export async function request(body?: object) {
  const res = await fetch("/api/admin/callflow-access", {
    method: body ? "POST" : "GET",
    cache: "no-store",
    redirect: "error",
    credentials: "same-origin",
    ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
  });
  if (res.status === 401) {
    location.assign("/login?next=/callflow-admin");
    throw new Error("Sign in as the owner.");
  }
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw new Error(data?.error || "Unable to reach CallFlow. Refresh and try again.");
  return data;
}
