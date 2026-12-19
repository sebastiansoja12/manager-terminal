import assert from "node:assert/strict";
import {test} from "node:test";
import {canQueueHandover, handoverCodeError, HANDOVER_OFFLINE_MESSAGE, handoverItemsForSend, heldAfterSend, keepRefusedHandovers, keptHandoverCodes, recipientConfirmed, setHandoverCode, settleHeldHandover, signatureHeldForCorrection} from "./handoverCode.ts";
import type {ScanItem, ScanOptions, TerminalResult} from "./types.ts";

const options: ScanOptions = {supplierCode: "", rejectReason: "", returnToken: "", recipientName: "", signature: ""};
const item = (code: string, handoverCode?: string): ScanItem => ({code, scannedAt: "", ...(handoverCode ? {handoverCode} : {})});
const result = (details: {code: string; success: boolean; message: string | null}[]): TerminalResult =>
    ({mode: "HANDOVER", processId: "P-1", success: details.every((detail) => detail.success), details, summary: null});

test("handoverCodeError requires a code unless the recipient confirmed the handover", () => {
    for (const raw of ["", "  "]) {
        assert.equal(handoverCodeError(raw, false), "Podaj kod doręczenia. Jeśli odbiorca go nie ma, pobierz podpis i nazwisko.");
        assert.equal(handoverCodeError(raw, true), null);
    }
});

test("recipientConfirmed needs both the signature and the recipient name", () => {
    assert.equal(recipientConfirmed(options), false);
    assert.equal(recipientConfirmed({...options, signature: "<svg/>", recipientName: " "}), false);
    assert.equal(recipientConfirmed({...options, recipientName: "Jan Kowalski"}), false);
    assert.equal(recipientConfirmed({...options, signature: "<svg/>", recipientName: "Jan Kowalski"}), true);
});

test("handoverCodeError accepts exactly six digits", () => {
    assert.equal(handoverCodeError("012345", false), null);
    assert.equal(handoverCodeError(" 012345 ", false), null);
    for (const raw of ["12345", "1234567", "12a456", "12 456"]) {
        assert.equal(handoverCodeError(raw, false), "Kod doręczenia musi mieć 6 cyfr.");
        assert.equal(handoverCodeError(raw, true), "Kod doręczenia musi mieć 6 cyfr.");
    }
});

test("canQueueHandover needs signature and recipient name only when the code is required", () => {
    assert.equal(canQueueHandover(options, false), true);
    assert.equal(canQueueHandover(options, true), false);
    assert.equal(canQueueHandover({...options, signature: "<svg/>"}, true), false);
    assert.equal(canQueueHandover({...options, recipientName: "  "}, true), false);
    assert.equal(canQueueHandover({...options, signature: "<svg/>", recipientName: " "}, true), false);
    assert.equal(canQueueHandover({...options, signature: "<svg/>", recipientName: "Jan Kowalski"}, true), true);
});

test("the offline message asks for the signature and the recipient name", () => {
    assert.equal(HANDOVER_OFFLINE_MESSAGE, "Brak połączenia. Pobierz podpis i nazwisko odbiorcy, aby wydać przesyłkę bez sprawdzenia kodu.");
});

test("setHandoverCode changes only the matching shipment and removes an empty code", () => {
    const items = [item("A"), item("B", "111111")];
    assert.deepEqual(setHandoverCode(items, "A", "222222"), [item("A", "222222"), item("B", "111111")]);
    assert.deepEqual(setHandoverCode(items, "B", ""), [item("A"), item("B")]);
    assert.equal(items[0].handoverCode, undefined);
});

test("refused handovers stay on the list and handed over shipments leave it", () => {
    const sent = [item("A", "111111"), item("B", "222222"), item("C")];
    const response = result([
        {code: "A", success: true, message: null},
        {code: "B", success: false, message: "Handover code is required"},
        {code: "C", success: false, message: "Shipment not found"},
    ]);
    assert.deepEqual(keepRefusedHandovers([...sent, item("D")], sent, response), [item("B", "222222"), item("C"), item("D")]);
    assert.deepEqual(keptHandoverCodes(sent, response), ["B", "C"]);
});

test("a code the server called wrong or expired is cleared, other refusals keep it", () => {
    const sent = [item("A", "111111"), item("B", "222222"), item("C", "333333"), item("D", "444444")];
    const response = result([
        {code: "A", success: false, message: "Handover code is invalid"},
        {code: "B", success: false, message: "Handover code has expired"},
        {code: "C", success: false, message: "Handover code is locked after too many attempts"},
        {code: "D", success: false, message: "Handover code could not be checked, try again"},
    ]);
    assert.deepEqual(keepRefusedHandovers(sent, sent, response), [item("A"), item("B"), item("C", "333333"), item("D", "444444")]);
});

test("a code typed during the send is not cleared", () => {
    const sent = [item("A", "111111")];
    const response = result([{code: "A", success: false, message: "Handover code is invalid"}]);
    assert.deepEqual(keepRefusedHandovers([item("A", "999999")], sent, response), [item("A", "999999")]);
    assert.deepEqual(keepRefusedHandovers([item("A")], sent, response), [item("A")]);
});

test("a successful response drops every sent shipment, even without details", () => {
    const sent = [item("A", "111111"), item("B")];
    const ok = {...result([]), success: true};
    assert.deepEqual(keepRefusedHandovers([item("C"), ...sent], sent, ok), [item("C")]);
    assert.deepEqual(keptHandoverCodes(sent, ok), []);
});

test("a failed response keeps shipments without a detail", () => {
    const sent = [item("A", "111111"), item("B")];
    const response = {...result([{code: "A", success: true, message: null}]), success: false};
    assert.deepEqual(keepRefusedHandovers(sent, sent, response), [item("B")]);
    assert.deepEqual(keptHandoverCodes(sent, response), ["B"]);
});

test("codes are stripped from the items when the requirement is off", () => {
    const items = [item("A", "111111"), item("B")];
    assert.deepEqual(handoverItemsForSend(items, false), [item("A"), item("B")]);
    assert.deepEqual(handoverItemsForSend(items, true), items);
    assert.equal(items[0].handoverCode, "111111");
});

test("the signature is held only while the list holds nothing but the kept shipments", () => {
    assert.equal(signatureHeldForCorrection(["A"], ["A", "B"]), true);
    assert.equal(signatureHeldForCorrection(["A", "C"], ["A", "B"]), false);
    assert.equal(signatureHeldForCorrection([], ["A"]), false);
});

test("a persisted held state releases the signature when another shipment is added", () => {
    assert.deepEqual(settleHeldHandover(["A"], ["A", "B"]), {held: [], release: true});
    assert.deepEqual(settleHeldHandover(["A"], []), {held: [], release: true});
    assert.deepEqual(settleHeldHandover(["A", "B"], ["B"]), {held: ["A", "B"], release: false});
    assert.deepEqual(settleHeldHandover([], ["A"]), {held: [], release: false});
});

test("only a handover send changes the held shipments", () => {
    assert.deepEqual(heldAfterSend("COLLECT", ["A"], []), ["A"]);
    assert.deepEqual(heldAfterSend("RETURN", ["A"], ["B"]), ["A"]);
    assert.deepEqual(heldAfterSend("HANDOVER", ["A"], ["B"]), ["B"]);
    assert.deepEqual(heldAfterSend("HANDOVER", ["A"], []), []);
});
