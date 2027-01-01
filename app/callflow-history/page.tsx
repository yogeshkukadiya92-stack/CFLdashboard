import { connectHistory, historyLinks } from "@/lib/cfl-history";
import { revalidatePath } from "next/cache";
async function activate() {
  "use server";
  if (!(await verifyAuthToken((await cookies()).get(AUTH_COOKIE_NAME)?.value)))
    notFound();
  await connectHistory();
  revalidatePath("/callflow-history");
}
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { AUTH_COOKIE_NAME, verifyAuthToken } from "@/lib/auth";
import { historyInventory } from "@/lib/cfl-history-inventory";
export default async function History() {
  if (!(await verifyAuthToken((await cookies()).get(AUTH_COOKIE_NAME)?.value)))
    notFound();
  const links = await historyLinks();
  const rows = (await historyInventory()).map(({ id, profile, ...r }) => {
    const link = links.find((l) => l.userId === id);
    return {
      name: r.name,
      sync: link?.firstPull ? "Requested" : link ? "Waiting" : "—",
      tag: link?.tag ?? "—",
      access: link?.test ? "Test only" : link ? "Personal" : "Not linked",
      ...Object.fromEntries(
        Object.entries(r).filter(([key]) => key !== "name"),
      ),
    };
  });
  return (
    <main className="p-6">
      <h1 className="text-2xl font-bold">CallFlow account history</h1>
      <p>
        Current source counts before access filtering. Team values are role /
        calls / leads / follow-ups. Backups may overlap and are never added to
        CRM totals.
      </p>
      {links.length ? (
        <p className="my-4 font-bold text-green-800">
          {links.length} logins linked · {links.filter((l) => l.test).length}{" "}
          test only
        </p>
      ) : (
        <form action={activate}>
          <button className="my-4 rounded bg-teal-800 p-3 text-white">
            Connect 12 reviewed logins and replay owned history
          </button>
        </form>
      )}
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
              <tr key={r.name} className="border-t">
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
