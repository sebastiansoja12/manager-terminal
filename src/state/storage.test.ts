import assert from "node:assert/strict";
import {registerHooks} from "node:module";
import {beforeEach, test} from "node:test";

const values = new Map<string, string>();
let failWrite = false;
let failRead = false;
let fetchedKeys: string[] = [];
const storage = {
    getItem: async (key: string) => { if (failRead) { throw new Error("Storage unavailable"); } return values.get(key) ?? null; },
    setItem: async (key: string, value: string) => {
        if (failWrite) { throw new Error("Storage full"); }
        values.set(key, value);
    },
    removeItem: async (key: string) => {
        if (failWrite) { throw new Error("Storage unavailable"); }
        values.delete(key);
    },
    getAllKeys: async () => { if (failRead) { throw new Error("Storage unavailable"); } return [...values.keys()]; },
    multiGet: async (keys: string[]) => { fetchedKeys.push(...keys); return keys.map((key) => [key, values.get(key) ?? null]); },
};
Object.assign(globalThis, {__terminalStorageTest: storage});
const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
        if (["@react-native-async-storage/async-storage", "expo-secure-store", "react-native"].includes(specifier)) {
            return {url: `test:${specifier}`, shortCircuit: true};
        }
        return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
        const stubs: Record<string, string> = {
            "test:@react-native-async-storage/async-storage": "export default globalThis.__terminalStorageTest;",
            "test:react-native": 'export const Platform = {OS: "web"};',
            "test:expo-secure-store": "export const getItemAsync = async () => null; export const setItemAsync = async () => {}; export const deleteItemAsync = async () => {};",
        };
        return url in stubs ? {format: "module", source: stubs[url], shortCircuit: true} : nextLoad(url, context);
    },
});
const {readJson, readJsonEntries, writeJson} = await import("./storage.ts");
hooks.deregister();
Reflect.deleteProperty(globalThis, "__terminalStorageTest");
const {incidentCommentDraftIsEmpty, incidentCommentDraftKey, readIncidentCommentDraft, sendIncidentCommentDraft} = await import("../terminal/incidents.ts");

const {addressNoteKey, buildAddressNote, persistAddressNote, readAddressNote} = await import("../terminal/addressNotes.ts");

const {announcementReadsKey, readAnnouncements, readAnnouncementReads, toggleAnnouncementRead} = await import("../terminal/announcements.ts");

beforeEach(() => { values.clear(); failWrite = false; failRead = false; fetchedKeys = []; });

test("persists JSON snapshots and restores their complete data", async () => {
    const snapshot = {savedAt: "2026-11-24T10:00:00Z", parcels: [{deliveryId: "9223372036854775807", telephoneNumber: "+48123456789"}]};
    await writeJson("route", snapshot, true);
    assert.deepEqual(await readJson("route", null), snapshot);
});

test("required writes report storage errors while existing optional writes remain compatible", async () => {
    failWrite = true;
    await assert.rejects(writeJson("route", {parcels: []}, true), /Storage full/);
    await assert.doesNotReject(writeJson("legacy", []));
    assert.equal(values.size, 0);
});

test("required deletions report failure instead of pretending a cached snapshot was removed", async () => {
    await writeJson("route", {parcels: []}, true);
    failWrite = true;
    await assert.rejects(writeJson("route", null, true), /Storage unavailable/);
    assert.notEqual(await readJson("route", null), null);
});

test("corrupted or missing JSON falls back without creating a fake snapshot", async () => {
    values.set("route", "{invalid");
    assert.equal(await readJson("route", null), null);
    assert.deepEqual(await readJson("order", []), []);
});

test("required reads distinguish missing data from corruption and unavailable storage", async () => {
    assert.deepEqual(await readJson("scans", [], true), []);
    values.set("scans", "{invalid");
    await assert.rejects(readJson("scans", [], true), SyntaxError);
    assert.equal(values.get("scans"), "{invalid");
    failRead = true;
    await assert.rejects(readJson("scans", [], true), /Storage unavailable/);
    assert.deepEqual(await readJson("legacy", []), []);
});

test("scoped entry reads never fetch unrelated users or credential values", async () => {
    values.set('draft.["server","1","A"]', '{"text":"Own"}');
    values.set('draft.["server","10","B"]', '{"text":"Other operator"}');
    values.set("secret.pairKey", "PRIVATE_SECRET");
    values.set('draft.["server","1","bad"]', "{bad");
    const result = await readJsonEntries('draft.["server","1",');
    assert.equal(result.length, 2);
    assert.deepEqual(result[0].value, {text: "Own"});
    assert.equal(result[1].value, undefined);
    assert.deepEqual(fetchedKeys, ['draft.["server","1","A"]', 'draft.["server","1","bad"]']);
});
test("entry discovery reports storage failures rather than claiming there are no notes", async () => {
    failRead = true;
    await assert.rejects(readJsonEntries("draft."), /Storage unavailable/);
});

