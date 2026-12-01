import assert from "node:assert/strict";
import {test} from "node:test";
import {
    eventTitle,
    formatDimensions,
    formatWeight,
    normalizeTrackingNumber,
    partyAddress,
    partyName,
    readRecentShipmentCodes,
    rememberShipmentCode,
    RECENT_SHIPMENT_LIMIT,
    routeEvents,
    statusStep,
    statusTone,
} from "./shipmentLookup.ts";
import type {ShipmentLookupDetails, ShipmentParty} from "./shipmentLookup.ts";

const party: ShipmentParty = {
    firstName: "Jan",
    lastName: "Kowalski",
    email: null,
    telephoneNumber: "+48123456789",
    city: "Katowice",
    postalCode: "40-001",
    street: "Mariacka 1",
    countryCode: "PL",
};

test("recent shipment lists keep only twenty normalized unique codes in most recently opened order", () => {
    const codes = Array.from({length: 25}, (_, index) => `PKG-${index}`);
    const restored = readRecentShipmentCodes([" pkg-0 ", ...codes]);
    assert.equal(restored.length, RECENT_SHIPMENT_LIMIT);
    assert.deepEqual(restored, codes.slice(0, 20));
    assert.deepEqual(rememberShipmentCode(restored, " pkg-10 "), ["PKG-10", ...restored.filter((code) => code !== "PKG-10")]);
    const next = rememberShipmentCode(restored, "9223372036854775807");
    assert.equal(next[0], "9223372036854775807");
    assert.equal(next.length, 20);
    assert.equal(restored[0], "PKG-0");
    assert.deepEqual(rememberShipmentCode(restored, null), restored);
    assert.deepEqual(readRecentShipmentCodes([" ", "pkg-1", "PKG-1"]), ["PKG-1"]);
});

test("unreadable recent shipment lists are reported rather than silently replaced by empty history", () => {
    for (const value of [null, {}, ["PKG-1", 5], [{code: "PKG-1", recipient: "Private"}]]) {
        assert.throws(() => readRecentShipmentCodes(value), /Nie odczytano/);
    }
    assert.deepEqual(readRecentShipmentCodes([]), []);
});

test("normalizes scanned tracking numbers", () => {
    assert.equal(normalizeTrackingNumber("  ab 12 cd "), "AB12CD");
    for (const invalid of [undefined, null, 123, ["CODE", "OTHER"], {value: "CODE"}]) {
        assert.equal(normalizeTrackingNumber(invalid), "");
    }
});

test("formats parties and parcel data", () => {
    assert.equal(partyName(party), "Jan Kowalski");
    assert.equal(partyAddress(party), "Mariacka 1, 40-001 Katowice, PL");
    assert.equal(partyName({...party, firstName: null, lastName: null}), "—");
    assert.equal(formatWeight({value: 2.5, unit: "KG"}), "2.5 kg");
    assert.equal(formatDimensions({length: 30, width: 20, height: 10, unit: "CM"}), "30 × 20 × 10 cm");
    assert.equal(formatWeight(null), null);
});

test("sorts route events from newest", () => {
    const details = {
        shipment: {} as ShipmentLookupDetails["shipment"],
        routeLog: {routeLogRecordDetails: {routeLogRecordDetailSet: [
            {id: 1, timestamp: "2026-10-20T08:00:00Z", processType: "CREATED"},
            {id: 2, timestamp: "2026-10-22T08:00:00Z", processType: "DELIVERY"},
        ]}},
    } as ShipmentLookupDetails;

    assert.deepEqual(routeEvents(details).map((event) => event.id), [2, 1]);
    assert.deepEqual(routeEvents({...details, routeLog: null}), []);
});

test("describes route events in Polish with a fallback to raw codes", () => {
    assert.equal(eventTitle({id: 1, timestamp: "", processType: "ROUTE", parcelStatus: "DEPOT"}), "Przekazanie w trasie · w oddziale");
    assert.equal(eventTitle({id: 2, timestamp: "", processType: "NEW_TYPE"}), "NEW_TYPE");
});

test("maps statuses to tones", () => {
    assert.equal(statusTone("DELIVERY"), "success");
    assert.equal(statusTone("CANCELED"), "danger");
    assert.equal(statusTone("SENT"), "info");
});

test("maps statuses to delivery progress", () => {
    assert.equal(statusStep("CREATED"), 0);
    assert.equal(statusStep("SENT"), 2);
    assert.equal(statusStep("DELIVERY"), 3);
    assert.equal(statusStep("CANCELED"), null);
});
