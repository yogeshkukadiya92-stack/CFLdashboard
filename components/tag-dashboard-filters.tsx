"use client";

import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import styles from "./tag-dashboard.module.css";

export type DashboardFilters = { owner: string; workshop: string[]; from: string; to: string };
type Props = {
  value: DashboardFilters;
  owners: string[];
  workshops: { id: string; name: string }[];
  open: boolean;
  onClose: () => void;
  onChange: (value: DashboardFilters) => void;
  onClear: () => void;
};
const empty: DashboardFilters = { owner: "", workshop: [], from: "", to: "" };

function Fields({ value, owners, workshops, onChange }: Pick<Props, "value" | "owners" | "workshops" | "onChange">) {
  const update = (key: keyof DashboardFilters, next: string) => onChange({ ...value, [key]: next });
  return <>
    <label>Salesperson<select value={value.owner} onChange={(e) => update("owner", e.target.value)}><option value="">All salespeople</option>{owners.map((owner) => <option key={owner}>{owner}</option>)}</select></label>
    <div className={styles.workshopFilter}>
      <span>Workshop</span>
      <details className={styles.workshopPicker}>
        <summary aria-label="Select workshops">{value.workshop.length ? `${value.workshop.length} workshop${value.workshop.length === 1 ? "" : "s"} selected` : "All workshops"}</summary>
        <div className={styles.workshopOptions} role="group" aria-label="Workshops">
          <button type="button" className={styles.textButton} onClick={() => onChange({ ...value, workshop: [] })}>All workshops / Clear selection</button>
          {workshops.map((workshop) => <label key={workshop.id}><input type="checkbox" checked={value.workshop.includes(workshop.id)} onChange={(e) => onChange({ ...value, workshop: e.target.checked ? [...value.workshop, workshop.id] : value.workshop.filter((id) => id !== workshop.id) })} /><span>{workshop.name}</span></label>)}
          {!workshops.length && <p>No workshops available.</p>}
        </div>
      </details>
    </div>
    <label>From<input type="date" value={value.from} max={value.to || undefined} onChange={(e) => update("from", e.target.value)} /></label>
    <label>To<input type="date" value={value.to} min={value.from || undefined} onChange={(e) => update("to", e.target.value)} /></label>
  </>;
}

export function TagDashboardFilters(props: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const latestValue = useRef(props.value);
  latestValue.current = props.value;
  const [draft, setDraft] = useState(props.value);
  useEffect(() => {
    if (props.open) {
      setDraft(latestValue.current);
      if (!dialog.current?.open) dialog.current?.showModal();
    } else dialog.current?.close();
  }, [props.open]);
  return <>
    <div className={`${styles.filters} ${styles.desktopFilters}`}>
      <Fields {...props} />
      <button className={styles.textButton} onClick={props.onClear}>Clear</button>
      {(props.value.from || props.value.to) && <p className={styles.filterNote}>Lead metrics use form / lead creation date. Call and note counts use activity date. All times IST.</p>}
    </div>
    <dialog ref={dialog} className={styles.filterSheet} aria-labelledby="tag-filter-title" onCancel={props.onClose} onClose={props.onClose} onClick={(e) => { if (e.target === e.currentTarget) props.onClose(); }}>
      <form className={styles.filterSheetContent} onSubmit={(e) => { e.preventDefault(); props.onChange(draft); props.onClose(); }}>
        <div className={styles.sheetHandle} aria-hidden="true" />
        <header className={styles.sheetHeading}><h2 id="tag-filter-title">Filter records</h2><button type="button" autoFocus className={styles.iconButton} aria-label="Close filters" onClick={props.onClose}><X size={22} /></button></header>
        <p className={styles.sheetHint}>Call and note dates use activity time (IST). Lead dates use form submission.</p>
        <div className={`${styles.filters} ${styles.sheetFields}`}><Fields value={draft} owners={props.owners} workshops={props.workshops} onChange={setDraft} /></div>
        <div className={styles.sheetActions}><button type="submit" className={styles.primaryAction}>Show results</button><button type="button" className={styles.secondaryAction} onClick={() => setDraft(empty)}>Clear filters</button></div>
      </form>
    </dialog>
  </>;
}
