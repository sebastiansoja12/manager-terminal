import assert from "node:assert/strict";
import {test} from "node:test";
import {appendAttemptTemplate, DELIVERY_ATTEMPT_TEMPLATES, deliveryDraftIsEmpty, deliveryDraftKey, deliveryDraftPrefix, draftCommentStep, emptyDeliveryDraft, listDeliveryDrafts, readDeliveryDraft} from "./deliveryDraft.ts";
import type {DeliveryStep} from "./deliveries.ts";
const step = (stepNumber: number) => ({stepNumber}) as DeliveryStep;

test("restores attempt notes and a comment bound to step zero without changing its text", () => {
    const draft = {attemptStatus: "UNAVAILABLE", attemptComment: "Wejście zamknięte", stepComment: " Zadzwoniłem do klienta ", stepNumber: 0};
    assert.deepEqual(readDeliveryDraft(JSON.parse(JSON.stringify(draft))), draft);
});
test("rejects malformed and oversized local drafts", () => {
    for (const value of [null, {}, {...emptyDeliveryDraft(), attemptStatus: "DELIVERED"}, {...emptyDeliveryDraft(), stepNumber: -1},
        {...emptyDeliveryDraft(), stepNumber: 0.5}, {...emptyDeliveryDraft(), attemptComment: "a".repeat(501)}, {...emptyDeliveryDraft(), stepComment: []}]) {
        assert.deepEqual(readDeliveryDraft(value), emptyDeliveryDraft());
    }
});
test("does not move a saved comment to a newer step after a delivery refresh", () => {
    const draft = {...emptyDeliveryDraft(), stepComment: "Notatka do pierwszej próby", stepNumber: 0};
    assert.equal(draftCommentStep(draft, [step(0), step(1)])?.stepNumber, 0);
    assert.equal(draftCommentStep(draft, [step(1)]), null);
    assert.equal(draftCommentStep({...draft, stepNumber: null}, [step(1)]), null);
});
test("binds a new blank comment to the latest actual step and handles no steps", () => {
    assert.equal(draftCommentStep(emptyDeliveryDraft(), [step(2), step(0), step(1)])?.stepNumber, 2);
    assert.equal(draftCommentStep(emptyDeliveryDraft(), []), null);
});
test("treats a selected attempt or either note as draft work", () => {
    assert.equal(deliveryDraftIsEmpty(emptyDeliveryDraft()), true);
    assert.equal(deliveryDraftIsEmpty({...emptyDeliveryDraft(), attemptStatus: "DELIVERY"}), false);
    assert.equal(deliveryDraftIsEmpty({...emptyDeliveryDraft(), stepComment: "Call"}), false);
    assert.equal(deliveryDraftIsEmpty({...emptyDeliveryDraft(), attemptComment: "Call"}), false);
    assert.equal(deliveryDraftIsEmpty({...emptyDeliveryDraft(), attemptComment: "  "}), true);
});

test("draft discovery preserves scope boundaries, large IDs and note ordering", () => {
    const server = "https://manager.invalid/v1/api";
    const old = {...emptyDeliveryDraft(), attemptComment: "Older"};
    const latest = {...emptyDeliveryDraft(), stepComment: "Recent", stepNumber: 0, updatedAt: "2026-11-24T12:00:00Z"};
    const entries = [
        {key: deliveryDraftKey(server, "1", "6047483447382963523"), value: old},
        {key: deliveryDraftKey(server, "1", "recent"), value: latest},
        {key: deliveryDraftKey(server, "10", "other-operator"), value: latest},
        {key: deliveryDraftKey("https://other.invalid", "1", "other-server"), value: latest},
        {key: deliveryDraftKey(server, "1", "empty"), value: emptyDeliveryDraft()},
    ];
    const result = listDeliveryDrafts(entries, server, "1");
    assert.deepEqual(result.drafts.map((row) => row.deliveryId), ["recent", "6047483447382963523"]);
    assert.equal(result.invalidCount, 0);
    assert.equal(entries[0].key.startsWith(deliveryDraftPrefix(server, "1")), true);
    assert.equal(entries[2].key.startsWith(deliveryDraftPrefix(server, "1")), false);
    assert.deepEqual(readDeliveryDraft(latest), latest);
});
test("unreadable saved notes are counted instead of being silently treated as empty", () => {
    const server = "server";
    const result = listDeliveryDrafts([
        {key: deliveryDraftKey(server, 1, "invalid-json"), value: undefined},
        {key: deliveryDraftKey(server, 1, "invalid-fields"), value: {text: "Still on disk"}},
        {key: deliveryDraftPrefix(server, 1) + "broken", value: emptyDeliveryDraft()},
    ], server, 1);
    assert.equal(result.invalidCount, 3);
    assert.equal(result.drafts.length, 0);
});

test("attempt templates append without replacing the operator note, duplicating a line or exceeding the backend limit", () => {
    const template = DELIVERY_ATTEMPT_TEMPLATES[0];
    const text = appendAttemptTemplate("Własny opis  ", template);
    assert.equal(text, `Własny opis\n${template}`);
    assert.equal(appendAttemptTemplate(text, template), text);
    assert.equal(appendAttemptTemplate(`${template}\r\nInny opis`, ` ${template} `), `${template}\r\nInny opis`);
    assert.equal(appendAttemptTemplate("", template), template);
    assert.equal(appendAttemptTemplate("Nie zmieniaj", " "), "Nie zmieniaj");
    assert.equal(appendAttemptTemplate("a".repeat(498), "b").length, 500);
    assert.throws(() => appendAttemptTemplate("a".repeat(499), "b"), /500/);
});
