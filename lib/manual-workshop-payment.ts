import type { RegistrationEntry } from "./types";

type Payment = Pick<RegistrationEntry, "amountPaid" | "amountDue" | "paymentMode" | "status">;

export function amountInPaise(value: unknown): number | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const text = String(value).trim();
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
  const paise = Math.round(Number(text) * 100);
  return Number.isSafeInteger(paise) ? paise : null;
}

export function paymentBalance(entry: Pick<Payment, "amountPaid" | "amountDue" | "status">, workshopFee?: unknown) {
  const received = amountInPaise(entry.amountPaid) ?? 0;
  const storedPending = amountInPaise(entry.amountDue) ?? 0;
  const pending = received === 0 && storedPending === 0 && entry.status === "Due"
    ? amountInPaise(workshopFee) ?? 0
    : storedPending;
  return { received, pending, total: received + pending };
}

export function applyManualPayment(entry: Payment, paise: number, workshopFee?: unknown): Payment | null {
  const { received, pending } = paymentBalance(entry, workshopFee);
  if (!Number.isSafeInteger(paise) || paise <= 0 || paise > pending) return null;
  return {
    amountPaid: (received + paise) / 100,
    amountDue: (pending - paise) / 100,
    status: paise === pending ? "Paid" : "Due",
    paymentMode: received > 0 || paise < pending ? "Part" : entry.paymentMode
  };
}
