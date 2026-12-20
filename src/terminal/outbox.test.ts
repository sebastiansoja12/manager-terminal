import assert from "node:assert/strict";
import {test} from "node:test";
import {canRestoreOutboxEntry, createOutboxEntry, dayStats, filterLocalOperations, historyStatus, isScanQueued, isTransientSendError, outboxAfterSend, outboxItemCount, outboxOptionRows, outboxReport, readOutboxPause, restoreOutboxBatch, retryableEntries, retryQueuedEntries, SCAN_REQUIRED_MESSAGE} from "./outbox.ts";
import type {HistoryEntry, ScanItem, ScanMode, ScanOptions, TerminalResult} from "./types.ts";
import {readSignaturePreview, signatureSvg} from "./signature.ts";

const options: ScanOptions = {supplierCode: "", rejectReason: "Uszkodzona paczka", returnToken: "", recipientName: "", signature: ""};

test("restores only an explicit queue pause preference and refuses ambiguous saved settings", () => {
    assert.equal(readOutboxPause(true), true);
    assert.equal(readOutboxPause(false), false);
    for (const value of [null, undefined, "false", 0, {}]) { assert.throws(() => readOutboxPause(value), /Nie odczytano/); }
});

test("shows only the original fields used by a queued operation and hides the return token value", () => {
    const queued = createOutboxEntry("RETURN", [], {...options, supplierCode: " SUP-1 ", returnToken: "SECRET_TOKEN", recipientName: "PRIVATE_NAME", signature: "PRIVATE_SIGNATURE"}, "timeout");
    assert.deepEqual(outboxOptionRows(queued), [{label: "Kod dostawcy", value: "SUP-1"}, {label: "Token zwrotu", value: "Zapisany — wartość ukryta"}]);
    assert.deepEqual(outboxOptionRows({...queued, mode: "COLLECT"}), []);
    assert.deepEqual(outboxOptionRows({...queued, mode: "PALLET"}), []);
    assert.deepEqual(outboxOptionRows({...queued, mode: "MISS"}), [{label: "Kod dostawcy", value: "SUP-1"}]);
    assert.equal(outboxOptionRows({...queued, mode: "HANDOVER"})[0].value, "PRIVATE_NAME");
    assert.deepEqual(outboxOptionRows({...queued, mode: "REJECT"})[1], {label: "Powód odmowy", value: "Uszkodzona paczka"});
    assert.doesNotMatch(JSON.stringify(outboxOptionRows(queued)), /SECRET_TOKEN|PRIVATE_/);
});

test("queue reports preserve whole selected batches and exclude private options and raw fault contents", () => {
    const queued = createOutboxEntry("HANDOVER", [{code: "PKG-1", scannedAt: ""}, {code: "PKG-2", scannedAt: ""}],
        {...options, signature: "PRIVATE_SIGNATURE", recipientName: "PRIVATE_SIGNER", returnToken: "PRIVATE_TOKEN"}, "PRIVATE_FAULT");
    const report = outboxReport([queued], {totalBatches: 7, paused: true});
    assert.match(report, /Wybrane wysyłki: 1\/7/);
    assert.match(report, /PKG-1/); assert.match(report, /PKG-2/); assert.match(report, /wstrzymane/);
    assert.doesNotMatch(report, /PRIVATE_/);
    assert.match(outboxReport([], {totalBatches: 7, paused: false}), /Kody w wybranych wysyłkach: 0/);
});

test("automatic queue pause lets an in-flight response finish and prevents starting the next batch", async () => {
    const queue = ["A", "B"].map((code) => createOutboxEntry("HANDOVER", [{code, scannedAt: ""}], options, "timeout"));
    const attempted: string[] = [];
    const completed: string[] = [];
    let paused = false;
    let finishRequest: (result: TerminalResult) => void = () => assert.fail("Request has not started");
    const inFlight = new Promise<TerminalResult>((resolve) => { finishRequest = resolve; });
    const actions = {
        shouldPause: () => paused,
        send: async (item: typeof queue[number]) => { attempted.push(item.items[0].code); return inFlight; },
        sent: (item: typeof queue[number]) => { completed.push(item.items[0].code); },
        failed: () => assert.fail("successful response must not become a failure"),
    };
    const running = retryQueuedEntries(queue, actions);
    assert.deepEqual(attempted, ["A"]);
    assert.deepEqual(completed, []);
    paused = true;
    finishRequest({mode: "HANDOVER", processId: "p-1", success: true, details: [], summary: null});
    await running;
    assert.deepEqual(attempted, ["A"]); assert.deepEqual(completed, ["A"]);
    await retryQueuedEntries(queue, actions);
    assert.deepEqual(attempted, ["A"]);
    await retryQueuedEntries(queue.slice(1), {...actions, shouldPause: () => false});
    assert.deepEqual(attempted, ["A", "B"]);
    assert.equal(queue.length, 2);
});

