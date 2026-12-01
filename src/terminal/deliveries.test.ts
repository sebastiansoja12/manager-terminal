import assert from "node:assert/strict";
import {test} from "node:test";
import {attemptsLabel, checkCachedLoadScan, checkLoadScan, deliveriesForPickupPoint, deliveriesForTab, deliveryAttention, deliveryAttentionReport, deliveryListReport, deliveryTone, filterDeliveries, filterLoadCheckLists, isOpen, isOverdue, latestStep, loadAssignedDeliveries, loadCheckReport, loadCheckSummary, loadCourierRoute, loadDeliveryRouteParcel, loadManifest, loadOpenAssignedDeliveries, readLoadCheckCodes, readLoadManifestCache, statusLabel} from "./deliveries.ts";
import type {Delivery, DeliveryStep, LoadManifest, LoadScan} from "./deliveries.ts";
import type {ShipmentLookupDetails} from "./shipmentLookup.ts";
import type {PickupPoint} from "./pickupPoints.ts";

test("restores exact load scan codes but refuses to replace unreadable saved work with an empty list", () => {
    assert.deepEqual(readLoadCheckCodes([" pkg-1 ", "PKG-1", " p kg-2 ", " ", "9223372036854775807"]), ["PKG-1", "PKG-2", "9223372036854775807"]);
    assert.deepEqual(readLoadCheckCodes([]), []);
    for (const malformed of [null, {}, "PKG-1", ["PKG-1", 23], [null]]) {
        assert.throws(() => readLoadCheckCodes(malformed), /nieczytelna/);
    }
});

test("searches complete load lists without turning stale matches or errors into confirmed scans", () => {
    const manifest: LoadManifest = {supplierId: "7", parcels: [
        {deliveryId: "1", trackingNumber: "PKG-1", recipient: "Łucja Żółć", address: "Długa 1, Łódź"},
        {deliveryId: "2", trackingNumber: "PKG-2", recipient: "Anna", address: null},
    ]};
    const scans: LoadScan[] = [
        {code: "PKG-2", status: "MATCHED", message: "OK"},
        {code: "OLD", status: "MATCHED", message: "Zgodna z poprzednią listą"},
        {code: "FOREIGN", status: "FOREIGN", message: "Paczka innego kuriera"},
        {code: "ERROR", status: "ERROR", message: "Nie odczytano"},
    ];
    const all = filterLoadCheckLists(manifest, scans, " ");
    assert.deepEqual(all.missing.map((parcel) => parcel.trackingNumber), ["PKG-1"]);
    assert.deepEqual(all.matched.map((scan) => scan.code), ["PKG-2"]);
    assert.deepEqual(all.unexpected.map((scan) => scan.code), ["OLD", "FOREIGN", "ERROR"]);
    assert.equal(filterLoadCheckLists(manifest, scans, "lucja lodz").missing[0], manifest.parcels[0]);
    assert.equal(filterLoadCheckLists(manifest, scans, "innego kuriera").unexpected[0], scans[2]);
    assert.equal(filterLoadCheckLists(manifest, scans, "pkg-2").matched[0], scans[0]);
    assert.deepEqual(filterLoadCheckLists(manifest, scans, "not-found"), {missing: [], unexpected: [], matched: []});
    assert.equal(loadCheckSummary(manifest, scans).ready, false);
});

const step = (stepNumber: number, outcome: DeliveryStep["outcome"]): DeliveryStep => ({
    stepNumber, attemptedAt: "2026-10-23T08:00:00", outcome, deliveryStatus: null, userId: null, comment: null, failureReason: null,
});

const delivery = (id: string, overrides: Partial<Delivery> = {}): Delivery => ({
    id,
    targetType: "SHIPMENT",
    targetId: id,
    shipmentId: id,
    type: "OUTBOUND",
    deliveryStatus: "DELIVERY",
    lifecycleStatus: "MODIFIED",
    method: "COURIER",
    supplierId: "7",
    signatureRequired: false,
    instructions: null,
    createdAt: "2026-10-22T08:00:00",
    plannedAt: null,
    deliveredAt: null,
    attemptLimit: 3,
    steps: [],
    ...overrides,
});

test("treats delivered, completed and canceled deliveries as done", () => {
    assert.equal(isOpen(delivery("1")), true);
    assert.equal(isOpen(delivery("2", {deliveryStatus: "DELIVERED"})), false);
    assert.equal(isOpen(delivery("3", {lifecycleStatus: "COMPLETED"})), false);
    assert.equal(isOpen(delivery("4", {lifecycleStatus: "CANCELED"})), false);
});

test("orders open deliveries by plan, then by creation; done newest first", () => {
    const list = [
        delivery("late", {createdAt: "2026-10-22T10:00:00"}),
        delivery("early", {createdAt: "2026-10-21T10:00:00"}),
        delivery("planned", {plannedAt: "2026-10-23T14:00:00", createdAt: "2026-10-23T07:00:00"}),
        delivery("doneOld", {deliveryStatus: "DELIVERED", deliveredAt: "2026-10-20T10:00:00"}),
        delivery("doneNew", {lifecycleStatus: "COMPLETED", deliveredAt: "2026-10-22T10:00:00"}),
    ];
    assert.deepEqual(deliveriesForTab(list, "OPEN").map((entry) => entry.id), ["planned", "early", "late"]);
    assert.deepEqual(deliveriesForTab(list, "DONE").map((entry) => entry.id), ["doneNew", "doneOld"]);
});

