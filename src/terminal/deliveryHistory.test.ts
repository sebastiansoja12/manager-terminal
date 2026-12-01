import assert from "node:assert/strict";
import {test} from "node:test";
import {deliveryHistoryTimeline, uniqueDeliveryRelations} from "./deliveryHistory.ts";
import type {DeliveryHistoryEntry, DeliveryRelation} from "./deliveryHistory.ts";

const entry = (occurredAt: string, overrides: Partial<DeliveryHistoryEntry> = {}): DeliveryHistoryEntry => ({
    eventType: "MODIFIED", occurredAt, userId: "9223372036854775807", deliveryStatus: "DELIVERY", lifecycleStatus: "MODIFIED",
    originDepartmentId: null, destinationDepartmentId: null, pickupMethod: null, method: "COURIER",
    pickupPointId: null, deliveryPickupPointId: null, supplierId: "6047483447382963523", vehicleId: null,
    signatureRequired: false, instructions: null, plannedAt: null, stepCount: 0, ...overrides,
});
test("sorts events chronologically for comparison and displays newest first without mutating source", () => {
    const initial = entry("2026-11-24T08:00:00Z", {eventType: "CREATED"});
    const changed = entry("2026-11-24T10:00:00Z", {supplierId: "6047483447382963524", plannedAt: "2026-11-25T12:00:00"});
    const input = [changed, initial];
    const result = deliveryHistoryTimeline(input);
    assert.equal(result[0].entry, changed);
    assert.deepEqual(result[0].changes, [
        {field: "plannedAt", before: null, after: "2026-11-25T12:00:00"},
        {field: "supplierId", before: "6047483447382963523", after: "6047483447382963524"},
    ]);
    assert.equal(result[1].initial, true);
    assert.deepEqual(input, [changed, initial]);
});
test("preserves false, zero and fields cleared to null in history changes", () => {
    const result = deliveryHistoryTimeline([
        entry("2026-11-24T08:00:00Z", {signatureRequired: true, instructions: "Call", stepCount: 1}),
        entry("2026-11-24T09:00:00Z", {signatureRequired: false, instructions: null, stepCount: 0}),
    ]);
    assert.deepEqual(result[0].changes, [
        {field: "signatureRequired", before: true, after: false}, {field: "instructions", before: "Call", after: null},
        {field: "stepCount", before: 1, after: 0},
    ]);
    assert.equal(deliveryHistoryTimeline([entry("2026-11-24T08:00:00Z")])[0].changes.some((change) => change.after === false), true);
});
test("keeps events without visible changes and handles an empty history", () => {
    assert.deepEqual(deliveryHistoryTimeline([]), []);
    const result = deliveryHistoryTimeline([entry("2026-11-24T08:00:00Z"), entry("2026-11-24T09:00:00Z", {eventType: "ATTEMPT_RECORDED"})]);
    assert.equal(result.length, 2);
    assert.equal(result[0].changes.length, 0);
    assert.equal(result[0].entry.eventType, "ATTEMPT_RECORDED");
});
test("deduplicates equal relations but keeps distinct relation types and exact delivery identifiers", () => {
    const related = (relation: string, id: string) => ({relation, delivery: {id}}) as DeliveryRelation;
    const rows = [related("SOURCE", "6047483447382963523"), related("SOURCE", "6047483447382963523"), related("CONTINUES", "6047483447382963523"), related("DERIVED", "current")];
    const result = uniqueDeliveryRelations(rows, "current");
    assert.equal(result.length, 2);
    assert.equal(result[1].relation, "CONTINUES");
    assert.equal(rows.length, 4);
});
