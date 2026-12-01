import assert from "node:assert/strict";
import {test} from "node:test";
import {batchCodesToCheck, batchDepartmentCounts, batchLookupInterruption, batchLookupReport, batchLookupSummary, filterBatchParcels, lookupBatchParcels, pendingBatchParcel, planBatchCodePaste, readBatchCodes, readBatchLookupDraft} from "./batchLookup.ts";
import type {BatchParcel} from "./batchLookup.ts";
import type {ShipmentLookupDetails} from "./shipmentLookup.ts";
const details = (code: string): ShipmentLookupDetails => ({shipment: {trackingNumber: {value: code}, shipmentStatus: "ACCEPTED",
    recipient: {firstName: "PRIVATE_RECIPIENT", street: "PRIVATE_ADDRESS"}}, routeLog: null}) as ShipmentLookupDetails;

test("restores only code lists, normalizes codes and removes duplicates", () => {
    assert.deepEqual(readBatchCodes([" pkg-1 ", "PKG-1", "P KG-2", ""]), ["PKG-1", "PKG-2"]);
    for (const invalid of [null, {}, [23], ["PKG", null]]) { assert.deepEqual(readBatchCodes(invalid), []); }
});
test("checks all unique codes in batches of at most three without retaining recipient data", async () => {
    let active = 0;
    let maximum = 0;
    const requested: string[] = [];
    const rows = await lookupBatchParcels({shipmentByTrackingNumber: async (code) => {
        requested.push(code); maximum = Math.max(maximum, ++active); await Promise.resolve(); active--; return details(code);
    }}, ["PKG-1", "PKG-1", "PKG-2", "PKG-3", "PKG-4", "PKG-5"]);
    assert.deepEqual(requested, ["PKG-1", "PKG-2", "PKG-3", "PKG-4", "PKG-5"]);
    assert.equal(maximum, 3);
    assert.equal(rows.every((row) => row.state === "FOUND" && Boolean(row.checkedAt)), true);
    assert.doesNotMatch(JSON.stringify(rows), /PRIVATE_/);
});
test("finds the latest valid event by instant and uses its registered department", async () => {
    const source = details("PKG");
    source.routeLog = {routeLogRecordDetails: {routeLogRecordDetailSet: [
        {id: "1", timestamp: "2026-11-24T13:00:00+02:00", processType: "SCAN", departmentCode: {value: "OLDER"}},
        {id: "2", timestamp: "2026-11-24T12:30:00Z", processType: "SCAN", departmentCode: {value: "NEWEST"}},
        {id: "3", timestamp: "invalid", processType: "SCAN", departmentCode: {value: "BAD"}},
    ]}};
    const rows = await lookupBatchParcels({shipmentByTrackingNumber: async () => source}, ["PKG"]);
    assert.equal(rows[0].departmentCode, "NEWEST");
    assert.equal(rows[0].lastEventAt, "2026-11-24T12:30:00Z");
    assert.equal(source.routeLog.routeLogRecordDetails!.routeLogRecordDetailSet![0].id, "1");
});
test("only a 404 means not found; other lookup failures remain errors", async () => {
    const rows = await lookupBatchParcels({shipmentByTrackingNumber: async (code) => {
        if (code === "MISSING") { throw Object.assign(new Error("Missing"), {status: 404}); }
        if (code === "BAD") { throw Object.assign(new Error("Server failure"), {status: 500}); }
        return details(code);
    }}, ["MISSING", "BAD", "GOOD"]);
    assert.deepEqual(rows.map((row) => row.state), ["NOT_FOUND", "ERROR", "FOUND"]);
    assert.equal(batchLookupInterruption(rows), null);
    const summary = batchLookupSummary([...rows, pendingBatchParcel("WAITING")]);
    assert.equal(summary.found, 1); assert.equal(summary.notFound, 1); assert.equal(summary.errors, 1); assert.equal(summary.checking, 1);
    assert.equal(summary.statuses.ACCEPTED, 1);
});
test("stops after permission or network errors without inventing checks for remaining codes", async () => {
    for (const status of [0, 401, 403, 503]) {
        let calls = 0;
        const rows = await lookupBatchParcels({shipmentByTrackingNumber: async () => { calls++; throw Object.assign(new Error("Unavailable"), {status}); }}, ["1", "2", "3", "4", "5"]);
        assert.equal(calls, 3);
        assert.equal(rows.length, 5);
        assert.equal(rows[3].state, "ERROR");
        assert.equal(rows[3].checkedAt, null);
        assert.equal(rows[3].errorStatus, null);
        assert.ok(batchLookupInterruption(rows));
    }
});
test("batch reports distinguish unchecked codes from missing parcels and avoid recipient fields", async () => {
    const rows = await lookupBatchParcels({shipmentByTrackingNumber: async (code) => details(code)}, ["PKG"]);
    const report = batchLookupReport([...rows, pendingBatchParcel("NOT-CHECKED")]);
    assert.match(report, /PKG: ACCEPTED/);
    assert.match(report, /NOT-CHECKED: Nie sprawdzono/);
    assert.doesNotMatch(report, /PRIVATE_RECIPIENT|PRIVATE_ADDRESS/);
});