test("a queued handover keeps only the shipments to send again, with its own signature", () => {
    const scanned: ScanItem = {code: "PKG-2", scannedAt: "", identificationMethod: "SCANNED"};
    const sent = {...createOutboxEntry("HANDOVER", [{code: "PKG-1", scannedAt: "", identificationMethod: "MANUAL"}, scanned],
        {...options, recipientName: "Jan Kowalski", signature: "<svg/>"}, "timeout"), id: "sent"};
    const other = {...createOutboxEntry("HANDOVER", [{code: "PKG-3", scannedAt: ""}], options, "timeout"), id: "other"};
    assert.deepEqual(outboxAfterSend([sent, other], sent, [scanned], []), [{...sent, items: [scanned]}, other]);
    assert.deepEqual(outboxAfterSend([sent, other], sent, [], []), [other]);
});

test("a queued handover refused without a scan stays blocked with its signature", () => {
    const manual: ScanItem = {code: "PKG-1", scannedAt: "", identificationMethod: "MANUAL"};
    const scanned: ScanItem = {code: "PKG-2", scannedAt: "", identificationMethod: "SCANNED"};
    const sent = createOutboxEntry("HANDOVER", [manual, scanned], {...options, recipientName: "Jan Kowalski", signature: "<svg/>"}, "timeout");
    const refused = {...sent, items: [manual], blocked: true, lastError: SCAN_REQUIRED_MESSAGE};
    assert.deepEqual(outboxAfterSend([sent], sent, [], [manual]), [refused]);
    assert.deepEqual(outboxAfterSend([sent], sent, [scanned], [manual]),
        [{...sent, items: [scanned]}, {...refused, id: `${sent.id}-unscanned`}]);
    assert.deepEqual(retryableEntries(outboxAfterSend([sent], sent, [scanned], [manual])), [{...sent, items: [scanned]}]);
});

test("a queued collect always leaves the queue, its kept shipments go back to the list", () => {
    const sent = createOutboxEntry("COLLECT", [{code: "PKG-1", scannedAt: ""}], options, "timeout");
    assert.deepEqual(outboxAfterSend([sent], sent, sent.items, []), []);
});

test("a local result handler failure never treats an acknowledged batch as a transport retry", async () => {
    const queued = createOutboxEntry("COLLECT", [{code: "PKG-1", scannedAt: ""}], options, "timeout");
    await assert.rejects(retryQueuedEntries([queued], {
        shouldPause: () => false,
        send: async () => ({mode: "COLLECT", processId: "p-1", success: true, details: [], summary: null}),
        sent: () => { throw new Error("Local result failure"); },
        failed: () => assert.fail("Do not turn a confirmed server result into a failed send"),
    }), /Local result failure/);
});

test("queue retry stops on a transport failure, retains original options and continues after a rejected batch", async () => {
    const original = {...options, signature: "SAVED_SIGNATURE", recipientName: "ORIGINAL_NAME"};
    const queue = ["A", "B"].map((code) => createOutboxEntry("HANDOVER", [{code, scannedAt: ""}], original, "timeout"));
    const failures: boolean[] = [];
    let calls = 0;
    const actions = {
        shouldPause: () => false,
        send: async (item: typeof queue[number]): Promise<never> => { calls++; assert.deepEqual(item.options, original); throw {status: 503}; },
        sent: () => assert.fail("failed response must not be recorded as sent"),
        failed: (_entry: unknown, _error: unknown, transient: boolean, attemptedAt: string) => { failures.push(transient); assert.ok(Number.isFinite(Date.parse(attemptedAt))); },
    };
    await retryQueuedEntries(queue, actions);
    assert.equal(calls, 1); assert.deepEqual(failures, [true]);
    calls = 0; failures.length = 0;
    await retryQueuedEntries(queue, {...actions, send: async () => { calls++; throw {status: 400}; }});
    assert.equal(calls, 2); assert.deepEqual(failures, [false, false]);
});
const pending = (): Record<ScanMode, ScanItem[]> => ({COLLECT: [], PALLET: [], PALLET_UNLOAD: [], RETURN: [], REJECT: [], MISS: [], HANDOVER: []});

