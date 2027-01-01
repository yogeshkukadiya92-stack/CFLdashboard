import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { AUTH_COOKIE_NAME, verifyAuthToken } from "@/lib/auth";
import { historyInventory } from "@/lib/cfl-history-inventory";
export default async function History() {
  if (!(await verifyAuthToken((await cookies()).get(AUTH_COOKIE_NAME)?.value)))
    notFound();
  const rows = await historyInventory();
  return (
    <main className="p-6">
      <h1 className="text-2xl font-bold">CallFlow account history</h1>
      <p>
        Read-only inventory. Team values are role / calls / leads / follow-ups.
        Backups may overlap and are never added to CRM totals.
      </p>
      <div className="overflow-auto">
        <table className="text-left text-sm">
          <thead>
            <tr>
              {Object.keys(rows[0] ?? {}).map((k) => (
                <th className="p-2" key={k}>
                  {k}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-t">
                {Object.entries(r).map(([k, v]) => (
                  <td className="p-2" key={k}>
                    {String(v ?? "—")}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </main>
  );
}