test("counts failed attempts against the limit", () => {
    assert.equal(attemptsLabel(delivery("1")), null);
    assert.equal(attemptsLabel(delivery("2", {steps: [step(0, "IN_PROGRESS"), step(1, "FAILED")]})), "Nieudane próby: 1/3");
    assert.equal(attemptsLabel(delivery("3", {attemptLimit: 0, steps: [step(0, "FAILED")]})), "Nieudane próby: 1");
});

test("finds the latest step by number", () => {
    assert.equal(latestStep(delivery("1")), null);
    assert.equal(latestStep(delivery("2", {steps: [step(2, null), step(0, null), step(1, null)]}))?.stepNumber, 2);
});

test("picks a tone for the delivery state", () => {
    assert.equal(deliveryTone(delivery("1")), "info");
    assert.equal(deliveryTone(delivery("2", {steps: [step(0, "FAILED")]})), "warning");
    assert.equal(deliveryTone(delivery("3", {deliveryStatus: "REJECTED"})), "danger");
    assert.equal(deliveryTone(delivery("4", {deliveryStatus: "DELIVERED"})), "success");
    assert.equal(deliveryTone(delivery("5", {lifecycleStatus: "CANCELED"})), "neutral");
});

test("flags open deliveries past their planned time", () => {
    const now = new Date("2026-10-23T12:00:00");
    assert.equal(isOverdue(delivery("1", {plannedAt: "2026-10-23T10:00:00"}), now), true);
    assert.equal(isOverdue(delivery("2", {plannedAt: "2026-10-23T14:00:00"}), now), false);
    assert.equal(isOverdue(delivery("3", {plannedAt: "2026-10-23T10:00:00", deliveryStatus: "DELIVERED"}), now), false);
});

test("labels statuses with a fallback", () => {
    assert.equal(statusLabel("UNAVAILABLE"), "Odbiorca niedostępny");
    assert.equal(statusLabel("NEW_STATUS"), "NEW_STATUS");
    assert.equal(statusLabel(null), "Brak statusu");
});

const shipment = (trackingNumber: string): ShipmentLookupDetails => ({
    shipment: {
        trackingNumber: {value: trackingNumber}, shipmentStatus: "ACCEPTED",
        sender: {firstName: null, lastName: null, email: null, telephoneNumber: null, city: null, postalCode: null, street: null},
        recipient: {firstName: "Anna", lastName: "Kowalska", email: null, telephoneNumber: null, city: "Kraków", postalCode: "30-001", street: "Długa 1"},
    },
    routeLog: null,
});

const loadClient = (deliveries: Delivery[] = []) => ({
    myConfiguration: async () => ({supplierId: "7" as number | string}),
    supplierDeliveries: async (_supplierId: number | string, limit: number, offset: number) => deliveries.slice(offset, offset + limit),
    shipmentById: async (id: string) => shipment(`PKG-${id}`),
    delivery: async (id: string) => delivery(id),
    deliveryByTrackingNumber: async (_code: string) => delivery("other", {supplierId: "8"}),
});

const manifest: LoadManifest = {supplierId: "7", parcels: [
    {deliveryId: "1", trackingNumber: "PKG-1", recipient: "Anna", address: "Kraków"},
    {deliveryId: "2", trackingNumber: "PKG-2", recipient: "Jan", address: "Warszawa"},
]};
const matched = (code: string): LoadScan => ({code, status: "MATCHED", message: "OK"});

test("loads every delivery page instead of truncating the loading list", async () => {
    const client = loadClient(Array.from({length: 201}, (_, index) => delivery(String(index))));
    const offsets: number[] = [];
    const getPage = client.supplierDeliveries;
    client.supplierDeliveries = async (supplierId, limit, offset) => {
        assert.equal(supplierId, "7");
        assert.equal(limit, 100);
        offsets.push(offset);
        return getPage(supplierId, limit, offset);
    };
    const result = await loadManifest(client);
    assert.deepEqual(offsets, [0, 100, 200]);
    assert.equal(result.parcels.length, 201);
    assert.equal(result.parcels[200].trackingNumber, "PKG-200");
    assert.equal(result.parcels[0].recipient, "Anna Kowalska");
});

test("checks the final empty page when the delivery count is a page multiple", async () => {
    const client = loadClient(Array.from({length: 100}, (_, index) => delivery(String(index))));
    const offsets: number[] = [];
    const getPage = client.supplierDeliveries;
    client.supplierDeliveries = async (supplierId, limit, offset) => {
        offsets.push(offset);
        return getPage(supplierId, limit, offset);
    };
    assert.equal((await loadManifest(client)).parcels.length, 100);
    assert.deepEqual(offsets, [0, 100]);
});

test("loads only own open parcel deliveries and counts repeated shipments once", async () => {
    const client = loadClient([
        delivery("1"), delivery("duplicate", {shipmentId: "1"}),
        delivery("completed", {lifecycleStatus: "COMPLETED"}),
        delivery("canceled", {lifecycleStatus: "CANCELED"}),
        delivery("delivered", {deliveryStatus: "DELIVERED"}),
        delivery("pallet", {targetType: "PALLET", shipmentId: null}),
        delivery("foreign", {supplierId: "8"}), delivery("unassigned", {supplierId: null}),
    ]);
    assert.deepEqual((await loadManifest(client)).parcels.map((parcel) => parcel.trackingNumber), ["PKG-1"]);
});

