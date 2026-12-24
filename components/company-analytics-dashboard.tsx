"use client";
import Link from "next/link";
import { CompanyWhatsAppReport } from "./company-whatsapp-report";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { AlertTriangle, BarChart3, Clock3, Download, Loader2, MessageCircle, PhoneCall, Target, TrendingUp, Users } from "lucide-react";

type Option={id:string;name:string}; type Source={source:string;count:number};
type Analytics={filters:{from:string;to:string;owner?:string;source?:string};totals:{leadsCreated:number;contacted:number;won:number;lost:number;optedOut:number;calls:number;connected:number;talkSeconds:number;connectionRate:number;contactRate:number;winRate:number};trend:{date:string;leads:number;won:number;calls:number;connected:number}[];sources:{source:string;leads:number;contacted:number;won:number;calls:number;connected:number;conversionRate:number;connectionRate:number}[];people:{id?:string;name?:string;calls:number;connected:number;talkSeconds:number;won:number;connectionRate:number}[];fit:{bucket:string;leads:number;won:number}[];interest:{bucket:string;leads:number;won:number}[];outcomes:{stage:string;leads:number}[];exceptions:{kind:string;severity:string;count:number}[];refreshedAt:string;exportAllowed:boolean};
const date=(offset=0)=>{const value=new Date();value.setDate(value.getDate()+offset);return new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Kolkata",year:"numeric",month:"2-digit",day:"2-digit"}).format(value)};
const duration=(seconds:number)=>{const hours=Math.floor(seconds/3600),minutes=Math.floor(seconds%3600/60);return hours?`${hours}h ${minutes}m`:`${minutes}m`};
export function CompanyAnalyticsDashboard(){
 const [filters,setFilters]=useState({from:date(-29),to:date(),owner:"",source:""});const [data,setData]=useState<Analytics|null>(null);const [people,setPeople]=useState<Option[]>([]);const [sources,setSources]=useState<Source[]>([]);const [busy,setBusy]=useState(true);const [error,setError]=useState("");const [exporting,setExporting]=useState(false);const [reportMessage,setReportMessage]=useState("");
 useEffect(()=>{
   const controller=new AbortController();
   const {signal}=controller;
   setBusy(true); setError(""); setReportMessage(""); setData(null);
   const timer=setTimeout(async()=>{
     try {
       const query=new URLSearchParams(Object.entries(filters).filter(([,value])=>value));
       const response=await fetch(`/api/company/crm/analytics?${query}`,{signal,cache:"no-store"});
       if(response.status===401){window.location.replace("/company/login");return}
       const body=await response.json();
       if(!response.ok) throw new Error(body.message||"Unable to load analytics.");
       if(!signal.aborted){setData(body);setPeople(body.salespeople);setSources(body.options)}
     }catch(e){if(!signal.aborted)setError((e as Error).message)}
     finally{if(!signal.aborted)setBusy(false)}
   },250);
   return()=>{clearTimeout(timer);controller.abort()};
 },[filters]);
 const maxTrend=useMemo(()=>Math.max(1,...(data?.trend||[]).map(row=>Math.max(row.calls,row.leads))),[data]);
 const set=(key:keyof typeof filters,value:string)=>setFilters(current=>({...current,[key]:value}));
 async function downloadReport(){
  if(exporting)return;
  setExporting(true);setReportMessage("");
  const selected={...filters};
  try{
   if(!selected.from||!selected.to||selected.from>selected.to)throw new Error("Select a valid date range.");
   const query=new URLSearchParams(Object.entries(selected).filter(([,value])=>value));
   const response=await fetch(`/api/company/crm/call-report?${query}`,{cache:"no-store"});
   if(!response.ok){const body=await response.json().catch(()=>({}));throw new Error(body.message||"Report could not be generated. Try again.")}
   const url=URL.createObjectURL(await response.blob());const link=document.createElement("a");
   const person=people.find(item=>item.id===selected.owner)?.name||"all-salespeople";
   link.href=url;link.download=`call-report-${person.replace(/[^a-z0-9_-]/gi,"-")}-${selected.from}-to-${selected.to}.csv`;
   document.body.appendChild(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
   setReportMessage("Report downloaded. Open the CSV in Excel or Google Sheets. Times are in UTC.");
  }catch(e){setReportMessage((e as Error).message)}finally{setExporting(false)}
 }
 return <main className="min-h-screen bg-slate-50 p-4 text-slate-900 sm:p-6"><div className="mx-auto max-w-[1500px]">
  <header className="flex flex-wrap items-end justify-between gap-3"><div>
   <nav aria-label="Company CRM" className="flex flex-wrap items-center gap-5">

    <Link href="/company/whatsapp" className="inline-flex items-center gap-1 text-sm font-semibold text-emerald-800 hover:underline"><MessageCircle className="h-4 w-4" aria-hidden="true"/>WhatsApp</Link>
   </nav>
   <p className="mt-3 text-sm font-semibold text-indigo-600">Company CRM</p><h1 className="text-3xl font-black">Sales analytics</h1><p className="mt-1 text-sm text-slate-500">Calls, WhatsApp activity and lead outcomes for the selected dates in India.</p></div><div className="flex flex-wrap gap-2 rounded-2xl border bg-white p-3 shadow-sm"><input aria-label="From date" type="date" value={filters.from} onChange={e=>set("from",e.target.value)} className="rounded-lg border px-3 py-2 text-sm"/><input aria-label="To date" type="date" value={filters.to} onChange={e=>set("to",e.target.value)} className="rounded-lg border px-3 py-2 text-sm"/><select aria-label="Salesperson" value={filters.owner} onChange={e=>set("owner",e.target.value)} className="rounded-lg border px-3 py-2 text-sm"><option value="">All salespeople</option>{people.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select><select aria-label="Lead source" value={filters.source} onChange={e=>set("source",e.target.value)} className="rounded-lg border px-3 py-2 text-sm"><option value="">All sources</option>{sources.map(item=><option key={item.source} value={item.source}>{item.source}</option>)}</select>{data?.exportAllowed&&<button onClick={downloadReport} disabled={exporting||!filters.from||!filters.to||filters.from>filters.to} className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-40">{exporting?<Loader2 className="h-4 w-4 animate-spin"/>:<Download className="h-4 w-4"/>}{exporting?"Generating report…":"Download call report"}</button>}</div></header>{data?.exportAllowed&&<p className="mt-3 text-sm text-slate-600">Select a salesperson and dates. The report downloads all matching synced calls from this company’s connected dashboard, including call time, phone, duration and result.</p>}{reportMessage&&<p role="status" className="mt-3 rounded-xl border bg-white p-3 text-sm">{reportMessage}</p>}
  {error&&<div className="mt-5 rounded-xl bg-rose-50 p-4 text-sm font-semibold text-rose-700">{error}</div>}{busy&&!data&&<div className="grid place-items-center py-24"><Loader2 className="animate-spin text-indigo-600"/></div>}
  {data&&<><section className="mt-5 grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7"><Kpi icon={Users} label="Leads created" value={data.totals.leadsCreated}/><Kpi icon={Target} label="Contacted" value={`${data.totals.contactRate}%`}/><Kpi icon={TrendingUp} label="Won" value={`${data.totals.won} · ${data.totals.winRate}%`}/><Kpi icon={PhoneCall} label="Calls" value={data.totals.calls}/><Kpi icon={BarChart3} label="Connected" value={`${data.totals.connectionRate}%`}/><Kpi icon={Clock3} label="Talk time" value={duration(data.totals.talkSeconds)}/><Kpi icon={AlertTriangle} label="Exceptions" value={data.exceptions.reduce((sum,row)=>sum+row.count,0)} tone="amber"/></section>
  <CompanyWhatsAppReport filters={data.filters}/>
  <div className="mt-5 grid gap-5 xl:grid-cols-[1.5fr_1fr]"><Panel title="Daily movement" subtitle="Calls and new leads by day"><div className="flex h-64 items-end gap-1 overflow-x-auto border-b border-l p-3" role="img" aria-label="Daily calls and leads chart">{data.trend.map(row=><div key={row.date} className="group flex min-w-5 flex-1 items-end justify-center gap-px" title={`${String(row.date).slice(0,10)}: ${row.calls} calls, ${row.leads} leads`}><div className="w-2 rounded-t bg-indigo-500" style={{height:`${Math.max(2,row.calls/maxTrend*220)}px`}}/><div className="w-2 rounded-t bg-emerald-400" style={{height:`${Math.max(2,row.leads/maxTrend*220)}px`}}/></div>)}</div><p className="mt-3 text-xs font-semibold text-slate-500"><span className="text-indigo-600">■ Calls</span> · <span className="text-emerald-600">■ New leads</span></p></Panel><Panel title="Manager exceptions" subtitle="Current items across all dates"><div className="space-y-2">{data.exceptions.map(row=><div key={row.kind} className={`flex justify-between rounded-xl p-3 text-sm font-semibold ${row.severity==="critical"?"bg-rose-50 text-rose-700":row.severity==="warning"?"bg-amber-50 text-amber-700":"bg-slate-100 text-slate-700"}`}><span>{row.kind.replaceAll("_"," ")}</span><b>{row.count}</b></div>)}{!data.exceptions.length&&<p className="rounded-xl bg-emerald-50 p-4 text-sm font-semibold text-emerald-700">No open exceptions.</p>}</div></Panel></div>
  <div className="mt-5 grid gap-5 xl:grid-cols-3"><Panel title="Lead fit" subtitle="Scores recorded in the CRM"><div className="space-y-3">{data.fit.map(row=><Meter key={row.bucket} label={row.bucket} value={row.leads} detail={`${row.won} won`} max={Math.max(1,...data.fit.map(x=>x.leads))}/>)}</div></Panel><Panel title="Interest / quality" subtitle="CRM quality recorded on the lead"><div className="space-y-3">{data.interest.map(row=><Meter key={row.bucket} label={row.bucket} value={row.leads} detail={`${row.won} won`} max={Math.max(1,...data.interest.map(x=>x.leads))}/>)}</div></Panel><Panel title="Deal outcomes" subtitle="Current stage of leads created in the selected period"><div className="space-y-3">{data.outcomes.map(row=><Meter key={row.stage} label={row.stage} value={row.leads} detail="leads" max={Math.max(1,...data.outcomes.map(x=>x.leads))}/>)}</div></Panel></div>
  <Table title="Source performance" headers={["Source","Leads","Contacted","Won","Win rate","Calls","Connected"]} rows={data.sources.map(row=>[row.source,row.leads,row.contacted,row.won,`${row.conversionRate}%`,row.calls,`${row.connectionRate}%`])}/><Table title="Salesperson performance" headers={["Salesperson","Calls","Connected","Rate","Talk time","Won"]} rows={data.people.map(row=>[row.name||"Unassigned",row.calls,row.connected,`${row.connectionRate}%`,duration(row.talkSeconds),row.won])}/>
  <footer className="mt-5 flex flex-wrap justify-between gap-2 rounded-xl border bg-white px-4 py-3 text-xs font-semibold text-slate-500"><span>CallFlow · India Standard Time</span><span>Refreshed {data.refreshedAt?new Date(data.refreshedAt).toLocaleString():"now"}</span></footer></>}
 </div></main>
}
function Kpi({icon:Icon,label,value,tone="indigo"}:{icon:typeof Users;label:string;value:string|number;tone?:string}){return <div className="rounded-2xl border bg-white p-4 shadow-sm"><Icon className={`h-5 w-5 ${tone==="amber"?"text-amber-600":"text-indigo-600"}`}/><p className="mt-3 text-2xl font-black">{value}</p><p className="mt-1 text-xs font-semibold text-slate-500">{label}</p></div>}
function Panel({title,subtitle,children}:{title:string;subtitle:string;children:ReactNode}){return <section className="rounded-2xl border bg-white p-5 shadow-sm"><h2 className="text-lg font-black">{title}</h2><p className="mb-5 text-sm text-slate-500">{subtitle}</p>{children}</section>}
function Meter({label,value,detail,max}:{label:string;value:number;detail:string;max:number}){return <div><div className="flex justify-between text-sm"><b className="capitalize">{label}</b><span>{value} · {detail}</span></div><div className="mt-1 h-2 rounded-full bg-slate-100"><div className="h-full rounded-full bg-indigo-500" style={{width:`${value/max*100}%`}}/></div></div>}
function Table({title,headers,rows}:{title:string;headers:string[];rows:(string|number)[][]}){return <section className="mt-5 overflow-hidden rounded-2xl border bg-white shadow-sm"><h2 className="p-5 text-lg font-black">{title}</h2><div className="overflow-x-auto"><table className="w-full min-w-[700px] text-left text-sm"><thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr>{headers.map(value=><th key={value} className="px-5 py-3">{value}</th>)}</tr></thead><tbody className="divide-y">{rows.map((row,index)=><tr key={index}>{row.map((value,cell)=><td key={cell} className="px-5 py-3 first:font-bold">{value}</td>)}</tr>)}{!rows.length&&<tr><td colSpan={headers.length} className="p-8 text-center text-slate-500">No data in this period.</td></tr>}</tbody></table></div></section>}
