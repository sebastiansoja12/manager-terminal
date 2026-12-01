import assert from "node:assert/strict";
import {test} from "node:test";
import {formatPalletWeight, loadPalletContents, loadPalletManifest, palletCheckReport, palletCheckSummary, readPalletCheckDraft, readPalletManifestCache} from "./pallet.ts";
import type {PalletDetails, PalletManifest} from "./pallet.ts";
import type {ShipmentLookupDetails} from "./shipmentLookup.ts";

const pallet = (ids: (string | number)[] = ["1", "2"]): PalletDetails => ({
    palletId: "pallet-1", trackingNumber: "PAL-1", palletStatus: "CREATED", shipmentIds: ids,
    sealNumber: "SEAL-1", loadable: true, loadBlockReason: null,
});
const shipment = (number: string) => ({shipment: {trackingNumber: {value: number}}}) as ShipmentLookupDetails;
const manifest: PalletManifest = {pallet: pallet(), trackingNumbers: ["PKG-1", "PKG-2"]};

test("compares distinct scans and identifies missing and extra parcels", () => {
    assert.deepEqual(palletCheckSummary(manifest, ["PKG-1", "PKG-1", "OTHER"]), {
        matched: 1, missing: ["PKG-2"], extra: ["OTHER"], ready: false,
    });
    assert.equal(palletCheckSummary(manifest, ["PKG-2", "PKG-1"]).ready, true);
    assert.equal(palletCheckSummary(manifest, ["PKG-1", "PKG-2", "OTHER"]).ready, false);
});

test("an empty pallet cannot receive a positive contents check", () => {
    assert.equal(palletCheckSummary({pallet: pallet([]), trackingNumbers: []}, []).ready, false);
});

test("loads every parcel with bounded concurrency and preserves large identifiers exactly", async () => {
    const ids = ["6047483447382963523", ...Array.from({length: 24}, (_, i) => String(i + 1))];
    let active = 0;
    let peak = 0;
    const requested: string[] = [];
    const loaded = await loadPalletManifest({
        palletByTrackingNumber: async (code) => { assert.equal(code, "PAL-1"); return pallet([...ids, ids[0]]); },
        shipmentById: async (id) => {
            requested.push(id); active++; peak = Math.max(peak, active);
            await Promise.resolve(); active--;
            return shipment(` pkg-${id} `);
        },
    }, "PAL-1");
    assert.equal(loaded.trackingNumbers.length, ids.length);
    assert.deepEqual(requested, ids);
    assert.equal(loaded.trackingNumbers[0], "PKG-6047483447382963523");
    assert.equal(peak, 10);
});

test("does not silently omit a parcel that cannot be read", async () => {
    await assert.rejects(loadPalletManifest({
        palletByTrackingNumber: async () => pallet(),
        shipmentById: async (id) => { if (id === "2") { throw new Error("Forbidden"); } return shipment("PKG-1"); },
    }, "PAL-1"), /Forbidden/);
});

test("rejects incomplete responses, invalid identifiers and duplicate parcel numbers", async () => {
    for (const invalid of [{...pallet(), shipmentIds: null}, pallet(["0"]), pallet(["9223372036854775808"]), pallet([9007199254740992])]) {
        await assert.rejects(loadPalletManifest({
            palletByTrackingNumber: async () => invalid as PalletDetails,
            shipmentById: async () => assert.fail("Do not request invalid IDs"),
        }, "PAL-1"));
    }
    await assert.rejects(loadPalletManifest({palletByTrackingNumber: async () => pallet(), shipmentById: async () => shipment("SAME")}, "PAL-1"), /powtórzone/);
    await assert.rejects(loadPalletManifest({palletByTrackingNumber: async () => pallet(), shipmentById: async () => shipment("")}, "PAL-1"), /numeru/);
});

test("restores only valid saved scans and removes duplicates and whitespace", () => {
    assert.deepEqual(readPalletCheckDraft({palletCode: " pal-1 ", codes: [" pkg-1 ", "PKG-1", " ", "p kg-2"]}), {
        palletCode: "PAL-1", codes: ["PKG-1", "PKG-2"],
    });
    assert.deepEqual(readPalletCheckDraft(null), {palletCode: "", codes: []});
    assert.deepEqual(readPalletCheckDraft({palletCode: "", codes: []}), {palletCode: "", codes: []});
    for (const invalid of [{}, {palletCode: "PAL-1", codes: [23]}, {palletCode: "", codes: ["PKG-1"]}]) {
        assert.throws(() => readPalletCheckDraft(invalid), /Nie nadpisano/);
    }
});