test("does not produce a partial manifest when a shipment or delivery page cannot be fetched", async () => {
    const client = loadClient([delivery("1"), delivery("2")]);
    client.shipmentById = async () => { throw new Error("Shipment unavailable"); };
    await assert.rejects(loadManifest(client), /Shipment unavailable/);
    client.supplierDeliveries = async () => { throw new Error("Page unavailable"); };
    await assert.rejects(loadManifest(client), /Page unavailable/);
});

test("checks expected scans locally and identifies a different courier from the current delivery", async () => {
    const client = loadClient();
    let lookups = 0;
    client.deliveryByTrackingNumber = async () => {
        lookups++;
        return delivery("foreign", {supplierId: "9223372036854775807"});
    };
    assert.equal((await checkLoadScan(client, manifest, "PKG-1")).status, "MATCHED");
    assert.equal(lookups, 0);
    const result = await checkLoadScan(client, manifest, "FOREIGN");
    assert.equal(result.status, "FOREIGN");
    assert.match(result.message, /9223372036854775807/);
    assert.equal(lookups, 1);
});

test("distinguishes unassigned, finished and newly assigned packages from another courier", async () => {
    const client = loadClient();
    client.deliveryByTrackingNumber = async () => delivery("unassigned", {supplierId: null});
    assert.equal((await checkLoadScan(client, manifest, "OTHER")).status, "UNASSIGNED");
    client.deliveryByTrackingNumber = async () => delivery("closed", {lifecycleStatus: "CANCELED", supplierId: "8"});
    assert.equal((await checkLoadScan(client, manifest, "OTHER")).status, "UNEXPECTED");
    client.deliveryByTrackingNumber = async () => delivery("new", {supplierId: "7"});
    const result = await checkLoadScan(client, {...manifest, supplierId: 7}, "OTHER");
    assert.equal(result.status, "UNEXPECTED");
    assert.match(result.message, /odśwież/);
});

test("does not label lookup failures as packages belonging to another courier", async () => {
    const client = loadClient();
    client.deliveryByTrackingNumber = async () => { throw new Error("Offline"); };
    await assert.rejects(checkLoadScan(client, manifest, "OTHER"), /Offline/);
});

test("lists missing and unexpected packages without counting duplicate scans", () => {
    const scans: LoadScan[] = [matched("PKG-1"), matched("PKG-1"), {code: "OTHER", status: "FOREIGN", message: "Other courier"}];
    const summary = loadCheckSummary(manifest, scans);
    assert.equal(summary.loaded, 1);
    assert.deepEqual(summary.missing.map((parcel) => parcel.trackingNumber), ["PKG-2"]);
    assert.deepEqual(summary.unexpected.map((scan) => scan.code), ["OTHER"]);
    assert.equal(summary.ready, false);
});

test("requires all expected packages and no unresolved scans for a successful check", () => {
    const complete = [matched("PKG-1"), matched("PKG-2")];
    assert.equal(loadCheckSummary(manifest, complete).ready, true);
    for (const status of ["FOREIGN", "UNASSIGNED", "UNEXPECTED", "UNKNOWN", "ERROR"] as const) {
        assert.equal(loadCheckSummary(manifest, [...complete, {code: "OTHER", status, message: "Problem"}]).ready, false);
    }
    assert.equal(loadCheckSummary(manifest, [{code: "PKG-1", status: "ERROR", message: "Offline"}, matched("PKG-2")]).loaded, 1);
    assert.equal(loadCheckSummary({...manifest, parcels: []}, []).ready, false);
});

test("reconciles saved scans against a refreshed manifest after assignment changes", () => {
    const refreshed: LoadManifest = {...manifest, parcels: [manifest.parcels[1], {deliveryId: "3", trackingNumber: "PKG-3", recipient: null, address: null}]};
    const summary = loadCheckSummary(refreshed, [matched("PKG-1"), matched("PKG-2")]);
    assert.deepEqual(summary.missing.map((parcel) => parcel.trackingNumber), ["PKG-3"]);
    assert.deepEqual(summary.unexpected.map((scan) => scan.code), ["PKG-1"]);
    assert.equal(summary.ready, false);
});

test("final verification reads current assignment even for a package matching the loading list", async () => {
    const client = loadClient();
    const verifiedIds: string[] = [];
    client.delivery = async (id) => {
        verifiedIds.push(id);
        return delivery(id, {supplierId: "8"});
    };
    assert.equal((await checkLoadScan(client, manifest, "PKG-1")).status, "MATCHED");
    assert.deepEqual(verifiedIds, []);
    const rechecked = await checkLoadScan(client, manifest, "PKG-1", true);
    assert.equal(rechecked.status, "FOREIGN");
    assert.deepEqual(verifiedIds, ["1"]);
    const summary = loadCheckSummary(manifest, [rechecked, matched("PKG-2")]);
    assert.equal(summary.ready, false);
    assert.equal(summary.loaded, 1);
    assert.equal(summary.missing[0].trackingNumber, "PKG-1");
    assert.equal(summary.unexpected[0].code, "PKG-1");
});

