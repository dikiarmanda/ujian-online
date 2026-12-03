import assert from "node:assert/strict";
import test from "node:test";
import { formatJakarta, formatJakartaDateTimeLocal } from "./format";

test("tampilan WIB tidak melempar pada tengah malam atau nilai kosong", () => {
  assert.equal(formatJakarta("2026-11-20T17:00:00.000Z"), "21 Nov 2026, 00.00");
  assert.equal(formatJakarta("2026-11-26T02:20:00.000Z"), "26 Nov 2026, 09.20");
  assert.equal(formatJakarta(""), "—");
  assert.equal(formatJakarta("bukan-tanggal"), "—");
});

test("input datetime-local tengah malam WIB tidak melempar", () => {
  assert.equal(formatJakartaDateTimeLocal("2026-11-20T17:00:00.000Z"), "2026-11-21T00:00");
  assert.equal(formatJakartaDateTimeLocal(new Date("2026-11-26T02:20:00.000Z")), "2026-11-26T09:20");
  assert.equal(formatJakartaDateTimeLocal("2026-11-21 00:00:00.000"), "2026-11-21T07:00");
});
