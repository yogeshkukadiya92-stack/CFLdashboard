"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { WhatsAppReport } from "@/lib/whatsapp-report";

type Filters = { from: string; to: string; owner?: string; source?: string };
const columns = {
  chats: "Active chats", customers: "Customers", inbound: "Received", accepted: "Accepted",
  delivered: "Delivered", read: "Read", failed: "Failed", unconfirmed: "Unconfirmed"
} as const;
const metrics = Object.keys(columns) as (keyof typeof columns)[];
const numbers = new Intl.NumberFormat("en-IN");

function Counts({ values }: { values: WhatsAppReport["totals"] }) {
  return metrics.map(key => <td key={key} className={`px-3 py-3 text-right tabular-nums ${key === "failed" && values.failed ? "font-bold text-rose-700" : ""}`}>
    {numbers.format(values[key])}
  </td>);
}

export function CompanyWhatsAppReport({ filters }: { filters: Filters }) {
  if (filters.owner || filters.source) {
    return <p className="mt-5 rounded-xl border bg-white p-4 text-sm text-slate-600">
      WhatsApp activity is grouped by business number. Clear the salesperson and source filters to see it.
    </p>;
  }
  return <Report key={filters.from + filters.to} from={filters.from} to={filters.to}/>;
}

function Report({ from, to }: Pick<Filters, "from" | "to">) {
  const [data, setData] = useState<WhatsAppReport | null>(null);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(`/api/company/whatsapp/report?${new URLSearchParams({ from, to })}`,
          { signal: controller.signal, cache: "no-store" });
        if (!response.ok) throw new Error();
        const report: WhatsAppReport = await response.json();
        if (!Array.isArray(report?.lines) || !report.totals || report.from !== from || report.to !== to) throw new Error();
        if (!controller.signal.aborted) setData(report);
      } catch {
        if (!controller.signal.aborted) setError(true);
      }
    }
    void load();
    return () => controller.abort();
  }, [from, to, retry]);

  if (data && !data.lines.length) return null;
  return <section aria-label="WhatsApp activity" className="mt-5 overflow-hidden rounded-2xl border bg-white shadow-sm">
    <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-4">
      <h2 className="text-lg font-black">WhatsApp activity</h2>
      <span className="text-xs text-slate-500">{from} – {to} · IST</span>
    </div>
    {error ? <p role="status" className="px-5 pb-4 text-sm text-slate-600">
      WhatsApp activity is unavailable. <button className="font-semibold text-indigo-700 hover:underline" onClick={() => {
        setError(false);
        setRetry(value => value + 1);
      }}>Try again</button>
    </p> : !data ? <p role="status" className="px-5 pb-4 text-sm text-slate-500">Loading messages…</p> : <>
      <div className="overflow-x-auto">
        <table aria-label="WhatsApp messages by business number" className="w-full whitespace-nowrap text-left text-sm">
          <thead className="bg-slate-50 text-xs uppercase text-slate-600">
            <tr><th scope="col" className="px-5 py-3">Business number</th>
              {metrics.map(key => <th scope="col" className="px-3 py-3 text-right" key={key}>{columns[key]}</th>)}
            </tr>
          </thead>
          <tbody className="divide-y">{data.lines.map(line => <tr key={line.id} className="hover:bg-slate-50">
            <th scope="row" className="px-5 py-2">
              <Link href={`/company/whatsapp#number=${line.id}`} className="block text-emerald-800 hover:underline">
                {line.label} <span className="block text-xs font-normal text-slate-600">{line.displayPhone}{!line.active && " · Disconnected"}</span>
              </Link>
            </th>
            <Counts values={line}/>
          </tr>)}</tbody>
          <tfoot className="border-t bg-slate-50 font-bold">
            <tr><th scope="row" className="px-5 py-3">All numbers</th><Counts values={data.totals}/></tr>
          </tfoot>
        </table>
      </div>
      <p className="px-5 py-3 text-xs leading-5 text-slate-600">
        Each customer counts once across all numbers. Accepted replies include delivered and read messages.
        Delivered includes read messages. Unconfirmed replies are sending or awaiting confirmation.
      </p>
    </>}
  </section>;
}
