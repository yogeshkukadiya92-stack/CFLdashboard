import assert from "node:assert/strict";
import test from "node:test";
import * as XLSX from "xlsx";
import { readWorkshopRows, workshopMobile } from "../lib/workshop-import.ts";

test("Meta tab-separated CSV keeps Unicode names and phone prefixes", () => {
  const data = Buffer.from("\ufefffull_name\tphone_number\r\nમિત\tp:+919876543210\r\n", "utf16le");
  for (const bytes of [data, Buffer.from(data).swap16()]) {
    assert.deepEqual(readWorkshopRows(XLSX, bytes, "leads.CSV"), [{ full_name: "મિત", phone_number: "p:+919876543210" }]);
  }
});

test("standard CSV preserves quoted values and leading zeros", () => {
  assert.deepEqual(readWorkshopRows(XLSX, Buffer.from('Client Name,Mobile\n"A, B",09876543210'), "a.csv"),
    [{ "Client Name": "A, B", Mobile: "09876543210" }]);
});

test("reject extra digits instead of silently changing the phone number", () => {
  for (const raw of ["p:+919876543210", "09876543210", "98765 43210", "919876543210"]) {
    assert.equal(workshopMobile(raw), "9876543210");
  }
  for (const raw of ["p:+9189876543210", "123", "9876543210 ext 2", "+441234567890"]) assert.equal(workshopMobile(raw), "");
});