const entry = (overrides: Partial<HistoryEntry>): HistoryEntry => ({
    id: "1",
    mode: "COLLECT",
    processId: null,
    success: true,
    details: [],
    summary: null,
    sentAt: "2026-10-23T08:00:00.000Z",
    itemCount: 1,
    ...overrides,
});

test("restores complete batches with their original options and scan ordering", () => {
    const original = {...options, returnToken: "TOKEN", recipientName: "SIGNER", signature: "<svg/>"};
    const queued = createOutboxEntry("HANDOVER", [{code: "A", scannedAt: "08:00"}, {code: "B", scannedAt: "08:01"}], original, "timeout");
    const before = pending();
    const result = restoreOutboxBatch(before, queued, false, false)!;
    assert.deepEqual(result.pending.HANDOVER.map((item) => item.code), ["B", "A"]);
    assert.deepEqual(result.options, original);
    assert.notEqual(result.options, queued.options);
    assert.equal(before.HANDOVER.length, 0);
    assert.deepEqual(queued.items.map((item) => item.code), ["A", "B"]);
});
test("does not restore over scans in any mode or during an in-flight retry", () => {
    const queued = createOutboxEntry("HANDOVER", [{code: "A", scannedAt: ""}], options, "timeout");
    assert.equal(restoreOutboxBatch(pending(), queued, true, false), null);
    assert.equal(restoreOutboxBatch({...pending(), COLLECT: [{code: "OTHER", scannedAt: ""}]}, queued, false, false), null);
    assert.equal(queued.items.length, 1);
});
test("a queued handover is not restored to the list while the handover code is required, other modes still are", () => {
    const handover = createOutboxEntry("HANDOVER", [{code: "A", scannedAt: ""}], options, "timeout");
    const collect = createOutboxEntry("COLLECT", [{code: "A", scannedAt: ""}], options, "timeout");
    assert.equal(canRestoreOutboxEntry(handover, true), false);
    assert.equal(canRestoreOutboxEntry(handover, false), true);
    assert.equal(canRestoreOutboxEntry(collect, true), true);
    assert.equal(restoreOutboxBatch(pending(), handover, false, true), null);
    assert.notEqual(restoreOutboxBatch(pending(), handover, false, false), null);
    assert.notEqual(restoreOutboxBatch(pending(), collect, false, true), null);
});
test("a queued handover to a neighbour or a safe place can be restored even while the handover code is required", () => {
    for (const handoverPlace of ["NEIGHBOUR", "SAFE_PLACE"] as const) {
        const handover = createOutboxEntry("HANDOVER", [{code: "A", scannedAt: ""}], {...options, handoverPlace}, "timeout");
        assert.equal(canRestoreOutboxEntry(handover, true), true);
    }
});
test("a queued handover shows where the shipment was handed over", () => {
    const neighbour = createOutboxEntry("HANDOVER", [{code: "A", scannedAt: ""}],
        {...options, handoverPlace: "NEIGHBOUR", recipientName: "Anna Nowak"}, "timeout");
    assert.deepEqual(outboxOptionRows(neighbour).slice(0, 2),
        [{label: "Miejsce wydania", value: "Sąsiad"}, {label: "Sąsiad", value: "Anna Nowak"}]);
    const safePlace = createOutboxEntry("HANDOVER", [{code: "A", scannedAt: ""}], {...options, handoverPlace: "SAFE_PLACE"}, "timeout");
    assert.deepEqual(outboxOptionRows(safePlace)[0], {label: "Miejsce wydania", value: "Bezpieczne miejsce"});
});
test("a queued handover away from the recipient shows the courier's note", () => {
    const safePlace = createOutboxEntry("HANDOVER", [{code: "A", scannedAt: ""}],
        {...options, handoverPlace: "SAFE_PLACE", handoverNote: " za furtką "}, "timeout");
    assert.deepEqual(outboxOptionRows(safePlace)[2], {label: "Notatka dla odbiorcy", value: "za furtką"});
    const recipient = createOutboxEntry("HANDOVER", [{code: "A", scannedAt: ""}],
        {...options, handoverPlace: "RECIPIENT", handoverNote: "za furtką"}, "timeout");
    assert.equal(outboxOptionRows(recipient).some((row) => row.label === "Notatka dla odbiorcy"), false);
});
test("local history searches codes, messages and process IDs without searching private batch options", () => {
    const sent = entry({processId: "6047483447382963523", details: [{code: "PKG-1", success: true, message: "Przesyłka załadowana"}]});
    const queued = createOutboxEntry("HANDOVER", [{code: "PKG-2", scannedAt: ""}, {code: "PKG-3", scannedAt: ""}],
        {...options, returnToken: "SECRET_TOKEN", signature: "SECRET_SIGNATURE", recipientName: "PRIVATE_SIGNER"}, "Timeout");
    const search = (query: string) => filterLocalOperations([sent], [queued], {query, mode: "ALL", period: "ALL"});
    assert.equal(search("pkg-1").history.length, 1);
    assert.equal(search("zaladowana").history.length, 1);
    assert.equal(search("6047483447382963523").history.length, 1);
    assert.equal(search("timeout").outbox.length, 1);
    assert.equal(search("PKG-3").outbox[0], queued);
    assert.equal(search("PKG-3").outbox[0].items.length, 2);
    for (const privateValue of ["SECRET_TOKEN", "SECRET_SIGNATURE", "PRIVATE_SIGNER"]) {
        assert.deepEqual(search(privateValue), {history: [], outbox: []});
    }
});
test("local history combines mode and local calendar date filters without mutating batches", () => {
    const now = new Date(2026, 10, 24, 12);
    const stamp = (day: number) => new Date(2026, 10, day, 10).toISOString();
    const history = [entry({id: "today", sentAt: stamp(24)}), entry({id: "week", sentAt: stamp(18)}),
        entry({id: "old", sentAt: stamp(17)}), entry({id: "tomorrow", sentAt: stamp(25)}), entry({id: "mode", mode: "MISS", sentAt: stamp(24)})];
    assert.deepEqual(filterLocalOperations(history, [], {query: "", mode: "COLLECT", period: "TODAY"}, now).history.map((row) => row.id), ["today"]);
    assert.deepEqual(filterLocalOperations(history, [], {query: "", mode: "ALL", period: "WEEK"}, now).history.map((row) => row.id), ["today", "week", "mode"]);
    assert.equal(history.length, 5);
});

