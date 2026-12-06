// Payments on the order callbacks: report-only validation + persistence.
//
// Pins the two guarantees that keep this change from altering live behavior:
//   * reportInvalidPayments only warns — it never throws, so a seller whose
//     payments break the strict rules still gets the same ACK as before;
//   * the JSON store keeps payments from on_init / on_confirm / on_status /
//     on_cancel, and a callback that omits them leaves the stored value alone.
//
// node:fs/promises is mocked so the store runs on its in-memory Map only, as in
// src/lib/logistics/store.idempotency.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("node:fs/promises", () => ({
  default: {
    readFile: vi.fn(async () => {
      throw new Error("ENOENT");
    }),
    writeFile: vi.fn(async () => {}),
    mkdir: vi.fn(async () => {}),
  },
}));

import { reportInvalidPayments } from "./payment";
import {
  getOrder,
  saveCancelUpdate,
  saveConfirmOrder,
  saveInitOrder,
  saveStatusUpdate,
} from "./store-json";

const IDS = { transactionId: "txn-1", messageId: "msg-1", bppId: "bpp.example" };
const COD = [{ type: "ON-FULFILLMENT", collected_by: "BPP", status: "NOT-PAID" }];
const PREPAID = [
  {
    type: "ON-ORDER",
    collected_by: "BAP",
    status: "PAID",
    params: { amount: "640.00", currency: "INR" },
  },
];

describe("reportInvalidPayments", () => {
  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => warn.mockRestore());

  it("stays silent for valid or absent payments", () => {
    expect(reportInvalidPayments("on_confirm", COD, IDS)).toEqual({ ok: true });
    expect(reportInvalidPayments("on_confirm", PREPAID, IDS)).toEqual({ ok: true });
    expect(reportInvalidPayments("on_confirm", undefined, IDS)).toEqual({ ok: true });
    expect(warn).not.toHaveBeenCalled();
  });

  it("warns with the reason and ids, and does not throw, for invalid payments", () => {
    const bad = [{ type: "WHENEVER", collected_by: "BPP" }];
    expect(() => reportInvalidPayments("on_status", bad, IDS)).not.toThrow();
    expect(reportInvalidPayments("on_status", bad, IDS).ok).toBe(false);
    expect(warn).toHaveBeenCalledWith("ondc.payments.invalid", {
      action: "on_status",
      reason: "invalid payment type",
      ...IDS,
    });
  });

  it("does not throw on shapes a seller might send by mistake", () => {
    for (const v of ["PAID", 42, [null], [{ type: "ON-ORDER", collected_by: "BAP", params: "x" }]]) {
      expect(() => reportInvalidPayments("on_init", v, IDS)).not.toThrow();
    }
  });
});

describe("JSON store keeps payments across callbacks", () => {
  const base = { transactionId: "txn-1", bppId: "bpp.example", bppUri: "https://bpp.example" };

  beforeEach(() => {
    delete (globalThis as Record<string, unknown>).__ondcStore__;
  });

  it("stores on_init payments and keeps them when on_confirm omits them", async () => {
    await saveInitOrder({ ...base, messageId: "m1", order: {}, quote: {}, payments: COD, fulfillments: [] });
    expect((await getOrder("txn-1", "bpp.example"))?.payments).toEqual(COD);

    await saveConfirmOrder({ ...base, messageId: "m2", orderId: "O-1", state: "Created", order: {}, fulfillments: [] });
    expect((await getOrder("txn-1", "bpp.example"))?.payments).toEqual(COD);
  });

  it("replaces payments when on_status or on_cancel restates them", async () => {
    await saveInitOrder({ ...base, messageId: "m1", order: {}, quote: {}, payments: COD, fulfillments: [] });
    await saveConfirmOrder({ ...base, messageId: "m2", orderId: "O-1", state: "Created", order: {}, fulfillments: [] });

    await saveStatusUpdate({ ...base, messageId: "m3", orderId: "O-1", state: "Accepted", order: {}, payments: PREPAID, fulfillments: [] });
    expect((await getOrder("txn-1", "bpp.example"))?.payments).toEqual(PREPAID);

    await saveCancelUpdate({ ...base, messageId: "m4", orderId: "O-1", state: "Cancelled", order: {}, cancellation: {}, payments: COD, fulfillments: [] });
    expect((await getOrder("txn-1", "bpp.example"))?.payments).toEqual(COD);
  });

  it("leaves payments unset for orders that never carried any (prior behavior)", async () => {
    await saveInitOrder({ ...base, messageId: "m1", order: {}, quote: {}, fulfillments: [] });
    await saveConfirmOrder({ ...base, messageId: "m2", orderId: "O-1", state: "Created", order: {}, fulfillments: [] });
    expect((await getOrder("txn-1", "bpp.example"))?.payments).toBeUndefined();
  });
});
