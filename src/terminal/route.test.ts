import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {test} from "node:test";
import {loadOwnPostalArea, checkRoutePostalCodes, deliveryVisitReport, filterRouteAgenda, routeAgendaCounts, routeOrderByPlannedTime, routePlanReport, routePlannedTime, routeStopAgenda, filterRouteStops, groupRouteStops, moveRouteStop, moveRouteStopToEdge, readRouteCache, readRouteOrder, routeAddress, routeNavigationUrl, routeStopPickupPoints} from "./route.ts";
import type {SupplierProfile} from "./vehicle.ts";
import type {RouteParcel} from "./route.ts";

const parcel = (id: string, overrides: Partial<RouteParcel> = {}): RouteParcel => ({
    deliveryId: id, trackingNumber: `PKG-${id}`, recipient: "Anna", telephoneNumber: "+48123456789",
    destination: {street: `Długa ${id}`, city: "Kraków", postalCode: "30-001", countryCode: "PL"}, coordinates: null,
    plannedAt: null, instructions: null, deliveryStatus: "DELIVERY", issue: null, ...overrides,
});

test("route stop links point only to explicit destinations and show a shared pickup point once", () => {
    const first = parcel("1", {deliveryPickupPointId: "point-1", recipient: "Punkt P01"});
    const stops = groupRouteStops([first, parcel("2", {destination: first.destination, deliveryPickupPointId: "point-1", recipient: "Punkt P01"}),
        parcel("3", {destination: first.destination, deliveryPickupPointId: "point-2", recipient: "Punkt P02"}),
        parcel("4", {destination: first.destination, recipient: "Home recipient"})]);
    assert.deepEqual(routeStopPickupPoints(stops[0]), [{id: "point-1", name: "Punkt P01"}, {id: "point-2", name: "Punkt P02"}]);
    assert.deepEqual(routeStopPickupPoints(groupRouteStops([parcel("home")])[0]), []);
    const now = new Date(2026, 10, 24, 12);
    const cached = readRouteCache({savedAt: new Date(2026, 10, 24, 8).toISOString(), parcels: [first]}, now)!;
    assert.deepEqual(routeStopPickupPoints(groupRouteStops(cached.parcels)[0]), [{id: "point-1", name: "Punkt P01"}]);
    assert.equal(readRouteCache({...cached, parcels: [{...first, deliveryPickupPointId: {value: "wrong shape"}}]}, now), null);
});

test("finds full route stops by parcel, reference, recipient and address without changing their order or contents", () => {
    const shared = parcel("2", {customerReference: "ZAM-456", recipient: "Łucja Żółć"});
    const stops = groupRouteStops([parcel("1"), shared, parcel("3", {destination: shared.destination}), parcel("4")]);
    for (const query of [" pkg-2 ", "zam-456", "lucja zolc", "dluga 2 krakow", "3"]) {
        const result = filterRouteStops(stops, query);
        assert.equal(result.includes(stops[1]), true);
        assert.equal(result.find((stop) => stop === stops[1])?.parcels.length, 2);
    }
    assert.equal(filterRouteStops(stops, "  "), stops);
    assert.deepEqual(filterRouteStops(stops, "unassigned"), []);
    assert.deepEqual(filterRouteStops(stops, "Kraków").map((stop) => stop.id), stops.map((stop) => stop.id));
    const selected = filterRouteStops(stops, "PKG-3")[0];
    assert.deepEqual(moveRouteStopToEdge(stops, selected.id, "FIRST").map((stop) => stop.parcels[0].deliveryId), ["2", "1", "4"]);
    assert.deepEqual(stops.map((stop) => stop.parcels[0].deliveryId), ["1", "2", "4"]);
    assert.deepEqual(filterRouteStops([], "PKG-1"), []);
});

