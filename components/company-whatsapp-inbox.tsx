"use client";

import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, Check, CheckCheck, ChevronDown, Clock3, ContactRound, MessageCircle, Phone, RefreshCw, Search, Send, Settings, X } from "lucide-react";
import styles from "./company-whatsapp-inbox.module.css";

type Line = { id: string; label: string; displayPhone: string; active: boolean; phoneId: string | null; wabaId: string | null };
type Thread = { id: string; numberId: string; customer: string; name: string; preview: string; lastAt: string; needsReply: boolean };
type Message = { id: string; direction: "in" | "out"; body: string; at: string; status: string; author: string | null };
type Inbox = { companyName: string; numbers: Line[]; threads: Thread[]; nextCursor: string | null; manager: boolean; canWrite: boolean; configured: boolean };
type Detail = {
  thread: Thread;
  messages: Message[];
  nextCursor: string | null;
  crm: {
    match: "none" | "unique" | "ambiguous";
    optedOut: boolean;
    lead: { id: string; name: string; stage: string; assignedTo: string | null } | null;
    calls: { id: string; startedAt: string; durationSeconds: number; result: string; direction: string }[];
  };
  replyBlocked: string | null;
  replyUntil: string;
};
type Draft = { text: string; requestId?: string; busy?: boolean; error?: string };

const api = "/api/company/whatsapp";
const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });
const time = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" });
const dateLabel = (value: string) => day.format(new Date(value));
const timeLabel = (value: string) => time.format(new Date(value));
const stamp = (value: string) => dateLabel(value) === day.format(new Date()) ? timeLabel(value) : dateLabel(value);
const customerNumber = (value: string) => "+" + value.replace(/^91(\d{5})(\d{5})$/, "91 $1 $2");
const contact = (thread: Thread) => thread.name || customerNumber(thread.customer);
const pretty = (value: string) => value.replace(/_/g, " ").replace(/^./, letter => letter.toUpperCase());

class RequestError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function request<T>(url: string, body?: object, signal?: AbortSignal): Promise<T> {
  // Keep contact names and phone searches out of proxy URL logs.
  const target = new URL(url, window.location.origin);
  const search = target.searchParams.get("q");
  target.searchParams.delete("q");
  const result = await fetch(target.toString(), {
    headers: search ? { "X-Inbox-Search": encodeURIComponent(search) } : {},
    cache: "no-store", signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(30000)]) : AbortSignal.timeout(30000), redirect: "error",
    ...(body && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
  });
  if (result.status === 401) {
    window.location.replace("/company/login");
    throw new RequestError("Please sign in again.", 401);
  }
  const data = await result.json();
  if (!result.ok) {
    throw new RequestError(data.message || "Request failed. Refresh and try again.", result.status);
  }
  return data;
}

// Refresh the newest page without discarding previously loaded history. If more
// than a full page arrived, restart pagination to avoid a silent gap.
function mergePage<T extends Inbox | Detail>(old: T | null, page: T, more: boolean): T {
  if (!old) return page;
  if ("threads" in page && "threads" in old) {
    const newest = more ? old.threads : page.threads;
    const older = more ? page.threads : old.threads;
    const ids = new Set(newest.map(item => item.id));
    if (!more && (!page.nextCursor || !older.some(item => ids.has(item.id)))) return page;
    const tail = older.filter(item => !ids.has(item.id) && (!page.threads.length ||
      (more || item.lastAt < page.threads[page.threads.length - 1].lastAt)));
    return { ...page, threads: [...newest, ...tail], nextCursor: more || !tail.length ? page.nextCursor : old.nextCursor };
  }
  if ("messages" in page && "messages" in old) {
    const newest = more ? old.messages : page.messages;
    const older = more ? page.messages : old.messages;
    const ids = new Set(newest.map(item => item.id));
    if (!more && (!page.nextCursor || !older.some(item => ids.has(item.id)))) return page;
    return { ...page, messages: [...older.filter(item => !ids.has(item.id)), ...newest], nextCursor: more ? page.nextCursor : old.nextCursor };
  }
  return page;
}