test("acknowledged comments keep their durable review marker when native draft deletion fails", async () => {
    const key = incidentCommentDraftKey("https://server", "7", "9223372036854775807");
    let posts = 0;
    const result = await sendIncidentCommentDraft({text: "Checked on site", reviewRequired: false, updatedAt: null}, {
        persist: (draft) => writeJson(key, incidentCommentDraftIsEmpty(draft) ? null : draft, true),
        send: async (text) => {
            assert.equal(text, "Checked on site");
            const checkpoint = readIncidentCommentDraft(await readJson(key, null, true));
            assert.equal(checkpoint.reviewRequired, true);
            posts++; failWrite = true;
        },
    });
    assert.deepEqual(result, {cleared: false});
    assert.equal(posts, 1);
    const restored = readIncidentCommentDraft(await readJson(key, null, true));
    assert.equal(restored.text, "Checked on site"); assert.equal(restored.reviewRequired, true);
    await assert.rejects(sendIncidentCommentDraft(restored, {persist: async () => assert.fail("Review before changing the checkpoint"), send: async () => { posts++; }}), /sprawdź historię/);
    assert.equal(posts, 1);
});

test("address notes survive reload and a native write failure leaves the previous instructions intact", async () => {
    const address = {street: "Długa 4", city: "Kraków", postalCode: "30-001", countryCode: "PL"};
    const key = addressNoteKey("server", 12, address);
    const previous = buildAddressNote(address, "Wejście A")!;
    await writeJson(key, previous, true);
    const storage = {read: () => readJson(key, null, true), write: (note: unknown) => writeJson(key, note, true)};
    failWrite = true;
    await assert.rejects(persistAddressNote(address, "Wejście B", previous, storage), /Storage full/);
    assert.deepEqual(readAddressNote(await readJson(key, null, true), address), previous);
    failWrite = false;
    const next = await persistAddressNote(address, "Wejście B", previous, storage);
    assert.deepEqual(readAddressNote(await readJson(key, null, true), address), next);
    assert.equal(next?.text, "Wejście B");
});
test("native corruption is not replaced by a new address note and failed deletion does not claim success", async () => {
    const address = {street: "Długa 4", city: "Kraków", postalCode: null, countryCode: "PL"};
    const key = addressNoteKey("server", 12, address);
    const storage = {read: () => readJson(key, null, true), write: (note: unknown) => writeJson(key, note, true)};
    values.set(key, "{broken");
    await assert.rejects(persistAddressNote(address, "Nowa", null, storage), SyntaxError);
    assert.equal(values.get(key), "{broken");
    const previous = buildAddressNote(address, "Recepcja")!;
    await writeJson(key, previous, true); failWrite = true;
    await assert.rejects(persistAddressNote(address, "", previous, storage), /Storage unavailable/);
    assert.deepEqual(await readJson(key, null, true), previous);
});

test("announcement read markers persist only exact version metadata and remain unread when native save fails", async () => {
    const notice = readAnnouncements([{id: "9223372036854775807", title: null, message: "Private announcement body", severity: "CRITICAL", validFrom: null, validTo: null, updatedAt: "2026-11-24T12:00:00.123456789Z"}])[0];
    const key = announcementReadsKey("api", 12);
    const next = toggleAnnouncementRead([notice], {}, notice);
    failWrite = true;
    await assert.rejects(writeJson(key, next, true), /Storage full/);
    assert.deepEqual(readAnnouncementReads(await readJson(key, {}, true)), {});
    failWrite = false;
    await writeJson(key, next, true);
    assert.deepEqual(readAnnouncementReads(await readJson(key, {}, true)), next);
    assert.ok(!values.get(key)?.includes(notice.message));
    assert.ok(!values.get(key)?.includes("CRITICAL"));
});


test("empty-note decisions survive a failed native cleanup and restart with their review marker", async () => {
    const key = incidentCommentDraftKey("server", "7", "1");
    const result = await sendIncidentCommentDraft({text: "", reviewRequired: false, updatedAt: null, action: {kind: "RESOLVE", resolution: "FOUND"}}, {
        persist: (draft) => writeJson(key, incidentCommentDraftIsEmpty(draft) ? null : draft, true),
        send: async (_text, action) => { assert.deepEqual(action, {kind: "RESOLVE", resolution: "FOUND"}); failWrite = true; },
    });
    assert.deepEqual(result, {cleared: false});
    const restored = readIncidentCommentDraft(await readJson(key, null, true));
    assert.deepEqual(restored.action, {kind: "RESOLVE", resolution: "FOUND"});
    assert.equal(restored.reviewRequired, true);
    await assert.rejects(sendIncidentCommentDraft(restored, {persist: async () => assert.fail("Review first"), send: async () => assert.fail("No replay")}), /sprawdź historię/);
});