test("moves a whole grouped stop to the front or back while preserving parcel data and source order", () => {
    const first = parcel("1");
    const sameAddress = parcel("2", {destination: first.destination});
    const stops = groupRouteStops([first, sameAddress, parcel("3"), parcel("4")]);
    const moved = moveRouteStopToEdge(stops, stops[0].id, "LAST");
    assert.deepEqual(moved.map((stop) => stop.id), [stops[1].id, stops[2].id, stops[0].id]);
    assert.equal(moved[2].parcels.length, 2);
    assert.equal(moved[2].parcels[0], first);
    assert.deepEqual(moveRouteStopToEdge(stops, stops[2].id, "FIRST").map((stop) => stop.id), [stops[2].id, stops[0].id, stops[1].id]);
    assert.equal(stops[0].parcels[0], first);
    assert.deepEqual(moveRouteStopToEdge(stops, "unknown", "FIRST"), stops);
    assert.deepEqual(moveRouteStopToEdge([], "unknown", "LAST"), []);
});

test("groups deliveries to the same address regardless of case and extra whitespace", () => {
    const first = parcel("1");
    const second = parcel("2", {destination: {street: "  DŁUGA   1 ", city: " kraków ", postalCode: "30-001 ", countryCode: "pl"}});
    const stops = groupRouteStops([first, second]);
    assert.equal(stops.length, 1);
    assert.equal(stops[0].parcels.length, 2);
    assert.equal(stops[0].address, "Długa 1, 30-001 Kraków, PL");
});

test("keeps different units, cities, postal codes and countries separate", () => {
    const original = parcel("1");
    const address = original.destination!;
    const variations = [
        {street: "Długa 1/2"}, {street: "Długa 12"}, {city: "Warszawa"}, {postalCode: "30-002"}, {countryCode: "DE"},
    ];
    const stops = groupRouteStops([original, ...variations.map((change, index) => parcel(String(index + 2), {destination: {...address, ...change}}))]);
    assert.equal(stops.length, 6);
});

test("does not group deliveries with missing addresses or navigate to an incomplete address", () => {
    const stops = groupRouteStops([
        parcel("1", {destination: null}), parcel("2", {destination: null}),
        parcel("3", {destination: {street: null, city: "Kraków", postalCode: null, countryCode: null}}),
    ]);
    assert.equal(stops.length, 3);
    assert.equal(stops.every((stop) => stop.navigationTarget === null), true);
    assert.equal(routeNavigationUrl(stops[0], "android"), null);
});

test("counts duplicated delivery ids once", () => {
    const stops = groupRouteStops([parcel("1"), parcel("1"), parcel("2")]);
    assert.equal(stops.length, 2);
    assert.equal(stops.reduce((count, stop) => count + stop.parcels.length, 0), 2);
});

test("preserves manual order, removes completed stops and appends new stops in planned order", () => {
    const original = groupRouteStops([parcel("1"), parcel("2"), parcel("3")]);
    const saved = [original[2].id, original[0].id, original[1].id];
    const refreshed = groupRouteStops([parcel("1"), parcel("3"), parcel("4")], saved);
    assert.deepEqual(refreshed.map((stop) => stop.parcels[0].deliveryId), ["3", "1", "4"]);
    assert.deepEqual(groupRouteStops([parcel("1"), parcel("3"), parcel("4")]).map((stop) => stop.parcels[0].deliveryId), ["1", "3", "4"]);
});

test("keeps a stop in its manual position when one of its deliveries is completed", () => {
    const one = parcel("1");
    const two = parcel("2", {destination: one.destination});
    const original = groupRouteStops([one, two, parcel("3")]);
    const refreshed = groupRouteStops([two, parcel("3")], [original[1].id, original[0].id]);
    assert.deepEqual(refreshed.map((stop) => stop.parcels[0].deliveryId), ["3", "2"]);
});

