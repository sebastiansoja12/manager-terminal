import assert from "node:assert/strict";
import {test} from "node:test";
import {allowedHandoverPlace, allowedHandoverPlaces, handoverCodeRequired, handoverConfirmationShown,
    handoverNoteRequired, handoverNoteShown, handoverPlaceOf, handoverSignatureRequired} from "./handoverPlace.ts";
import type {ScanOptions} from "./types.ts";

const options: ScanOptions = {supplierCode: "", rejectReason: "", returnToken: "", recipientName: "", signature: ""};

test("allowedHandoverPlaces always offers the recipient and adds only the places the operator allows", () => {
    assert.deepEqual(allowedHandoverPlaces(null), ["RECIPIENT"]);
    assert.deepEqual(allowedHandoverPlaces({allowNeighbourDelivery: false, allowSafePlaceDelivery: false}), ["RECIPIENT"]);
    assert.deepEqual(allowedHandoverPlaces({allowNeighbourDelivery: true, allowSafePlaceDelivery: false}), ["RECIPIENT", "NEIGHBOUR"]);
    assert.deepEqual(allowedHandoverPlaces({allowNeighbourDelivery: false, allowSafePlaceDelivery: true}), ["RECIPIENT", "SAFE_PLACE"]);
    assert.deepEqual(allowedHandoverPlaces({allowNeighbourDelivery: true, allowSafePlaceDelivery: true}), ["RECIPIENT", "NEIGHBOUR", "SAFE_PLACE"]);
});

test("handoverPlaceOf treats options without a place as a handover to the recipient", () => {
    assert.equal(handoverPlaceOf(options), "RECIPIENT");
    assert.equal(handoverPlaceOf({...options, handoverPlace: "SAFE_PLACE"}), "SAFE_PLACE");
});

test("allowedHandoverPlace falls back to the recipient when the operator no longer allows the chosen place", () => {
    assert.equal(allowedHandoverPlace({...options, handoverPlace: "NEIGHBOUR"}, ["RECIPIENT", "NEIGHBOUR"]), "NEIGHBOUR");
    assert.equal(allowedHandoverPlace({...options, handoverPlace: "NEIGHBOUR"}, ["RECIPIENT"]), "RECIPIENT");
});

test("handoverCodeRequired asks for the code only when handing over to the recipient", () => {
    assert.equal(handoverCodeRequired(true, "RECIPIENT"), true);
    assert.equal(handoverCodeRequired(true, "NEIGHBOUR"), false);
    assert.equal(handoverCodeRequired(true, "SAFE_PLACE"), false);
    assert.equal(handoverCodeRequired(false, "RECIPIENT"), false);
});

test("handoverSignatureRequired always needs the neighbour's signature and never one for a safe place", () => {
    assert.equal(handoverSignatureRequired("NEIGHBOUR", false), true);
    assert.equal(handoverSignatureRequired("SAFE_PLACE", true), false);
    assert.equal(handoverSignatureRequired("RECIPIENT", true), true);
    assert.equal(handoverSignatureRequired("RECIPIENT", false), false);
    assert.equal(handoverConfirmationShown("SAFE_PLACE"), false);
    assert.equal(handoverConfirmationShown("NEIGHBOUR"), true);
});

test("the courier describes a safe place and may leave a note about the neighbour, never about the recipient", () => {
    assert.equal(handoverNoteShown("RECIPIENT"), false);
    assert.equal(handoverNoteShown("NEIGHBOUR"), true);
    assert.equal(handoverNoteShown("SAFE_PLACE"), true);
    assert.equal(handoverNoteRequired("NEIGHBOUR"), false);
    assert.equal(handoverNoteRequired("SAFE_PLACE"), true);
});