test("final verification refuses canceled, completed, delivered and unassigned expected packages", async () => {
    const client = loadClient();
    for (const overrides of [
        {lifecycleStatus: "CANCELED"}, {lifecycleStatus: "COMPLETED"}, {deliveryStatus: "DELIVERED"}, {supplierId: null},
    ] satisfies Partial<Delivery>[]) {
        client.delivery = async (id) => delivery(id, overrides);
        const result = await checkLoadScan(client, manifest, "PKG-1", true);
        assert.notEqual(result.status, "MATCHED");
        assert.equal(loadCheckSummary(manifest, [result, matched("PKG-2")]).ready, false);
    }
});

test("final verification checks the expected return delivery instead of a different outbound delivery", async () => {
    const client = loadClient([delivery("return-id", {type: "RETURN", shipmentId: "1"})]);
    const current = await loadManifest(client);
    assert.equal(current.parcels[0].deliveryId, "return-id");
    client.delivery = async (id) => {
        assert.equal(id, "return-id");
        return delivery(id, {type: "RETURN"});
    };
    client.deliveryByTrackingNumber = async () => { throw new Error("Must not look up the outbound delivery"); };
    assert.equal((await checkLoadScan(client, current, "PKG-1", true)).status, "MATCHED");
});

test("final verification does not trust a previous scan when the server cannot verify the delivery", async () => {
    const client = loadClient();
    client.delivery = async () => { throw new Error("Server unavailable"); };
    await assert.rejects(checkLoadScan(client, manifest, "PKG-1", true), /Server unavailable/);
});

test("rechecking a recovered expected delivery replaces its previous failure in the summary", async () => {
    const client = loadClient();
    client.delivery = async (id) => delivery(id, {supplierId: "8"});
    const failed = await checkLoadScan(client, manifest, "PKG-1", true);
    assert.equal(loadCheckSummary(manifest, [failed, matched("PKG-2")]).ready, false);
    client.delivery = async (id) => delivery(id);
    const recovered = await checkLoadScan(client, manifest, "PKG-1", true);
    assert.equal(recovered.status, "MATCHED");
    assert.equal(loadCheckSummary(manifest, [recovered, matched("PKG-2")]).ready, true);
});

test("normalizes manifest numbers the same way as scanned codes and keeps the newest delivery id", async () => {
    const client = loadClient([delivery("new", {shipmentId: "1"}), delivery("old", {shipmentId: "1"})]);
    client.shipmentById = async () => shipment(" pkg- 1\r\n");
    const current = await loadManifest(client);
    assert.equal(current.parcels.length, 1);
    assert.equal(current.parcels[0].deliveryId, "new");
    assert.equal(current.parcels[0].trackingNumber, "PKG-1");
    assert.equal((await checkLoadScan(client, current, "PKG-1")).status, "MATCHED");
});

test("restores a complete manifest snapshot for the current local day", () => {
    const now = new Date(2026, 10, 24, 12);
    const snapshot = {manifest, savedAt: new Date(2026, 10, 24, 8).toISOString()};
    const restored = readLoadManifestCache(JSON.parse(JSON.stringify(snapshot)), now);
    assert.deepEqual(restored, snapshot);
    assert.equal(restored?.manifest.parcels[0].deliveryId, "1");
    assert.equal(restored?.manifest.parcels[0].recipient, "Anna");
});

test("rejects cached manifests from another day or a future timestamp", () => {
    const now = new Date(2026, 10, 24, 12);
    for (const savedAt of [
        new Date(2026, 10, 23, 23, 59).toISOString(),
        new Date(2026, 10, 25, 8).toISOString(),
        new Date(2026, 10, 24, 13).toISOString(),
        "invalid date",
    ]) {
        assert.equal(readLoadManifestCache({manifest, savedAt}, now), null);
    }
});

test("rejects incomplete or malformed persisted manifests instead of opening a partial loading list", () => {
    const now = new Date(2026, 10, 24, 12);
    const savedAt = new Date(2026, 10, 24, 8).toISOString();
    for (const value of [
        null, "invalid", [], {}, {savedAt: {toString: "invalid"}}, {savedAt},
        {savedAt, manifest: {}},
        {savedAt, manifest: {...manifest, supplierId: null}},
        {savedAt, manifest: {...manifest, parcels: null}},
        {savedAt, manifest: {...manifest, parcels: [null]}},
        {savedAt, manifest: {...manifest, parcels: [{...manifest.parcels[0], deliveryId: ""}]}},
        {savedAt, manifest: {...manifest, parcels: [{...manifest.parcels[0], trackingNumber: 1}]}},
        {savedAt, manifest: {...manifest, parcels: [{...manifest.parcels[0], address: {city: "Kraków"}}]}},
    ]) {
        assert.equal(readLoadManifestCache(value, now), null);
    }
});

test("accepts an empty saved loading list without claiming a completed check", () => {
    const now = new Date(2026, 10, 24, 12);
    const snapshot = {manifest: {...manifest, parcels: []}, savedAt: new Date(2026, 10, 24, 8).toISOString()};
    const restored = readLoadManifestCache(snapshot, now);
    assert.deepEqual(restored, snapshot);
    assert.equal(loadCheckSummary(restored!.manifest, []).ready, false);
});

test("keeps missing-package counts available while checking scans against an offline list", () => {
    const result = checkCachedLoadScan(manifest, "PKG-1");
    assert.equal(result.status, "MATCHED");
    assert.match(result.message, /zapisaną listą/);
    assert.match(result.message, /online/);
    const summary = loadCheckSummary(manifest, [result, result]);
    assert.equal(summary.loaded, 1);
    assert.deepEqual(summary.missing.map((parcel) => parcel.trackingNumber), ["PKG-2"]);
});