test("moves stops without mutating the original order and respects list boundaries", () => {
    const original = groupRouteStops([parcel("1"), parcel("2"), parcel("3")]);
    assert.deepEqual(moveRouteStop(original, original[1].id, -1).map((stop) => stop.parcels[0].deliveryId), ["2", "1", "3"]);
    assert.deepEqual(moveRouteStop(original, original[1].id, 1).map((stop) => stop.parcels[0].deliveryId), ["1", "3", "2"]);
    assert.deepEqual(moveRouteStop(original, original[0].id, -1), original);
    assert.deepEqual(moveRouteStop(original, original[2].id, 1), original);
    assert.deepEqual(moveRouteStop(original, "missing", -1), original);
    assert.deepEqual(original.map((stop) => stop.parcels[0].deliveryId), ["1", "2", "3"]);
});

test("ignores malformed saved order entries and duplicate stop ids", () => {
    assert.deepEqual(readRouteOrder(null), []);
    assert.deepEqual(readRouteOrder({order: []}), []);
    assert.deepEqual(readRouteOrder(["one", "", 1, null, "one", "two"]), ["one", "two"]);
});

test("builds encoded driving directions for Google Maps and Apple Maps", () => {
    const [stop] = groupRouteStops([parcel("1", {destination: {street: "A & B 1/2 #3", city: "Łódź", postalCode: "90-001", countryCode: "PL"}})]);
    const google = new URL(routeNavigationUrl(stop, "android")!);
    assert.equal(google.hostname, "www.google.com");
    assert.equal(google.searchParams.get("api"), "1");
    assert.equal(google.searchParams.get("destination"), stop.address);
    assert.equal(google.searchParams.get("travelmode"), "driving");
    assert.equal(google.hash, "");
    const apple = new URL(routeNavigationUrl(stop, "ios")!);
    assert.equal(apple.hostname, "maps.apple.com");
    assert.equal(apple.pathname, "/directions");
    assert.equal(apple.searchParams.get("destination"), stop.address);
    assert.equal(apple.searchParams.get("mode"), "driving");
});

test("uses valid point coordinates and falls back to the address for invalid coordinates", () => {
    const [located] = groupRouteStops([parcel("1", {coordinates: {latitude: 50.0614, longitude: 19.9383}})]);
    assert.equal(located.navigationTarget, "50.0614,19.9383");
    for (const coordinates of [{latitude: 91, longitude: 0}, {latitude: 0, longitude: 181}, {latitude: NaN, longitude: 0}]) {
        const [stop] = groupRouteStops([parcel("1", {coordinates})]);
        assert.equal(stop.navigationTarget, stop.address);
    }
    const [coordinatesOnly] = groupRouteStops([parcel("1", {destination: null, coordinates: {latitude: 0, longitude: 0}})]);
    assert.equal(coordinatesOnly.navigationTarget, "0,0");
});

test("formats available address fields without inventing a country", () => {
    assert.equal(routeAddress(null), null);
    assert.equal(routeAddress({street: "Długa 1", city: "Kraków", postalCode: null, countryCode: null}), "Długa 1, Kraków");
});

test("restores route addresses, phones and instructions from the current local day", () => {
    const now = new Date(2026, 10, 24, 12);
    const snapshot = {parcels: [parcel("9223372036854775807", {instructions: "Wejście od podwórza"})], savedAt: new Date(2026, 10, 24, 8).toISOString()};
    const restored = readRouteCache(JSON.parse(JSON.stringify(snapshot)), now);
    assert.deepEqual(restored, snapshot);
    assert.equal(restored?.parcels[0].telephoneNumber, "+48123456789");
    assert.equal(restored?.parcels[0].instructions, "Wejście od podwórza");
    assert.equal(restored?.parcels[0].deliveryId, "9223372036854775807");
});

test("rejects expired, future and malformed route snapshots", () => {
    const now = new Date(2026, 10, 24, 12);
    const savedAt = new Date(2026, 10, 24, 8).toISOString();
    for (const value of [
        null, {}, [], {savedAt, parcels: null}, {savedAt, parcels: [null]},
        {savedAt, parcels: [{...parcel("1"), deliveryId: ""}]},
        {savedAt, parcels: [{...parcel("1"), telephoneNumber: {number: "123"}}]},
        {savedAt, parcels: [{...parcel("1"), destination: {city: "Kraków"}}]},
        {savedAt: new Date(2026, 10, 23, 23).toISOString(), parcels: []},
        {savedAt: new Date(2026, 10, 24, 13).toISOString(), parcels: []},
    ]) {
        assert.equal(readRouteCache(value, now), null);
    }
});