function usePages<T extends Inbox | Detail>(url: string | null, refresh: number) {
  const [state, setState] = useState<{ url: string | null; data: T | null; error: string; busy: boolean }>({ url, data: null, error: "", busy: false });
  const controller = useRef<AbortController | null>(null);
  const load = useCallback(async (cursor?: string) => {
    if (!url || controller.current) return;
    const pending = new AbortController();
    controller.current = pending;
    setState(old => old.url === url ? { ...old, busy: true } : { url, data: null, error: "", busy: true });
    try {
      const target = new URL(url, window.location.origin);
      if (cursor) target.searchParams.set("cursor", cursor);
      const page = await request<T>(target.toString(), undefined, pending.signal);
      if (!pending.signal.aborted) setState(old => ({ url, data: mergePage(old.data, page, !!cursor), error: "", busy: false }));
    } catch (error) {
      const denied = error instanceof RequestError && [401, 403, 404].includes(error.status);
      if (!pending.signal.aborted) setState(old => ({ ...old, data: denied ? null : old.data, busy: false,
        error: error instanceof RequestError ? error.message : "Unable to update. Check your connection and refresh." }));
    } finally {
      if (controller.current === pending) controller.current = null;
    }
  }, [url]);

  useEffect(() => {
    const visible = () => { if (!document.hidden) void load(); };
    const initial = setTimeout(load, url?.includes("q=") ? 250 : 0);
    const timer = setInterval(visible, 12000);
    document.addEventListener("visibilitychange", visible);
    return () => {
      clearInterval(timer);
      clearTimeout(initial);
      document.removeEventListener("visibilitychange", visible);
      controller.current?.abort();
      controller.current = null;
    };
  }, [load, refresh]);

  // A reply may remove a thread from an earlier page. Polling only the first
  // page cannot evict that row, so also reconcile it with the thread response.
  const removeAnswered = useCallback((thread: Thread) => setState(old => {
    if (old.url !== url || !old.data || !("threads" in old.data)) return old;
    const threads = old.data.threads.filter(item => item.id !== thread.id || item.lastAt > thread.lastAt);
    if (threads.length === old.data.threads.length) return old;
    return { ...old, data: { ...old.data, threads } };
  }), [url]);
  const data = state.url === url ? state.data : null;
  return { data, busy: state.busy, error: state.url === url ? state.error : "", removeAnswered, more: () => data?.nextCursor && load(data.nextCursor) };
}

function Avatar({ thread }: { thread: Thread }) {
  const letters = thread.name?.trim().split(/\s+/).slice(0, 2).map(word => Array.from(word)[0]).join("");
  return <span className={styles.avatar} aria-hidden="true">{letters?.toUpperCase() || thread.customer.slice(-2)}</span>;
}

function Status({ status }: { status: string }) {
  const text = pretty(status);
  if (["read", "delivered", "sent"].includes(status)) {
    const Icon = status === "sent" ? Check : CheckCheck;
    return <span title={text} aria-label={text} role="img" className={status === "read" ? styles.green : undefined}><Icon size={17} aria-hidden="true" /></span>;
  }
  return <span className={["failed", "unknown"].includes(status) ? styles.error : undefined}>{status === "unknown" ? "Delivery unconfirmed" : text}</span>;
}