test("marks extra offline scans for online verification rather than guessing another courier", () => {
    const offline = checkCachedLoadScan(manifest, "OTHER");
    assert.equal(offline.status, "ERROR");
    assert.match(offline.message, /online/);
    const summary = loadCheckSummary(manifest, [
        checkCachedLoadScan(manifest, "PKG-1"), checkCachedLoadScan(manifest, "PKG-2"), offline,
    ]);
    assert.equal(summary.loaded, 2);
    assert.equal(summary.ready, false);
    assert.deepEqual(summary.unexpected.map((scan) => scan.code), ["OTHER"]);
});

test("reconciles offline scans with assignment changes after reconnecting", async () => {
    const offline = [checkCachedLoadScan(manifest, "PKG-1"), checkCachedLoadScan(manifest, "PKG-2")];
    const client = loadClient([delivery("2"), delivery("3")]);
    const current = await loadManifest(client);
    const reconciled = await Promise.all(offline.map((scan) => checkLoadScan(client, current, scan.code, true)));
    assert.equal(reconciled.find((scan) => scan.code === "PKG-1")?.status, "FOREIGN");
    assert.equal(reconciled.find((scan) => scan.code === "PKG-2")?.status, "MATCHED");
    const summary = loadCheckSummary(current, reconciled);
    assert.equal(summary.ready, false);
    assert.deepEqual(summary.missing.map((parcel) => parcel.trackingNumber), ["PKG-3"]);
});

const point: PickupPoint = {
    pickupPointId: {value: "point-1"}, code: "P01", name: "Punkt Wrocław", type: "SERVICE_POINT", status: "ACTIVE",
    capabilities: ["COLLECTION"], address: {countryCode: "PL", postalCode: "50-001", city: "Wrocław", street: "Krótka", buildingNumber: "3", unitNumber: "2"},
    coordinates: {latitude: 51.1, longitude: 17.03}, contact: {telephoneNumber: "+48111222333"}, accessInstructions: "Wejście od podwórza",
};
const routeClient = (deliveries: Delivery[] = []) => ({...loadClient(deliveries), pickupPoint: async (_id: string) => point});

test("builds the route from own open parcel deliveries, with planned stops first", async () => {
    const client = routeClient([
        delivery("unplanned"), delivery("planned", {plannedAt: "2026-11-24T12:00:00", instructions: "Zadzwoń przed przyjazdem"}),
        delivery("done", {lifecycleStatus: "COMPLETED"}), delivery("canceled", {lifecycleStatus: "CANCELED"}),
        delivery("foreign", {supplierId: "8"}), delivery("pallet", {targetType: "PALLET", shipmentId: null}),
    ]);
    const parcels = await loadCourierRoute(client);
    assert.deepEqual(parcels.map((parcel) => parcel.deliveryId), ["planned", "unplanned"]);
    assert.equal(parcels[0].destination?.city, "Kraków");
    assert.equal(parcels[0].recipient, "Anna Kowalska");
    assert.equal(parcels[0].instructions, "Zadzwoń przed przyjazdem");
    assert.equal(parcels[0].issue, null);
});

test("routes pickup point and locker deliveries to the point rather than the recipient home", async () => {
    const client = routeClient([
        delivery("1", {method: "PICKUP_POINT", deliveryPickupPointId: "point-1", instructions: "Dwie paczki"}),
        delivery("2", {method: "LOCKER", deliveryPickupPointId: "point-1"}),
    ]);
    let lookups = 0;
    client.pickupPoint = async (id) => {
        assert.equal(id, "point-1");
        lookups++;
        return point;
    };
    const parcels = await loadCourierRoute(client);
    assert.equal(lookups, 1);
    assert.equal(parcels[0].destination?.street, "Krótka 3/2");
    assert.equal(parcels[0].destination?.city, "Wrocław");
    assert.equal(parcels[0].telephoneNumber, "+48111222333");
    assert.equal(parcels[0].recipient, "Punkt Wrocław (P01)");
    assert.equal(parcels[0].deliveryPickupPointId, "point-1");
    assert.equal(parcels[1].deliveryPickupPointId, "point-1");
    assert.deepEqual(parcels[0].coordinates, point.coordinates);
    assert.equal(parcels[0].instructions, "Dwie paczki\nWejście od podwórza");
});

test("does not turn an origin point or a legacy return point into a route destination link", async () => {
    const outbound = {...delivery("home"), pickupPointId: "origin-point"};
    const returned = delivery("return", {type: "RETURN", method: "PICKUP_POINT", deliveryPickupPointId: "old-outbound-point"});
    const client = routeClient([outbound, returned]);
    client.pickupPoint = async () => assert.fail("These destinations must not be inferred from point fields");
    const parcels = await loadCourierRoute(client);
    assert.deepEqual(parcels.map((parcel) => parcel.deliveryPickupPointId), [null, null]);
});

test("keeps deliveries without a pickup point or confirmed return destination visible for review", async () => {
    const client = routeClient([delivery("1", {method: "LOCKER"}), delivery("2", {type: "RETURN"}), delivery("3", {method: null})]);
    client.pickupPoint = async () => assert.fail("No point was specified");
    const parcels = await loadCourierRoute(client);
    assert.equal(parcels.length, 3);
    assert.equal(parcels.every((parcel) => parcel.destination === null && parcel.coordinates === null), true);
    assert.match(parcels[0].issue!, /punktu odbioru/);
    assert.match(parcels[1].issue!, /adres zwrotu/);
    assert.match(parcels[2].issue!, /sposobu doręczenia/);
});