test("keeps cached routes with invalid coordinates usable by clearing only the invalid coordinates", () => {
    const now = new Date(2026, 10, 24, 12);
    const snapshot = {savedAt: new Date(2026, 10, 24, 8).toISOString(), parcels: [parcel("1", {coordinates: {latitude: 200, longitude: 20}})]};
    const restored = readRouteCache(snapshot, now);
    assert.equal(restored?.parcels.length, 1);
    assert.equal(restored?.parcels[0].coordinates, null);
    assert.equal(groupRouteStops(restored!.parcels)[0].navigationTarget, "Długa 1, 30-001 Kraków, PL");
});

test("reapplies saved stop order after restoring a route snapshot", () => {
    const now = new Date(2026, 10, 24, 12);
    const original = groupRouteStops([parcel("1"), parcel("2")]);
    const snapshot = {savedAt: new Date(2026, 10, 24, 8).toISOString(), parcels: [parcel("1"), parcel("2")]};
    const restored = readRouteCache(JSON.parse(JSON.stringify(snapshot)), now)!;
    assert.deepEqual(groupRouteStops(restored.parcels, [original[1].id, original[0].id]).map((stop) => stop.parcels[0].deliveryId), ["2", "1"]);
});

test("keeps optional customer references in offline snapshots while accepting earlier snapshots", () => {
    const now = new Date(2026, 10, 24, 12);
    const savedAt = new Date(2026, 10, 24, 8).toISOString();
    assert.equal(readRouteCache({savedAt, parcels: [parcel("1", {customerReference: "ORDER-1"})]}, now)?.parcels[0].customerReference, "ORDER-1");
    assert.equal(readRouteCache({savedAt, parcels: [parcel("1")]}, now)?.parcels.length, 1);
    assert.equal(readRouteCache({savedAt, parcels: [{...parcel("1"), customerReference: {bad: true}}]}, now), null);
});

test("visit cards use only the resolved destination and selected shipment data, excluding private terminal fields", () => {
    const target = parcel("visit", {recipient: "Punkt P01", telephoneNumber: "+48111222333", plannedAt: "2026-11-24T12:00:00Z",
        instructions: "Odbiór w recepcji", customerReference: "REF-11", issue: "Sprawdź godziny punktu"});
    const report = deliveryVisitReport({...target, privateAddressNote: "PRYWATNY KOD", signature: "SIGNATURE-DATA"} as RouteParcel, "2026-11-24T10:00:00Z");
    for (const value of ["Punkt P01", "+48111222333", "REF-11", "Odbiór w recepcji", "Sprawdź godziny punktu", "Kraków", "2026-11-24T10:00:00Z"]) { assert.ok(report.includes(value)); }
    assert.ok(!report.includes("PRYWATNY KOD")); assert.ok(!report.includes("SIGNATURE-DATA"));
    const unknown = deliveryVisitReport(parcel("unknown", {destination: null, recipient: null, telephoneNumber: null}));
    assert.ok(unknown.includes("Brak potwierdzonego adresu")); assert.ok(unknown.includes("Telefon do celu dostawy: Brak danych"));
    assert.ok(unknown.includes("nie potwierdza doręczenia"));
});