test("restores only a same-day complete manifest for the requested pallet and removes unrelated metadata", () => {
    const now = new Date(2026, 10, 24, 12);
    const savedAt = new Date(2026, 10, 24, 8).toISOString();
    const source = {...manifest, pallet: {...manifest.pallet, carrier: {carrierName: "PRIVATE", driverName: "PRIVATE_NAME", driverPhone: "PRIVATE_PHONE", vehicleRegistrationNumber: null, trailerRegistrationNumber: null}}};
    const restored = readPalletManifestCache({manifest: source, savedAt}, " pal-1 ", now)!;
    assert.deepEqual(restored.manifest, manifest);
    assert.doesNotMatch(JSON.stringify(restored), /PRIVATE|carrier/);
    assert.equal(readPalletManifestCache({manifest, savedAt}, "PAL-2", now), null);
    assert.equal(readPalletManifestCache({manifest, savedAt: new Date(2026, 10, 23, 23).toISOString()}, "PAL-1", now), null);
    assert.equal(readPalletManifestCache({manifest, savedAt: new Date(2026, 10, 24, 13).toISOString()}, "PAL-1", now), null);
});

test("rejects incomplete or malformed offline pallet lists rather than confirming a partial check", () => {
    const now = new Date(2026, 10, 24, 12);
    const savedAt = new Date(2026, 10, 24, 8).toISOString();
    for (const invalid of [null, {}, {manifest, savedAt: "bad"},
        {manifest: {...manifest, trackingNumbers: ["PKG-1"]}, savedAt},
        {manifest: {...manifest, trackingNumbers: ["PKG-1", "PKG-1"]}, savedAt},
        {manifest: {...manifest, trackingNumbers: ["PKG-1", 2]}, savedAt},
        {manifest: {...manifest, pallet: {...manifest.pallet, loadable: "yes"}}, savedAt},
        {manifest: {...manifest, pallet: {...manifest.pallet, shipmentIds: [Number.MAX_SAFE_INTEGER + 1, 2]}}, savedAt},
    ]) { assert.equal(readPalletManifestCache(invalid, "PAL-1", now), null); }
});

test("refreshing the manifest exposes parcels added or removed during the check", () => {
    const scanned = ["PKG-1", "PKG-2"];
    assert.equal(palletCheckSummary(manifest, scanned).ready, true);
    assert.deepEqual(palletCheckSummary({...manifest, trackingNumbers: ["PKG-1", "PKG-3"]}, scanned), {
        matched: 1, missing: ["PKG-3"], extra: ["PKG-2"], ready: false,
    });
});

test("keeps unreadable parcels in the pallet overview and bounds concurrent lookups", async () => {
    const ids = Array.from({length: 21}, (_, index) => String(index + 1));
    let active = 0;
    let peak = 0;
    const rows = await loadPalletContents({shipmentById: async (id) => {
        peak = Math.max(peak, ++active); await Promise.resolve(); active--;
        if (id === "2") { throw new Error("Forbidden"); }
        if (id === "3") { return shipment(""); }
        return shipment(`PKG-${id}`);
    }}, pallet(ids));
    assert.equal(rows.length, 21);
    assert.deepEqual(rows[1], {shipmentId: "2", trackingNumber: null, error: "Forbidden"});
    assert.match(rows[2].error!, /numeru/);
    assert.equal(rows[20].trackingNumber, "PKG-21");
    assert.equal(peak, 10);
});
test("does not request invalid pallet contents and preserves exact large IDs", async () => {
    await assert.rejects(loadPalletContents({shipmentById: async () => assert.fail("Invalid ID")}, pallet(["bad"])));
    const rows = await loadPalletContents({shipmentById: async (id) => shipment(`PKG-${id}`)}, pallet(["6047483447382963523"]));
    assert.equal(rows[0].shipmentId, "6047483447382963523");
    assert.equal(rows[0].trackingNumber, "PKG-6047483447382963523");
});
test("formats pallet mass with its actual unit and preserves zero", () => {
    assert.equal(formatPalletWeight("12.125", "kg"), "12,125 kg");
    assert.equal(formatPalletWeight(0, "kg"), "0 kg");
    assert.equal(formatPalletWeight(1.5, "t"), "1,5 t");
    assert.equal(formatPalletWeight(12, null), "12");
    for (const invalid of [undefined, null, -1, "invalid", Infinity]) { assert.equal(formatPalletWeight(invalid, "kg"), null); }
});

test("reports pallet mismatches and blocks a stale positive confirmation", () => {
    const report = palletCheckReport(manifest, ["PKG-1", "OTHER"], {loadedAt: "08:30", verifiedAt: "09:00"});
    assert.match(report, /Paleta: PAL-1/);
    assert.match(report, /Plomba: SEAL-1/);
    assert.match(report, /Brakujące: 1\n- PKG-2/);
    assert.match(report, /Spoza listy palety: 1\n- OTHER/);
    assert.match(report, /brak aktualnego potwierdzenia/);
    assert.match(palletCheckReport(manifest, ["PKG-1", "PKG-2"], {loadedAt: "08:30", verifiedAt: "09:00"}), /Potwierdzenie online: 09:00/);
    const offline = palletCheckReport(manifest, ["PKG-1", "PKG-2"], {loadedAt: "08:30", verifiedAt: "09:00", cached: true});
    assert.match(offline, /Potwierdzenie online: brak aktualnego potwierdzenia/);
    assert.match(offline, /Źródło: zapisana lista offline/);
});