function History({ detail, loadOlder, busy, showChat }: { detail: Detail; loadOlder: () => void; busy: boolean; showChat: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const position = useRef({ bottom: true, height: 0, first: "" });
  const { messages } = detail;
  const first = messages[0]?.id;
  useLayoutEffect(() => {
    const node = box.current;
    if (!node || !node.clientHeight) return;
    const saved = position.current;
    if (saved.first && saved.first !== first && messages.some(m => m.id === saved.first)) {
      node.scrollTop += node.scrollHeight - saved.height;
    } else if (saved.bottom) node.scrollTop = node.scrollHeight;
    saved.height = node.scrollHeight;
    saved.first = first;
  }, [first, messages, showChat]);
  return <div ref={box} className={styles.history} role="log" aria-label="Messages" tabIndex={0}
    onScroll={({ currentTarget: node }) => { position.current.bottom = node.scrollHeight - node.scrollTop - node.clientHeight < 48; }}>
    {detail.nextCursor && <button type="button" className={styles.more} disabled={busy} onClick={loadOlder}>Earlier messages</button>}
    {messages.map((message, index) => {
      const date = dateLabel(message.at);
      const outgoing = message.direction === "out";
      return <div key={message.id}>
        {(!index || date !== dateLabel(messages[index - 1].at)) && <div className={styles.date}><span>{date === day.format(new Date()) && "Today, "}{date}</span></div>}
        <div className={outgoing ? styles.outgoing : styles.incoming}>
          <div dir="auto">{message.body}</div>
          <div className={styles.receipt}>
            {outgoing && message.author && <span>{message.author}</span>}
            <time dateTime={message.at}>{timeLabel(message.at)}</time>
            {outgoing && <Status status={message.status} />}
          </div>
        </div>
      </div>;
    })}
  </div>;
}

function LeadDetails({ crm }: { crm: Detail["crm"] }) {
  return <>
    <h2>Lead details</h2>
    {crm.lead ? <dl>
      <dt>Lead name</dt><dd>{crm.lead.name}</dd>
      <dt>Sales stage</dt><dd>{pretty(crm.lead.stage)}</dd>
      <dt>Assigned to</dt><dd>{crm.lead.assignedTo || "Unassigned"}</dd>
    </dl> : <p>{crm.match === "ambiguous" ? "Multiple leads have this number. Call history is hidden to prevent a wrong match." : "No matching lead for this number."}</p>}
    {crm.optedOut && <p className={styles.error}>This number has opted out.</p>}
    <h2 className={styles.calls}>Recent calls</h2>
    {!crm.calls.length && <p>No linked calls to show.</p>}
    {crm.calls.map(call => {
      const answered = call.result === "connected";
      const minutes = Math.floor(call.durationSeconds / 60);
      return <div key={call.id} className={styles.call}>
        <Phone size={19} fill="currentColor" className={answered ? styles.green : styles.error} aria-hidden="true" />
        <div>
          <strong>{dateLabel(call.startedAt)}, {timeLabel(call.startedAt)}</strong>
          <p>{pretty(call.direction)} · {answered ? "Answered" : pretty(call.result)} · {minutes ? minutes + "m " : ""}{call.durationSeconds % 60}s</p>
        </div>
      </div>;
    })}
  </>;
}

function Numbers({ inbox, refresh, close }: { inbox: Inbox; refresh: () => void; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [editing, setEditing] = useState<Line | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [disconnect, setDisconnect] = useState<Line | null>(null);
  const [revision, setRevision] = useState(0);
  useEffect(() => { dialog.current?.showModal(); }, []);

  async function save(body: object) {
    if (pending) return;
    setError("");
    setNotice("");
    setPending(true);
    try {
      await request(api, body);
      setNotice(disconnect ? "Disconnected. Existing chats remain available." : "Number connected. New messages will appear in your inbox.");
      setEditing(null);
      setDisconnect(null);
      setRevision(n => n + 1);
      refresh();
    } catch (err) {
      setError(err instanceof RequestError ? err.message : "Could not confirm this change. Refresh the inbox to check.");
    } finally { setPending(false); }
  }

  return <dialog className={styles.dialog} aria-labelledby="manage-numbers" ref={dialog} onClose={close} onCancel={e => { if (pending) e.preventDefault(); }}>
    <header><h2 id="manage-numbers">Manage numbers</h2>
      <button aria-label="Close" disabled={pending} onClick={() => dialog.current?.close()}><X size={20} /></button>
    </header>
    {inbox.numbers.map(line => <div key={line.id} className={styles.line}>
      <div><strong>{line.label}</strong><p>{line.displayPhone} · {line.active ? "Connected" : "Disconnected"}</p></div>
      {inbox.canWrite && !disconnect && <>
        {inbox.configured && <button disabled={pending} onClick={() => { setEditing(line); setError(""); setNotice(""); }}>{line.active ? "Update" : "Reconnect"}</button>}
        {line.active && <button disabled={pending} className={styles.error} onClick={() => { setDisconnect(line); setError(""); setNotice(""); }}>Disconnect</button>}
      </>}
    </div>)}
    {notice && <p role="status" className={styles.green}>{notice}</p>}
    {disconnect ? <div>
      <h3>Disconnect {disconnect.displayPhone}?</h3>
      <p>CallFlow will clear the stored token and stop sending and receiving messages here. Chat history stays available.</p>
      <footer>
        <button disabled={pending} onClick={() => { setDisconnect(null); setError(""); }}>Cancel</button>
        <button disabled={pending} className={styles.danger} onClick={() => save({ disconnectId: disconnect.id })}>Confirm disconnect</button>
      </footer>
    </div> : !inbox.canWrite ? <p>Number settings are read-only for this account.</p>
      : !inbox.configured ? <div>
        <p>Waiting for Meta app configuration. No number is connected yet.</p>
        <p>Once your administrator has configured the app, open <a href="https://developers.facebook.com/apps/" target="_blank" rel="noreferrer">Meta for Developers</a> and select WhatsApp → API Setup. You’ll need the WhatsApp Business Account ID, Phone Number ID and access token.</p>
        <p>Use only Meta’s free test number for the test company. Never paste an app secret or OTP here.</p>
      </div>
      : <form key={(editing?.id || "new") + revision} onSubmit={event => {
        event.preventDefault();
        const form = event.currentTarget;
        const body = Object.fromEntries(new FormData(form));
        (form.elements.namedItem("token") as HTMLInputElement).value = "";
        void save(body);
      }}>
        <h3>{editing ? "Update " + editing.displayPhone : "Connect a WhatsApp Business number"}</h3>
        <p>Only new messages arrive here. Text replies are available for 24 hours after the customer's last message.</p>
        <fieldset disabled={pending}>
          <label>Line label<input name="label" required maxLength={60} defaultValue={editing?.label} placeholder="Ahmedabad sales" autoComplete="off" /></label>
          <label>WhatsApp Business Account ID<input name="wabaId" required pattern="[1-9][0-9]{4,23}" inputMode="numeric" maxLength={24} defaultValue={editing?.wabaId ?? ""} readOnly={!!editing} /></label>
          <label>Phone Number ID<input name="phoneId" required pattern="[1-9][0-9]{4,23}" inputMode="numeric" maxLength={24} defaultValue={editing?.phoneId ?? ""} readOnly={!!editing} /></label>
          <label>System user access token<input name="token" type="password" required autoComplete="new-password" minLength={16} maxLength={4096} aria-describedby="token-help" /></label>
          <p id="token-help">Use the platform’s Meta app with WhatsApp Business Management and Messaging permissions. Tokens are encrypted and never shown again.</p>
        </fieldset>
        <footer>
          {editing && <button type="button" disabled={pending} onClick={() => { setEditing(null); setError(""); }}>Cancel update</button>}
          <button type="submit" disabled={pending} className={styles.primary}>{pending ? "Connecting…" : editing ? "Save connection" : "Connect number"}</button>
        </footer>
      </form>}
    {error && <p className={styles.error} role="alert">{error}</p>}
  </dialog>;
}

export function CompanyWhatsAppInbox() {
  const [search, setSearch] = useState<string | null>(null);
  const [number, setNumber] = useState("");
  const [needsReply, setNeedsReply] = useState(false);
  const [numbers, setNumbers] = useState<Line[]>([]);
  const [selected, setSelected] = useState("");
  const [showChat, setShowChat] = useState(false);
  const [logoutError, setLogoutError] = useState(false);
  async function signOut() {
    try {
      const response = await fetch("/api/company/auth/logout", { method: "POST" });
      if (response.ok) return window.location.replace("/company/login");
    } catch { /* Show a retry button if the session could not be revoked. */ }
    setLogoutError(true);
  }
  const [managing, setManaging] = useState(false);
  const [version, setVersion] = useState(0);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const sending = useRef(new Set<string>());
  const leadDialog = useRef<HTMLDialogElement>(null);
  const refresh = () => setVersion(n => n + 1);
  useEffect(() => {
    const readFilters = () => {
      const hash = new URLSearchParams(window.location.hash.slice(1));
      const phone = hash.get("phone");
      const line = hash.get("number") || "";
      setNumber(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(line) ? line : "");
      setNeedsReply(false);
      setSearch(phone?.replace(/\D/g, "").slice(0, 15) || "");
      setSelected("");
      setShowChat(false);
    };
    readFilters();
    window.addEventListener("hashchange", readFilters);
    return () => window.removeEventListener("hashchange", readFilters);
  }, []);
  const params = new URLSearchParams();
  if (number) params.set("numberId", number);
  if (search?.trim()) params.set("q", search.trim());
  if (needsReply) params.set("needsReply", "1");
  const list = usePages<Inbox>(search === null ? null : api + "?" + params, version);
  const inbox = list.data;
  useEffect(() => {
    if (inbox) setNumbers(inbox.numbers);
    else if (list.error) setNumbers([]);
  }, [inbox, list.error]);
  const active = selected || inbox?.threads[0]?.id || "";
  useEffect(() => { if (!selected && active) setSelected(active); }, [active, selected]);
  const threadUrl = active ? api + "/threads/" + active : null;
  const chat = usePages<Detail>(threadUrl, version);
  const detail = chat.data?.thread.id === active ? chat.data : null;
  const thread = detail?.thread;
  const lines = new Map(numbers.map(line => [line.id, line]));
  const line = thread && lines.get(thread.numberId);
  const draft = drafts[active] || { text: "" };
  // Only advance the queue after the server confirms the reply. A message
  // another manager answered must never move a draft to the next customer.
  const answered = needsReply && thread && !thread.needsReply && !draft.busy && !draft.text && !draft.error;
  const visibleThreads = answered ? inbox?.threads.filter(item => item.id !== active) : inbox?.threads;
  const nextId = visibleThreads?.[0]?.id || "";
  useEffect(() => {
    if (!answered || !thread || !inbox || list.busy) return;
    if (inbox.threads.some(item => item.id === active)) return list.removeAnswered(thread);
    setSelected(nextId);
    setShowChat(false);
  }, [answered, thread, inbox, list.busy, list.removeAnswered, active, nextId]);
  const blocked = detail?.replyBlocked ||
    (!inbox?.canWrite ? "Read-only access" : !line?.active ? "Number disconnected" : !inbox.configured ? "Meta setup required" :
      !detail || new Date(detail.replyUntil).getTime() <= Date.now() ? "Reply window closed. Wait for a new customer message." : "");
  const updateDraft = (value: Draft) => setDrafts(current => ({ ...current, [active]: value }));
  function resetSelection() { setSelected(""); setShowChat(false); }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = draft.text.trim();
    if (blocked || !threadUrl || !detail || !text || sending.current.has(active) || draft.busy) return;
    if (!window.crypto?.randomUUID) {
      updateDraft({ text, error: "Open the dashboard using HTTPS to send replies." });
      return;
    }
    const requestId = draft.requestId || crypto.randomUUID();
    sending.current.add(active);
    updateDraft({ text, busy: true, requestId });
    try {
      const result = await request<{ status: string }>(threadUrl, { text, requestId });
      if (result.status === "failed") updateDraft({ text, error: "Reply failed. Check the number settings before trying again." });
      else if (result.status === "unknown") updateDraft({ text: "", error: "Delivery unconfirmed. Check message status before resending." });
      else updateDraft({ text: "" });
    } catch (err) {
      updateDraft({ text, requestId, error: err instanceof RequestError ? err.message : "Could not confirm delivery. Retry this unchanged reply to check the same send." });
    } finally {
      sending.current.delete(active);
      refresh();
    }
  }

  return <main className={styles.inbox} data-chat={showChat}>
    <header className={styles.top}>
      <h1><MessageCircle aria-hidden="true" />WhatsApp inbox</h1>
      <nav>
        <span className={styles.company} title={inbox?.companyName}>{inbox?.companyName}</span>
        <Link href="/company/analytics">Analytics</Link>
        <button onClick={signOut}>{logoutError ? "Retry sign out" : "Sign out"}</button>
      </nav>
      <button className={styles.refresh} onClick={refresh} title="Refresh inbox" aria-label="Refresh inbox" disabled={list.busy || chat.busy}><RefreshCw size={18} /></button>
      {inbox?.manager && <button className={styles.manage} onClick={() => setManaging(true)} aria-label="Manage numbers"><Settings size={20} /><span>Manage numbers</span></button>}
    </header>
    <section className={styles.sidebar} aria-label="Conversations">
      <div className={styles.filters}>
        <label><select aria-label="Business number" value={number} onChange={event => { setNumber(event.target.value); resetSelection(); }}>
          <option value="">All numbers</option>
          {numbers.map(item => <option key={item.id} value={item.id}>{item.label} · {item.displayPhone}{!item.active && " · Disconnected"}</option>)}
        </select><ChevronDown size={18} /></label>
        <label><Search size={18} /><input aria-label="Search name or number" type="search" placeholder="Search name or number" value={search || ""} maxLength={80} onChange={event => { setSearch(event.target.value); resetSelection(); }} /></label>
        <div className={styles.tabs}>
          {[false, true].map(value => <button key={String(value)} aria-pressed={needsReply === value} onClick={() => { setNeedsReply(value); resetSelection(); }}>{value ? "Needs reply" : "All"}</button>)}
        </div>
      </div>
      {list.error && <p className={styles.problem} role="alert">{list.error}</p>}
      <div className={styles.threadList}>
        {!list.error && !inbox && <p className={styles.blank}>Loading conversations…</p>}
        {inbox && !visibleThreads?.length && <p className={styles.blank}>{!inbox.numbers.length ? "No numbers connected" : needsReply ? "No conversations need a reply" : params.size ? "No matching conversations" : "Waiting for new messages"}</p>}
        {visibleThreads?.map(item => <button key={item.id} className={styles.row} aria-current={active === item.id} onClick={() => { setSelected(item.id); setShowChat(true); }}>
          <Avatar thread={item} />
          <div>
            <div className={styles.rowTitle}><strong dir="auto">{contact(item)}</strong><time dateTime={item.lastAt}>{stamp(item.lastAt)}</time></div>
            <div className={styles.preview} dir="auto">{item.preview}</div>
            <div className={styles.lineName} title={lines.get(item.numberId)?.displayPhone}>{lines.get(item.numberId)?.label}
              {item.needsReply && <span title="Needs reply" role="img" aria-label="Needs reply" />}</div>
          </div>
        </button>)}
        {inbox?.nextCursor && <button className={styles.more} onClick={list.more} disabled={list.busy}>More conversations</button>}
      </div>
    </section>
    {detail && thread ? <>
      <section className={styles.chat} aria-label="Conversation">
        <header className={styles.recipient}>
          <button className={styles.back} aria-label="Back to conversations" onClick={() => setShowChat(false)}><ArrowLeft /></button>
          <Avatar thread={thread} />
          <div><h2 dir="auto">{contact(thread)}</h2><p>{customerNumber(thread.customer)}</p></div>
          <p className={styles.via} title={line?.displayPhone}>Via {line?.label}<span>{line?.displayPhone}</span></p>
          <button className={styles.contactButton} aria-label="Lead details and recent calls" onClick={() => leadDialog.current?.showModal()}><ContactRound /></button>
        </header>
        {chat.error && <p className={styles.problem} role="alert">{chat.error}</p>}
        <History key={active} detail={detail} loadOlder={chat.more} busy={chat.busy} showChat={showChat} />
        <form className={styles.composer} key={"draft-" + active} onSubmit={send}>
          <p className={blocked ? undefined : styles.green} title={detail.replyUntil ? "Window closes " + new Date(detail.replyUntil).toLocaleString() : undefined}>
            <Clock3 size={17} aria-hidden="true" />{blocked || "Reply window open"}
          </p>
          {draft.error && <p className={styles.error} role="alert">{draft.error}</p>}
          {!blocked && <div>
            <textarea rows={1} aria-label="Write a reply" placeholder="Write a reply…" maxLength={4096}
              value={draft.text} disabled={draft.busy}
              onKeyDown={event => {
                if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  event.currentTarget.form?.requestSubmit();
                }
              }}
              onChange={event => updateDraft({ text: event.target.value })} />
            <button className={styles.primary} disabled={draft.busy || !draft.text.trim()} type="submit"><Send size={20} />{draft.busy ? "Sending…" : "Send"}</button>
          </div>}
        </form>
      </section>
      <aside className={styles.details}><LeadDetails crm={detail.crm} /></aside>
      <dialog ref={leadDialog} className={styles.dialog} aria-label="Lead details and recent calls">
        <button className={styles.close} aria-label="Close" onClick={() => leadDialog.current?.close()}><X /></button>
        <LeadDetails crm={detail.crm} />
      </dialog>
    </> : <section className={styles.empty}>
      <button className={styles.back} onClick={() => setShowChat(false)}><ArrowLeft size={18} /> Conversations</button>
      {chat.error ? <p role="alert">{chat.error}</p> : inbox && !inbox.numbers.length ? <>
        <MessageCircle aria-hidden="true" size={38} />
        <h2>Bring your WhatsApp chats here</h2>
        <p>{!inbox.configured ? "Ask your platform administrator to finish Meta Cloud API setup." :
          inbox.canWrite ? "Connect a WhatsApp Business number to receive new chats and reply alongside your call history." : "Ask a company manager to connect a WhatsApp Business number."}</p>
        {inbox.manager && inbox.configured && inbox.canWrite && <button className={styles.primary} onClick={() => setManaging(true)}>Connect number</button>}
      </> : <p>{active ? "Loading chat…" : "Select a conversation to view messages and recent calls."}</p>}
    </section>}
    {inbox?.manager && managing && <Numbers inbox={inbox} refresh={refresh} close={() => setManaging(false)} />}
  </main>;
}
