import assert from "node:assert/strict";
import test from "node:test";
import * as XLSX from "xlsx";
import { sheetOwnerResolver } from "../lib/sheet-owner.ts";
import { readWorkshopRows } from "../lib/workshop-import.ts";
import { salesPersonCodeFromId } from "../lib/sales-person-code.ts";

const people = [
  { id: "person-123", name: "Diksha Tripathi", mobile: "+91 98765 43210" },
  { id: "person-456", name: "Prakash Gharge", salesPersonCode: "SP-ABC12345" },
  { id: "person-789", name: "Nitish Chaurasiya", mobile: "9988776655" },
  { id: "disabled", name: "Inactive", isActive: false }
];

test("Excel mixes names, IDs, numeric mobiles and automatic rows", () => {
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
    ["Name", "Mobile", "Sales Person"],
    ...[" diksha  TRIPATHI ", "sp-abc12345", 9988776655, "", "Prakash", "person-789", "+91-9876543210"].map((ref,i) => ["Example", 9000000000+i, ref])
  ]), "Leads");
  const rows = readWorkshopRows(XLSX, XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }), "leads.xlsx");
  const resolve = sheetOwnerResolver(people);
  assert.deepEqual(rows.map((row,i) => resolve(row,String(row.Mobile),i+1)?.name?.split(" ")[0]),
    ["Diksha","Prakash","Nitish",undefined,"Prakash","Nitish","Diksha"]);
});

test("client details never become salesperson instructions", () => {
  const resolve = sheetOwnerResolver(people);
  assert.equal(resolve({ Name: "Diksha", Mobile: "9876543210", Sales: " " }, "1", 1), undefined);
  assert.equal(resolve({ "Salesperson ID": salesPersonCodeFromId(people[0].id), "Assigned To": "Diksha" }, "1", 1), people[0]);
  assert.equal(resolve({ sales_person_mobile: 9988776655 }, "2", 2), people[2]);
  assert.throws(() => resolve({ Sales: "Prakash" }, "2", 3), /Row 4/);
});

test("ambiguous, inactive, unknown and conflicting salespeople never fall through to automatic", () => {
  const resolve = sheetOwnerResolver([...people, { id: "other", name: "Diksha Shah" }]);
  for (const value of ["Inactive","Diksha","typo"]) assert.throws(() => resolve({ Sales: value }, "1", 2), /Row 3/);
  assert.throws(() => resolve({ "Sales Person Name": "Nitish", "Sales Person ID": "person-123" }, "1", 2), /conflicting/);
  assert.equal(resolve({ Sales: "Diksha", "Sales Person Mobile": "9876543210" }, "1", 2), people[0]);
});
