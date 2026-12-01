import assert from "node:assert/strict";
import {test} from "node:test";
import {addressNoteKey, addressNotePrefix, buildAddressNote, filterAddressNotes, listAddressNotes, noteAddressFromParam, persistAddressNote, readAddressNote, readNoteAddress} from "./addressNotes.ts";

const address = {street: "Łąkowa 12/4", postalCode: "00-001", city: "Warszawa", countryCode: "PL"};
const time = "2026-11-24T10:00:00Z";
const record = () => buildAddressNote(address, "Wejście od podwórka", time)!;

test("address identity tolerates case and spacing while keeping apartments, postcode and country separate", () => {
    const key = addressNoteKey("server", 12, address);
    assert.equal(key, addressNoteKey("server", "12", {...address, street: "  łĄkowa  12/4  ", city: "warszawa", countryCode: "pl"}));
    for (const changed of [{street: "Łąkowa 12/5"}, {postalCode: "00-002"}, {countryCode: null}, {countryCode: "DE"}]) {
        assert.notEqual(key, addressNoteKey("server", 12, {...address, ...changed}));
    }
    assert.notEqual(key, addressNoteKey("server-2", 12, address));
    assert.notEqual(key, addressNoteKey("server", 123, address));
});
test("unknown, partial or malformed destinations never become address note targets", () => {
    for (const value of [undefined, null, [], {street: "12"}, {...address, city: " "}, {...address, street: "Łąkowa\n12"}, {...address, street: "a".repeat(301)}]) {
        assert.equal(readNoteAddress(value), null);
    }
    assert.equal(noteAddressFromParam("{}"), null);
    assert.equal(noteAddressFromParam([JSON.stringify(address)]), null);
    assert.equal(noteAddressFromParam("not json"), null);
    assert.deepEqual(noteAddressFromParam(JSON.stringify(address)), address);
});
test("notes enforce size, timestamp and exact address on reads without pretending damaged data is empty", () => {
    assert.equal(readAddressNote(null), null);
    assert.equal(buildAddressNote(address, " \n "), null);
    assert.equal(buildAddressNote(address, "a".repeat(1000), time)?.text.length, 1000);
    assert.throws(() => buildAddressNote(address, "a".repeat(1001), time));
    for (const value of [undefined, {}, {...record(), text: ""}, {...record(), updatedAt: "bad"}, {...record(), text: 2}]) {
        assert.throws(() => readAddressNote(value));
    }
    assert.throws(() => readAddressNote(record(), {...address, street: "Inna 1"}));
});
test("the offline index isolates owners and servers, counts damaged own records and sorts newest first", () => {
    const older = record();
    const newer = buildAddressNote({...address, street: "Lipowa 8"}, "Recepcja", "2026-11-24T11:00:00Z")!;
    const key = addressNoteKey("api", 12, address);
    const entries = [
        {key, value: older}, {key: addressNoteKey("api", 12, newer.address), value: newer},
        {key: addressNoteKey("api", 123, address), value: record()}, {key: addressNoteKey("other", 12, address), value: {}},
        {key: `${addressNotePrefix("api", 12)}bad`, value: {}},
        {key: addressNoteKey("api", 12, {...address, street: "Other 8"}), value: older},
    ];
    const result = listAddressNotes(entries, "api", 12);
    assert.deepEqual(result.notes, [newer, older]);
    assert.equal(result.invalidCount, 2);
    assert.deepEqual(filterAddressNotes(result.notes, "LAKOWA podworka"), [older]);
    assert.deepEqual(filterAddressNotes(result.notes, "Lipowa recepcja"), [newer]);
    assert.deepEqual(filterAddressNotes(result.notes, "Lipowa podworka"), []);
});
test("saving checks the current record before writing and keeps an immutable text and destination snapshot", async () => {
    const target = {...address}; const previous = record();
    let release!: (value: unknown) => void; let written: unknown;
    const pending = persistAddressNote(target, "Nowe wejście", previous, {read: () => new Promise((resolve) => { release = resolve; }), write: async (value) => { written = value; }}, time);
    assert.equal(written, undefined);
    target.street = "Different 9";
    release(previous);
    assert.deepEqual(await pending, {...previous, text: "Nowe wejście"});
    assert.deepEqual(written, {...previous, text: "Nowe wejście"});
});
test("read failure, damaged records or changes made in another editor prevent both overwrite and deletion", async () => {
    for (const text of ["Nowa notatka", ""]) {
        for (const read of [async () => { throw new Error("storage read failed"); }, async () => undefined, async () => ({...record(), text: "Zmieniono w innym oknie"})]) {
            let writes = 0;
            await assert.rejects(persistAddressNote(address, text, record(), {read, write: async () => { writes++; }}, time));
            assert.equal(writes, 0);
        }
    }
});
test("a failed write is reported and the original saved note is preserved; explicit empty text removes only after a matching read", async () => {
    const previous = record();
    await assert.rejects(persistAddressNote(address, "Nowy tekst", previous, {read: async () => previous, write: async () => { throw new Error("storage full"); }}, time), /storage full/);
    assert.equal(previous.text, "Wejście od podwórka");
    let stored: unknown = previous;
    const result = await persistAddressNote(address, "", previous, {read: async () => stored, write: async (next) => { stored = next; }}, time);
    assert.equal(result, null); assert.equal(stored, null);
});