test("keeps failed shipment and pickup point lookups in the route without inventing addresses", async () => {
    const client = routeClient([
        delivery("1"), delivery("2"), delivery("3", {method: "PICKUP_POINT", deliveryPickupPointId: "missing-point"}),
    ]);
    client.shipmentById = async (id) => {
        if (id === "2") { throw new Error("Shipment unavailable"); }
        return shipment(`PKG-${id}`);
    };
    client.pickupPoint = async () => { throw new Error("Point unavailable"); };
    const parcels = await loadCourierRoute(client);
    assert.equal(parcels.length, 3);
    assert.equal(parcels[0].issue, null);
    assert.equal(parcels[1].deliveryId, "2");
    assert.equal(parcels[1].destination, null);
    assert.match(parcels[1].issue!, /Shipment unavailable/);
    assert.equal(parcels[2].trackingNumber, "PKG-3");
    assert.equal(parcels[2].destination, null);
    assert.match(parcels[2].issue!, /Point unavailable/);
});

test("loads routes beyond one page and bounds concurrent shipment requests", async () => {
    const client = routeClient(Array.from({length: 101}, (_, index) => delivery(String(index))));
    const offsets: number[] = [];
    const getPage = client.supplierDeliveries;
    client.supplierDeliveries = async (supplierId, limit, offset) => {
        offsets.push(offset);
        return getPage(supplierId, limit, offset);
    };
    let activeRequests = 0;
    let maxRequests = 0;
    client.shipmentById = async (id) => {
        maxRequests = Math.max(maxRequests, ++activeRequests);
        await Promise.resolve();
        activeRequests--;
        return shipment(`PKG-${id}`);
    };
    const parcels = await loadCourierRoute(client);
    assert.equal(parcels.length, 101);
    assert.deepEqual(offsets, [0, 100]);
    assert.equal(maxRequests <= 10, true);
});

test("does not build a partial route when the assigned delivery list cannot be fetched", async () => {
    const client = routeClient();
    client.supplierDeliveries = async () => { throw new Error("List unavailable"); };
    await assert.rejects(loadCourierRoute(client), /List unavailable/);
});

test("marks missing recipient addresses and inactive pickup points for review", async () => {
    const client = routeClient([
        delivery("1"), delivery("2", {method: "PICKUP_POINT", deliveryPickupPointId: "point-1"}),
    ]);
    client.shipmentById = async (id) => {
        const details = shipment(`PKG-${id}`);
        return {...details, shipment: {...details.shipment, recipient: {...details.shipment.recipient, street: null}}};
    };
    client.pickupPoint = async () => ({...point, status: "CLOSED"});
    const parcels = await loadCourierRoute(client);
    assert.match(parcels[0].issue!, /Niepełny adres/);
    assert.match(parcels[1].issue!, /nieaktywny/);
    assert.equal(parcels[1].destination?.city, "Wrocław");
});

test("day summary includes assigned pallets and returns without changing parcel-only loading lists", async () => {
    const client = loadClient([
        delivery("1"), delivery("2", {type: "RETURN"}), delivery("pallet", {targetType: "PALLET", shipmentId: null}),
        delivery("foreign", {supplierId: "8"}), delivery("done", {lifecycleStatus: "COMPLETED"}),
    ]);
    assert.deepEqual((await loadOpenAssignedDeliveries(client)).deliveries.map((entry) => entry.id), ["1", "2", "pallet"]);
    assert.deepEqual((await loadManifest(client)).parcels.map((entry) => entry.deliveryId), ["1", "2"]);
});

test("loads all own delivery pages including completed, canceled and pallet deliveries", async () => {
    const rows = Array.from({length: 201}, (_, index) => delivery(String(index)));
    rows[0] = delivery("completed", {lifecycleStatus: "COMPLETED"});
    rows[100] = delivery("canceled", {lifecycleStatus: "CANCELED"});
    rows[200] = delivery("pallet", {targetType: "PALLET", shipmentId: null});
    rows.push(delivery("foreign", {supplierId: "8"}), delivery("unassigned", {supplierId: null}));
    const result = await loadAssignedDeliveries(loadClient(rows));
    assert.equal(result.deliveries.length, 201);
    assert.equal(result.deliveries[0].id, "completed");
    assert.equal(result.deliveries[100].id, "canceled");
    assert.equal(result.deliveries[200].id, "pallet");
});

test("rejects a server that ignores offsets instead of looping forever", async () => {
    const client = loadClient();
    client.supplierDeliveries = async () => Array.from({length: 100}, (_, index) => delivery(String(index)));
    await assert.rejects(loadAssignedDeliveries(client), /powtarza stronę/);
});

test("does not return partial delivery search results when a later page fails", async () => {
    const client = loadClient();
    client.supplierDeliveries = async (_supplier, _size, offset) => {
        if (offset) { throw new Error("Second page unavailable"); }
        return Array.from({length: 100}, (_, index) => delivery(String(index)));
    };
    await assert.rejects(loadAssignedDeliveries(client), /Second page/);
});