test("pasted code lists preserve order and report duplicates within the paste and current work", () => {
    assert.deepEqual(planBatchCodePaste(["PKG-1"], " pkg-1 \r\nPKG-2\n\n pkg-2\nPKG-3 "), {addedCodes: ["PKG-2", "PKG-3"], duplicates: 2});
    assert.deepEqual(planBatchCodePaste([], " \n "), {addedCodes: [], duplicates: 0});
});
test("rejects oversized pasted lists without silently truncating them", () => {
    const codes = Array.from({length: 501}, (_, index) => `PKG-${index}`);
    assert.throws(() => planBatchCodePaste([], codes.join("\n")), /500/);
    assert.equal(planBatchCodePaste([], codes.slice(0, 500).join("\n")).addedCodes.length, 500);
});

test("restores paused collection and keeps earlier code-list snapshots compatible", () => {
    assert.deepEqual(readBatchLookupDraft({codes: [" pkg-1 ", "PKG-1"], paused: true}), {codes: ["PKG-1"], paused: true});
    assert.deepEqual(readBatchLookupDraft(["PKG-1"]), {codes: ["PKG-1"], paused: false});
    assert.deepEqual(readBatchLookupDraft(JSON.parse(JSON.stringify({codes: [], paused: true}))), {codes: [], paused: true});
    for (const invalid of [null, {}, {codes: ["PKG-1"], paused: "yes"}, ["PKG-1", null], {codes: ["PKG-1", 8], paused: true}]) {
        assert.throws(() => readBatchLookupDraft(invalid), /nieczytelna/);
    }
});

test("batch list search combines code, issue, status and exact recorded department without changing rows", () => {
    const rows: BatchParcel[] = [
        {...pendingBatchParcel("PKG-1"), state: "FOUND", shipmentStatus: "ACCEPTED", departmentCode: " ŁÓDŹ "},
        {...pendingBatchParcel("PKG-2"), state: "FOUND", shipmentStatus: "SENT", departmentCode: "ALL"},
        {...pendingBatchParcel("PKG-3"), state: "ERROR", error: "Błędny odczyt"}, pendingBatchParcel("PKG-4"),
    ];
    assert.deepEqual(filterBatchParcels(rows, {query: "pkg-1 lodz", status: "ACCEPTED", department: "ŁÓDŹ"}), [rows[0]]);
    assert.deepEqual(filterBatchParcels(rows, {query: "bledny", status: "ERRORS", department: null}), [rows[2]]);
    assert.deepEqual(filterBatchParcels(rows, {query: "", status: "ALL", department: "ALL"}), [rows[1]]);
    assert.deepEqual(filterBatchParcels(rows, {query: "", status: "ALL", department: null}), [rows[2], rows[3]]);
    assert.deepEqual(filterBatchParcels(rows, {query: "", status: "SENT", department: "ŁÓDŹ"}), []);
    assert.deepEqual(batchDepartmentCounts(rows), [{code: "ALL", count: 1}, {code: "ŁÓDŹ", count: 1}, {code: null, count: 2}]);
    assert.equal(rows[0].departmentCode, " ŁÓDŹ ");
});

test("filtered batch reports exclude hidden codes and identify their full list scope", () => {
    const rows = [pendingBatchParcel("VISIBLE"), pendingBatchParcel("HIDDEN")];
    const report = batchLookupReport(filterBatchParcels(rows, {query: "visible", status: "ALL"}), {totalCount: rows.length});
    assert.match(report, /Wybrane pozycje: 1\/2/);
    assert.match(report, /VISIBLE: Nie sprawdzono/);
    assert.doesNotMatch(report, /HIDDEN/);
});

test("resume and retries keep unchecked paused scans in work without rechecking confirmed matches", () => {
    const rows: BatchParcel[] = [pendingBatchParcel("WAIT"), {...pendingBatchParcel("BAD"), state: "ERROR"},
        {...pendingBatchParcel("MISSING"), state: "NOT_FOUND"}, {...pendingBatchParcel("DONE"), state: "FOUND", shipmentStatus: "ACCEPTED"}];
    assert.deepEqual(batchCodesToCheck(rows, "RESUME"), ["WAIT", "BAD"]);
    assert.deepEqual(batchCodesToCheck(rows, "RETRY"), ["WAIT", "BAD", "MISSING"]);
    assert.deepEqual(batchCodesToCheck(rows, "ALL"), ["WAIT", "BAD", "MISSING", "DONE"]);
    assert.equal(rows[1].state, "ERROR");
});
