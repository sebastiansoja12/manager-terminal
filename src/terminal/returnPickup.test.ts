import assert from "node:assert/strict";
import {test} from "node:test";
import {addReturnPickup, normalizeReturnToken, returnPickupLookupBody} from "./returnPickup.ts";
import type {ReturnPickup} from "./returnPickup.ts";

const party = {name: "Jan Kowalski", street: "Prosta 1", postalCode: "00-001", city: "Warszawa", countryCode: "PL"};
const pickup: ReturnPickup = {
    originalTrackingNumber: "FTM-5",
    returnShipmentId: {value: 42},
    returnTrackingNumber: "FTM-RET-5",
    label: {sender: party, recipient: party, barcodeValue: "FTM-RET-5"},
};

test("normalizeReturnToken trims and accepts exactly six digits", () => {
    assert.equal(normalizeReturnToken(" 012345 "), "012345");
    assert.equal(normalizeReturnToken("12345"), null);
    assert.equal(normalizeReturnToken("12a456"), null);
    assert.equal(normalizeReturnToken("1234567"), null);
});

test("returnPickupLookupBody serializes the scanned code, token and device", () => {
    assert.deepEqual(JSON.parse(returnPickupLookupBody(null, "012345", "TL:1")), {trackingNumber: null, returnToken: "012345", deviceId: "TL:1"});
    assert.equal(JSON.parse(returnPickupLookupBody("FTM-5", "012345", "TL:1")).trackingNumber, "FTM-5");
});

test("addReturnPickup keeps one item per return tracking number", () => {
    const once = addReturnPickup([], pickup, "012345", "2026-12-10T10:00:00Z");
    const twice = addReturnPickup(once, pickup, "012345", "2026-12-10T10:01:00Z");
    assert.equal(twice.length, 1);
    assert.equal(twice[0].code, "FTM-RET-5");
    assert.equal(twice[0].originalCode, "FTM-5");
    assert.equal(twice[0].returnToken, "012345");
});