test("planned route times reject ambiguous date-only values and impossible calendar dates, while accepting backend nanoseconds", () => {
    for (const value of [null, "", "bad", "2026-11-24", "2026-02-29T12:00:00", "2026-02-30T12:00:00Z", "2026-13-01T12:00:00Z", "2026-11-24T24:00:00Z", "2026-11-24T12:60:00Z", "2026-11-24T12:00:60Z", "2026-11-24T12:00:00+24:00", "2026-11-24T12:00:00+01:60"]) {
        assert.equal(routePlannedTime(value), null, String(value));
    }
    assert.equal(routePlannedTime("2028-02-29T12:00:00Z"), Date.parse("2028-02-29T12:00:00Z"));
    assert.equal(routePlannedTime("2026-11-24T12:30"), new Date(2026, 10, 24, 12, 30).getTime());
    assert.equal(routePlannedTime("2026-11-24T12:00:00.123456789Z"), Date.parse("2026-11-24T12:00:00.123Z"));
    assert.equal(routePlannedTime("2026-11-24T12:00:00+01:00"), Date.parse("2026-11-24T11:00:00Z"));
});
test("local backend deadlines use the device time zone and reject nonexistent DST times", () => {
    const source = new URL("./route.ts", import.meta.url).href;
    const code = `import assert from "node:assert/strict"; import {routePlannedTime,routeStopAgenda} from ${JSON.stringify(source)};
        assert.equal(routePlannedTime("2026-03-29T02:30:00"), null);
        assert.equal(routePlannedTime("2026-11-24T12:00:00"), Date.parse("2026-11-24T11:00:00Z"));
        assert.equal(routePlannedTime("2026-03-29T02:30:00Z"), Date.parse("2026-03-29T02:30:00Z"));
        const stop = {id:"1",address:"Address",navigationTarget:"Address",parcels:[{deliveryId:"1",plannedAt:"2026-11-24T23:30:00Z"}]};
        assert.equal(routeStopAgenda(stop,new Date("2026-11-25T00:15:00+01:00")).today,1);`;
    const result = spawnSync(process.execPath, ["--input-type=module", "-e", code], {env: {...process.env, TZ: "Europe/Warsaw"}, encoding: "utf8"});
    assert.equal(result.status, 0, result.stderr);
});
test("the next-hour window includes now and exactly 60 minutes but excludes overdue and later deadlines", () => {
    const now = new Date(2026, 10, 24, 12);
    const at = (offset: number) => new Date(now.getTime() + offset).toISOString();
    const stops = groupRouteStops([parcel("past", {plannedAt: at(-1)}), parcel("now", {plannedAt: at(0)}), parcel("edge", {plannedAt: at(3600000)}), parcel("later", {plannedAt: at(3600001)})]);
    assert.deepEqual(filterRouteAgenda(stops, "NEXT_HOUR", now).map((stop) => stop.parcels[0].deliveryId), ["now", "edge"]);
    assert.deepEqual(filterRouteAgenda(stops, "OVERDUE", now).map((stop) => stop.parcels[0].deliveryId), ["past"]);
    assert.equal(routeAgendaCounts(stops, now).TODAY, 4);
    const advanced = new Date(now.getTime() + 60000);
    assert.equal(routeAgendaCounts(stops, advanced).OVERDUE, 2);
});
test("filters count whole stops, preserve all parcels and never promote a filtered stop to first in the full route", () => {
    const now = new Date(2026, 10, 24, 12);
    const shared = parcel("past", {plannedAt: new Date(now.getTime() - 1000).toISOString()});
    const other = parcel("future", {destination: shared.destination, plannedAt: new Date(now.getTime() + 1800000).toISOString(), deliveryPickupPointId: "p01"});
    const stops = groupRouteStops([parcel("first"), shared, other]);
    const visible = filterRouteAgenda(filterRouteStops(stops, "pkg-future"), "OVERDUE", now);
    assert.equal(visible.length, 1); assert.equal(visible[0], stops[1]);
    assert.equal(stops.indexOf(visible[0]), 1); assert.deepEqual(visible[0].parcels, [shared, other]);
    const counts = routeAgendaCounts(stops, now);
    assert.equal(counts.ALL, 2); assert.equal(counts.OVERDUE, 1); assert.equal(counts.NEXT_HOUR, 1); assert.equal(counts.PICKUP_POINT, 1);
    assert.equal(filterRouteAgenda(stops, "ALL", now), stops);
});
test("missing and invalid times stay separate and source problems remain visible as attention", () => {
    const stops = groupRouteStops([
        parcel("none"), parcel("invalid", {plannedAt: "2026-02-30T12:00:00"}),
        parcel("blocked", {deliveryStatus: "UNAVAILABLE"}), parcel("lost", {deliveryStatus: "LOST"}),
        parcel("target", {destination: null}), parcel("issue", {issue: "Nie odczytano punktu"}),
        parcel("blank-point", {deliveryPickupPointId: " "}),
    ]);
    assert.deepEqual(filterRouteAgenda(stops, "INVALID_TIME").map((stop) => stop.parcels[0].deliveryId), ["invalid"]);
    assert.equal(filterRouteAgenda(stops, "NO_TIME").length, 6);
    assert.deepEqual(filterRouteAgenda(stops, "ATTENTION").map((stop) => stop.parcels[0].deliveryId), ["invalid", "blocked", "lost", "target", "issue"]);
    assert.equal(filterRouteAgenda(stops, "PICKUP_POINT").length, 0);
});
test("deadline proposals use the earliest parcel at a stop, keep ties stable and put unreadable and missing times last", () => {
    const first = parcel("1", {plannedAt: "2026-11-24T14:00:00Z"});
    const stops = groupRouteStops([first, parcel("2", {plannedAt: "2026-11-24T12:00:00Z"}), parcel("3", {plannedAt: "invalid"}),
        parcel("4", {plannedAt: "2026-11-24T12:00:00Z"}), parcel("5"), parcel("early-shared", {destination: first.destination, plannedAt: "2026-11-24T11:00:00Z"})]);
    const original = [...stops]; const result = routeOrderByPlannedTime(stops);
    assert.deepEqual(result.map((stop) => stop.parcels[0].deliveryId), ["1", "2", "4", "3", "5"]);
    assert.deepEqual(stops, original); assert.notEqual(result, stops); assert.equal(result[0], stops[0]);
    assert.deepEqual(result[0].parcels.map((entry) => entry.deliveryId), ["1", "early-shared"]);
    assert.equal(routeStopAgenda(stops[0]).earliestPlannedAt, "2026-11-24T11:00:00Z");
});
test("route reports describe the selected stop scope, cached source and device timezone without private fields", () => {
    const first = parcel("1", {plannedAt: "2026-11-24T12:00:00Z"});
    const full = groupRouteStops([first, parcel("2", {destination: first.destination, plannedAt: null}), parcel("3")]);
    const stops = [full[0]];
    Object.assign(stops[0].parcels[0], {privateAddressNote: "PRIVATE ENTRY CODE", signature: "PRIVATE SIGNATURE"});
    const report = routePlanReport(stops, {totalStops: full.length, filter: "OVERDUE", query: "pkg-1", sourceReadAt: "2026-11-24T08:00:00Z", cached: true, evaluatedAt: "2026-11-24T13:00:00Z", timeZone: "Europe/Warsaw"});
    for (const value of ["Wybrane przystanki: 1/2", "Dostawy na wybranych przystankach: 2", "PKG-1", "PKG-2", "zapisana trasa offline", "Europe/Warsaw", "2026-11-24T08:00:00Z", "Po terminie", "całe wybrane przystanki"]) { assert.ok(report.includes(value), value); }
    for (const value of ["PKG-3", "PRIVATE ENTRY CODE", "PRIVATE SIGNATURE"]) { assert.ok(!report.includes(value)); }
    assert.ok(report.includes("Plan: Brak terminu"));
});


