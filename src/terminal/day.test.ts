import assert from "node:assert/strict";
import {test} from "node:test";
import {daySummaryReport, finishOperatorDay, summarizeLocalWork, summarizeOpenDeliveries} from "./day.ts";
import type {OutboxEntry} from "./outbox.ts";
import type {Delivery} from "./deliveries.ts";

const queued = (blocked = false, count = 1): OutboxEntry => ({
    id: "queue-1", mode: "COLLECT", items: Array.from({length: count}, (_, index) => ({code: `PKG-${index}`, scannedAt: "2026-11-23T08:00:00Z"})),
    options: {supplierCode: "", rejectReason: "", returnToken: "", recipientName: "", signature: ""},
    queuedAt: "2026-11-23T08:00:00Z", attempts: 1, lastAttemptAt: null, lastError: null, blocked,
});
const emptyWork = () => summarizeLocalWork({}, [], false);

test("counts pending scans and queued operations from all days and modes", () => {
    const work = summarizeLocalWork({COLLECT: [{code: "A", scannedAt: "2026-11-23"}], HANDOVER: [{code: "B", scannedAt: "2026-11-24"}]}, [queued(), queued(true, 2)], false);
    assert.equal(work.pendingCount, 2);
    assert.deepEqual(work.pendingModes, [{mode: "COLLECT", count: 1}, {mode: "HANDOVER", count: 1}]);
    assert.equal(work.queuedCount, 3);
    assert.equal(work.blockedBatches, 1);
    assert.equal(work.canFinish, false);
});

test("blocks completion for empty queue entries and in-flight retries too", () => {
    assert.equal(summarizeLocalWork({}, [queued(true, 0)], false).canFinish, false);
    assert.equal(summarizeLocalWork({}, [], true).canFinish, false);
    assert.equal(emptyWork().canFinish, true);
});

test("stops tracking before logging out and rechecks queues after stopping", async () => {
    const actions: string[] = [];
    await finishOperatorDay({
        getWork: () => { actions.push("check"); return emptyWork(); },
        stopTracking: async () => { actions.push("gps"); return true; },
        logout: async () => { actions.push("logout"); },
    });
    assert.deepEqual(actions, ["check", "gps", "check", "logout"]);
});

test("does not stop GPS or log out when any local operation is unfinished", async () => {
    await assert.rejects(finishOperatorDay({
        getWork: () => summarizeLocalWork({}, [queued()], false),
        stopTracking: async () => assert.fail("Keep tracking active"),
        logout: async () => assert.fail("Keep the operator signed in"),
    }), /Przed wylogowaniem/);
});

test("keeps the operator signed in when GPS completion is not confirmed", async () => {
    await assert.rejects(finishOperatorDay({
        getWork: emptyWork, stopTracking: async () => false,
        logout: async () => assert.fail("GPS completion failed"),
    }), /GPS/);
});

test("blocks logout if a new operation appears while GPS is being stopped", async () => {
    let work = emptyWork();
    await assert.rejects(finishOperatorDay({
        getWork: () => work,
        stopTracking: async () => { work = summarizeLocalWork({}, [queued()], false); return true; },
        logout: async () => assert.fail("A new unsent operation exists"),
    }), /Przed wylogowaniem/);
});

test("propagates a failed server logout instead of claiming completion", async () => {
    await assert.rejects(finishOperatorDay({
        getWork: emptyWork, stopTracking: async () => true,
        logout: async () => { throw new Error("Server logout timeout"); },
    }), /Server logout timeout/);
});

test("separates future deliveries from current outstanding work and includes pallets and returns", () => {
    const now = new Date(2026, 10, 24, 12);
    const deliveries = [
        {id: "1", plannedAt: null, type: "OUTBOUND", targetType: "SHIPMENT", deliveryStatus: "DELIVERY"},
        {id: "2", plannedAt: new Date(2026, 10, 24, 23, 59).toISOString(), type: "RETURN", targetType: "SHIPMENT", deliveryStatus: "RETURN"},
        {id: "3", plannedAt: new Date(2026, 10, 25, 0, 0).toISOString(), type: "OUTBOUND", targetType: "PALLET", deliveryStatus: "DELIVERY"},
    ] as Delivery[];
    assert.deepEqual(summarizeOpenDeliveries(deliveries, now), {total: 3, outstandingToday: 2, scheduledLater: 1, returns: 1, pallets: 1});
});

test("day reports identify local history limits and preserve an unverified server state", () => {
    const report = daySummaryReport({stats: {sent: 10, delivered: 5, failed: 1}, historyLimit: 50,
        local: summarizeLocalWork({}, [queued(true, 2)], false), open: null, updatedAt: null, gps: null, outboxPaused: true});
    assert.match(report, /maksymalnie 50 ostatnich operacji/);
    assert.match(report, /również innych operatorów/);
    assert.match(report, /Kody w kolejce: 2/);
    assert.match(report, /Automatyczne ponawianie kolejki: wstrzymane/);
    assert.match(report, /Otwarte dostawy: nie zweryfikowano/);
    assert.match(report, /GPS: nie odczytano/);
    assert.match(report, /Przypisane zgłoszenia: nie zweryfikowano/);
    assert.match(report, /Robocze komentarze zgłoszeń: nie odczytano liczby/);
    assert.doesNotMatch(report, /Otwarte dostawy: 0/);
});
test("day reports include verified delivery counts and buffered GPS without closing anything", () => {
    const report = daySummaryReport({stats: {sent: 10, delivered: 5, failed: 0}, historyLimit: 50, local: emptyWork(),
        open: {total: 3, outstandingToday: 1, scheduledLater: 2, returns: 1, pallets: 1}, updatedAt: "15:00", gps: {active: true, buffered: 201},
        assignedIncidents: {active: 5, critical: 2, loadedAt: "2026-11-24T15:00:00Z"}, incidentDrafts: {total: 3, reviewRequired: 1}});
    assert.match(report, /Otwarte dostawy: 3/);
    assert.match(report, /Dziś lub bez terminu: 1/);
    assert.match(report, /pozycje w buforze: 201/);
    assert.match(report, /Nie kończy sesji ani dostaw/);
    assert.match(report, /Aktywne przypisane sprawy: 5/); assert.match(report, /Krytyczne aktywne sprawy: 2/);
    assert.match(report, /Robocze komentarze zgłoszeń: 3, wymagają sprawdzenia historii: 1/);
});
