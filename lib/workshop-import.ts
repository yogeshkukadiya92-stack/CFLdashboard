import type * as Spreadsheet from "xlsx";

export function readWorkshopRows(XLSX: typeof Spreadsheet, bytes: Uint8Array, filename: string) {
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le"
    : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : "utf-8";
  const workbook = /\.csv$/i.test(filename)
    ? XLSX.read(new TextDecoder(encoding, { fatal: true }).decode(bytes), { type: "string", raw: true })
    : XLSX.read(bytes, { type: "array" });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  return sheet ? XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: "" }) : [];
}

export function workshopMobile(raw: string) {
  const phone = raw.trim().replace(/^p:/i, "").trim();
  if (!/^\+?[\d\s().-]+$/.test(phone)) return "";
  const digits = phone.replace(/\D/g, "");
  if (phone.startsWith("+") && !/^91\d{10}$/.test(digits)) return "";
  return /^(?:0|91|0091)?\d{10}$/.test(digits) ? digits.slice(-10) : "";
}