const postalProfile: SupplierProfile = {supplierId: "6047483447382963523", supplierCode: {value: "K/100"}, firstName: "A", lastName: "B", telephoneNumber: null, email: null,
    departmentCode: {value: "WAW"}, status: "ACTIVE", vehicleId: null,
    deliveryArea: {areaName: "Centrum", city: "Warszawa", district: null, municipality: null, region: null, country: "PL", postalCodes: ["00-002", "00-001", "00-002"]}};
const postalClient = {myConfiguration: async () => ({supplierId: "6047483447382963523", supplierCode: "K/100"}), supplierProfile: async (_code: string) => postalProfile};

test("postal area reads use the own configuration and exact profile ID and code without persisting other profile fields", async () => {
    const events: string[] = [];
    const result = await loadOwnPostalArea({...postalClient, supplierProfile: async (code) => { events.push(code); return postalProfile; }}, () => { events.push("current"); });
    assert.deepEqual(events, ["current", "K/100", "current"]);
    assert.deepEqual(result, {name: "Centrum", city: "Warszawa", country: "PL", postalCodes: ["00-001", "00-002"]});
    assert.deepEqual(postalProfile.deliveryArea!.postalCodes, ["00-002", "00-001", "00-002"]);
    assert.equal(JSON.stringify(result).includes("6047483447382963523"), false);
    for (const changed of [{supplierId: "2"}, {supplierCode: {value: "K/101"}}, {supplierId: 6047483447382963523}]) {
        await assert.rejects(loadOwnPostalArea({...postalClient, supplierProfile: async () => ({...postalProfile, ...changed})}), /bieżącego kuriera/);
    }
});