test("detects queued scans only in the same process mode and preserves identifier case", () => {
    const queue = [createOutboxEntry("COLLECT", [{code: "PKG-1", scannedAt: ""}], options, "timeout")];
    assert.equal(isScanQueued(queue, "COLLECT", " PKG-1 "), true);
    assert.equal(isScanQueued(queue, "HANDOVER", "PKG-1"), false);
    assert.equal(isScanQueued(queue, "COLLECT", "pkg-1"), false);
    assert.equal(isScanQueued(queue, "COLLECT", "PKG-10"), false);
    assert.equal(isScanQueued(queue, "COLLECT", ""), false);
    assert.equal(isScanQueued([{...queue[0], blocked: true}], "COLLECT", "PKG-1"), true);
});

test("restored handover options retain an actual renderable signature after persistence", () => {
    const signature = signatureSvg([[{x: 10, y: 20}, {x: 30, y: 40}]], 200, 240);
    const queued = createOutboxEntry("HANDOVER", [{code: "PKG-1", scannedAt: ""}], {...options, recipientName: "Signer", signature}, "timeout");
    const restored = restoreOutboxBatch(pending(), JSON.parse(JSON.stringify(queued)), false, false)!;
    assert.equal(restored.options.signature, signature);
    assert.deepEqual(readSignaturePreview(restored.options.signature), {width: 200, height: 240, paths: ["M10 20 L30 40"]});
});

test("new return tracking numbers remain searchable in structured local results", () => {
    const result = entry({mode: "RETURN", details: [{code: "OLD", newTrackingNumber: "NEW-6047483447382963523", success: true, message: "Accepted"}]});
    assert.equal(filterLocalOperations([result], [], {query: "new-6047483447382963523", mode: "ALL", period: "ALL"}).history[0], result);
});

test("treats only connection problems and temporary unavailability as transient", () => {
    const network = Object.assign(new Error("Brak połączenia z serwerem"), {status: 0});
    const unavailable = Object.assign(new Error("Błąd serwera (503)"), {status: 503});
    const server = Object.assign(new Error("Błąd serwera (500)"), {status: 500});
    const unauthorized = Object.assign(new Error("Sesja wygasła"), {status: 401});
    assert.equal(isTransientSendError(network), true);
    assert.equal(isTransientSendError(unavailable), true);
    assert.equal(isTransientSendError(server), false);
    assert.equal(isTransientSendError(unauthorized), false);
    for (const status of [403, 404]) {
        assert.equal(isTransientSendError(Object.assign(new Error("Access denied or missing resource"), {status})), false);
    }
    assert.equal(isTransientSendError(new Error("fault")), false);
    assert.equal(isTransientSendError(null), false);
});