test("searches recipient, destination, exact large IDs and numbers without case or Polish diacritics", () => {
    const rows = [delivery("6047483447382963523"), delivery("other")];
    const details = {"6047483447382963523": {trackingNumber: "PKG-901", recipient: "Łucja Żółć", address: "Łąkowa 8, Łódź"}};
    const search = (query: string) => filterDeliveries(rows, details, "OPEN", "ALL", query).map((row) => row.id);
    for (const query of ["pkg-901", "LUCJA zolc", "lodz lakowa", "łÓDź", "6047483447382963523"]) {
        assert.deepEqual(search(query), [rows[0].id]);
    }
    assert.deepEqual(search("Łucja Warszawa"), []);
    assert.equal(search(" ").length, 2);
    assert.deepEqual(search("other"), ["other"]);
});

test("searches parcel and pallet deliveries in the selected lifecycle tab", () => {
    const rows = [delivery("open"), delivery("closed", {lifecycleStatus: "COMPLETED"}), delivery("pallet", {targetType: "PALLET", shipmentId: null})];
    const details = {closed: {trackingNumber: "PKG-1", recipient: null, address: null}, pallet: {trackingNumber: "PAL-1", recipient: null, address: null}};
    assert.deepEqual(filterDeliveries(rows, details, "DONE", "ALL", "pkg-1").map((row) => row.id), ["closed"]);
    assert.deepEqual(filterDeliveries(rows, details, "OPEN", "ALL", "pal-1").map((row) => row.id), ["pallet"]);
    assert.deepEqual(filterDeliveries(rows, details, "OPEN", "PALLET", "").map((row) => row.id), ["pallet"]);
});

test("filters by today's local date and overdue open work with precise time boundaries", () => {
    const now = new Date(2026, 10, 24, 12);
    const rows = [
        delivery("yesterday", {plannedAt: new Date(2026, 10, 23, 23, 59).toISOString()}),
        delivery("today-early", {plannedAt: new Date(2026, 10, 24, 0, 0).toISOString()}),
        delivery("today-late", {plannedAt: new Date(2026, 10, 24, 23, 59).toISOString()}),
        delivery("tomorrow", {plannedAt: new Date(2026, 10, 25, 0, 0).toISOString()}),
        delivery("unplanned"), delivery("invalid", {plannedAt: "not-a-date"}),
        delivery("done", {plannedAt: new Date(2026, 10, 23).toISOString(), lifecycleStatus: "COMPLETED"}),
    ];
    assert.deepEqual(filterDeliveries(rows, {}, "OPEN", "TODAY", "", now).map((row) => row.id), ["today-early", "today-late"]);
    assert.deepEqual(filterDeliveries(rows, {}, "OPEN", "OVERDUE", "", now).map((row) => row.id), ["yesterday", "today-early"]);
    assert.equal(filterDeliveries(rows, {}, "DONE", "OVERDUE", "", now).length, 0);
});

test("combines search with return, failed attempt and pickup point filters", () => {
    const rows = [
        delivery("returned", {type: "RETURN"}), delivery("return-status", {deliveryStatus: "RETURN"}),
        delivery("failed", {steps: [step(1, "FAILED")]}), delivery("progress", {steps: [step(1, "IN_PROGRESS")]}),
        delivery("point", {method: "PICKUP_POINT"}), delivery("locker", {method: "LOCKER"}), delivery("courier"),
    ];
    const ids = (filter: Parameters<typeof filterDeliveries>[3], query = "") => filterDeliveries(rows, {}, "OPEN", filter, query).map((row) => row.id);
    assert.deepEqual(ids("RETURN"), ["returned", "return-status"]);
    assert.deepEqual(ids("FAILED"), ["failed"]);
    assert.deepEqual(ids("PICKUP_POINT"), ["point", "locker"]);
    assert.deepEqual(ids("PICKUP_POINT", "locker"), ["locker"]);
});

test("shares the destination resolver with delivery cards and does not guess a return address", async () => {
    const target = await loadDeliveryRouteParcel(routeClient(), delivery("point", {method: "PICKUP_POINT", deliveryPickupPointId: "point-1"}));
    assert.equal(target.destination?.city, "Wrocław");
    assert.equal(target.destination?.street, "Krótka 3/2");
    assert.equal(target.recipient, "Punkt Wrocław (P01)");
    assert.equal(target.telephoneNumber, "+48111222333");
    const returned = await loadDeliveryRouteParcel(routeClient(), delivery("return", {type: "RETURN"}));
    assert.equal(returned.trackingNumber, "PKG-return");
    assert.equal(returned.destination, null);
    assert.equal(returned.telephoneNumber, null);
    assert.match(returned.issue!, /dyspozytorem/);
});

