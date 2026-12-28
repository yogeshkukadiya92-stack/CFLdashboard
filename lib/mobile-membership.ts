// A company manager may use the assigned-lead mobile interface only for
// the explicitly connected PDC team. Credentials and ownership checks still apply.
export function mobileMembership(row: {
  role: string;
  company_name: string;
  company_slug: string;
  display_name: string;
  mobile_normalized: string | null;
}) {
  if (row.role === "salesperson") return true;
  return row.role === "company_manager" && row.company_name === "Yogesh AI Hub" &&
    row.company_slug.startsWith("team-") && row.display_name === "Yo" &&
    /^7990979\d{3}$/.test(row.mobile_normalized?.slice(-10) ?? "");
}