test("outbox entry keeps its own copy of the options", () => {
    const shared = {...options};
    const created = createOutboxEntry("REJECT", [{code: "123", scannedAt: "2026-10-23T08:00:00.000Z"}], shared, "timeout",
        new Date("2026-10-23T08:01:00.000Z"));
    shared.rejectReason = "zmieniony";
    assert.equal(created.options.rejectReason, "Uszkodzona paczka");
    assert.equal(created.attempts, 1);
    assert.equal(created.blocked, false);
    assert.equal(created.queuedAt, "2026-10-23T08:01:00.000Z");
});

test("counts queued items and skips blocked entries when retrying", () => {
    const first = createOutboxEntry("COLLECT", [{code: "A", scannedAt: ""}, {code: "B", scannedAt: ""}], options, "x");
    const second = {...createOutboxEntry("MISS", [{code: "1", scannedAt: ""}], options, "x"), blocked: true};
    assert.equal(outboxItemCount([first, second]), 3);
    assert.deepEqual(retryableEntries([first, second]).map((item) => item.mode), ["COLLECT"]);
});

test("day stats count only today's successful items", () => {
    const now = new Date(2026, 9, 23, 15, 0, 0);
    const today = new Date(2026, 9, 23, 9, 0, 0).toISOString();
    const yesterday = new Date(2026, 9, 22, 9, 0, 0).toISOString();
    const stats = dayStats([
        entry({sentAt: today, itemCount: 3}),
        entry({sentAt: today, mode: "HANDOVER", itemCount: 2}),
        entry({
            sentAt: today, itemCount: 2, success: false,
            details: [{code: "A", success: true, message: null}, {code: "B", success: false, message: "nie istnieje"}],
        }),
        entry({sentAt: yesterday, itemCount: 10}),
    ], now);
    assert.deepEqual(stats, {sent: 6, delivered: 2, failed: 1, batches: 3});
});

test("history status distinguishes partial results", () => {
    assert.equal(historyStatus(entry({success: true})), "ok");
    assert.equal(historyStatus(entry({
        success: false,
        details: [{code: "A", success: true, message: null}, {code: "B", success: false, message: null}],
    })), "partial");
    assert.equal(historyStatus(entry({success: false, details: []})), "error");
});

test("return token row counts per-item tokens as saved", () => {
    const row = (items: ScanItem[], token: string) =>
        outboxOptionRows(createOutboxEntry("RETURN", items, {...options, returnToken: token}, "offline")).find((r) => r.label === "Token zwrotu")?.value;
    assert.equal(row([{code: "A", scannedAt: "", returnToken: "111111"}], ""), "Zapisany — wartość ukryta");
    assert.equal(row([{code: "A", scannedAt: "", returnToken: "111111"}, {code: "B", scannedAt: ""}], ""), "Nie podano");
    assert.equal(row([{code: "A", scannedAt: ""}], "123456"), "Zapisany — wartość ukryta");
});

test("handover rows show that a code is saved but never its value, and the report omits it", () => {
    const items = [{code: "A", scannedAt: "", handoverCode: "654321"}, {code: "B", scannedAt: "", handoverCode: "765432"}];
    const queued = createOutboxEntry("HANDOVER", items, {...options, recipientName: "Jan", signature: "<svg/>"}, "offline");
    const rows = outboxOptionRows(queued);
    assert.deepEqual(rows[2], {label: "Kod doręczenia", value: "Zapisany — wartość ukryta"});
    const partial = outboxOptionRows({...queued, items: [items[0], {code: "B", scannedAt: ""}]});
    assert.deepEqual(partial[2], {label: "Kod doręczenia", value: "Zapisany częściowo — wartość ukryta"});
    assert.equal(outboxOptionRows({...queued, items: [{code: "B", scannedAt: ""}]}).length, 2);
    assert.doesNotMatch(JSON.stringify(rows) + JSON.stringify(partial), /654321|765432/);
    assert.doesNotMatch(outboxReport([queued], {totalBatches: 1, paused: false}), /654321|765432/);
    assert.equal(filterLocalOperations([], [queued], {query: "654321", mode: "ALL", period: "ALL"}).outbox.length, 0);
});