test("prioritizes lost parcels and exhausted attempt limits ahead of a simple overdue date", () => {
    const now = new Date("2026-11-24T12:00:00Z");
    const rows = [delivery("late", {plannedAt: "2026-11-23T12:00:00Z"}),
        delivery("limit", {attemptLimit: 1, steps: [step(0, "FAILED")]}), delivery("lost", {deliveryStatus: "LOST"}),
        delivery("good"), delivery("done", {lifecycleStatus: "COMPLETED", deliveryStatus: "LOST"})];
    assert.deepEqual(filterDeliveries(rows, {}, "OPEN", "ATTENTION", "", now).map((row) => row.id), ["lost", "limit", "late"]);
    assert.deepEqual(deliveryAttention(rows[4], "Missing address", now), {reasons: [], priority: 0});
    assert.match(deliveryAttention(rows[1], null, now).reasons[0], /limit prób/);
});
test("includes destination issues and current unavailable or rejected delivery states", () => {
    const rows = [delivery("destination"), delivery("unavailable", {deliveryStatus: "UNAVAILABLE"}), delivery("rejected", {deliveryStatus: "REJECTED"})];
    const details = {destination: {trackingNumber: "PKG", recipient: null, address: null, issue: "Missing point"}};
    assert.deepEqual(filterDeliveries(rows, details, "OPEN", "ATTENTION", "").map((row) => row.id), ["rejected", "destination", "unavailable"]);
    assert.equal(deliveryAttention(delivery("unlimited", {attemptLimit: 0, steps: [step(0, "FAILED")]})).reasons.some((reason) => reason.includes("limit")), false);
});
test("loading reports list missing and unresolved codes without recipient names or addresses", () => {
    const report = loadCheckReport(manifest, [matched("PKG-1"), {code: "OTHER", status: "FOREIGN", message: "Other courier\ncheck"}], {cached: true, loadedAt: "08:30", verifiedAt: "09:00"});
    assert.match(report, /Brakujące: 1\n- PKG-2/);
    assert.match(report, /OTHER: Other courier check/);
    assert.match(report, /kopia offline/);
    assert.match(report, /brak aktualnego potwierdzenia/);
    assert.doesNotMatch(report, /Anna|Kraków/);
});
test("reports an online confirmation only for a currently complete loading check", () => {
    const context = {cached: false, loadedAt: "08:30", verifiedAt: "09:00"};
    assert.match(loadCheckReport(manifest, [matched("PKG-1"), matched("PKG-2")], context), /Potwierdzenie online: 09:00/);
    assert.match(loadCheckReport(manifest, [matched("PKG-1")], context), /brak aktualnego potwierdzenia/);
});
test("exception reports contain only visible problem deliveries and do not add recipient data", () => {
    const rows = [delivery("lost", {deliveryStatus: "LOST"}), delivery("good")];
    const report = deliveryAttentionReport(rows, {lost: {trackingNumber: "PKG-LOST", recipient: "Anna Kowalska", address: "Długa 1", issue: null}});
    assert.match(report, /PKG-LOST/);
    assert.match(report, /zagubiona/);
    assert.doesNotMatch(report, /Kowalska|Długa|good/);
});

test("scopes delivery lists to the destination point and correct delivery method", () => {
    const rows = [
        delivery("point", {method: "PICKUP_POINT", deliveryPickupPointId: "point-1"}),
        delivery("locker", {method: "LOCKER", deliveryPickupPointId: "point-1"}),
        {...delivery("origin", {method: "PICKUP_POINT", deliveryPickupPointId: "point-2"}), pickupPointId: "point-1"},
        delivery("courier", {method: "COURIER", deliveryPickupPointId: "point-1"}),
        delivery("done", {method: "PICKUP_POINT", deliveryPickupPointId: "point-1", lifecycleStatus: "COMPLETED"}),
    ];
    assert.deepEqual(deliveriesForPickupPoint(rows, "point-1").map((row) => row.id), ["point", "locker", "done"]);
    assert.equal(deliveriesForPickupPoint(rows, "missing").length, 0);
    assert.equal(rows.length, 5);
});

test("searches customer references and carries them into route details without extra API calls", async () => {
    const row = delivery("1");
    const client = routeClient();
    let lookups = 0;
    client.shipmentById = async () => { lookups++; const value = shipment("PKG-1"); return {...value, shipment: {...value.shipment, customerReference: "ZAM-ŁÓDŹ-2026"}}; };
    const parcel = await loadDeliveryRouteParcel(client, row);
    assert.equal(parcel.customerReference, "ZAM-ŁÓDŹ-2026");
    assert.equal(lookups, 1);
    const result = filterDeliveries([row], {"1": {trackingNumber: "PKG-1", recipient: null, address: null, customerReference: parcel.customerReference}}, "OPEN", "ALL", "zam-lodz");
    assert.deepEqual(result.map((item) => item.id), ["1"]);
});

test("delivery list reports describe the selected scope and omit recipient and address fields", () => {
    const row = delivery("6047483447382963523", {type: "RETURN"});
    const report = deliveryListReport([row], {[row.id]: {trackingNumber: "PKG-1", customerReference: "ORDER-1", recipient: "PRIVATE_PERSON", address: "PRIVATE_ADDRESS", issue: "Check destination"}},
        {tab: "OPEN", filter: "RETURN", total: 25});
    assert.match(report, /Pozycji: 1\/25/);
    assert.match(report, /Filtr: Zwroty/);
    assert.match(report, /Referencja: ORDER-1/);
    assert.match(report, /6047483447382963523/);
    assert.doesNotMatch(report, /PRIVATE_/);
});

test("reports delivery page progress without returning a partial list when loading is interrupted", async () => {
    const rows = Array.from({length: 201}, (_, index) => delivery(String(index)));
    const progress: number[] = [];
    assert.equal((await loadAssignedDeliveries(loadClient(rows), (count) => progress.push(count))).deliveries.length, 201);
    assert.deepEqual(progress, [100, 200, 201]);
    await assert.rejects(loadAssignedDeliveries(loadClient(rows), () => { throw new Error("Odczyt przerwany"); }), /przerwany/);
});
