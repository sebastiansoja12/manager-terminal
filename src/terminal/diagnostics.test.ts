import assert from "node:assert/strict";
import {test} from "node:test";
import {diagnosticReport, diagnosticServerUrl, diagnosticStorageCheck} from "./diagnostics.ts";

test("diagnostic server addresses exclude embedded credentials, query parameters and fragments", () => {
    assert.equal(diagnosticServerUrl("https://user:SECRET@example.test:8443/v1/api?token=SECRET#SECRET"), "https://example.test:8443/v1/api");
    assert.equal(diagnosticServerUrl("http://localhost:8080/v1/api"), "http://localhost:8080/v1/api");
    for (const invalid of ["javascript:SECRET", "not a URL", ""]) { assert.equal(diagnosticServerUrl(invalid), "Nieprawidłowy adres serwera"); }
});
test("storage diagnostics require acknowledged writes and remove their marker after verification", async () => {
    let stored: unknown = null;
    const writes: unknown[] = [];
    await diagnosticStorageCheck({
        write: async (key, value, strict) => { assert.equal(key, "probe"); assert.equal(strict, true); writes.push(value); stored = value; },
        read: async (key) => { assert.equal(key, "probe"); return stored; },
    }, "probe");
    assert.deepEqual(writes, ["manager-terminal-storage-check", null]);
    assert.equal(stored, null);
});
test("storage diagnostics report mismatched reads and still clean up", async () => {
    let cleaned = false;
    await assert.rejects(diagnosticStorageCheck({write: async (_key, value) => { if (value === null) { cleaned = true; } }, read: async () => "wrong"}, "probe"), /odczytano/);
    assert.equal(cleaned, true);
    await assert.rejects(diagnosticStorageCheck({write: async () => { throw new Error("Storage full"); }, read: async () => assert.fail("Do not claim a read after a failed write")}, "probe"), /Storage full/);
});
test("support reports use explicit fields and do not serialize credentials, parcel codes or signatures", () => {
    const context = {
        appVersion: "1.0", platform: "android", system: "Android", model: "Scanner", serverUrl: "https://user:SECRET_PASSWORD@example.test/v1?secret=SECRET_QUERY",
        deviceId: "DEVICE-1", departmentCode: "KRK", sessionExpiresAt: null, updateRequired: false,
        pendingCount: 2, queuedCount: 3, blockedBatches: 1, gpsBuffered: 4, outboxPaused: true,
        checks: [{name: "API", state: "error" as const, detail: "HTTP 403", durationMs: 100, checkedAt: "2026-11-24T12:00:00Z"}],
        pairKey: "SECRET_PAIR_KEY", options: {signature: "SECRET_SIGNATURE", returnToken: "SECRET_TOKEN"}, codes: ["SECRET_PARCEL"],
    };
    const report = diagnosticReport(context);
    assert.match(report, /Urządzenie: DEVICE-1/);
    assert.match(report, /Kody w kolejce: 3/);
    assert.match(report, /Automatyczne ponawianie kolejki: wstrzymane/);
    assert.match(report, /API: BŁĄD — HTTP 403/);
    assert.doesNotMatch(report, /SECRET/);
});