test("postal area failures, missing assignments and canceled reads never produce a confirmed empty region", async () => {
    await assert.rejects(loadOwnPostalArea({...postalClient, myConfiguration: async () => ({supplierId: "0", supplierCode: ""}), supplierProfile: async () => assert.fail("No profile without own assignment")}), /przypisania/);
    await assert.rejects(loadOwnPostalArea({...postalClient, myConfiguration: async () => { throw new Error("Offline"); }}), /Offline/);
    await assert.rejects(loadOwnPostalArea({...postalClient, supplierProfile: async () => { throw new Error("Forbidden"); }}), /Forbidden/);
    await assert.rejects(loadOwnPostalArea({...postalClient, supplierProfile: async () => assert.fail("Canceled before profile")}, () => { throw new Error("Canceled"); }), /Canceled/);
    assert.equal(await loadOwnPostalArea({...postalClient, supplierProfile: async () => ({...postalProfile, deliveryArea: null})}), null);
    for (const codes of [undefined, "00-001", ["00-001", null], [" "]]) {
        await assert.rejects(loadOwnPostalArea({...postalClient, supplierProfile: async () => ({...postalProfile, deliveryArea: {...postalProfile.deliveryArea!, postalCodes: codes}} as SupplierProfile)}), /listy kodów/);
    }
});

test("route postal checks use exact backend membership and separate missing codes without guessing country or ranges", () => {
    const area = {name: "Area", city: null, country: "PL", postalCodes: ["30-001", "30-*"]};
    const rows = [parcel("1"), parcel("2", {destination: {...parcel("1").destination!, postalCode: "30001"}}),
        parcel("3", {destination: {...parcel("1").destination!, postalCode: "30-002"}}), parcel("4", {destination: null}),
        parcel("5", {destination: {...parcel("1").destination!, postalCode: " "}}), parcel("6", {destination: {...parcel("1").destination!, postalCode: " 30-001"}}),
        parcel("7", {destination: {...parcel("1").destination!, countryCode: "DE"}})];
    const before = structuredClone(rows);
    assert.deepEqual(checkRoutePostalCodes([...rows, rows[0]], area).map((row) => row.match), ["MATCH", "OUTSIDE_LIST", "OUTSIDE_LIST", "NO_POSTAL_CODE", "NO_POSTAL_CODE", "OUTSIDE_LIST", "MATCH"]);
    assert.deepEqual(rows, before);
    assert.deepEqual(checkRoutePostalCodes(rows, null).map((row) => row.match), Array(7).fill("NO_AREA"));
    assert.deepEqual(checkRoutePostalCodes(rows, {...area, postalCodes: []}).map((row) => row.match), Array(7).fill("NO_AREA"));
});
