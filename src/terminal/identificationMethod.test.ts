import assert from "node:assert/strict";
import {test} from "node:test";
import {confirmByScan, EMPTY_ENTRY, entryMethod, refusedWithoutScan, rejectedWithRequest, trackEntry, unscannedCodes} from "./identificationMethod.ts";
import type {ScanItem, TerminalResult} from "./types.ts";

const enter = (value: string, msPerKey: number) => [...value].reduce(
    (entry, _, index) => trackEntry(entry, value.slice(0, index + 1), false, 1000 + index * msPerKey), EMPTY_ENTRY);

const manual: ScanItem = {code: "FTM-1", scannedAt: "", identificationMethod: "MANUAL"};
const scanned: ScanItem = {code: "FTM-2", scannedAt: "", identificationMethod: "SCANNED"};

test("a scan confirms a code added manually and leaves other codes unchanged", () => {
    assert.deepEqual(confirmByScan([manual, scanned], "FTM-1", "SCANNED"), [{...manual, identificationMethod: "SCANNED"}, scanned]);
});

test("a repeated code keeps the list when nothing improves", () => {
    const items = [manual, scanned];
    assert.equal(confirmByScan(items, "FTM-1", "MANUAL"), items);
    assert.equal(confirmByScan(items, "FTM-2", "MANUAL"), items);
    assert.equal(confirmByScan(items, "FTM-2", "SCANNED"), items);
});

test("a code typed key by key on a physical keyboard is manual", () => {
    assert.equal(entryMethod(enter("FTM-123456", 120)), "MANUAL");
});

test("a code entered at scanner speed is scanned", () => {
    assert.equal(entryMethod(enter("FTM-123456", 8)), "SCANNED");
});

test("a code inserted at once by the scanner is scanned", () => {
    assert.equal(entryMethod(trackEntry(EMPTY_ENTRY, "FTM-123456", false, 1000)), "SCANNED");
});

test("a scanned code corrected by hand is manual", () => {
    assert.equal(entryMethod(trackEntry(enter("FTM-123456", 8), "FTM-12345", false, 1090)), "MANUAL");
});

test("a code entered with the on-screen keyboard open is manual even when it is closed later", () => {
    const open = trackEntry(EMPTY_ENTRY, "FTM-12345", true, 1000);
    assert.equal(entryMethod(trackEntry(open, "FTM-123456", false, 1001)), "MANUAL");
});

test("a single character is manual because its speed is unknown", () => {
    assert.equal(entryMethod(enter("7", 8)), "MANUAL");
});

test("a cleared field starts a new entry", () => {
    assert.deepEqual(trackEntry(enter("FTM-1", 120), "", false, 5000), EMPTY_ENTRY);
});

for (const mode of ["COLLECT", "HANDOVER"] as const) test(`only codes rejected together with the ${mode} request stay for the next send`, () => {
    const result: TerminalResult = {mode, processId: null, success: false, summary: null, details: [
        {code: "FTM-1", success: false, message: null, errorCode: "SCAN_REQUIRED"},
        {code: "FTM-2", success: false, message: null, errorCode: "REQUEST_REJECTED"},
    ]};
    assert.deepEqual(rejectedWithRequest([manual, scanned], result), [scanned]);
    assert.deepEqual(refusedWithoutScan([manual, scanned], result), [manual]);
});

test("codes added without a scan are listed until they are scanned", () => {
    assert.deepEqual(unscannedCodes([manual, scanned]), [manual.code]);
    assert.deepEqual(unscannedCodes(confirmByScan([manual, scanned], manual.code, "SCANNED")), []);
});
